// South: Sundance (Provo Canyon), Brian Head, the Wasatch Plateau's Skyline and the La Sal Mountains: the
// Utah Avalanche Center's Provo, Skyline, Southwest and Moab regions. La Sal waits in
// tools/pending-points.json for its calibration; until then the text below leaves the La Sals out of the
// forecasts, while the map, terrain and avalanche zones already cover the whole region.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "south",
  name: "Central & South Utah Ski Atlas",
  label: "Central & South",
  description: "Snowfall forecasts for Sundance, Brian Head and the Skyline, with avalanche conditions and backcountry terrain for the La Sal Mountains too.",
  cachePrefix: "sut",
  home: {
    resorts: "Sundance · Brian Head · Skyline",
    backcountry: "Skyline · La Sal Mountains",
  },
  landing: {
    bounds: [-114.06, 37.0, -109.04, 40.43],
    resorts: "Sundance · Brian Head",
    backcountry: "the Skyline & the La Sals",
  },
  forecast: {
    primary: "sundance",
    // Sundance's forecast point (data/resorts.json)
    point: { name: "Sundance", lat: 40.378, lon: -111.5887, elevM: 2185, ft: 7167 },
    // the nearest active SNOTEL (NRCS AWDB, read 2026-12-24)
    station: { name: "Timpanogos Divide SNOTEL", triplet: "820:UT:SNTL", lat: 40.42817, lon: -111.61633, elevM: 2493, ft: 8180 },
    // Ridgetop wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov
    // (stations?state=UT, read 2026-12-24) and answered with wind readings that day. SND (Arrowhead Summit,
    // 8,250 ft, the top of Sundance) is the primary resort's, used for its wind correction; SKY (Skyline,
    // 9,330 ft) for the Skyline; LSL (La Sal, 11,705 ft) for the La Sals; PC675 (Blowhard Mountain,
    // 10,606 ft) for Brian Head.
    windStations: [
      { id: "SND", name: "Sundance, Arrowhead Summit (SND), 8,250 ft", feed: "nws", lat: 40.3684, lon: -111.594 },
      { id: "SKY", name: "Skyline (SKY), 9,330 ft", feed: "nws", lat: 39.6362, lon: -111.3286 },
      { id: "LSL", name: "La Sal (LSL), 11,705 ft", feed: "nws", lat: 38.4566, lon: -109.2455 },
      { id: "PC675", name: "Blowhard Mountain (PC675), 10,606 ft", feed: "nws", lat: 37.5931, lon: -112.8598 },
    ],
  },
  avalancheCenters: ["UAC"],
  map: {
    // Provo Canyon, the Skyline and the La Sals; Brian Head is a resort only here
    photoBounds: [-111.70, 38.38, -109.15, 40.45],
    // the backcountry points' forecast points (data/resorts.json; La Sal's in tools/pending-points.json)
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
