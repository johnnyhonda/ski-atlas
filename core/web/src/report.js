// The resort's own reported snowfall, as the Snowfall cards (rcard.js) and the forecast page show it. No DOM
// here, so the tests load it as it is.
import { localKey } from '../../forecast/forecast-data.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shortDate = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// The resort's own reported snowfall (its forecast file's `reported`, core/server/snow-reports): the
// inches and label as the resort gives them, and the day when the report isn't today's. None when the
// report is more than REPORT_MAX_DAYS old (a resort that stopped updating) or has no reading.
const REPORT_MAX_DAYS = 2;
export function reportOf(x, tz) {
  const rep = x?.raw?.data?.reported ?? x?.data?.reported;
  if (rep?.in24 == null) return null;
  const when = rep.at || rep.seen;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(when) ? when : localKey(new Date(when), tz).slice(0, 10);
  const today = localKey(new Date(), tz).slice(0, 10);
  const days = Math.round((Date.parse(today) - Date.parse(date)) / 864e5);
  if (!(days >= 0 && days <= REPORT_MAX_DAYS)) return null;
  const time = rep.at && !/^\d{4}-\d{2}-\d{2}$/.test(rep.at) ? new Date(rep.at).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }) : '';
  const label = String(rep.label || '24 hr');
  return {
    in24: rep.in24, label, page: rep.page, days, time,
    day: days ? shortDate(date) : '',
    note: `Reported by the resort${rep.at ? `, ${days ? shortDate(date) : 'today'}${time ? ` at ${time}` : ''}` : ''}: ${rep.in24}" new snow (${label}). Read from its snow report${rep.seen ? ` at ${new Date(rep.seen).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' })}` : ''}.`,
  };
}
// as a pill: `6" reported · 24 hr`, with the day when it isn't today's
export function reportPill(rep) {
  if (!rep) return '';
  return `<span class="pill rep${rep.in24 > 0 ? ' fresh' : ''}" tabindex="0" title="${esc(rep.note)}" data-tip="${esc(rep.note)}">${rep.in24}" reported · ${esc(rep.label)}${rep.day ? ` · ${esc(rep.day)}` : ''}</span>`;
}
