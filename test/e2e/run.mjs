// End-to-end check of a built site against a recording.
//
//   node test/e2e/run.mjs record  <base-url> <recording-dir> <out-dir> <pages.json>
//   node test/e2e/run.mjs replay  <base-url> <recording-dir> <out-dir> <pages.json>
//   node test/e2e/run.mjs compare <out-dir-a> <out-dir-b>
//
// record visits every page of pages.json against live data and saves each response that isn't one of
// the site's own static files (its /api answers, map tiles, cameras, fonts) plus the clock at the start.
// replay visits the same pages with that clock and serves those responses from the recording; any
// request missing from it fails loudly. Each visit leaves a screenshot and the page's visible text.
// compare reports, per page, the share of pixels that differ and any change in the text.
import fs from 'node:fs';
import path from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { Recording, launch, openPage, settle } from './browser.mjs';

const [mode, ...args] = process.argv.slice(2);

// The map, if the page has one: the app's own handle (atlasMap) or, in the original classic-script
// build, its global `map`; wait until its tiles are in and nothing is moving
async function waitForMap(page) {
  await page.waitForFunction(() => {
    const m = globalThis.atlasMap || (typeof map !== 'undefined' ? map : null);   // eslint-disable-line no-undef
    return !m || (m.loaded() && m.areTilesLoaded() && !m.isMoving());
  }, { timeout: 30000, polling: 250 }).catch(() => {});
  await new Promise(r => setTimeout(r, 1000));
}

async function visit(mode, base, recDir, outDir, pagesFile) {
  const pages = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));
  const rec = new Recording(recDir);
  if (mode === 'record') rec.clock ??= Date.now();
  if (!rec.clock) throw new Error(`no recording in ${recDir}`);
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launch();
  const sizes = pages.sizes || [[390, 844], [1280, 800]];
  const themes = pages.themes || ['paper', 'dark'];
  try {
    for (const p of pages.pages) for (const theme of themes) for (const [width, height] of sizes) {
      const name = `${p.name}-${theme}-${width}`;
      const page = await openPage(browser, { base, clock: rec.clock, theme, width, height, rec, mode });
      const errors = [];
      page.on('pageerror', e => errors.push(String(e.message || e)));
      await page.goto(new URL(p.path, base).href, { waitUntil: 'load', timeout: 60000 });
      await settle(page, p.wait ?? 1500);
      for (const step of p.steps || []) {
        if (step.click) await page.click(step.click).catch(e => errors.push(`click ${step.click}: ${e.message}`));
        await settle(page, step.wait ?? 800);
      }
      if (p.map) {
        // the map canvas draws tiles in whatever order they arrive, so it is compared loosely (name.map.png);
        // everything over it (controls, sheets, menus) is compared strictly with the canvas hidden
        await waitForMap(page);
        await page.screenshot({ path: path.join(outDir, `${name}.map.png`) });
        await page.addStyleTag({ content: '.maplibregl-canvas{visibility:hidden!important}' });
        await new Promise(r => setTimeout(r, 300));
      }
      await page.screenshot({ path: path.join(outDir, `${name}.png`) });
      const text = await page.evaluate(() => document.body.innerText);
      fs.writeFileSync(path.join(outDir, `${name}.txt`), text);
      fs.writeFileSync(path.join(outDir, `${name}.errors.json`), JSON.stringify(errors, null, 1));
      if (errors.length) console.log(`  ${name}: page errors: ${errors.join(' | ').slice(0, 300)}`);
      await page.close();
      console.log(`${mode} ${name}`);
    }
  } finally {
    await browser.close();
    if (mode === 'record') rec.save();
  }
  if (rec.misses.length) {
    const unique = [...new Set(rec.misses)];
    fs.writeFileSync(path.join(outDir, 'misses.json'), JSON.stringify(unique, null, 1));
    console.log(`${unique.length} requests were not in the recording (${path.join(outDir, 'misses.json')})`);
  }
}

function compare(a, b) {
  let worst = 0, failed = 0;
  const report = [];
  for (const f of fs.readdirSync(a).filter(f => f.endsWith('.png') && !f.endsWith('.diff.png')).sort()) {
    const name = f.slice(0, -4);
    const loose = name.endsWith('.map');   // the map canvas itself: tile order varies run to run
    if (!fs.existsSync(path.join(b, f))) { report.push(`${name}: missing in ${b}`); failed++; continue; }
    const A = PNG.sync.read(fs.readFileSync(path.join(a, f)));
    const B = PNG.sync.read(fs.readFileSync(path.join(b, f)));
    let ratio = 1;
    if (A.width === B.width && A.height === B.height) {
      const diff = new PNG({ width: A.width, height: A.height });
      const n = pixelmatch(A.data, B.data, diff.data, A.width, A.height, { threshold: 0.1 });
      ratio = n / (A.width * A.height);
      if (n) fs.writeFileSync(path.join(b, `${name}.diff.png`), PNG.sync.write(diff));
    }
    const txt = name.replace(/\.map$/, '');
    const ta = fs.readFileSync(path.join(a, `${txt}.txt`), 'utf8');
    const tb = fs.readFileSync(path.join(b, `${txt}.txt`), 'utf8');
    const textSame = ta === tb;
    if (!loose) worst = Math.max(worst, ratio);
    const limit = loose ? 0.12 : 0.002;
    const line = `${name}: ${(ratio * 100).toFixed(3)}% pixels differ${textSame ? '' : ', TEXT DIFFERS'}${loose ? ' (map canvas, limit 12%)' : ''}`;
    if (ratio > 0 || !textSame) report.push(line);
    if (!textSame || ratio > limit) failed++;
  }
  console.log(report.length ? report.join('\n') : 'identical');
  console.log(`worst ${(worst * 100).toFixed(3)}% outside the map canvas, ${failed} screenshot(s) over the limit (any text change, over 0.2% of pixels, or over 12% of the map canvas)`);
  process.exitCode = failed ? 1 : 0;
}

if (mode === 'compare') compare(...args);
else if (mode === 'record' || mode === 'replay') await visit(mode, ...args);
else { console.error('usage: run.mjs record|replay <base> <recording> <out> <pages.json> | compare <a> <b>'); process.exit(2); }
