// An atlas's landing page (skieratlas.com/colorado/): its built files under colorado/ in a private S3 bucket
// behind CloudFront, which owns the brand's domain while there is one atlas.
// Resource names are the ones the landing stack was created with, so its resources carry on.
import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { LandingSite } from "../build/site.ts";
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
    // other names -> skieratlas.com/colorado/...; / -> /colorado/; /colorado/ -> /colorado/index.html
    const viewerRequest = new aws.cloudfront.Function("viewer-request", {
        name: `${name}-viewer-request`,
        runtime: "cloudfront-js-2.0",
        comment: "Other names -> redirect; extensionless page URLs -> .html",
        publish: true,
        code: viewerRequestCode(domain, `/${base}`),
    });

    const distribution = new aws.cloudfront.Distribution("distribution", {
        enabled: true,
        comment: domain,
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
        // S3 answers 403 for a missing key under OAC: send people to the landing page
        customErrorResponses: [{ errorCode: 403, responseCode: 404, responsePagePath: `/${base}/index.html`, errorCachingMinTtl: 60 }],
        restrictions: { geoRestriction: { restrictionType: "none" } },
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
            }, aliased(host, `dns-${type}`));
        }
    }

    return { distributionId: distribution.id };
}
