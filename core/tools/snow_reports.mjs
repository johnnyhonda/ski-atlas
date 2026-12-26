// Check the snow report sources (core/server/snow-reports): fetches each resort's once and prints what it
// read. yarn tool <state>/<region> snow_reports.mjs [resort id ...]
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC, UA } from './site.mjs';
import { REPORTS, readReport } from '../server/snow-reports/index.js';

const resorts = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data/resorts.json'), 'utf8')).resorts
  .filter(r => (r.kind || 'resort') === 'resort');
const only = process.argv.slice(2);
for (const r of resorts) {
  if (only.length && !only.includes(r.id)) continue;
  if (!(r.id in REPORTS)) { console.log(`${r.id.padEnd(22)} MISSING (not in snow-reports)`); continue; }
  if (REPORTS[r.id] === null) { console.log(`${r.id.padEnd(22)} none (nothing to link to)`); continue; }
  if (!REPORTS[r.id].url) { console.log(`${r.id.padEnd(22)} link only: ${REPORTS[r.id].page}`); continue; }
  try {
    const x = await readReport(r.id, { 'User-Agent': UA });
    console.log(`${r.id.padEnd(22)} ${String(x.in24).padStart(4)}"  ${x.label.padEnd(10)} at ${x.at ?? '(not given)'}${x.via ? `  via ${x.via.name}` : ''}`);
  } catch (e) { console.log(`${r.id.padEnd(22)} FAILED ${e.message}`); }
}
