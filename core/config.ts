// The shape of the whole thing, in three layers:
//   domain.config.ts   the brand's domain (skieratlas.com): AWS account, the one stack that serves every
//                      atlas, and how often the scheduled jobs ask the public sources
//   atlases/<atlas>/atlas.config.ts            an area with one landing page (a US state, a range)
//   atlases/<atlas>/regions/<id>/region.config.ts   one site inside it: forecast points, map and data
// Adding a region or an atlas is files and config only: the domain's stack serves any number of them with
// the same CloudFront routes, one Lambda and one data bucket. Nothing assumes a particular layout: an atlas
// can have one region or twenty, with any names, and the landing page places each region's tile from its
// own map bounds. Old addresses from before skieratlas.com live apart, in legacy.config.ts.
//
// Values in these files are facts about a place and need a source, like every value on the sites.

/** [west, south, east, north] in degrees */
export type BBox = [number, number, number, number];
/** [lon, lat] */
export type LngLat = [number, number];

export interface ForecastPoint { name: string; lat: number; lon: number; elevM: number; ft: number; /** IANA zone, if not the atlas's */ tz?: string }
export interface Station extends ForecastPoint { triplet: string }

/** A ridgetop wind station saved nightly. `feed` names the feed the nightly job reads it from (core/server/index.js). */
export interface WindStation { id: string; name: string; feed: "nws" | "caic"; lat: number; lon: number }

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

export interface DomainConfig {
  /** "skieratlas.com": every atlas lives at a path on it (/colorado/, /colorado/north/) */
  domain: string;
  /** "Skier Atlas" */
  name: string;
  /** The home page's description (shown at / when there's more than one atlas, and in link previews) */
  description: string;
  /** Other names of the domain itself (www.), redirected to it */
  aliases: string[];
  /** GitHub repository, for the User-Agent sent to public APIs */
  repo: string;
  /** Atlases in home-page order: folder names under atlases/ */
  atlases: string[];
  /** How often the scheduled jobs ask the public sources (server/index.js forecasts). Every request is
   * made once per forecast point however many people visit: these numbers set the whole load. */
  schedule: {
    /** Models, NWS grid, alerts and discussion; forecast files are remade this often (whole hours, 1–6) */
    forecastsEveryH: number;
    /** Open-Meteo ensembles (remade every 6 hours upstream) */
    ensemblesEveryH: number;
    /** SNOTEL (daily readings) */
    snotelEveryH: number;
    /** Requests in flight at once across every region: the ceiling on the request rate to any source */
    atOnce: number;
  };
  aws: {
    profile: string;
    accountId: string;
    /** CloudFront requires the ACM certificate in us-east-1 */
    region: string;
    /** Route 53 zones, by the domain they serve; each host's records go in the zone it ends with */
    zones: Record<string, string>;
    /** Pulumi project and stack of the domain's one stack */
    project: string;
    stackName: string;
    /** Every site's built files, under its path */
    siteBucket: string;
    /** Every region's private store and published files (core/infra/domain-site.ts lays it out) */
    dataBucket: string;
    /** The one Lambda: every region's API, unsaved photo tiles and scheduled jobs */
    functionName: string;
    /** Lambdas running at once: the ceiling on its cost however many requests arrive */
    maxConcurrency: number;
  };
}

export interface AtlasConfig {
  /** Folder name, and the atlas's path on the domain: "colorado" for skieratlas.com/colorado/ */
  id: string;
  /** "Colorado Ski Atlas" */
  name: string;
  /** Place name used in copy: "All Colorado regions" */
  place: string;
  /** IANA time zone used for ski days and charts */
  timeZone: string;
  /** Avalanche centers by avalanche.org id; regions list which ones cover them */
  avalancheCenters: Record<string, AvalancheCenter>;
  /** The atlas's area; also where a region's points must lie */
  bounds: BBox;
  /** Source abbreviations used in tour notes, added to core's list */
  sources?: Record<string, string>;
  /** Regions in landing-page order: folder names under regions/ */
  regions: string[];
  landing: LandingConfig;
}

export interface LandingConfig {
  description: string;
  /** The shaded-relief image the region tiles are cut from (in landing/public), and the bounds it covers */
  relief: { image: string; bounds: BBox; width: number; height: number };
  /** Phones show a crop of the map: 0 keeps its west edge in view, 1 its east edge */
  phoneFocusX: number;
}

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
  /** Treeline bands in feet: [below|near, near|above] */
  bands: { ft: [number, number] };
  /** What core/tools/terrain.py builds (tiles/runout, data/tours.geojson, data/nhd_streams.geojson):
   *  boxes, each built on its own DEM so the country between them isn't, and the box each tour's area
   *  (tools/tours.json) falls in. Not served. */
  terrain: { boxes: Record<string, BBox>; areas: Record<string, string> };
}

export interface LegacyConfig {
  /** Old names the domain's distribution still answers, each redirected (301, path kept) under a path:
   * { "coloradoskiatlas.com": "/colorado" } */
  hosts: Record<string, string>;
  /** Route 53 resource names some of those hosts' records were first created with */
  recordAliasHost?: string;
  /** The per-region stacks from before skieratlas.com, now only redirecting their old names */
  regions: LegacyRegion[];
}

export interface LegacyRegion {
  /** The region they now redirect to: "colorado/north" */
  site: string;
  /** Its old names, the first one the certificate's */
  hosts: string[];
  /** Its Pulumi project and stack, and the buckets they own (kept: the data bucket holds the record
   * from before the move) */
  project: string;
  stackName: string;
  siteBucket: string;
  dataBucket: string;
  recordAliasHost?: string;
}

export const defineDomain = (c: DomainConfig) => c;
export const defineAtlas = (c: AtlasConfig) => c;
export const defineRegion = (c: RegionConfig) => c;
export const defineLegacy = (c: LegacyConfig) => c;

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
  /** The region's path on the domain: "/colorado/north" */
  path: string;
  schedule: DomainConfig["schedule"];
  /** The other regions of the atlas, for cross-links */
  siblings: { id: string; label: string; name: string; path: string }[];
}
