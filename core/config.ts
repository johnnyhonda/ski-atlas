// The shape of the whole thing, in three layers:
//   domain.config.ts   the brand's domain (skieratlas.com): AWS account, the one stack that serves every
//                      atlas, its other names, and how long fetched data stays fresh
//   atlases/<atlas>/atlas.config.ts            an area with one landing page (a US state, a range)
//   atlases/<atlas>/regions/<id>/region.config.ts   one site inside it: forecast points, map and data
// Adding a region or an atlas is files and config only: the domain's stack serves any number of them with
// the same CloudFront routes, one Lambda and one data bucket. Nothing assumes a particular layout: an atlas
// can have one region or twenty, with any names, and the landing page places each region's tile from its
// own map bounds.
//
// Values in these files are facts about a place and need a source, like every value on the sites.

/** [west, south, east, north] in degrees */
export type BBox = [number, number, number, number];
/** [lon, lat] */
export type LngLat = [number, number];

export interface ForecastPoint { name: string; lat: number; lon: number; elevM: number; ft: number; /** IANA zone, if not the atlas's */ tz?: string }
export interface Station extends ForecastPoint { triplet: string }

/** A ridgetop wind station saved nightly. `feed`: "nws" (any station api.weather.gov lists) or the name of
 *  one of the atlas's windFeeds. */
export interface WindStation { id: string; name: string; feed: string; lat: number; lon: number }

/** A station network's readings as JSON, read by the nightly job (core/server/index.js listWind): one GET
 *  per station for the last `days`, answered with a list of readings (or an object holding it at `list`) */
export interface WindFeed {
  /** The readings' address: {id} the station id, {from} and {to} the time span (UTC, 2026-12-24T06:00:00Z) */
  url: string;
  /** Days of readings asked for each night (a few, so a missed night is filled in) */
  days: number;
  /** Where the list is in the reply, as a dotted path; omitted when the reply is the list */
  list?: string;
  /** Each reading's fields, as dotted paths: its time (ISO 8601), mean wind speed, gust and direction (degrees) */
  fields: { time: string; speed: string; gust?: string; direction?: string };
  /** The unit the speeds come in */
  speedUnit: "mph" | "km/h" | "m/s" | "kt";
}

/** An avalanche center that publishes through avalanche.org's public API */
export interface AvalancheCenter {
  /** avalanche.org center id, e.g. CAIC */
  id: string;
  name: string;
  home: string;
  /** Deep link to the forecast at a point; {lat} {lon} and, for a past day, {date} (with the text inside [ ] kept only when there is a date) */
  pointLink?: string;
  /** Optional YouTube channel shown in the avalanche sheet */
  videos?: { channel: string; uploads: string; label: string };
}

export type SourceMode = "open-meteo" | "compare" | "open-data";
export interface ForecastSource { nbm: SourceMode; ecmwf: SourceMode; gfs: SourceMode; gem: SourceMode; ensembles: SourceMode; tempBias: SourceMode }
/** Every part on Open-Meteo: the ingest isn't started, read or given permissions */
export const usesOpenData = (s: ForecastSource) => Object.values(s).some(m => m !== "open-meteo");
/** The ingest's models for each part it can build so far (core/server/opendata.js OPEN_DATA_MODELS and
 *  ENSEMBLE_MODELS): every model of a part not on "open-meteo" is shown on the usage page and compared nightly */
export const INGEST_MODEL: Partial<Record<keyof ForecastSource, string[]>> = {
  nbm: ["ncep_nbm_conus"], ecmwf: ["ecmwf_ifs025"], gfs: ["gfs_global"], gem: ["gem_seamless"],
  ensembles: ["ecmwf_ifs025_ensemble", "ncep_gefs025"],
  // the past forecasts the temperature correction learns from (ski-atlas-opendata ingest/previous.py)
  tempBias: ["previous_temperature"],
};
/** Models the ingest builds on its own schedule (ski-atlas-opendata's ensemble job, and its det and gem jobs for
 *  ECMWF, GFS and GEM from the agencies' own files), never started from here */
export const SELF_SCHEDULED = ["ecmwf_ifs025_ensemble", "ncep_gefs025", "ecmwf_ifs025", "gfs_global", "gem_seamless"];
const onParts = (s: ForecastSource) => (Object.keys(s) as (keyof ForecastSource)[]).filter(k => s[k] !== "open-meteo" && INGEST_MODEL[k]);
export const ingestModels = (s: ForecastSource) => onParts(s).flatMap(k => INGEST_MODEL[k] as string[]);
/** The models the nightly job starts the ingest for, one at a time, before its parity check */
export const nightlyIngestModels = (s: ForecastSource) => ingestModels(s).filter(m => !SELF_SCHEDULED.includes(m));
/** Each ingested model's switch, by the model's id ({ ncep_nbm_conus: "compare" }), for the usage page */
export const openDataModes = (s: ForecastSource) =>
  Object.fromEntries(onParts(s).flatMap(k => (INGEST_MODEL[k] as string[]).map(m => [m, s[k]])));

export interface DomainConfig {
  /** "skieratlas.com": every atlas lives at a path on it (/colorado/, /colorado/north/) */
  domain: string;
  /** "Skier Atlas" */
  name: string;
  /** The home page's description (shown at / when there's more than one atlas, and in link previews) */
  description: string;
  /** Other names, each answered with a 301 to the domain under a path, the rest of the address kept:
   * { "www.skieratlas.com": "", "coloradoskiatlas.com": "/colorado" } */
  redirects: Record<string, string>;
  /** GitHub repository, for the User-Agent sent to public APIs */
  repo: string;
  /** Atlases in home-page order: folder names under atlases/ */
  atlases: string[];
  /** The home page's map (shown at / once there's more than one atlas): a relief of the country, rendered by
   * core/tools/landing_relief.py into home/public, with every state drawn from home/data/us_states.json
   * (core/tools/us_states.py) and each atlas's state (AtlasConfig.state) opening its atlas. */
  home: HomeConfig;
  /** How long fetched data stays fresh. Data files are made when someone asks for one after it expires
   * (core/server/files.js), so these set the most each source is asked per point, and nobody looking
   * means no requests at all. */
  freshness: {
    /** A point's forecast file: models, NWS grid, alerts and discussion (hours) */
    forecastH: number;
    /** The global models (ECMWF, GFS, GEM: new runs every 6–12 hours upstream); NBM, hourly, comes with
     *  each forecast file */
    globalModelsH: number;
    /** Open-Meteo ensembles (remade every 6 hours upstream) */
    ensemblesH: number;
    /** SNOTEL (daily readings) */
    snotelH: number;
    /** avalanche.json and zones.json, at most: they expire sooner when a forecast in them ends */
    avalancheH: number;
    /** An expired file younger than this is served at once while it's remade; older, the visitor waits */
    staleH: number;
    /** Open-Meteo calls a day (UTC) across every region, under its free 10,000; past it files wait */
    openMeteoPerDay: number;
    /** The nightly job's time, UTC ("HH:MM"): the scorecard file lasts until just after it */
    nightlyUtc: string;
    /** `yarn refresh`: files remade at once per region */
    atOnce: number;
  };
  /** Where each part of the forecast comes from (docs/plan-replace-open-meteo.md, Design 3 and 3a):
   *  "open-meteo" (today's), "compare" (Open-Meteo's served, ours built and checked against it nightly) or
   *  "open-data" (ours served, Open-Meteo whenever ours is missing, stale or fails a check). Ski Atlas
   *  builds, deploys and runs the same without the ingest: with every part "open-meteo" nothing of it is used. */
  forecastSource: ForecastSource;
  /** The open-data ingest (the private ski-atlas-opendata repo's own stack): its Lambda, started when a part
   *  isn't "open-meteo". Ski Atlas only starts it and reads the files it writes under cache/_domain/models/. */
  openData: { functionName: string };
  aws: {
    profile: string;
    /** Not set in domain.config.ts: the account the credentials belong to, filled in at deploy time
     *  (core/infra/env.ts resolveAccount; read it with accountOf) */
    accountId?: string;
    /** CloudFront requires the ACM certificate in us-east-1 */
    region: string;
    /** Route 53 zones, by the domain they serve; each host's records go in the zone it ends with */
    zones: Record<string, string>;
    /** Pulumi project and stack of the domain's one stack */
    project: string;
    stackName: string;
    /** Every site's built files, under its path. This and the other bucket and topic names may use {account}
     *  and {region} (core/infra/env.ts resolveAccount) */
    siteBucket: string;
    /** Every region's private store and published files (core/infra/domain-site.ts lays it out) */
    dataBucket: string;
    /** The one Lambda: every region's API and data files, unsaved photo tiles and the nightly job */
    functionName: string;
    /** Lambdas running at once: the ceiling on its cost however many requests arrive */
    maxConcurrency: number;
    /** Where the record (kv/) is copied, and the bucket there (core/infra/domain-site.ts recordBackup) */
    backupRegion: string;
    backupBucket: string;
    /** The SNS topic alarms email (core/infra/alarms.ts): the account's own, so no address is in the repo */
    alarmTopic: string;
    /** The tag on every Ski Atlas resource, which billing sorts the account's costs by (README "Billing") */
    costTag: { key: string; value: string };
    /** The budgets' emails: one at every stepUsd of Ski Atlas's monthly spending up to upToUsd, and one as
     *  the month's forecast passes each (core/infra/access.ts budgetLadder) */
    budgetLadder: { stepUsd: number; upToUsd: number };
    /** The SSM parameter holding the owner's usage page key (made by the access stack; `yarn admin-link`) */
    adminKeyParam: string;
  };
  /** Who may release, and how (core/infra/access.ts, `yarn access deploy` on the owner's machine) */
  release: {
    /** The GitHub repository releases run from, owner/name */
    github: string;
    /** GitHub's OIDC subject prefix for the repository (`gh api repos/<repo>/actions/oidc/customization/sub`):
     *  with the owner's and repository's numeric ids, so a renamed or re-created repository isn't trusted */
    subjectPrefix: string;
    /** The GitHub environment a release runs in: the only one AWS and Pulumi trust */
    environment: string;
    /** The branch the environment accepts runs from */
    branch: string;
    /** The IAM role a release assumes */
    role: string;
    /** The private bucket of originals for the images kept out of the repo (assets.json) */
    assetsBucket: string;
    /** Other repositories' deploy environments (full OIDC subjects) that Pulumi Cloud also trusts for a
     *  personal access token: Pulumi Cloud keeps one issuer per address, and this stack owns GitHub's. Each
     *  repository's AWS access is its own business (its own role, in its own access stack). */
    pulumiAlsoTrusts?: string[];
  };
}

export interface AtlasConfig {
  /** Folder name, and the atlas's path on the domain: "colorado" for skieratlas.com/colorado/ */
  id: string;
  /** "Colorado Ski Atlas" */
  name: string;
  /** Place name used in copy: "All Colorado regions" */
  place: string;
  /** The state the atlas covers, by its USPS code ("CO"): the home page map's state that opens it */
  state: string;
  /** IANA time zone used for ski days and charts */
  timeZone: string;
  /** Avalanche centers by avalanche.org id; regions list which ones cover them */
  avalancheCenters: Record<string, AvalancheCenter>;
  /** The atlas's area; also where a region's points must lie */
  bounds: BBox;
  /** Source abbreviations used in tour notes, added to core's list */
  sources?: Record<string, string>;
  /** Station networks other than the NWS that regions' windStations can read, by name */
  windFeeds?: Record<string, WindFeed>;
  /** Regions in landing-page order: folder names under regions/ */
  regions: string[];
  /** Regions merged into another: old folder name -> the region it joined. Their old addresses redirect
   * to the same page there, and phones drop their offline copy (core/infra/viewer-request.js). */
  moved?: Record<string, string>;
  landing: LandingConfig;
}

export interface HomeConfig {
  /** The relief image (in home/public) and the bounds it covers: the lower 48 */
  relief: Relief;
  /** States drawn in a small framed map of their own, at the main map's lower left (Alaska): the state's
   * USPS code, its relief, and the inset's width as a share of the main map's */
  insets?: { state: string; relief: Relief; width: number }[];
  /** Phones show a crop of the map: 0 keeps its west edge in view, 1 its east edge */
  phoneFocusX: number;
  /** The line under the title: "Choose a state." */
  choose: string;
}

/** A shaded-relief image (core/tools/landing_relief.py) and the bounds it covers, in Web Mercator. zoom is
 * the terrain tiles' zoom it's drawn from (default 10, for a state; a country wants about 6), floorM the
 * lowest elevation shaded (default 1000 m; 0 shades the lowlands too, and paints the sea), relief the
 * shading's vertical exaggeration (default 1; small-scale maps want more) */
export interface Relief { image: string; bounds: BBox; width: number; height: number; zoom?: number; floorM?: number; relief?: number }

export interface LandingConfig {
  description: string;
  /** The shaded-relief image the region tiles are cut from (in landing/public), and the bounds it covers */
  relief: Relief;
  /** Phones show a crop of the map: 0 keeps its west edge in view, 1 its east edge. Give this or keepInView */
  phoneFocusX?: number;
  /** The part of the map's width (0–1, west to east) a cropped map (phones, tall windows) always shows: the
   *  map is made no taller than fits it, and is centred on it. For a state as wide as it's tall (Wyoming),
   *  whose points reach its edges. Replaces phoneFocusX */
  keepInView?: [number, number];
  /** A region the map cuts off (Utah's south, below its north and central), drawn whole in a small framed
   *  map at the lower right of its part of the map, which links to it: the region, the inset's relief
   *  (core/tools/landing_relief.py <region>) and its width as a share of the map's */
  inset?: { region: string; relief: Relief; width: number };
  /** Where each region's cartouche sits in its part of the map, over open ground so the mountains stay in
   *  view: one spot for every region, or a default and a spot per region id. Default "e" (Colorado's
   *  plains). On phones the cartouches keep to the side in view, and only the n spots move up */
  cards?: CardPlace | ({ default?: CardPlace } & { [region: string]: CardPlace | undefined });
}

/** A spot in a region's part of the map, by compass: north-west, west (middle), south-west, and so on */
export type CardSpot = "nw" | "w" | "sw" | "ne" | "e" | "se";
/** A compass spot, or an exact one: x and y from 0 (the tile's west / top edge) to 1 (its east / bottom
 *  edge), the cartouche's own point at the same fractions placed there (0.5, 0.5 centres it). Phones, which
 *  crop the map, place an exact spot by its compass quarter instead */
export type CardPlace = CardSpot | { x: number; y: number };

export interface RegionConfig {
  /** Folder name, and the last part of the region's path: "north" for skieratlas.com/colorado/north/ */
  id: string;
  /** "North Colorado Ski Atlas" */
  name: string;
  /** Short label on the landing page: "North" */
  label: string;
  description: string;
  /** Prefix for this site's browser caches and storage keys, unique across the domain (every site shares
   * its origin); keep it once published or phones re-download everything and lose saved data */
  cachePrefix: string;
  /** Home page tiles: the places each one lists */
  home: { resorts: string; backcountry: string };
  /** Landing page tile: the part of the atlas relief this region covers (any box, not just a band), the
   * places it lists, and map areas to mark besides the points in data/resorts.json */
  landing: { bounds: BBox; resorts: string; backcountry: string; markers?: string[] };
  forecast: {
    /** resort id in data/resorts.json used for the scorecard and the nightly corrections */
    primary: string;
    point: ForecastPoint;
    station: Station;
    windStations: WindStation[];
  };
  /** avalanche.org ids, most specific first: the first center whose zone contains a point wins */
  avalancheCenters: string[];
  map: {
    /** The aerial photo layer is offered inside this box (the server's /photo proxy refuses outside it) */
    photoBounds: BBox;
    /** Named backcountry areas with their centres; the first is the map's starting view */
    areas: { name: string; center: LngLat }[];
  };
  /** Treeline bands in feet: [below|near, near|above]. boxes: a terrain box's own bands (by its name in
   * terrain.boxes), for a region spanning ranges whose treelines differ; the region's apply elsewhere */
  bands: { ft: [number, number]; boxes?: Record<string, [number, number]> };
  /** What core/tools/terrain.py builds (tiles/runout, data/tours.geojson, data/nhd_streams.geojson):
   *  boxes, each built on its own DEM so the country between them isn't, and the box each tour's area
   *  (tools/tours.json) falls in. Not served. */
  terrain: { boxes: Record<string, BBox>; areas: Record<string, string> };
}

export const defineDomain = (c: DomainConfig) => c;
export const defineAtlas = (c: AtlasConfig) => c;
export const defineRegion = (c: RegionConfig) => c;

/** An atlas's path on the domain, no trailing slash: "/colorado" */
export const atlasPath = (atlas: Pick<AtlasConfig, "id">) => `/${atlas.id}`;
/** A region's path on the domain, no trailing slash: "/colorado/north" */
export const regionPath = (atlas: Pick<AtlasConfig, "id">, region: Pick<RegionConfig, "id">) => `/${atlas.id}/${region.id}`;
/** A region's address: "https://skieratlas.com/colorado/north/" */
export const regionUrl = (domain: Pick<DomainConfig, "domain">, atlas: Pick<AtlasConfig, "id">, region: Pick<RegionConfig, "id">) =>
  `https://${domain.domain}${regionPath(atlas, region)}/`;

/** What a region's build, server and tests see: the atlas and the region together */
export interface SiteConfig {
  atlas: Omit<AtlasConfig, "landing" | "regions"> & { domain: string; repo: string };
  region: Omit<RegionConfig, "terrain">;
  /** Terrain boxes with their own treeline (region bands.boxes), by their bounds, as the browser has no
   * terrain boxes */
  bandBoxes: { bounds: BBox; ft: [number, number] }[];
  /** The region's path on the domain: "/colorado/north" */
  path: string;
  freshness: DomainConfig["freshness"];
  forecastSource: ForecastSource;
  /** The other regions of the atlas, for cross-links */
  siblings: { id: string; label: string; name: string; path: string }[];
  /** Points with no calibration file when the site was built: their forecast is the raw model blend, labelled
   * as not calibrated yet. A rebuild once the file lands switches them over. */
  uncalibrated: string[];
  /** Each resort's own snow report page, for the card's pill (core/server/snow-reports reportLinks) */
  reportLinks: Record<string, { page: string; label: string }>;
}
