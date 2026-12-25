// Utah: the landing page at skieratlas.com/utah/ and its regions at /utah/<region>/. The split follows how
// Utah skiing is grouped by the people who forecast and sell it: the Utah Avalanche Center's forecast
// regions (Logan, Ogden, Salt Lake, Provo, Uintas, Skyline, Moab, Abajos, Southwest; avalanche.org
// map-layer/UAC, read 2026-12-24) and Ski Utah's resort areas (skiutah.com/resorts, read 2026-12-24:
// Salt Lake, Park City, Heber Valley, Ogden Valley, Northern Utah, Southern Utah, South Valley):
//   north        Logan and Ogden (UAC), Ogden Valley and Northern Utah (Ski Utah)
//   central      the Wasatch from the Cottonwoods to Sundance, and the western Uintas: UAC Salt Lake, Provo's
//                north end and Uintas; Ski Utah Salt Lake, Park City and Heber Valley (Sundance)
//   south        Skyline, Southwest and Moab (UAC): Brian Head, the Skyline and the La Sals
// Ported from wasatch-bc-atlas (Matt Sanford, MIT), whose Cottonwoods data the central region reuses.
import { defineAtlas } from "../../core/config.ts";

export default defineAtlas({
  id: "utah",
  name: "Utah Ski Atlas",
  place: "Utah",
  state: "UT",
  // api.weather.gov/points (timeZone) for every point: America/Denver
  timeZone: "America/Denver",
  // Utah's boundary box (US Census state boundary: 37.0–42.0 N, 114.05–109.04 W)
  bounds: [-114.06, 37.0, -109.04, 42.0],
  avalancheCenters: {
    // avalanche.org public API (avalanche-center/UAC and map-layer/UAC, read 2026-12-24): nine forecast
    // regions, each feature linking its own page (utahavalanchecenter.org/forecast/<region>), which the
    // server uses as the point's link. UAC offers no point deep link like CAIC's, and its products on
    // avalanche.org carry the overall rating only (no ratings by elevation band).
    UAC: {
      id: "UAC",
      name: "Utah Avalanche Center",
      home: "https://utahavalanchecenter.org/",
      // UAC's YouTube channel (@UtahAvalancheCenter, id UCUWI0rsRTgGKvqFVETvyOsA, as wasatch-bc-atlas
      // risk.js uses it); UU… is its uploads playlist (the id with UC swapped for UU)
      videos: { channel: "https://www.youtube.com/@UtahAvalancheCenter", uploads: "UUUWI0rsRTgGKvqFVETvyOsA", label: "UAC videos" },
    },
  },
  // Tour-note sources from wasatch-bc-atlas's tools/tours.json, with the short names its app.js gives them
  sources: {
    wbs: "WBSkiing", "wbs-db": "WBSkiing list", uaco: "UAC", "uac-route": "UAC route", "uac-list": "UAC list",
    reddit: "Reddit", whitecloud: "White Cloud", "alta-uphill": "Alta", "alta-policy": "Alta policy",
    "slco-millcreek": "SL County", "trailsutah-millcreek": "Trails Utah", sgid: "SGID",
  },
  regions: ["north", "central", "south"],
  // Regions merged into another (2026-12-24): their old addresses redirect to it
  moved: { cottonwoods: "central", "park-city": "central" },
  landing: {
    description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Utah's mountains: the north, the central Wasatch and the Uintas, and the south.",
    // core/tools/landing_relief.py renders it over Utah's boundary box
    // the map stops at 39.75 N, just below the Wasatch, so the north and central regions, where most of Utah's
    // skiing is, fill it and the south is its lowest quarter; the south region is drawn whole in the inset
    // (Brian Head, the Skyline and the La Sals are below the map's edge)
    relief: { image: "img/utah-relief-crop.webp", bounds: [-114.06, 39.75, -109.04, 42.0], width: 2400, height: 1423 },
    // phones keep the Wasatch and the Uintas in view
    keepInView: [0.34, 0.74],
    inset: { region: "south", relief: { image: "img/utah-south-inset.webp", bounds: [-114.06, 37.0, -109.04, 40.3], width: 900, height: 758 }, width: 0.17 },
    // the cartouches over the west desert, so the Wasatch and the Uintas stay in view
    cards: "w",
  },
});
