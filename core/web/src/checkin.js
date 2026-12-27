// The visitor count, without knowing who anyone is: a device's first visit of the day (UTC) sends one request,
// /api/checkin/d, with w added if it's also its first of the week (from Monday) and m if its first of the
// month. What it last sent is kept in its own localStorage ("sa.seen"); no cookie, no identifier, nothing
// about the device goes with it. The Lambda adds the three up (core/infra/admin.mjs), and the owner's usage
// page shows the sums: unique devices per day, week and month. Inlined after look.js on every page, so it
// costs no request of its own; at most one a day per device. Only on the live site (not yarn dev).
// Not counted: a device without JavaScript or localStorage (it couldn't tell a return visit from a new one).
// Counted again: a device after its storage is cleared, or each private window.
(function () {
  if (location.hostname !== '__COOKIE_DOMAIN__') return;
  const KEY = 'sa.seen';
  let seen;
  try { seen = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return; }
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  if (seen.d === day) return;
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (now.getUTCDay() + 6) % 7)).toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  const flags = 'd' + (seen.w !== monday ? 'w' : '') + (seen.m !== month ? 'm' : '');
  const send = () => fetch(`/api/checkin/${flags}`, { cache: 'no-store', credentials: 'omit', keepalive: true })
    .then(r => { if (r.ok) localStorage.setItem(KEY, JSON.stringify({ d: day, w: monday, m: month })); })
    .catch(() => { /* offline: the next visit tries again */ });
  // after the page has loaded, so it never competes with what the visitor came for
  if (document.readyState === 'complete') setTimeout(send, 1000);
  else addEventListener('load', () => setTimeout(send, 1000), { once: true });
})();
