// The owner's usage page (core/build/admin.ts): reads /api/admin/<key> (core/infra/admin.mjs), with the key
// from the address's #fragment, and draws it. Nothing is kept on the device.
(function () {
  const main = document.getElementById('main');
  const status = document.getElementById('status');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const n = v => v == null ? '–' : Math.round(v).toLocaleString('en-US');
  const n1 = v => v == null ? '–' : (+v).toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 2 : 1 });
  const usd = v => v == null ? '–' : `$${(+v).toFixed(2)}`;
  const key = () => decodeURIComponent(location.hash.slice(1));

  // a bar of used against a limit, with where the month is heading as a tick
  function meter(label, used, limit, { projected, fmt = n, unit = '' } = {}) {
    if (used == null || !limit) return `<div class="adm-meter"><div class="row"><span>${esc(label)}</span><em>no data</em></div></div>`;
    const share = used / limit;
    const cls = share >= 1 ? 'over' : (projected ?? used) / limit >= 0.8 ? 'warn' : '';
    const tick = projected != null ? `<s style="left:${Math.min(100, projected / limit * 100).toFixed(1)}%"></s>` : '';
    const ahead = projected != null ? ` · heading for ${fmt(projected)}${unit}` : '';
    return `<div class="adm-meter ${cls}"><div class="row"><span>${esc(label)}</span><em>${fmt(used)}${unit} of ${fmt(limit)}${unit} (${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%)${ahead}</em></div>
      <div class="bar"><i style="width:${Math.min(100, share * 100).toFixed(1)}%"></i>${tick}</div></div>`;
  }

  // bars per day / week / month, labels at the ends
  function chart(title, points, label) {
    if (!points?.length) return `<p class="adm-chart-title">${esc(title)}</p><p class="note">Nothing counted yet.</p>`;
    const W = 600, H = 110, top = 6, base = H;
    const max = Math.max(1, ...points.map(p => p.value));
    const w = W / points.length;
    const bars = points.map((p, i) => {
      const h = p.value / max * (base - top);
      return `<rect class="${p.value ? '' : 'zero'}" x="${(i * w + w * 0.12).toFixed(1)}" y="${(base - Math.max(h, 1)).toFixed(1)}" width="${(w * 0.76).toFixed(1)}" height="${Math.max(h, 1).toFixed(1)}"><title>${esc(label(p))}: ${n(p.value)}</title></rect>`;
    }).join('');
    const first = label(points[0]), last = label(points[points.length - 1]);
    return `<p class="adm-chart-title">${esc(title)} <span class="note">(most ${n(max)})</span></p>
      <svg class="adm-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(title)}">${bars}</svg>
      <div class="adm-axis"><span>${esc(first)}</span><span>${esc(last)}</span></div>`;
  }
  const short = d => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const monthName = m => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const card = (title, body) => `<section class="adm-card"><h2>${esc(title)}</h2>${body}</section>`;
  const stat = (value, label) => `<div class="adm-stat"><b>${value}</b><span>${esc(label)}</span></div>`;

  // The open-data ingest (docs/plan-replace-open-meteo.md): per model its switch, newest run, and each night's
  // ingest and parity check (every region's added up), newest first; then fallbacks per day, by reason
  const MODEL_NAMES = { ncep_nbm_conus: 'NBM', ecmwf_ifs025: 'ECMWF', gfs_global: 'GFS', gem_seamless: 'GEM', ecmwf_ifs025_ensemble: 'ECMWF ensemble', ncep_gefs025: 'GFS ensemble', previous_temperature: 'Past forecasts (temperature correction)' };
  const MODES = { compare: 'compared nightly; forecasts still use Open-Meteo', 'open-data': 'forecasts use open data, Open-Meteo as the fallback' };
  const ago = t => { const h = (Date.now() / 1000 - t) / 3600; return h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(h < 10 ? 1 : 0)} h`; };
  const utc = t => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  function openData(od) {
    if (od.error) return '<p class="note">Couldn\'t read the open-data files.</p>';
    const ingestOn = day => od.nightly.find(x => x.day === day)?.ingest;
    const models = od.models.map(m => {
      const name = MODEL_NAMES[m.model] || m.model, l = m.latest;
      const head = `<p class="adm-chart-title"><b>${esc(name)}</b> <span class="note">(${esc(m.model)}): ${esc(MODES[od.modes[m.model]] || od.modes[m.model] || 'switch unknown')}</span></p>`;
      const stats = l ? `<div class="adm-stats">${stat(esc(utc(l.run).slice(11)), `newest run, ${ago(l.run)} old`)}${stat(`${n(l.points)}${l.missing ? ` <small>(${n(l.missing)} missing)</small>` : ''}`, `points in ${n(l.regions)} regions`)}${stat(`${n1(l.seconds)} s`, `to build, ${ago(l.ingested)} ago`)}</div>`
        : '<p class="note">No run yet: the ingest hasn\'t written one.</p>';
      const rows = m.parity.slice().reverse().map(p => {
        const ing = ingestOn(p.day)?.[m.model];
        const ingText = ing == null ? '' : typeof ing === 'string' ? ` · ingest: ${ing}` : ` · ingest: ${n(ing.points)} points${ing.seconds != null ? ` in ${n1(ing.seconds)} s` : ''}${ing.skipped ? ` (${ing.skipped})` : ''}`;
        if (!p.compared && !p.skipped.length && !p.failed.length && ing == null) return '';
        const bad = p.values - p.identical;
        let text, state;
        if (p.compared) {
          text = `${n(p.identical)} of ${n(p.values)} identical, ${p.compared} of ${p.regions} regions${p.nullMismatch ? `, ${n(p.nullMismatch)} null differences` : ''}${p.missingHours ? `, ${n(p.missingHours)} hours missing` : ''}`;
          state = bad || p.nullMismatch || p.missingHours ? 'ALARM' : 'OK';
        } else { text = 'not compared'; state = 'INSUFFICIENT_DATA'; }
        if (p.skipped.length) text += ` · skipped in ${p.skipped.length}: ${[...new Set(p.skipped)].join('; ')}`;
        if (p.failed.length) { text += ` · failed in ${p.failed.length}: ${[...new Set(p.failed)].join('; ')}`; state = 'ALARM'; }
        return `<li><span>${esc(short(p.day))} · ${esc(text + ingText)}</span><span class="state ${state}">${state === 'OK' ? 'exact' : state === 'ALARM' ? 'check' : 'no data'}</span></li>`;
      }).join('');
      return head + stats + (rows ? `<ul class="adm-list">${rows}</ul>` : '<p class="note">No nightly check yet (12:30 UTC).</p>');
    }).join('');
    const perDay = od.fallbacks.map(f => ({ day: f.day, value: Object.values(f.byModel).reduce((s, r) => s + Object.values(r).reduce((a, b) => a + b, 0), 0) }));
    const reasons = {};
    for (const f of od.fallbacks) for (const [model, r] of Object.entries(f.byModel)) for (const [why, k] of Object.entries(r)) reasons[`${MODEL_NAMES[model] || model}: ${why}`] = (reasons[`${MODEL_NAMES[model] || model}: ${why}`] || 0) + k;
    const reasonList = Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([why, k]) => `<li><span>${esc(why)}</span><span>${n(k)}</span></li>`).join('');
    const onOpenData = Object.values(od.modes).includes('open-data');
    const fallbacks = perDay.some(q => q.value) ? chart('Fallbacks to Open-Meteo per day, last 14 days', perDay, q => short(q.day)) + `<ul class="adm-list">${reasonList}</ul>`
      : `<p class="adm-chart-title">Fallbacks to Open-Meteo</p><p class="note">${onOpenData ? 'None in the last 14 days.' : 'None counted: no model is on open data yet.'}</p>`;
    return models + fallbacks
      + '<p class="note">"Exact" means every value of every resort matched the API to the digit, on the same run. A night is skipped when Open-Meteo moved to another run before or during the check. Fallbacks are counted only for a model on open data: a forecast that couldn\'t use our file (a stale run, a point missing, a bad file) and asked Open-Meteo instead.</p>';
  }

  function render(d) {
    const v = d.visitors;
    const thisWeek = v?.weeks?.at(-1), thisMonth = v?.months?.at(-1);
    const visitors = v ? `<div class="adm-stats">
        ${stat(n(v.today), 'devices today (UTC)')}
        ${stat(n(thisWeek ? thisWeek.value : 0), 'this week (from Monday)')}
        ${stat(n(thisMonth ? thisMonth.value : 0), 'this month')}
      </div>
      ${chart('Devices per day, last 60 days', v.days, p => short(p.day))}
      ${chart('Devices per week', v.weeks, p => `week of ${short(p.start)}`)}
      ${chart('Devices per month', v.months, p => monthName(p.start))}
      <p class="note">Each device checks in once a day on its first visit, saying whether it's also its first visit of the week or month (from its own storage; no cookie or ID). A device counts again after its storage is cleared or in each private window; one without JavaScript isn't counted.</p>`
      : '<p class="note">Couldn\'t read the counts.</p>';

    const p = d.plan;
    const plan = p ? `${meter('Requests', p.requests.used, p.requests.limit, { projected: p.requests.projected })}
      ${meter('Data out', p.gb.used, p.gb.limit, { projected: p.gb.projected, fmt: n1, unit: ' GB' })}
      ${chart('Requests per day, this month', p.requests.days, q => short(q.day))}
      <p class="note">CloudFront's Free flat-rate plan: past its allowance AWS may slow the site, with no charge. The tick is where the month is heading at this pace.</p>`
      : '<p class="note">Couldn\'t read CloudFront\'s metrics.</p>';

    const l = d.lambda;
    const lambda = l ? `${meter('Invocations (free tier)', l.invocations.used, l.invocations.limit, { projected: l.invocations.projected })}
      ${meter('Compute, GB-seconds (free tier)', l.gbSeconds.used, l.gbSeconds.limit, { projected: l.gbSeconds.projected })}
      ${meter('Most running at once', l.concurrency.peak, l.concurrency.limit)}
      <p class="note">This month: ${n(l.errors)} errors, ${n(l.throttles)} throttled (the cap of ${n(l.concurrency.limit)} reached). Past the free tier a million invocations cost $0.20.</p>`
      : '<p class="note">Couldn\'t read the Lambda\'s metrics.</p>';

    const o = d.openMeteo;
    const meteo = o ? `${meter('Calls today (UTC), against the site\'s cap', o.today, o.cap)}
      ${meter('Calls today, against Open-Meteo\'s free 10,000', o.today, o.free)}
      ${chart('Calls per day, last 14 days', o.days.map(x => ({ day: x.day, value: x.calls })), q => short(q.day))}
      <p class="note">Weighted as Open-Meteo counts them; past the cap the site serves its last copy instead of asking.</p>`
      : '<p class="note">Couldn\'t read the count.</p>';

    const c = d.cloudwatch;
    const alarms = c.alarms ? `${meter('Alarms in the account (free)', c.alarms.count, c.alarms.free)}
      ${c.customMetrics ? meter('Custom metrics in the account (free)', c.customMetrics.count, c.customMetrics.free) : ''}
      <p class="note">Only Ski Atlas's own alarms are listed; the count includes the account's other sites.</p>
      <ul class="adm-list">${c.alarms.list.map(a => `<li><span>${esc(a.name)}</span><span class="state ${esc(a.state)}">${esc(a.state === 'INSUFFICIENT_DATA' ? 'no data' : a.state)}</span></li>`).join('')}</ul>`
      : '<p class="note">Couldn\'t read the alarms.</p>';

    const s = d.spend;
    const spend = s && !s.error ? `<div class="adm-stats">${stat(usd(s.actual), 'spent this month')}${stat(s.forecast == null ? '–' : usd(s.forecast), 'forecast for the month')}</div>
      <p class="note">Costs tagged app=skieratlas (budget ${esc(s.name)} and its ladder: an email at every step). Not counted: the domain registration. $0 until billing has the tag active.</p>`
      : `<p class="note">Couldn't read the budget${s?.error ? ` (${esc(s.error)})` : ''}.</p>`;

    main.innerHTML = card('Visitors', visitors) + card('CloudFront plan', plan) + card('Lambda', lambda)
      + card('Open-Meteo', meteo) + (d.openData ? card('Open data', openData(d.openData)) : '') + card('Spending', spend) + card('Alarms', alarms);
    status.textContent = `As of ${new Date(d.at).toLocaleString()}`;
  }

  function askKey(message) {
    status.textContent = message;
    main.innerHTML = card('Key', `<form class="adm-key" id="keyform"><label for="key">The key from <code>yarn admin-link</code></label>
      <input id="key" type="password" autocomplete="off" spellcheck="false"><button class="btn" type="submit">Open</button></form>`);
    document.getElementById('keyform').addEventListener('submit', e => {
      e.preventDefault();
      location.hash = encodeURIComponent(document.getElementById('key').value.trim());
    });
  }

  async function load() {
    if (!key()) return askKey('No key in the address');
    status.textContent = 'Loading…';
    try {
      const r = await fetch(`/api/admin/${encodeURIComponent(key())}`, { cache: 'no-store', credentials: 'omit' });
      if (r.status === 404) return askKey('That key isn\'t right');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      render(await r.json());
    } catch (e) {
      status.textContent = `Couldn't load: ${e.message}`;
    }
  }
  document.getElementById('reload').addEventListener('click', load);
  addEventListener('hashchange', load);
  load();
})();
