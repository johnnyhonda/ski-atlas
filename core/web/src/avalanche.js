// Avalanche data for the backcountry map: the avalanche center's danger at a forecast point (today's from
// the data file fc/avalanche.json, a past day's or a missing one from the server's /api/avalanche, both
// read from avalanche.org's public API) and the weather red flags.
import { siteFile } from '../../forecast/forecast-data.js';

// North American Public Avalanche Danger Scale: names and colours (avalanche.org)
export const DANGER = [
  null,
  { name: 'Low', color: '#50b848', ink: '#0b1a06' },
  { name: 'Moderate', color: '#fff200', ink: '#1d1a00' },
  { name: 'Considerable', color: '#f7941e', ink: '#1f1000' },
  { name: 'High', color: '#ed1c24', ink: '#fff' },
  { name: 'Extreme', color: '#231f20', ink: '#fff', border: '#ed1c24' },
];

// Red-flag thresholds, each with its source
export const FLAGS = {
  newSnowIn: 12,      // avalanche.org, "Loading / Loading Rate": a foot of new snow in 24 hours
  waterIn: 1,         // avalanche.org, same page: an inch of snow water equivalent in 24 hours
  windMph: 15,        // Avalanche Canada glossary, "wind transport": 25–40 km/h builds wind slabs best
};

const AVY_SAVED_H = 72;   // a saved copy older than this isn't shown
// pt: { id, lat, lon } (a forecast point from data/resorts.json)
const avyKey = (pt, asOf) => `avy-co1-${pt.id}${asOf || ''}`;
export async function fetchAvalanche(pt, asOf) {
  const key = avyKey(pt, asOf);
  try {
    const c = JSON.parse(localStorage.getItem(key));
    if (c && Date.now() - c.at < 30 * 60e3) return c.data;
  } catch { /* storage unavailable */ }
  const data = (!asOf && (await todaysFile())?.points?.[pt.id]) || await fromApi(pt, asOf);
  if (data.error) throw new Error(data.error);
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch { /* quota */ }
  return data;
}
// Every point's rating for today, one file for the page (server/index.js avalancheFile)
let todays = null;
const todaysFile = () => (todays ||= siteFile('avalanche').then(f => { if (!f) todays = null; return f; }));
async function fromApi(pt, asOf) {
  const r = await fetch(`api/avalanche?lat=${pt.lat}&lon=${pt.lon}${asOf ? `&asOf=${asOf}` : ''}`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${r.status} from the avalanche feed`);
  return r.json();
}
// The last copy fetchAvalanche saved (up to AVY_SAVED_H old), marked with when: drawn at once, and kept
// when there's no signal to fetch a new one
export function savedAvalanche(pt, asOf) {
  try {
    const c = JSON.parse(localStorage.getItem(avyKey(pt, asOf)));
    if (c?.data && Date.now() - c.at < AVY_SAVED_H * 3600e3) return { ...c.data, savedAt: c.at };
  } catch { /* storage unavailable */ }
  return null;
}
// Past the end of the day it was issued for (avalanche.org's end_date, UTC)
export const avyExpired = a => !!a?.zone?.end && Date.now() > Date.parse(/[Z+]|-\d\d:\d\d$/.test(a.zone.end.slice(10)) ? a.zone.end : a.zone.end + 'Z');

// Wind blowing FROM `deg` loads the slopes facing the same way it blows TO (the lee side)
function leeAspects(deg) {
  if (deg == null) return [];
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const to = (deg + 180) % 360;
  const i = Math.round(to / 45) % 8;
  return [names[(i + 7) % 8], names[i], names[(i + 1) % 8]];
}

// A SNOTEL's daily series → [{date, depth, gain, water}]
export function snotelDaily(snotel) {
  const d = snotel?.[0]?.data;
  if (!d) return [];
  const series = code => Object.fromEntries((d.find(e => e.stationElement.elementCode === code)?.values || []).map(v => [v.date.slice(0, 10), v.value]));
  const D = series('SNWD'), P = series('PREC'), T = series('TOBS');
  const dates = Object.keys(D).sort();
  return dates.slice(1).map((dt, i) => {
    const prev = dates[i];
    const dd = D[dt] != null && D[prev] != null ? D[dt] - D[prev] : null;
    const pw = P[dt] != null && P[prev] != null ? P[dt] - P[prev] : null;
    return { date: dt, depth: D[dt], gain: dd != null && dd > 0 ? dd : 0, change: dd, water: pw != null && pw >= 0 && pw < 6 ? pw : null, temp: T[dt] };
  });
}

export { leeAspects };
