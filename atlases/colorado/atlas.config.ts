// Colorado: the landing page at skieratlas.com/colorado/ and its regions (still on subdomains of
// coloradoskiatlas.com). Regions are whatever split suits the state (here three latitude bands); the
// landing page places each one from its own bounds.
import { defineAtlas } from "../../core/config.ts";

export default defineAtlas({
  id: "colorado",
  name: "Colorado Ski Atlas",
  place: "Colorado",
  domain: "skieratlas.com",
  path: "colorado",
  // www, and the earlier addresses (coloradoskiatlas.com until 2026-12-24, colorado.johnnyhonda.com before
  // 2026-12-23); each redirects to skieratlas.com/colorado/, keeping the rest of the path. skieratlas.com
  // itself sends / here too, while Colorado is its only atlas.
  legacyDomains: ["www.skieratlas.com", "coloradoskiatlas.com", "www.coloradoskiatlas.com", "colorado.johnnyhonda.com"],
  timeZone: "America/Denver",
  // Colorado's boundary box (the server refuses avalanche lookups outside it, with a margin)
  bounds: [-109.06, 37.0, -102.04, 41.0],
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
  repo: "https://github.com/johnnyhonda/ski-atlas",
  regions: ["north", "central", "south"],
  landing: {
    description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Colorado's mountains: north, central and south.",
    // landing/tools/render.py renders it over Colorado's boundary box
    relief: { image: "img/colorado-relief.webp", bounds: [-109.06, 37.0, -102.04, 41.0], width: 2400, height: 1761 },
    phoneFocusX: 0.14,   // keep the San Juans in view
  },
  aws: {
    project: "colorado-bc-atlas",
    stackName: "prod",
    siteBucket: "colorado-bc-atlas-site-972624194391",
    // the address before 2026-12-23, whose records were created as "certificate-validation", "dns-A" and "dns-AAAA"
    legacyAliasHost: "colorado.johnnyhonda.com",
    accountId: "972624194391",
    region: "us-east-1", // CloudFront requires the ACM certificate here
    profile: "johnnyhonda", // local runs only: there is no CI, so nobody else can deploy
    // Route 53 zones, by the domain they serve; each host's records go in the zone it ends with
    zones: { "skieratlas.com": "Z10251023D85L9GZ6E86C", "coloradoskiatlas.com": "Z0034574QVE49BWFL3U0", "johnnyhonda.com": "Z3VAJESJZY4D01" },
  },
});
