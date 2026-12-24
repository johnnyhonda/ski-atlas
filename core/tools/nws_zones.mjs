// Each forecast point's NWS zones, for its alerts: the public forecast zone and county the point lies in
// (api.weather.gov/points/<lat>,<lon>: forecastZone and county), written into data/resorts.json as
// "nwsZones" beside each point's "nws". The server then asks for a whole region's alerts in one request
// (alerts/active?zone=...) instead of one per point (core/server/index.js regionAlerts). Run once when a
// region is set up or a point is added or moved; a point without nwsZones gets its alerts on its own.
//
// Run:  yarn tool <region> nws_zones.mjs
//
// resorts.json is laid out by hand, so lines are added or replaced in place rather than rewritten.

import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC, UA } from './site.mjs';

const file = path.join(PUBLIC, 'data', 'resorts.json');
let text = fs.readFileSync(file, 'utf8');
const { resorts } = JSON.parse(text);
const today = new Date().toISOString().slice(0, 10);

const zoneOf = url => {
  const id = String(url || '').split('/').pop();
  if (!/^[A-Z]{2}[ZC]\d{3}$/.test(id)) throw new Error(`not an NWS zone: ${url}`);
  return id;
};

const found = [];
for (const r of resorts) {
  const res = await fetch(`https://api.weather.gov/points/${r.point.lat},${r.point.lon}`, { headers: { 'User-Agent': UA, Accept: 'application/geo+json' } });
  if (!res.ok) throw new Error(`${r.id}: ${res.status} from api.weather.gov`);
  const p = (await res.json()).properties;
  const grid = `${p.gridId}/${p.gridX},${p.gridY}`;
  if (grid !== r.nws) console.warn(`${r.id}: its NWS grid is now ${grid}, resorts.json says ${r.nws}`);
  found.push([zoneOf(p.forecastZone), zoneOf(p.county)]);
  console.log(`${r.id}: ${found.at(-1).join(', ')}`);
  await new Promise(ok => setTimeout(ok, 500));   // gently: one lookup at a time
}

// each point's "nws" line, in order, gets an "nwsZones" line after it (an old one is replaced)
// (the points' lines are the last ones: the sources' "nws" note comes first)
const lines = text.split('\n');
const at = lines.flatMap((l, n) => /^\s*"nws": "[^"]*",\s*$/.test(l) ? [n] : []).slice(-resorts.length);
if (at.length !== resorts.length) throw new Error(`found ${at.length} "nws" lines for ${resorts.length} points: add "nwsZones" by hand`);
at.reverse().forEach((n, k) => {
  const line = `${lines[n].match(/^\s*/)[0]}"nwsZones": ${JSON.stringify(found[resorts.length - 1 - k])},`;
  if (/^\s*"nwsZones":/.test(lines[n + 1] || '')) lines[n + 1] = line; else lines.splice(n + 1, 0, line);
});
text = lines.join('\n');
// and the sources say where they came from
const note = `    "nwsZones": "api.weather.gov/points/<lat>,<lon> forecastZone and county (yarn tool <region> nws_zones.mjs), read ${today}",`;
text = /\n\s*"nwsZones": "api\.weather[^\n]*/.test(text)
  ? text.replace(/\n\s*"nwsZones": "api\.weather[^\n]*/, `\n${note}`)
  : text.replace(/(\n\s{4}"nws": "[^\n]*)/, `$1\n${note}`);

const check = JSON.parse(text);
check.resorts.forEach((r, k) => { if (JSON.stringify(r.nwsZones) !== JSON.stringify(found[k])) throw new Error(`${r.id}: nwsZones not written`); });
fs.writeFileSync(file, text);
console.log(`wrote ${file}`);
