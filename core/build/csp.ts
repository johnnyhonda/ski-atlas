// The Content Security Policy each built page carries, as a <meta> tag at the top of its <head>: scripts
// only from the site itself and the page's own inline scripts (by hash, so injected script can't run),
// data requests only to the site and the public sources a page asks itself (forecast-data.js, the map),
// nothing embedded as a plugin, no other base address or form target. Images, frames and media may
// come from any https host: resort cams, YouTube and Instagram embeds come from many hosts, and each new
// region brings more. A tag per page rather than one header for the domain: each region's inline script
// differs (it carries the region's storage names), and one header listing them all would outgrow
// CloudFront's limit as regions are added. Framing by other sites is refused by CloudFront's security
// headers (X-Frame-Options), since a tag can't say frame-ancestors.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

// Hosts a page fetches from itself: Open-Meteo, the NWS and SNOTEL when the site's data file can't be had
// (forecast-data.js), and the map's USGS topo tiles and AWS terrain tiles (app.js, dem.js)
export const CONNECT = [
  "https://api.open-meteo.com", "https://previous-runs-api.open-meteo.com", "https://ensemble-api.open-meteo.com",
  "https://api.weather.gov", "https://wcc.sc.egov.usda.gov",
  "https://basemap.nationalmap.gov", "https://s3.amazonaws.com",
];

const INLINE = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;

/** The policy for a page whose inline scripts are `inline` */
export function policy(inline: string[]): string {
  const hashes = [...new Set(inline.map(s => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`))];
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(" ")}`.trim(),
    // style attributes are set throughout the pages' own markup and scripts
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self'",
    `connect-src 'self' ${CONNECT.join(" ")}`,
    // the map library starts its workers from blob: addresses
    "worker-src 'self' blob:",
    "frame-src https:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

/** Put the policy into every .html file under `dir` (a site's built folder) */
export function addCsp(dir: string): number {
  let n = 0;
  for (const rel of fs.readdirSync(dir, { recursive: true }) as string[]) {
    if (!rel.endsWith(".html")) continue;
    const file = path.join(dir, rel);
    const html = fs.readFileSync(file, "utf8");
    if (html.includes('http-equiv="Content-Security-Policy"')) continue;
    const inline = [...html.matchAll(INLINE)].map(m => m[1]);
    const tag = `<meta http-equiv="Content-Security-Policy" content="${policy(inline)}">`;
    if (!/<head[^>]*>/i.test(html)) throw new Error(`${file}: no <head> for the security policy`);
    fs.writeFileSync(file, html.replace(/<head[^>]*>/i, h => `${h}\n  ${tag}`));
    n++;
  }
  return n;
}
