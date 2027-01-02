// The brand's domain: one CloudFront distribution, one Lambda and one data bucket serve every atlas and
// region on it (core/infra/domain-site.ts), so adding either is config and data only.
// Only the owner can deploy: releases run on GitHub, started by the owner, with credentials from OIDC
// (release, below, and README "Releasing"); `yarn deploy` from the owner's machine uses the AWS profile
// below and Pulumi's token from the git-ignored .env. A clone can build and run every site but can't publish.
import { defineDomain } from "./core/config.ts";

export default defineDomain({
  domain: "skieratlas.com",
  name: "Skier Atlas",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain maps for skiers, region by region.",
  // Other names, each answered with a 301 to the domain under its path (the rest of the address kept):
  // www, and coloradoskiatlas.com, the Colorado atlas's name until 2026-12-24
  redirects: {
    "www.skieratlas.com": "",
    "coloradoskiatlas.com": "/colorado",
    "www.coloradoskiatlas.com": "/colorado",
  },
  repo: "https://github.com/johnnyhonda/ski-atlas",
  atlases: ["colorado", "utah", "wyoming", "montana"],
  // The home page's map: the lower 48 (US Census cartographic boundary extent, rounded out) and Alaska in an
  // inset, rendered by `yarn tool home landing_relief.py` (and `... landing_relief.py AK`) from zoom-6 and
  // zoom-5 terrain tiles, shading the lowlands too; states from `yarn tool home us_states.py`. Each atlas's
  // state opens it. Phones keep the West in view, where the atlases are.
  home: {
    relief: { image: "img/us-relief.webp", bounds: [-125.0, 24.4, -66.9, 49.5], width: 2600, height: 1431, zoom: 6, floorM: 0, relief: 4 },
    insets: [
      { state: "AK", relief: { image: "img/ak-relief.webp", bounds: [-179.5, 51.0, -129.5, 71.6], width: 900, height: 807, zoom: 5, floorM: 0, relief: 3 }, width: 0.17 },
    ],
    phoneFocusX: 0.2,
    choose: "Choose a state.",
  },
  // Data is fetched when someone asks for it, never on a timer: a region's forecast files are remade on
  // the first request after they expire, once, however many people ask (core/server/files.js). Nobody
  // looking means no requests to the sources. `yarn budget` shows the most this can ever ask of them.
  freshness: {
    // a point's forecast file (models, NWS grid, alerts, discussion): Open-Meteo updates hourly
    forecastH: 1,
    // the global models (ECMWF, GFS, GEM) get new runs every 6–12 hours, so a forecast file asks for them
    // at most this often and for NBM, which updates hourly, every time
    globalModelsH: 3,
    // Open-Meteo makes its ensembles every 6 hours, so asking more often gets the same runs
    ensemblesH: 6,
    // SNOTEL's readings shown are daily
    snotelH: 3,
    // avalanche.json and zones.json: centers publish once a day, sometimes updated; a file also expires
    // when a forecast in it ends, so a new day's forecast shows as soon as it's out
    avalancheH: 3,
    // an expired file younger than this is served at once while it's remade; older, the visitor waits
    // for the new one (a few seconds)
    staleH: 6,
    // Open-Meteo's free tier is 10,000 calls a day: past this many, files stay as they are until tomorrow
    // (UTC), leaving room for the nightly run and the pages' own fallbacks
    openMeteoPerDay: 8000,
    // the nightly job (scorecard snapshot, observations, corrections, then the scorecard file): after the
    // overnight model runs and SNOTEL's midnight reading
    nightlyUtc: "12:30",
    // `yarn refresh`: a region's files remade this many at a time
    atOnce: 4,
  },
  // Each part of the forecast: "open-meteo", "compare" or "open-data" (core/config.ts ForecastSource,
  // docs/plan-replace-open-meteo.md). NBM is served from the ingest (NOAA's own files; Open-Meteo whenever ours
  // can't be, counted), since 2027-01-02. The global models are being compared: Open-Meteo's are served, and the
  // nightly job checks the ingest's files against them value for value (NBM's too).
  forecastSource: { nbm: "open-data", ecmwf: "compare", gfs: "compare", gem: "compare", ensembles: "compare", tempBias: "compare" },
  openData: { functionName: "skieratlas-ingest" },
  aws: {
    profile: "johnnyhonda",
    region: "us-east-1",
    zones: { "skieratlas.com": "Z10251023D85L9GZ6E86C", "coloradoskiatlas.com": "Z0034574QVE49BWFL3U0" },
    // The stack, project and site bucket keep the names they were created with as Colorado's landing
    // page, so the distribution that owns the domain carries on
    project: "colorado-bc-atlas",
    stackName: "prod",
    // names may use {account} and {region}, filled in at deploy time from the credentials (core/infra/env.ts
    // resolveAccount), so the account's id isn't in the repo and a fork's names are its own
    siteBucket: "colorado-bc-atlas-site-{account}",
    dataBucket: "skieratlas-data-{account}",
    functionName: "skieratlas-api",
    // the account's limit is 1,000, shared with other sites
    maxConcurrency: 50,
    // the record's copy in another region (S3 replication of kv/)
    backupRegion: "us-west-2",
    backupBucket: "skieratlas-backup-{account}",
    // the account's email topic, which the billing alarm also uses (core/infra/alarms.ts)
    alarmTopic: "arn:aws:sns:{region}:{account}:NotifyMe",
    // every Ski Atlas resource carries app=skieratlas, so its costs show apart from the other sites' in the
    // account; the budgets email as the month's spending, and its forecast, pass each step (Route 53's two
    // zones are $1 a month of it)
    costTag: { key: "app", value: "skieratlas" },
    budgetLadder: { stepUsd: 5, upToUsd: 100 },
    // the key to the owner's usage page (skieratlas.com/admin/): made by `yarn access deploy`, never in the repo
    adminKeyParam: "/skieratlas/admin-key",
  },
  // Releases: the owner presses Run on .github/workflows/release.yml (or `yarn release`); only that
  // workflow, run from main in the production environment, can get AWS and Pulumi credentials, and only
  // people with write access (the owner) can run it. Set up by `yarn access deploy` (core/infra/access.ts).
  release: {
    github: "johnnyhonda/ski-atlas",
    // from `gh api repos/johnnyhonda/ski-atlas/actions/oidc/customization/sub` (immutable subject)
    subjectPrefix: "repo:johnnyhonda@35375773/ski-atlas@1509708528",
    environment: "production",
    branch: "main",
    role: "ski-atlas-github-release",
    // ski-atlas-opendata's Deploy workflow (its infra/access.py has its own AWS role): Pulumi Cloud only, for
    // its stack's state. A trust entry, not a dependency: Ski Atlas builds and runs the same without it.
    pulumiAlsoTrusts: ["repo:johnnyhonda@35375773/ski-atlas-opendata@1514022180:environment:production"],
    assetsBucket: "skieratlas-assets-{account}",
  },
});
