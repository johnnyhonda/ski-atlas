// The domain's one stack (domain.config.ts): everything that serves skieratlas.com, for every atlas and
// region at once. Nothing in it is per region, so adding regions changes no infrastructure: the regions'
// pages are files under their paths, and their API, data files and photos go through the same three
// routes, one Lambda and one data bucket.
//   site bucket   every site's built files under its path (deploy.ts uploads them): /index.html (home),
//                 /<atlas>/..., /<atlas>/<region>/...
//   data bucket   kv/ (each region's record), cache/ (working copies, locks, shared source copies, the Open-Meteo count),
//                 public/ (each region's data files and saved photo tiles). Only public/ is readable by
//                 CloudFront, through its origin path.
//   Lambda        every region's API, data files and nightly job (core/infra/lambda-handler.mjs), at most
//                 aws.maxConcurrency at once
//   CloudFront    /*/api/*    -> the Lambda (function URL), cached by the query parameters the API reads
//                 /*/fc/*     -> the Lambda, which serves the data file and remakes it when it has expired
//                                (core/server/files.js), cached for the time the file has left
//                 /*/photo/*  -> the saved tile, else the Lambda, which fetches it once and saves it
//                 everything else -> the site bucket, through the viewer-request function
//   Nothing runs on a timer but the nightly job: data is fetched when someone asks for it.
// The stack carries on from Colorado's landing stack (its project and resource names), which owned the
// domain first.
import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { AtlasConfig, DomainConfig } from "../config.ts";
import { MANAGED, privateBucket, viewerRequestCode } from "./common.ts";
import { zoneFor } from "./env.ts";

export interface DomainOptions {
    domain: DomainConfig;
    atlases: AtlasConfig[];
    /** The built Lambda (core/build/build.ts buildLambda) */
    lambdaDir: string;
    /** false takes the domain offline (CloudFront, certificate, DNS, Lambda, schedules); the buckets stay */
    enabled: boolean;
}


// domain.config.ts freshness.nightlyUtc ("12:30") as an EventBridge schedule
function nightlyCron(hhmm: string) {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
    if (!m) throw new Error(`freshness.nightlyUtc must be HH:MM (UTC), not "${hhmm}"`);
    return `cron(${+m[2]} ${+m[1]} * * ? *)`;
}

export function domainProgram(opts: DomainOptions) {
    return async () => {
        const { domain } = opts;
        // not protected: the site bucket holds only built files
        const site = privateBucket("site-bucket", domain.aws.siteBucket, false);
        // protected: it holds each region's record (the scorecard history), which can't be rebuilt
        const data = privateBucket("data-bucket", domain.aws.dataBucket);
        new aws.s3.BucketVersioning("data-bucket-versioning", { bucket: data.id, versioningConfiguration: { status: "Enabled" } });
        // overwritten versions: a month of the record, in case a bad run spoils it; a day of everything else,
        // which is remade as it expires
        new aws.s3.BucketLifecycleConfiguration("data-bucket-lifecycle", {
            bucket: data.id,
            rules: [
                { id: "record-old-versions", status: "Enabled", filter: { prefix: "kv/" }, noncurrentVersionExpiration: { noncurrentDays: 30 } },
                { id: "cache-old-versions", status: "Enabled", filter: { prefix: "cache/" }, noncurrentVersionExpiration: { noncurrentDays: 1 } },
                { id: "public-old-versions", status: "Enabled", filter: { prefix: "public/" }, noncurrentVersionExpiration: { noncurrentDays: 1 } },
                // the shared source copies (a past day's avalanche map is kept 30 days) and daily Open-Meteo counts
                { id: "domain-cache-expiry", status: "Enabled", filter: { prefix: "cache/_domain/" }, expiration: { days: 31 } },
            ],
        });
        if (!opts.enabled) return { siteBucket: site.id, dataBucket: data.id };
        return { siteBucket: site.id, dataBucket: data.id, ...createSite(opts, site, data) };
    };
}

function createSite({ domain, atlases, lambdaDir }: DomainOptions, site: aws.s3.Bucket, data: aws.s3.Bucket) {
    const name = domain.aws.project;
    const canonical = domain.domain;
    // Other names, each redirected to the domain under its path (domain.config.ts redirects)
    const others = Object.keys(domain.redirects);
    const hosts = [canonical, ...others];
    const zone = (host: string) => zoneFor(domain, host);

    // ---------- certificate ----------
    const certificate = new aws.acm.Certificate("certificate", { domainName: canonical, subjectAlternativeNames: others, validationMethod: "DNS" });
    const validationRecords = hosts.map(host => {
        const option = certificate.domainValidationOptions.apply(o => o.find(v => v.domainName === host)!);
        return new aws.route53.Record(`certificate-validation-${host}`, {
            zoneId: zone(host),
            name: option.resourceRecordName,
            type: option.resourceRecordType,
            records: [option.resourceRecordValue],
            ttl: 300,
            allowOverwrite: true,
        // A new certificate (a new name) re-plans every record, since their names come from it. Delete
        // before creating: created first, the new record (same name, allowOverwrite) would then be
        // deleted along with the old one, and the certificate couldn't renew.
        }, { deleteBeforeReplace: true });
    });
    const validation = new aws.acm.CertificateValidation("certificate-validation", {
        certificateArn: certificate.arn,
        validationRecordFqdns: validationRecords.map(r => r.fqdn),
    });

    // ---------- Lambda: every region's API, data files and nightly job ----------
    const fnName = domain.aws.functionName;
    const role = new aws.iam.Role("lambda-role", {
        name: `${fnName}-lambda`,
        assumeRolePolicy: aws.iam.assumeRolePolicyForPrincipal({ Service: "lambda.amazonaws.com" }),
    });
    new aws.iam.RolePolicyAttachment("lambda-logs", { role: role.name, policyArn: aws.iam.ManagedPolicy.AWSLambdaBasicExecutionRole });
    new aws.iam.RolePolicy("lambda-data", {
        role: role.id,
        policy: pulumi.jsonStringify({
            Version: "2012-10-17",
            Statement: [
                { Effect: "Allow", Action: ["s3:GetObject", "s3:PutObject"], Resource: ["kv/*", "cache/*", "public/*"].map(p => pulumi.interpolate`${data.arn}/${p}`) },
                // a data file's remake lock is deleted when the remake succeeds (lambda-handler.mjs)
                { Effect: "Allow", Action: "s3:DeleteObject", Resource: pulumi.interpolate`${data.arn}/cache/*` },
                // listing is also what makes S3 answer a read of a missing object with "no such key" rather than
                // "access denied": a data file that doesn't exist yet (public/) is then made, not an error
                { Effect: "Allow", Action: "s3:ListBucket", Resource: data.arn, Condition: { StringLike: { "s3:prefix": ["kv/*", "cache/*", "public/*"] } } },
                // a data file's remake runs separately, so the visitor gets the old copy without waiting
                { Effect: "Allow", Action: "lambda:InvokeFunction", Resource: `arn:aws:lambda:${domain.aws.region}:${domain.aws.accountId}:function:${fnName}` },
            ],
        }),
    });
    const logGroup = new aws.cloudwatch.LogGroup("lambda-logs-group", { name: `/aws/lambda/${fnName}`, retentionInDays: 30 });
    const fn = new aws.lambda.Function("api", {
        name: fnName,
        description: `${canonical}: every region's /api, data files, unsaved /photo tiles and nightly run`,
        runtime: aws.lambda.Runtime.NodeJS22dX,
        architectures: ["arm64"],
        handler: "index.handler",
        code: new pulumi.asset.FileArchive(lambdaDir),
        role: role.arn,
        memorySize: 1024,
        // a refresh of many files stops starting work a minute before this (lambda-handler.mjs)
        timeout: 900,
        // A ceiling on cost however many requests arrive. Past it CloudFront gets an error and the pages
        // fall back (the map to the USGS imagery under the photo, the forecasts to the sources themselves).
        reservedConcurrentExecutions: domain.aws.maxConcurrency,
        environment: { variables: { DATA_BUCKET: data.bucket, SITE_HOST: canonical } },
        loggingConfig: { logFormat: "Text", logGroup: logGroup.name },
    });
    // Background runs (a data file's remake, the nightly job) aren't retried: a remake that failed is tried
    // again by the next request once its lock lapses, and a retry would skip the lock and ask the source again
    new aws.lambda.FunctionEventInvokeConfig("api-async", { functionName: fn.name, maximumRetryAttempts: 0, maximumEventAgeInSeconds: 900 });
    // Only CloudFront can call the URL: AWS_IAM auth, signed by the distribution's origin access control
    const fnUrl = new aws.lambda.FunctionUrl("api-url", { functionName: fn.name, authorizationType: "AWS_IAM" });
    // the one timer: the scorecard's daily snapshot, observations and corrections
    const nightly = new aws.cloudwatch.EventRule("nightly", { name: `${fnName}-nightly`, scheduleExpression: nightlyCron(domain.freshness.nightlyUtc) });
    new aws.cloudwatch.EventTarget("nightly-target", { rule: nightly.name, arn: fn.arn, input: JSON.stringify({ job: "nightly" }) });
    new aws.lambda.Permission("nightly-invoke", { function: fn.name, action: "lambda:InvokeFunction", principal: "events.amazonaws.com", sourceArn: nightly.arn });

    // ---------- CloudFront ----------
    const s3Oac = new aws.cloudfront.OriginAccessControl("s3-oac", {
        name: `${name}-s3`, originAccessControlOriginType: "s3", signingBehavior: "always", signingProtocol: "sigv4",
    });
    const lambdaOac = new aws.cloudfront.OriginAccessControl("lambda-oac", {
        name: `${name}-lambda`, originAccessControlOriginType: "lambda", signingBehavior: "always", signingProtocol: "sigv4",
    });
    const viewerRequest = new aws.cloudfront.Function("viewer-request", {
        name: `${name}-viewer-request`,
        runtime: "cloudfront-js-2.0",
        comment: "Other names and merged regions -> redirect; / -> home; extensionless page URLs -> .html",
        publish: true,
        // with one atlas, / goes straight to it; a merged region's old path goes to the region it joined
        code: viewerRequestCode(canonical, domain.redirects, atlases.length === 1 ? `/${atlases[0].id}` : "",
            Object.fromEntries(atlases.flatMap(a => Object.entries(a.moved || {}).map(([from, to]) => [`/${a.id}/${from}`, `/${a.id}/${to}`])))),
    });
    // /api answers set their own Cache-Control (e.g. 30 min for avalanche data); CloudFront follows it,
    // keyed on (and passing on) only the query parameters the API reads, so ?anything=else can't skip the
    // cache and run the Lambda: lat, lon, asOf (/api/avalanche), day (/api/zones), r (a point)
    const cachePolicy = (id: string, policyName: string, ttl: [number, number], query: string[] | null, compress: boolean) =>
        new aws.cloudfront.CachePolicy(id, {
            name: `${name}-${policyName}`,
            minTtl: 0, defaultTtl: ttl[0], maxTtl: ttl[1],
            parametersInCacheKeyAndForwardedToOrigin: {
                enableAcceptEncodingGzip: compress, enableAcceptEncodingBrotli: compress,
                queryStringsConfig: query ? { queryStringBehavior: "whitelist", queryStrings: { items: query } } : { queryStringBehavior: "none" },
                headersConfig: { headerBehavior: "none" },
                cookiesConfig: { cookieBehavior: "none" },
            },
        });
    const apiCache = cachePolicy("api-cache", "api", [0, 31536000], ["lat", "lon", "asOf", "day", "r"], true);
    // photo tiles: the address alone (a query never changes a tile)
    const photoCache = cachePolicy("photo-cache", "photo", [86400, 31536000], null, false);
    // data files: the Lambda gives each answer a max-age of the time the file has left, which this follows
    const fcCache = cachePolicy("fc-cache", "fc", [60, 86400], null, true);

    const distribution = new aws.cloudfront.Distribution("distribution", {
        enabled: true,
        comment: canonical,
        aliases: hosts,
        httpVersion: "http2and3",
        isIpv6Enabled: true,
        priceClass: "PriceClass_100",
        viewerCertificate: { acmCertificateArn: validation.certificateArn, sslSupportMethod: "sni-only", minimumProtocolVersion: "TLSv1.2_2021" },
        origins: [
            { originId: "s3", domainName: site.bucketRegionalDomainName, originAccessControlId: s3Oac.id },
            // a region's fc/ and photo/ are public/<atlas>/<region>/fc|photo/ in the data bucket
            { originId: "data", domainName: data.bucketRegionalDomainName, originPath: "/public", originAccessControlId: s3Oac.id },
            {
                originId: "lambda",
                domainName: fnUrl.functionUrl.apply(u => new URL(u).host),
                originAccessControlId: lambdaOac.id,
                // a data file nobody asked for lately is made while the visitor waits: avalanche.org's map
                // layer can take most of a minute, and 60 s is the longest CloudFront allows by default
                customOriginConfig: { httpPort: 80, httpsPort: 443, originProtocolPolicy: "https-only", originSslProtocols: ["TLSv1.2"], originReadTimeout: 60 },
                // one regional cache in front of the Lambda, so a file expiring reaches it about once, not
                // once per edge location
                originShield: { enabled: true, originShieldRegion: domain.aws.region },
            },
        ],
        // A photo tile comes from its saved copy; one not saved yet (S3 answers 403 under OAC) from the
        // Lambda, which fetches it from USGS once and saves it
        originGroups: [{ originId: "photo", failoverCriteria: { statusCodes: [403, 404] }, members: [{ originId: "data" }, { originId: "lambda" }] }],
        orderedCacheBehaviors: [
            route("/*/api/*", "lambda", apiCache.id),
            route("/*/photo/*", "photo", photoCache.id),
            route("/*/fc/*", "lambda", fcCache.id),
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
        // S3 answers 403 for a missing key under OAC: the home page, as a 404
        customErrorResponses: [{ errorCode: 403, responseCode: 404, responsePagePath: "/index.html", errorCachingMinTtl: 60 }],
        restrictions: { geoRestriction: { restrictionType: "none" } },
    });

    // The Lambda accepts the URL call only from this distribution (both permissions are required for OAC)
    new aws.lambda.Permission("cloudfront-invoke-url", {
        function: fn.name, action: "lambda:InvokeFunctionUrl", principal: "cloudfront.amazonaws.com",
        sourceArn: distribution.arn, functionUrlAuthType: "AWS_IAM",
    });
    new aws.lambda.Permission("cloudfront-invoke", {
        function: fn.name, action: "lambda:InvokeFunction", principal: "cloudfront.amazonaws.com",
        sourceArn: distribution.arn, invokedViaFunctionUrl: true,
    });
    const readBy = (id: string, bucket: aws.s3.Bucket, keys: string) => new aws.s3.BucketPolicy(id, {
        bucket: bucket.id,
        policy: aws.iam.getPolicyDocumentOutput({
            statements: [{
                sid: "AllowCloudFrontRead",
                principals: [{ type: "Service", identifiers: ["cloudfront.amazonaws.com"] }],
                actions: ["s3:GetObject"],
                resources: [pulumi.interpolate`${bucket.arn}/${keys}`],
                conditions: [{ test: "StringEquals", variable: "AWS:SourceArn", values: [distribution.arn] }],
            }],
        }).json,
    });
    readBy("site-bucket-policy", site, "*");
    readBy("data-bucket-policy", data, "public/*");

    for (const host of hosts) {
        for (const type of ["A", "AAAA"]) {
            new aws.route53.Record(`dns-${type}-${host}`, {
                zoneId: zone(host),
                name: host,
                type,
                aliases: [{ name: distribution.domainName, zoneId: distribution.hostedZoneId, evaluateTargetHealth: false }],
            });
        }
    }

    return { distributionId: distribution.id, functionName: fn.name };
}

// A region route: GET and HEAD only (read-only, same-origin pages need no preflight, and every request
// allowed is a cached one). Only what the cache key holds goes on to the origin (the query parameters
// the API reads; no viewer headers or cookies), so nothing outside the key can change an answer.
function route(pathPattern: string, targetOriginId: string, cachePolicyId: pulumi.Input<string>) {
    return {
        pathPattern,
        targetOriginId,
        viewerProtocolPolicy: "redirect-to-https",
        allowedMethods: ["GET", "HEAD"],
        cachedMethods: ["GET", "HEAD"],
        compress: true,
        cachePolicyId,
        responseHeadersPolicyId: MANAGED.securityHeaders,
    };
}
