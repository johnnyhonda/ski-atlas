// State ski associations' snow reports: the second source for a resort whose own report can't be read for
// us (its terms, bot protection, a token feed). Each publishes every member's own reported numbers, so the
// figure is still the resort's, passed on by its association; the card says "via" which.

// Colorado Ski Country USA: the JSON its snow report page (coloradoski.com/snow-report/) loads, no key.
// robots.txt on www.coloradoski.com allows all (Crawl-delay 10); snow.coloradoski.com has none (404). Its
// only terms (/terms) are contest rules; no clause on automated access (checked 2026-12-26).
export const CSCUSA = {
  name: 'Colorado Ski Country USA',
  page: 'https://www.coloradoski.com/snow-report/',
  url: 'https://snow.coloradoski.com/view/publicreport-feed',
  terms: 'www.coloradoski.com robots.txt allows all; snow.coloradoski.com has no robots.txt; coloradoski.com/terms are contest rules only, no clause on automated access (checked 2026-12-26)',
};
// one resort's snow_total_24_hour and its `updated` time, found by its title in the feed
export function cscusaReport(json, title) {
  const d = JSON.parse(json);
  const all = [...(d.open_resorts || []), ...(d.closed_resorts || [])];
  const x = all.find(e => e?.resort?.resort_title === title);
  if (!x) throw new Error(`${title} not in the Colorado Ski Country feed`);
  const s = x.snow_report;
  if (s?.snow_total_24_hour == null) throw new Error(`${title}: no 24 hour total in the Colorado Ski Country feed`);
  const in24 = Number(s.snow_total_24_hour);
  if (!Number.isFinite(in24)) throw new Error(`${title}: 24 hour total "${s.snow_total_24_hour}"`);
  // "2026-12-26T05:28:42.142064-07:00": microseconds cut to milliseconds, which every Date reads
  const at = typeof s.updated === 'string' ? s.updated.replace(/(\.\d{3})\d+/, '$1') : null;
  return { in24, label: '24 hr', at: at && Number.isFinite(Date.parse(at)) ? at : null };
}

// Ski Utah: its snow report page (skiutah.com/snowreport), server-rendered, one block per member with its
// own "Updated" time (UTC) and "24 hours" figure. robots.txt disallows only /go/*, /signup and forms. Its
// Terms of Use, Copyright and Privacy Policy say its content may not be copied or republished without
// written permission; no clause on automated access (checked 2026-12-26).
export const SKI_UTAH = {
  name: 'Ski Utah',
  page: 'https://www.skiutah.com/snowreport',
  url: 'https://www.skiutah.com/snowreport',
  terms: 'robots.txt allows /snowreport; terms forbid copying or republishing its content without written permission, no clause on automated access: one figure shown with the link back (checked 2026-12-26)',
};
// one member's block, found by the name in its heading
export function skiUtahReport(html, name) {
  const block = html.replace(/\s+/g, ' ').split('class="snowreport-item').slice(1)
    .find(b => b.match(/snowreport-title">.*?<span>([^<]+)<\/span>/)?.[1].trim() === name);
  if (!block) throw new Error(`${name} not in the Ski Utah snow report`);
  const v = block.match(/24 hours<\/dt> <dd class="snowreport-forecast-value">\s*(\d+(?:\.\d+)?)\s*(?:&rdquo;|”|")/);
  if (!v) throw new Error(`${name}: no 24 hours figure in the Ski Utah snow report`);
  // "2026-12-26 12:54:07.352000+00:00"
  const u = block.match(/Updated <span[^>]*>\s*(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(\.\d+)?\+00:00/);
  return { in24: Number(v[1]), label: '24 hr', at: u ? `${u[1]}T${u[2]}${u[3] ? u[3].slice(0, 4) : ''}Z` : null };
}
