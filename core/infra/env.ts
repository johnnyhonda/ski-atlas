// Local-only deploy environment. There is no CI: deploys run on the owner's machine with the AWS profile
// named in the atlas's config and the Pulumi token from the git-ignored .env at the repo root, so a
// clone of the repo can build and run every site but can't publish one.
import * as fs from "node:fs";
import * as path from "node:path";
import type { AtlasConfig } from "../config.ts";
import { repoRoot } from "../build/site.ts";

// Pinned Pulumi CLI, plugins and PULUMI_HOME, private to this checkout (git-ignored)
export const pulumiDir = path.join(repoRoot, ".pulumi");

// Must run before any AWS or Pulumi client is created.
export function setupEnv(atlas: AtlasConfig) {
    const nodeMajor = Number(process.versions.node.split(".")[0]);
    if (nodeMajor < 22) throw new Error(`Node 22+ required, found ${process.versions.node} (nvm use)`);
    if (process.env.CI) throw new Error(`Deploys run only from a local machine with the ${atlas.aws.profile} AWS profile`);
    const envFile = path.join(repoRoot, ".env");
    if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
    process.env.AWS_PROFILE ??= atlas.aws.profile;
    process.env.AWS_REGION = atlas.aws.region;
    process.env.AWS_DEFAULT_REGION = atlas.aws.region;
}

// The Route 53 zone a host's records belong in
export const zoneFor = (atlas: AtlasConfig, host: string) => {
    const zone = Object.entries(atlas.aws.zones).find(([name]) => host === name || host.endsWith(`.${name}`));
    if (!zone) throw new Error(`no Route 53 zone for ${host} in atlas.config.ts aws.zones`);
    return zone[1];
};
