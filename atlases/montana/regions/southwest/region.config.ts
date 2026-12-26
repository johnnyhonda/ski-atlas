// Southwest: the Gallatin National Forest Avalanche Center's country. Big Sky in the Madison Range, Bridger Bowl
// above Bozeman, Red Lodge Mountain in the Beartooths, Showdown in the Little Belts above Neihart, and the Hyalite
// Canyon and Cooke City backcountry (GNFAC's Northern Gallatin Range and Cooke City zones). Red Lodge and
// Showdown lie outside every avalanche.org zone (map-layer, read 2026-12-25); GNFAC is the nearest center.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "southwest",
  name: "Southwest Montana Ski Atlas",
  label: "Southwest",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Big Sky, Bridger Bowl, Red Lodge Mountain, Showdown and the Hyalite Canyon and Cooke City backcountry.",
  // short, unique across the whole domain, and never changed once published (browser storage uses it)
  cachePrefix: "smo",
  home: {
    resorts: "Big Sky · Bridger Bowl · Red Lodge Mountain · Showdown · Hyalite · Cooke City",
    backcountry: "Hyalite · Cooke City",
  },
  landing: {
    // Montana east of 112 W and south of 47.6 N, the map cut at 108.5 W (atlas config): the Madison, Gallatin
    // and Bridger Ranges, the Absaroka-Beartooth country and the Little Belts
    bounds: [-112.0, 44.36, -108.5, 47.6],
    resorts: "Big Sky · Bridger Bowl · Red Lodge Mountain · Showdown",
    backcountry: "Hyalite & Cooke City",
  },
  forecast: {
    // Big Sky: its SNOTEL (Lone Mountain) is 1.3 km away and a ridgetop wind station (Yellowstone Club, Timber
    // Station, 9,400 ft) 6.2 km, at about the point's height. Red Lodge's SNOTEL is closer (1.0 km) but its only
    // ridgetop wind station is 17.6 km off; Showdown's wind station is 0.8 km but its SNOTEL 5.3 km away and
    // 1,080 ft below the point
    primary: "big-sky",
    point: { name: "Big Sky", lat: 45.2851, lon: -111.4318, elevM: 2844, ft: 9330 },
    station: { name: "Lone Mountain SNOTEL", triplet: "590:MT:SNTL", lat: 45.27412, lon: -111.42692, elevM: 2688, ft: 8820 },
    // Ridgetop wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov
    // (stations?state=MT, read 2026-12-25) and answered with wind readings that day. YCTIM (Yellowstone Club,
    // Timber Station, 9,400 ft, MesoWest, 6.2 km from Big Sky's point) is the primary resort's, used for its wind
    // correction; TT838 (Battle Ridge RAWS, 6,805 ft, 7.7 km) the nearest to Bridger Bowl that isn't a road
    // station in Bridger Canyon; WAPC1 (Quad Creek RAWS, 9,774 ft, 17.6 km) to Red
    // Lodge rather than the Timbercrest RAWS (6,400 ft, 3.5 km, below the resort's base); PHYM8 (Porphyry RAWS, 8,232 ft,
    // 0.8 km) to Showdown. GNFAC's Hyalite station (GNFHY, 9,900 ft) answered with a steady 400 km/h, a broken
    // reading, and its Cooke City station (GNFCC) with none, so neither is used: Hyalite falls back to YCTIM
    // (45 km) and Cooke City to WAPC1 (42 km), both far (core/server: a station over 50 km away isn't used).
    windStations: [
      { id: "YCTIM", name: "Yellowstone Club, Timber Station (YCTIM), 9,400 ft", feed: "nws", lat: 45.23114, lon: -111.45119 },
      { id: "TT838", name: "Battle Ridge (TT838), 6,805 ft", feed: "nws", lat: 45.88317, lon: -110.89511 },
      { id: "WAPC1", name: "Quad Creek (WAPC1), 9,774 ft", feed: "nws", lat: 45.03464, lon: -109.409 },
      { id: "PHYM8", name: "Porphyry (PHYM8), 8,232 ft", feed: "nws", lat: 46.83821, lon: -110.71813 },
    ],
  },
  avalancheCenters: ["GNFAC"],
  map: {
    // Big Sky, Hyalite and Bridger Bowl, east to Cooke City. Red Lodge and Showdown (resorts, not map areas)
    // are left out: taking them in would make the box about 2.2 by 1.9 degrees
    photoBounds: [-111.5, 44.98, -109.85, 45.9],
    // the backcountry areas' forecast points (data/resorts.json)
    areas: [
      { name: "Hyalite", center: [-110.9623, 45.4477] },
      { name: "Cooke City", center: [-109.9449, 45.0624] },
    ],
  },
  bands: {
    // Treeline from USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP (the terrain boxes below, 250 ft bins, read
    // 2026-12-25): around Hyalite mean canopy holds near 38–53% to 8,750 ft, then thins steadily, falling under
    // 10% (AutoATES "open") only by 10,250 ft, on the highest summits.
    ft: [8750, 10250],
    // Around Cooke City canopy holds near 30–34% to 9,250 ft, then falls to 12% by 9,500 ft and under 10% by
    // 9,750 ft
    boxes: {
      "Cooke City": [9250, 9750],
    },
  },
  terrain: {
    // a box round each area: Hyalite's takes in the upper canyon from the reservoir to Hyalite Peak, Mount
    // Blackmore and Flanders Mountain; Cooke City's the peaks round the town and the Fisher Creek drainage
    boxes: {
      "Hyalite": [-111.06, 45.36, -110.88, 45.50],
      "Cooke City": [-110.05, 44.98, -109.85, 45.12],
    },
    areas: { "Hyalite": "Hyalite", "Cooke City": "Cooke City" },
  },
});
