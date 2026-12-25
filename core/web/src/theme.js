// Shared by a region's pages, inlined in <head> after look.js (the theme, which every page of the domain
// shares) as a classic script, so it runs before first paint; the build fills in __CACHE_PREFIX__:
// 1. stroke icons as inline SVG, so nothing depends on emoji or a remote icon font (the app runs offline)
// 2. the tab bar (Snowfall, Backcountry, Accuracy) on every page with <body data-sec="...">
// 3. a "No signal" bar when the phone goes offline
// 4. what an image that fails to load does (data-fail), in place of inline onerror handlers, which the
//    pages' security policy refuses (core/build/csp.ts)
// The app shows numbers, not explanations: how each one is made, and its source, lives in the code
// and the README.
(function () {
  // Images that fail to load (a cam that's down, a missing logo) do what their markup's data-fail says:
  // "remove" the image, mark its "cam" tile as down, or show the point's "initials" (data-initials)
  // instead. Error events don't bubble, so this listens in the capture phase.
  document.addEventListener('error', e => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.fail) return;
    const how = img.dataset.fail;
    if (how === 'remove') img.remove();
    else if (how === 'cam') img.closest('.cam')?.classList.add('down');
    else if (how === 'initials') img.replaceWith(Object.assign(document.createElement('b'), { className: 'am-mono', textContent: img.dataset.initials || '' }));
  }, true);
  const P = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = window.ICON = {
    back: P('<path d="M15 18l-6-6 6-6"/>'),
    chev: P('<path d="M9 18l6-6-6-6"/>'),
    refresh: P('<path d="M20 11a8 8 0 0 0-14.9-3.9M4 4v4h4M4 13a8 8 0 0 0 14.9 3.9M20 20v-4h-4"/>'),
    sun: P('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    zoomIn: P('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M11 8v6M8 11h6"/>'),
    zoomOut: P('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M8 11h6"/>'),
    arrow: P('<path d="M12 19V5M5 12l7-7 7 7"/>'),
    thermo: P('<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z"/>'),
    drop: P('<path d="M12 2.7s-6 6.6-6 11.3a6 6 0 0 0 12 0c0-4.7-6-11.3-6-11.3z"/>'),
    moon: P('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
    star: P('<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>'),
    mountain: P('<path d="M3 20l6.5-11 4 6.5 2.5-4L21 20z"/><path d="M8 11.5l1.5 1.5 1.5-1.5"/>'),
    home: P('<path d="M4 10.5L12 4l8 6.5"/><path d="M6 9v10h4.5v-5.5h3V19H18V9"/>'),
    lift: P('<path d="M3 5l18-3M12 3.5V9"/><rect x="7" y="9" width="10" height="8" rx="2"/><path d="M7 13h10"/>'),
    chart: P('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
    alert: P('<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/>'),
    wifiOff: P('<path d="M2 8.8a15 15 0 0 1 4.2-2.6M9.6 5.2A15 15 0 0 1 22 8.8M5 12.5a10 10 0 0 1 5-2.4M17.5 11.3A10 10 0 0 1 19 12.5M8.5 16.2a5 5 0 0 1 7 0M12 20h.01M3 3l18 18"/>'),
    info: P('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
    history: P('<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5M12 7.5V12l3 2"/>'),
    stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor"/></svg>',
    save: P('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/></svg>',
    external: P('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
    close: P('<path d="M6 6l12 12M18 6L6 18"/>'),
    layers: P('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'),
    menu: P('<path d="M4 7h16M4 12h16M4 17h16"/>'),
    map: P('<path d="M9 4.5L3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5z"/><path d="M9 4.5v13M15 6.5v13"/>'),
    slope: P('<path d="M3.5 19.5h17L3.5 6z"/><path d="M8.5 19.5a5 5 0 0 0-1.6-3.6"/>'),
    route: P('<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7"/>'),
    focus: P('<path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4"/><path d="M8 15c2-4 6-4 8-6"/>'),
    target: P('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="0.6" fill="currentColor"/>'),
    snowflake: P('<path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5"/><path d="M9.6 4.2 12 6.4l2.4-2.2M9.6 19.8 12 17.6l2.4 2.2"/>'),
    camera: P('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
    instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="ig-g" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#feda75"/><stop offset=".3" stop-color="#fa7e1e"/><stop offset=".6" stop-color="#d62976"/><stop offset=".85" stop-color="#962fbf"/><stop offset="1" stop-color="#4f5bd5"/></linearGradient></defs><g fill="none" stroke="url(#ig-g)" stroke-width="2.2"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/></g><circle cx="17.3" cy="6.7" r="1.2" fill="url(#ig-g)"/></svg>',
    youtube: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="4.5" fill="#ff0033"/><path d="M10 9v6l5.2-3z" fill="#fff"/></svg>',
  };
  // The tab bar: home (the launcher) and the three sections
  const SECTIONS = [
    { id: 'home', href: './', label: 'Home', icon: 'home' },
    { id: 'resorts', href: 'resorts', label: 'Snowfall', icon: 'snowflake' },
    { id: 'backcountry', href: 'backcountry', label: 'Backcountry', icon: 'mountain' },
    { id: 'accuracy', href: 'scorecard', label: 'Accuracy', icon: 'target' },
  ];
  // Weather glyphs for the forecast tables: one stroke style, readable at 20 px
  ICON.wx = {
    clear: P('<circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
    night: P('<path d="M20 13.5A8 8 0 1 1 10.5 4a6 6 0 0 0 9.5 9.5z"/>'),
    partly: P('<path d="M8 3.5v1.5M3.5 8H5M4.8 4.8l1 1M11.2 4.8l-1 1"/><path d="M5.6 10.6A3.5 3.5 0 0 1 11.4 7"/><path d="M7 19h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 2A3 3 0 0 0 7 19z"/>'),
    cloud: P('<path d="M7 18h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 2A3 3 0 0 0 7 18z"/>'),
    snow: P('<path d="M7 14h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 2A3 3 0 0 0 7 14z"/><path d="M8 18h.01M12 17h.01M16 18h.01M10 21h.01M14 21h.01" stroke-width="2.6"/>'),
    rain: P('<path d="M7 14h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 2A3 3 0 0 0 7 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/>'),
  };

  document.addEventListener('DOMContentLoaded', () => {
    // static icons written as <i data-icon="name"></i> in the HTML
    document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = ICON[el.dataset.icon] || ''; });
    // Bars stuck under the top bar (the forecast's jump nav) follow its real height, which grows
    // when a long subtitle wraps to two lines on a narrow phone
    const tb = document.querySelector('.topbar');
    if (tb && 'ResizeObserver' in window) new ResizeObserver(() => document.documentElement.style.setProperty('--topbar-h', tb.offsetHeight + 'px')).observe(tb);
    // Subtitles written as <span class="part"> parts read "a · b" on one line, or one part per line
    // when that doesn't fit, so no line ends on a dangling "·"
    const sub = tb?.querySelector('.sub');
    const fit = () => {
      const parts = !!sub.querySelector('.part');
      sub.classList.toggle('parts', parts);
      sub.classList.remove('stack');
      if (parts && sub.scrollWidth > sub.clientWidth + 1) sub.classList.add('stack');
    };
    if (sub) { new MutationObserver(fit).observe(sub, { childList: true, subtree: true, characterData: true }); addEventListener('resize', fit); fit(); }
    // Tab bar
    const sec = document.body.dataset.sec;
    if (sec) {
      const nav = document.createElement('nav');
      nav.className = 'tabbar'; nav.setAttribute('aria-label', 'Sections');
      nav.innerHTML = SECTIONS.map(x => `<a href="${x.href}" data-sec="${x.id}"${x.id === sec ? ' aria-current="page"' : ''}>${ICON[x.icon]}<span>${x.label}</span></a>`).join('');
      document.body.appendChild(nav);
    }
    // A tab or back arrow for the page you're already on scrolls it to the top; one for the page you
    // just came from steps back to it, so the phone's Back button never has to walk back through
    // repeat copies of the same page
    const same = (a, b) => { const p = u => { const x = new URL(u, location.href); return x.origin + x.pathname.replace(/(index)?(\.html)?$/, '') + x.search; }; return p(a) === p(b); };
    document.addEventListener('click', e => {
      const a = e.target.closest('.tabbar a, a[data-up]');
      if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (same(a.href, location.href)) { e.preventDefault(); scrollTo({ top: 0, behavior: 'smooth' }); }
      else if (document.referrer && history.length > 1 && same(a.href, document.referrer)) { e.preventDefault(); history.back(); }
    });
    // No-signal bar
    const bar = document.createElement('div');
    bar.className = 'offline-bar'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<i></i>No signal · showing saved data';
    bar.hidden = navigator.onLine !== false;
    document.body.appendChild(bar);
    addEventListener('online', () => { bar.hidden = true; });
    addEventListener('offline', () => { bar.hidden = false; });
  });
  // Offline copy (sw.js): registered once the page has loaded, so its download doesn't hold the page
  // up. A new version taking over in the first seconds after opening (a deploy since last time)
  // reloads the page once so it's the new one; later than that, the next page picks it up.
  // Not on a local dev server (yarn dev): there sw.js has no deploy version to rename its cache by,
  // so edited files would never replace the saved ones. Drop any offline copy left from earlier instead.
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (local && 'serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister())).catch(() => {});
    if (self.caches) caches.keys().then(ks => ks.filter(k => k.startsWith('__CACHE_PREFIX__-atlas-shell')).forEach(k => caches.delete(k))).catch(() => {});
  } else if ('serviceWorker' in navigator) {
    const updating = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (updating && performance.now() < 15000) location.reload(); });
    // The developer switch: ?update on any page turns it on for this device (every region: the key is the
    // domain's), ?update=off (or =0, =false) turns it off. On, the device asks for a new sw.js on every page, so a deploy shows
    // at once; off (everyone else), the browser's copy is used for an hour (updateViaCache 'all', kept an
    // hour by infra/sync.ts), saving a request a page. The address loses ?update once read.
    let dev = false, asked = null;
    try {
      const q = new URLSearchParams(location.search);
      asked = q.get('update');
      if (asked !== null) {
        if (['0', 'off', 'false'].includes(asked.trim().toLowerCase())) localStorage.removeItem('nca_update'); else localStorage.setItem('nca_update', '1');
        q.delete('update');
        history.replaceState(history.state, '', location.pathname + (q.size ? `?${q}` : '') + location.hash);
      }
      dev = localStorage.getItem('nca_update') === '1';
    } catch { /* storage unavailable: the switch stays off */ }
    addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: dev ? 'none' : 'all' })
      // turned on just now: check at once (a new version then reloads the page, above)
      .then(reg => { if (dev && asked !== null) return reg.update(); })
      .catch(() => {}));
  }
})();
