// North: the Ogden Valley resorts (Snowbasin, Powder Mountain, Nordic Valley), Beaver Mountain and Cherry
// Peak, and the Logan and Ogden backcountry: the Utah Avalanche Center's Logan and Ogden regions, Ski
// Utah's "Ogden Valley" and "Northern Utah" resorts.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "north",
  name: "North Utah Ski Atlas",
  label: "North",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Powder Mountain, Snowbasin, Nordic Valley, Beaver Mountain, Cherry Peak and the Logan and Ogden backcountry.",
  cachePrefix: "nut",
  home: {
    resorts: "Powder Mountain · Snowbasin · Nordic Valley · Beaver Mountain · Cherry Peak · Tony Grove · North Ogden Divide",
    backcountry: "Tony Grove · North Ogden Divide",
  },
  landing: {
    bounds: [-114.06, 41.15, -109.04, 42.0],
    resorts: "Powder Mountain · Snowbasin · Nordic Valley · Beaver Mountain · Cherry Peak",
    backcountry: "Logan Canyon & the Ogden skyline",
  },
  forecast: {
    // Powder Mountain rather than Snowbasin: its SNOTEL is 0.7 km away, Snowbasin's nearest 21 km
    primary: "powder-mountain",
    point: { name: "Powder Mountain", lat: 41.3792, lon: -111.7618, elevM: 2489, ft: 8165 },
    station: { name: "Powder Mountain SNOTEL", triplet: "1300:UT:SNTL", lat: 41.37428, lon: -111.76673, elevM: 2588, ft: 8490 },
    // Ridgetop wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov
    // (stations?state=UT, read 2026-12-24) and answered with wind readings that day. UTPW3 (James Peak,
    // 9,425 ft, Powder Mountain's summit) is the primary resort's, used for its wind correction; OGP (Mount
    // Ogden, 9,570 ft, above Snowbasin) the nearest to Snowbasin, Nordic Valley and the North Ogden Divide;
    // PSRIM (Peter Sinks Rim, 8,445 ft) to Beaver Mountain and Tony Grove.
    windStations: [
      { id: "UTPW3", name: "James Peak (UTPW3), 9,425 ft", feed: "nws", lat: 41.3913, lon: -111.7929 },
      { id: "OGP", name: "Snowbasin, Mount Ogden (OGP), 9,570 ft", feed: "nws", lat: 41.2, lon: -111.881 },
      { id: "PSRIM", name: "Peter Sinks Rim (PSRIM), 8,445 ft", feed: "nws", lat: 41.9191, lon: -111.5102 },
    ],
  },
  avalancheCenters: ["UAC"],
  map: {
    // Logan Canyon and the Ogden skyline, with the resorts between
    photoBounds: [-112.00, 41.15, -111.45, 42.02],
    // the trailheads' forecast points (data/resorts.json)
    areas: [
      { name: "Tony Grove", center: [-111.633, 41.8898] },
      { name: "North Ogden Divide", center: [-111.8994, 41.3201] },
    ],
  },
  // Treeline from USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP (tools/terrain.py boxes, 250 ft bins, read
  // 2026-12-24): around Tony Grove mean canopy holds near 31–33% to 8,250 ft, then thins to under 10%
  // (AutoATES "open") by 9,500 ft. The Ogden skyline above the North Ogden Divide barely reaches treeline.
  bands: { ft: [8250, 9500] },
  terrain: {
    boxes: {
      "Tony Grove": [-111.71, 41.84, -111.57, 41.95],
      "North Ogden Divide": [-111.98, 41.29, -111.85, 41.39],
    },
    areas: { "Tony Grove": "Tony Grove", "North Ogden Divide": "North Ogden Divide" },
  },
});
