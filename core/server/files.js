// A region's data files (fc/<name>.json), made when someone asks for them, never on a timer.
//
// Each file has a maker and a lifetime (core/server/index.js FILES). A request for one:
//   - younger than its lifetime: the stored copy, with Cache-Control for the time it has left, so
//     CloudFront answers every repeat request until then without coming back here
//   - expired but younger than freshness.staleH: the stored copy at once (kept a minute at the edge),
//     while it's remade in the background (env.later)
//   - missing or older: remade now, the visitor waiting a few seconds
// Remaking takes a lock first (env.claim), so a file is remade once however many people ask at the same
// moment, and only once it has expired: the sources see at most one request per file per lifetime, and
// none at all for files nobody looks at. Open-Meteo has a daily ceiling across the whole domain on top
// (env.budget, domain.config.ts freshness.openMeteoPerDay).
//
// env, supplied by the caller (core/infra/lambda-handler.mjs on AWS, core/infra/dev.ts locally):
//   files   get(name) -> { text, at } | null (at: when it was written, ms), put(name, text)
//   claim   (key, seconds) -> true for the one caller that may go ahead; the claim lapses after `seconds`
//   release (key) ends a claim (after a remake succeeds; a failed one keeps it, so retries wait it out)
//   later   (name) -> starts remaking the file without waiting (on AWS, a separate run of the Lambda)
//   budget  spent() -> Open-Meteo calls counted today; spend(n)
import SITE from 'virtual:site';

const F = SITE.freshness;
const H = 3600e3;
// A remake normally takes 1–10 s (up to a minute for avalanche.org's map layer); a claim outlasts it, so
// a failed remake is tried again at most every LOCK_S, never in a loop
const LOCK_S = 180;
// A visitor waiting for a file someone else is remaking gives up after this, and gets the old copy
const WAIT_MS = 25_000;
// The edge keeps an old copy, served while the new one is made, this long
const STALE_EDGE_S = 60;

const send = (text, seconds, status = 200) => new Response(text, {
  status, headers: { 'content-type': 'application/json', 'cache-control': seconds > 0 ? `public, max-age=${Math.round(seconds)}` : 'no-store' },
});
const ageOf = f => f ? Date.now() - f.at : Infinity;
// How long a stored file lasts: its lifetime, or less when its body says it expires sooner (spec.until:
// an avalanche file when a forecast in it ends)
function lifeOf(spec, f) {
  const life = spec.hours * H;
  if (!f || !spec.until) return life;
  let until = null;
  try { until = spec.until(JSON.parse(f.text)); } catch { /* unreadable: its plain lifetime */ }
  return Number.isFinite(until) ? Math.max(0, Math.min(life, until - f.at)) : life;
}

/** The answer to GET fc/<name>.json. files: Map of name -> { hours, until?(body), openMeteo?, make(env) } */
export async function serveFile(env, files, name) {
  const spec = files.get(name);
  // the names are fixed by the region's config, so a wrong one can be cached as long as anything
  if (!spec) return send(JSON.stringify({ error: `No file ${name}` }), 3600, 404);
  const stored = await env.files.get(name);
  const life = lifeOf(spec, stored), age = ageOf(stored);
  if (age < life) return send(stored.text, (life - age) / 1000);
  if (age < F.staleH * H) {
    if (await env.claim(name, LOCK_S)) await env.later(name).catch(e => console.log(`later ${name}: ${e.message || e}`));
    return send(stored.text, STALE_EDGE_S);
  }
  // missing or too old to show: make it now, or wait for whoever is making it
  /** @type {{ text?: string, kB?: number, skipped?: string, failed?: string }} */
  const made = await refreshFile(env, files, name).catch(e => ({ failed: String(e.message || e) }));
  if (made.text) return send(made.text, lifeOf(spec, { text: made.text, at: Date.now() }) / 1000);
  if (made.skipped === 'busy') {
    for (const until = Date.now() + WAIT_MS; Date.now() < until;) {
      await new Promise(r => setTimeout(r, 1500));
      const f = await env.files.get(name);
      if (f && ageOf(f) < lifeOf(spec, f)) return send(f.text, (lifeOf(spec, f) - ageOf(f)) / 1000);
    }
  }
  // pages read a file's age and go to the sources themselves when it's too old (forecast-data.js siteFile)
  // kept at the edge 30 s, so a missing file doesn't send every visitor here while it can't be made
  return stored ? send(stored.text, STALE_EDGE_S) : send(JSON.stringify({ error: made.failed || made.skipped }), 30, 503);
}

/** A file's text, made first if it has expired (waiting for whoever is making it), else the stored copy
 * if there is one: for a file built from other files (points.json) */
export async function freshText(env, files, name) {
  const spec = files.get(name);
  const stored = await env.files.get(name);
  if (ageOf(stored) < lifeOf(spec, stored)) return stored.text;
  /** @type {{ text?: string, skipped?: string }} */
  const made = await refreshFile(env, files, name).catch(e => { console.log(`${name}: ${e.message || e}`); return {}; });
  if (made.text) return made.text;
  if (made.skipped === 'busy') {
    for (const until = Date.now() + WAIT_MS; Date.now() < until;) {
      await new Promise(r => setTimeout(r, 1500));
      const f = await env.files.get(name);
      if (f && ageOf(f) < lifeOf(spec, f)) return f.text;
    }
  }
  return stored?.text ?? null;
}

/** Remake one file if it has expired (or `force`). claimed: the caller already holds its lock.
 * Returns { text, kB } when made, else { skipped: 'fresh' | 'busy' | 'budget' } */
export async function refreshFile(env, files, name, { claimed = false, force = false } = {}) {
  const spec = files.get(name);
  if (!spec) throw new Error(`no file ${name}`);
  if (!force && !claimed) {
    const f = await env.files.get(name);
    if (ageOf(f) < lifeOf(spec, f)) return { skipped: 'fresh' };
  }
  if (!claimed && !(await env.claim(name, LOCK_S))) return { skipped: 'busy' };
  if (spec.openMeteo && (await env.budget.spent()) + spec.openMeteo > F.openMeteoPerDay) return { skipped: 'budget' };
  const text = JSON.stringify({ ...(await spec.make(env)), at: new Date().toISOString() });
  await env.files.put(name, text);
  await env.release(name);
  return { text, kB: Math.round(text.length / 102.4) / 10 };
}

/** Every file of the region (`yarn refresh`), a few at a time; fresh ones are left unless `force` */
export async function refreshAll(env, files, { force = false, atOnce = F.atOnce } = {}) {
  const queue = [...files.keys()], report = {};
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let name; (name = queue.shift());) {
      try {
        const r = await refreshFile(env, files, name, { force });
        report[name] = r.text ? { kB: r.kB } : r;
      } catch (e) { report[name] = `failed: ${e.message || e}`; }
    }
  }));
  return report;
}
