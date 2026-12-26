// One Snowfall card (a forecast point's next 15 days over its mountains in shaded relief), as the region's
// Snowfall page (resorts.js) and the Favorites page (entries/cards.js, on /favorites/) both draw it.
// `x` is the point's forecast: { raw, b } once loaded, { error } if it failed, nothing while it loads.
// `url` makes a region-relative address absolute: images, the logo and the forecast link.
import { next15, pastDays, resortBadge } from './snowbars.js';
import SITE from 'virtual:site';
import { POWDER_IN, UNCALIBRATED_NOTE, calibrated } from '../../forecast/forecast-data.js';
import { reportOf, reportPill } from './report.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ft = v => Math.round(v).toLocaleString('en-US');
const shortDate = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export const powSoon = x => x?.b?.days.slice(0, 5).some(d => (d.snow ?? 0) >= POWDER_IN - 0.5);

function cardBody(x) {
  if (!x) return '<div class="rc-wait" aria-busy="true"><div class="skeleton" style="height:200px"></div></div>';
  if (x.error) return `<div class="banner warn rc-wait">${ICON.alert}<div><b>Forecast unavailable</b>${esc(x.error)}</div></div>`;
  return next15(x.b, pastDays(x.raw, x.b), { stacked: true });
}

export function cardHtml(r, x, { star, today, url = p => p }) {
  const opening = r.kind === 'pass' ? '' : !r.opening ? 'Opening TBA' : r.opening > today ? `Opens ${shortDate(r.opening)}` : '';
  const bg = r.background ? `url('${esc(url(r.background))}'), ` : '';
  return `<article class="rcard nx${powSoon(x) ? ' pow' : ''}${r.background ? ' photo' : ''}" data-id="${r.id}" style="--relief:${bg}url('${url(`img/relief/${r.id}.jpg`)}');--relief-paper:${bg}url('${url(`img/relief-paper/${r.id}.jpg`)}')">
      <a class="rc-link" href="${url(`forecast?r=${r.id}`)}" aria-label="${esc(r.name)} full forecast"></a>
      <header>
        ${resortBadge(r.logo ? { ...r, logo: url(r.logo) } : r)}
        <div class="rc-name"><div class="rc-title"><h2>${esc(r.name)}</h2>${opening ? `<span class="pill warn">${opening}</span>` : ''}${calibrated(r.id) ? '' : `<span class="pill" title="${esc(UNCALIBRATED_NOTE)}">Not calibrated yet</span>`}${r.kind === 'pass' ? '' : reportPill(reportOf(x, r.tz || SITE.atlas.timeZone), SITE.reportLinks?.[r.id])}</div><p>${ft(r.point.ft)} ft · ${esc(r.canyon)}</p></div>
        <button class="icon-btn star${star ? ' on' : ''}" data-star="${r.id}" aria-pressed="${star}" aria-label="${star ? 'Unstar' : 'Star'} ${esc(r.name)}">${ICON.star}</button>
      </header>
      ${cardBody(x)}
    </article>`;
}
