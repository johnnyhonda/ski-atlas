// South: Brian Head, the Wasatch Plateau's Skyline and the La Sal Mountains: the Utah Avalanche Center's
// Skyline, Southwest and Moab regions (Sundance, in its Provo region, is the Central region's).
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "south",
  name: "South Utah Ski Atlas",
  label: "South",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Brian Head, the Skyline and the La Sal Mountains.",
  cachePrefix: "sut",
  home: {
    resorts: "Brian Head · Skyline · La Sal Mountains",
    backcountry: "Skyline · La Sal Mountains",
  },
  landing: {
    // from Utah's south line to the Central region's edge
    bounds: [-114.06, 37.0, -109.04, 40.3],
    resorts: "Brian Head",
    backcountry: "the Skyline & the La Sals",
  },
  forecast: {
    primary: "brian-head",
    // Brian Head's forecast point (data/resorts.json)
    point: { name: "Brian Head", lat: 37.688, lon: -112.8446, elevM: 3125, ft: 10253 },
    // the nearest active SNOTEL, 1.4 km away (NRCS AWDB, read 2026-12-24)
    station: { name: "Brian Head SNOTEL", triplet: "1154:UT:SNTL", lat: 37.67994, lon: -112.85674, elevM: 3060, ft: 10040 },
    // Ridgetop wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov
    // (stations?state=UT, read 2026-12-24) and answered with wind readings that day. PC675 (Blowhard
    // Mountain, 10,606 ft) is the primary resort's, Brian Head's, used for its wind correction; SKY (Skyline,
    // 9,330 ft) for the Skyline; LSL (La Sal, 11,705 ft) for the La Sals.
    windStations: [
      { id: "PC675", name: "Blowhard Mountain (PC675), 10,606 ft", feed: "nws", lat: 37.5931, lon: -112.8598 },
      { id: "SKY", name: "Skyline (SKY), 9,330 ft", feed: "nws", lat: 39.6362, lon: -111.3286 },
      { id: "LSL", name: "La Sal (LSL), 11,705 ft", feed: "nws", lat: 38.4566, lon: -109.2455 },
    ],
  },
  avalancheCenters: ["UAC"],
  map: {
    // the Skyline and the La Sals; Brian Head is a resort only here
    photoBounds: [-111.45, 38.38, -109.15, 39.8],
    // the backcountry points' forecast points (data/resorts.json)
    areas: [
      { name: "Skyline", center: [-111.3131, 39.6777] },
      { name: "La Sal Mountains", center: [-109.2773, 38.4773] },
    ],
  },
  // Treeline from USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP (tools/terrain.py boxes, 250 ft bins, read
  // 2026-12-24), from the La Sals, the region's alpine range: mean canopy holds near 37–40% to 10,500 ft,
  // then thins to under 10% (AutoATES "open") by 11,250 ft. The Skyline's open ground above about 9,500 ft
  // is the plateau's meadows, under this treeline.
  bands: { ft: [10500, 11250] },
  terrain: {
    boxes: {
      "Skyline": [-111.38, 39.61, -111.24, 39.73],
      "La Sal Mountains": [-109.34, 38.40, -109.17, 38.53],
    },
    areas: { "Skyline": "Skyline", "La Sal Mountains": "La Sal Mountains" },
  },
});
