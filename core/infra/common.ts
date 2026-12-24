// Pieces both kinds of stack use: AWS's managed CloudFront policies, a private bucket, and the CloudFront
// functions' code with their settings filled in.
import * as fs from "node:fs";
import * as path from "node:path";
import * as aws from "@pulumi/aws";

// AWS-managed CloudFront policies, by id
export const MANAGED = {
    cachingOptimized: "658327ea-f89d-4fab-a63d-7e88639e58f6",
    securityHeaders: "67f7725c-6f97-4210-82d7-5512b31e9d03",       // HSTS etc.
    allViewerExceptHost: "b689b0a8-53d0-40ab-baf2-68738e2966ac",   // required for a Lambda function URL origin
};

/** A bucket nobody reads directly: CloudFront reads what a bucket policy allows, through origin access control */
export function privateBucket(id: string, bucket: string, protect = true) {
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

const code = (file: string, tokens: Record<string, string>) =>
    Object.entries(tokens).reduce((s, [k, v]) => s.replaceAll(k, v), fs.readFileSync(path.join(import.meta.dirname, file), "utf8"));

/** The domain's viewer-request function (core/infra/viewer-request.js) */
export const viewerRequestCode = (canonical: string, redirects: Record<string, string>, home: string) =>
    code("viewer-request.js", { __CANONICAL_HOST__: canonical, __REDIRECTS__: JSON.stringify(redirects), __HOME__: home });

/** An old address's function: everything redirects (or moves its saved data) to target (core/infra/legacy-redirect.js) */
export const legacyRedirectCode = (target: string) => code("legacy-redirect.js", { __TARGET__: target });
