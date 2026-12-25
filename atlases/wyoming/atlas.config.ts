// Wyoming: the landing page at skieratlas.com/wyoming/ and its regions at /wyoming/<region>/. The split follows
// Wyoming's two avalanche centers (avalanche.org map-layer, read 2026-12-25):
//   west   the Bridger-Teton Avalanche Center (BTAC: Tetons, Togwotee Pass, Snake River Range, Salt River and
//          Wyoming Ranges): Jackson Hole, Grand Targhee, Snow King, White Pine and Pine Creek, Teton Pass and
//          Togwotee Pass
//   east   the Eastern Wyoming Avalanche Information Center (EWYAIX: Big Horns, Snowy Range, Sierra Madre): the
//          Snowy Range Ski Area, Antelope Butte, Meadowlark and Hogadon Basin, Snowy Range Pass and Powder River
//          Pass
// Sleeping Giant (Cody) is left out: it isn't running lifts in 2026-27 (Cowboy State Daily, 2026-11-19: the new
// owners aim at a summer 2027 opening).
import { defineAtlas } from "../../core/config.ts";

export default defineAtlas({
  id: "wyoming",
  name: "Wyoming Ski Atlas",
  place: "Wyoming",
  state: "WY",
  // api.weather.gov/points (timeZone) for every point: America/Denver
  timeZone: "America/Denver",
  // Wyoming's boundary box (US Census cartographic boundary, cb_2023_us_state_20m: 41.0–45.0 N, 111.06–104.05 W)
  bounds: [-111.06, 41.0, -104.05, 45.0],
  avalancheCenters: {
    // avalanche.org public API (avalanche-center/BTAC and map-layer, read 2026-12-25): four forecast zones
    // (Tetons, Togwotee Pass, Snake River Range, Salt River and Wyoming Ranges), each feature linking its own
    // page (bridgertetonavalanchecenter.org/forecasts/#/<zone>), which the server uses as the point's link.
    // BTAC offers no point deep link like CAIC's.
    BTAC: {
      id: "BTAC",
      name: "Bridger-Teton Avalanche Center",
      home: "https://bridgertetonavalanchecenter.org/",
    },
    // avalanche.org public API (avalanche-center/EWYAIX and map-layer, read 2026-12-25): three zones (Big Horns,
    // Snowy Range, Sierra Madre), each linking ewyoavalanche.org/forecasts/avalanche/<zone>; no point deep link
    EWYAIX: {
      id: "EWYAIX",
      name: "Eastern Wyoming Avalanche Information Center",
      home: "https://ewyoavalanche.org/",
    },
  },
  sources: {},
  regions: ["west", "east"],
  landing: {
    description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Wyoming's mountains: the Tetons and the west, and the Big Horns and the Snowy Range in the east.",
    // core/tools/landing_relief.py renders it over Wyoming's boundary box
    relief: { image: "img/wyoming-relief.webp", bounds: [-111.06, 41.0, -104.05, 45.0], width: 2400, height: 1873 },
    // phones and tall windows keep the west edge through Snowy Range in view: every point, from Teton Pass and
    // Grand Targhee on the Idaho line (0.015, 0.017 across the map) to Snowy Range (0.696)
    keepInView: [0, 0.73],
    // the cartouches over open ground: the West's over the Green River basin, below the Wind Rivers and east of
    // the Wyoming Range; the East's over the Powder River basin, east of the Big Horns and north of Casper
    // Mountain, so every range and resort stays in view
    cards: { west: { x: 0.6, y: 0.85 }, east: { x: 0.75, y: 0.36 } },
  },
});
