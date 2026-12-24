// Local-only deploy environment. There is no CI: deploys run on the owner's machine with the AWS profile
// named in domain.config.ts and the Pulumi token from the git-ignored .env at the repo root, so a
// clone of the repo can build and run every site but can't publish one.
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
    if (process.env.CI) throw new Error(`Deploys run only from a local machine with the ${domain.aws.profile} AWS profile`);
    const envFile = path.join(repoRoot, ".env");
    if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
    process.env.AWS_PROFILE ??= domain.aws.profile;
    process.env.AWS_REGION = domain.aws.region;
    process.env.AWS_DEFAULT_REGION = domain.aws.region;
}

// The Route 53 zone a host's records belong in
export const zoneFor = (domain: DomainConfig, host: string) => {
    const zone = Object.entries(domain.aws.zones).find(([name]) => host === name || host.endsWith(`.${name}`));
    if (!zone) throw new Error(`no Route 53 zone for ${host} in domain.config.ts aws.zones`);
    return zone[1];
};
