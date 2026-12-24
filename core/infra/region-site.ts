// A region's site: the static files in a private S3 bucket and the API (core/server) as a Lambda, both
// behind one CloudFront distribution, plus the nightly EventBridge schedule. Every name, bucket and
// address comes from the region's config; the resource names are the ones each region's stack was
// created with, so its existing resources carry on.
// Site files are not Pulumi resources (there are ~800, mostly terrain tiles): sync.ts uploads them.
import * as fs from "node:fs";
import * as path from "node:path";
import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { RegionSite } from "../build/site.ts";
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
// Lambdas running at once, per region (the busiest week before the photo tiles were saved peaked at 85)
const LAMBDA_MAX_CONCURRENT = 50;

// basePath: a landing page's path ("/colorado"), empty for a region
export const viewerRequestCode = (domain: string, basePath = "") =>
    fs.readFileSync(path.join(import.meta.dirname, "viewer-request.js"), "utf8")
        .replaceAll("__CANONICAL_HOST__", domain).replaceAll("__BASE_PATH__", basePath);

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
    const { domain, legacyDomains: legacy, aws: target } = region.region;
    const hosts = [domain, ...legacy];
    const name = target.project;
    const zone = (host: string) => zoneFor(region.atlas, host);
    // records first created without a host in their name, before the site had more than one address
    const aliased = (host: string, old: string) => host === target.legacyAliasHost ? { aliases: [{ name: old }] } : {};
    // ---------- Lambda (the API and the nightly run) ----------
    const role = new aws.iam.Role("lambda-role", {
        name: `${name}-lambda`,
        assumeRolePolicy: aws.iam.assumeRolePolicyForPrincipal({ Service: "lambda.amazonaws.com" }),
    });
    new aws.iam.RolePolicyAttachment("lambda-logs", { role: role.name, policyArn: aws.iam.ManagedPolicy.AWSLambdaBasicExecutionRole });
    // Only the kv/ objects of the data bucket, and saving photo tiles under photo/
    new aws.iam.RolePolicy("lambda-data", {
        role: role.id,
        policy: pulumi.jsonStringify({
            Version: "2012-10-17",
            Statement: [
                { Effect: "Allow", Action: ["s3:GetObject", "s3:PutObject"], Resource: pulumi.interpolate`${data.arn}/kv/*` },
                { Effect: "Allow", Action: "s3:PutObject", Resource: pulumi.interpolate`${data.arn}/photo/*` },
                { Effect: "Allow", Action: "s3:ListBucket", Resource: data.arn, Condition: { StringLike: { "s3:prefix": ["kv/*"] } } },
            ],
        }),
    });
    const logGroup = new aws.cloudwatch.LogGroup("lambda-logs-group", { name: `/aws/lambda/${name}`, retentionInDays: 30 });

    const fn = new aws.lambda.Function("api", {
        name,
        description: `${name}: /api, unsaved /photo tiles and the nightly scorecard run`,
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
        environment: { variables: { DATA_BUCKET: data.bucket, SITE_HOST: domain, SITE_VERSION: siteVersion } },
        loggingConfig: { logFormat: "Text", logGroup: logGroup.name },
    }, { aliases: [{ name: "worker" }] });

    // Only CloudFront can call the URL: AWS_IAM auth, signed by the distribution's origin access control
    const fnUrl = new aws.lambda.FunctionUrl("api-url", { functionName: fn.name, authorizationType: "AWS_IAM" },
        { aliases: [{ name: "worker-url" }] });

    // Nightly run at 12:30 UTC
    const rule = new aws.cloudwatch.EventRule("nightly", { name: `${name}-nightly`, scheduleExpression: NIGHTLY_CRON });
    new aws.cloudwatch.EventTarget("nightly-target", { rule: rule.name, arn: fn.arn });
    new aws.lambda.Permission("nightly-invoke", {
        function: fn.name, action: "lambda:InvokeFunction", principal: "events.amazonaws.com", sourceArn: rule.arn,
    });

    // ---------- certificate ----------
    // The site's name and its old one (redirected by the viewer-request function)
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

    // ---------- CloudFront ----------
    const s3Oac = new aws.cloudfront.OriginAccessControl("s3-oac", {
        name: `${name}-s3`, originAccessControlOriginType: "s3", signingBehavior: "always", signingProtocol: "sigv4",
    });
    const lambdaOac = new aws.cloudfront.OriginAccessControl("lambda-oac", {
        name: `${name}-lambda`, originAccessControlOriginType: "lambda", signingBehavior: "always", signingProtocol: "sigv4",
    });

    // /resorts -> /resorts.html, / -> /index.html
    const viewerRequest = new aws.cloudfront.Function("viewer-request", {
        name: `${name}-viewer-request`,
        runtime: "cloudfront-js-2.0",
        comment: "Old address -> redirect; extensionless page URLs -> .html",
        publish: true,
        code: viewerRequestCode(domain),
    });

    // /api answers set their own Cache-Control (e.g. 30 min for avalanche data); CloudFront follows it,
    // keyed on (and passing on) only the query parameters the API reads, so ?anything=else can't skip the
    // cache and run the Lambda: lat, lon, asOf (/api/avalanche), day (/api/caic-zones), r (a point)
    const apiCache = new aws.cloudfront.CachePolicy("api-cache", {
        name: `${name}-api`,
        minTtl: 0, defaultTtl: 0, maxTtl: 31536000,
        parametersInCacheKeyAndForwardedToOrigin: {
            enableAcceptEncodingGzip: true, enableAcceptEncodingBrotli: true,
            queryStringsConfig: { queryStringBehavior: "whitelist", queryStrings: { items: ["lat", "lon", "asOf", "day", "r"] } },
            headersConfig: { headerBehavior: "none" },
            cookiesConfig: { cookieBehavior: "none" },
        },
    });
    // Photo tiles: the address alone (a query never changes a tile)
    const photoCache = new aws.cloudfront.CachePolicy("photo-cache", {
        name: `${name}-photo`,
        minTtl: 0, defaultTtl: 86400, maxTtl: 31536000,
        parametersInCacheKeyAndForwardedToOrigin: {
            enableAcceptEncodingGzip: false, enableAcceptEncodingBrotli: false,
            queryStringsConfig: { queryStringBehavior: "none" },
            headersConfig: { headerBehavior: "none" },
            cookiesConfig: { cookieBehavior: "none" },
        },
    });

    const lambdaBehavior = (pathPattern: string, targetOriginId = "lambda", cachePolicyId: pulumi.Input<string> = apiCache.id) => ({
        pathPattern,
        targetOriginId,
        viewerProtocolPolicy: "redirect-to-https",
        allowedMethods: ["GET", "HEAD", "OPTIONS"], // read-only: nothing on the API changes state
        cachedMethods: ["GET", "HEAD"],
        compress: true,
        cachePolicyId,
        // The API gets the viewer's headers (never Host: a function URL answers only to its own); the photo
        // group sends none, since its first stop is S3, which signs each request itself (OAC)
        ...(targetOriginId === "lambda" ? { originRequestPolicyId: MANAGED.allViewerExceptHost } : {}),
        responseHeadersPolicyId: MANAGED.securityHeaders,
    });

    const distribution = new aws.cloudfront.Distribution("distribution", {
        enabled: true,
        comment: domain,
        aliases: hosts,
        httpVersion: "http2and3",
        isIpv6Enabled: true,
        priceClass: "PriceClass_100",
        defaultRootObject: "index.html",
        viewerCertificate: { acmCertificateArn: validation.certificateArn, sslSupportMethod: "sni-only", minimumProtocolVersion: "TLSv1.2_2021" },
        origins: [
            { originId: "s3", domainName: site.bucketRegionalDomainName, originAccessControlId: s3Oac.id },
            // saved photo tiles: photo/<z>/<x>/<y>.jpg in the data bucket (CloudFront may read only those)
            { originId: "photos", domainName: data.bucketRegionalDomainName, originAccessControlId: s3Oac.id },
            {
                originId: "lambda",
                domainName: fnUrl.functionUrl.apply(u => new URL(u).host),
                originAccessControlId: lambdaOac.id,
                customOriginConfig: { httpPort: 80, httpsPort: 443, originProtocolPolicy: "https-only", originSslProtocols: ["TLSv1.2"], originReadTimeout: 30 },
            },
        ],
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
        // A photo tile comes from its saved copy; one not saved yet (S3 answers 403 under OAC) from the
        // Lambda, which fetches it from USGS once and saves it
        originGroups: [{
            originId: "photo-group",
            failoverCriteria: { statusCodes: [403, 404] },
            members: [{ originId: "photos" }, { originId: "lambda" }],
        }],
        orderedCacheBehaviors: [lambdaBehavior("/api/*"), lambdaBehavior("/photo/*", "photo-group", photoCache.id)],
        // S3 answers 403 for a missing key under OAC
        customErrorResponses: [{ errorCode: 403, responseCode: 404, responsePagePath: "/index.html", errorCachingMinTtl: 60 }],
        restrictions: { geoRestriction: { restrictionType: "none" } },
    });

    // Lambda accepts the URL call only from this distribution (both permissions are required for OAC)
    new aws.lambda.Permission("cloudfront-invoke-url", {
        function: fn.name, action: "lambda:InvokeFunctionUrl", principal: "cloudfront.amazonaws.com",
        sourceArn: distribution.arn, functionUrlAuthType: "AWS_IAM",
    });
    new aws.lambda.Permission("cloudfront-invoke", {
        function: fn.name, action: "lambda:InvokeFunction", principal: "cloudfront.amazonaws.com",
        sourceArn: distribution.arn, invokedViaFunctionUrl: true,
    });

    new aws.s3.BucketPolicy("data-bucket-policy", {
        bucket: data.id,
        policy: aws.iam.getPolicyDocumentOutput({
            statements: [{
                sid: "AllowCloudFrontReadPhotos",
                principals: [{ type: "Service", identifiers: ["cloudfront.amazonaws.com"] }],
                actions: ["s3:GetObject"],
                resources: [pulumi.interpolate`${data.arn}/photo/*`],
                conditions: [{ test: "StringEquals", variable: "AWS:SourceArn", values: [distribution.arn] }],
            }],
        }).json,
    });

    new aws.s3.BucketPolicy("site-bucket-policy", {
        bucket: site.id,
        policy: aws.iam.getPolicyDocumentOutput({
            statements: [{
                sid: "AllowCloudFrontRead",
                principals: [{ type: "Service", identifiers: ["cloudfront.amazonaws.com"] }],
                actions: ["s3:GetObject"],
                resources: [pulumi.interpolate`${site.arn}/*`],
                conditions: [{ test: "StringEquals", variable: "AWS:SourceArn", values: [distribution.arn] }],
            }],
        }).json,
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

    return { distributionId: distribution.id, functionName: fn.name };
}
