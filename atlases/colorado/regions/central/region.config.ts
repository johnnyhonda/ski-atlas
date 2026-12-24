// Central: Summit County, Vail, Leadville and Aspen; Loveland Pass, Summit County, Vail Pass and Leadville backcountry.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "central",
  name: "Central Colorado Ski Atlas",
  label: "Central",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Breckenridge, Vail, Aspen, Summit County, Loveland Pass, Vail Pass and Leadville.",
  domain: "central.coloradoskiatlas.com",
  legacyDomains: ["central.colorado.johnnyhonda.com", "central-colorado-bc-atlas.johnnyhonda.com"],
  aws: {
    project: "central-colorado-bc-atlas",
    stackName: "prod",
    siteBucket: "central-colorado-bc-atlas-site-972624194391",
    dataBucket: "central-colorado-bc-atlas-data-972624194391",
    legacyAliasHost: "central-colorado-bc-atlas.johnnyhonda.com",
  },
  cachePrefix: "cco",
  home: {
    resorts: "Breckenridge · Loveland · Arapahoe Basin · Keystone · Copper Mountain · Vail · Beaver Creek · Ski Cooper · Aspen Mountain · Aspen Highlands · Buttermilk · Snowmass",
    backcountry: "Loveland Pass · Summit County · Vail Pass · Leadville",
  },
  landing: {
    bounds: [-109.06, 38.95, -102.04, 39.72],
    resorts: "Breckenridge · Vail · Aspen · A-Basin · Keystone · Copper · Loveland · Beaver Creek · Ski Cooper",
    backcountry: "Loveland Pass · Vail Pass · Summit County · Leadville",
  },
  forecast: {
    primary: "breckenridge",
    point: { name: "Breckenridge", lat: 39.4728, lon: -106.0853, elevM: 3434, ft: 11265 },
    station: { name: "Copper Mountain SNOTEL", triplet: "415:CO:SNTL", lat: 39.48917, lon: -106.17154, elevM: 3200, ft: 10500 },
    // Ridgetop wind, saved nightly. All from CAIC's station API (which also serves the resorts' and others'
    // stations). Ridgetop stations only: the roadside ones on Vail Pass (CO070) and Fremont Pass (CO121)
    // average about 5 mph and would undercount wind loading. CABP8 (Breckenridge Peak 8) is the primary
    // resort's, used for its wind correction; KCCU (top of Copper Mountain) is the nearest ridgetop to Vail
    // Pass and Leadville.
    windStations: [
      { id: "CABP8", name: "Breckenridge Peak 8 (CABP8), 12,998 ft", feed: "caic", lat: 39.4727, lon: -106.103 },
      { id: "CALVP", name: "Loveland Pass (CALVP, CAIC), 11,890 ft", feed: "caic", lat: 39.6747, lon: -105.894 },
      { id: "KCCU", name: "Copper Mountain summit (KCCU), 12,074 ft", feed: "caic", lat: 39.47, lon: -106.15 },
      { id: "CAHPK", name: "Aspen Highlands Peak (CAHPK), 12,392 ft", feed: "caic", lat: 39.1292, lon: -106.877 },
    ],
  },
  avalancheCenters: ["CAIC"],
  map: {
    // the central mountains, Aspen to Loveland Pass
    photoBounds: [-107.05, 39.05, -105.75, 39.75],
    areas: [
      { name: "Loveland Pass", center: [-105.868, 39.665] },
      { name: "Summit County", center: [-106.09, 39.42] },
      { name: "Vail Pass", center: [-106.235, 39.52] },
      { name: "Leadville", center: [-106.36, 39.3] },
    ],
  },
  // Treeline (tools/terrain.py: USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP, 250 ft bins). In all three
  // regions (Summit County / Loveland Pass, Vail Pass, Leadville) mean canopy holds near 40% to 11,250 ft,
  // then thins to under 10% (AutoATES "open") by 11,750 ft.
  bands: { ft: [11250, 11750] },
  terrain: {
    boxes: {
      "Summit County / Loveland Pass": [-106.185, 39.34, -105.8, 39.72],
      "Vail Pass": [-106.33, 39.44, -106.185, 39.59],
      "Leadville": [-106.5, 39.07, -106.27, 39.4],
    },
    areas: {
      "Loveland Pass": "Summit County / Loveland Pass",
      "Summit County": "Summit County / Loveland Pass",
      "Vail Pass": "Vail Pass",
      "Leadville": "Leadville",
    },
  },
});
