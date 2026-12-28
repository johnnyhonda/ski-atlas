# Ski Atlas: notes for Claude

Snowfall forecasts, avalanche conditions and backcountry terrain, on skieratlas.com. One shared core
(`core/`) builds every site from config: the United States home page (`home`), a state's atlas
(`atlases/<state>`, at `/<state>/`) and its regions (`atlases/<state>/regions/<region>`, at
`/<state>/<region>/`). README.md has the layout, commands, how it's served and the cost model. Read it
before changing anything structural.

## Rules that always apply

- **Only the owner can deploy.** Releases run on GitHub (`.github/workflows/release.yml`), started by hand by
  the owner (`yarn release`, or Run workflow); merges to `main` only run the checks. Credentials come from
  GitHub's OIDC token, trusted by AWS and Pulumi Cloud only from this repo's `production` environment on
  `main` (`core/infra/access.ts`); nothing is stored in GitHub. Only people with write access (the owner)
  can start a workflow. Never add `pull_request_target`, stored credentials, other environments trusted by
  the role, or collaborators; never let a workflow other than release.yml get the `production`
  environment. Pin every action to a commit (the repo refuses unpinned ones). `yarn access deploy` (who may
  release) runs only on the owner's machine. The release role reaches only Ski Atlas's own resources (the
  account holds other sites): a new kind of AWS resource in the domain stack needs its actions added in
  `core/infra/access.ts` first, or the release fails with AccessDenied, including its tag actions: every
  Ski Atlas resource carries `app=skieratlas` for Ski Atlas's own budget (README "Releasing"). Start a release only when the owner asks; `yarn deploy`
  from the owner's machine (AWS profile, Pulumi token in the git-ignored `.env`, never print it) is for
  emergencies.
- **Commit messages are Conventional Commits**, because they set the version (README "Releasing"):
  `feat: ...` for something visitors can see that's new, `fix: ...` for a bug, `perf:`, `refactor:`,
  `chore:` (data updates, calibrations, dependencies) and `build:` for the rest, `docs:`, `test:`, `ci:`
  for changes that shouldn't release on their own, and `!` after the type (`feat!:`) only for a change that
  breaks something for visitors (old links, stored favorites). Keep the summary plain and specific; details
  go in the body.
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
  git-ignored (`logos/`): their originals are in the private assets bucket and every served file is made
  from its original by profile (`assets.json`, `core/tools/normalize_image.py`, README "Images"). After
  adding or replacing one, `yarn assets import` then `yarn assets pull`; strip EXIF from photos first.
- **Every page passes its Content Security Policy** (`core/build/csp.ts`): no inline event handlers (use
  `data-fail` or `addEventListener`); inline scripts are hashed at build time.
- **The distribution is on CloudFront's Free flat-rate plan** (README "Flat-rate plan"): no charge past its
  allowance. Keep it eligible: managed cache policies only, no Origin Shield or origin failover, no price
  class below `PriceClass_All`, the WAF web ACL attached, one apex domain, at most five cache behaviors
  (the default included: all five are in use) and five WAF rules (four in use). AWS refused a rate rule
  scoped to one path (`WAFFeatureNotIncludedInPricingPlanException`), so rate limits can only be per address
  across the whole site. A change AWS refuses for a plan
  distribution fails the deploy. Its allowance (1M requests, 100 GB a month) is counted in requests first:
  a page change that adds files or requests per visit needs a reason (README "Requests are the plan's
  tight limit"). `yarn usage` shows the month so far.
- **Ski Atlas never depends on `ski-atlas-opendata`** (the separate repo, public under MIT, that may replace Open-Meteo calls;
  `docs/plan-replace-open-meteo.md`): no package, submodule, import or CI step from it. Ski Atlas only
  reads the files it writes to S3, behind a per-model switch that defaults to Open-Meteo and falls back to
  it, so Ski Atlas builds, deploys and runs the same without it.
- Don't delete files or stop processes you didn't start without asking.

## Page structure

Every level opens on a **map sheet** with the same parts: a back link to the level above (none on the US
page), the title and tagline over a scale bar, a map in a double-ruled frame with a link per place one level
down. No foot: sources, credits and donations are to get pages of their own. The one exception is the home
page's quiet version line under the map (`core/build/version.ts`).

- `core/build/sheet.ts` writes the head of every sheet, and whole pages for the US and a state
  (`core/web/sheet/page.html` + `sheet/relief.css`; the US adds `sheet/us.css` and `sheet/us.js`).
- `core/web/css/sheet.css` styles all three levels; `core/web/css/home.css` adds a region's two-tile map.
- Every page carries the visitor check-in (`core/web/src/checkin.js`, inlined after look.js): at most one
  request a day per device, nothing about the visitor sent or kept (README "The usage page"). Keep it that
  way: no cookies, identifiers, IPs or third-party analytics. `/admin/` (`core/build/admin.ts`) is the
  owner's usage page, its data behind the key in SSM (`yarn admin-link`); it isn't linked from any page.
- The US sheet adds a star button beside the light / dark switch: it opens `/favorites/` (`core/build/favorites.ts`,
  `sheet/favorites.js`): the Snowfall cards of every point starred on any region's Snowfall page. Each region's
  build emits `cards.js` (`core/web/src/entries/cards.js`), which draws its cards with its own forecast
  settings; the page imports it for each region with stars. Stars stay on the device, per region (localStorage
  `<cachePrefix>.favResorts`); the button fills in once anything is starred.
- A state's sheet adds an (i) button beside the light / dark switch (`core/web/sheet/state.js`): it shrinks
  the region cartouches to their names so the map shows on phones, kept on the device (localStorage
  `nca_cards`).
- A region's sheet is `core/web/pages/index.html`, built by Vite with the region's app; `vite-plugin.ts`
  fills its `<!--sheet-head-->` from sheet.ts.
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
- Calibration downloads years of Open-Meteo archive data per point (about 160 weighted calls a point, under
  100 for a second point on the same SNOTEL station). As soon as a region's points have their location and
  SNOTEL station, start its queue: `yarn tool <state>/<region> calibrate_queue.py --background` (or
  `yarn tool <state> calibrate_queue.py --background` for every region of the state). It calibrates every
  point without a calibration file, one at a time, paced under Open-Meteo's free limits (a ledger in
  `.build/cache/calibration/` shared by every calibration on the machine), logs to
  `.build/cache/calibration/queue-<site>.log`, and resumes where it stopped: finished points are skipped and
  downloads are cached for good. `--list` shows what's left. Keep building while it runs; nothing waits on it.
- `yarn setup-region <state>/<region>` starts that queue, then runs the region's data tools in order
  (`nws_zones.mjs`, `terrain.py`, `resort_relief.py`, `home_topo.py`, the link previews: the region's `og.jpg` and each page's `og-<page>.jpg`, from `core/build/previews.ts`), skipping any
  whose output is already there (`--force` redoes them). They take minutes; run it in the background when
  there's other work.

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
   A region with little skiing over a lot of ground can be cut off the map and drawn whole in an inset
   (`landing.inset`, rendered with `yarn tool <id> landing_relief.py <region>`): Utah's map stops at 39.75 N
   so the north and central fill it, and the south is a strip with the inset. For a state about as wide as
   it's tall, `landing.keepInView` sets the part of the width phones always show (Wyoming, Utah).
3. Add the atlas to `domain.config.ts` `atlases`. The home page highlights its state automatically.
4. The avalanche center's logo in `atlases/<id>/public/logos/<center>.png` (from its official site), then
   `yarn assets import && yarn assets pull`.

### 3. Each region
1. `yarn new-region <state>/<region>`, then fill `region.config.ts` (primary point, SNOTEL, wind stations,
   avalanche centers most specific first, map areas, treeline bands, terrain boxes, `landing.bounds`).
2. `public/data/resorts.json`: each point's location, SNOTEL station and NWS grid, each from its source.
   Start the calibration queue now (step 1).
3. `tools/tours.json` where a backcountry source exists and `tools/home_topo.json`, then
   `yarn setup-region <state>/<region>` (NWS zones, terrain, reliefs, home map, link preview).
4. Resort logos: `yarn tool <state>/<region> logos.py` takes each resort's icon from its own site
   (apple-touch-icon, then `link rel=icon`, then og:image), padded square and recompressed losslessly into
   `public/logos/<id>.png`, and lists what it couldn't get (robots.txt, bot protection, SVG only). Look at each
   logo; an og:image is often a photo. Then `yarn assets import && yarn assets pull` stores the originals and
   makes the served files (trimmed, square, at most 192 px). Never commit `logos/`.
5. `yarn check` names anything left from the template, and warns about points without a calibration.
6. Snow reports: add each resort to `core/server/snow-reports/<state>.js` (README there): its own report's
   24 h snowfall, or `null` with the reason (terms that forbid automated access, bot protection, a token
   feed, no report). `yarn test` fails on a resort without an entry; check with
   `yarn tool <state>/<region> snow_reports.mjs`.

### 4. Ship what's ready
- A point still calibrating ships with the rest: `yarn check` only warns, and the point's forecast is the raw
  model blend (no per-model factors, equal weights, no temperature bias) with a "Not calibrated yet" pill on
  its forecast and resorts cards (`SiteConfig.uncalibrated`, set at build time). When its
  `<id>_calibration.json` lands, commit it on its own, rebuild and deploy: the point switches over with no
  other change. Never stand in a neighbouring point's calibration (the owner's call, not approved).
- Before deploying: `yarn check && yarn typecheck && yarn test`, `yarn build all`, `yarn budget` (the high
  end may exceed the Open-Meteo cap: the cap protects the free tier, and the budget prints the share of the
  worst case it covers; the owner accepted this with Wyoming, and a paid plan may come later), then serve the built pages and load home, the state, each region,
  a forecast, resorts, backcountry and scorecard in a headless browser with the CSP on: no violations, no
  page errors. Screenshot the new pages for the owner.
- `yarn preview`, push, then the owner approves `yarn release`. Afterwards check the live pages, and the first
  data file of one point per region (it's made on that first request).

### 5. Follow-ups
- Each calibration as it lands (the queue's log says when): one commit and one short deploy, or one for
  several.
- Region home-tile photos (`logos/tile-resorts-photo.webp`, `logos/tile-backcountry-photo.webp`) come from
  the owner; until then the tiles show without photos.
- List for the owner every value that came from a secondary source, or is only scheduled (opening dates),
  and every station that's far from its point.

## Lessons from Utah (2026-12-24)

Utah took over two hours, though the mechanical work (research, configs, terrain, reliefs, most
calibrations) was done in about one. The rest went on:

- **Calibration held up the whole state.** Four points were throttled by Open-Meteo for 40–53 minutes each,
  and `yarn check` refused to ship until every point had a calibration. Fixed: the paced background queue,
  and points ship uncalibrated, labelled (above). A paid Open-Meteo plan would raise the limit, but
  calibration runs only when a state is added.
- **Calibration did wasted work.** The temperature loop fetched seven forecast leads but used only the
  first, and points sharing a SNOTEL station computed the same temperature correction (several Utah pairs
  came out identical). Fixed: temperature comes for the first lead only, in the same request as
  precipitation (a point went from 361 weighted Open-Meteo calls to 163, and to 93 on a station already
  done), points on one station share one temperature computation, and archive downloads are cached for
  good (`.build/cache/calibration/`), with the output unchanged byte for byte.
- **Design changed mid-build.** The home page went from two state cards to the lower 48 to the lower 48 with
  Alaska. Settle the design before building.
- **Instructions to the build agent flip-flopped** (stop, don't stop, defer points). Settle the ship policy
  up front, and have the agent commit what's ready rather than wait.
- **Duplicated page code caused bugs.** The US, state and region pages each had their own copy of the
  header, theme and styles, so a back link added to one leaked a gap into another. They now share
  sheet.ts and sheet.css (Page structure, above).

Built since: the paced, resumable calibration queue (`calibrate_queue.py`); temperature for the first lead
only, in the precipitation request; one temperature computation per SNOTEL station; the permanent download
cache (`calib_fetch.py`); shipping a point uncalibrated, labelled; `yarn setup-region`; the logo tool
(`logos.py`). Not built: sharing the precipitation part between points in the same model grid cells. No two
points so far had the same precipitation data, so it would save nothing yet.

## Lessons from Wyoming (2026-12-25)

Wyoming (two regions, 13 points) went from an empty atlas to built, tested and screenshotted in about an hour,
with every calibration landed: the queue took about 12 minutes for all 13 points and never blocked anything.

- **Settled up front, nothing flip-flopped**: regions = the two avalanche centers, ship uncalibrated, the
  budget over the cap accepted. Keep doing this.
- **`yarn new-region` doesn't give a region everything it needs.** Before `yarn setup-region`, add by hand
  (copy a Utah region's and rename): `public/badge.svg` and `public/manifest.webmanifest` (the region's
  name), `public/data/avalanche_paths.geojson` (empty with a note, unless a sourced path layer exists) and
  `public/data/avalanche_zones.geojson` (the offline snapshot of the center's map-layer zones); for a new
  state also `atlases/<id>/public/icon-*.png` and `atlases/<id>/data/avalanche_deaths.json` (empty with a
  note). terrain.py stops without the paths and deaths files. Worth folding into the template and scaffold.
- **Many ski areas have no ridgetop wind station.** A point's wind is its nearest station's only within 50 km
  (`core/server/index.js` WIND_MAX_KM), else none. The first station is the primary's wind correction, so
  pick a primary with a close SNOTEL *and* a close wind station (Wyoming east's is Hogadon for that reason).
- **Not every resort has an OpenStreetMap outline or published base and peak.** Pine Creek's point is on its
  chairlift at mid height; Meadowlark's and Hogadon's at the middle of the ground inside their outline. Say
  which in resorts.json `sources.point`, and leave `base_ft`/`peak_ft` null where no source gives them (the
  app doesn't use them).
- **Some resort sites refuse automated readers** (Snow King, White Pine, Antelope Butte gave 403s). Don't get
  around it: leave the value out or use a named secondary source, and list it for the owner.
- **Wide states crop hard on phones**: a map 78% of the screen tall showed under half of Wyoming's width,
  and the points on the Idaho line fell off. Wyoming now sets `landing.keepInView: [west, east]` (0–1 across
  the map) instead of `phoneFocusX`: a cropped map is never taller than shows that span, so every point
  stays in view. Use it for any state about as wide as it's tall. Screenshot
  phone and desktop after each `landing.cards` change; an exact `{x, y}` spot falls back to its compass
  quarter on phones.

## Lessons from Montana (2026-12-25)

Montana (three regions, 17 points, the plains cut off at 108.5 W) was researched by three agents in parallel,
one per region, while the atlas, relief and center logos were done alongside. It went from approval to built
and tested in about an hour.

- **Brief one agent per region** with the approved points, the region's `landing.bounds`, its avalanche
  centers and cache prefix settled up front, and the Wyoming files as the example. Each agent checks the
  points still operate (Maverick was closed by a fire and left out).
- **An unfinished region no longer blocks its siblings' tools.** `yarn tool` and `yarn setup-region` load
  with `finished = false`, which now skips a region with TODOs left instead of failing on its template values,
  so each region's setup can start as soon as its own data is in. `yarn check` and builds still refuse it.
- **One calibration queue runs at a time.** A queue started while another runs exits (each `setup-region`
  starts one), so once every region's points are in, run one state-wide queue after the running one ends:
  `yarn tool <state> calibrate_queue.py`. Calibrating while testing pages locally gets the dev server
  rate-limited by Open-Meteo (429, 503 on fc/ files); the Lambda calls from AWS and isn't affected.
- **The zone snapshot** (`public/data/avalanche_zones.geojson`) is the server's own format: build the
  region, `yarn serve` it and save `/api/zones` with the snapshot's `source` line. Not the raw map-layer.
- **Look at every logo, and set a missing one to `"logo": null`** rather than leaving the path, which costs a
  404 request per visit. Snowbowl's og:image was a photo; Big Sky and Great Divide host their icons on other
  services, which logos.py refuses; Showdown refused automated readers.
- **A narrow region tile on phones** (Montana's Southwest, about 150 px) shows its name and link only
  (`relief.css`, a container query under 160 px). Wyoming's 180 px tiles keep their lists.
