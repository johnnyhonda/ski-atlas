# Next steps

What's left to do on Ski Atlas, in order. Tick items off here as they're done and add new ones as they come
up. The details behind the Open-Meteo items are in `plan-replace-open-meteo.md`.

Last updated 2026-12-30 (v1.1.8 live).

## 1. Replace Open-Meteo with open data (Phase 5)

Every part is built from open data and set to `"compare"` in `domain.config.ts`. The first full nightly parity
run (2026-12-30) matched Open-Meteo on every value of all six forecast parts and of ECMWF, GFS and GEM's past
forecasts.

- [x] **The parity reports (read 2027-01-02):** all six forecast parts match Open-Meteo on every value in all 11
      regions, NBM from NOAA's files included (02T11Z run). ECMWF, GFS and GEM's past forecasts match. NBM's
      past forecasts differ at 13–17 of 232 values a region: our record lacks 8 runs from before the NOAA switch
      (28T19Z, 29T02Z, 29T07Z, 29T14Z, 29T19Z, 30T01Z, 30T08Z, 30T19Z), and Open-Meteo wrote only some
      variables of 30T14Z, 31T02Z and 31T07Z. No gap since the switch (31T16Z). Not rebuilt (owner, 2027-01-02):
      the gaps leave the 16-day window by about 2027-01-23, before `tempBias` can switch anyway.
- [ ] Small fix to the past-forecast parity report: its `worst` list fills up with null gaps first, which hides
      the value mismatches. List the mismatches separately.
- [x] NBM switched to `"open-data"` (owner, 2027-01-02, with no visitors yet): ours served, Open-Meteo as the
      counted fallback. It saves about 1,780 Open-Meteo requests a day (`yarn budget`). The nightly check still
      compares it.
- [ ] **Owner:** switch ECMWF, GFS and GEM together (all three, or Open-Meteo is still called), about 590 a day.
- [ ] **Owner:** switch the ensembles, about 300 a day (each is heavy against Open-Meteo's daily limit).
- [ ] **Owner, not before about 2027-01-24:** switch `tempBias`, once our NBM record covers its whole window and
      the nightly report shows `biasSame` true for NBM.
- [ ] Phase 5 is done when the fallback count on the usage page stays near zero for a sustained period. The
      Open-Meteo call count and its card stay (owner, 2026-12-28).
- [ ] Before 5b, close two gaps where today the site falls back to Open-Meteo:
  - [ ] **Quiet hours.** The deterministic ingests start only when a visitor finds a run old (`opendata.js`:
        NBM counts as stale after 3 h). After 3 quiet hours site-wide, a visitor would get old data or wait about
        70 s for the ingest. Put the hourly NBM run and the 3-hourly global runs on their own schedule, like the
        ensembles. That costs almost nothing extra: with visitors spread over the day they run nearly every slot
        anyway.
  - [x] **New points** (2027-01-02). The new Lambda's first region request publishes a changed `points.json` and
        starts every model the ingest builds on request (`lambda-handler.mjs` checkPoints); a point a run doesn't
        have yet also starts the ingest (`opendata.js`). NBM (every 5 minutes) and the ensembles (every 15)
        rebuild on their own schedules when `pointsHash` changes.
- [ ] Shorten `freshness.staleH` for forecast files from 6 h to 1–2 h. Today the first visitor to a quiet point gets
      a file up to 6 hours old at once (the page shows its age) while a fresh one is made. With 1–2 h they get a
      fresh file after a few seconds' wait. Lambda cost is about the same.
- [ ] **Owner's call, later:** Phase 5b, retire Open-Meteo. Remove the server fallback (and its Previous Runs
      fallback, `core/server/index.js`) and the browser's direct Open-Meteo fallback, show the last data file and its
      age instead, and take Open-Meteo out of the CSP.

## 2. Sovereignty: our own data, transformed ourselves (owner, 2026-12-30)

The goal: the most scale for the least AWS compute, with no dependence on Open-Meteo at all. We don't want to pay
for Open-Meteo's higher tiers, and Open-Meteo's own data comes from the same agencies, so we get it from the
agencies and transform it ourselves. Section 1 removes the API; this section removes Open-Meteo's bucket and its
history APIs.

What still depends on Open-Meteo after Phase 5b:

| Dependency | Used for | Replaced by |
|---|---|---|
| Open-Meteo's open-data bucket (`s3://openmeteo/data/`) | NBM, ECMWF, GFS and GEM in the ingest | The agencies' own files (below) |
| Its run archive (`s3://openmeteo/data_run/`) | Past forecasts for ECMWF, GFS and GEM (temperature correction) | Our own record, kept for all four models |
| Its Previous Runs and Historical Forecast APIs | Calibration (`calibrate.py`), `backfill_scorecard.mjs`, `review_resorts.mjs` | The agencies' archives, then our own archive |

The sources, checked 2026-12-30 (all on AWS Open Data in us-east-1 or approved earlier: free to read, the bucket
owners pay for requests and transfer):

| Model | Live and archive | History | Notes |
|---|---|---|---|
| NBM | `s3://noaa-nbm-grib2-pds/blend.<YYYYMMDD>/<HH>/core/` | 2020-05-18 to today, every day but 2020-10-23 to 25 | All 24 runs a day. Steps hourly to 36 h, 3-hourly to 192 h, 6-hourly to 264 h, with a `.idx` per file for byte-range reads. A step has every field the forecast uses (APCP, TMP, SNOWLVL, SNOWLR, WIND, WDIR, GUST, TCDC, PTYPE…). **The CONUS grid reaches 57° N:** real values at Whistler, Revelstoke, Fernie, Red Mountain, Big White, Sun Peaks, Lake Louise, Sunshine and Marmot Basin. Its quality in Canada is untested. Alaska has its own grid (`.ak.`). |
| GFS | `s3://noaa-gfs-bdp-pds/gfs.<YYYYMMDD>/<HH>/` (`atmos/` in later years) | 2021-01-01 to today, no gaps | 4 runs a day, 0.25° `pgrb2` with `.idx`, to 384 h. Has 2 m temperature, precipitation and 700 mb wind and height (the calibration's storm direction). |
| ECMWF IFS | `s3://ecmwf-forecasts` (approved, the ensembles' source) | 2023-01-18 to today | The deterministic run (`oper`) beside the ensembles. |
| GEM | Not on AWS that we know of; Environment Canada's MSC Datamart (`dd.weather.gc.ca`) | About a month | A new source: ask the owner before using it. Without a long archive, GEM's calibration comes from our own archive (below), or GEM stays uncorrected. |
| GEFS | `s3://noaa-gefs-pds` (approved) | 2017 to today | Already ingested raw. |

- [ ] **Start our own gridded archive** right after the switch. It's the one piece that can't be made up later.
      Each day, for the whole area we cover, keep each model's 1–7-day forecasts in the form calibration needs:
      daily precipitation by lead day, 2 m temperature by 3-hour block for day 1, GFS 700 mb wind. Then any future
      point anywhere in that area is calibrated from our own data, with no outside archive. About $0.15–0.30 a
      month of S3 per year kept, for the US West and western Canada.
- [x] **The NBM trial (2026-12-31):** NBM from NOAA's own files (ski-atlas-opendata `ingest/nbm_raw.py`,
      `tests/trial_nbm_raw.py`; on Lambda `{"model": "trial_nbm_raw"}`).
      - **Identical to Open-Meteo's bucket** for 7 of 8 variables at first (all 8 with the item below), every value at every hour of the run for all
        85 points (21,384 each), locally and on Lambda: temperature, humidity, wind speed, direction and gusts,
        cloud cover, precipitation. That covers Open-Meteo's steps, its message choice, scale factors and fills
        (Hermite clamped to bounds, linear in degrees, backwards sum), and NBM's alternate-row scanning.
      - **Cost, measured:** a whole run is 820 messages, 1.28 GB read from NOAA (free: same region, the bucket
        owner pays), about 60 s on the 1536 MB ingest Lambda (decoding is the bottleneck: about 63 s of CPU),
        peak 1.2 GB. That's about 90 GB-s a run, **about 65k GB-s a month for hourly NBM, the same for any
        number of points**. Today's bucket path is about 73k a month at 85 points and grows with them, so the
        raw path is already cheaper at today's size; at 350 points it is about a fifth.
- [x] Shortwave radiation, the eighth variable (2026-12-31): Open-Meteo's instantaneous-to-average solar
      converter and its solar gap fill, ported (ski-atlas-opendata `ingest/nbm_solar.py`, `docs/mathematics.md`
      10.5). **All 8 variables now match the bucket** on every value at every hour for all 85 points, on the 00Z
      and 01Z runs (01Z has hourly precipitation to 264 h), locally and on Lambda; about 1 s more per run.
      Seen on the way: Open-Meteo wrote the 01Z run after the 02Z one, so it processes NBM runs out of order.
- [x] NBM cell elevations of our own (2026-12-31): URMA's terrain (`s3://noaa-urma-pds`, NOAA's 2.5 km
      analysis on the same grid as NBM; approved by the owner), with water where URMA's wave height is defined
      (ski-atlas-opendata `ingest/nbm_elevation.py`, `docs/mathematics.md` 7.6). Open-Meteo built its HSURF by
      hand from files it doesn't name. Ours matches it at all but 18 land cells (the Great Salt Lake's edge,
      mostly 1 m), and **all 85 points get the same cell and elevation**. Its mask also lacks Open-Meteo's Great
      Salt Lake and Hudson Bay water. The trial now chooses cells with it: all 8 variables still identical
      (13Z run, locally and on Lambda). Built in 2 s, kept in the data bucket, rebuilt when it expires.
- [ ] Cell elevations for ECMWF, GFS and GEM: each needs its own model's surface height (a GRIB field in its
      files, to find when each model's trial starts).
- [x] The past hours (2026-12-31): the whole window the ingest writes (48 h before now to the newest run's
      end) merged from our own runs, at each hour the newest run with a value (ski-atlas-opendata
      `ingest/nbm_runs.py`, `docs/mathematics.md` 7.7). Older runs are built only for the hours they own,
      usually one (8 messages; equal to a whole build, `tests/check_nbm_partial.py`): the 55 runs of a cold
      window are about 1,500 messages (124 s on Lambda), and after that only the new run (the merge is 0.9 s).
      Runs are cached in the data bucket (55 runs: 433 KB). NOAA keeps every run, so the cache can always be
      rebuilt. Against the bucket: temperature and gusts identical at all 312 hours. Every other difference
      (16 hour-and-variable pairs) is an hour after a run Open-Meteo wrote only some variables of: the bucket
      keeps the previous run there (checked: equal to it at lead 2), while ours uses the newer one.
- [x] **NBM is ingested from NOAA's own files** (2026-12-31, ski-atlas-opendata `ingest/nbm_noaa.py`): NOAA's
      newest complete run, our URMA cell elevations, and the past hours from our own runs. The record's 5-minute
      schedule builds each run once and writes both Ski Atlas's NBM files and the run's record. Before the
      switch, compared with the bucket path's files (`tests/compare_nbm_paths.py`): same cells, same 309 hours,
      temperature and gusts identical; every other difference is an hour after a run Open-Meteo wrote only some
      variables of. First scheduled build: 16Z, 130 s with a cold run cache; skips cost about 0.45 s.
      `MALLOC_ARENA_MAX=2` was added after that build peaked at 1,522 of 1,536 MB.
- [x] Released (v1.1.9): the nightly NBM parity check compares the build of the run Open-Meteo serves
      (`latest.json` `previous`), instead of skipping when NOAA is ahead.
- [x] Ski Atlas's NBM switch (`forecastSource.nbm`) to "open-data" (2027-01-02).
- [x] **ECMWF and GFS from the agencies' own files** (2027-01-02, ski-atlas-opendata `ingest/ecmwf_raw.py`,
      `gfs_noaa.py`), the real ingest, built by their own Lambda (`skieratlas-ingest-det`, every 15 minutes, each
      new run once). GFS: identical to Open-Meteo on every value, own elevations identical to its HSURF. ECMWF:
      identical except 2 m and apparent temperature, up to 0.1–0.3 °F, from ECMWF's own orography (Open-Meteo's
      HSURF can't be rebuilt from ECMWF's files; owner's sovereignty rule), and 16 apparent-temperature values
      (0.1 °F) in the 6-hourly part. First cold builds on Lambda: ECMWF 48 s, GFS 200 s. Ski Atlas's parity
      picks the build whose every domain is on Open-Meteo's run (v1.1.12). Switches stay "compare".
- [x] **Owner (2027-01-02):** the MSC Datamart approved for GEM.
- [x] **GEM from ECCC's own files** (2027-01-02, ski-atlas-opendata `ingest/gem_eccc.py`), the real ingest, on
      its own Lambda (`skieratlas-ingest-gem`, every 15 minutes), told of complete runs by ECCC's AMQPS notices as
      its usage policy asks. First file identical to the API on all 11 variables (2,450 values each, 4 regions).
      HRDPS cells from a kept copy of Open-Meteo's HSURF: ECCC's current terrain would move 7 points to other
      cells (up to 6.5 °F), undoing their calibration; switch to ECCC's (`gem_raw.FROZEN`) once calibration comes
      from our own archive. Peak 485 MB. First start after a bootstrap assumed GDPS 00Z (no notice yet): check
      that notices arrive and keep GDPS current. Measure steady-state GB-s (estimated 105k a month).
- [ ] Credits line for ECCC when the credits page is made: "Data Source: Environment and Climate Change Canada".
- [ ] Our forecast record kept for all four models, from our own ingest, so the temperature correction's past
      forecasts no longer need `openmeteo/data_run`.
- [ ] Calibration from the agencies' archives (NBM from 2020, GFS from 2021, ECMWF from 2023), then from our own
      archive as it grows. A field is decoded whole, so one backfill calibrates every point in an area at once:
      a few dollars on Lambda, or $0 on the owner's machine. `calibrate.py`'s method stays; only its downloads
      change. The owner tools (`backfill_scorecard.mjs`, `review_resorts.mjs`) move to the same archive.
- [ ] Credits for every source we transform (NOAA, ECMWF CC BY 4.0, Environment Canada's licence) on the credits
      page (section 3).

## 3. Credits (licence requirement)

- [ ] A sources and credits page. Open-Meteo's and ECMWF's data are CC BY 4.0, which requires attribution, and
      the site has no credits line yet (plan, Risks; CLAUDE.md, Page structure: sources, credits and
      donations get pages of their own). Agree on the design first. Best done before the first switch to
      open data, since from then on the site also serves ECMWF's data directly.
- [ ] A donations page (CLAUDE.md, Page structure), when the owner wants one.

## 4. Engineering leftovers

- [ ] Fold into the region template (`core/templates/region/`) and `yarn new-region` the files Wyoming and
      Montana had to add by hand: `public/badge.svg`, `public/manifest.webmanifest`,
      `public/data/avalanche_paths.geojson`, `public/data/avalanche_zones.geojson`; and for a new state
      `atlases/<id>/public/icon-*.png` and `atlases/<id>/data/avalanche_deaths.json` (CLAUDE.md, Lessons from
      Wyoming).
- [ ] `yarn install` warns that esbuild 0.25.12 doesn't satisfy what Vite asks for (~0.27 or ~0.28). Align the
      versions and check the build output is unchanged.

## 5. Dates to keep in mind

- The API Lambda runs Node.js 26 (since v1.1.8). Lambda supports `nodejs26.x` until 2029-04-30, and blocks
  updates from 2029-07-01. The Pulumi AWS provider's enum stops at Node 24, so the runtime is set as a string
  in `core/infra/domain-site.ts`.
- The workflows install corepack from npm (pinned, 0.37.0), because Node 25+ doesn't ship it.
- The ingest Lambdas (ski-atlas-opendata) are container images, so Lambda's runtime notices don't cover
  them. Their Python version is set by their own image.

## Paused (owner's call)

- "% of runs open" on resort cards: researched 2026-12-23, paused. Which resorts publish an official figure is
  noted outside the repo; if built, a missing value must break nothing.
