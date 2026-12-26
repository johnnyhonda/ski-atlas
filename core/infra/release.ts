// yarn release: start a release (.github/workflows/release.yml) from the terminal and follow it.
//   yarn release              the next version: semantic-release picks it from the commits, deploys, tags
//   yarn release --dry-run    the next version and its notes; nothing deployed
//   yarn release v1.4.2       roll back: redeploy that release tag (no new version)
// The release builds what's on GitHub's main, so this stops if this checkout has changes or commits that
// aren't pushed. Only people with write access can start the workflow (GitHub refuses anyone else), and
// the GitHub CLI must be logged in as one of them (gh auth login).
import { execFileSync, spawnSync } from "node:child_process";
import { loadDomain, repoRoot } from "../build/site.ts";

const WORKFLOW = "release.yml";
const TAG = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

const git = (...args: string[]) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function release(args: string[]) {
    const domain = await loadDomain();
    const { github: repo, branch } = domain.release;
    const dryRun = args.includes("--dry-run");
    const tag = args.find(a => !a.startsWith("--"));
    if (tag && !TAG.test(tag)) throw new Error(`usage: yarn release [--dry-run] [v1.2.3]   (${tag} isn't a release tag)`);

    // The GitHub CLI as the repository's owner if it's logged in as them (it may hold several accounts)
    const owner = repo.split("/")[0];
    let token = "";
    try { token = execFileSync("gh", ["auth", "token", "--user", owner], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* gh's active account */ }
    const env = token ? { ...process.env, GH_TOKEN: token } : process.env;
    const gh = (...a: string[]) => execFileSync("gh", a, { encoding: "utf8", env, stdio: ["ignore", "pipe", "inherit"] }).trim();

    if (!tag) {
        if (git("status", "--porcelain")) throw new Error("This checkout has uncommitted changes: a release builds what's pushed to GitHub. Commit and push first.");
        git("fetch", "--quiet", "origin", branch);
        const here = git("rev-parse", "HEAD"), there = git("rev-parse", `origin/${branch}`);
        if (here !== there) {
            const ahead = Number(git("rev-list", "--count", `origin/${branch}..HEAD`));
            throw new Error(ahead
                ? `${ahead} commit(s) here aren't pushed: git push origin ${branch}, then yarn release`
                : `This checkout isn't at origin/${branch} (the release builds origin/${branch}): git pull, or check out ${branch}`);
        }
        if (git("tag", "--points-at", there).split("\n").some(t => TAG.test(t)))
            console.log(`origin/${branch} is already released (${git("tag", "--points-at", there)}): semantic-release will find nothing to do.`);
    } else if (!git("tag", "--list", tag)) {
        git("fetch", "--quiet", "--tags", "origin");
        if (!git("tag", "--list", tag)) throw new Error(`no release ${tag} (git tag --list 'v*')`);
    }

    const started = Date.now();
    gh("workflow", "run", WORKFLOW, "--repo", repo, "--ref", branch, "-f", `dry_run=${dryRun}`, "-f", `redeploy=${tag ?? ""}`);
    console.log(tag ? `Redeploying ${tag}...` : dryRun ? "Dry run started..." : "Release started...");

    // the run the dispatch made: the newest of this workflow, started after it
    let id = "";
    for (let i = 0; i < 20 && !id; i++) {
        await sleep(3000);
        const runs: { databaseId: number; createdAt: string }[] = JSON.parse(gh("run", "list", "--repo", repo, "--workflow", WORKFLOW, "--event", "workflow_dispatch", "--limit", "5", "--json", "databaseId,createdAt"));
        id = String(runs.find(r => Date.parse(r.createdAt) >= started - 10_000)?.databaseId ?? "");
    }
    if (!id) throw new Error(`The run didn't appear: https://github.com/${repo}/actions/workflows/${WORKFLOW}`);
    console.log(`https://github.com/${repo}/actions/runs/${id}`);
    const watched = spawnSync("gh", ["run", "watch", id, "--repo", repo, "--exit-status", "--compact", "--interval", "15"], { stdio: "inherit", env });

    // what semantic-release said: the version it chose (or that there was nothing to release)
    const log = spawnSync("gh", ["run", "view", id, "--repo", repo, "--log"], { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }).stdout ?? "";
    // (a dry run logs "Published release" too, though it publishes nothing)
    const said = log.split("\n").filter(l => /\[semantic-release\].*(next release version|no new version|There are no relevant changes|Published release|Release note for version)/i.test(l))
        .filter(l => !(dryRun && /Published release/i.test(l)))
        .map(l => l.replace(/^.*?\[semantic-release\]\s*(\[[^\]]+\]\s*)?/, "  "));
    if (said.length) console.log(said.join("\n"));
    if (watched.status !== 0) throw new Error(`The release failed: https://github.com/${repo}/actions/runs/${id}`);
    if (!dryRun) {
        if (!tag && said.some(l => /Published release/i.test(l))) {
            const latest = JSON.parse(gh("release", "view", "--repo", repo, "--json", "tagName,url"));
            console.log(`Released ${latest.tagName}: ${latest.url}`);
        }
        console.log(`Live: https://${domain.domain}/`);
    }
}
