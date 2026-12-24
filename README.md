# Ski Atlas

Snowfall forecasts, avalanche conditions and backcountry terrain maps for ski regions. Every site is
built from one shared core, and each region supplies only its own config and data.

Live: [skieratlas.com/colorado](https://skieratlas.com/colorado/), with
[north](https://skieratlas.com/colorado/north/), [central](https://skieratlas.com/colorado/central/) and
[south](https://skieratlas.com/colorado/south/). The earlier addresses (coloradoskiatlas.com and
north/central/south.coloradoskiatlas.com) redirect there.

Derived from Matt Sanford's [wasatch-bc-atlas](https://github.com/skitech007/wasatch-bc-atlas) (MIT).
See [NOTICE](NOTICE) and [UPSTREAM.md](UPSTREAM.md).

## Layout

```
core/                      everything shared
  config.ts                the AtlasConfig and RegionConfig types (defineAtlas, defineRegion)
  forecast/                the snowfall engine (browser and server share it)
  web/                     pages, styles, browser code (ES modules), service worker template, landing page
  server/                  the /api server (runs in Lambda)
  build/                   Vite build, landing page build, `yarn tool`
  infra/                   Pulumi programs (S3, CloudFront, Lambda, Route 53), deploy, CLI
  tools/                   data tools: terrain, calibration, relief images (Python and Node)
atlases/<atlas>/           one state or other area, with a landing page at skieratlas.com/<atlas>/
  atlas.config.ts          name, domain and path, time zone, avalanche centers, AWS account, regions
  public/                  files every region serves (icons, center logos)
  landing/public/          the landing page's map and link-preview image
  data/                    tool inputs that aren't served
  regions/<region>/
    region.config.ts       forecast point, stations, map areas, treeline bands, terrain boxes
    public/                data/ (resorts, calibration, terrain), img/, tiles/, logos/
    tools/                 tool inputs (tours.json, home_topo.json)
```

A site is either an atlas's landing page (`colorado`) or one of its regions (`colorado/north`).
Regions are any shape. A region's `landing.bounds` places its tile on the atlas map: bands, columns or
any rectangle. The dots on each tile come from the region's resorts and map areas. Avalanche
forecasts come from avalanche.org. Each region lists its centers from most specific to most general,
so a small center's zones take priority where it has them.

The build stages public files in layers (core, then atlas, then region). It hands each site's config
to the browser code and the server as `virtual:site`, so no site-specific values live in `core/`.

## Commands

Node 22 and Yarn 4 (`corepack enable`). Python tools need `python3 -m venv .venv && .venv/bin/pip install -r core/tools/requirements.txt`.

| | |
|---|---|
| `yarn sites` | list every site |
| `yarn dev colorado/north` | Vite dev server from source, with the API |
| `yarn build <site\|all>` | build into `.build/<site>/dist` |
| `yarn serve <site> [--port N]` | serve the built site and the API locally |
| `yarn tool <site> <script> [args]` | run one of `core/tools` for a site (see each script's header) |
| `yarn test` | unit tests: forecast golden files, server replay |
| `yarn test:e2e` | record or replay pages in a headless browser and compare screenshots (`test/e2e/run.mjs`) |
| `yarn typecheck` | TypeScript, plus a looser check of the forecast and server JavaScript |
| `yarn upstream` | upstream commits since the one UPSTREAM.md records |
| `yarn preview <site\|all>` | Pulumi preview (read-only) |
| `yarn deploy <site\|all>` | deploy: infrastructure, Lambda, files, CloudFront invalidation |
| `yarn nightly\|forecasts\|logs\|kv-put\|teardown\|pulumi <site>` | run the nightly job or the forecast files now, tail logs, write KV, remove, raw Pulumi |

## Deploying

Deploys run only from the maintainer's machine. There is no CI. The repo holds no deploy roles and no
credentials. `yarn deploy` uses the AWS profile named in the atlas config and reads the Pulumi token
from a git-ignored `.env`. It refuses to run when `CI` is set. Cloning this repo grants no way to
publish.

Run `yarn preview <site>` before each deploy. It should show updates only, with no replacements.

## How it's served

Everything is on one domain, one CloudFront distribution (the landing stack's):

| Path | From |
|---|---|
| `/colorado/` | the landing page: `colorado/` in the landing bucket |
| `/colorado/<region>/…` | the region's pages and files: `colorado/<region>/` in the landing bucket |
| `/colorado/<region>/api/*` | the region's Lambda (its own stack), through its function URL |
| `/colorado/<region>/photo/*` | saved photo tiles in the region's data bucket, else its Lambda |

Each region's stack holds its Lambda, data bucket and nightly schedule. A region that had its own
address before 2026-12-24 also keeps a distribution for those old names. It redirects everything to the
region's path. A browser opening a page first gets a moving page, which carries the region's saved tours,
recordings, favourites and map settings across (browser storage belongs to one address). An installed app
gets a last `sw.js` that clears its old offline copy. See `core/infra/legacy-redirect.js`.

Browser storage keys carry the region's `cachePrefix` (`nco.trips`), since the regions share one domain.

## Requests and cost

The sites are built to stay inside AWS's free tiers and to keep calls to the public data sources
(Open-Meteo, NWS, SNOTEL, avalanche.org, USGS) bounded as traffic grows:

- Pages, scripts, data and `sw.js` come from S3 through CloudFront and never run the Lambda.
- Forecasts come from a scheduled job, not from each visitor. Every hour each region's Lambda asks
  Open-Meteo, the NWS and SNOTEL once per point (ensembles every 6 hours, SNOTEL every 3), runs the
  same forecast maths the pages run, and saves the finished result as `<region path>/fc/<point>.json`
  (about 14 kB compressed). Pages read that file through CloudFront, so the sources see the same few
  requests an hour however many people look. A page asks the sources itself only when its file is
  missing or more than 3 hours old. `yarn forecasts colorado/<id>` runs the job now;
  `curl -X POST localhost:8787/__forecasts` does it for `yarn serve`.
- CloudFront keys `/api/*` answers on only the query parameters the API reads (`lat`, `lon`, `asOf`,
  `day`, `r`), so adding other parameters can't skip its cache. The Lambda also keeps answers in memory.
- `/api/om/*`, the Open-Meteo fallback, takes only a point id (`?r=`). The server builds the query, so
  it can't be used to ask Open-Meteo anything else.
- Aerial photo tiles (`photo/*`) are fetched from USGS once, ever. The first view saves the tile under
  the region's path in its data bucket, and CloudFront reads that copy first.
- Avalanche lookups accept past dates up to a year back.
- Each region's Lambda runs at most 50 at once, a ceiling on cost.

## Adding a region

1. Copy `atlases/colorado/regions/north` to `regions/<id>` and list `<id>` in `atlas.config.ts` `regions`.
2. Edit `region.config.ts`. Every value needs a source; the comments in the Colorado configs show the
   sources used.
   - AWS project and bucket names, `cachePrefix` (a short unique id for the browser cache and storage).
     The region's address is `skieratlas.com/<atlas>/<id>/`. Leave out `domain` and `legacyDomains`:
     they're for regions that had their own address before.
   - `forecast`: the primary resort's point and SNOTEL station, and ridgetop wind stations
   - `avalancheCenters`, most specific first (each must be in the atlas config)
   - `map.areas`, `map.photoBounds`, `bands.ft` (treeline), `terrain.boxes` and `terrain.areas`
   - `landing.bounds`, where the tile sits on the atlas map
3. `public/data/resorts.json`: each resort's forecast point and SNOTEL. Then, for each resort:
   `yarn tool colorado/<id> calibrate.py <resort>`.
4. `tools/tours.json`, then `yarn tool colorado/<id> terrain.py`, `resort_relief.py` and `home_topo.py`.
5. Add the home tile photos to `public/logos/` (git-ignored). Strip EXIF first.
6. `yarn build colorado/<id> && yarn serve colorado/<id>` and check every page.
7. `yarn preview` and `yarn deploy colorado/<id>` (its Lambda and files), then `yarn deploy colorado`,
   which adds the region's routes to the distribution. `yarn forecasts colorado/<id>` makes its first
   forecast files without waiting for the hour.

## Adding an atlas (another state or area)

1. Create `atlases/<id>/atlas.config.ts` with `defineAtlas`: name, place, domain and path, time zone, bounds,
   avalanche centers (avalanche.org ids, with a `pointLink` template if the center has one), AWS
   account and DNS zones.
2. Set `landing.relief.bounds` and width, then run `yarn tool <id> landing_relief.py`.
   It prints the height to set. The tint was tuned for Colorado's elevations; adjust it in the
   script if needed.
3. Add regions as above, then build and deploy the landing page: `yarn deploy <id>`.
   Today Colorado's landing stack owns skieratlas.com (one CloudFront distribution can hold a domain).
   A second atlas therefore first needs the landing pages moved into one shared stack, with each
   atlas under its own path and `/` listing them.

The forecast engine uses NWS and SNOTEL, so it covers the US. The avalanche layer covers any center on
avalanche.org. Ridgetop wind reads NWS stations, or CAIC's for Colorado. A new state's own
station network would need an adapter in `core/server/index.js`.
