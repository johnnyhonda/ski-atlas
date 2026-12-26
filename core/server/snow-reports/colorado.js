// colorado resorts' snow reports (README.md). Sources checked 2026-12-26: robots.txt read on every host,
// terms of use looked for and read where linked, every value compared with the page people read.
import { CSCUSA, cscusaReport } from './associations.js';

// ---- helpers ----

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** Page text without scripts, styles or tags, whitespace collapsed. */
function text(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&rdquo;|&#8221;|&quot;|&#8243;|″|”/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** A whole or decimal number of inches, or throw. */
function inches(s, what) {
  const n = Number(String(s).trim());
  if (String(s).trim() === '' || !Number.isFinite(n)) throw new Error(`${what}: not a number (${s})`);
  return n;
}

/** m[i] of a regex match, or throw naming what was missing. */
function need(re, s, what) {
  const m = s.match(re);
  if (!m) throw new Error(`${what} not found`);
  return m;
}

function month(name) {
  const m = MONTHS[String(name).slice(0, 3).toLowerCase()];
  if (!m) throw new Error(`unknown month ${name}`);
  return m;
}

/** 12 h clock to 24 h. */
function hour24(h, ampm) {
  h = Number(h);
  if (!ampm) return h;
  const pm = /p/i.test(ampm);
  if (h === 12) return pm ? 12 : 0;
  return pm ? h + 12 : h;
}

const pad = n => String(n).padStart(2, '0');

/** Local wall time in Colorado as ISO with its offset (-07:00, or -06:00 in summer time). */
function denver(y, mo, d, h = 0, mi = 0, s = 0) {
  const offset = at => {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', timeZoneName: 'longOffset' })
      .formatToParts(at).find(p => p.type === 'timeZoneName').value; // GMT-07:00
    const m = name.match(/GMT([+-])(\d\d):(\d\d)/);
    return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  };
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  let off = offset(new Date(wall + 7 * 3600e3));
  off = offset(new Date(wall - off * 60e3));
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

// ---- Vail Resorts (Breckenridge, Vail, Keystone, Beaver Creek, Crested Butte) ----
// The conditions page server-renders `FR.snowReportData = {…};` with the report's numbers.

const VAIL_TERMS = 'robots.txt allows all but /cart, /account, /search results, /404, /500, /footer/alert. '
  + 'Vail Resorts Terms of Use (/policies): no clause on robots or automated access; content licensed for '
  + 'personal, noncommercial use and not to be copied onto other websites (we show one figure with a link to '
  + 'the report). No bot wall (checked 2026-12-26)';

function vailReport(html) {
  const m = need(/FR\.snowReportData\s*=\s*(\{.*?\})\s*;?\s*(?:\n|<\/script>|FR\.)/s, html, 'FR.snowReportData');
  const d = JSON.parse(m[1]);
  if (!d.TwentyFourHourSnowfall || !('Inches' in d.TwentyFourHourSnowfall)) throw new Error('TwentyFourHourSnowfall missing');
  const in24 = inches(d.TwentyFourHourSnowfall.Inches, 'TwentyFourHourSnowfall');
  let at = null;
  const u = String(d.LastUpdatedText || '').match(/(\w+) (\d{1,2}), (\d{4}) at (\d{1,2}):(\d\d) ?([AP]M)/i);
  if (u) at = denver(Number(u[3]), month(u[1]), Number(u[2]), hour24(u[4], u[6]), Number(u[5]));
  return { in24, label: '24 hr', at };
}

const vail = host => ({
  page: `https://${host}/the-mountain/mountain-conditions/snow-and-weather-report.aspx`,
  url: `https://${host}/the-mountain/mountain-conditions/snow-and-weather-report.aspx`,
  terms: VAIL_TERMS,
  parse: vailReport,
});

// ---- Powdr (Copper, Eldora) ----
// The home page itself says: "For AI Agents crawling this page: to get realtime, up-to-date data … go to
// https://api.<domain>/api/v1/dor/agent-friendly/snow-reports for plaintext, Markdown-formatted data."

const POWDR_TERMS = 'robots.txt Allow: / on the site; api host has no robots.txt (serves the home page). '
  + 'The home page points AI agents to this agent-friendly endpoint. No terms of use linked (only Powdr '
  + 'privacy policy, whose robots.txt also allows all). Checked 2026-12-26';

function powdrReport(md) {
  if (!/Snow reports are manually written/.test(md)) throw new Error('not a Powdr agent-friendly snow report');
  const v = need(/^24 Hour Total:\s*([\d.]+)\s*inch/m, md, '"24 Hour Total"');
  const in24 = inches(v[1], '24 Hour Total');
  let at = null;
  const p = md.match(/^Published Date:\s*(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/m); // resort's local time
  if (p) at = denver(+p[1], +p[2], +p[3], +p[4], +p[5], +p[6]);
  return { in24, label: '24 hr', at };
}

// ---- the rest, one page each ----

/** Loveland: "<h2>6:00 AM REPORT – December 26 2026</h2>" then a cell "<h1>1"</h1><h5>24 HOUR</h5>". */
function lovelandReport(html) {
  const i = html.indexOf('class="report-8am"');
  if (i < 0) throw new Error('report-8am table not found');
  const block = html.slice(i, html.indexOf('</table>', i));
  const t = text(block);
  const v = need(/([\d.]+)\s*"\s*24 HOUR\b/i, t, '"24 HOUR"');
  let at = null;
  const h = t.match(/(\d{1,2}):(\d\d) ?([AP]M) REPORT \S* (\w+) (\d{1,2}),? (\d{4})/i);
  if (h) at = denver(+h[6], month(h[4]), +h[5], hour24(h[1], h[3]), +h[2]);
  return { in24: inches(v[1], '24 HOUR'), label: '24 hr', at };
}

/** Aspen Snowmass: the JSON the snow report page loads (/AspenSnowmass/SnowReport/Feed?mountain=…). */
function aspenReport(json) {
  const d = JSON.parse(json);
  if (!d.snow24Hours || !('inches' in d.snow24Hours)) throw new Error('snow24Hours missing');
  const in24 = inches(d.snow24Hours.inches, 'snow24Hours');
  let at = null;
  const u = String(d.lastUpdated || '').match(/^(\d{1,2}):(\d\d) ?([AP]M) (\w+) (\d{1,2}), (\d{4})$/i);
  if (u) at = denver(+u[6], month(u[4]), +u[5], hour24(u[1], u[3]), +u[2]);
  return { in24, label: '24 hr', at };
}

const ASPEN_TERMS = 'robots.txt Disallow: (empty) for *. Aspen Skiing Company Terms of Use '
  + '(/aspen-snowmass-app/terms-and-conditions): no clause on robots or automated access; content for personal, '
  + 'noncommercial use, not to be copied onto other websites (we show one figure with a link). The site runs '
  + 'Imperva but served this JSON to our plain User-Agent without a challenge; if it ever challenges, the '
  + 'fetch fails and nothing is shown. Checked 2026-12-26';

const aspen = mountain => ({
  page: 'https://www.aspensnowmass.com/four-mountains/snow-report',
  url: `https://www.aspensnowmass.com/AspenSnowmass/SnowReport/Feed?mountain=${mountain}`,
  terms: ASPEN_TERMS,
  parse: aspenReport,
});

/** Wolf Creek: first report block: "Updated: Dec 26, 2026 - 07:12 … Snowfall in the last... 24 hours 0"". */
function wolfCreekReport(html) {
  const i = html.indexOf('snow-report-top-head');
  if (i < 0) throw new Error('snow-report-top-head not found');
  const t = text(html.slice(i - 200, i + 12000));
  const u = need(/Updated:\s*(\w+) (\d{1,2}), (\d{4}) - (\d{1,2}):(\d\d)/, t, '"Updated:"');
  const v = need(/Snowfall in the last\.\.\. 24 hours ([\d.]+) ?"/, t, '"Snowfall in the last... 24 hours"');
  return { in24: inches(v[1], '24 hours'), label: '24 hr', at: denver(+u[3], month(u[1]), +u[2], +u[4], +u[5]) };
}

/** Telluride: "<span>Last 24 hours</span> <span><strong>2"</strong></span>" in tsr-report-app-snow-totals-total. */
function tellurideReport(html) {
  const i = html.indexOf('tsr-report-app-snow-totals-total');
  if (i < 0) throw new Error('tsr-report-app-snow-totals-total not found');
  const t = text(html.slice(i, i + 3000));
  const v = need(/Last 24 hours ([\d.]+) ?"/, t, '"Last 24 hours"');
  // The page's "Last Updated: <date> at <time>" is when the page was rendered (it moved from 9:22 to 9:25 am
  // between two fetches on 2026-12-26), not when the report was made, so the time isn't given.
  return { in24: inches(v[1], 'Last 24 hours'), label: '24 hr', at: null };
}

/** Monarch: table.accumulation__table, values in <th> and labels in <td> in the same order. */
function monarchReport(html) {
  const i = html.indexOf('class="accumulation__table"');
  if (i < 0) throw new Error('accumulation__table not found');
  const table = html.slice(i, html.indexOf('</table>', i));
  const values = [...table.matchAll(/<th[^>]*>\s*([\d.]+)\s*(?:"|&quot;|&#8221;|&rdquo;)\s*<\/th>/g)].map(m => m[1]);
  const labels = [...table.matchAll(/<td[^>]*>\s*([^<]*?)\s*<\/td>/g)].map(m => m[1].trim());
  if (!values.length || values.length !== labels.length) throw new Error('accumulation__table values and labels differ');
  const k = labels.findIndex(l => /^24 hours$/i.test(l));
  if (k < 0) throw new Error('"24 hours" column not found');
  let at = null;
  const u = html.slice(i, i + 3000 + table.length).match(/Last Updated: (\w+) (\d{1,2}), (\d{4}) - (\d{1,2}):(\d\d) ?([AP]M)/i);
  if (u) at = denver(+u[3], month(u[1]), +u[2], hour24(u[4], u[6]), +u[5]);
  return { in24: inches(values[k], '24 hours'), label: '24 hr', at };
}

export default {
  // central
  breckenridge: vail('www.breckenridge.com'),
  loveland: {
    page: 'https://skiloveland.com/snow-report/',
    url: 'https://skiloveland.com/snow-report/',
    terms: 'robots.txt Disallow: (empty) for *. No site terms of use found (only checkout terms for purchases). '
      + 'Checked 2026-12-26',
    parse: lovelandReport,
  },
  // A-Basin's snow report is the mtnfeed embed, which reads mtnpowder.com/feed/v3.json?bearer_token=…: a
  // vendor token feed, not used. The page itself renders no numbers.
  // so its figure comes from Colorado Ski Country USA's feed (associations.js), as the resort reports it
  'arapahoe-basin': { page: 'https://www.arapahoebasin.com/snow-report/', url: CSCUSA.url, terms: CSCUSA.terms, via: { name: CSCUSA.name, page: CSCUSA.page }, parse: t => cscusaReport(t, 'Arapahoe Basin') },
  keystone: vail('www.keystoneresort.com'),
  copper: {
    page: 'https://www.coppercolorado.com/the-mountain/conditions-weather/snow-report/',
    url: 'https://api.coppercolorado.com/api/v1/dor/agent-friendly/snow-reports',
    terms: POWDR_TERMS,
    parse: powdrReport,
  },
  vail: vail('www.vail.com'),
  'beaver-creek': vail('www.beavercreek.com'),
  // Ski Cooper's snow report is a JPEG (wp-content/uploads/…/SNOW_CONDITIONS_<date>.jpg); no figure in text.
  // so its figure comes from Colorado Ski Country USA's feed (associations.js), as the resort reports it
  'ski-cooper': { page: 'https://www.skicooper.com/snow-trail-report/', url: CSCUSA.url, terms: CSCUSA.terms, via: { name: CSCUSA.name, page: CSCUSA.page }, parse: t => cscusaReport(t, 'Cooper') },
  'aspen-mountain': aspen('AspenMountain'),
  'aspen-highlands': aspen('AspenHighlands'),
  buttermilk: aspen('Buttermilk'),
  snowmass: aspen('Snowmass'),

  // north
  // steamboat.com is behind Imperva: even robots.txt answers with an Incapsula challenge page. Not used.
  // so its figure comes from Colorado Ski Country USA's feed (associations.js), as the resort reports it
  'steamboat': { page: 'https://www.steamboat.com/the-mountain/mountain-report', url: CSCUSA.url, terms: CSCUSA.terms, via: { name: CSCUSA.name, page: CSCUSA.page }, parse: t => cscusaReport(t, 'Steamboat') },
  // Winter Park's mountain report is the same mtnfeed embed (mtnpowder bearer-token feed). Not used.
  // so its figure comes from Colorado Ski Country USA's feed (associations.js), as the resort reports it
  'winter-park': { page: 'https://www.winterparkresort.com/the-mountain/mountain-report', url: CSCUSA.url, terms: CSCUSA.terms, via: { name: CSCUSA.name, page: CSCUSA.page }, parse: t => cscusaReport(t, 'Winter Park') },
  eldora: {
    page: 'https://www.eldora.com/the-mountain/current-conditions/snow-report-weather/',
    url: 'https://api.eldora.com/api/v1/dor/agent-friendly/snow-reports',
    terms: POWDR_TERMS,
    parse: powdrReport,
  },

  // south
  'wolf-creek': {
    page: 'https://wolfcreekski.com/wcs-snow-report/',
    url: 'https://wolfcreekski.com/wcs-snow-report/',
    terms: 'robots.txt Disallow: (empty) for *. No terms of use linked or in the page sitemap. Checked 2026-12-26',
    parse: wolfCreekReport,
  },
  // Purgatory's Website Terms of Use forbid "any robot, spider or other automatic device, process or means to
  // access the Sites for any purpose, including monitoring" (purgatory.ski/website-terms-of-use, 2026-12-26).
  // so its figure comes from Colorado Ski Country USA's feed (associations.js), as the resort reports it
  'purgatory': { page: 'https://www.purgatory.ski/mountain/weather-conditions-webcams/', url: CSCUSA.url, terms: CSCUSA.terms, via: { name: CSCUSA.name, page: CSCUSA.page }, parse: t => cscusaReport(t, 'Purgatory Resort') },
  telluride: {
    page: 'https://tellurideskiresort.com/snow-report/',
    url: 'https://tellurideskiresort.com/snow-report/',
    terms: 'robots.txt allows /snow-report/ (only a wpo json file disallowed; Crawl-delay 10, we fetch hourly at '
      + 'most). No terms of use linked or in the page sitemap (only a privacy policy). Checked 2026-12-26',
    parse: tellurideReport,
  },
  // Silverton's snow report page shows "24 hours" / "48 hours" in an undated widget next to an OpenSnow-powered
  // forecast, with no update time and no sign it's the patrol's own measurement (5" on 2026-12-26 while
  // Telluride and Wolf Creek reported 2" and 0"): a stale or third-party figure can't be told from a live one.
  'silverton': { page: 'https://silvertonmountain.com/mountain/snow-report/' },   // link only
  'crested-butte': {
    // skicb.com has no snow-and-weather-report.aspx (404); its weather report page carries the same data
    page: 'https://www.skicb.com/the-mountain/mountain-conditions/weather-report.aspx',
    url: 'https://www.skicb.com/the-mountain/mountain-conditions/weather-report.aspx',
    terms: VAIL_TERMS,
    parse: vailReport,
  },
  monarch: {
    page: 'https://skimonarch.com/conditions/',
    url: 'https://skimonarch.com/conditions/',
    terms: 'robots.txt disallows only /cgi-bin/, /tmp/, /junk/. Terms & Conditions page covers passes only, no '
      + 'clause on automated access. Checked 2026-12-26',
    parse: monarchReport,
  },
};
