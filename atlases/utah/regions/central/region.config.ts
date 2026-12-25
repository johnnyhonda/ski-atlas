// Central: the Wasatch from the Cottonwoods to Sundance, and the western Uintas. Alta, Snowbird, Brighton and
// Solitude (Ski Utah's "Salt Lake" resorts, the Utah Avalanche Center's Salt Lake region), Park City Mountain
// and Deer Valley (Ski Utah's "Park City", UAC Salt Lake's east side), Sundance (UAC's Provo region), the
// Little Cottonwood, Big Cottonwood and Mill Creek backcountry, and the Uinta passes on SR-35 (Wolf Creek
// Pass) and the Mirror Lake Highway (Bald Mountain Pass), UAC's Uintas region. The Cottonwoods' forecast
// point, stations, tours, slide paths and terrain box come from wasatch-bc-atlas (Matt Sanford, MIT), the Alta
// site this project was ported from.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "central",
  name: "Central Utah Ski Atlas",
  label: "Central",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Alta, Snowbird, Brighton, Solitude, Park City Mountain, Deer Valley and Sundance, the Cottonwoods and Mill Creek backcountry, and the Uintas' Wolf Creek and Bald Mountain passes.",
  cachePrefix: "cut",
  home: {
    resorts: "Alta · Snowbird · Brighton · Solitude · Park City · Deer Valley · Sundance",
    backcountry: "Little Cottonwood · Big Cottonwood · Mill Creek · Wolf Creek Pass · Bald Mountain Pass",
  },
  landing: {
    // from the North region's edge down past Sundance (40.378 N), the northernmost resort south of the
    // Cottonwoods, to the South region's edge
    bounds: [-114.06, 40.3, -109.04, 41.15],
    resorts: "Alta · Snowbird · Brighton · Solitude · Park City · Deer Valley · Sundance",
    backcountry: "the Cottonwoods, Mill Creek & the Uinta passes",
  },
  forecast: {
    primary: "alta",
    // Alta's forecast point (data/resorts.json; wasatch-bc-atlas's original point)
    point: { name: "Alta", lat: 40.5884, lon: -111.6386, elevM: 3016, ft: 9895 },
    // Where the temperature correction is measured, and where the scorecard checks (as wasatch-bc-atlas)
    station: { name: "Atwater SNOTEL", triplet: "1308:UT:SNTL", lat: 40.59124, lon: -111.63775, elevM: 2667, ft: 8750 },
    // Ridgetop wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov
    // (stations?state=UT, read 2026-12-24) and answered with wind readings that day. HDP (Hidden Peak,
    // 11,000 ft, top of Snowbird's tram) is the primary resort's, as in wasatch-bc-atlas, used for its wind
    // correction; AMB (Alta's Mt. Baldy, 11,066 ft) is the nearest to Alta; BRW (Brighton's Great Western,
    // 10,565 ft) to Brighton, Solitude and Mill Creek; PKC (Jupiter, 10,015 ft, Park City Mountain) to Park
    // City and Deer Valley; SND (Arrowhead Summit, 8,250 ft, the top of Sundance) to Sundance. Ridgetops
    // rather than the UDOT stations on the passes, which sit on the road: DSRUT (Duchesne Ridge, 10,154 ft,
    // 6.4 km from Wolf Creek Pass) and LOFTY (Lofty Lake Peak, 11,186 ft, 4.8 km from Bald Mountain Pass).
    windStations: [
      { id: "HDP", name: "Hidden Peak (HDP), 11,000 ft", feed: "nws", lat: 40.5611, lon: -111.6452 },
      { id: "AMB", name: "Alta, Mt. Baldy (AMB), 11,066 ft", feed: "nws", lat: 40.5677, lon: -111.6374 },
      { id: "BRW", name: "Brighton, Great Western (BRW), 10,565 ft", feed: "nws", lat: 40.5923, lon: -111.5616 },
      { id: "PKC", name: "Park City, Jupiter (PKC), 10,015 ft", feed: "nws", lat: 40.6093, lon: -111.553 },
      { id: "SND", name: "Sundance, Arrowhead Summit (SND), 8,250 ft", feed: "nws", lat: 40.3684, lon: -111.594 },
      { id: "DSRUT", name: "Duchesne Ridge (DSRUT), 10,154 ft", feed: "nws", lat: 40.4669, lon: -111.1035 },
      { id: "LOFTY", name: "Lofty Lake Peak (LOFTY), 11,186 ft", feed: "nws", lat: 40.7312, lon: -110.891 },
    ],
  },
  avalancheCenters: ["UAC"],
  map: {
    // wasatch-bc-atlas's photo layer bounds (app.js), widened east over the Uinta passes and south over
    // Sundance
    photoBounds: [-111.95, 40.3, -110.8, 40.78],
    // the tour groups of wasatch-bc-atlas (app.js AREA_NAME), each centred on the mean of its tours' points
    // (tools/tours.json), Little Cottonwood first, as that site opened on it; then the passes' forecast points
    // (data/resorts.json)
    areas: [
      { name: "Little Cottonwood", center: [-111.6567, 40.5783] },
      { name: "From Alta into Big Cottonwood", center: [-111.6363, 40.5956] },
      { name: "Inside Alta Ski Area", center: [-111.63, 40.5767] },
      { name: "Big Cottonwood", center: [-111.6397, 40.6302] },
      { name: "Big Cottonwood to the Park City ridge", center: [-111.5851, 40.63] },
      { name: "Mill Creek", center: [-111.6869, 40.6903] },
      { name: "Wolf Creek Pass", center: [-111.0316, 40.4823] },
      { name: "Bald Mountain Pass", center: [-110.904, 40.6891] },
    ],
  },
  bands: {
    // UAC's Salt Lake elevation bands, as wasatch-bc-atlas uses them (app.js: below 8,000 ft, 8,000–9,500 ft,
    // above 9,500 ft)
    ft: [8000, 9500],
    // The Uintas stand higher: treeline from USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP (tools/terrain.py
    // boxes, 250 ft bins, read 2026-12-24). Around Wolf Creek Pass mean canopy holds near 34–35% to 9,250 ft
    // and then thins; around Bald Mountain Pass it falls under 10% (AutoATES "open") by 10,750 ft.
    boxes: {
      "Wolf Creek Pass": [9250, 10750],
      "Bald Mountain Pass": [9250, 10750],
    },
  },
  terrain: {
    // wasatch-bc-atlas's one box (tools/terrain_wasatch.py BBOX; its north edge takes in the Mill Creek winter
    // gate), and a box round each Uinta pass
    boxes: {
      "Cottonwoods": [-111.86, 40.48, -111.50, 40.72],
      "Wolf Creek Pass": [-111.11, 40.43, -110.97, 40.53],
      "Bald Mountain Pass": [-110.98, 40.64, -110.84, 40.74],
    },
    areas: {
      "Little Cottonwood": "Cottonwoods",
      "From Alta into Big Cottonwood": "Cottonwoods",
      "Inside Alta Ski Area": "Cottonwoods",
      "Big Cottonwood": "Cottonwoods",
      "Big Cottonwood to the Park City ridge": "Cottonwoods",
      "Mill Creek": "Cottonwoods",
      "Wolf Creek Pass": "Wolf Creek Pass",
      "Bald Mountain Pass": "Bald Mountain Pass",
    },
  },
});
