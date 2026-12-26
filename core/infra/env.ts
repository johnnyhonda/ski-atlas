// Where AWS and Pulumi credentials come from. Two places only:
// - the owner's machine: the AWS profile named in domain.config.ts and the Pulumi token in the git-ignored
//   .env at the repo root (`yarn deploy` and the rest, by hand)
// - a release (.github/workflows/release.yml, started by the owner): short-lived credentials from GitHub's
//   OIDC token, which AWS and Pulumi Cloud trust only from this repository's production environment
//   (core/infra/access.ts). Nothing is stored in GitHub.
// A clone can build and run every site but has no way to publish one. Any other CI is refused here, though
// it's the trust policies, not this check, that keep others out.
import * as fs from "node:fs";
import * as path from "node:path";
import type { DomainConfig } from "../config.ts";
import { repoRoot } from "../build/site.ts";

// Pinned Pulumi CLI, plugins and PULUMI_HOME, private to this checkout (git-ignored)
export const pulumiDir = path.join(repoRoot, ".pulumi");

// Must run before any AWS or Pulumi client is created.
export function setupEnv(domain: DomainConfig) {
    const nodeMajor = Number(process.versions.node.split(".")[0]);
    if (nodeMajor < 22) throw new Error(`Node 22+ required, found ${process.versions.node} (nvm use)`);
    if (process.env.CI) {
        const workflow = process.env.GITHUB_WORKFLOW_REF ?? "";
        if (process.env.GITHUB_ACTIONS !== "true" || !workflow.includes("/.github/workflows/release.yml@") || process.env.GITHUB_REF !== `refs/heads/${domain.release.branch}`)
            throw new Error(`Deploys run from the owner's machine or the release workflow on ${domain.release.branch}, nowhere else`);
        // credentials are in the environment already (aws-actions/configure-aws-credentials, pulumi/auth-actions)
    } else {
        const envFile = path.join(repoRoot, ".env");
        if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
        process.env.AWS_PROFILE ??= domain.aws.profile;
    }
    process.env.AWS_REGION = domain.aws.region;
    process.env.AWS_DEFAULT_REGION = domain.aws.region;
}

// The Route 53 zone a host's records belong in
export const zoneFor = (domain: DomainConfig, host: string) => {
    const zone = Object.entries(domain.aws.zones).find(([name]) => host === name || host.endsWith(`.${name}`));
    if (!zone) throw new Error(`no Route 53 zone for ${host} in domain.config.ts aws.zones`);
    return zone[1];
};
