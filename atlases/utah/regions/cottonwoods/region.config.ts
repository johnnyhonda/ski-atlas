// Cottonwoods: Alta, Snowbird, Brighton, Solitude and the Little Cottonwood, Big Cottonwood and Mill Creek
// backcountry: the Utah Avalanche Center's Salt Lake region, Ski Utah's "Salt Lake" resorts. The forecast
// point, stations, tours, slide paths and terrain box come from wasatch-bc-atlas (Matt Sanford, MIT), the
// Alta site this project was ported from.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "cottonwoods",
  name: "Cottonwoods Ski Atlas",
  label: "Cottonwoods",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Alta, Snowbird, Brighton, Solitude and the Little Cottonwood, Big Cottonwood and Mill Creek backcountry.",
  cachePrefix: "cut",
  home: {
    resorts: "Alta · Snowbird · Brighton · Solitude · Mill Creek",
    backcountry: "Little Cottonwood · Big Cottonwood · Mill Creek",
  },
  landing: {
    bounds: [-114.06, 40.43, -111.565, 41.15],
    resorts: "Alta · Snowbird · Brighton · Solitude",
    backcountry: "Little & Big Cottonwood, Mill Creek",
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
    // 10,565 ft) to Brighton, Solitude and Mill Creek.
    windStations: [
      { id: "HDP", name: "Hidden Peak (HDP), 11,000 ft", feed: "nws", lat: 40.5611, lon: -111.6452 },
      { id: "AMB", name: "Alta, Mt. Baldy (AMB), 11,066 ft", feed: "nws", lat: 40.5677, lon: -111.6374 },
      { id: "BRW", name: "Brighton, Great Western (BRW), 10,565 ft", feed: "nws", lat: 40.5923, lon: -111.5616 },
    ],
  },
  avalancheCenters: ["UAC"],
  map: {
    // wasatch-bc-atlas's photo layer bounds (app.js)
    photoBounds: [-111.95, 40.45, -111.45, 40.75],
    // the tour groups of wasatch-bc-atlas (app.js AREA_NAME), each centred on the mean of its tours' points
    // (tools/tours.json); Little Cottonwood first, as that site opened on it
    areas: [
      { name: "Little Cottonwood", center: [-111.6567, 40.5783] },
      { name: "From Alta into Big Cottonwood", center: [-111.6363, 40.5956] },
      { name: "Inside Alta Ski Area", center: [-111.63, 40.5767] },
      { name: "Big Cottonwood", center: [-111.6397, 40.6302] },
      { name: "Big Cottonwood to the Park City ridge", center: [-111.5851, 40.63] },
      { name: "Mill Creek", center: [-111.6869, 40.6903] },
    ],
  },
  // UAC's Salt Lake elevation bands, as wasatch-bc-atlas uses them (app.js: below 8,000 ft, 8,000–9,500 ft,
  // above 9,500 ft)
  bands: { ft: [8000, 9500] },
  terrain: {
    // wasatch-bc-atlas's one box (tools/terrain_wasatch.py BBOX; its north edge takes in the Mill Creek
    // winter gate)
    boxes: { "Cottonwoods": [-111.86, 40.48, -111.50, 40.72] },
    areas: {
      "Little Cottonwood": "Cottonwoods",
      "From Alta into Big Cottonwood": "Cottonwoods",
      "Inside Alta Ski Area": "Cottonwoods",
      "Big Cottonwood": "Cottonwoods",
      "Big Cottonwood to the Park City ridge": "Cottonwoods",
      "Mill Creek": "Cottonwoods",
    },
  },
});
