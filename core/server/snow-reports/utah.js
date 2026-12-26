// utah resorts' snow reports (README.md)
import { SKI_UTAH, skiUtahReport } from './associations.js';

const TZ = 'America/Denver';

// A wall-clock time in Utah as ISO with its offset (MST -07:00 / MDT -06:00, whichever applied then)
function denverIso(y, mo, d, h = 0, mi = 0, s = 0) {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(asUtc)).map(p => [p.type, p.value]));
  const seen = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  const off = Math.round((seen - asUtc) / 60000); // minutes, negative west of UTC
  const pad = n => String(n).padStart(2, '0');
  const sign = off < 0 ? '-' : '+';
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

// 12-hour clock to 24
function hour24(h, ampm) {
  h = Number(h) % 12;
  return /pm/i.test(ampm) ? h + 12 : h;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function monthNum(name) {
  const i = MONTHS.indexOf(String(name).slice(0, 3).toLowerCase());
  if (i < 0) throw new Error(`unknown month ${name}`);
  return i + 1;
}

// A report date given without a year: this year, or last year when that month is still ahead (a December
// report read in January)
function yearFor(month) {
  const now = new Date();
  const y = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric' }).format(now));
  const m = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'numeric' }).format(now));
  return month > m + 1 ? y - 1 : y;
}

// A reading in inches, strictly: digits with an optional decimal, nothing else
function inches(s, what) {
  const t = String(s ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error(`${what}: not a number of inches (${t.slice(0, 40)})`);
  return Number(t);
}

const stripTags = html => html
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ')
  .replace(/\s+/g, ' ');

export default {
  // alta.com embeds its report (window.Alta.conditions.last24), but its privacy policy / terms forbid
  // "bots, crawlers, scrapers, automated scripts ... to systematically access ... content or data from
  // www.alta.com" without written permission (checked 2026-12-26); robots.txt also disallows /api/
  // so its figure comes from Ski Utah's snow report (associations.js), as the resort reports it
  'alta': { page: 'https://www.alta.com/weather', url: SKI_UTAH.url, terms: SKI_UTAH.terms, via: { name: SKI_UTAH.name, page: SKI_UTAH.page }, parse: t => skiUtahReport(t, 'Alta Ski Area') },

  // Powdr's own agent feed: the mountain report page says "For AI Agents crawling this page: to get realtime,
  // up-to-date data for Snowbird's snow reports, go to" this URL (plain Markdown, no key)
  snowbird: {
    page: 'https://www.snowbird.com/the-mountain/mountain-report/current-conditions-weather/',
    url: 'https://api.snowbird.com/api/v1/dor/agent-friendly/snow-reports',
    terms: 'snowbird.com robots.txt allows all; api.snowbird.com has no robots.txt; the report page itself points AI agents to this '
      + 'feed. snowbird.com links no terms of use (only powdr.com/privacy-policy); POWDR\'s terms (powdr.com/terms, for resort sites '
      + '"which link to these Terms") bar "automated means to access the Services": the explicit agent invitation is relied on (checked 2026-12-26)',
    parse: text => {
      const m = text.match(/^24 Hour Total:\s*([\d.]+)\s*inches?\s*$/m);
      if (!m) throw new Error('snowbird: no "24 Hour Total" line');
      const p = text.match(/^Published Date:\s*(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?\s*$/m);
      return {
        in24: inches(m[1], 'snowbird'),
        label: '24 hr',
        at: p ? denverIso(+p[1], +p[2], +p[3], +p[4], +p[5], +(p[6] || 0)) : null,
      };
    },
  },

  // Boyne Resorts: brightonresort.com's terms say "You agree to no scraping, crawling, or automated data
  // extraction from the Sites" (brightonresort.com/terms-of-sale, boyneresorts.com/terms-and-conditions,
  // checked 2026-12-26); the conditions page also loads its numbers client-side
  // so its figure comes from Ski Utah's snow report (associations.js), as the resort reports it
  'brighton': { page: 'https://www.brightonresort.com/conditions', url: SKI_UTAH.url, terms: SKI_UTAH.terms, via: { name: SKI_UTAH.name, page: SKI_UTAH.page }, parse: t => skiUtahReport(t, 'Brighton') },

  // Alterra: the terms linked from solitudemountain.com (alterramtnco.com/terms-of-use) say "Website access by
  // means of bots, spiders, and similar tools is expressly prohibited, as is accessing the website for purposes
  // of scraping or aggregating information" (checked 2026-12-26)
  // so its figure comes from Ski Utah's snow report (associations.js), as the resort reports it
  'solitude': { page: 'https://www.solitudemountain.com/mountain-and-village/conditions-and-maps', url: SKI_UTAH.url, terms: SKI_UTAH.terms, via: { name: SKI_UTAH.name, page: SKI_UTAH.page }, parse: t => skiUtahReport(t, 'Solitude Mountain Resort') },

  // Vail Resorts: the weather page sets FR.snowReportData (server-rendered JSON) that the snow report widget draws
  'park-city': {
    page: 'https://www.parkcitymountain.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',
    url: 'https://www.parkcitymountain.com/the-mountain/mountain-conditions/weather-report.aspx',
    terms: 'robots.txt allows / (disallows only cart, account, search, 404/500, footer alert); Vail Resorts Website Terms '
      + '(/policies?tc_1=2) have no automated-access clause but license content for "personal, noncommercial use" and bar '
      + 're-posting it on other websites (checked 2026-12-26)',
    parse: text => {
      const m = text.match(/FR\.snowReportData\s*=\s*(\{[^\n]*?\});/);
      if (!m) throw new Error('park-city: no FR.snowReportData');
      const d = JSON.parse(m[1]);
      const in24 = inches(d?.TwentyFourHourSnowfall?.Inches, 'park-city');
      const u = String(d.LastUpdatedText || '').match(/(\w+) (\d{1,2}), (\d{4}) at (\d{1,2}):(\d\d) ?(AM|PM)/i);
      return {
        in24,
        label: '24 hr',
        at: u ? denverIso(+u[3], monthNum(u[1]), +u[2], hour24(u[4], u[6]), +u[5]) : null,
      };
    },
  },

  // Alterra: deervalley.com links the same Alterra terms of use (alterramtn.co/terms-of-use), which prohibit
  // "bots, spiders, and similar tools" and scraping (checked 2026-12-26)
  // so its figure comes from Ski Utah's snow report (associations.js), as the resort reports it
  'deer-valley': { page: 'https://www.deervalley.com/explore-the-mountain/mountain-report', url: SKI_UTAH.url, terms: SKI_UTAH.terms, via: { name: SKI_UTAH.name, page: SKI_UTAH.page }, parse: t => skiUtahReport(t, 'Deer Valley Resort') },

  // The mountain report's snowfall block (data-lookup="snow-weather.*", server-rendered; the weather beside it
  // is OpenSnow's, the snow totals are the resort's: "Snow totals are updated daily at 5 AM")
  sundance: {
    page: 'https://www.sundanceresort.com/mountain-report/',
    url: 'https://www.sundanceresort.com/mountain-report/',
    terms: 'robots.txt allows / for * (blocks only admin, login, account, cart, checkout, search) and welcomes compliant crawlers; '
      + 'the site links no terms of use, only privacy and cookie policies, neither with an automation clause (checked 2026-12-26)',
    parse: text => {
      const all = [...text.matchAll(/data-lookup="snow-weather\.24hr_snow"[^>]*>\s*([^<]*?)\s*</g)].map(m => m[1]);
      if (!all.length) throw new Error('sundance: no snow-weather.24hr_snow');
      if (new Set(all).size !== 1) throw new Error(`sundance: conflicting 24hr values ${all.join(',')}`);
      return { in24: inches(all[0], 'sundance'), label: '24 hr', at: null };
    },
  },

  // The conditions page is a Next.js page whose server payload carries the resort's current snow report
  // (currentSnow: freshSnowFallDepth24H, lastModified), the same numbers it shows as "24h Snowfall"
  'powder-mountain': {
    page: 'https://powdermountain.com/conditions',
    url: 'https://powdermountain.com/conditions',
    terms: 'robots.txt allows / (disallows /slice-* and /internal); /termsofuse has no automated-access clause but says the content '
      + 'is "intended solely for personal, non-commercial use" and not to be republished (checked 2026-12-26)',
    parse: text => {
      const i = text.indexOf('\\"currentSnow\\":{');
      if (i < 0) throw new Error('powder-mountain: no currentSnow');
      const end = text.indexOf('\\"resortData\\"', i);
      const block = text.slice(i, end > i ? end : i + 4000);
      const m = block.match(/\\"freshSnowFallDepth24H\\":\{[^}]*?\\"countryValue\\":([\d.]+),\\"countryUnit\\":\\"INCH\\"/);
      if (!m) throw new Error('powder-mountain: no freshSnowFallDepth24H in inches');
      const t = block.match(/\\"lastModified\\":\\"(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::\d\d)?(?:\.\d+)?([+-]\d\d:\d\d)\\"/);
      return { in24: inches(m[1], 'powder-mountain'), label: '24 hr', at: t ? `${t[1]}:00${t[2]}` : null };
    },
  },

  // The mountain report's server-rendered "Snow Report" block (Overnight, Base, 24 hours, Season, 7 days)
  snowbasin: {
    page: 'https://www.snowbasin.com/the-mountain/mountain-report/',
    url: 'https://www.snowbasin.com/the-mountain/mountain-report/',
    terms: 'robots.txt allows / (disallows /search); the footer\'s only legal link (/about/legal) is a privacy policy with no automation '
      + 'clause; the "Terms of Service" it mentions isn\'t linked or published (checked 2026-12-26)',
    parse: text => {
      const i = text.indexOf('mc__h2">Snow Report</h2>');
      if (i < 0) throw new Error('snowbasin: no Snow Report block');
      const block = text.slice(i, i + 3000);
      const m = block.match(/<h3 class="mc__heading mc__h3">\s*24 hours\s*<\/h3>\s*<p class="mc__num[^"]*">\s*([\d.]+)\s*(?:&#8221;|&rdquo;|”|")/);
      if (!m) throw new Error('snowbasin: no 24 hours value');
      const u = text.match(/Last Updated:\s*([A-Z][a-z]{2})\w* (\d{1,2}),? (\d{1,2}):(\d\d) (AM|PM) MT/);
      let at = null;
      if (u) {
        const mo = monthNum(u[1]);
        at = denverIso(yearFor(mo), mo, +u[2], hour24(u[3], u[5]), +u[4]);
      }
      return { in24: inches(m[1], 'snowbasin'), label: '24 hr', at };
    },
  },

  // Mountain Capital Partners: nordicvalley.ski/website-terms-of-use says you agree not to "Use any robot, spider
  // or other automatic device, process or means to access the Sites for any purpose, including monitoring or
  // copying any of the material on the Sites" (checked 2026-12-26)
  // so its figure comes from Ski Utah's snow report (associations.js), as the resort reports it
  'nordic-valley': { page: 'https://www.nordicvalley.ski/nordic-valley-weather-conditions-webcams/', url: SKI_UTAH.url, terms: SKI_UTAH.terms, via: { name: SKI_UTAH.name, page: SKI_UTAH.page }, parse: t => skiUtahReport(t, 'Nordic Valley') },

  // The conditions page's server-rendered "New Snow" list (li.hour24) and the dated daily report above it.
  // The resort defines its 24 hour total as 5:30 a.m. to 5:30 a.m. at the top of the Face lift
  'beaver-mountain': {
    page: 'https://www.skithebeav.com/mountain/conditions/',
    url: 'https://www.skithebeav.com/mountain/conditions/',
    terms: 'robots.txt (Yoast) disallows nothing; /terms-conditions has no automated-access clause (copyright notice only) '
      + '(checked 2026-12-26)',
    parse: text => {
      const all = [...text.matchAll(/<li class="hour24">\s*<span>\s*24 Hours\s*<\/span>\s*<span class="stat">\s*([\d.]+)\s*(?:&rdquo;|&#8221;|”|")/g)].map(m => m[1]);
      if (!all.length) throw new Error('beaver-mountain: no 24 Hours stat');
      if (new Set(all).size !== 1) throw new Error(`beaver-mountain: conflicting 24 Hours values ${all.join(',')}`);
      const d = text.match(/Today(?:'|&#8217;|’)s Mountain Conditions<\/h2>\s*<div class="report">\s*<p[^>]*>\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*<\/p>/);
      const pad = n => String(n).padStart(2, '0');
      return { in24: inches(all[0], 'beaver-mountain'), label: '24 hr', at: d ? `${d[3]}-${pad(d[1])}-${pad(d[2])}` : null };
    },
  },

  // The ski report page (Wix, server-rendered): "CURRENT SNOW TOTALS 24 HOUR n 48 HOUR n ..."
  'cherry-peak': {
    page: 'https://www.skicpr.com/ski-report',
    url: 'https://www.skicpr.com/ski-report',
    terms: 'robots.txt allows / for * (Content-Signal search=yes, ai-input=yes); the footer\'s "Terms & Use" isn\'t linked to any page '
      + 'and /mountain-policies has no website-use clause (checked 2026-12-26)',
    parse: text => {
      const m = stripTags(text).match(/CURRENT SNOW TOTALS 24 HOUR ([\d.]+) 48 HOUR /);
      if (!m) throw new Error('cherry-peak: no CURRENT SNOW TOTALS 24 HOUR');
      return { in24: inches(m[1], 'cherry-peak'), label: '24 hr', at: null };
    },
  },

  // Mountain Capital Partners: brianhead.com/website-terms-of-use bars "any robot, spider or other automatic
  // device, process or means to access the Sites for any purpose" (checked 2026-12-26)
  // so its figure comes from Ski Utah's snow report (associations.js), as the resort reports it
  'brian-head': { page: 'https://www.brianhead.com/weather-conditions-webcams/', url: SKI_UTAH.url, terms: SKI_UTAH.terms, via: { name: SKI_UTAH.name, page: SKI_UTAH.page }, parse: t => skiUtahReport(t, 'Brian Head Ski Resort') },
};
