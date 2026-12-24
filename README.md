# Ski Atlas

Snowfall forecasts, avalanche conditions and backcountry terrain maps for ski regions. Every site is
built from one shared core, and each region supplies only its own config and data.

Live: [skieratlas.com/colorado](https://skieratlas.com/colorado/), with
[north](https://skieratlas.com/colorado/north/), [central](https://skieratlas.com/colorado/central/) and
[south](https://skieratlas.com/colorado/south/). Older addresses redirect there (`legacy.config.ts`).

Derived from Matt Sanford's [wasatch-bc-atlas](https://github.com/skitech007/wasatch-bc-atlas) (MIT).
See [NOTICE](NOTICE) and [UPSTREAM.md](UPSTREAM.md).

## Layout

```
domain.config.ts           the domain (skieratlas.com): its atlases, AWS account, job schedule
legacy.config.ts           old addresses that still redirect; delete entries to retire them
core/                      everything shared
  config.ts                the config types (defineDomain, defineAtlas, defineRegion, defineLegacy)
  forecast/                the snowfall engine (browser and server share it)
  web/                     pages, styles, browser code, service worker, landing and home templates
  server/                  a region's API and scheduled jobs (one module per region in the Lambda)
  build/                   site loader and checks, Vite build, landing and home builds, `yarn tool`
  infra/                   the domain stack, old-address stacks, deploy, CLI, request budget
  templates/region/        what `yarn new-region` copies
  tools/                   data tools: terrain, calibration, relief images (Python and Node)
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
| `yarn dev <site>` / `yarn serve <site>` | from source, or the built files, with the API, locally |
| `yarn build [<site>\|all]` | build into `.build/<site>/dist` |
| `yarn tool <site> <script> [args]` | run one of `core/tools` for a site (see each script's header) |
| `yarn test` / `yarn test:e2e` / `yarn typecheck` | unit tests; browser screenshots; types |
| `yarn budget` | the scheduled jobs' requests per day to each public source |
| `yarn preview [<site>\|all]` | build, then Pulumi preview of the domain stack (read-only), then the budget |
| `yarn deploy [<site>\|all]` | build, upload changed files, update the domain stack, invalidate |
| `yarn forecasts\|nightly [<region>]` | run a scheduled job now, for every region or one |
| `yarn logs` / `yarn kv-put <region> <file>` / `yarn teardown` | Lambda logs; write a region's store; take the domain offline |
| `yarn legacy preview\|deploy\|teardown <region>` | an old per-region stack (old addresses only) |
| `yarn upstream` | upstream commits since the one UPSTREAM.md records |

## Deploying

Deploys run only from the maintainer's machine. There is no CI. The repo holds no deploy roles and no
credentials. `yarn deploy` uses the AWS profile named in `domain.config.ts` and reads the Pulumi token
from a git-ignored `.env`. It refuses to run when `CI` is set. Cloning this repo grants no way to
publish.

Run `yarn preview` before each deploy. Adding a region should show only the Lambda's code changing.

## How it's served

One stack serves the whole domain (`core/infra/domain-site.ts`). Nothing in it is per region, so adding
regions or atlases changes no infrastructure:

| Path | From |
|---|---|
| `/` | the home page, or with one atlas a redirect to it |
| `/<atlas>/…`, `/<atlas>/<region>/…` | built files in the site bucket, under the same path |
| `/*/api/*` | the Lambda, which loads that region's server module |
| `/*/fc/*` | the scheduled files in the data bucket (`public/<atlas>/<region>/fc/`) |
| `/*/photo/*` | a saved aerial tile in the data bucket, else the Lambda, which fetches it once and saves it |

The data bucket holds every region under its path: `kv/` (the region's record: scorecard history,
corrections), `cache/` (the job's working copies) and `public/` (the only part CloudFront can read).
Browser storage keys carry the region's `cachePrefix` (`nco.trips`), since every site shares the domain.

## Requests and cost

The goal is a free public service at any scale: no servers or databases to run, and the free public
sources (Open-Meteo, NWS, SNOTEL, avalanche.org, USGS) asked a fixed amount however many people visit.

- **Visitors never cause source requests.** Pages, data and `sw.js` are files on CloudFront. Forecasts,
  avalanche ratings and zones come from files the scheduled job writes (`<region>/fc/<point>.json`,
  `avalanche.json`, `zones.json`), so a visit runs no Lambda at all. A page asks a source itself only
  while its file is missing or more than `2 × forecastsEveryH + 1` hours old.
- **The job's load is set in one place.** `domain.config.ts` `schedule`: models and NWS every
  `forecastsEveryH` hours, ensembles every 6, SNOTEL every 3, each once per forecast point. Every
  region's work goes through one queue, `atOnce` requests at a time, so the request rate to a source
  has one ceiling however many regions there are. A run stops starting work a minute before the
  Lambda's 15-minute limit, enough for a few thousand points; past that, raise `forecastsEveryH` or split
  the run.
- **`yarn budget` shows the total**, and `yarn preview` prints it before each deploy. Open-Meteo's free
  10,000 calls a day is the first limit: Colorado's 24 points use about half. More points means raising
  `forecastsEveryH`, or Open-Meteo's paid API.
- **What's left on the Lambda is bounded.** `/api/*` answers are cached by CloudFront on only the query
  parameters the API reads. Avalanche lookups accept only the region's forecast points. The Open-Meteo
  and NWS fallbacks take only a point id. Aerial tiles are fetched from USGS once, ever. The Lambda runs
  at most `aws.maxConcurrency` at once, a ceiling on cost.
- **Storage stays small.** Scheduled files are overwritten; their old versions are kept a day. Only
  aerial tiles grow, up to the tiles inside each region's `map.photoBounds`.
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
3. Fill `public/data/resorts.json`: each point's location, SNOTEL station and NWS grid. Then for each
   point: `yarn tool <atlas>/<id> calibrate.py <point>`.
4. Fill `tools/tours.json`, then run `terrain.py`, `resort_relief.py` and `home_topo.py` with `yarn tool`.
5. Add the home tile photos to `public/logos/` (git-ignored). Strip EXIF first.
6. `yarn check` until it passes: it names any TODO left from the template, a missing calibration, a
   duplicate `cachePrefix`. Then `yarn build <atlas>/<id> && yarn serve <atlas>/<id>` and check every page.
7. `yarn preview`: read the budget it prints. Then `yarn deploy` (this region's files, the atlas's landing
   page with its new tile, and the Lambda with the new module), and `yarn forecasts <atlas>/<id>` for
   its first files without waiting for the schedule.

## Adding an atlas (another state or area)

1. Create `atlases/<id>/atlas.config.ts` with `defineAtlas`: name, place, time zone, bounds, avalanche
   centers (avalanche.org ids, with a `pointLink` template if the center has one) and the landing map.
2. Set `landing.relief.bounds` and width, then run `yarn tool <id> landing_relief.py`. It prints the
   height to set. The tint was tuned for Colorado's elevations; adjust it in the script if needed.
3. Add it to `domain.config.ts` `atlases`. With two or more, `/` shows the home page listing them.
4. Add its regions as above, then `yarn deploy`.

The forecast engine uses NWS and SNOTEL, so it covers the US. The avalanche layer covers any center on
avalanche.org. Ridgetop wind reads NWS stations (`feed: "nws"`), or CAIC's for Colorado; another state's
own station network would need a feed in `core/server/index.js` (`windObs`).

## Old addresses

Everything about addresses from before skieratlas.com is in `legacy.config.ts` and
`core/infra/legacy-site.ts`: old names the domain's distribution redirects (coloradoskiatlas.com), and
each region's old stack, which redirects its old names with the visitor's saved data
(`core/infra/legacy-redirect.js`). To retire them: empty `hosts` and `yarn deploy`; then for each region,
`yarn legacy teardown <region>` and delete its entry. The old data buckets stay, as buckets are.
