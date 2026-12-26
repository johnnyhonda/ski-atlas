// wyoming resorts' snow reports (README.md)
import { snoCountry, snoCountryReport } from './associations.js';
const SNOCOUNTRY_WYOMING = snoCountry('wyoming');

// A CSV document into rows of cells (quotes and doubled quotes handled), for Google Sheets' CSV output
function csvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// A whole number of inches written as `8"`, `8”` or `8` (nothing else)
function inches(s, what) {
  const m = String(s ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*(?:"|”|in\.?)?$/);
  if (!m) throw new Error(`${what}: not an inch value (${JSON.stringify(s)})`);
  return Number(m[1]);
}

export default {
  // The mountain-report page is a Nuxt shell that fills its numbers from this JSON (its own middleware,
  // baseURL https://jacksonhole-prod.zaneray.com/api, getSnowData() -> /snow.json; no key). Tram summit
  // (Rendezvous Mountain) is the figure the page and the daily report lead with; mid-mountain is lower.
  'jackson-hole': {
    page: 'https://www.jacksonhole.com/mountain-report',
    url: 'https://jacksonhole-prod.zaneray.com/api/snow.json',
    terms: 'robots.txt (www.jacksonhole.com and jacksonhole-prod.zaneray.com, same file) disallows only /email, /employee, /header etc., not /api or /mountain-report; /terms-and-conditions has no clause against automated access (it contemplates "accessing or using the Services in any manner (whether automated or otherwise)") but restricts copying/redistributing Content and framing; we show one number and link to the page (checked 2026-12-26)',
    parse: text => {
      const j = JSON.parse(text);
      const v = j?.snow?.tramSummit?.newSnowLast24H;
      if (!v || v.unit !== 'INCH' || v.value == null) throw new Error('jackson-hole: no snow.tramSummit.newSnowLast24H in inches');
      const m = String(j.lastModified || '').match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?([+-]\d{2}:\d{2})$/);
      return { in24: inches(v.value, 'jackson-hole'), label: '24 hr', at: m ? m[1] + m[2] : null };
    },
  },

  // Server-rendered Drupal page: "Full Snow Report / Updated Daily at 7:00am" with Overnight, 24 HR, 48 HR.
  // The page gives no date for the snow numbers (its "Current snapshot" time is the weather), so at is null.
  'grand-targhee': {
    page: 'https://www.grandtarghee.com/mountain/reports-hours/mountain-report',
    url: 'https://www.grandtarghee.com/mountain/reports-hours/mountain-report',
    terms: 'robots.txt disallows /core/, /profiles/, /admin/, /search/, /user/* etc., not /mountain/; /policies/terms-conditions has no clause against automated access but forbids copying/republishing material from the site; we show one number and link to the page (checked 2026-12-26)',
    parse: text => {
      const block = text.match(/<h2 id="mountain-report-snow-heading">Full Snow Report<\/h2>([\s\S]*?)<\/dl>/);
      if (!block) throw new Error('grand-targhee: no Full Snow Report block');
      const m = block[1].match(/<dt[^>]*>\s*24 HR\s*<\/dt>\s*<dd[^>]*>\s*([^<]*?)\s*<\/dd>/);
      if (!m) throw new Error('grand-targhee: no 24 HR figure');
      return { in24: inches(m[1], 'grand-targhee'), label: '24 hr', at: null };
    },
  },

  // snowkingmountain.com answers automated requests with a Cloudflare "Just a moment..." challenge (403),
  // re-checked once 2026-12-26 with the ski-atlas User-Agent; we don't get around bot protection.
  // so its figure comes from SnoCountry's Wyoming list (associations.js), on days it gives a 24 hour total
  'snow-king': { page: 'https://snowkingmountain.com/mountain/conditions/', url: SNOCOUNTRY_WYOMING.url, terms: SNOCOUNTRY_WYOMING.terms, via: { name: SNOCOUNTRY_WYOMING.name, page: SNOCOUNTRY_WYOMING.page }, parse: t => snoCountryReport(t, 'Snow King Mountain Resort') },

  // whitepineresort.com/play ("View Full Snow Report") only embeds SnoCountry's page
  // (snocountry.com/snow-report/wyoming/white-pine-resort/?embed=true): an aggregator, not the resort's own
  // report, and the site itself publishes no snowfall figure (checked 2026-12-26).
  // so its figure comes from SnoCountry's Wyoming list (associations.js), on days it gives a 24 hour total
  'white-pine': { page: 'https://www.whitepineresort.com/play', url: SNOCOUNTRY_WYOMING.url, terms: SNOCOUNTRY_WYOMING.terms, via: { name: SNOCOUNTRY_WYOMING.name, page: SNOCOUNTRY_WYOMING.page }, parse: t => snoCountryReport(t, 'White Pine Resort') },

  // pinecreekskiresort.com (Wix) publishes no snow report: /weather has only webcams and an iXnay weather
  // station, and no page gives a snowfall figure (checked 2026-12-26).
  'pine-creek': { page: 'https://www.pinecreekskiresort.com/weather', label: 'Conditions' },   // link only

  // snowyrangeski.com/snow-report/ shows only an OnTheSnow widget (aggregator, ruled out) plus a webcam and the
  // road report; the resort publishes no figure of its own (checked 2026-12-26).
  // so its figure comes from SnoCountry's Wyoming list (associations.js), on days it gives a 24 hour total
  'snowy-range': { page: 'https://snowyrangeski.com/snow-report/', url: SNOCOUNTRY_WYOMING.url, terms: SNOCOUNTRY_WYOMING.terms, via: { name: SNOCOUNTRY_WYOMING.name, page: SNOCOUNTRY_WYOMING.page }, parse: t => snoCountryReport(t, 'Snowy Range Ski Area') },

  // The "Daily Report" link on skiantelopebutte.com/weather-reports is the resort's own published Google Sheet
  // ("Antelope Butte Lift-Trail-Snow-Grooming Report"). Its pubhtml view draws the grid with script, so we read
  // the same sheet's CSV output (redirects to googleusercontent.com, which has no robots.txt). "Report Time" has
  // no am/pm, so at is the report's date only.
  'antelope-butte': {
    page: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vR7k-4mexab07MXUV05ExN4fjlSv-JGV_TspTa3Vj_AUJz-hAuW5fR04ZSJcj4r9Xs0pzt0KaYSl55o/pubhtml?gid=0&single=true',
    url: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vR7k-4mexab07MXUV05ExN4fjlSv-JGV_TspTa3Vj_AUJz-hAuW5fR04ZSJcj4r9Xs0pzt0KaYSl55o/pub?gid=0&single=true&output=csv',
    terms: 'docs.google.com robots.txt allows /spreadsheet*; the sheet is published to the web by the resort and linked as "Daily Report" from skiantelopebutte.com/weather-reports (that site\'s robots.txt allows the page; no terms page found) (checked 2026-12-26)',
    parse: text => {
      const rows = csvRows(text).map(r => r.map(c => c.trim()));
      if (!/SNOW/i.test(rows[0]?.[0] || '') || !/REPORT/i.test(rows[0]?.[0] || '')) throw new Error('antelope-butte: not the snow report sheet');
      const row = label => rows.find(r => r[0].toLowerCase() === label);
      const r24 = row('last 24 hours');
      if (!r24) throw new Error('antelope-butte: no "Last 24 hours" row');
      const date = row('date:')?.[1]?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      const at = date ? `${date[3]}-${date[1].padStart(2, '0')}-${date[2].padStart(2, '0')}` : null;
      return { in24: inches(r24[1], 'antelope-butte'), label: '24 hr', at };
    },
  },

  // visitmeadowlark.com/conditions shows only the NWS forecast for the lodge; neither it nor /mountain gives a
  // reported snowfall (checked 2026-12-26).
  // so its figure comes from SnoCountry's Wyoming list (associations.js), on days it gives a 24 hour total
  'meadowlark': { page: 'https://visitmeadowlark.com/conditions', label: 'Conditions', url: SNOCOUNTRY_WYOMING.url, terms: SNOCOUNTRY_WYOMING.terms, via: { name: SNOCOUNTRY_WYOMING.name, page: SNOCOUNTRY_WYOMING.page }, parse: t => snoCountryReport(t, 'Meadowlark Ski Lodge') },

  // Hogadon's page on casperwy.gov has hours, webcams and an ArcGIS trail-status dashboard (runs open/groomed
  // only); no reported snowfall anywhere on the city's site (checked 2026-12-26).
  // so its figure comes from SnoCountry's Wyoming list (associations.js), on days it gives a 24 hour total
  'hogadon': { page: 'https://www.casperwy.gov/explore/hogadon_basin_ski_area/index.php', label: 'Conditions', url: SNOCOUNTRY_WYOMING.url, terms: SNOCOUNTRY_WYOMING.terms, via: { name: SNOCOUNTRY_WYOMING.name, page: SNOCOUNTRY_WYOMING.page }, parse: t => snoCountryReport(t, 'Hogadon Basin Ski Area') },
};
