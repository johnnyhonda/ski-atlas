// yarn new-region <atlas>/<id>: start a region from core/templates/region, list it in the atlas's config,
// and print what's left. The template's TODOs fail `yarn check` until each is filled with a sourced value,
// so a half-made region can't be deployed by accident.
import * as fs from "node:fs";
import * as path from "node:path";
import { atlasesDir, coreDir, loadAll } from "../build/site.ts";

export async function newRegion(id: string | undefined) {
  const [atlasId, regionId] = (id || "").split("/");
  if (!atlasId || !regionId || !/^[a-z0-9][a-z0-9-]*$/.test(regionId)) throw new Error("usage: yarn new-region <atlas>/<region id, a lowercase slug>");
  const atlasFile = path.join(atlasesDir, atlasId, "atlas.config.ts");
  if (!fs.existsSync(atlasFile)) throw new Error(`no atlas "${atlasId}": create atlases/${atlasId}/atlas.config.ts first (README, "Adding an atlas")`);
  const dir = path.join(atlasesDir, atlasId, "regions", regionId);
  if (fs.existsSync(dir)) throw new Error(`${path.relative(process.cwd(), dir)} already exists`);
  // a cache prefix nobody has: the atlas's and region's initials, then a number if needed
  const { atlases } = await loadAll();
  const taken = new Set(atlases.flatMap(a => a.regions.map(r => r.cachePrefix)));
  const base = `${regionId[0]}${atlasId.slice(0, 2)}`;
  let prefix = base;
  for (let n = 2; taken.has(prefix); n++) prefix = `${base}${n}`;
  fs.cpSync(path.join(coreDir, "templates", "region"), dir, { recursive: true });
  const config = path.join(dir, "region.config.ts");
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replaceAll("{{ID}}", regionId).replaceAll("{{PREFIX}}", prefix).replaceAll("{{NAME}}", regionId));
  // list it last in the atlas's regions
  const src = fs.readFileSync(atlasFile, "utf8");
  const listed = src.replace(/(\n\s*regions:\s*\[)([^\]]*)\]/, (_m, head, items) => `${head}${items.trim() ? `${items.trimEnd()}, ` : ""}"${regionId}"]`);
  if (listed === src) throw new Error(`couldn't find regions: [...] in ${atlasFile}: add "${regionId}" to it`);
  fs.writeFileSync(atlasFile, listed);
  console.log(`Created atlases/${atlasId}/regions/${regionId} (cachePrefix "${prefix}") and listed it in atlas.config.ts.
Next (README, "Adding a region"): fill region.config.ts and public/data/resorts.json, calibrate each point,
build the terrain, check with \`yarn check\` and \`yarn serve ${atlasId}/${regionId}\`, then \`yarn deploy\`.`);
}
