// A region's stack: the API (core/server) as a Lambda with its function URL, the private data bucket (the
// scorecard store, saved photo tiles), the nightly EventBridge schedule, and a CloudFront distribution that
// keeps the region's old addresses only to redirect them. The region itself is served at its path on the
// atlas's domain by the landing stack's distribution (core/infra/landing-site.ts), from the landing bucket,
// where deploy.ts uploads its files. The resource names are the ones each region's stack was created with,
// so its existing resources carry on. (The site bucket is no longer read; it's kept, as buckets are.)
import * as fs from "node:fs";
import * as path from "node:path";
import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { RegionSite } from "../build/site.ts";
import { regionPath, regionUrl } from "../config.ts";
import { zoneFor } from "./env.ts";

export interface SiteOptions {
    // false takes the site offline (CloudFront, certificate, DNS, Lambda, schedule); both buckets stay.
    enabled: boolean;
    // Hash of the site files, stamped into sw.js so phones fetch a new offline copy after each deploy.
    siteVersion: string;
    // The built Lambda bundle (core/build/build.ts buildLambda)
    lambdaDir: string;
}

// 12:30 UTC, after the overnight model runs and SNOTEL's midnight reading
const NIGHTLY_CRON = "cron(30 12 * * ? *)";
// The forecast files (server/index.js forecasts), every hour at :10: most model runs are out by then
const FORECAST_CRON = "cron(10 * * * ? *)";
// Lambdas running at once, per region (the busiest week before the photo tiles were saved peaked at 85)
const LAMBDA_MAX_CONCURRENT = 50;

// The atlas domain's function: basePath is the landing page's path ("/colorado"), roots every site's
// root path (the landing page's and each region's)
export const viewerRequestCode = (domain: string, basePath: string, roots: string[]) =>
    fs.readFileSync(path.join(import.meta.dirname, "viewer-request.js"), "utf8")
        .replaceAll("__CANONICAL_HOST__", domain).replaceAll("__BASE_PATH__", basePath)
        .replaceAll("__ROOTS__", JSON.stringify(roots));
// A region's old addresses: everything redirects (or moves its saved data) to target, its new address
export const legacyRedirectCode = (target: string) =>
    fs.readFileSync(path.join(import.meta.dirname, "legacy-redirect.js"), "utf8").replaceAll("__TARGET__", target);

export const MANAGED = {
    cachingOptimized: "658327ea-f89d-4fab-a63d-7e88639e58f6",
    securityHeaders: "67f7725c-6f97-4210-82d7-5512b31e9d03",       // HSTS etc.
    allViewerExceptHost: "b689b0a8-53d0-40ab-baf2-68738e2966ac",   // required for a Lambda function URL origin
};

export function privateBucket(id: string, bucket: string, protect = true) {
    // protect: the data bucket holds the scorecard history, which can't be rebuilt
    const b = new aws.s3.Bucket(id, { bucket }, protect ? { protect: true } : {});
    new aws.s3.BucketPublicAccessBlock(`${id}-public-access-block`, {
        bucket: b.id, blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: true, restrictPublicBuckets: true,
    });
    new aws.s3.BucketOwnershipControls(`${id}-ownership`, { bucket: b.id, rule: { objectOwnership: "BucketOwnerEnforced" } });
    new aws.s3.BucketServerSideEncryptionConfiguration(`${id}-encryption`, {
        bucket: b.id, rules: [{ applyServerSideEncryptionByDefault: { sseAlgorithm: "AES256" } }],
    });
    return b;
}

export function regionProgram(region: RegionSite, { enabled, siteVersion, lambdaDir }: SiteOptions) {
    return async () => {
        const { aws: target } = region.region;
        if (!target.dataBucket) throw new Error(`${region.id}: aws.dataBucket missing`);
        const site = privateBucket("site-bucket", target.siteBucket);
        const data = privateBucket("data-bucket", target.dataBucket);
        // The data bucket keeps 30 days of overwritten versions, in case a bad nightly run spoils a record
        new aws.s3.BucketVersioning("data-bucket-versioning", { bucket: data.id, versioningConfiguration: { status: "Enabled" } });
        new aws.s3.BucketLifecycleConfiguration("data-bucket-lifecycle", {
            bucket: data.id,
            rules: [{ id: "expire-old-versions", status: "Enabled", filter: { prefix: "" }, noncurrentVersionExpiration: { noncurrentDays: 30 } }],
        });
        if (!enabled) return { siteBucket: site.id, dataBucket: data.id };
        return { siteBucket: site.id, dataBucket: data.id, ...createSite(region, site, data, siteVersion, lambdaDir) };
    };
}

function createSite(region: RegionSite, site: aws.s3.Bucket, data: aws.s3.Bucket, siteVersion: string, lambdaDir: string) {
    const { aws: target } = region.region;
    const name = target.project;
    const base = regionPath(region.atlas, region.region);   // "/colorado/north"
    // ---------- Lambda (the API and the nightly run) ----------
    const role = new aws.iam.Role("lambda-role", {
        name: `${name}-lambda`,
        assumeRolePolicy: aws.iam.assumeRolePolicyForPrincipal({ Service: "lambda.amazonaws.com" }),
    });
    new aws.iam.RolePolicyAttachment("lambda-logs", { role: role.name, policyArn: aws.iam.ManagedPolicy.AWSLambdaBasicExecutionRole });
    // Only the kv/ objects of the data bucket, and saving files under the region's path (photo tiles)
    new aws.iam.RolePolicy("lambda-data", {
        role: role.id,
        policy: pulumi.jsonStringify({
            Version: "2012-10-17",
            Statement: [
                { Effect: "Allow", Action: ["s3:GetObject", "s3:PutObject"], Resource: pulumi.interpolate`${data.arn}/kv/*` },
                { Effect: "Allow", Action: "s3:PutObject", Resource: pulumi.interpolate`${data.arn}${base}/*` },
                { Effect: "Allow", Action: "s3:ListBucket", Resource: data.arn, Condition: { StringLike: { "s3:prefix": ["kv/*"] } } },
            ],
        }),
    });
    const logGroup = new aws.cloudwatch.LogGroup("lambda-logs-group", { name: `/aws/lambda/${name}`, retentionInDays: 30 });

    const fn = new aws.lambda.Function("api", {
        name,
        description: `${name}: /api, unsaved /photo tiles, the hourly forecast files and the nightly scorecard run`,
        runtime: aws.lambda.Runtime.NodeJS22dX,
        architectures: ["arm64"],
        handler: "index.handler",
        code: new pulumi.asset.FileArchive(lambdaDir),
        role: role.arn,
        memorySize: 1024,
        timeout: 300, // the nightly run waits on SNOTEL, NWS and Open-Meteo (up to 60 s each)
        // At most this many at once: a ceiling on cost however many requests arrive, and the rest of the
        // account's 1,000 stays free for other sites. Past it CloudFront gets an error, and the pages fall
        // back (the map to the USGS imagery under the photo, the forecasts to the sources themselves).
        reservedConcurrentExecutions: LAMBDA_MAX_CONCURRENT,
        environment: { variables: { DATA_BUCKET: data.bucket, SITE_HOST: region.atlas.domain, SITE_BASE: base, SITE_VERSION: siteVersion } },
        loggingConfig: { logFormat: "Text", logGroup: logGroup.name },
    }, { aliases: [{ name: "worker" }] });

    // Only CloudFront can call the URL: AWS_IAM auth, signed by the atlas domain's distribution's origin
    // access control (core/infra/landing-site.ts grants it)
    const fnUrl = new aws.lambda.FunctionUrl("api-url", { functionName: fn.name, authorizationType: "AWS_IAM" },
        { aliases: [{ name: "worker-url" }] });

    // Nightly run at 12:30 UTC
    const rule = new aws.cloudwatch.EventRule("nightly", { name: `${name}-nightly`, scheduleExpression: NIGHTLY_CRON });
    new aws.cloudwatch.EventTarget("nightly-target", { rule: rule.name, arn: fn.arn });
    new aws.lambda.Permission("nightly-invoke", {
        function: fn.name, action: "lambda:InvokeFunction", principal: "events.amazonaws.com", sourceArn: rule.arn,
    });

    // The forecast files, hourly; the input tells the handler which job this is
    const fcRule = new aws.cloudwatch.EventRule("forecasts", { name: `${name}-forecasts`, scheduleExpression: FORECAST_CRON });
    new aws.cloudwatch.EventTarget("forecasts-target", { rule: fcRule.name, arn: fn.arn, input: JSON.stringify({ forecasts: true }) });
    new aws.lambda.Permission("forecasts-invoke", {
        function: fn.name, action: "lambda:InvokeFunction", principal: "events.amazonaws.com", sourceArn: fcRule.arn,
    });

    // The region's old addresses, if it had any (regions added since 2026-12-24 have none)
    const distributionId = region.region.domain ? oldAddresses(region, site, name) : undefined;
    return { distributionId, functionName: fn.name, functionUrl: fnUrl.functionUrl };
}

// A region's old names: a certificate, DNS, and a distribution whose function redirects them all to the
// region's path on the atlas's domain (core/infra/legacy-redirect.js)
function oldAddresses(region: RegionSite, site: aws.s3.Bucket, name: string) {
    const { domain, legacyDomains: legacy = [], aws: target } = region.region;
    if (!domain) throw new Error(`${region.id}: no old address`);
    const hosts = [domain, ...legacy];
    const zone = (host: string) => zoneFor(region.atlas, host);
    // records first created without a host in their name, before the site had more than one address
    const aliased = (host: string, old: string) => host === target.legacyAliasHost ? { aliases: [{ name: old }] } : {};
    // ---------- certificate ----------
    // The region's old names (all redirected)
    const certificate = new aws.acm.Certificate("certificate", { domainName: domain, subjectAlternativeNames: [...legacy], validationMethod: "DNS" });
    const validationRecords = hosts.map(host => {
        const option = certificate.domainValidationOptions.apply(o => o.find(v => v.domainName === host)!);
        return new aws.route53.Record(`certificate-validation-${host}`, {
            zoneId: zone(host),
            name: option.resourceRecordName,
            type: option.resourceRecordType,
            records: [option.resourceRecordValue],
            ttl: 300,
            allowOverwrite: true,
        // the old name's record was created before the move, as "certificate-validation"
        // A new certificate (a new name) re-plans every record, since their names come from it. Delete
        // before creating: created first, the new record (same name, allowOverwrite) would then be
        // deleted along with the old one, and the certificate couldn't renew.
        }, { ...aliased(host, "certificate-validation"), deleteBeforeReplace: true });
    });
    const validation = new aws.acm.CertificateValidation("certificate-validation", {
        certificateArn: certificate.arn,
        validationRecordFqdns: validationRecords.map(r => r.fqdn),
    });

    // ---------- CloudFront: the old addresses ----------
    // The region lives at its path on the atlas's domain (core/infra/landing-site.ts serves it); this
    // distribution keeps the region's old names (and their certificate and DNS) only to send visitors on,
    // with their saved data (core/infra/legacy-redirect.js). Its function answers every request, so the
    // bucket behind it is never read.
    const s3Oac = new aws.cloudfront.OriginAccessControl("s3-oac", {
        name: `${name}-s3`, originAccessControlOriginType: "s3", signingBehavior: "always", signingProtocol: "sigv4",
    });
    const viewerRequest = new aws.cloudfront.Function("viewer-request", {
        name: `${name}-viewer-request`,
        runtime: "cloudfront-js-2.0",
        comment: `Old address -> ${regionUrl(region.atlas, region.region)}`,
        publish: true,
        code: legacyRedirectCode(regionUrl(region.atlas, region.region).slice(0, -1)),
    });

    const distribution = new aws.cloudfront.Distribution("distribution", {
        enabled: true,
        comment: `${domain} (moved to ${regionUrl(region.atlas, region.region)})`,
        aliases: hosts,
        httpVersion: "http2and3",
        isIpv6Enabled: true,
        priceClass: "PriceClass_100",
        viewerCertificate: { acmCertificateArn: validation.certificateArn, sslSupportMethod: "sni-only", minimumProtocolVersion: "TLSv1.2_2021" },
        origins: [{ originId: "s3", domainName: site.bucketRegionalDomainName, originAccessControlId: s3Oac.id }],
        defaultCacheBehavior: {
            targetOriginId: "s3",
            viewerProtocolPolicy: "redirect-to-https",
            allowedMethods: ["GET", "HEAD"],
            cachedMethods: ["GET", "HEAD"],
            compress: true,
            cachePolicyId: MANAGED.cachingOptimized,
            responseHeadersPolicyId: MANAGED.securityHeaders,
            functionAssociations: [{ eventType: "viewer-request", functionArn: viewerRequest.arn }],
        },
        restrictions: { geoRestriction: { restrictionType: "none" } },
    });

    for (const host of hosts) {
        for (const type of ["A", "AAAA"]) {
            new aws.route53.Record(`dns-${type}-${host}`, {
                zoneId: zone(host),
                name: host,
                type,
                aliases: [{ name: distribution.domainName, zoneId: distribution.hostedZoneId, evaluateTargetHealth: false }],
            // the old name's records were created before the move, as "dns-A" and "dns-AAAA"
            }, aliased(host, `dns-${type}`));
        }
    }

    return distribution.id;

}
