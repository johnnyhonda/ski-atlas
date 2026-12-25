// Colorado: the landing page at skieratlas.com/colorado/ and its regions at /colorado/<region>/. Regions are
// whatever split suits the state (here three latitude bands); the landing page places each one from its
// own bounds.
import { defineAtlas } from "../../core/config.ts";

export default defineAtlas({
  id: "colorado",
  name: "Colorado Ski Atlas",
  place: "Colorado",
  state: "CO",
  timeZone: "America/Denver",
  // Colorado's boundary box
  bounds: [-109.06, 37.0, -102.04, 41.0],
  // CAIC's weather-station API, for stations whose NWS listing has no observations (region configs'
  // windStations with feed "caic"): the readings in imperial units, mph
  windFeeds: {
    caic: {
      url: "https://api.avalanche.state.co.us/api/v2/weather_stations/{id}/measurements?measured_after={from}&measured_before={to}&units=imperial",
      days: 3,
      fields: { time: "measured_at", speed: "wind_speed_avg.value", gust: "wind_speed_gust.value", direction: "wind_dir_avg.value" },
      speedUnit: "mph",
    },
  },
  avalancheCenters: {
    CAIC: {
      id: "CAIC",
      name: "Colorado Avalanche Information Center",
      home: "https://avalanche.state.co.us/",
      pointLink: "https://avalanche.state.co.us/?lat={lat}&lng={lon}[&date={date}]",
      // CAIC's YouTube channel (@CoAvalancheInfoCenter, id UCz2VhmQlzxguoBCz3j36D5w); UU… is its uploads
      // playlist (the id with UC swapped for UU)
      videos: { channel: "https://www.youtube.com/@CoAvalancheInfoCenter", uploads: "UUz2VhmQlzxguoBCz3j36D5w", label: "CAIC videos" },
    },
    CBAC: {
      id: "CBAC",
      name: "Crested Butte Avalanche Center",
      home: "https://cbavalanchecenter.org/",
    },
  },
  sources: {
    frsm: "FR Ski Mtn", "5280": "5280", chamber: "Steamboat Chamber", opus: "OPUS Hut", "14ers": "14ers.com",
    sjma: "SJMA", durango: "Visit Durango", cd: "Colorado Directory", tourbase: "Telluride Tourbase",
    alltelluride: "AllTelluride", wc: "Wolf Creek", cbs: "CBS Colorado", gazette: "Gazette", monarch: "Monarch Mountain",
    cbn: "Crested Butte News", travelcb: "Travel Crested Butte", cdot: "CDOT", caic: "CAIC", cbac: "CBAC",
  },
  regions: ["north", "central", "south"],
  landing: {
    description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Colorado's mountains: north, central and south.",
    // landing/tools/render.py renders it over Colorado's boundary box
    relief: { image: "img/colorado-relief.webp", bounds: [-109.06, 37.0, -102.04, 41.0], width: 2400, height: 1761 },
    phoneFocusX: 0.14,   // keep the San Juans in view
  },
});
