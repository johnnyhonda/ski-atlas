// Addresses from before skieratlas.com, kept so old links and installed apps keep working. Everything
// about them is here and in core/infra/legacy-site.ts: to retire them, empty `hosts` and run
// `yarn deploy`, then `yarn legacy teardown <site>` for each region below and delete its entry. Nothing
// else refers to them.
import { defineLegacy } from "./core/config.ts";

export default defineLegacy({
  // Answered by the domain's distribution with a 301 under the path, keeping the rest: coloradoskiatlas.com
  // (until 2026-12-24) and colorado.johnnyhonda.com (until 2026-12-23)
  hosts: {
    "coloradoskiatlas.com": "/colorado",
    "www.coloradoskiatlas.com": "/colorado",
    "colorado.johnnyhonda.com": "/colorado",
  },
  // its records were first created as "certificate-validation", "dns-A" and "dns-AAAA"
  recordAliasHost: "colorado.johnnyhonda.com",
  // Each region's own stack from before 2026-12-24: a distribution that sends its old names on, with the
  // visitor's saved data (core/infra/legacy-redirect.js). Their data buckets keep the store as it was.
  regions: [
    {
      site: "colorado/north",
      hosts: ["north.coloradoskiatlas.com", "north.colorado.johnnyhonda.com", "north-colorado-bc-atlas.johnnyhonda.com"],
      project: "north-colorado-bc-atlas", stackName: "prod",
      siteBucket: "north-colorado-bc-atlas-site-972624194391", dataBucket: "north-colorado-bc-atlas-data-972624194391",
      recordAliasHost: "north-colorado-bc-atlas.johnnyhonda.com",
    },
    {
      site: "colorado/central",
      hosts: ["central.coloradoskiatlas.com", "central.colorado.johnnyhonda.com", "central-colorado-bc-atlas.johnnyhonda.com"],
      project: "central-colorado-bc-atlas", stackName: "prod",
      siteBucket: "central-colorado-bc-atlas-site-972624194391", dataBucket: "central-colorado-bc-atlas-data-972624194391",
      recordAliasHost: "central-colorado-bc-atlas.johnnyhonda.com",
    },
    {
      site: "colorado/south",
      hosts: ["south.coloradoskiatlas.com", "south.colorado.johnnyhonda.com", "south-colorado-bc-atlas.johnnyhonda.com"],
      project: "south-colorado-bc-atlas", stackName: "prod",
      siteBucket: "south-colorado-bc-atlas-site-972624194391", dataBucket: "south-colorado-bc-atlas-data-972624194391",
      recordAliasHost: "south-colorado-bc-atlas.johnnyhonda.com",
    },
  ],
});
