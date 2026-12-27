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
      + card('Open-Meteo', meteo) + card('Spending', spend) + card('Alarms', alarms);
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
