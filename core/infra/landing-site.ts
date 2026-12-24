// An atlas's sites on the brand's domain, behind one CloudFront distribution (which owns the domain while
// there is one atlas): the landing page at /colorado/ and each region at /colorado/<region>/, their built
// files under those paths in the landing bucket (deploy.ts uploads them), and per region:
//   /colorado/<region>/api/*    its Lambda (the region's stack), through the function URL
//   /colorado/<region>/photo/*  its saved photo tiles in its data bucket, else the Lambda (which saves them)
// This stack grants itself what that needs from each region's stack: reading the data bucket's
// colorado/<region>/ objects, and calling the Lambda's URL. The regions' own distributions only redirect
// their old addresses here.
// Resource names are the ones the landing stack was created with, so its resources carry on.
import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { LandingSite } from "../build/site.ts";
import { regionPath } from "../config.ts";
import { zoneFor } from "./env.ts";
import { MANAGED, privateBucket, viewerRequestCode } from "./region-site.ts";

// enabled: false takes the site offline (CloudFront, certificate, DNS); the bucket stays.
export function landingProgram(landing: LandingSite, enabled: boolean) {
    return async () => {
        // not protected: the landing bucket holds only built files
        const site = privateBucket("site-bucket", landing.atlas.aws.siteBucket, false);
        if (!enabled) return { siteBucket: site.id };
        return { siteBucket: site.id, ...createSite(landing, site) };
    };
}

function createSite(landing: LandingSite, site: aws.s3.Bucket) {
    const { domain, path: base, legacyDomains: legacy, aws: target } = landing.atlas;
    const hosts = [domain, ...legacy];
    const name = target.project;
    const zone = (host: string) => zoneFor(landing.atlas, host);
    const aliased = (host: string, old: string) => host === target.legacyAliasHost ? { aliases: [{ name: old }] } : {};
    // ---------- certificate ----------
    // The site's name and its other names (redirected by the viewer-request function)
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
    // other names -> skieratlas.com/colorado/...; / -> /colorado/; /colorado/north -> /colorado/north/;
    // /colorado/north/ -> its index.html; /colorado/north/resorts -> resorts.html
    const regions = landing.regions.map(r => ({ region: r, path: regionPath(landing.atlas, r) }));
    const viewerRequest = new aws.cloudfront.Function("viewer-request", {
        name: `${name}-viewer-request`,
        runtime: "cloudfront-js-2.0",
        comment: "Other names -> redirect; extensionless page URLs -> .html",
        publish: true,
        code: viewerRequestCode(domain, `/${base}`, [`/${base}`, ...regions.map(r => r.path)]),
    });

    // ---------- the regions' API and photo tiles ----------
    const lambdaOac = new aws.cloudfront.OriginAccessControl("lambda-oac", {
        name: `${name}-lambda`, originAccessControlOriginType: "lambda", signingBehavior: "always", signingProtocol: "sigv4",
    });
    // /api answers set their own Cache-Control (e.g. 30 min for avalanche data); CloudFront follows it,
    // keyed on (and passing on) only the query parameters the API reads, so ?anything=else can't skip the
    // cache and run a Lambda: lat, lon, asOf (/api/avalanche), day (/api/caic-zones), r (a point)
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
    // Forecast files (server/index.js forecasts): remade hourly with Cache-Control max-age=300, which this
    // follows (5 minutes when absent, an hour at most); the address alone, compressed for the viewer
    const fcCache = new aws.cloudfront.CachePolicy("fc-cache", {
        name: `${name}-fc`,
        minTtl: 0, defaultTtl: 300, maxTtl: 3600,
        parametersInCacheKeyAndForwardedToOrigin: {
            enableAcceptEncodingGzip: true, enableAcceptEncodingBrotli: true,
            queryStringsConfig: { queryStringBehavior: "none" },
            headersConfig: { headerBehavior: "none" },
            cookiesConfig: { cookieBehavior: "none" },
        },
    });
    const perRegion = regions.map(({ region, path }) => {
        const id = region.id;
        const dataBucket = region.aws.dataBucket!;
        const fnUrl = aws.lambda.getFunctionUrlOutput({ functionName: region.aws.project });
        return {
            id, path, dataBucket, functionName: region.aws.project,
            origins: [
                // saved photo tiles (colorado/<region>/photo/<z>/<x>/<y>.jpg) and forecast files
                // (colorado/<region>/fc/<id>.json) in the region's data bucket
                { originId: `${id}-data`, domainName: `${dataBucket}.s3.${landing.atlas.aws.region}.amazonaws.com`, originAccessControlId: s3Oac.id },
                {
                    originId: `${id}-lambda`,
                    domainName: fnUrl.functionUrl.apply(u => new URL(u).host),
                    originAccessControlId: lambdaOac.id,
                    customOriginConfig: { httpPort: 80, httpsPort: 443, originProtocolPolicy: "https-only", originSslProtocols: ["TLSv1.2"], originReadTimeout: 30 },
                },
            ],
            // A photo tile comes from its saved copy; one not saved yet (S3 answers 403 under OAC) from the
            // Lambda, which fetches it from USGS once and saves it
            originGroup: { originId: `${id}-photo`, failoverCriteria: { statusCodes: [403, 404] }, members: [{ originId: `${id}-data` }, { originId: `${id}-lambda` }] },
            behaviors: [
                apiBehavior(`${path}/api/*`, `${id}-lambda`, apiCache.id, true),
                apiBehavior(`${path}/photo/*`, `${id}-photo`, photoCache.id, false),
                apiBehavior(`${path}/fc/*`, `${id}-data`, fcCache.id, false),
            ],
        };
    });

    const distribution = new aws.cloudfront.Distribution("distribution", {
        enabled: true,
        comment: domain,
        aliases: hosts,
        httpVersion: "http2and3",
        isIpv6Enabled: true,
        priceClass: "PriceClass_100",
        viewerCertificate: { acmCertificateArn: validation.certificateArn, sslSupportMethod: "sni-only", minimumProtocolVersion: "TLSv1.2_2021" },
        origins: [{ originId: "s3", domainName: site.bucketRegionalDomainName, originAccessControlId: s3Oac.id }, ...perRegion.flatMap(r => r.origins)],
        originGroups: perRegion.map(r => r.originGroup),
        orderedCacheBehaviors: perRegion.flatMap(r => r.behaviors),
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
        // S3 answers 403 for a missing key under OAC: send people to the landing page
        customErrorResponses: [{ errorCode: 403, responseCode: 404, responsePagePath: `/${base}/index.html`, errorCachingMinTtl: 60 }],
        restrictions: { geoRestriction: { restrictionType: "none" } },
    });

    for (const r of perRegion) {
        // Lambda accepts the URL call only from this distribution (both permissions are required for OAC)
        new aws.lambda.Permission(`${r.id}-invoke-url`, {
            function: r.functionName, action: "lambda:InvokeFunctionUrl", principal: "cloudfront.amazonaws.com",
            sourceArn: distribution.arn, functionUrlAuthType: "AWS_IAM",
        });
        new aws.lambda.Permission(`${r.id}-invoke`, {
            function: r.functionName, action: "lambda:InvokeFunction", principal: "cloudfront.amazonaws.com",
            sourceArn: distribution.arn, invokedViaFunctionUrl: true,
        });
        // The data bucket's objects under the region's path (photo tiles); its kv/ store stays private
        new aws.s3.BucketPolicy(`${r.id}-data-bucket-policy`, {
            bucket: r.dataBucket,
            policy: aws.iam.getPolicyDocumentOutput({
                statements: [{
                    sid: "AllowCloudFrontReadRegionPath",
                    principals: [{ type: "Service", identifiers: ["cloudfront.amazonaws.com"] }],
                    actions: ["s3:GetObject"],
                    resources: [`arn:aws:s3:::${r.dataBucket}${r.path}/*`],
                    conditions: [{ test: "StringEquals", variable: "AWS:SourceArn", values: [distribution.arn] }],
                }],
            }).json,
        });
    }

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
            }, aliased(host, `dns-${type}`));
        }
    }

    return { distributionId: distribution.id };
}

// A region's /api, /photo or /fc behavior. The API gets the viewer's headers (never Host: a function URL answers
// only to its own); the others send none, since they go to S3 first, which signs each request (OAC)
function apiBehavior(pathPattern: string, targetOriginId: string, cachePolicyId: pulumi.Input<string>, api: boolean) {
    return {
        pathPattern,
        targetOriginId,
        viewerProtocolPolicy: "redirect-to-https",
        allowedMethods: ["GET", "HEAD", "OPTIONS"], // read-only: nothing on the API changes state
        cachedMethods: ["GET", "HEAD"],
        compress: true,
        cachePolicyId,
        ...(api ? { originRequestPolicyId: MANAGED.allViewerExceptHost } : {}),
        responseHeadersPolicyId: MANAGED.securityHeaders,
    };
}
