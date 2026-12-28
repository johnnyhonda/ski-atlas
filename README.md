# Ski Atlas

Snowfall forecasts, avalanche conditions and backcountry terrain maps for ski regions. Every site is
built from one shared core, and each region supplies only its own config and data.

Live: [skieratlas.com](https://skieratlas.com/), with
[Colorado](https://skieratlas.com/colorado/) ([north](https://skieratlas.com/colorado/north/),
[central](https://skieratlas.com/colorado/central/), [south](https://skieratlas.com/colorado/south/)),
[Utah](https://skieratlas.com/utah/) ([north](https://skieratlas.com/utah/north/),
[central](https://skieratlas.com/utah/central/), [south](https://skieratlas.com/utah/south/); added 2026-12-24),
[Wyoming](https://skieratlas.com/wyoming/) ([west](https://skieratlas.com/wyoming/west/),
[east](https://skieratlas.com/wyoming/east/); added 2026-12-25) and
[Montana](https://skieratlas.com/montana/) ([northwest](https://skieratlas.com/montana/northwest/),
[west central](https://skieratlas.com/montana/west-central/), [southwest](https://skieratlas.com/montana/southwest/); added 2026-12-25). coloradoskiatlas.com redirects to Colorado's
(`domain.config.ts` `redirects`).

Derived from Matt Sanford's [wasatch-bc-atlas](https://github.com/skitech007/wasatch-bc-atlas) (MIT).
See [NOTICE](NOTICE) and [UPSTREAM.md](UPSTREAM.md).

## Layout

```
domain.config.ts           the domain (skieratlas.com): its atlases, other names, AWS account, data freshness
home/public/               the home page's reliefs and link-preview image (domain.config.ts home)
home/data/                 the home page's state outlines (us_states.json)
core/                      everything shared
  config.ts                the config types (defineDomain, defineAtlas, defineRegion)
  forecast/                the snowfall engine (browser and server share it)
  web/                     pages, styles, browser code, service worker; sheet/ is the US and state map pages
  server/                  a region's API, its data files (made on request) and nightly job (one module per region in the Lambda)
  build/                   site loader and checks, Vite build, map sheets (sheet.ts, home.ts, landing.ts), `yarn tool`
  infra/                   the domain stack, access stack, deploy, release, assets, CLI, request budget
  templates/region/        what `yarn new-region` copies
  tools/                   data tools: terrain, calibration (and its queue and download cache), reliefs, logos
atlases/<atlas>/           one state or area, at skieratlas.com/<atlas>/
  atlas.config.ts          name, time zone, bounds, avalanche centers, regions, landing map
  public/                  files every region serves (icons, center logos)
  landing/public/          the landing page's map and link-preview image
  data/                    tool inputs that aren't served
  regions/<region>/        one site, at skieratlas.com/<atlas>/<region>/
    region.config.ts       forecast point, stations, map areas, treeline bands, terrain boxes
    public/                data/ (resorts, calibration, terrain), img/, tiles/, logos/
    tools/                 tool inputs (tours.json, home_topo.json)
```

Sites are the domain's home page (`home`), an atlas's landing page (`colorado`) or a region
(`colorado/north`). Regions are any shape: a region's `landing.bounds` places its tile on the atlas map.

Each level opens on a map sheet with the same parts: a back link to the level above (none on the United
States), the title, a map in a double-ruled frame with a link per place one level down (sources and credits
are to get pages of their own). `core/build/sheet.ts` writes the head of all three and the whole page for the
United States and a state (`core/web/sheet/page.html`); `core/web/css/sheet.css` styles all three, and
`core/web/src/look.js` is the light / dark theme every page shares. A region's sheet is
`core/web/pages/index.html`, built by Vite with the rest of the region's app.
Avalanche forecasts come from avalanche.org; each region lists its centers from most specific to most
general, so a small center's zones take priority where it has them.

The build stages public files in layers (core, atlas, region) and hands each region's config to the
browser code and the server as `virtual:site`, so no place-specific value lives in `core/`.

## Commands

Node 22 and Yarn 4 (`corepack enable`). Python tools need `python3 -m venv .venv && .venv/bin/pip install -r core/tools/requirements.txt`.

| | |
|---|---|
| `yarn sites` | list every site |
| `yarn check` | load and check every atlas and region together |
| `yarn new-region <atlas>/<id>` | start a region from the template |
| `yarn setup-region <atlas>/<id> [--force]` | start its calibration queue in the background, then run its data tools in order, skipping finished ones |
| `yarn dev <site>` / `yarn serve <site>` | from source, or the built files, with the API, locally |
| `yarn build [<site>\|all]` | build into `.build/<site>/dist` |
| `yarn tool <site> <script> [args]` | run one of `core/tools` for a site (see each script's header) |
| `yarn tool <atlas>[/<id>] calibrate_queue.py [--background\|--list]` | calibrate every point still without a calibration, paced and resumable |
| `yarn tool <atlas>/<id> logos.py [--force]` | resort logos from each resort's own site icon (git-ignored `logos/`) |
| `yarn assets status\|import [--replace]\|pull` | the logos and photos kept out of the repo: what's stored, store new ones, make the served files (see Images) |
| `yarn test` / `yarn test:e2e` / `yarn typecheck` | unit tests; browser screenshots; types |
| `yarn budget` | the most the site can ask of each public source per day |
| `yarn usage` | this month's use of the CloudFront plan's allowance so far, and where the month is heading (charts: the `skieratlas-usage` CloudWatch dashboard) |
| `yarn admin-link [--rotate]` | the address of the owner's usage page (`/admin/`), with its key; `--rotate` makes a new key |
| `yarn release [--dry-run] [v1.2.3]` | start a release on GitHub and follow it; a tag redeploys that release (see Releasing) |
| `yarn smoke [--version v1.2.3]` | check the live site (a release runs it before tagging) |
| `yarn preview [<site>\|all]` | build, then Pulumi preview of the domain stack (read-only), then the budget |
| `yarn deploy [<site>\|all]` | from this machine: build, upload changed files, update the domain stack, invalidate (emergencies) |
| `yarn access preview\|deploy` | who may release, and the assets bucket (`core/infra/access.ts`), owner's machine only |
| `yarn refresh [<region> [<file>]] [--force]` | remake expired data files now (all regions, one, or one file) |
| `yarn nightly [<region>]` | run the nightly job now, for every region or one |
| `yarn logs` / `yarn kv-put <region> <file>` / `yarn teardown` | Lambda logs; write a region's store; take the domain offline |
| `yarn upstream` | upstream commits since the one UPSTREAM.md records |

## Releasing

Only the maintainer can deploy. Anyone can fork the repo, open pull requests and run everything locally,
but nothing in the repo or in GitHub gives them a way to publish.

**No AWS account id is in the repo.** The bucket and topic names in `domain.config.ts` `aws` and
`release.assetsBucket` use `{account}` (and may use `{region}`), filled in at deploy time from the
credentials' own account (`core/infra/env.ts` `resolveAccount`, STS GetCallerIdentity). A fork that deploys
to its own account sets its own `aws.profile`, `zones`, `release` and domain, and its bucket names come out its
own with no edits.

- **A release is started by hand.** `yarn release` (or Run workflow on the Release workflow) runs
  `.github/workflows/release.yml`. Merging to `main` never deploys; it only runs the checks.
- **Versions come from commit messages** ([Conventional Commits](https://www.conventionalcommits.org)).
  semantic-release (`.releaserc.json`) reads the commits since the last release: `fix:` is a patch,
  `feat:` a minor version, `feat!:` (or `BREAKING CHANGE:`) a major one, and `refactor:`, `chore:`,
  `build:`, `style:` and `revert:` are patches too. `docs:`, `test:` and `ci:` alone release nothing.
  It runs the checks, deploys that version (`yarn deploy all`, AWS changes included), then tags it
  and writes its GitHub Release from the commits. `yarn release --dry-run` shows the next version and its
  notes without deploying. `yarn release v1.4.2` redeploys an earlier release.
- **The home page shows the version deployed** at its foot, linked to its release notes. It comes from
  the release (`SITE_VERSION`), or from `git describe` for any other build (`core/build/version.ts`), so
  nothing changes per release and a second distribution shows its own version.
- **Who can run it:** only people with write access to the repo, which is the maintainer alone.
- **Where its credentials come from:** GitHub's OIDC token. AWS (the role `ski-atlas-github-release`)
  and Pulumi Cloud trust that token only from this repo, by its numeric ids, in the `production`
  environment, and that environment accepts runs from `main` only. Nothing is stored in GitHub.
- **Pull requests, from forks too, run `.github/workflows/checks.yml`:** check, typecheck, test, build,
  budget, with a read-only token and no credentials. A first-time contributor's run waits for approval.
- **The repo's rules are code too** (`core/infra/access.ts`, its own Pulumi stack, run only from the
  maintainer's machine with `yarn access deploy`):
  - `main` can't be force-pushed or deleted, and release tags can't be moved or deleted.
  - Workflows may use only GitHub's own actions plus `aws-actions/configure-aws-credentials` and
    `pulumi/auth-actions`, each pinned to a commit.
  - The workflow token is read-only by default.
- **Dependabot** opens weekly update pull requests (`.github/dependabot.yml`).
- **The release role's scope:** only the domain stack's own resources, by name: `skieratlas-*` and
  `colorado-bc-atlas-*` buckets, Lambdas, log groups, schedules, dashboards, alarms, CloudFront functions
  and the web ACL; the two distributions by id (read from the domain stack's outputs); the two DNS zones;
  and in IAM only `skieratlas-*` roles. The other sites in this AWS account are out of its reach, and it
  can't change its own role. A new kind of AWS resource in the domain stack needs its actions added in
  `core/infra/access.ts`, then `yarn access deploy`.
- **Every release checks the live site before tagging** (`yarn smoke`): the home page shows the new
  version, every state and region page loads, and every region's `fc/points.json` has all its points. A
  failed check leaves the release untagged; `yarn release v<previous>` puts the last good one back.
- **Alarms email the owner** (`core/infra/alarms.ts`, to the account's own SNS topic, so no address is in
  the repo): Lambda errors (10 in an hour), Lambda throttling (the concurrency cap reached), server errors
  over 5% of a busy 15 minutes, and a day's requests over twice the plan's daily share. Within CloudWatch's
  free 10 alarms.
- **The account's audit trail** (`account-trail`, in the access stack, so the release role can't reach
  it): every management action kept two years in S3 (`account-cloudtrail-<account>`, beyond CloudTrail's
  free 90-day history), and two more alarms by the same email: an access key created, and the root user
  used. It covers the whole account, the other sites included.
- **Ski Atlas's own bill** (`billing` in `core/infra/access.ts`; the account holds other sites too): every
  Ski Atlas resource carries the tag `app=skieratlas` (`aws.costTag`). The domain stack's AWS provider puts
  it on everything it makes, so whatever a later release adds is counted without anyone remembering to.
  The access stack tags its own Ski Atlas resources and the two Route 53 zones. Budgets email
  at every $5 of the month's Ski Atlas spending up to $100 (`aws.budgetLadder`), and again as the month's
  forecast passes each step (earlier, while there's time to act): one email per step a month, five steps a
  budget (`skieratlas-spent-5-25` … `skieratlas-forecast-80-100`). They go to the address the account's
  own budget uses, so none is in the repo. Billing sorts costs by a tag only once it's activated, and a tag
  can be activated only after billing has seen it, up to a day after it first appears. Until then
  `yarn access deploy` says so; run it again a day later to activate the tag and start a cost anomaly
  monitor on it (a daily email when unusual spend adds up to $1). Both are free. Not counted: the domain
  registrations (Route 53 Domains, a yearly charge that tags don't reach). A resource made outside the
  stacks needs the tag by hand.

`yarn deploy` from the maintainer's machine stays for emergencies. It uses the AWS profile named in
`domain.config.ts` and the Pulumi token in the git-ignored `.env`, and skips versions. `yarn preview`
shows what a deploy would change.

## Images

Resort and avalanche-center logos are trademarks and supplied photos aren't ours to license, so they're
not in the open repo (`logos/` is git-ignored).

- **Storage:** their originals are in a private, versioned S3 bucket (`domain.config.ts`
  `release.assetsBucket`), stored by content hash. `assets.json` lists each served file, its original and
  its profile.
- **Normalizing:** `core/tools/normalize_image.py` makes each served file from its original, losslessly
  and never scaled up.
  - **Logos:** transparent margins trimmed, centred on a transparent square, at most 192 px.
  - **Other PNGs:** recompressed losslessly.
  - **Photos:** served as supplied.
  - **A new kind of image** is a new profile there.
- **Commands:**
  - `yarn assets import` stores new files (from `logos.py`, or added by hand).
  - `yarn assets pull` makes every served file; a release runs it before building.
- **Without access to the bucket,** a build has no logos and the cards show initials.

## How it's served

One stack serves the whole domain (`core/infra/domain-site.ts`). Nothing in it is per region, so adding
regions or atlases changes no infrastructure:

| Path | From |
|---|---|
| `/` | the home page, or with one atlas a redirect to it |
| `/<atlas>/…`, `/<atlas>/<region>/…` | built files in the site bucket, under the same path |
| `/*/api/*` | the Lambda, which loads that region's server module (the query it reads is folded into the path first) |
| `/*/fc/*` | the Lambda, which serves the region's data file, remaking it first if it has expired |
| `/*/photo/*` | the Lambda, which serves the saved aerial tile, or fetches it from USGS once and saves it |

The data bucket holds every region under its path: `kv/` (the region's record: scorecard history,
corrections), `cache/` (working copies, remake locks, the shared source copies, the daily Open-Meteo count) and `public/` (data
files and aerial tiles). Only the Lambda reads it.

### Flat-rate plan

The distribution is on CloudFront's Free flat-rate plan: $0 a month, with no charge however far traffic
goes past its allowance (1M requests and 100 GB a month). Past it AWS may serve from fewer or more distant
edge locations; a first spike up to 3× the allowance doesn't, and lasting excess is judged over 2–3
months. The plan covers CloudFront, the WAF web ACL and its requests; the Lambda and S3 stay
pay-as-you-go, and the Lambda's concurrency cap bounds them. To fit the plan the stack uses:

- the managed CachingOptimized cache policy on every route. The viewer-request function folds the
  query parameters `/api` reads into the path (`/_q<hex>`), dropping any others, and the Lambda reads them
  back, so a made-up parameter can't skip the cache.
- no Origin Shield or origin failover (Premium only): the Lambda serves saved photo tiles itself.
- a WAF web ACL (AWS's baseline managed rules and a high per-address ceiling).
- every edge location (`PriceClass_All`): a Free-plan distribution can't be held to a cheaper price class.
- Origin Shield off, by leaving it out of the config. It was on once, and turning it off took
  `enabled: false` (leaving it out kept the old value, and AWS refused the plan with only "not eligible
  for this subscription tier"). Now that it's off, leaving it out keeps it off. Writing `enabled: false`
  made every deploy rewrite the origins, because AWS doesn't report a disabled shield. Keep the origins in
  AWS's order (by id) for the same reason.
- one apex domain: coloradoskiatlas.com has its own small pay-as-you-go distribution that only redirects.

The subscription isn't in the stack (Pulumi has no resource for it); it was made once with
`aws pricing-plan-manager create-subscription --plan-family CloudFront --plan-tier FREE --resource-arns
<distribution ARN> <web ACL ARN>`. An account can hold three Free plans. A larger plan (Pro $15, Business
$200, Premium $1,000) is an `update-subscription`; Business allows custom cache policies again, and
Premium Origin Shield and origin failover.

**Watching the allowance.** `yarn usage` gives this month's requests and data so far (UTC, as AWS counts
them), the share of the allowance, and where the month is heading at the last week's pace. The
`skieratlas-usage` CloudWatch dashboard (`core/infra/usage.ts`, in the stack) charts requests and data per
day against the allowance's daily share, running totals, error rates, the firewall and the Lambda. Both
read CloudFront's free metrics and need the owner's AWS login.

**The usage page** (`/admin/`, for the owner, no AWS login) shows unique visitors and every limit the site
measures against: the plan's requests and data this month and where they're heading, the Lambda's free
tier (invocations, GB-seconds) and its concurrency cap, Open-Meteo's calls today against the site's cap and
the free 10,000, CloudWatch's free alarms and custom metrics (and the state of Ski Atlas's own alarms; others are only
counted), the month's Ski
Atlas spending from the budget, and while a forecast part uses the open-data ingest
(`docs/plan-replace-open-meteo.md`), an **Open data** card: each ingested model's switch and newest run, the
last two weeks' nightly ingests and parity checks (every region's added up: identical values, or why a night
was skipped), and fallbacks to Open-Meteo per day by reason. The page holds nothing; its data comes from `/api/admin/<key>`
(`core/infra/admin.mjs`), and the key sits in the address's `#fragment`, which browsers don't send on.
The key is a random 256-bit string in SSM (`aws.adminKeyParam`, made once by `yarn access deploy`, never in
the repo); `yarn admin-link` prints the address to bookmark, `yarn admin-link --rotate` replaces the key (the
old address stops working within five minutes). A wrong key gets a 404. Each view reads about 15
CloudWatch metrics ($0.01 per 1,000), plus a few hundred small S3 reads while open data is on (about
$0.0001), and nothing runs while nobody looks.

**Visitors are counted without knowing who they are.** Each page carries a check-in
(`core/web/src/checkin.js`, inlined with the theme script, so no extra file): a device's first visit of
the UTC day sends `/api/checkin/d`, with `w` added if it's also its first of the week (from Monday) and `m`
of the month, decided from its own localStorage (`sa.seen`). No cookie, no identifier; the Lambda keeps
nothing but three CloudWatch metrics (`SkierAtlas/Visitors` Daily, Weekly, Monthly), whose sums are the unique
devices per day, week and month. At most one request per device per day against the plan. Not counted:
devices without JavaScript or storage. Counted again: a cleared storage, each private window. Both come
through one CloudFront route, `/api/*` (the plan allows five cache behaviors, the default included), never
cached (AWS's managed CachingDisabled policy, allowed on the plan). Every request there runs the Lambda.
The Free plan refused a WAF rate limit scoped to `/api/*`, so only the site-wide per-address ceiling (20,000
requests per 5 minutes) applies there; answering a check-in or a wrong key takes milliseconds, and the
Lambda's concurrency cap bounds what a flood can cost.

**Requests are the plan's tight limit**, so the pages ask for few files. A regular visitor's return visit
costs one or two requests, a first visit about a dozen (measured 2026-12-25, Colorado Central):
- The offline copy installs from one gzipped pack of the whole shell (`assets/offline-<hash>.pack`,
  `vite-plugin.ts` `writePack`) instead of about 70 files, and a deploy that changed only a few files
  fetches just those.
- The Snowfall page's logos and reliefs come from `img/packs/{logos,relief,relief-paper}.pack`, the files
  byte for byte (`src/media.js`), instead of two images per point.
- Browsers keep `sw.js` an hour (`updateViaCache: 'all'`), so opening pages doesn't keep asking whether
  the app changed: a deploy reaches returning visitors within the hour.
  **Developer switch:** open any region page with `?update` and that device asks on every page, in every
  region, so each deploy shows at once (it reloads into the new version); `?update=off` (or `=0`, `=false`) turns it off. It's
  kept on the device (localStorage `nca_update`). `yarn deploy` ends by listing each region's `?update` link.
- Forecasts come in one file per region (Requests and cost, below).
Browser storage keys carry the region's `cachePrefix` (`nco.trips`), since every site shares the domain.
Every built page carries a Content Security Policy (`core/build/csp.ts`): scripts only from the site
and the page's own inline script by hash, data requests only to the site and the public sources pages
ask themselves; images and frames (cams, YouTube) from any https host. A page that loads from a new
source host needs it added there.

## Requests and cost

The goal is a free public service at any scale: no servers or databases to run, and the free public
sources (Open-Meteo, NWS, SNOTEL, avalanche.org, USGS) asked as little as possible, however many people
visit.

- **Data is fetched when someone asks for it, never on a timer.** Forecasts, avalanche ratings and
  zones are files (`<region>/fc/<point>.json`, `avalanche.json`, `zones.json`) that the server makes on
  the first request after they expire (`core/server/files.js`). Until then, CloudFront answers every
  request from its copy. Nobody looking at a region means no requests to its sources: nights, summer and
  little-used regions cost nothing. The accuracy scorecard (`scorecard.json`) is a file too, made from the
  region's record by the nightly job (`freshness.nightlyUtc`) and kept until just after the next one.
- **Expiry is the rate limit.** A file is remade at most once per lifetime, under a lock, however many
  people ask: `domain.config.ts` `freshness` (forecasts 1 h; avalanche files 3 h, or sooner when a
  forecast in them ends). An expired file up to `staleH` old is served at once while it's remade; older,
  the visitor waits a few seconds. The worst case, every file asked for as soon as it expires, is a
  fixed amount per point.
- **Forecasts expire on the hour, all together.** A point's file lasts until the next `forecastH` slot
  (counted from midnight UTC), and so do the hourly things it's made from (NBM, alerts, discussions), so
  `fc/points.json`, every point's file in one, is remade once a slot with every point current, at no extra
  cost upstream. The Snowfall page reads it (one request instead of one per point), and so does Favorites
  for a region with three or more stars; the forecast page reads its point's own file. A point missing
  from it, or too old, is asked for on its own.
- **Each source is asked as often as it changes, and once for everything that needs it.** What the
  files' makers ask is kept in one cache for the whole domain (`core/server/sources.js`), keyed by what
  was asked: NBM, updated hourly, with each forecast file; the global models (ECMWF, GFS, GEM) every
  `globalModelsH` (3 h); ensembles every 6 h. Per region, SNOTEL for all its stations comes in one request
  every 3 h, and NWS alerts for all its points' zones (`resorts.json` `nwsZones`) in one request.
  Discussions are fetched once per NWS office, and avalanche maps once per center and day.
- **Open-Meteo has a hard daily ceiling** across every region (`freshness.openMeteoPerDay`, under its free
  10,000). Past it, files stay as they are until the next UTC day.
- **`yarn budget` shows the worst case**, and `yarn preview` prints it before each deploy.
- **A page asks a source itself only when the server can't give it a file**, missing or more than
  `staleH + 1` hours old.
- **What's left on the Lambda is bounded.** `/api/*` answers are cached by CloudFront on only the query
  parameters the API reads (folded into the path; see Flat-rate plan). Avalanche lookups accept only the region's forecast points. The Open-Meteo
  and NWS fallbacks take only a point id. Data files have fixed names. Aerial tiles are fetched from USGS
  once, ever. The Lambda runs at most `aws.maxConcurrency` at once, a ceiling on cost.
- **Storage stays small.** Data files are overwritten; their old versions are kept a day. Only aerial
  tiles grow, up to the tiles inside each region's `map.photoBounds`.
- **The record has a copy in another region.** `kv/` (the scorecard history and corrections, which can't
  be rebuilt) is replicated as it's written to `aws.backupBucket` in `aws.backupRegion` (us-west-2), which
  keeps old versions 90 days and never copies deletions. About 0.3 MB: pennies a year.
- **CloudFront serves its last copy when the Lambda fails.** Every cacheable Lambda answer carries
  `stale-if-error=86400` (`core/infra/stale-if-error.mjs`): for a day past its expiry, a Lambda error or
  timeout gets visitors the old file instead of an error. The pages read each file's own time, so an old
  file shows its age, and past `staleH + 1` hours they ask the sources themselves.
- **The Lambda holds every region**, one module of about 100 kB each, loaded only when needed: room for
  a couple of thousand regions.

## Adding a region

Config and data only: no infrastructure changes.

1. `yarn new-region <atlas>/<id>` copies `core/templates/region` into `atlases/<atlas>/regions/<id>`,
   picks an unused `cachePrefix` and lists the region in the atlas's config.
2. Fill `region.config.ts`. Every value needs a source; the Colorado configs show the sources used.
   - `forecast`: the primary point, its SNOTEL station, and ridgetop wind stations
   - `avalancheCenters`, most specific first (each must be in the atlas config)
   - `map.areas`, `map.photoBounds`, `bands.ft` (treeline), `terrain.boxes` and `terrain.areas`
   - `landing.bounds`, where the tile sits on the atlas map
3. Fill `public/data/resorts.json`: each point's location, SNOTEL station and NWS grid. Then start the
   calibration queue: `yarn tool <atlas>/<id> calibrate_queue.py --background`. It calibrates each point
   without a `data/<point>_calibration.json` (`calibrate.py`), one at a time, paced under Open-Meteo's free
   limits, logging to `.build/cache/calibration/queue-<site>.log`; stopped, it resumes where it left off.
4. Fill `tools/tours.json` and `tools/home_topo.json`, then `yarn setup-region <atlas>/<id>`: it starts the
   queue if it isn't running, then runs `nws_zones.mjs` (each point's NWS zones, for its alerts),
   `terrain.py`, `resort_relief.py`, `home_topo.py` and the link preview (`og_image.py`), skipping those
   whose files are there already (`--force` to redo).
5. `yarn tool <atlas>/<id> logos.py` for the resort logos, and the home tile photos, in `public/logos/`
   (git-ignored). Strip EXIF from photos first. Then `yarn assets import && yarn assets pull` (see Images).
6. `yarn check` until it passes: it names any TODO left from the template or a duplicate `cachePrefix`,
   and warns about points without a calibration yet. Those ship on the raw model blend with a "Not
   calibrated yet" label, and switch over when their file lands and the region is rebuilt and deployed.
   Then `yarn build <atlas>/<id> && yarn serve <atlas>/<id>` and check every page.
7. `yarn preview`: read the budget it prints. Then commit, push and `yarn release` (this region's files,
   the atlas's landing page with its new tile, and the Lambda with the new module). Its data files are made
   the first time someone opens its pages.

## Adding an atlas (another state or area)

1. Create `atlases/<id>/atlas.config.ts` with `defineAtlas`: name, place, its state's USPS code, time zone, bounds, avalanche
   centers (avalanche.org ids, with a `pointLink` template if the center has one) and the landing map.
2. Set `landing.relief.bounds` and width, then run `yarn tool <id> landing_relief.py`. It prints the
   height to set. The tint was tuned for Colorado's elevations; adjust it in the script if needed.
3. Add it to `domain.config.ts` `atlases`. With two or more, `/` shows the home page: a relief map of the
   United States (`domain.config.ts` `home`: the lower 48, Alaska in an inset, drawn like a landing page)
   with every state outlined (`home/data/us_states.json`, from the Census Bureau by `yarn tool home
   us_states.py`). The atlas's state (`state`) is highlighted there and opens it; nothing else to do. Re-render the link preview if its subtitle names
   the states: `yarn tool home og_image.py <abs>/home/public/img/us-relief.webp <abs>/home/public/img/og.jpg --title "Skier Atlas"
   --subtitle "..." --url skieratlas.com --focus 0.25,0.46 --zoom 2.3` (the West, as a phone shows it). The reliefs are `yarn tool home landing_relief.py` and `yarn tool home landing_relief.py AK`.
4. Add its regions as above, then `yarn release`.

The forecast engine uses NWS and SNOTEL, so it covers the US. The avalanche layer covers any center on
avalanche.org. Ridgetop wind reads NWS stations (`feed: "nws"`), or any station network that answers
with JSON readings: describe it once in `atlas.config.ts` `windFeeds` (its address, where each reading's
time, speed, gust and direction are, and the speed unit), as Colorado does for CAIC's stations.
