# Upstream

Ski Atlas began as a port of [wasatch-bc-atlas](https://github.com/skitech007/wasatch-bc-atlas) by
Matt Sanford (MIT). Its forecast engine, map, avalanche and scorecard code are his. This repo
reorganises them into a shared core plus per-region config. Fixes upstream are still worth porting.

Last reviewed: `2a3cc98` (2026-12-22, "Backup for every NWS feed, the 6 pm hour on its own day, and the chart opens at today")

`yarn upstream` lists upstream commits since that line and maps each changed file to its counterpart
here (`yarn upstream --diff` adds the diffs). Port what applies by hand, run `yarn test` and the e2e
check, then update the line above.

## Not ported

- Powder alerts (`alerts.js`, `worker/push.js`, `tools/push_check.mjs`): web push for big snow mornings.
  These need a push backend (VAPID keys and a subscription store); a candidate for later.
- Utah-specific tools: `tools/terrain_wasatch.py` became `core/tools/terrain.py`, which reads
  its boxes from each region's config. Its data now serves the Utah atlas's `central` region
  (`atlases/utah/regions/central`, the Cottonwoods): the forecast points, cams, tours (`tools/tours.json`, areas renamed
  to the names its app showed), slide paths, the fatality list (`atlases/utah/data/avalanche_deaths.json`),
  terrain box, wind station and Alta's measured snow ratios (`snow_ratio` in `alta_calibration.json`).
  Not ported: `alta_plot_history.py`, `snow_ratio.py`, `model_test.py`
  and `backtest_snow.mjs`, which use Alta's measured snow ratios; Colorado has no equivalent record.
- Cloudflare Workers hosting (`wrangler.jsonc`, KV). This project runs on AWS: S3, CloudFront and
  Lambda (`core/infra`).
