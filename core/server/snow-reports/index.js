// Every resort's snow report source (README.md here): one file per state, merged by resort id. Ids are
// unique across the domain (resorts.json), so a region's server looks up only its own.
import colorado from './colorado.js';
import utah from './utah.js';
import wyoming from './wyoming.js';
import montana from './montana.js';

/** A resort's entry: a source the server reads (url, terms, parse), or a link only ({ page, label? }: the
 *  resort's report can't be read for us, so the card links to it), or null (no report at all).
 * @type {Record<string, { page: string, label?: string, url?: string, terms?: string, via?: { name: string, page: string }, headers?: Record<string, string>, parse?: (text: string) => { in24: number, label?: string, at?: string | null } } | null>} */
export const REPORTS = { ...colorado, ...utah, ...wyoming, ...montana };

// A source's reading, checked: a whole number of inches no more than a big storm's (a page that changed shape
// and now gives a season total or a depth isn't shown)
const MAX_IN24 = 60;

// One source serves several resorts (a state association's report): its text is kept a few minutes in this
// instance, so a region's points made together ask it once
const TEXT_KEEP_MS = 10 * 60e3;
const TEXTS = new Map();
function fetchText(src, ua, ms) {
  const hit = TEXTS.get(src.url);
  if (hit && Date.now() - hit.at < TEXT_KEEP_MS) return hit.text;
  const text = fetch(src.url, { headers: { ...ua, ...(src.headers || {}) }, signal: AbortSignal.timeout(ms), redirect: 'follow' })
    .then(res => { if (!res.ok) throw new Error(`${res.status} from ${new URL(src.url).host}`); return res.text(); });
  TEXTS.set(src.url, { at: Date.now(), text });
  text.catch(() => TEXTS.delete(src.url));
  return text;
}

/**
 * Fetch and read one resort's report. Returns { in24, label, at, page } or throws.
 * @param {string} id
 * @param {Record<string, string>} ua  the User-Agent header
 */
export async function readReport(id, ua, ms = 10000) {
  const src = REPORTS[id];
  if (!src?.url || !src.parse) throw new Error(`no snow report source for ${id}`);
  const got = src.parse(await fetchText(src, ua, ms));
  const in24 = Number(got?.in24);
  if (!Number.isFinite(in24) || in24 < 0 || in24 > MAX_IN24) throw new Error(`${id}: unreadable 24 h snowfall (${got?.in24})`);
  return { in24: Math.round(in24 * 2) / 2, label: got.label || '24 hr', at: got.at || null, page: src.page, ...(src.via ? { via: src.via } : {}) };
}

// What a resort's card links to (the build puts it in each region's config, SiteConfig.reportLinks): its
// own report page, labelled 'Snow report' unless the entry says otherwise ('Conditions' where the resort
// has no snow report as such)
export const reportLinks = ids => Object.fromEntries(ids.filter(id => REPORTS[id]?.page)
  .map(id => [id, { page: REPORTS[id].page, label: REPORTS[id].label || 'Snow report' }]));
