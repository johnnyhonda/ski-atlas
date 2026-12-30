# Next steps

What's left to do on Ski Atlas, in order. Tick items off here as they're done and add new ones as they come
up. The details behind the Open-Meteo items are in `plan-replace-open-meteo.md`.

Last updated 2026-12-30 (v1.1.8 live).

## 1. Replace Open-Meteo with open data (Phase 5)

Every part is built from open data and set to `"compare"` in `domain.config.ts`. The first full nightly parity
run (2026-12-30) matched Open-Meteo on every value of all six forecast parts and of ECMWF, GFS and GEM's past
forecasts.

- [ ] **2026-12-31, after the 12:30 UTC nightly run:** read the parity reports
      (`cache/<state>/<region>/opendata/parity/<model>/<date>` in the data bucket, or the usage page).
      Check the NBM past forecasts at lead day 1 for 31T01Z and 31T08Z. Our record has no 30T01Z or 30T08Z
      NBM run, and neither was ever the newest in Open-Meteo's bucket. If our values match the API there,
      Open-Meteo skipped those runs too, as it did 29T02Z and 29T14Z, and the record needs no change. If they
      differ, the record is missing runs the API has, and needs fixing before `tempBias` can switch.
- [ ] Small fix to the past-forecast parity report: its `worst` list fills up with null gaps first, which hides
      the value mismatches. List the mismatches separately.
- [ ] **Owner:** after a few clean nights, switch NBM to `"open-data"` and release. It saves about 1,780
      Open-Meteo requests a day (`yarn budget`).
- [ ] **Owner:** switch ECMWF, GFS and GEM together (all three, or Open-Meteo is still called), about 590 a day.
- [ ] **Owner:** switch the ensembles, about 300 a day (each is heavy against Open-Meteo's daily limit).
- [ ] **Owner, not before about 2027-01-24:** switch `tempBias`, once our NBM record covers its whole window and
      the nightly report shows `biasSame` true for NBM.
- [ ] Phase 5 is done when the fallback count on the usage page stays near zero for a sustained period. The
      Open-Meteo call count and its card stay (owner, 2026-12-28).
- [ ] **Owner's call, later:** Phase 5b, retire Open-Meteo. Remove the server fallback (and its Previous Runs
      fallback, `core/server/index.js`) and the browser's direct Open-Meteo fallback, show the last data file and its
      age instead, and take Open-Meteo out of the CSP.
- [ ] **Owner's call, optional:** Phase 6, calibration and owner tools without Open-Meteo. Open-Meteo's run
      archive goes back only to 2026-09-26; its main data chunks' history (`data_spatial/`) is unexplored.
      Until then, calibrating a new state keeps using Open-Meteo's history APIs (plan, open decision 3).

## 2. Credits (licence requirement)

- [ ] A sources and credits page. Open-Meteo's and ECMWF's data are CC BY 4.0, which requires attribution, and
      the site has no credits line yet (plan, Risks; CLAUDE.md, Page structure: sources, credits and
      donations get pages of their own). Agree on the design first. Best done before the first switch to
      open data, since from then on the site also serves ECMWF's data directly.
- [ ] A donations page (CLAUDE.md, Page structure), when the owner wants one.

## 3. Engineering leftovers

- [ ] Fold into the region template (`core/templates/region/`) and `yarn new-region` the files Wyoming and
      Montana had to add by hand: `public/badge.svg`, `public/manifest.webmanifest`,
      `public/data/avalanche_paths.geojson`, `public/data/avalanche_zones.geojson`; and for a new state
      `atlases/<id>/public/icon-*.png` and `atlases/<id>/data/avalanche_deaths.json` (CLAUDE.md, Lessons from
      Wyoming).
- [ ] `yarn install` warns that esbuild 0.25.12 doesn't satisfy what Vite asks for (~0.27 or ~0.28). Align the
      versions and check the build output is unchanged.

## 4. Dates to keep in mind

- The API Lambda runs Node.js 26 (since v1.1.8). Lambda supports `nodejs26.x` until 2029-04-30, and blocks
  updates from 2029-07-01. The Pulumi AWS provider's enum stops at Node 24, so the runtime is set as a string
  in `core/infra/domain-site.ts`.
- The workflows install corepack from npm (pinned, 0.37.0), because Node 25+ doesn't ship it.
- The ingest Lambdas (ski-atlas-opendata) are container images, so Lambda's runtime notices don't cover
  them. Their Python version is set by their own image.

## Paused (owner's call)

- "% of runs open" on resort cards: researched 2026-12-23, paused. Which resorts publish an official figure is
  noted outside the repo; if built, a missing value must break nothing.
