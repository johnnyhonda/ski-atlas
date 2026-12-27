// Pieces both kinds of stack use: AWS's managed CloudFront policies, a private bucket, and the CloudFront
// functions' code with their settings filled in.
import * as fs from "node:fs";
import * as path from "node:path";
import * as aws from "@pulumi/aws";

// AWS-managed CloudFront policies, by id
export const MANAGED = {
    cachingOptimized: "658327ea-f89d-4fab-a63d-7e88639e58f6",
    securityHeaders: "67f7725c-6f97-4210-82d7-5512b31e9d03",       // HSTS etc.
    cachingDisabled: "4135ea2d-6df8-44a3-9df3-4b5a84be39ad",
};

/** The budgets of a ladder (core/infra/access.ts budgetLadder): each budget's steps, five at most */
export function budgetSteps({ stepUsd, upToUsd }: { stepUsd: number; upToUsd: number }): number[][] {
    if (!(stepUsd > 0) || upToUsd < stepUsd) throw new Error("aws.budgetLadder: stepUsd above 0, upToUsd at least stepUsd");
    const steps = Array.from({ length: Math.floor(upToUsd / stepUsd) }, (_, i) => (i + 1) * stepUsd);
    return Array.from({ length: Math.ceil(steps.length / 5) }, (_, i) => steps.slice(i * 5, i * 5 + 5));
}
/** A ladder budget's name: skieratlas-spent-5-25 */
export const budgetName = (tag: string, ladder: string, steps: number[]) => `${tag}-${ladder}-${steps[0]}-${steps[steps.length - 1]}`;

/** A bucket nobody reads directly: CloudFront reads what a bucket policy allows, through origin access control */
export function privateBucket(id: string, bucket: string, protect = true, { tags, ...opts }: { provider?: aws.Provider; tags?: Record<string, string> } = {}) {
    const b = new aws.s3.Bucket(id, { bucket, tags }, { ...opts, ...(protect ? { protect: true } : {}) });
    new aws.s3.BucketPublicAccessBlock(`${id}-public-access-block`, {
        bucket: b.id, blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: true, restrictPublicBuckets: true,
    }, opts);
    new aws.s3.BucketOwnershipControls(`${id}-ownership`, { bucket: b.id, rule: { objectOwnership: "BucketOwnerEnforced" } }, opts);
    new aws.s3.BucketServerSideEncryptionConfiguration(`${id}-encryption`, {
        bucket: b.id, rules: [{ applyServerSideEncryptionByDefault: { sseAlgorithm: "AES256" } }],
    }, opts);
    return b;
}

const code = (file: string, tokens: Record<string, string>) =>
    Object.entries(tokens).reduce((s, [k, v]) => s.replaceAll(k, v), fs.readFileSync(path.join(import.meta.dirname, file), "utf8"));

/** The domain's viewer-request function (core/infra/viewer-request.js) */
export const viewerRequestCode = (canonical: string, redirects: Record<string, string>, home: string, moved: Record<string, string> = {}) =>
    code("viewer-request.js", { __CANONICAL_HOST__: canonical, __REDIRECTS__: JSON.stringify(redirects), __HOME__: home, __MOVED__: JSON.stringify(moved) });

