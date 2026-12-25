// East: the Eastern Wyoming Avalanche Information Center's country. The Snowy Range Ski Area above Centennial,
// Antelope Butte and Meadowlark in the Big Horns, Hogadon Basin on Casper Mountain, and the Snowy Range Pass and
// Powder River Pass backcountry (EWYAIX's Snowy Range and Big Horns zones).
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "east",
  name: "East Wyoming Ski Atlas",
  label: "East",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for the Snowy Range, Antelope Butte, Meadowlark, Hogadon Basin and the Snowy Range Pass and Powder River Pass backcountry.",
  // short, unique across the whole domain, and never changed once published (browser storage uses it)
  cachePrefix: "ewy",
  home: {
    resorts: "Snowy Range · Antelope Butte · Meadowlark · Hogadon Basin · Snowy Range Pass · Powder River Pass",
    backcountry: "Snowy Range Pass · Powder River Pass",
  },
  landing: {
    // Wyoming east of 108.5 W: the Big Horns, the Laramie Mountains, the Snowy Range and the Sierra Madre, and
    // the plains, beside the West region
    bounds: [-108.5, 41.0, -104.05, 45.0],
    resorts: "Snowy Range · Antelope Butte · Meadowlark · Hogadon Basin",
    backcountry: "the Snowy Range & Powder River Pass",
  },
  forecast: {
    // Hogadon rather than the Snowy Range: its SNOTEL is 2.4 km away and a ridgetop wind station 2.9 km, while
    // no station api.weather.gov lists near the Snowy Range reports wind, which the primary's wind correction
    // needs
    primary: "hogadon",
    point: { name: "Hogadon Basin", lat: 42.7472, lon: -106.3409, elevM: 2330, ft: 7645 },
    station: { name: "Casper Mtn. SNOTEL", triplet: "389:WY:SNTL", lat: 42.73362, lon: -106.31789, elevM: 2420, ft: 7940 },
    // Ridgetop wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov
    // (stations?state=WY, read 2026-12-25) and answered with wind readings that day. PC391 (Stag Run, 8,095 ft,
    // on Casper Mountain's crest, 2.9 km from Hogadon) is the primary resort's, used for its wind correction;
    // WY52 (WYDOT's US-14 Granite Pass station, 8,953 ft, 5.3 km) the nearest to Antelope Butte; WY41 (WYDOT's
    // US-16 station at the Big Horn County line, 8,028 ft, 2.5 km) to Meadowlark and Powder River Pass (the
    // SNOTEL at the pass reports no wind). Both are road stations, the only ones with wind there. None near the
    // Snowy Range reports wind, so its points show none (core/server: a station over 30 km away isn't used).
    windStations: [
      { id: "PC391", name: "Casper Mountain, Stag Run (PC391), 8,095 ft", feed: "nws", lat: 42.73613, lon: -106.3083 },
      { id: "WY52", name: "US-14 Granite Pass (WY52), 8,953 ft", feed: "nws", lat: 44.65265, lon: -107.49687 },
      { id: "WY41", name: "US-16 Big Horn County Line (WY41), 8,028 ft", feed: "nws", lat: 44.1677, lon: -107.24839 },
    ],
  },
  avalancheCenters: ["EWYAIX"],
  map: {
    // from the Snowy Range (the ski area to the pass) north to Powder River Pass in the Big Horns
    photoBounds: [-107.2, 41.28, -106.12, 44.22],
    // the passes' forecast points (data/resorts.json)
    areas: [
      { name: "Snowy Range Pass", center: [-106.2997, 41.3424] },
      { name: "Powder River Pass", center: [-107.0798, 44.15] },
    ],
  },
  bands: {
    // Treeline from USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP (tools/terrain.py boxes, 250 ft bins, read
    // 2026-12-25): around Snowy Range Pass mean canopy holds near 40% to 10,250 ft, then thins to under 10%
    // (AutoATES "open") by 10,750 ft.
    ft: [10250, 10750],
    // The Big Horns' treeline is lower: around Powder River Pass canopy holds near 36–39% to 9,500 ft, then falls
    // under 10% by 10,000 ft
    boxes: {
      "Powder River Pass": [9500, 10000],
    },
  },
  terrain: {
    // a box round each pass: the Snowy Range's takes in Medicine Bow Peak and the lakes below it
    boxes: {
      "Snowy Range Pass": [-106.40, 41.30, -106.22, 41.40],
      "Powder River Pass": [-107.17, 44.09, -107.00, 44.21],
    },
    areas: { "Snowy Range Pass": "Snowy Range Pass", "Powder River Pass": "Powder River Pass" },
  },
});
