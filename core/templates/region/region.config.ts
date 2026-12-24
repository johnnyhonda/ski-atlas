// {{NAME}}: TODO one line on what this region covers.
// Every value needs a source (a comment beside it, as in the Colorado regions). `yarn check` lists any
// TODO left in this file or in public/data/resorts.json.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "{{ID}}",
  name: "TODO North Utah Ski Atlas",
  label: "TODO North",
  description: "TODO Snowfall forecasts, avalanche conditions and backcountry terrain for ...",
  // short, unique across the whole domain, and never changed once published (browser storage uses it)
  cachePrefix: "{{PREFIX}}",
  home: {
    resorts: "TODO Resort · Resort · Pass",
    backcountry: "TODO Area · Area",
  },
  landing: {
    // where this region's tile sits on the atlas's relief map: [west, south, east, north]
    bounds: [0, 0, 0, 0],
    resorts: "TODO Resort · Resort",
    backcountry: "TODO Area",
  },
  forecast: {
    // a point id from public/data/resorts.json: the scorecard and the nightly corrections use it
    primary: "TODO",
    point: { name: "TODO", lat: 0, lon: 0, elevM: 0, ft: 0 },
    // the SNOTEL station where the temperature correction is measured and the scorecard checks
    station: { name: "TODO SNOTEL", triplet: "TODO:XX:SNTL", lat: 0, lon: 0, elevM: 0, ft: 0 },
    // ridgetop wind stations, saved nightly; feed "nws" for any station api.weather.gov lists, or the name
    // of a station network in the atlas config's windFeeds
    windStations: [{ id: "TODO", name: "TODO", feed: "nws", lat: 0, lon: 0 }],
  },
  // avalanche.org center ids from the atlas config, most specific first
  avalancheCenters: ["TODO"],
  map: {
    // the aerial photo layer is offered (and its tiles fetched from USGS) only inside this box
    photoBounds: [0, 0, 0, 0],
    // named backcountry areas; the first is the map's starting view
    areas: [{ name: "TODO", center: [0, 0] }],
  },
  // treeline bands in feet [below|near, near|above], from canopy cover over elevation (tools/terrain.py)
  bands: { ft: [0, 0] },
  terrain: {
    // each box is built on its own elevation model (tools/terrain.py); tours' areas fall in one
    boxes: { "TODO": [0, 0, 0, 0] },
    areas: { "TODO": "TODO" },
  },
});
