// Park City and the Uintas: Park City Mountain, Deer Valley and the Uinta passes on SR-35 (Wolf Creek Pass)
// and the Mirror Lake Highway (Bald Mountain Pass). Ski Utah's "Park City" resorts (which sit in the Utah
// Avalanche Center's Salt Lake region, its east side) and UAC's Uintas region.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "park-city",
  name: "Park City & Uintas Ski Atlas",
  label: "Park City & Uintas",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Park City Mountain, Deer Valley and the Uintas' Wolf Creek and Bald Mountain passes.",
  cachePrefix: "put",
  home: {
    resorts: "Park City Mountain · Deer Valley · Wolf Creek Pass · Bald Mountain Pass",
    backcountry: "Wolf Creek Pass · Bald Mountain Pass",
  },
  landing: {
    bounds: [-111.565, 40.43, -109.04, 41.15],
    resorts: "Park City Mountain · Deer Valley",
    backcountry: "Wolf Creek & Bald Mountain passes",
  },
  forecast: {
    primary: "park-city",
    // Park City Mountain's forecast point (data/resorts.json)
    point: { name: "Park City Mountain", lat: 40.6519, lon: -111.5556, elevM: 2562, ft: 8405 },
    // Where the temperature correction is measured, and where the scorecard checks: the nearest active
    // SNOTEL (NRCS AWDB, read 2026-12-24)
    station: { name: "Thaynes Canyon SNOTEL", triplet: "814:UT:SNTL", lat: 40.6235, lon: -111.53322, elevM: 2822, ft: 9260 },
    // Ridgetop wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov
    // (stations?state=UT, read 2026-12-24) and answered with wind readings that day. PKC (Jupiter, 10,015 ft,
    // Park City Mountain) is the primary resort's, used for its wind correction, and the nearest to Deer
    // Valley. Ridgetops rather than the UDOT stations on the passes, which sit on the road: DSRUT (Duchesne
    // Ridge, 10,154 ft, 6.4 km from Wolf Creek Pass) and LOFTY (Lofty Lake Peak, 11,186 ft, 4.8 km from
    // Bald Mountain Pass).
    windStations: [
      { id: "PKC", name: "Park City, Jupiter (PKC), 10,015 ft", feed: "nws", lat: 40.6093, lon: -111.553 },
      { id: "DSRUT", name: "Duchesne Ridge (DSRUT), 10,154 ft", feed: "nws", lat: 40.4669, lon: -111.1035 },
      { id: "LOFTY", name: "Lofty Lake Peak (LOFTY), 11,186 ft", feed: "nws", lat: 40.7312, lon: -110.891 },
    ],
  },
  avalancheCenters: ["UAC"],
  map: {
    // the two Uinta passes and the Park City resorts
    photoBounds: [-111.65, 40.40, -110.80, 40.78],
    // the passes' forecast points (data/resorts.json)
    areas: [
      { name: "Wolf Creek Pass", center: [-111.0316, 40.4823] },
      { name: "Bald Mountain Pass", center: [-110.904, 40.6891] },
    ],
  },
  // Treeline from USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP (tools/terrain.py boxes, 250 ft bins, read
  // 2026-12-24): around Wolf Creek Pass mean canopy holds near 34–35% to 9,250 ft and then thins; around
  // Bald Mountain Pass it falls under 10% (AutoATES "open") by 10,750 ft.
  bands: { ft: [9250, 10750] },
  terrain: {
    boxes: {
      "Wolf Creek Pass": [-111.11, 40.43, -110.97, 40.53],
      "Bald Mountain Pass": [-110.98, 40.64, -110.84, 40.74],
    },
    areas: { "Wolf Creek Pass": "Wolf Creek Pass", "Bald Mountain Pass": "Bald Mountain Pass" },
  },
});
