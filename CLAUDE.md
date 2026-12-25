# Ski Atlas: notes for Claude

Snowfall forecasts, avalanche conditions and backcountry terrain, on skieratlas.com. One shared core
(`core/`) builds every site from config: the United States home page (`home`), a state's atlas
(`atlases/<state>`, at `/<state>/`) and its regions (`atlases/<state>/regions/<region>`, at
`/<state>/<region>/`). README.md has the layout, commands, how it's served and the cost model. Read it
before changing anything structural.

## Rules that always apply

- **Nobody else can publish.** No CI, no GitHub Actions, no deploy roles, no stored credentials. Deploys run
  only on the owner's machine with their AWS profile (`yarn deploy`), and only when the owner asks. The
  Pulumi token lives in the git-ignored `.env`: never print it. `setupEnv` refuses to run under CI.
- **No invented data.** Every value in a config or data file needs a source: an official page, an agency
  API, a dataset. Write the source next to the value, as the existing configs do. If no source exists,
  leave the value out and say so; don't estimate.
- **No personal details** in the repo, in commits or in requests to outside services. The User-Agent is the
  generic `ski-atlas (https://github.com/johnnyhonda/ski-atlas)`. Commits use the repo-local identity and
  carry no attribution lines.
- **Respect each source's terms.** Never get around bot protection or rate limits. Open-Meteo's free tier is
  about 600 calls/min, 5,000/hour and 10,000/day per IP; `domain.config.ts` caps the site's use.
- **Ensembles stay every 6 hours and the forecast stays 15 days.** Don't propose 12-hourly ensembles or a
  shorter forecast as a saving.
- **Images stay full quality.** Lossless optimisation only (oxipng). Resort logos and home-tile photos are
  git-ignored (`logos/`) and published from the local copy; strip EXIF from photos first.
- **Every page passes its Content Security Policy** (`core/build/csp.ts`): no inline event handlers (use
  `data-fail` or `addEventListener`); inline scripts are hashed at build time.
- Don't delete files or stop processes you didn't start without asking.

## Page structure

Every level opens on a **map sheet** with the same parts: a back link to the level above (none on the US
page), the title and tagline over a scale bar, a map in a double-ruled frame with a link per place one level
down, and a foot (links, then sources).

- `core/build/sheet.ts` writes the head and foot of every sheet, and whole pages for the US and a state
  (`core/web/sheet/page.html` + `sheet/relief.css`; the US adds `sheet/us.css` and `sheet/us.js`).
- `core/web/css/sheet.css` styles all three levels; `core/web/css/home.css` adds a region's two-tile map.
- A region's sheet is `core/web/pages/index.html`, built by Vite with the region's app; `vite-plugin.ts`
  fills its `<!--sheet-head-->` and `<!--sheet-foot-->` from sheet.ts.
- `core/web/src/look.js` is the light / dark theme on every page (cookie `nca_look` on the domain; light is
  `<html data-theme="paper">`). `theme.js` follows it on region pages only: icons, tab bar, offline bar and
  service worker.

Change a shared part once, in sheet.ts or sheet.css, never per page. After a visual change, screenshot every
sheet (home, a state, a region) in both themes at desktop and phone width, compare against screenshots from
before, and look at the screenshots, not only the diff numbers.

## Adding a state: the playbook

The goal is to ship a state in one sitting. **No long-running job may block building, testing or
deploying.** Calibration and other slow data jobs run in the background and land later as their own small
commits and deploys. The app, its design and its engineering ship without them.

### 0. Decide before building (with the owner)
- The regions: group resorts the way skiers think of them, usually the avalanche center's zones grouped the
  way the state's ski association groups its resorts. Get the list approved before any data work.
- Any design change to the home or state pages: agree on it first, with a screenshot or sketch. Utah's home
  page went through three designs mid-build.
- The ship policy: what ships today, and what follows as updates.

### 1. Start the slow jobs first
- Calibration (`yarn tool <state>/<region> calibrate.py <point>`) downloads years of Open-Meteo archive data
  per point. Twenty points back to back hit the free hourly limit, and the last few then wait 40–50 minutes
  each. Start calibrations as soon as each point's location and SNOTEL station are known, paced, in the
  background, and keep building while they run.
- Terrain (`terrain.py`), reliefs (`resort_relief.py`, `home_topo.py`, `landing_relief.py`) take minutes;
  run them in the background too.

### 2. The atlas
1. `atlases/<id>/atlas.config.ts` with `defineAtlas`: name, place, USPS `state`, time zone, bounds, the
   avalanche centers (avalanche.org ids, and a `pointLink` template if the center has point pages), the
   landing map, and any non-NWS wind feed (`windFeeds`).
2. `landing.relief.bounds` and width, then `yarn tool <id> landing_relief.py` (it prints the height to set).
   Then `landing.cards`: where each region's cartouche sits, over open ground so the mountains stay in view.
   A compass spot (`nw w sw ne e se`) for all regions, or `{ default: "w", south: "nw" }` per region, or an
   exact `{ x, y }` (0–1 across the region's part of the map) for awkward shapes. Colorado uses the default
   (east, on the plains), Utah the west desert. Each region's part of the map is its `landing.bounds` cut to
   the state's outline, and the whole shape is the link.
3. Add the atlas to `domain.config.ts` `atlases`. The home page highlights its state automatically.
4. The avalanche center's logo in `atlases/<id>/public/logos/<center>.png` (from its official site).

### 3. Each region
1. `yarn new-region <state>/<region>`, then fill `region.config.ts` (primary point, SNOTEL, wind stations,
   avalanche centers most specific first, map areas, treeline bands, terrain boxes, `landing.bounds`).
2. `public/data/resorts.json`: each point's location, SNOTEL station and NWS grid, each from its source.
   Then `yarn tool <state>/<region> nws_zones.mjs`.
3. Resort logos: `regions/<region>/public/logos/<id>.png`, from each resort's official site icon, padded
   square and run through oxipng.
4. `tools/tours.json` where a backcountry source exists, then the terrain and relief tools.
5. `yarn check` names anything left from the template.

### 4. Ship what's ready
- `yarn check` refuses a region whose points lack a calibration. A point still calibrating moves to the
  region's `tools/pending-points.json`, with its full sourced entry, so the rest ships now. Re-add it later
  as its own commit: move the entry back into `resorts.json` (same order), run its calibration, put its
  name back in the region's text, re-render `og.jpg`, check, build, commit, deploy.
- Before deploying: `yarn check && yarn typecheck && yarn test`, `yarn build all`, `yarn budget` (the high
  end must stay under the Open-Meteo cap), then serve the built pages and load home, the state, each region,
  a forecast, resorts, backcountry and scorecard in a headless browser with the CSP on: no violations, no
  page errors. Screenshot the new pages for the owner.
- `yarn preview`, push, then the owner approves `yarn deploy`. Afterwards check the live pages, and the first
  data file of one point per region (it's made on that first request).

### 5. Follow-ups
- Each pending point, as calibrations land: one commit and one short deploy each.
- Region home-tile photos (`logos/tile-resorts-photo.webp`, `logos/tile-backcountry-photo.webp`) come from
  the owner; until then the tiles show without photos.
- List for the owner every value that came from a secondary source, or is only scheduled (opening dates),
  and every station that's far from its point.

## Lessons from Utah (2026-12-24)

Utah took over two hours, though the mechanical work (research, configs, terrain, reliefs, most
calibrations) was done in about one. The rest went on:

- **Calibration held up the whole state.** Four points were throttled by Open-Meteo for 40–53 minutes each,
  and `yarn check` refused to ship until every point had a calibration. Fix: start calibrations first and
  ship without the pending points (above). A paid Open-Meteo plan would raise the limit, but calibration
  runs only when a state is added, so the free fixes below come first.
- **Calibration does wasted work.** The temperature loop fetches seven forecast leads but uses only the
  first, and points that share a SNOTEL station and model grid cell compute the same calibration (several
  Utah pairs came out identical).
- **Design changed mid-build.** The home page went from two state cards to the lower 48 to the lower 48 with
  Alaska. Settle the design before building.
- **Instructions to the build agent flip-flopped** (stop, don't stop, defer points). Settle the ship policy
  up front, and have the agent commit what's ready rather than wait.
- **Duplicated page code caused bugs.** The US, state and region pages each had their own copy of the
  header, theme and styles, so a back link added to one leaked a gap into another. They now share
  sheet.ts and sheet.css (Page structure, above).

Planned, not built yet: a paced, resumable calibration queue; one calibration shared by points with the same
station and grid cell; temperature fetched for the first lead only, in the same request as precipitation; a
permanent download cache; shipping a point uncalibrated (labelled, on the raw model blend) and switching it
over when its calibration lands; one `yarn setup-region` command running the tools in order; a logo tool.
Until they exist, follow the playbook above by hand.
