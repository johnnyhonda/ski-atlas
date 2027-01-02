// The domain's one stack (domain.config.ts): everything that serves skieratlas.com, for every atlas and
// region at once. Nothing in it is per region, so adding regions changes no infrastructure: the regions'
// pages are files under their paths, and their API, data files and photos go through the same three
// routes, one Lambda and one data bucket.
//   site bucket   every site's built files under its path (deploy.ts uploads them): /index.html (home),
//                 /<atlas>/..., /<atlas>/<region>/...
//   data bucket   kv/ (each region's record), cache/ (working copies, locks, shared source copies, the Open-Meteo count),
//                 public/ (each region's data files and saved photo tiles). Only the Lambda reads it.
//   Lambda        every region's API, data files and nightly job (core/infra/lambda-handler.mjs), at most
//                 aws.maxConcurrency at once
//   CloudFront    /*/api/*    -> the Lambda (function URL); the viewer-request function folds the query
//                                parameters the API reads into the path, so the cache keys on the path
//                 /*/fc/*     -> the Lambda, which serves the data file and remakes it when it has expired
//                                (core/server/files.js), cached for the time the file has left
//                 /*/photo/*  -> the Lambda, which serves the saved tile, or fetches it once and saves it
//                 everything else -> the site bucket, through the viewer-request function
//   It fits CloudFront's Free flat-rate plan (no charge past the plan's allowance, only slower delivery;
//   README "Flat-rate plan"): managed cache policies only, no Origin Shield or origin failover, a WAF web
//   ACL, and one apex domain. Other names under another apex (coloradoskiatlas.com) get a small
//   distribution of their own that only redirects.
//   Nothing runs on a timer but the nightly job: data is fetched when someone asks for it.
// The stack carries on from Colorado's landing stack (its project and resource names), which owned the
// domain first.
import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import { ingestModels, nightlyIngestModels, openDataModes, usesOpenData, type AtlasConfig, type DomainConfig } from "../config.ts";
import { MANAGED, budgetName, budgetSteps, privateBucket, viewerRequestCode } from "./common.ts";
import { accountOf, zoneFor } from "./env.ts";
import { PLAN, usageDashboard } from "./usage.ts";
import { alarms } from "./alarms.ts";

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
                // the ingest's gridded archive of past forecasts (ski-atlas-opendata ingest/archive.py): kept for
                // good (no expiry; written as Intelligent-Tiering, which moves unread files to cheaper tiers by
                // itself); a file overwritten or deleted by mistake can be restored for a month
                { id: "archive-old-versions", status: "Enabled", filter: { prefix: "archive/" }, noncurrentVersionExpiration: { noncurrentDays: 30 } },
            ],
        });
        const backup = recordBackup(domain, data);
        if (!opts.enabled) return { siteBucket: site.id, dataBucket: data.id, backupBucket: backup.id };
        return { siteBucket: site.id, dataBucket: data.id, ...createSite(opts, site, data) };
    };
}

// The record (kv/: the scorecard history and corrections, which can't be rebuilt) copied as it's written to a
// versioned bucket in another region (aws.backupRegion), by S3 replication. Deletions aren't copied, and old
// versions are kept 90 days, so the copy survives a mistake in this region as well as an outage of it.
// About 500 small objects (0.3 MB): pennies a year.
function recordBackup(domain: DomainConfig, data: aws.s3.Bucket) {
    const west = new aws.Provider("backup-region", {
        region: domain.aws.backupRegion as aws.Region,
        defaultTags: { tags: { [domain.aws.costTag.key]: domain.aws.costTag.value } },
    });
    const backup = privateBucket("backup-bucket", domain.aws.backupBucket, true, { provider: west });
    const versioning = new aws.s3.BucketVersioning("backup-bucket-versioning", { bucket: backup.id, versioningConfiguration: { status: "Enabled" } }, { provider: west });
    new aws.s3.BucketLifecycleConfiguration("backup-bucket-lifecycle", {
        bucket: backup.id,
        rules: [{ id: "old-versions", status: "Enabled", filter: {}, noncurrentVersionExpiration: { noncurrentDays: 90 } }],
    }, { provider: west });
    const role = new aws.iam.Role("backup-replication-role", {
        name: `${domain.aws.functionName}-replication`,
        assumeRolePolicy: aws.iam.assumeRolePolicyForPrincipal({ Service: "s3.amazonaws.com" }),
    });
    new aws.iam.RolePolicy("backup-replication", {
        role: role.id,
        policy: pulumi.jsonStringify({
            Version: "2012-10-17",
            Statement: [
                { Effect: "Allow", Action: ["s3:GetReplicationConfiguration", "s3:ListBucket"], Resource: data.arn },
                { Effect: "Allow", Action: ["s3:GetObjectVersionForReplication", "s3:GetObjectVersionAcl", "s3:GetObjectVersionTagging"], Resource: pulumi.interpolate`${data.arn}/kv/*` },
                { Effect: "Allow", Action: ["s3:ReplicateObject", "s3:ReplicateTags"], Resource: pulumi.interpolate`${backup.arn}/kv/*` },
            ],
        }),
    });
    new aws.s3.BucketReplicationConfig("record-replication", {
        bucket: data.id,
        role: role.arn,
        rules: [{
            id: "record-to-backup-region", status: "Enabled", priority: 1,
            filter: { prefix: "kv/" },
            deleteMarkerReplication: { status: "Disabled" },
            destination: { bucket: backup.arn, storageClass: "STANDARD" },
        }],
    }, { dependsOn: [versioning] });
    return backup;
}

function createSite({ domain, atlases, lambdaDir }: DomainOptions, site: aws.s3.Bucket, data: aws.s3.Bucket) {
    const name = domain.aws.project;
    const canonical = domain.domain;
    // Other names, each redirected to the domain under its path (domain.config.ts redirects)
    const others = Object.keys(domain.redirects);
    const hosts = [canonical, ...others];
    const zone = (host: string) => zoneFor(domain, host);

    // ---------- certificates: one per distribution ----------
    // The site's distribution takes the canonical name and the other names under the same apex (a
    // flat-rate plan covers one apex); the rest go to the redirect distribution
    const sameApex = (host: string) => zone(host) === zone(canonical);
    const siteHosts = hosts.filter(sameApex);
    const redirectHosts = hosts.filter(h => !sameApex(h));
    const certificate = validatedCertificate("certificate", siteHosts, zone);
    const redirectCertificate = redirectHosts.length ? validatedCertificate("redirect-certificate", redirectHosts, zone) : undefined;

    // ---------- Lambda: every region's API, data files and nightly job ----------
    const fnName = domain.aws.functionName;
    const MEMORY_MB = 1024;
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
                { Effect: "Allow", Action: "lambda:InvokeFunction", Resource: `arn:aws:lambda:${domain.aws.region}:${accountOf(domain)}:function:${fnName}` },
                // the owner's usage page (admin.mjs): its key, the metrics and alarms it shows (CloudWatch and
                // CloudFront's listing take no narrower resource), and Ski Atlas's budget
                { Effect: "Allow", Action: "ssm:GetParameter", Resource: `arn:aws:ssm:${domain.aws.region}:${accountOf(domain)}:parameter${domain.aws.adminKeyParam}` },
                { Effect: "Allow", Action: ["cloudwatch:GetMetricData", "cloudwatch:DescribeAlarms", "cloudwatch:ListMetrics", "cloudfront:ListDistributions"], Resource: "*" },
                { Effect: "Allow", Action: "budgets:ViewBudget", Resource: `arn:aws:budgets::${accountOf(domain)}:budget/${domain.aws.costTag.value}-*` },
                // the open-data ingest (the private ski-atlas-opendata repo's own stack), only while a part of
                // the forecast uses it (domain.config.ts forecastSource): started when its files are older than
                // the model's newest run, and before the nightly parity check
                ...(usesOpenData(domain.forecastSource) ? [{ Effect: "Allow", Action: "lambda:InvokeFunction", Resource: `arn:aws:lambda:${domain.aws.region}:${accountOf(domain)}:function:${domain.openData.functionName}` }] : []),
            ],
        }),
    });
    const logGroup = new aws.cloudwatch.LogGroup("lambda-logs-group", { name: `/aws/lambda/${fnName}`, retentionInDays: 30 });
    const fn = new aws.lambda.Function("api", {
        name: fnName,
        description: `${canonical}: every region's /api, data files, unsaved /photo tiles and nightly run`,
        runtime: "nodejs26.x", // the newest Lambda Node runtime (supported to 2029-04-30); the provider's enum stops at 24
        architectures: ["arm64"],
        handler: "index.handler",
        code: new pulumi.asset.FileArchive(lambdaDir),
        role: role.arn,
        memorySize: MEMORY_MB,
        // a refresh of many files stops starting work a minute before this (lambda-handler.mjs)
        timeout: 900,
        // A ceiling on cost however many requests arrive. Past it CloudFront gets an error and the pages
        // fall back (the map to the USGS imagery under the photo, the forecasts to the sources themselves).
        reservedConcurrentExecutions: domain.aws.maxConcurrency,
        environment: { variables: {
            DATA_BUCKET: data.bucket, SITE_HOST: canonical,
            // the open-data ingest's function, set only while a part of the forecast uses it
            ...(usesOpenData(domain.forecastSource) ? { INGEST_FUNCTION: domain.openData.functionName, INGEST_MODELS: ingestModels(domain.forecastSource).join(","), INGEST_NIGHTLY: nightlyIngestModels(domain.forecastSource).join(","), OPEN_DATA_MODES: JSON.stringify(openDataModes(domain.forecastSource)) } : {}),
            // for the usage page (admin.mjs): its key's name, and the limits it measures against
            ADMIN_KEY_PARAM: domain.aws.adminKeyParam, ACCOUNT_ID: accountOf(domain),
            PLAN_REQUESTS: String(PLAN.requests), PLAN_GB: String(PLAN.gb), MEMORY_MB: String(MEMORY_MB),
            MAX_CONCURRENCY: String(domain.aws.maxConcurrency), OPEN_METEO_PER_DAY: String(domain.freshness.openMeteoPerDay),
            BUDGET_NAME: budgetName(domain.aws.costTag.value, "spent", budgetSteps(domain.aws.budgetLadder)[0]),
        } },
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
    // Every route uses the managed CachingOptimized policy (a flat-rate plan below Business has no custom
    // cache policies): the path alone is the key, each answer's own Cache-Control sets how long it's kept
    // (an /api answer e.g. 30 min for avalanche data, a data file the time it has left, a photo tile 30 days),
    // and nothing from the viewer reaches the origin but the path. /api's query is in the path by then.

    // The plan's web ACL: AWS's baseline managed rules, and a per-address ceiling far above what a
    // visitor uses (a new visitor makes a few hundred requests; a resort's shared address many visitors'),
    // so only a scraper meets it. Blocked requests don't count against the plan's allowance.
    const visibility = (metric: string) => ({ cloudwatchMetricsEnabled: true, metricName: metric, sampledRequestsEnabled: true });
    const managedRule = (ruleName: string, priority: number) => ({
        name: `AWS-${ruleName}`, priority, overrideAction: { none: {} },
        statement: { managedRuleGroupStatement: { vendorName: "AWS", name: ruleName } },
        visibilityConfig: visibility(`AWS-${ruleName}`),
    });
    const webAcl = new aws.wafv2.WebAcl("web-acl", {
        name: `${name}-web-acl`,
        scope: "CLOUDFRONT",
        defaultAction: { allow: {} },
        rules: [
            managedRule("AWSManagedRulesAmazonIpReputationList", 0),
            managedRule("AWSManagedRulesCommonRuleSet", 1),
            managedRule("AWSManagedRulesKnownBadInputsRuleSet", 2),
            {
                name: "per-address-ceiling", priority: 3, action: { block: {} },
                statement: { rateBasedStatement: { limit: 20000, evaluationWindowSec: 300, aggregateKeyType: "IP" } },
                visibilityConfig: visibility("per-address-ceiling"),
            },
            // No narrower limit for the never-cached /api/* route: the Free plan refused a rate rule scoped to a
            // path (WAFFeatureNotIncludedInPricingPlanException, 2026-12-27). That route is cheap to answer, and
            // the Lambda's concurrency cap bounds what a flood can cost.
        ],
        visibilityConfig: visibility(`${name}-web-acl`),
    });

    const distribution = new aws.cloudfront.Distribution("distribution", {
        enabled: true,
        comment: canonical,
        aliases: siteHosts,
        webAclId: webAcl.arn,
        httpVersion: "http2and3",
        isIpv6Enabled: true,
        // every edge location: a Free-plan distribution can't be held to a cheaper price class
        priceClass: "PriceClass_All",
        viewerCertificate: { acmCertificateArn: certificate.certificateArn, sslSupportMethod: "sni-only", minimumProtocolVersion: "TLSv1.2_2021" },
        // in the order AWS gives them back (by id), or every deploy rewrites both
        origins: [
            {
                originId: "lambda",
                domainName: fnUrl.functionUrl.apply(u => new URL(u).host),
                originAccessControlId: lambdaOac.id,
                // a data file nobody asked for lately is made while the visitor waits: avalanche.org's map
                // layer can take most of a minute, and 60 s is the longest CloudFront allows by default
                customOriginConfig: { httpPort: 80, httpsPort: 443, originProtocolPolicy: "https-only", originSslProtocols: ["TLSv1.2"], originReadTimeout: 60 },
                // No originShield: Origin Shield is Premium only, so a plan distribution must have it off. It's off
                // because it's left out. AWS doesn't report a disabled shield, so writing enabled:false made every
                // deploy rewrite the origins. (Turning it off the first time did take enabled:false: the provider
                // had it on, and leaving it out kept the old value.)
            },
            { originId: "s3", domainName: site.bucketRegionalDomainName, originAccessControlId: s3Oac.id },
        ],
        orderedCacheBehaviors: [
            // the visitor count and the owner's usage page (/api/checkin/*, /api/admin/*: admin.mjs), never
            // cached. One route for both: the Free plan allows five cache behaviors, the default included.
            // A region's API is under its path (/<state>/<region>/api/), so it never matches this one.
            route("/api/*", "lambda", undefined, MANAGED.cachingDisabled),
            route("/*/api/*", "lambda", viewerRequest.arn),
            route("/*/photo/*", "lambda"),
            route("/*/fc/*", "lambda"),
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

    // ---------- the redirect distribution: other names under another apex ----------
    // Every request answers with a redirect from its own copy of the viewer-request function (a function
    // on a plan's distribution can't be shared). It has an origin only because CloudFront requires one.
    // It waits for the site's distribution, which has to give up these names first.
    const redirect = redirectCertificate && new aws.cloudfront.Distribution("redirect-distribution", {
        enabled: true,
        comment: `${redirectHosts.join(", ")} -> ${canonical}`,
        aliases: redirectHosts,
        httpVersion: "http2and3",
        isIpv6Enabled: true,
        priceClass: "PriceClass_100",
        viewerCertificate: { acmCertificateArn: redirectCertificate.certificateArn, sslSupportMethod: "sni-only", minimumProtocolVersion: "TLSv1.2_2021" },
        origins: [{ originId: "s3", domainName: site.bucketRegionalDomainName, originAccessControlId: s3Oac.id }],
        defaultCacheBehavior: {
            targetOriginId: "s3",
            viewerProtocolPolicy: "allow-all",
            allowedMethods: ["GET", "HEAD"],
            cachedMethods: ["GET", "HEAD"],
            cachePolicyId: MANAGED.cachingOptimized,
            functionAssociations: [{ eventType: "viewer-request", functionArn: new aws.cloudfront.Function("viewer-request-redirect", {
                name: `${name}-viewer-request-redirect`,
                runtime: "cloudfront-js-2.0",
                comment: "Other names -> redirect to the domain",
                publish: true,
                code: viewerRequestCode(canonical, domain.redirects, ""),
            }).arn }],
        },
        restrictions: { geoRestriction: { restrictionType: "none" } },
    }, { dependsOn: [distribution] });

    for (const host of hosts) {
        for (const type of ["A", "AAAA"]) {
            new aws.route53.Record(`dns-${type}-${host}`, {
                zoneId: zone(host),
                name: host,
                type,
                aliases: [sameApex(host) || !redirect
                    ? { name: distribution.domainName, zoneId: distribution.hostedZoneId, evaluateTargetHealth: false }
                    : { name: redirect.domainName, zoneId: redirect.hostedZoneId, evaluateTargetHealth: false }],
            });
        }
    }

    // the owner's view of the plan's allowance (usage.ts; yarn usage for this month's exact totals)
    usageDashboard({ region: domain.aws.region, distributionId: distribution.id, webAcl: `${name}-web-acl`, fnName: fn.name });
    // and an email when something's wrong (alarms.ts)
    alarms({ name: fnName, fnName: fn.name, distributionId: distribution.id, topic: domain.aws.alarmTopic, planRequests: PLAN.requests });

    return { distributionId: distribution.id, redirectDistributionId: redirect?.id, webAclArn: webAcl.arn, functionName: fn.name };
}

// A region route: GET and HEAD only (read-only, same-origin pages need no preflight, and every request
// allowed is a cached one). Only what the cache key holds goes on to the origin (the query parameters
// the API reads; no viewer headers or cookies), so nothing outside the key can change an answer.
function route(pathPattern: string, targetOriginId: string, viewerRequestArn?: pulumi.Input<string>, cachePolicyId = MANAGED.cachingOptimized) {
    return {
        pathPattern,
        targetOriginId,
        viewerProtocolPolicy: "redirect-to-https",
        allowedMethods: ["GET", "HEAD"],
        cachedMethods: ["GET", "HEAD"],
        compress: true,
        cachePolicyId,
        responseHeadersPolicyId: MANAGED.securityHeaders,
        functionAssociations: viewerRequestArn ? [{ eventType: "viewer-request", functionArn: viewerRequestArn }] : [],
    };
}

// A DNS-validated certificate for hosts (the first is its name)
function validatedCertificate(id: string, hosts: string[], zone: (host: string) => string) {
    const certificate = new aws.acm.Certificate(id, { domainName: hosts[0], subjectAlternativeNames: hosts.slice(1), validationMethod: "DNS" });
    const records = hosts.map(host => {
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
    return new aws.acm.CertificateValidation(`${id}-validation`, { certificateArn: certificate.arn, validationRecordFqdns: records.map(r => r.fqdn) });
}
