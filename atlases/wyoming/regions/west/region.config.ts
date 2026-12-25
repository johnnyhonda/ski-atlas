// West: the Bridger-Teton Avalanche Center's country. Jackson Hole, Grand Targhee and Snow King in and around
// the Tetons, White Pine above Pinedale in the Wind Rivers, Pine Creek above Cokeville, and the Teton Pass and
// Togwotee Pass backcountry (BTAC's Tetons and Togwotee Pass zones).
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "west",
  name: "West Wyoming Ski Atlas",
  label: "West",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Jackson Hole, Grand Targhee, Snow King, White Pine, Pine Creek and the Teton Pass and Togwotee Pass backcountry.",
  // short, unique across the whole domain, and never changed once published (browser storage uses it)
  cachePrefix: "wwy",
  home: {
    resorts: "Jackson Hole · Grand Targhee · Snow King · White Pine · Pine Creek · Teton Pass · Togwotee Pass",
    backcountry: "Teton Pass · Togwotee Pass",
  },
  landing: {
    // Wyoming west of 108.5 W: the Tetons, the Gros Ventre, the Wyoming and Salt River Ranges, the Wind Rivers
    // and the Green River basin, beside the East region
    bounds: [-111.06, 41.0, -108.5, 45.0],
    resorts: "Jackson Hole · Grand Targhee · Snow King · White Pine · Pine Creek",
    backcountry: "Teton Pass & Togwotee Pass",
  },
  forecast: {
    // Grand Targhee rather than Jackson Hole: its SNOTEL is 1.2 km away, Jackson Hole's nearest 10 km
    primary: "grand-targhee",
    point: { name: "Grand Targhee", lat: 43.7834, lon: -110.9421, elevM: 2692, ft: 8833 },
    station: { name: "Grand Targhee SNOTEL", triplet: "1082:WY:SNTL", lat: 43.77933, lon: -110.92783, elevM: 2822, ft: 9260 },
    // Ridgetop wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov
    // (stations?state=WY, read 2026-12-25) and answered with wind readings that day. GTFM (Fred's Mountain
    // summit, 9,852 ft) is the primary resort's, used for its wind correction; JHR (Raymer, 9,657 ft, Jackson
    // Hole) the nearest to Jackson Hole; SNKWY (Snow King summit, 7,808 ft) to Snow King; MGSWY (Mt. Glory
    // summit, 10,059 ft, 1.2 km from the pass) to Teton Pass rather than the road station on the pass;
    // LAVBT (Lava Mountain, 10,359 ft, 8.8 km south) to Togwotee Pass rather than the road station there.
    // None near White Pine (White Pine's station, VEIA901, sent no readings) or Pine Creek (only valley
    // stations), so they show no wind (core/server: a station over 30 km away isn't used).
    windStations: [
      { id: "GTFM", name: "Grand Targhee, Fred's Mountain (GTFM), 9,852 ft", feed: "nws", lat: 43.78671, lon: -110.934172 },
      { id: "JHR", name: "Jackson Hole, Raymer (JHR), 9,657 ft", feed: "nws", lat: 43.603815, lon: -110.855884 },
      { id: "SNKWY", name: "Snow King summit (SNKWY), 7,808 ft", feed: "nws", lat: 43.463064, lon: -110.762552 },
      { id: "MGSWY", name: "Mt. Glory summit (MGSWY), 10,059 ft", feed: "nws", lat: 43.507, lon: -110.95 },
      { id: "LAVBT", name: "Lava Mountain (LAVBT), 10,359 ft", feed: "nws", lat: 43.671442, lon: -110.031117 },
    ],
  },
  avalancheCenters: ["BTAC"],
  map: {
    // the Tetons from Grand Targhee to Teton Pass and Snow King, east over Togwotee Pass
    photoBounds: [-111.1, 43.4, -109.95, 43.85],
    // the passes' forecast points (data/resorts.json)
    areas: [
      { name: "Teton Pass", center: [-110.9553, 43.4973] },
      { name: "Togwotee Pass", center: [-110.0607, 43.7477] },
    ],
  },
  bands: {
    // Treeline from USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP (tools/terrain.py boxes, 250 ft bins, read
    // 2026-12-25): around Teton Pass mean canopy holds near 41% to 8,250 ft, then thins to under 10% (AutoATES
    // "open") by 9,750 ft.
    ft: [8250, 9750],
    // Togwotee Pass stands higher: canopy holds near 30–38% to 9,750 ft, then falls under 10% by 10,250 ft
    boxes: {
      "Togwotee Pass": [9750, 10250],
    },
  },
  terrain: {
    // a box round each pass
    boxes: {
      "Teton Pass": [-111.04, 43.44, -110.87, 43.56],
      "Togwotee Pass": [-110.14, 43.69, -109.98, 43.80],
    },
    areas: { "Teton Pass": "Teton Pass", "Togwotee Pass": "Togwotee Pass" },
  },
});
