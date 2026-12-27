# Plan: replace the Open-Meteo API with open data

Status: **proposed, not started** (written 2026-12-27). Nothing here is built. If we go ahead, start with
Phase 0 (the trial) and update this file as decisions are made.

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
- **Output:** one small file per point per model run, `cache/_domain/models/<model>/<run>/<point>.json`,
  in the existing data bucket. Region servers read these instead of calling Open-Meteo.
- **Packaging:** eccodes may not fit in a zip package (250 MB unzipped). A container image in ECR is the
  fallback, at about $0.10 a month.

### 2. Started on demand
When a data file needs a newer run than the store has, the region server starts the ingest in the
background under the existing lock. Visitors meanwhile get the last copy, as now. One ingest per model run
serves all 74 points. With nobody looking, nothing runs. The nightly rule can start one too, so the record
for the temperature bias has no gaps.

### 3. An adapter in the forecast code
It returns the same shape Open-Meteo's responses have, so blending, calibration and the pages barely change.
`forecast-data.js` keeps its interface.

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

### 5. Shadow mode before each switch
For a while both paths run. The nightly job compares them, and the site keeps using the API until they
agree. The scorecard is the final check.

## Cost

- **Downloads and requests:** free. The buckets are AWS Open Data, and reads from Lambda are free.
- **Compute (an estimate, to measure in Phase 0):** about 48,000 fields a day. At about 0.1 s each, that's
  roughly 300,000 GB-s a month, against Lambda's free 400,000 GB-s. Expect $0–3 a month.
- **ECR, if needed:** about $0.10 a month.
- **Storage for our own record:** cents.
- **What we gain:**
  - no daily cap
  - no non-commercial restriction
  - the `OPEN_METEO_PER_DAY` throttling and its usage-page card can go
  - new points and states add no ensemble compute

## Phases

| # | Phase | Done when |
|---|---|---|
| 0 | **Trial.** Rebuild NBM, ECMWF and both ensembles for 3 points (Steamboat, Alta, Jackson) over a week, from the bucket and the raw files, on the owner's machine or a scratch Lambda | Hourly precipitation matches the API; 2 m temperature within about 0.3 °F; one ingest run fits in Lambda's 15 minutes; GB-s measured. **Go or no-go.** |
| 1 | The model store and adapter, in shadow mode. Start keeping our own daily forecast record | A nightly comparison report |
| 2 | Deterministic models from the bucket: NBM and ECMWF first, then GFS and GEM with their grids joined | Shadow comparisons agree; forecast files unchanged in output after the switch |
| 3 | Ensembles from raw GRIB | Same, plus the likely range and the day 5+ average unchanged |
| 4 | Temperature bias (`learnTemp`) from our own record | 16 days of record kept |
| 5 | Remove the browser fallback (show the last data file and its age instead) and Open-Meteo from the CSP. Retire the cap and its usage-page card | No Open-Meteo traffic from the site |
| 6 | Optional: calibration and owner tools from the archives | Those tools no longer call Open-Meteo |

## Risks

- **Matching Open-Meteo's processing.** If it can't be matched, calibrations need refitting, which needs
  years of history on the new inputs. Phase 0 exists to find this out early.
- **More to maintain.** A second runtime (Python in Lambda) and a GRIB pipeline. Off-the-shelf tools keep it
  small, but it's more than an API call.
- **Attribution.** CC BY 4.0 (ECMWF and Open-Meteo data) needs a credits line. The site has none yet; a
  sources and credits page is already planned (CLAUDE.md, Page structure).
- **Short runs.** ECMWF's 06z and 18z ensembles reach only 6 days. Days 7–15 come from the latest 00z or 12z
  run, which is believed to be what Open-Meteo already does. Check in Phase 0.
- **Upstream changes.** Bucket layouts and GRIB index formats can change without notice. The shadow
  comparison and the API fallback (kept until Phase 5) cover this during the move.

## Open decisions

1. **Ensemble source.** Raw GRIB every 6 h (keeps the rule; recommended), or dynamical.org's Zarr (cheaper,
   but daily only).
2. **Deterministic source.** Open-Meteo's open-data bucket (recommended), or the agencies directly.
3. **Calibration for new states.** Keep Open-Meteo's history APIs for that once-a-state job (within the free
   tier), or include Phase 6.
