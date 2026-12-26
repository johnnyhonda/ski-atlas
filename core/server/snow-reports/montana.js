// montana resorts' snow reports (README.md)
import { snoCountry, snoCountryReport } from './associations.js';
const SNOCOUNTRY_MONTANA = snoCountry('montana');

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DENVER = 'America/Denver';

// A reading in inches, strictly: digits only (a blank or a dash throws)
function inches(v, what) {
  const s = String(v ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`${what}: not a number (${JSON.stringify(s)})`);
  return Number(s);
}

function month(name) {
  const m = MONTHS[String(name).slice(0, 3).toLowerCase()];
  if (!m) throw new Error(`unknown month ${name}`);
  return m;
}

// The UTC offset of a time zone at an instant, in minutes (e.g. -420 for MST)
function offsetAt(ms, tz) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })
    .formatToParts(new Date(ms)).find(p => p.type === 'timeZoneName').value; // "GMT-07:00"
  const m = name.match(/GMT([+-])(\d\d):(\d\d)/);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

const pad = n => String(n).padStart(2, '0');

// A local wall-clock time in a zone, as ISO with that zone's offset
function zoned(y, mo, d, h, mi, tz = DENVER) {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const off = offsetAt(asUtc - offsetAt(asUtc, tz) * 60000, tz);
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:00${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

// 12-hour clock to 24-hour
function hour24(h, ampm) {
  h = Number(h) % 12;
  return /^p/i.test(ampm) ? h + 12 : h;
}

// The "BEGIN POLLING" comment some resorts' report pages carry: key|value|~ key|value|~ …
function polling(text) {
  const m = text.match(/<!--\s*BEGIN POLLING([\s\S]*?)(?:--\s*)?END POLLING\s*-->/);
  if (!m) throw new Error('no BEGIN POLLING block');
  /** @type {Record<string, string>} */
  const out = {};
  for (const part of m[1].split('|~')) {
    const i = part.indexOf('|');
    if (i > 0) out[part.slice(0, i).replace(/^[\s-]+/, '').trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export default {
  // Summit "Past 24 Hours" from the page's own JSON-LD (schema.org additionalProperty); time from the report's
  // "Saturday, Dec. 26, 2026: 6:30 a.m. report" line, else the WebPage dateModified
  whitefish: {
    page: 'https://skiwhitefish.com/snowreport/',
    url: 'https://skiwhitefish.com/snowreport/',
    terms: 'robots.txt empty (allows all); /policies has no automation or scraping clause (checked 2026-12-26)',
    parse: text => {
      const nodes = [];
      for (const m of text.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
        try { const j = JSON.parse(m[1]); nodes.push(...(j['@graph'] || [j])); } catch { /* not ours */ }
      }
      const props = nodes.flatMap(n => (n['@type'] === 'SkiResort' && n.additionalProperty) || []);
      const p = props.find(x => x.name === 'Summit Past 24 Hours Snowfall');
      if (!p || p.unitText !== 'inches') throw new Error('no Summit Past 24 Hours Snowfall in JSON-LD');
      const in24 = inches(p.value, 'summit 24 h');
      let at = null;
      const sum = props.find(x => x.name === 'Snow Report Summary')?.value || '';
      const t = sum.match(/^\w+, (\w{3})\w*\.? (\d{1,2}), (\d{4}): (\d{1,2}):(\d\d) ([ap])\.?m\./i);
      if (t) at = zoned(+t[3], month(t[1]), +t[2], hour24(t[4], t[6]), +t[5]);
      else at = nodes.find(n => n['@type'] === 'WebPage' && n.dateModified)?.dateModified || null;
      return { in24, label: '24 hr', at };
    },
  },

  // The JSON the mountain report page loads (/wp-json/blacktail/v1/mountain-report), no key
  blacktail: {
    page: 'https://adventure.blacktailmountain.com/mountain-report/',
    url: 'https://adventure.blacktailmountain.com/wp-json/blacktail/v1/mountain-report',
    terms: 'robots.txt (Yoast) disallows nothing on blacktailmountain.com or adventure.blacktailmountain.com; no terms of use on the site, /mountain-policies/ has no automation clause (checked 2026-12-26)',
    parse: text => {
      const d = JSON.parse(text);
      if (d.success !== true || !d.conditions) throw new Error(`feed not live (${d.status || 'no conditions'})`);
      const c = d.conditions;
      const in24 = inches(c.snow24, 'snow24');
      let at = null;
      const t = String(c.lastUpdated || '').match(/^(\d{4})-(\d\d)-(\d\d) (\d{1,2}):(\d\d) ([AP])M M[SD]T$/i);
      if (t) at = zoned(+t[1], +t[2], +t[3], hour24(t[4], t[6]), +t[5]);
      else if (/^\d{4}-\d\d-\d\d$/.test(c.reportDate || '')) at = c.reportDate;
      return { in24, label: '24 hr', at };
    },
  },

  // The site (Weebly) has no snow report: a snow phone and a link to the Sawmill Gulch SNOTEL station only
  // so the card links to its site
  turner: { page: 'https://www.skiturner.com', label: 'Resort site' },   // link only

  // The site's report comes from a published Google Sheet the page itself reads (gviz CSV, no key); docs.google.com
  // robots.txt allows /spreadsheet*
  'teton-pass-ski-area': {
    page: 'https://www.skitetonmt.com/conditions.html',
    url: 'https://docs.google.com/spreadsheets/d/1x8f2LL9k01VHr23APeh3HG9oYsixS-Uhd9AGHBETJoI/gviz/tq?tqx=out:csv&headers=1&sheet=Today',
    terms: 'skitetonmt.com robots.txt allows /; no terms of use on the site; the sheet ID is in the site\'s own /assets/js/config.js and docs.google.com robots.txt allows /spreadsheet (checked 2026-12-26)',
    parse: text => {
      /** @type {Record<string, string>} */
      const kv = {};
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^"([^"]*)","((?:[^"]|"")*)"/);
        if (m) kv[m[1].trim()] = m[2].replace(/""/g, '"').trim();
      }
      if (!('new_snow_24' in kv)) throw new Error('no new_snow_24 row');
      const in24 = inches(kv.new_snow_24, 'new_snow_24');
      // "Dec 26, 5:27 a.m." (no year: the latest such date not in the future)
      let at = null;
      const t = (kv.last_updated || '').match(/^(\w{3})\w*\.? (\d{1,2}),? (\d{1,2}):(\d\d) ?([ap])\.?m\.?$/i);
      if (t) {
        const now = new Date();
        let y = now.getUTCFullYear();
        at = zoned(y, month(t[1]), +t[2], hour24(t[3], t[5]), +t[4]);
        if (Date.parse(at) > now.getTime() + 2 * 86400000) at = zoned(--y, month(t[1]), +t[2], hour24(t[3], t[5]), +t[4]);
      }
      return { in24, label: '24 hr', at };
    },
  },

  // The report page's "BEGIN POLLING" block (24hourtotal, lastupdated "Saturday Dec 26, 2026 04:45 AM")
  'montana-snowbowl': {
    page: 'https://montanasnowbowl.com/report.php',
    url: 'https://montanasnowbowl.com/report.php',
    terms: 'robots.txt disallows only /cgi-bin, /wp-* and similar admin paths (and Yandex, Baidu); no terms of use on the site (checked 2026-12-26)',
    parse: text => {
      const p = polling(text);
      if (!('24hourtotal' in p)) throw new Error('no 24hourtotal');
      const in24 = inches(p['24hourtotal'], '24hourtotal');
      let at = null;
      const t = (p.lastupdated || '').match(/^\w+ (\w{3})\w* (\d{1,2}), (\d{4}) (\d{1,2}):(\d\d) ([AP])M$/i);
      if (t) at = zoned(+t[3], month(t[1]), +t[2], hour24(t[4], t[6]), +t[5]);
      return { in24, label: '24 hr', at };
    },
  },

  // Server-rendered "New Snow, 24 hours" row (the headline "NEW SNOW" figure is since lifts closed)
  discovery: {
    page: 'https://www.skidiscovery.com/snow-report/',
    url: 'https://www.skidiscovery.com/snow-report/',
    terms: 'robots.txt: User-agent * with Crawl-delay 30 and no Disallow (hourly fetch is within it); no terms of use linked on the site (checked 2026-12-26)',
    parse: text => {
      const m = text.match(/<p>\s*New Snow, 24 hours\s*<\/p>\s*<p class="little-text inch">\s*([^<]*?)\s*<\/p>/);
      if (!m) throw new Error('no "New Snow, 24 hours" row');
      const in24 = inches(m[1], '24 hours');
      let at = null;
      const t = text.match(/Updated: (\w+) (\d{1,2}), (\d{4}) at (\d{1,2}):(\d\d) ?([ap])m/i);
      if (t) at = zoned(+t[3], month(t[1]), +t[2], hour24(t[4], t[6]), +t[5]);
      return { in24, label: '24 hr', at };
    },
  },

  // The report page reads fine from home, but losttrail.com refuses the server's requests from AWS (403,
  // 2026-12-26): a refusal, not something to work around
  // so its figure comes from SnoCountry's Montana list (associations.js), on days it gives a 24 hour total
  'lost-trail': { page: 'https://losttrail.com/snow-report/', url: SNOCOUNTRY_MONTANA.url, terms: SNOCOUNTRY_MONTANA.terms, via: { name: SNOCOUNTRY_MONTANA.name, page: SNOCOUNTRY_MONTANA.page }, parse: t => snoCountryReport(t, 'Lost Trail Ski Area') },

  // Summit 24 h from the report page's "BEGIN POLLING" block; the report is timed in Pacific time
  // ("Last updated: December 26, 2026 at 5:40 AM, PST")
  'lookout-pass': {
    page: 'https://skilookout.com/snow-report/',
    url: 'https://skilookout.com/snow-report/',
    terms: 'robots.txt disallows only /wp-admin/; no terms of use on the site, /mountain-policies/ has no automation clause (checked 2026-12-26)',
    parse: text => {
      const p = polling(text);
      if (!('24hourtotal' in p)) throw new Error('no 24hourtotal');
      const in24 = inches(p['24hourtotal'], '24hourtotal');
      let at = null;
      const t = text.match(/Last updated: (\w+) (\d{1,2}), (\d{4}) at (\d{1,2}):(\d\d) ([AP])M, P[SD]T/i);
      if (t) at = zoned(+t[3], month(t[1]), +t[2], hour24(t[4], t[6]), +t[5], 'America/Los_Angeles');
      return { in24, label: '24 hr', at };
    },
  },

  // /terms-of-use forbids accessing the site "through automated or non-human means, whether through a bot, script,
  // or otherwise" and any scraper (checked 2026-12-26)
  // so its figure comes from SnoCountry's Montana list (associations.js), on days it gives a 24 hour total
  'great-divide': { page: 'https://www.skigd.com/weather-and-conditions', url: SNOCOUNTRY_MONTANA.url, terms: SNOCOUNTRY_MONTANA.terms, via: { name: SNOCOUNTRY_MONTANA.name, page: SNOCOUNTRY_MONTANA.page }, parse: t => snoCountryReport(t, 'Great Divide Ski Area') },

  // Boyne's /policies/terms-and-conditions: "You agree to no scraping, crawling, or automated data extraction from
  // the Sites" (checked 2026-12-26)
  // so its figure comes from SnoCountry's Montana list (associations.js), on days it gives a 24 hour total
  'big-sky': { page: 'https://www.bigskyresort.com/current-conditions', url: SNOCOUNTRY_MONTANA.url, terms: SNOCOUNTRY_MONTANA.terms, via: { name: SNOCOUNTRY_MONTANA.name, page: SNOCOUNTRY_MONTANA.page }, parse: t => snoCountryReport(t, 'Big Sky Resort') },

  // /terms-of-use forbids accessing the site "through automated or non-human means, whether through a bot, script
  // or otherwise" and any scraper (checked 2026-12-26)
  // so its figure comes from SnoCountry's Montana list (associations.js), on days it gives a 24 hour total
  'bridger-bowl': { page: 'https://bridgerbowl.com/weather/snow-report', url: SNOCOUNTRY_MONTANA.url, terms: SNOCOUNTRY_MONTANA.terms, via: { name: SNOCOUNTRY_MONTANA.name, page: SNOCOUNTRY_MONTANA.page }, parse: t => snoCountryReport(t, 'Bridger Bowl') },

  // Server-rendered table (rl-snow-report plugin): Base and Mid-Mountain rows; Mid-Mountain (the higher one) 24 Hr.
  // The page gives only the report date ("Daily Report for: Sat, December 26, 2026"; totals updated at 6 AM)
  'red-lodge': {
    page: 'https://www.redlodgemountain.com/mountain/snow-report/',
    url: 'https://www.redlodgemountain.com/mountain/snow-report/',
    terms: 'robots.txt disallows nothing (Crawl-delay 10); /terms-conditions/ has no automation or scraping clause (checked 2026-12-26)',
    parse: text => {
      const i = text.indexOf('<div class="sr-head">Mid-Mountain</div>');
      if (i < 0) throw new Error('no Mid-Mountain row');
      const row = text.slice(i, i + 3000).split(/class="area-wrapper|id="weather-wrapper"/)[0];
      const m = row.match(/class="snow-24-hr[^"]*">\s*<div class="24-hour-snow-total[^"]*">[\s\S]*?<\/div>\s*([^<&]*?)\s*(?:&#8243;|″|")\s*<\/div>/);
      if (!m) throw new Error('no Mid-Mountain 24 Hr value');
      const in24 = inches(m[1], 'Mid-Mountain 24 Hr');
      let at = null;
      const t = text.match(/Daily Report for:<\/strong>\s*\w+, (\w+) (\d{1,2}), (\d{4})/);
      if (t) at = `${t[3]}-${pad(month(t[1]))}-${pad(t[2])}`;
      return { in24, label: '24 hr', at };
    },
  },

  // The page's report is drawn by a script from Firestore with a Google API key in the URL (a token feed), and
  // the script host's robots.txt asks everyone but Google/Bing to stay out of everything but the scripts
  // (checked 2026-12-26; the page itself answered 200 this time)
  // so its figure comes from SnoCountry's Montana list (associations.js), on days it gives a 24 hour total
  'showdown': { page: 'https://www.showdownmontana.com/snow-report', url: SNOCOUNTRY_MONTANA.url, terms: SNOCOUNTRY_MONTANA.terms, via: { name: SNOCOUNTRY_MONTANA.name, page: SNOCOUNTRY_MONTANA.page }, parse: t => snoCountryReport(t, 'Showdown Montana') },
};
