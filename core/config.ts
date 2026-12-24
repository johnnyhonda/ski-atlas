// The shape of an atlas and its regions. An atlas is any area with one landing page (a US state, a
// province, a mountain range); a region is one site inside it with its own forecast points, map and
// data. Nothing here assumes a particular layout: an atlas can have one region or twenty, with any
// names, and the landing page places each region's tile from its own map bounds.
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

export interface AtlasConfig {
  id: string;
  /** "Colorado Ski Atlas" */
  name: string;
  /** Place name used in copy: "All Colorado regions" */
  place: string;
  /** The landing page's host: the brand's domain, shared by every atlas (skieratlas.com) */
  domain: string;
  /** The landing page's path on it, no slashes: "colorado" for skieratlas.com/colorado/ */
  path: string;
  /** Other names that redirect to the landing page (the same path below `path`) */
  legacyDomains: string[];
  /** IANA time zone used for ski days and charts */
  timeZone: string;
  /** Avalanche centers by avalanche.org id; regions list which ones cover them */
  avalancheCenters: Record<string, AvalancheCenter>;
  /** Accepted /api/avalanche points: anything inside this box */
  bounds: BBox;
  /** Source abbreviations used in tour notes, added to core's list */
  sources?: Record<string, string>;
  aws: AwsTarget & { zones: Record<string, string>; profile: string; accountId: string; region: string };
  /** GitHub repository, for the User-Agent sent to public APIs */
  repo: string;
  /** Regions in landing-page order: folder names under regions/ */
  regions: string[];
  landing: LandingConfig;
}

export interface AwsTarget {
  /** Pulumi project; also the Lambda's name */
  project: string;
  stackName: string;
  siteBucket: string;
  dataBucket?: string;
  /** Pulumi resource aliases kept from before a move: the host whose records were first created without a host suffix */
  legacyAliasHost?: string;
}

export interface LandingConfig {
  description: string;
  /** The shaded-relief image the region tiles are cut from (in landing/public), and the bounds it covers */
  relief: { image: string; bounds: BBox; width: number; height: number };
  /** Phones show a crop of the map: 0 keeps its west edge in view, 1 its east edge */
  phoneFocusX: number;
}

export interface RegionConfig {
  /** Folder name and short id: any slug */
  id: string;
  /** "North Colorado Ski Atlas" */
  name: string;
  /** Short label on the landing page: "North" */
  label: string;
  description: string;
  /** The region's own host before 2026-12-24 (north.coloradoskiatlas.com); it and legacyDomains now only
   * redirect to the region's path on the atlas's domain (skieratlas.com/colorado/north/). The region's
   * id is that path's last part. A region added since has neither. */
  domain?: string;
  legacyDomains?: string[];
  aws: AwsTarget;
  /** Prefix for this site's browser caches; keep it once published or phones re-download everything */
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

export const defineAtlas = (c: AtlasConfig) => c;
export const defineRegion = (c: RegionConfig) => c;

/** A region's path on the atlas's domain, no trailing slash: "/colorado/north" */
export const regionPath = (atlas: Pick<AtlasConfig, "path">, region: Pick<RegionConfig, "id">) => `/${atlas.path}/${region.id}`;
/** A region's address: "https://skieratlas.com/colorado/north/" */
export const regionUrl = (atlas: Pick<AtlasConfig, "domain" | "path">, region: Pick<RegionConfig, "id">) =>
  `https://${atlas.domain}${regionPath(atlas, region)}/`;

/** What a region's build, server and tests see: the atlas and the region together */
export interface SiteConfig {
  atlas: Omit<AtlasConfig, "aws" | "landing" | "regions"> & { aws?: never };
  region: Omit<RegionConfig, "aws" | "terrain">;
  /** The other regions of the atlas, for cross-links */
  siblings: { id: string; label: string; name: string; path: string }[];
}
