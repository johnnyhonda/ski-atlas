// Every resort's snow report source (README.md here): one file per state, merged by resort id. Ids are
// unique across the domain (resorts.json), so a region's server looks up only its own.
import colorado from './colorado.js';
import utah from './utah.js';
import wyoming from './wyoming.js';
import montana from './montana.js';

/** @type {Record<string, { page: string, url: string, terms: string, headers?: Record<string, string>, parse: (text: string) => { in24: number, label?: string, at?: string | null } } | null>} */
export const REPORTS = { ...colorado, ...utah, ...wyoming, ...montana };

// A source's reading, checked: a whole number of inches no more than a big storm's (a page that changed shape
// and now gives a season total or a depth isn't shown)
const MAX_IN24 = 60;

/**
 * Fetch and read one resort's report. Returns { in24, label, at, page } or throws.
 * @param {string} id
 * @param {Record<string, string>} ua  the User-Agent header
 */
export async function readReport(id, ua, ms = 10000) {
  const src = REPORTS[id];
  if (!src) throw new Error(`no snow report source for ${id}`);
  const res = await fetch(src.url, { headers: { ...ua, ...(src.headers || {}) }, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(src.url).host}`);
  const got = src.parse(await res.text());
  const in24 = Number(got?.in24);
  if (!Number.isFinite(in24) || in24 < 0 || in24 > MAX_IN24) throw new Error(`${id}: unreadable 24 h snowfall (${got?.in24})`);
  return { in24: Math.round(in24 * 2) / 2, label: got.label || '24 hr', at: got.at || null, page: src.page };
}
