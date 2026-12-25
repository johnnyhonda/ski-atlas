// Each page of a region has a link preview of its own (Open Graph / Twitter card): a description of what
// that page shows, written from the region's config, and an image, img/og-<page>.jpg, made by
// tools/og_image.py (yarn setup-region) with the page's name over the region's map. The region's map sheet
// keeps img/og.jpg and the region's own description.
import type { RegionConfig } from "../config.ts";

export interface PagePreview {
  /** the page's file, without .html, and its image: img/og-<page>.jpg */
  page: "forecast" | "resorts" | "backcountry" | "scorecard";
  /** the page's name, as in its <title> */
  title: string;
  /** the image's line under the name */
  subtitle: string;
  /** the description: the page's <meta name="description">, og:description and twitter:description */
  description: string;
}

const list = (s: string) => s.split(" · ").join(", ");

export function pagePreviews(region: Pick<RegionConfig, "name" | "home" | "forecast">, avalancheCenterName: string): PagePreview[] {
  const all = list(region.home.resorts), bc = list(region.home.backcountry), primary = region.forecast.point.name;
  return [
    {
      page: "forecast", title: "Snow Forecast", subtitle: region.home.resorts,
      description: `Snow forecast for the next 15 days at ${all}: day and night, hour by hour, the weather models side by side, webcams and what has already fallen.`,
    },
    {
      page: "resorts", title: "Snowfall", subtitle: region.home.resorts,
      description: `The next 15 days of snow at ${all}, side by side, each over its mountains in shaded relief, with what fell before today.`,
    },
    {
      page: "backcountry", title: "Backcountry", subtitle: region.home.backcountry,
      description: `Backcountry map of ${bc}: ski tours, how far avalanches typically run and how far in a big event, and the ${avalancheCenterName}'s forecast zones.`,
    },
    {
      page: "scorecard", title: "Forecast Accuracy", subtitle: `${primary}: each day's forecast against what fell`,
      description: `How well the snow forecasts for ${primary} have done: each day's forecast checked against the snow that fell.`,
    },
  ];
}
