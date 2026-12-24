// South: the San Juans, Wolf Creek, Monarch and Crested Butte.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "south",
  name: "South Colorado Ski Atlas",
  label: "South",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Wolf Creek, Purgatory, Telluride, Silverton, Crested Butte, Monarch and the San Juan passes.",
  domain: "south.coloradoskiatlas.com",
  legacyDomains: ["south.colorado.johnnyhonda.com", "south-colorado-bc-atlas.johnnyhonda.com"],
  aws: {
    project: "south-colorado-bc-atlas",
    stackName: "prod",
    siteBucket: "south-colorado-bc-atlas-site-972624194391",
    dataBucket: "south-colorado-bc-atlas-data-972624194391",
    legacyAliasHost: "south-colorado-bc-atlas.johnnyhonda.com",
  },
  cachePrefix: "sco",
  home: {
    resorts: "Wolf Creek · Purgatory · Telluride · Silverton Mountain · Crested Butte · Monarch",
    backcountry: "Red Mountain Pass · Molas Pass · Lizard Head Pass · Wolf Creek Pass · Monarch Pass · Crested Butte",
  },
  landing: {
    bounds: [-109.06, 37.0, -102.04, 38.95],
    resorts: "Wolf Creek · Purgatory · Telluride · Silverton · Crested Butte · Monarch",
    backcountry: "Red Mountain, Molas, Lizard Head, Wolf Creek & Monarch passes",
    markers: ["Red Mountain Pass", "Molas Pass", "Lizard Head Pass"],
  },
  forecast: {
    primary: "wolf-creek",
    point: { name: "Wolf Creek", lat: 37.4619, lon: -106.7915, elevM: 3372, ft: 11063 },
    station: { name: "Wolf Creek Summit SNOTEL", triplet: "874:CO:SNTL", lat: 37.47903, lon: -106.80234, elevM: 3331, ft: 10930 },
    // Ridgetop wind, saved nightly. All from CAIC's station API (which also serves the resorts' and others'
    // stations). Ridgetop stations only: the roadside ones on the passes (CDOT's Wolf Creek, Monarch and
    // Coal Bank pass stations) sit low and sheltered and would undercount wind loading. CAWCP (CAIC's
    // Wolf Creek Pass ridgetop) is the primary resort's, used for its wind correction; Putney (CSAS) serves
    // Red Mountain Pass and, the nearest ridgetop, Coal Bank and Molas; Gold Hill (Telluride) serves Lizard
    // Head; Irwin Guides' ridgetop serves Crested Butte; Monarch Mountain's summit serves Monarch Pass.
    windStations: [
      { id: "CAWCP", name: "Wolf Creek Pass ridgetop (CAWCP, CAIC), 11,800 ft", feed: "caic", lat: 37.4764, lon: -106.785 },
      { id: "CAPTY", name: "Putney (CAPTY, CSAS), 12,327 ft", feed: "caic", lat: 37.8928, lon: -107.683 },
      { id: "CAGDH", name: "Gold Hill, Telluride (CAGDH), 12,550 ft", feed: "caic", lat: 37.8987, lon: -107.823 },
      { id: "CASCP", name: "Irwin Guides ridgetop (CASCP), 11,985 ft", feed: "caic", lat: 38.9026, lon: -107.098 },
      { id: "CAMNP", name: "Monarch Mountain summit (CAMNP), 11,951 ft", feed: "caic", lat: 38.5215, lon: -106.343 },
    ],
  },
  // CBAC's two fixed zones around Crested Butte come first and win there; CAIC everywhere else
  avalancheCenters: ["CBAC", "CAIC"],
  map: {
    // the southern mountains, the San Juans to Crested Butte and Monarch
    photoBounds: [-108.05, 37.35, -106.25, 39.0],
    areas: [
      { name: "Red Mountain Pass", center: [-107.705, 37.892] },
      { name: "Molas Pass", center: [-107.70, 37.75] },
      { name: "Lizard Head Pass", center: [-107.905, 37.805] },
      { name: "Wolf Creek Pass", center: [-106.80, 37.485] },
      { name: "Monarch Pass", center: [-106.32, 38.53] },
      { name: "Crested Butte", center: [-107.01, 38.885] },
    ],
  },
  // Treeline (tools/terrain.py: USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP, 250 ft bins). Mean canopy is
  // 25–36% at 11,000–11,250 ft in the San Juans, Wolf Creek and Monarch (Crested Butte's thins earlier, 23%),
  // and every region is under 10% (AutoATES "open") above 12,000 ft: 7% in the San Juans, under 3% elsewhere.
  // Wolf Creek and Monarch are already under 10% at 11,750–12,000; the San Juans are 12%.
  bands: { ft: [11250, 12000] },
  terrain: {
    boxes: {
      "San Juans": [-107.97, 37.67, -107.64, 37.93],   // Red Mountain, Molas and Lizard Head passes
      "Wolf Creek Pass": [-106.86, 37.43, -106.74, 37.52],
      "Monarch Pass": [-106.38, 38.47, -106.27, 38.6],
      "Crested Butte": [-107.08, 38.82, -106.93, 38.96],
    },
    areas: {
      "Red Mountain Pass": "San Juans",
      "Molas Pass": "San Juans",
      "Lizard Head Pass": "San Juans",
      "Wolf Creek Pass": "Wolf Creek Pass",
      "Monarch Pass": "Monarch Pass",
      "Crested Butte": "Crested Butte",
    },
  },
});
