# Plan: replace the Open-Meteo API with open data

Status: **Phase 4 released (v1.1.7), 2026-12-30.**
Every part of the forecast is now built from open data and set to `"compare"`: NBM, ECMWF, GFS and GEM (released,
v1.1.4), the ensembles (v1.1.6), and the temperature correction's past forecasts (v1.1.7). The first full nightly
parity run (2026-12-30) matched the API on every value of every part, except NBM's past forecasts before our
record began (2026-12-28: fully covered from about 2027-01-24). The scorecard's nightly snapshot takes each
part from open data once it's on `"open-data"`. Left: a few more clean nights, then the owner's call to switch
each part to `"open-data"` (Phase 5); the checklist is in `next-steps.md`. Phase 0 (the trial) is done.

## Requirements (set by the owner, 2026-12-27)

Anything built from this plan has to meet all three. Each has a test that proves it before a part ships.

1. **Same scale and cost model as the rest of the site.** Data on request, nothing on a timer; one ingest
   per model run shared by every point; free reads from AWS Open Data; inside Lambda's free tier. While
   everything is switched to Open-Meteo, the new resources aren't deployed and cost nothing.
   *Proof:* measured GB-s per run in Phase 0, then an alarm under the free tier and a line on the usage
   page.
2. **The data replicates what we use from Open-Meteo exactly.** Same model run, same point: the same
   numbers the API returns, at the precision it returns them. *Proof:* the parity test (Design, 5). Any
   gap is shown to the owner, who decides; nothing switches on a "close enough" judged by us.
3. **Modular, and able to live alongside Open-Meteo.** Every part (each model, the ensembles, the
   temperature bias) has its own switch, can go back to Open-Meteo with a config change, and falls back
   to Open-Meteo automatically when a run is missing. Removing the module returns the site to exactly
   what it is today. *Proof:* the switch (Design, 3) with tests for each setting.
4. **Ski Atlas builds, deploys and runs without the new repo** (owner, 2026-12-27). `ski-atlas-opendata` is
   private and is never a build, test or deploy dependency of Ski Atlas: no package, submodule, import or
   CI step from it. Ski Atlas reads its S3 files only when a part's switch is not `"open-meteo"`, and with
   every switch at `"open-meteo"` (the default) Ski Atlas is exactly what it is today. *Proof:* CI builds
   and tests Ski Atlas without the opendata repo; with a switch on, deleting the files falls
   back to Open-Meteo.

## Why

The forecast depends on Open-Meteo's free API:
- **The daily cap.** 74 points use 5,535–11,070 weighted calls a day. `domain.config.ts` caps use at 8,000,
  under the free tier's 10,000 a day.
- **The terms.** The free tier is non-commercial only ([pricing](https://open-meteo.com/en/pricing)).
- **Growth.** Every new point or state adds calls.

Ensembles are about half of the worst case: 53% of a point's 149.5 weighted calls a day. NBM and the
global models make up the rest.

Reading the same data from public cloud buckets removes the cap and the terms. Ensemble compute then
depends on the number of model runs, not the number of points or visitors.

## Rules that constrain the plan

- **Ensembles stay every 6 hours and the forecast stays 15 days** (CLAUDE.md). This rules out the cheapest
  ensemble source (see "Sources considered").
- **No long job blocks shipping.** Every phase runs alongside the live site until its comparison passes.
- **Near-free.** New resources must stay within free tiers or cost cents.
- **Off-the-shelf tools.** Use maintained tools, not hand-written GRIB decoders.
- **Data on request.** Nothing runs on a timer just to stay warm. An ingest starts when a data file needs a
  newer run.
- **Release role.** Each new kind of AWS resource needs its actions in `core/infra/access.ts` first.
- **CloudFront plan.** All five cache behaviors are in use, so the design adds no new routes.

## What Open-Meteo does for the site today

| Use | Endpoint | Code |
|---|---|---|
| Regular models (NBM hourly; ECMWF, GFS, GEM) | `api.open-meteo.com/v1/forecast`, with `previous-runs-api` as fallback | `core/server/index.js:232`, `:642` |
| Ensembles (ECMWF 51 + GEFS 31 members, every 6 h) | `ensemble-api.open-meteo.com/v1/ensemble` | `core/server/index.js:318` (scorecard snapshot), `:643` |
| 14-day temperature bias (past forecasts against the primary SNOTEL) | `previous-runs-api`, `temperature_2m_previous_day1..7` | `core/server/index.js:446` (`learnTemp`) |
| Fallback in the browser when a data file can't be had | the same three APIs | `core/forecast/forecast-data.js:252–255`; allowed in `core/build/csp.ts:17` |
| Calibration (years of past forecasts) | `previous-runs-api`, `historical-forecast-api` | `core/tools/calibrate.py`, `calib_fetch.py` |
| Owner tools | `previous-runs-api`, `historical-forecast-api` | `core/tools/backfill_scorecard.mjs`, `review_resorts.mjs` |

Models in use:
- **Deterministic:** `ncep_nbm_conus` (hourly), `ecmwf_ifs025`, `gfs_global`, `gem_seamless`.
- **Ensembles:** ECMWF IFS 0.25° (51 members) and GEFS 0.25° (31 members), from day 5 on.
- **Hourly variables (12):** precipitation, 2 m temperature, 700 hPa temperature, apparent temperature,
  relative humidity, 10 m wind speed, direction and gusts, cloud cover, freezing level, and 700 hPa wind
  speed and direction.
- **Ensemble variables:** precipitation and 2 m temperature.

## Sources considered (checked 2026-12-27)

### Open-Meteo's open-data bucket: `s3://openmeteo` (us-west-2, anonymous)

[open-data](https://github.com/open-meteo/open-data)

**What's there**
- `data/` holds per-model time series in `.om` files, chunked so one point is a few small reads.
  `data_run/` and `data_spatial/` are also there.
- License CC BY 4.0. It needs attribution, which also covers commercial use.

**Matches**
- The bucket matches the API for deterministic models. NBM precipitation matched exactly in an earlier
  check.
- Reading it from Lambda in us-east-1 is free (AWS Open Data). The Lambda doesn't need to move.

**Gaps**
- **No ensemble members.** Only `precipitation_probability` is there, and the `*_ensemble_mean` folders
  hold only `static/`. The README says ensembles are "not published on AWS due to their immense size".
- Variables missing compared with what the site uses:
  - **NBM:** no 700 hPa fields and no freezing level.
  - **ECMWF IFS 0.25°:** winds stored as u/v (we derive speed and direction); no freezing level.
  - **GFS:** `gfs_global` is `ncep_gfs013` (surface, u/v winds) joined with `ncep_gfs025` (700 hPa,
    freezing level, u/v at 700 hPa).
  - **GEM** (HRDPS / RDPS / GDPS): only the freezing level is missing.

**Processing we'd have to repeat**
- The API corrects 2 m temperature for the point's elevation; the bucket has the raw cell value.
- The API joins the GFS grids, and the GEM grids into `gem_seamless`.
- The API derives apparent temperature.

**Readers**
- Python `omfiles` 1.2.0.
- [typescript-omfiles](https://github.com/open-meteo/typescript-omfiles) (`@openmeteo/file-reader` 0.0.21,
  WASM), which calls itself "not fully production ready".

### ECMWF open data: `s3://ecmwf-forecasts`
- Since 2023-01-18. License CC BY 4.0.
- **Runs:** `enfo` ensemble at 00, 06, 12 and 18z. 00z and 12z run to 360 h; 06z and 18z only to 144 h.
- **Indexes:** each step file (about 4.4 GB) has a JSON-lines index with `_offset` and `_length`, so
  single fields can be fetched by byte range.
- **Measured:** precipitation and 2 m temperature for the 50 perturbed members are about 41.5 MB per step
  (about 0.41 MB per field).
  - A 15-day run is 87 steps, about 3.6 GB.
  - A 6-day run is about 2 GB.

### NOAA GEFS: `s3://noaa-gefs-pds`
- Since 2017-01-01. Public domain.
- **Runs:** 4 a day. `pgrb2sp25` files per member per step, from 000 to 240 h every 3 h (81 steps).
- **Indexes:** each file has a `.idx` index for byte ranges.
- **Measured:** 2 m temperature is 0.745 MB and precipitation 0.27 MB, so about 1.0 MB per member per step.
  31 members make about 2.5 GB per run.

### dynamical.org Icechunk/Zarr on AWS
- **Datasets:** [ECMWF IFS ENS](https://registry.opendata.aws/dynamical-ecmwf-ifs-ens/) (15-day, 0.25°,
  51 members) and [NOAA GEFS](https://registry.opendata.aws/dynamical-noaa-gefs/) (35-day).
- **For:** chunked for point reads, so far cheaper to read than GRIB.
- **Against:** initialized once every 24 h (00z), which breaks the 6-hour rule. It could only serve a
  hybrid: 00z from Zarr, the other cycles from GRIB. ECMWF AIFS ENS runs every 6 h but is a different
  model from the one we're calibrated on.

### Total ingest volume

About 20 GB of global GRIB a day (both ensembles, all four cycles), to extract 74 points. A GRIB field has
to be fully decoded however few points we need, so the cost is per field, not per point: about 48,000
fields a day.

## Recommended sources

| Data | Source | Format |
|---|---|---|
| NBM, ECMWF, GFS, GEM (deterministic) | `s3://openmeteo` | `.om` time series |
| ECMWF ensemble, every 6 h | `s3://ecmwf-forecasts` | GRIB2, byte ranges from the index |
| GEFS, every 6 h | `s3://noaa-gefs-pds` | GRIB2, byte ranges from the `.idx` |
| Past forecasts for the temperature bias | our own record: each day's model forecasts kept in our data bucket | JSON |
| Calibration history | Open-Meteo history APIs for now; later GEFS archive (2017–), ECMWF open data (2023–), the `.om` history | as above |

Pulling the deterministic models from the agencies directly (NBM `noaa-nbm-grib2-pds`, GFS, ECMWF HRES open
data, MSC Datamart for GEM) would remove Open-Meteo entirely. It costs much more, because NBM's hourly
2.5 km grids are far heavier than ready-made point series. Only worth it if zero Open-Meteo dependency
becomes a goal.

## Design

### 1. A second Lambda: `skieratlas-ingest`
- **Runtime:** Python, arm64.
- **Tools, all off the shelf:**
  - [Herbie](https://herbie.readthedocs.io): fetches only the needed fields, by byte range, from the index
    files.
  - eccodes: decodes GRIB.
  - `omfiles`: reads the `.om` files.
- **Output:** one file per region per model run, `cache/_domain/models/<model>/<run>/<region>.json`, in
  the existing data bucket, holding each of the region's points in the shape of the API's response. Region
  servers read their one file instead of calling Open-Meteo. Not one file per point: S3 charges per file
  written, so per-point files would add cost with every point (about $0.50 a month at 74 points and around
  40 runs a day, about $2 at 300), while per-region files cost about $0.07 and grow only with regions.
- **Times in UTC.** The ingest stores UTC; the reader applies each point's time zone the way the API does
  (one fixed offset for the whole reply, Phase 0 results, "Solar"). All points so far are on Mountain time;
  a Pacific state must work without changes.
- **Packaging:** eccodes may not fit in a zip package (250 MB unzipped). A container image in ECR is the
  fallback, at about $0.10 a month.

### 1a. The points come from Ski Atlas, not from the ingest
The trial scripts have their points written in (3 points each, and a fixed 74-cell box in the test
Lambda); production doesn't. At each release Ski Atlas writes a points list to its own data bucket,
`cache/_domain/models/points.json`: each point's id, region, latitude, longitude, elevation and time zone,
taken from the region configs it already builds from. The ingest reads that list at the start of every
run. Adding a state is then the usual playbook (CLAUDE.md) and nothing in `ski-atlas-opendata` changes:
the next run of each model covers the new points.

- **The dependency runs one way.** Ski Atlas writes a file it owns; the opendata repo reads it. Ski Atlas
  still never depends on the opendata repo (Requirement 4).
- **A brand-new point before its first run** has no file yet: the switch falls back to Open-Meteo until
  the next run lands (at most 6 hours for the ensembles), so nothing breaks.
- **Points in the same grid cell share their reads** (and their decoded values), so close points cost
  nothing extra.

### 2. Started on demand
When a data file needs a newer run than the store has, the region server starts the ingest in the
background under the existing lock. Visitors meanwhile get the last copy, as now. One ingest per model run
serves all 74 points. With nobody looking, nothing runs. The nightly rule can start one too, so the record
for the temperature bias has no gaps.

### 3. A module behind a switch
All Open-Meteo forecast data reaches the server through one place: the cached `source(...)` →
`upstream(url)` calls in `core/server/index.js`. The swap goes there.

- **A separate repo, `johnnyhonda/ski-atlas-opendata`** (owner's call, 2026-12-27, to keep Ski
  Atlas from becoming a monolith; private at first, public under MIT since 2026-12-28): the ingest, its Lambda and its Python dependencies. It writes files in the shape of
  Open-Meteo's API responses to S3; that is the whole contract.
- **In Ski Atlas, only a thin reader** that fetches those files where it would call the API, so blending,
  calibration and the pages don't know the difference.
- **A switch per part in `domain.config.ts`:**

  ```ts
  forecastSource: { nbm: "open-meteo", ecmwf: "open-meteo", gfs: "open-meteo", gem: "open-meteo",
                    ensembles: "open-meteo", tempBias: "open-meteo" }
  // each: "open-meteo" | "compare" | "open-data"
  ```

  - `"open-meteo"`: today's behavior. When every part is set to it, the ingest isn't deployed.
  - `"compare"`: serve Open-Meteo's data; also build ours and run the parity test on live runs.
  - `"open-data"`: serve ours, and fall back to Open-Meteo automatically if a run is missing.
- **Easy to undo.** Any part goes back with a config change and a release; deleting the module returns
  the site to what it is today.

### 3a. Deployment: open data first, Open-Meteo as the fallback (owner, 2026-12-27)

Two stacks deployed on their own, meeting only in files in Ski Atlas's data bucket:

```
Ski Atlas release ──writes──▶ models/points.json        (every point: id, region, lat, lon, elev, tz)
Ski Atlas server  ──invokes─▶ ingest Lambda (async, when a newer run is due)
ingest Lambda     ──reads───▶ points.json + agency buckets
                  ──writes──▶ models/<model>/<run>/<region>.json + models/<model>/latest.json
Ski Atlas server  ──reads───▶ latest.json → its region's file   (or Open-Meteo if anything is wrong)
```

- **The ingest is its own stack in `ski-atlas-opendata`**, released the same way as Ski Atlas: only the owner
  deploys, through its own GitHub OIDC role scoped to its own resources. Its Lambda role is granted, in that
  repo, read on `points.json` and write on `models/` in Ski Atlas's data bucket (same account). Ski Atlas
  grants it nothing. Ski Atlas's only addition is its server's permission to invoke the ingest by name, added
  only while a switch isn't `"open-meteo"`.
- **The server's rule, per request, for a part set to `"open-data"`:** read the model's `latest.json`; use
  our file if the run is fresh (no older than the model's cycle plus its usual delay), the format version is
  one the reader knows, the point is in the file, and the values pass a sanity check (the right number of
  hours, `null`s where expected). Otherwise serve Open-Meteo for that request, as today, and start the ingest
  in the background if the run is stale. A missing run, a new point or a bad file costs one request's
  fallback, never an outage.
- **Fallbacks are counted** per model and reason (stale run, point missing, bad file, ingest error) and shown
  on the usage page. Healthy is near zero; a rising count shows an upstream change early.
- **A permanent nightly canary:** one point per region per model compared with the API (about 12 calls a
  night). Exactness holds only while Open-Meteo processes data the same way; a mismatch is shown on the usage
  page and decided by the owner, never switched automatically. It also keeps the fallback path exercised.
- **New states need nothing here.** `points.json` is generated at release from the region configs; the ingest
  writes one file per region it names. Points a model doesn't cover (NBM in Alaska, outside every GEM grid)
  are listed in `latest.json`, and the reader sends those to Open-Meteo for that model.
- **Rollout per part:** `"compare"` until its nightly report is clean, then `"open-data"`. Back with a config
  change and a release.

### 4. Reproducing Open-Meteo's processing
**This is the hard part.** The calibrations were fitted on API output, so the new inputs have to match it:
- converting accumulated precipitation into amounts per step
- spreading 3- and 6-hourly steps into hours the way Open-Meteo does
- its 2 m temperature elevation correction
- which grid cell it picks (nearest cell, or by elevation)
- joining the GFS grids and the GEM grids (HRDPS → RDPS → GDPS)
- deriving wind speed and direction from u/v, and apparent temperature
- the freezing level where a model doesn't carry it

If any of this can't be matched, the affected calibrations need refitting on the new inputs.

Open-Meteo's processing code is open source under AGPL-3.0; this repo is MIT. We use their code as the
reference for *what* each step does and write our own, with the parity test as the proof, rather than
copying their code in (AGPL code would bring obligations an MIT repo doesn't have). This is a reading of
the licenses, not legal advice.

### 5. The parity test, then shadow mode
Open-Meteo builds from the same inputs we'd read: the regular models are the values in its own bucket,
and the ensembles come from the same ECMWF and NOAA files. So "exact" is testable:

- **The rule:** for the same model run, point, hour, variable and member, our value equals the API's
  value as the API returns it. For ensembles from raw GRIB, Open-Meteo rounds values when it stores them;
  we apply the same rounding before comparing.
- **The report:** a script compares every point, hour, variable and member of a run with the API and lists
  every mismatch with its size. Then it runs the whole forecast both ways and compares the outputs
  (snowfall totals, the likely range, the day 5+ average).
- **The gate:** a part switches only when its report shows no mismatches. Any gap goes to the owner.
- **Shadow mode:** in `"compare"`, the same report runs nightly on live runs. The scorecard is the final
  check.

## Cost

- **Downloads and requests:** free to us: the bucket owners pay requests and outbound transfer, and inbound
  transfer to us-east-1 is $0.00/GB (Phase 0 results, "Reading the buckets costs us nothing").
- **Compute (measured on Lambda):** both ensembles, all four runs a day, about 50k–65k GB-s a month: 12–16% of
  Lambda's free 400,000. The deterministic models are a few small reads per point.
- **ECR:** needed (eccodes doesn't fit a zip package); a few cents a month for the image.
- **Storage for our own record:** cents.
- **What we gain:**
  - no daily cap
  - no non-commercial restriction
  - the `OPEN_METEO_PER_DAY` throttling and its usage-page card can go
  - new points and states add no ensemble compute and need no change to the ingest ("How it scales")

### How it scales with points and states

| Part | Grows with | Why |
|---|---|---|
| Ensemble compute and downloads | Model runs only | A GRIB field is decoded whole however few points need it; picking out one more point takes microseconds |
| Downloads' cost | Nothing | Bucket owners pay; transfer into us-east-1 is free |
| NBM and the regular models | Points, slowly | About 100 small chunk reads per point (6–8 s from home, faster in parallel on Lambda); a few hundred points stay a minute or two per run and a small share of the free tier |
| Files written to S3 | Regions | One file per region per run (Design, 1) |
| Open-Meteo's daily cap | Nothing (forecasts) | Only calibration still calls Open-Meteo, once per state |

- **Coverage.** NBM covers the lower 48 only, as Ski Atlas's NBM call does today; Alaska would need NBM's
  separate Alaska grid. GEM's HRDPS reaches only near the Canadian border, and the coarser GEM grids fill
  in exactly as the API does (already in the parity code). Both ensembles, GFS and ECMWF are global.
- **Calibration** for a new state keeps using Open-Meteo's history API (Open decisions, 3).

## Phases

| # | Phase | Done when |
|---|---|---|
| 0 | **Trial**, on the owner's machine ($0, nothing live touched). First NBM from the bucket for 3 points (Steamboat, Alta, Jackson), then one ECMWF ensemble run from the raw files | The parity report shows no mismatches (or each gap is explained to the owner); decode times measured, so the cost estimate becomes a figure. **Go or no-go.** |
| 1 | The module, the switch and the model store, set to `"compare"` for NBM. The points list written at release (Design, 1a) and one file per region per run; nothing in the ingest names a point. Start keeping our own daily forecast record | A nightly parity report; a test point added to the list shows up in the next run with no change to the ingest |
| 2 | Deterministic models from the bucket: NBM and ECMWF first, then GFS and GEM with their grids joined | Shadow comparisons agree; forecast files unchanged in output after the switch |
| 3 | Ensembles from raw GRIB | Same, plus the likely range and the day 5+ average unchanged |
| 4 | Temperature bias (`learnTemp`) from our own record | 16 days of record kept |
| 5 | Every part on `"open-data"`, Open-Meteo kept as the fallback with the nightly canary (Design, 3a). The Open-Meteo call count and cap and their usage-page card stay (the owner, 2026-12-28), beside the fallback count | Fallbacks near zero for a sustained period |
| 5b | Later, the owner's call once the system has proven itself for some time: retire Open-Meteo (remove the fallback and the browser fallback, show the last data file and its age instead, take Open-Meteo out of the CSP) | No Open-Meteo traffic from the site |
| 6 | Sovereignty (owner, 2026-12-30): the deterministic models from the agencies' files, our own forecast record and gridded archive, calibration and owner tools from the agencies' archives (`next-steps.md`, section 2) | Nothing in Ski Atlas reads anything from Open-Meteo |

## Risks

- **Matching Open-Meteo's processing.** If it can't be matched, calibrations need refitting, which needs
  years of history on the new inputs. Phase 0 exists to find this out early.
- **More to maintain.** A second runtime (Python in Lambda) and a GRIB pipeline. Off-the-shelf tools keep it
  small, but it's more than an API call.
- **Attribution.** CC BY 4.0 (ECMWF and Open-Meteo data) needs a credits line. The site has none yet; a
  sources and credits page is already planned (CLAUDE.md, Page structure).
- **Short runs.** ECMWF's 06z and 18z ensembles reach only 6 days. Confirmed in Phase 0: the API fills the
  rest from the latest 00z or 12z run, and so must we.
- **Upstream changes.** Bucket layouts and GRIB index formats can change without notice. The shadow
  comparison and the API fallback (kept until Phase 5) cover this during the move.

## Phase 0 results

### NBM from the bucket: identical (2026-12-27)

`ski-atlas-opendata/trial/nbm_parity.py`, 3 points (Steamboat, Alta, Jackson Hole), the live run, every
hour the API returns (294 per point; NBM ends there):

| Variable | Result |
|---|---|
| precipitation, temperature_2m, relative_humidity_2m, wind_speed_10m, wind_direction_10m, wind_gusts_10m, cloud_cover | identical on every hour, in metric and in Ski Atlas's units |
| apparent_temperature (derived: Steadman, from the corrected temperature, humidity, 10 m wind and shortwave radiation) | identical on every hour |
| temperature_700hPa, freezing_level_height, wind_speed_700hPa, wind_direction_700hPa | null from the API for NBM too: nothing to rebuild |

How it matches:
- **Grid cell.** The API's default choice: the nearest cell if within 100 m of the requested elevation,
  else the best elevation match in the 3×3 around it, each km away costing 30 m. Same cells as the API.
- **Temperature.** +0.0065 °C per metre from the cell's elevation to the requested one, in Float32.
- **Reads.** One point's whole series is one compressed chunk (1×9 cells × 313 h) per variable: a few small
  reads per point.

Timing: about 65 s for 3 points from a home connection, mostly per-file overhead (each read opens the file and
its index). Not yet measured from Lambda.

### ECMWF IFS ensemble from raw GRIB: identical (2026-12-27)

`ski-atlas-opendata/trial/ecmwf_ens_parity.py`, the same 3 points, precipitation and 2 m temperature, all
51 members, 378 hours, against the API's reply for the 2026-12-27 06z run: **every value identical**, 19,278
per point, variable and unit (231,336 in all), in metric and in Ski Atlas's units. The grid cells match.

What the match depends on (each found from Open-Meteo's code and confirmed by the data):
- **Members.** Member 0, the control, is the HRES run (`oper-fc`); `enfo-ef` holds members 1–50.
- **The API mixes runs.** Each 3-hourly value comes from the newest run that has one: here the 06z run for
  its 144 h, then the 00z run's tail to 360 h, and the previous day's four runs for the past day. Precipitation
  at a run's hour 0 comes from the previous run. (This settles the "short runs" risk below: a 06z/18z ingest
  needs the last 00z/12z run's tail too.)
- **Conversion.** Temperature 2t − 273.15; precipitation de-accumulated (each step minus the last) × 1000;
  both rounded to storage precision (0.1 mm, 0.05 °C).
- **6-hourly to 3-hourly** (after 144 h): round the native steps, then fill the gaps (precipitation split
  evenly, temperature by Hermite), then round again. Filling before rounding was off by one storage step
  on about 7% of that part; the order fixed it.
- **Hourly.** Precipitation is the next 3-hourly amount × 1/3; temperature is a Hermite curve rounded to
  0.05 °C, then the elevation correction. Then units and the API's decimals.
- **Alta's 0.25° cell is 827 m below the point** (2189 m), so its ensemble temperatures lean on the
  elevation correction, as they already do through the API.

Measured (one comparison, home connection, 6 parallel range downloads from `ecmwf-forecasts` in
eu-central-1): 9,843 fields, 3.93 GB (0.40 MB a field), **decode 6 ms a field** (the plan assumed 100 ms),
307 s wall; reruns from cache 11 s.

Extrapolated (cost is per field, not per point, so this holds for 74 points):
- **Per day:** a 00z/12z run is 8,619 fields (about 3.5 GB), a 06z/18z run 4,947 (about 2.0 GB): 27,132
  fields and about 10.8 GB a day for the ECMWF ensemble.
- **Lambda:** about 450–1,030 s a day including downloads, so 14k–31k GB-s a month at 1024 MB (28k–62k at
  2048 MB): 3–16% of the free 400k. A 00z run takes about 1.5–5 minutes, inside the 15-minute limit.
- **Still to check from a real Lambda:** download speed from eu-central-1.

### Reading the buckets costs us nothing (confirmed 2026-12-27)

- **None is Requester Pays.** `s3api get-bucket-request-payment` gives `BucketOwner` for `ecmwf-forecasts`
  (eu-central-1), `noaa-gefs-pds` (us-east-1) and `openmeteo` (us-west-2). AWS: "In general, bucket owners
  pay for all Amazon S3 storage and data transfer costs that are associated with their bucket"
  ([Requester Pays](https://docs.aws.amazon.com/AmazonS3/latest/userguide/RequesterPaysBuckets.html)).
  That covers the GET requests too.
- **Transfer between regions is charged on the sending side only.** AWS Price List API (`AWSDataTransfer`):
  "EU (Germany) data transfer to US East (Northern Virginia)", InterRegion Outbound, $0.02/GB (charged in
  Frankfurt, to the bucket owner); "US East (Northern Virginia) data transfer from EU (Germany)",
  InterRegion Inbound, **$0.00/GB**; the same $0.00 from US West (Oregon).
- **GEFS** is in us-east-1 with our Lambda: no transfer between regions at all.
- **Design rule:** the ingest Lambda stays outside a VPC, as the API Lambda is. A NAT gateway would add
  $0.045/GB of processing on our side.

### ECMWF, GFS and GEM from the bucket: identical (2026-12-27)

`ski-atlas-opendata/trial/det_parity.py`, the same 3 points, all 12 of Ski Atlas's hourly variables, Ski
Atlas's exact global-models request (the three models together, the point's elevation, 16 days + 1 past
day, local time). Two snapshots a minute apart, the bucket unchanged during each: **every value identical**,
71,352 per snapshot (216 point × model × variable × unit combinations), compared as the API's JSON writes them.

| Model | Hours | Result |
|---|---|---|
| `ecmwf_ifs025` | 378 | 11 variables identical; freezing level is null from the API too |
| `gfs_global` | 408 | all 12 identical |
| `gem_seamless` | 258 | 11 variables identical; freezing level is null from the API too |

What the match depends on:
- **GFS:** the 0.13° surface model, with the 0.25° model filling what it lacks (700 hPa, freezing level,
  gusts); both hourly, joined before wind is derived. No seam at day 5 in the merged series.
- **GEM:** a ranked list, HRDPS continental → RDPS 10 km → GDPS 15 km → GDPS 15 km upper levels (3-hourly).
  Each is derived on its own, then the highest available wins; where a lower one takes over, the last 3 hours
  of the higher one are blended toward it (¾, ½, ¼). HRDPS doesn't reach Steamboat or Alta (just outside its
  southern edge), so GEM starts with RDPS there; Jackson gets HRDPS.
- **3-hourly to hourly** (ECMWF, GDPS upper levels): Hermite with Open-Meteo's edge rules, rounded to each
  file's scale and bounded for humidity, cloud and wind; exact steps pass through unchanged. Precipitation:
  the next 3-hour amount × 1/3. GDPS 700 hPa direction: linear in degrees.
- **Derived:** wind speed √(u²+v²) from the interpolated components; direction with Open-Meteo's fast atan2
  in Float32; apparent temperature from the corrected temperature; temperature corrected by 0.0065 °C/m from
  each model's own cell.
- **Units** in Float32 (mph ×2.237, feet ×3.280839895), formatted as the API writes them.

**Not yet built: ECMWF's solar-aware interpolation of 3-hourly radiation.** It only changes apparent
temperature in hours above 550 W/m². The highest ECMWF hour in this window was 533 W/m² (Alta, Jan 9), so it
didn't show; from spring on it will. It must be built and pass before ECMWF switches over.

Reads: 90–112 chunks, about 140–176 KB and 6–8 s per point (16 parallel reads, home connection).

### GEFS from raw GRIB: identical (2026-12-27)

`ski-atlas-opendata/trial/gefs_ens_parity.py`, the same 3 points, precipitation and 2 m temperature, all 31
members, 270 hours, against the API's reply for the 2026-12-27 12z run (saved after Open-Meteo merged it):
**every value identical**, 100,440 in all (8,370 per point, variable and unit). The grid cells match.

What the match depends on:
- **Which files.** Ski Atlas's `gfs025` is `ncep_gefs025`: the 0.25° `pgrb2sp25` files alone, every 3 h to
  240 h, all four runs a day. No 0.5° tail (that is a different model, `ncep_gefs_seamless`). The API's last
  value is the latest run + 240 h.
- **Members.** The control is `gec00`, members 1–30 `gep01`–`gep30`.
- **Grid.** NOAA's columns start at 0° E and rows run north to south; Open-Meteo shifts by 180° and flips.
- **Precipitation.** NOAA's totals restart every 6 h (0-3, 0-6, 6-9, 6-12, …). Each step minus the previous
  one, unless that step starts a 6-hour block; hour 0 skipped. Storage 0.1 mm; temperature TMP − 273.15 at
  0.05 °C. All steps are 3-hourly, so no gap filling; the hourly read is the ECMWF trial's, unchanged.
- **Runs mixed** as for ECMWF: the newest run for its whole 240 h, and the previous day's runs for the past day.

Measured (home connection): 5,704 fields, 2.94 GB (0.52 MB a field), decode 5.6 ms a field, 200 s wall.
Per day (4 runs): about 20,000 fields, 10.3 GB; Lambda about 10k–26k GB-s a month at 1024 MB.

### Phase 0 summary

| Data | Source | Result |
|---|---|---|
| NBM, 8 variables | `s3://openmeteo` | identical |
| ECMWF, GFS, GEM, all 12 variables | `s3://openmeteo` | identical, ECMWF's sunlight interpolation included (tested on sunny June and September weeks) |
| ECMWF ensemble, 51 members | `s3://ecmwf-forecasts` (raw GRIB) | identical |
| GEFS, 31 members | `s3://noaa-gefs-pds` (raw GRIB) | identical |

- **Cost:** both ensembles together, about 24k–57k GB-s a month at 1024 MB: 6–14% of Lambda's free 400k.
  Reading the buckets costs us nothing (above).
- **Still to do before the go / no-go:** nothing in the trial. Decide how `learnTemp` gets past forecasts
  (Phase 4: our own record).

### ECMWF's sunlight interpolation: identical (2026-12-27)

`ski-atlas-opendata/trial/solar.py`. Two sunny weeks from the bucket's history, all 12 variables, the same 3
points: 2026-06-15..21 (from `historical-forecast-api`, which serves the same files; 180 hours above 550 W/m²)
and 2026-09-25..10-01 (from Ski Atlas's own endpoint; 87 such hours). **Every value identical**, 12,096 per
week, `shortwave_radiation` and `apparent_temperature` included; December still identical.

- **How:** each 3-hour mean becomes a clearness index (÷ the clear-sky mean for that interval), which is
  interpolated by Hermite between interval centres and multiplied back by the target hour's clear-sky mean.
  Clear sky from the sun's position (NREL SPA via pvlib) at the model cell, in Float32.
- **Found on the way:** the API writes local times with one fixed offset for the whole reply
  (`utc_offset_seconds`): America/Denver comes back as GMT-7 in June too, not MDT. The reader in Ski Atlas must
  keep that rule, so the times it hands the forecast code are the API's.

### The ingest on a real Lambda (2026-12-27)

A test function (arm64, container image), deleted after the runs. Whole runs, every step and member, 74 cells:

| Run | Memory | Duration | Max memory used | GB-s |
|---|---|---|---|---|
| ECMWF ensemble 00z (8,619 fields, 3.5 GB from eu-central-1) | 2048 MB | 223 s | 711 MB | 456 |
| same | 1024 MB | 286–343 s | 765–787 MB | 287–344 |
| GEFS 12z (4,991 fields, 2.55 GB, us-east-1) | 2048 MB | 92 s | 731 MB | 184 |
| same | 1024 MB | 187 s | 822 MB | 187 |

- **Fits easily:** the longest run is under 6 minutes, against Lambda's 15.
- **Per month,** both ensembles at all four runs a day: about **50k GB-s at 1024 MB, 65k at 2048 MB**, which
  is 12–16% of Lambda's free 400k. Decoding is CPU-bound (40–100 ms a field on Lambda's 0.6–1.2 vCPU), so a
  bigger Lambda is faster but not cheaper; 1024 MB uses 80% of its memory, so 1536 MB is the safer setting.
- **Packaging:** eccodes' wheels come to 300 MB, over the 250 MB zip limit, so it ships as a container image
  (876 MB) on AWS's Lambda Python base image. ECR storage is a few cents a month.
- **Download speed:** about 12–16 MB/s from Frankfurt and 28 MB/s within us-east-1.
- **Start it asynchronously.** A synchronous call that runs for minutes can lose its connection and be
  retried (it happened once in the test, running the ingest twice).

## Phase 1 progress (2026-12-28)

**The ingest** (`ski-atlas-opendata`, commit b8022dc):
- `ingest/nbm.py` builds NBM for every point in `points.json`, from Open-Meteo's bucket, with the Phase 0
  rules turned into production code (Float32 conversions to °F, mph and inches, the API's digits).
- `ingest/handler.py` writes one file per region per run and `latest.json`. It skips a run it already has
  (same bucket run, same points). It also tries again if the bucket changes run while being read.
- `infra/` holds its own Pulumi stack: an ECR image, the Lambda (arm64, 1536 MB, one run at a time, no
  retries on async starts), a role that reads and writes only `cache/_domain/models/` in Ski Atlas's data
  bucket, and 14-day logs, all tagged `app=skieratlas`. It's deployed by its own **Deploy** workflow
  (GitHub Actions on an arm64 runner, started by the owner, OIDC credentials, about 2 minutes), with the
  deploy role and repository rules in its own access stack (`infra/access.py`, owner's machine only).
  Pulumi Cloud keeps one OIDC issuer per address, so its Pulumi trust is a rule on Ski Atlas's issuer
  (`domain.config.ts` `release.pulumiAlsoTrusts`). The image carries only what the ingest imports
  (`requirements-lambda.txt`, 243 MB compressed).

**Ski Atlas:**
- `domain.config.ts`: `forecastSource` (NBM on `"compare"`, the rest on `"open-meteo"`) and
  `openData.functionName`.
- `core/build/build.ts` `openDataPoints`: the points list (every region's points plus its primary SNOTEL
  station, for the temperature record), built into the Lambda bundle. The Lambda publishes it before it
  starts the ingest, so a new state needs nothing in the ingest.
- `core/server/opendata.js`: the reader, the checks before serving (format, run age, point, window,
  values), fallback counts, and the comparison.
- `core/server/index.js`: NBM from open data when its switch is `"open-data"`, otherwise Open-Meteo as
  before, plus the nightly parity check (`opendata/parity/<model>/<date>` in each region's cache).
- `core/infra/lambda-handler.mjs`: publishes the points, starts the ingest (in the background at most
  every 10 minutes; waited for before the nightly checks, never retried by the SDK).
- `core/infra/domain-site.ts`: the server may start the ingest, and gets its name, only while a part isn't
  `"open-meteo"`.
- `yarn budget` counts the parity check's calls: about 108 a day.

**Tests, all passing:**
- `tests/parity_nbm.py` (ingest repo): all 85 points (74 resorts and 11 stations) against the API,
  208,080 of 208,080 values identical, no `null` differences. The reply's cell coordinates are within
  0.00003° of the API's, not to the digit. Ski Atlas doesn't read them.
- End to end: the ingest's files, read by Ski Atlas's reader, against the live API, one point per region:
  26,928 of 26,928 identical, with the same reply shape, units, offset and time-zone name.
- `test/unit/opendata.test.ts`: the reader rebuilds a saved API reply exactly. It also covers the
  offset rule, each reason to fall back, and the comparison. All 89 unit tests pass, and Ski Atlas without
  the ingest behaves as before.
- Timing from home: about 80 s for 85 points, mostly opening files in us-west-2. A run's files come to
  about 0.9 MB.
- **Deployed and run on AWS (2026-12-28):** the first test run of the deployed Lambda, with the release's
  `points.json` uploaded by hand, built the 04z NBM run for all 85 points in 79 s (88 s with start-up).
  Its files, read by Ski Atlas's reader, against the live API, one point per region: 26,928 of 26,928
  values identical, every point fit to serve, the API on the same run before and after.
- **The first nightly check (2026-12-28, 12:31 UTC, v1.1.2):** the nightly job ran the ingest (the 11z run,
  85 points, 81 s), then every region compared all its resorts with the API on that same run: 74 resorts,
  170,496 of 170,496 values identical, no `null` differences, no missing hours, no region skipped.

## Phase 2 progress (2026-12-28)

- **The ingest** (ski-atlas-opendata `ingest/det.py`, `ecmwf.py`, `gfs.py`, `gem.py`): the Phase 0 trial's
  steps as production code. ECMWF's sunlight interpolation reads the sun's positions from a table computed
  once with pvlib (`ingest/spa_table.json`, `tools/spa_table.py --check`), so the image stays without pvlib.
  Two things found on the way: a model's window is read to 17 days ahead, not to the bucket's
  `data_end_time`, because that is the newest run's end and a short ECMWF run (06z, 18z) leaves the previous
  run's later hours, which the API serves; and a run's folder is named by its run *and* its modification time
  (`<run>-<modified>`), because a run can be added to (and GEM's or GFS's files change with any of their
  domains), while Ski Atlas keeps a run's files in memory as never changing.
- **Parity, all 85 points** (`tests/parity_det.py`, Ski Atlas's global-models request, the three models in one
  request): 1,010,820 values identical (ECMWF 353,430, GFS 416,160, GEM 241,230), units included.
- **Deployed and run on AWS:** ECMWF 36 s, GFS 45 s, GEM 93 s for 85 points (the ingest runs one at a time:
  its reserved concurrency is 1, so the nightly job runs the four models in turn, about 4 minutes). Their files
  through Ski Atlas's reader (`replyFor`, `named`, `modelOf`), against the live API, one point per region:
  130,812 of 130,812 values identical, every point fit, every domain on the same run before and after.
- **Ski Atlas:** each of `ecmwf`, `gfs`, `gem` has its own switch. Those on `"open-data"` are served from the
  ingest, named `<variable>_<model>` and joined after Open-Meteo's reply so they take its columns; Open-Meteo
  is asked only while one of the three still needs it. The nightly parity check asks one global request per
  resort and compares each model switched on, only when Open-Meteo is on the same run of each of its domains
  (`latest.json` `domains`). A run being served is checked for a newer one every 30 minutes. `yarn budget`
  counts the extra nightly request.

## Phase 4 progress (2026-12-30)

- **Open-Meteo keeps every run in its bucket**, `openmeteo/data_run/<domain>/<date>/<run>/<variable>.om` (each
  run's own steps, listed in its `meta.json`), since 2026-09-26, for every domain except NBM, of which it keeps
  every third run. So the past forecasts don't have to wait for our own record: ski-atlas-opendata
  `ingest/previous.py` rebuilds `temperature_2m_previous_day1..7` from the archive for ECMWF, GFS and GEM, and from
  our record for NBM, and writes them in the Previous Runs API's shape. The ingest's function makes it when the
  nightly job asks for `previous_temperature`, before the correction is learned (145 s the first time; a night
  reads only the new runs, about 30 s).
- **Parity** (`tests/parity_previous.py`, Ski Atlas's own request): ECMWF, GFS and GEM identical for all 11
  stations, 17 days and 7 lead days, 94,248 values; the job's file on AWS matched every past hour too. Two
  rules the API doesn't document, found by the test: a run counts for a lead day only if it reaches that day's
  end (GEM's regional domain, 84 h, is no part of day 3; ECMWF's 06z and 18z runs, 144 h, of day 6), and the runs
  are merged per stored step before the hourly interpolation (one hour can draw on two runs).
- **NBM from our record**: identical on every hour whose newest run was recorded. The record polled every 20
  minutes and missed one NBM run in six (runs can land minutes apart); it now polls every 5 minutes, keeps NBM
  only, and logs each start. Until it covers the 16 days and 7 leads (about 2027-01-24), the nightly check counts
  NBM's uncovered hours as null mismatches.
- **Ski Atlas:** `learnTemp` behind `forecastSource.tempBias`: on `"compare"` it reads both, uses Open-Meteo's, and
  keeps each model's value-for-value comparison and whether the bias it gives is the same
  (`opendata/parity/previous_temperature/<date>`); on `"open-data"` it uses ours, Open-Meteo's when ours can't be
  (counted). The nightly job runs `previous_temperature` with the other ingests.
- **The scorecard snapshot** (Phase 5's leftover): its models at the forecast point and the station, and the
  ensembles, from open data for each part on `"open-data"` (`modelsAt`, `overlay`), in the snapshot's own window
  (no past day, 9 days). Live, against Open-Meteo's answer to the snapshot's request at Steamboat and its
  station: every value identical for all four models (9,936 values).

## Phase 3 progress (2026-12-29)

- **The ingest** (ski-atlas-opendata `ingest/ens.py`, `ecmwf_ens.py`, `gefs.py`): the Phase 0 trials' steps as
  production code, every member's hourly precipitation and 2 m temperature from the agencies' own GRIB files.
  Its own Lambda, `skieratlas-ingest-ens` (the ingest's image, now with eccodes), every 15 minutes; Ski Atlas
  never starts it. Each run's processed steps are kept in the data bucket (`<model>/runs/<run>.npz`, a few KB
  for an old run, about 65 KB for the newest at 11 cells), so a start that runs short of time carries on at the
  next, and a new run fetches only itself plus a few steps of the runs before. `latest.json` lists the
  previous six builds.
- **Parity, one point per region** (`tests/parity_ens.py`, Ski Atlas's ensemble request): ECMWF ensemble 437,580
  and GEFS 184,140 values identical, every member, units included.
- **Open-Meteo writes a new run a variable at a time and moves its meta.json last.** The first parity attempt
  found ECMWF's 12z temperature served while its precipitation and meta.json were still 06z; every value
  matched our 06z or our 12z build, none neither. So each variable is compared with the build of the run
  meta.json names and with the next run's, and taken from the one it matches.
- **Deployed and run on AWS:** the first start fetched and built both for 85 points in 485 s (ECMWF 317 s,
  GEFS 165 s), 907 MB of 1536 MB; later runs reuse the stored ones. Its files through Ski Atlas's reader
  (`replyFor`, `named`, merged as `ensembleModels` serves them), against the live API, one point per region:
  621,720 of 621,720 values identical, both on the same 12z run.
- **Ski Atlas:** one switch, `forecastSource.ensembles`, for both: on `"open-data"` both come from the ingest,
  else (or when either can't be served, counted) Open-Meteo's reply for both. The nightly parity check asks one
  ensemble request per region (its primary point) and compares each variable with the build of Open-Meteo's
  run or the next. The nightly job doesn't start the ensembles' ingest (`INGEST_NIGHTLY`); it publishes the
  points list for it. `yarn budget` counts the extra 11 requests a night.

## Phase 1 leftovers (2026-12-28)

- **Our own forecast record** (ski-atlas-opendata `ingest/record.py`), for Phase 4: its own Lambda,
  `skieratlas-ingest-record` (the ingest's image), started every 20 minutes by an EventBridge rule. For each
  deterministic model, each run not yet recorded is built as 2 m temperature at the 11 SNOTEL stations in the
  points list, with the ingest's own code (identical to the full build's), and kept as
  `cache/_domain/models/<model>/record/<run>.json` (18–26 KB). Every run, because the Previous Runs API's
  `previous_dayN` needs each run as it was when newest, and the bucket keeps only the newest. A separate
  function so it never takes the ingest's one run at a time (a refused synchronous start would fail the
  nightly ingest). The data bucket's 31-day expiry keeps the 23 days the correction needs (16 days, leads up
  to 7). On Lambda: under 10 s for NBM after reading only each point's 3x3 HSURF cells (the whole grid took
  40 s of every cold start, the main ingest's too), 4–6 s for the global models. Phase 4 checks it against
  the Previous Runs API before `learnTemp` uses it.
- **A test point** (`test:points-check`, colorado/north) added to the live `points.json`: the next ECMWF run
  had 86 points and the new one, its 4,158 values identical to the API on the same run. The original list
  was put back byte for byte and the run rebuilt for 85.

## Open decisions

1. **Ensemble source.** Raw GRIB every 6 h (keeps the rule; recommended), or dynamical.org's Zarr (cheaper,
   but daily only).
2. **Deterministic source.** Open-Meteo's open-data bucket (recommended), or the agencies directly.
3. **Calibration for new states.** Keep Open-Meteo's history APIs for that once-a-state job (within the free
   tier), or include Phase 6.
   **Decided by the owner, 2026-12-30: full sovereignty.** Ski Atlas gets the data from the agencies and transforms
   it itself, for the most scale at the least AWS compute, with no dependence on Open-Meteo: not its API (no paid
   tiers), not its bucket, not its history APIs. Phase 6 is no longer optional, and the deterministic models move
   from Open-Meteo's bucket to the agencies' files. The steps and the sources checked are in `next-steps.md`,
   section 2.
