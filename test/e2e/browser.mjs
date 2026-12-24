// Shared puppeteer plumbing for the end-to-end checks: a page with a fixed clock, the theme preset,
// no service worker, and every network request outside the site's own static files either recorded
// (record mode) or answered from a recording (replay mode), so two builds can be compared on the
// same data.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

export const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export const launch = () => puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-rasterization', '--font-render-hinting=none'],
});

// Requests a page makes to its own server for static files are served by the site under test; every
// other request (its /api and /photo, and all other hosts) belongs to the recording.
const isStatic = (u, base) => u.origin === base.origin && !u.pathname.startsWith('/api/') && !u.pathname.startsWith('/photo/');

// Recording key: same-origin paths without the host, so a recording made against one port or host
// replays against another
export function keyOf(url, base) {
  const u = new URL(url);
  const k = u.origin === base.origin ? `SITE${u.pathname}${u.search}` : `${u.origin}${u.pathname}${u.search}`;
  return createHash('sha1').update(k).digest('hex');
}

export class Recording {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'index.json');
    this.index = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : { entries: {} };
    this.misses = [];
  }
  get clock() { return this.index.clock; }
  set clock(t) { this.index.clock = t; }
  has(key) { return !!this.index.entries[key]; }
  put(key, url, status, headers, body) {
    fs.mkdirSync(path.join(this.dir, 'bodies'), { recursive: true });
    fs.writeFileSync(path.join(this.dir, 'bodies', key), body);
    this.index.entries[key] = { url, status, headers: { 'content-type': headers['content-type'] || 'application/octet-stream' } };
  }
  get(key) {
    const e = this.index.entries[key];
    if (!e) return null;
    return { ...e, body: fs.readFileSync(path.join(this.dir, 'bodies', key)) };
  }
  save() { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.index, null, 1)); }
}

// A page for `base` with the clock pinned (advancing from `clock`), the theme preset and no service worker.
export async function openPage(browser, { base, clock, theme, width, height, rec, mode }) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument((clock, theme) => {
    const offset = clock - Date.now();
    const RealDate = Date;
    class FixedDate extends RealDate {
      constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); }
      static now() { return RealDate.now() + offset; }
    }
    globalThis.Date = FixedDate;
    try { localStorage.setItem('nca.look', theme); } catch {}
    document.cookie = `nca_look=${theme}; path=/`;
  }, clock, theme);
  await page.setRequestInterception(true);
  const b = new URL(base);
  page.on('request', async req => {
    const u = new URL(req.url());
    // no service worker in tests: it would cache one build's files into the next visit
    if (u.origin === b.origin && u.pathname === '/sw.js') return req.respond({ status: 404, contentType: 'text/plain', body: '' });
    if (u.protocol === 'data:' || u.protocol === 'blob:' || isStatic(u, b) || req.method() !== 'GET') return req.continue();
    const key = keyOf(req.url(), b);
    if (mode === 'replay') {
      const hit = rec.get(key);
      if (!hit) { rec.misses.push(req.url()); return req.respond({ status: 504, contentType: 'text/plain', body: 'not recorded' }); }
      return req.respond({ status: hit.status, headers: { ...hit.headers, 'access-control-allow-origin': '*' }, body: hit.body });
    }
    req.continue();
  });
  if (mode === 'record') {
    page.on('response', async res => {
      const u = new URL(res.url());
      if (u.protocol === 'data:' || u.protocol === 'blob:' || isStatic(u, b) || res.request().method() !== 'GET') return;
      if (res.status() >= 300 && res.status() < 400) return;
      try { rec.put(keyOf(res.url(), b), res.url(), res.status(), res.headers(), await res.buffer()); } catch {}
    });
  }
  return page;
}

// Wait until the network has been quiet, then a little longer for timers and fonts
export async function settle(page, ms = 1500) {
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 45000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await new Promise(r => setTimeout(r, ms));
}
