// The brand's domain: one CloudFront distribution, one Lambda and one data bucket serve every atlas and
// region on it (core/infra/domain-site.ts), so adding either is config and data only.
// Deploys are local only (there is no CI): the AWS profile below on the owner's machine, Pulumi's token
// from the git-ignored .env, so a clone can build and run every site but can't publish one.
import { defineDomain } from "./core/config.ts";

export default defineDomain({
  domain: "skieratlas.com",
  name: "Skier Atlas",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain maps for skiers, region by region.",
  aliases: ["www.skieratlas.com"],
  repo: "https://github.com/johnnyhonda/ski-atlas",
  atlases: ["colorado"],
  // Each source is asked once per forecast point on this schedule, however many people visit.
  // `yarn budget` totals the requests per day for every point on the domain.
  schedule: {
    forecastsEveryH: 1,
    // Open-Meteo makes its ensembles every 6 hours, so asking more often gets the same runs
    ensemblesEveryH: 6,
    // SNOTEL's readings shown are daily
    snotelEveryH: 3,
    // the job's requests in flight at once, across every region (about 1 s each: ~4 a second at most)
    atOnce: 4,
  },
  aws: {
    profile: "johnnyhonda",
    accountId: "972624194391",
    region: "us-east-1",
    zones: { "skieratlas.com": "Z10251023D85L9GZ6E86C", "coloradoskiatlas.com": "Z0034574QVE49BWFL3U0", "johnnyhonda.com": "Z3VAJESJZY4D01" },
    // The stack, project and site bucket keep the names they were created with as Colorado's landing
    // page, so the distribution that owns the domain carries on
    project: "colorado-bc-atlas",
    stackName: "prod",
    siteBucket: "colorado-bc-atlas-site-972624194391",
    dataBucket: "skieratlas-data-972624194391",
    functionName: "skieratlas-api",
    // the account's limit is 1,000, shared with other sites
    maxConcurrency: 50,
  },
});
