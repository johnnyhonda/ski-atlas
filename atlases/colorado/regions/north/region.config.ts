// North: Steamboat, Winter Park, Eldora and the Cameron, Rabbit Ears and Berthoud pass backcountry.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "north",
  name: "North Colorado Ski Atlas",
  label: "North",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Steamboat, Winter Park, Eldora and Cameron, Rabbit Ears and Berthoud passes.",
  domain: "north.coloradoskiatlas.com",
  legacyDomains: ["north.colorado.johnnyhonda.com", "north-colorado-bc-atlas.johnnyhonda.com"],
  aws: {
    project: "north-colorado-bc-atlas",
    stackName: "prod",
    siteBucket: "north-colorado-bc-atlas-site-972624194391",
    dataBucket: "north-colorado-bc-atlas-data-972624194391",
    legacyAliasHost: "north-colorado-bc-atlas.johnnyhonda.com",
  },
  cachePrefix: "nco",
  home: {
    resorts: "Steamboat · Winter Park · Eldora · Cameron Pass · Rabbit Ears Pass · Berthoud Pass",
    backcountry: "Cameron Pass · Rabbit Ears Pass · Buffalo Pass · Berthoud Pass",
  },
  landing: {
    bounds: [-109.06, 39.72, -102.04, 41.0],
    resorts: "Steamboat · Winter Park · Eldora",
    backcountry: "Cameron, Rabbit Ears & Berthoud passes",
  },
  forecast: {
    primary: "steamboat",
    // Steamboat's forecast point (data/resorts.json)
    point: { name: "Steamboat", lat: 40.4562, lon: -106.7657, elevM: 2663, ft: 8737 },
    // Where the temperature correction is measured, and where the scorecard checks
    station: { name: "Dry Lake SNOTEL", triplet: "457:CO:SNTL", lat: 40.5337, lon: -106.7814, elevM: 2512, ft: 8240 },
    // Ridgetop wind, saved nightly (NWS keeps about a week). STORM (Storm Peak Laboratory, 10,531 ft, top of
    // Steamboat) is the primary resort's, used for its wind correction and for Rabbit Ears and Buffalo Pass,
    // which have no ridgetop wind of their own in either feed; CACMP (Cameron Pass, 10,574 ft) comes from
    // CAIC's station API, as its NWS listing returns no observations. CABTP (CAIC's Berthoud Pass station,
    // 11,861 ft, 0.8 km west of the pass) is Berthoud Pass's, and the nearest to Winter Park.
    windStations: [
      { id: "STORM", name: "Storm Peak Laboratory (STORM), 10,531 ft", feed: "nws", lat: 40.4551, lon: -106.7443 },
      { id: "CACMP", name: "Cameron Pass (CACMP, CAIC), 10,574 ft", feed: "caic", lat: 40.4937, lon: -105.908 },
      { id: "CABTP", name: "Berthoud Pass (CABTP, CAIC), 11,861 ft", feed: "caic", lat: 39.8019, lon: -105.784 },
    ],
  },
  avalancheCenters: ["CAIC"],
  map: {
    // the terrain regions and the Front Range resorts
    photoBounds: [-106.95, 39.7, -105.55, 40.7],
    areas: [
      { name: "Cameron Pass", center: [-105.885, 40.53] },
      { name: "Rabbit Ears Pass", center: [-106.64, 40.385] },
      { name: "Buffalo Pass", center: [-106.69, 40.535] },
      { name: "Berthoud Pass", center: [-105.777, 39.805] },
    ],
  },
  // Treeline from USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP (tools/terrain.py, Cameron Pass region,
  // 250 ft bins): mean canopy holds near 40% to 10,750 ft, then thins to under 10% (AutoATES "open") by
  // 11,500 ft. Rabbit Ears barely reaches treeline; its canopy thins from about 10,500 ft.
  bands: { ft: [10750, 11500] },
  terrain: {
    // separate boxes, so the country between them (North Park, Middle Park) isn't built
    boxes: {
      "Cameron Pass": [-106.0, 40.42, -105.78, 40.62],
      "Rabbit Ears / Buffalo Pass / Steamboat": [-106.88, 40.35, -106.55, 40.58],
      "Berthoud Pass": [-105.84, 39.76, -105.71, 39.86],
    },
    areas: {
      "Cameron Pass": "Cameron Pass",
      "Rabbit Ears Pass": "Rabbit Ears / Buffalo Pass / Steamboat",
      "Buffalo Pass": "Rabbit Ears / Buffalo Pass / Steamboat",
      "Steamboat": "Rabbit Ears / Buffalo Pass / Steamboat",
      "Berthoud Pass": "Berthoud Pass",
    },
  },
});
