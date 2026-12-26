// The version a build is of, shown at the foot of the home page. Nothing is written per release: a release
// (yarn release, .github/workflows/release.yml) sets SITE_VERSION to the tag semantic-release made, and any
// other build asks git (the nearest v* tag, how far past it, and whether files were changed since), so the
// same code shows the right version on any distribution it's deployed to.
import { execFileSync } from "node:child_process";
import { repoRoot } from "./site.ts";

export interface BuildVersion {
    /** v1.4.0, or for a build between releases v1.4.0-3-gabc1234(-dirty), or a commit, or "dev" */
    version: string;
    /** true when the build is exactly a release tag */
    release: boolean;
}

const RELEASE = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

export function buildVersion(): BuildVersion {
    const given = process.env.SITE_VERSION?.trim();
    if (given) return { version: given, release: RELEASE.test(given) };
    try {
        const version = execFileSync("git", ["describe", "--tags", "--match", "v*", "--always", "--dirty"], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
        // describe gives the tag alone only when the commit is the tag and nothing was changed since
        return { version, release: RELEASE.test(version) && !version.endsWith("-dirty") };
    } catch {
        return { version: "dev", release: false };
    }
}
