// A region's Snowfall cards for another page: the Favorites page (/favorites/, core/build/favorites.ts)
// imports <region path>/cards.js for each region with starred points and calls mount(). It carries the
// region's own settings (virtual:site) and forecast maths, so every region's cards come out as on its own
// Snowfall page. Its files (data/, fc/, img/, logos/) come from the region's address (setBase).
import SITE from 'virtual:site';
import { build, fetchAll, loadResorts, localKey, setBase } from '../../../forecast/forecast-data.js';
import { cardHtml } from '../rcard.js';
import { loadMedia, media } from '../media.js';
import { fitStrips, snowLegend } from '../snowbars.js';

const BASE = new URL(SITE.path + '/', location.origin).href;
setBase(BASE);
const url = p => media(new URL(p, BASE).href);
const FAV_KEY = `${SITE.region.cachePrefix}.favResorts`;
const favs = () => { try { return JSON.parse(localStorage.getItem(FAV_KEY)) || []; } catch { return []; } };
const setFavs = f => { try { localStorage.setItem(FAV_KEY, JSON.stringify(f)); } catch { /* private mode */ } };

// the icons a card uses (its star, a failed forecast, the day and night bars), where the page has no
// theme.js: the region pages' icon set
const P = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
window.ICON = Object.assign({
  star: P('<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>'),
  alert: P('<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/>'),
  sun: P('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: P('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
}, window.ICON);

/** Draw this region's starred points' cards into `el`, in the order they were starred, and keep them up as
 *  their forecasts arrive. Unstarring a card takes it off (and off the region's Snowfall page); `onChange`
 *  is told, so the page can say when nothing's left. Resolves with how they loaded: { ok, at, saved }. */
export async function mount(el, { onChange = () => {} } = {}) {
  const resorts = await loadResorts();
  const got = {};
  const shown = () => favs().map(id => resorts.find(r => r.id === id)).filter(Boolean);
  // three or more of a region's points: its image packs are fewer requests than an image each
  if (shown().length >= 3) await loadMedia(BASE);
  const render = () => {
    const today = localKey(new Date()).slice(0, 10);
    const at = {};
    el.querySelectorAll('.st-scroll.has-past[data-opened]').forEach(s => { at[s.closest('.rcard').dataset.id] = s.scrollLeft; });
    el.innerHTML = shown().map(r => cardHtml(r, got[r.id], { star: true, today, url })).join('');
    el.querySelectorAll('.st-scroll.has-past').forEach(s => { const v = at[s.closest('.rcard').dataset.id]; if (v != null) s.dataset.at = v; });
    fitStrips();
  };
  el.addEventListener('click', ev => {
    const strip = ev.target.closest('.st-scroll');
    if (strip) { location.href = url(`forecast?r=${strip.closest('.rcard').dataset.id}`); return; }
    const btn = ev.target.closest('[data-star]');
    if (!btn) return;
    setFavs(favs().filter(x => x !== btn.dataset.star));
    render();
    onChange(shown().length);
  });
  render();
  const list = shown();
  // three or more of a region's points: its file of every point is fewer bytes than asking each
  const region = list.length >= 3;
  await Promise.all(list.map(r => fetchAll(false, r.id, s => { got[r.id] = { raw: s, b: build(s) }; render(); }, { region })
    .then(raw => { got[r.id] = { raw, b: build(raw) }; })
    .catch(e => { if (!got[r.id]?.raw) got[r.id] = { error: e.message }; })
    .finally(render)));
  const ok = list.filter(r => got[r.id]?.raw);
  return { ok: ok.length, at: ok.length ? Math.min(...ok.map(r => got[r.id].raw.at)) : null, saved: ok.some(r => got[r.id].raw.saved) };
}

/** The key under the cards (snow, mix, rain, a 6"+ day), as on the Snowfall page */
export const legend = snowLegend;
