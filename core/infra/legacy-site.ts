// An old per-region stack (legacy.config.ts regions), from when each region had its own address
// (north.coloradoskiatlas.com): now only a certificate, DNS and a CloudFront distribution that sends its old
// names to the region's path on the domain, with the visitor's saved data (core/infra/legacy-redirect.js).
// Its buckets are kept, as buckets are: the data bucket holds the region's record from before the move
// (copied into the domain's data bucket). The resource names are the ones each stack was created with.
// Retiring one: `yarn legacy teardown <site>` (buckets stay), then delete its legacy.config.ts entry.
import * as aws from "@pulumi/aws";
import type { DomainConfig, LegacyRegion } from "../config.ts";
import { MANAGED, legacyRedirectCode, privateBucket } from "./common.ts";
import { zoneFor } from "./env.ts";

/** target: the region's address ("https://skieratlas.com/colorado/north"); enabled: false takes the old
 * names offline and keeps the buckets */
export function legacyProgram(domain: DomainConfig, old: LegacyRegion, target: string, enabled: boolean) {
    return async () => {
        const site = privateBucket("site-bucket", old.siteBucket);
        const data = privateBucket("data-bucket", old.dataBucket);
        new aws.s3.BucketVersioning("data-bucket-versioning", { bucket: data.id, versioningConfiguration: { status: "Enabled" } });
        new aws.s3.BucketLifecycleConfiguration("data-bucket-lifecycle", {
            bucket: data.id,
            rules: [{ id: "expire-old-versions", status: "Enabled", filter: { prefix: "" }, noncurrentVersionExpiration: { noncurrentDays: 30 } }],
        });
        if (!enabled) return { siteBucket: site.id, dataBucket: data.id };
        return { siteBucket: site.id, dataBucket: data.id, distributionId: redirector(domain, old, target, site) };
    };
}

function redirector(domain: DomainConfig, old: LegacyRegion, target: string, site: aws.s3.Bucket) {
    const name = old.project;
    const [first, ...rest] = old.hosts;
    const zone = (host: string) => zoneFor(domain, host);
    // records first created without a host in their name, before the site had more than one address
    const aliased = (host: string, was: string) => host === old.recordAliasHost ? { aliases: [{ name: was }] } : {};
    const certificate = new aws.acm.Certificate("certificate", { domainName: first, subjectAlternativeNames: rest, validationMethod: "DNS" });
    const validationRecords = old.hosts.map(host => {
        const option = certificate.domainValidationOptions.apply(o => o.find(v => v.domainName === host)!);
        return new aws.route53.Record(`certificate-validation-${host}`, {
            zoneId: zone(host),
            name: option.resourceRecordName,
            type: option.resourceRecordType,
            records: [option.resourceRecordValue],
            ttl: 300,
            allowOverwrite: true,
        // delete before creating: see domain-site.ts
        }, { ...aliased(host, "certificate-validation"), deleteBeforeReplace: true });
    });
    const validation = new aws.acm.CertificateValidation("certificate-validation", {
        certificateArn: certificate.arn,
        validationRecordFqdns: validationRecords.map(r => r.fqdn),
    });
    // The function answers every request, so the bucket behind it is never read
    const s3Oac = new aws.cloudfront.OriginAccessControl("s3-oac", {
        name: `${name}-s3`, originAccessControlOriginType: "s3", signingBehavior: "always", signingProtocol: "sigv4",
    });
    const viewerRequest = new aws.cloudfront.Function("viewer-request", {
        name: `${name}-viewer-request`,
        runtime: "cloudfront-js-2.0",
        comment: `Old address -> ${target}/`,
        publish: true,
        code: legacyRedirectCode(target),
    });
    const distribution = new aws.cloudfront.Distribution("distribution", {
        enabled: true,
        comment: `${first} (moved to ${target}/)`,
        aliases: old.hosts,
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
    for (const host of old.hosts) {
        for (const type of ["A", "AAAA"]) {
            new aws.route53.Record(`dns-${type}-${host}`, {
                zoneId: zone(host),
                name: host,
                type,
                aliases: [{ name: distribution.domainName, zoneId: distribution.hostedZoneId, evaluateTargetHealth: false }],
            }, aliased(host, `dns-${type}`));
        }
    }
    return distribution.id;
}
