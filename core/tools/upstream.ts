// yarn upstream: what's changed in Matt Sanford's wasatch-bc-atlas (this project's origin) since the
// commit UPSTREAM.md last records, file by file, with the file here each one maps to. It only reads:
// porting a change is done by hand, then the new commit is recorded in UPSTREAM.md.
//
//   yarn upstream            commits and changed files since the recorded commit
//   yarn upstream --diff     the same, with each file's diff
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const root = path.resolve(import.meta.dirname, "..", "..");
const URL = "https://github.com/skitech007/wasatch-bc-atlas";
const dir = path.join(root, ".build", "upstream");
const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });

const recorded = fs.readFileSync(path.join(root, "UPSTREAM.md"), "utf8").match(/^Last reviewed: `([0-9a-f]{7,40})`/m)?.[1];
if (!recorded) throw new Error("UPSTREAM.md has no 'Last reviewed: `<commit>`' line");

// Where each upstream file went. Not listed: Utah-only files (alta-mountain.svg, terrain_wasatch.py,
// tools/tours.json, wrangler.jsonc), which have their own counterparts per region or none.
const MAP: [RegExp, string][] = [
  [/^(app|avalanche|dem|forecast|resorts|risk|scorecard|snowbars|tile-worker)\.js$/, "core/web/src/$1.js"],
  [/^theme\.js$/, "core/web/src/theme.js"],
  [/^(alerts\.js|worker\/push\.js|tools\/push_check\.mjs)$/, "(not ported: powder alerts, web push)"],
  [/^(snow|forecast-data)\.js$/, "core/forecast/$1.js"],
  [/^(\w+)\.css$/, "core/web/css/$1.css"],
  [/^(\w+)\.html$/, "core/web/pages/$1.html"],
  [/^sw\.js$/, "core/web/sw.js (a template: SHELL is generated)"],
  [/^worker\/index\.js$/, "core/server/index.js (Cloudflare worker → Lambda; KV → core/server/cache.js)"],
  [/^tools\/terrain_wasatch\.py$/, "core/tools/terrain.py (boxes in each region's config)"],
  [/^tools\/(alta_plot_history\.py|snow_ratio\.py|model_test\.py|backtest_snow\.mjs|tours\.json)$/, "(Utah only: not ported)"],
  [/^tools\/(.+)$/, "core/tools/$1"],
  [/^(icon-\d+\.png|badge\.svg|manifest\.webmanifest)$/, "atlases/<atlas>/public or regions/<region>/public"],
];
const mapped = (f: string) => {
  for (const [re, to] of MAP) if (re.test(f)) return f.replace(re, to);
  return /^(data|img|tiles|logos|lib)\//.test(f) ? "(Utah data: not ported)" : "(no counterpart)";
};

if (!fs.existsSync(dir)) execFileSync("git", ["clone", "-q", "--filter=blob:none", URL, dir], { stdio: "inherit" });
else git("fetch", "-q", "origin");
const head = git("rev-parse", "--short", "origin/HEAD").trim();
const log = git("log", "--format=%h %cs %s", `${recorded}..origin/HEAD`).trim();
if (!log) {
  console.log(`Up to date: ${URL} is at ${head}, the commit UPSTREAM.md records.`);
} else {
  console.log(`${URL}: ${log.split("\n").length} commit(s) since ${recorded}\n\n${log}\n`);
  const files = git("diff", "--name-only", recorded, "origin/HEAD").trim().split("\n");
  const w = Math.max(...files.map(f => f.length));
  for (const f of files) console.log(`  ${f.padEnd(w)}  →  ${mapped(f)}`);
  if (process.argv.includes("--diff")) console.log("\n" + git("diff", recorded, "origin/HEAD", "--", ...files.filter(f => !/^(data|img|tiles|logos|lib)\//.test(f))));
  console.log(`\nAfter porting, set 'Last reviewed' in UPSTREAM.md to ${head}.`);
}
