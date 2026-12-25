// The theme, shared by every page of the domain: the home page, each atlas's page and every region's pages.
// Inlined at the top of each page's <head> (a classic script, so it runs before first paint); the build fills
// in __COOKIE_DOMAIN__ (core/build/sheet.ts for the map pages, vite-plugin.ts for a region's pages, where
// theme.js follows it).
// Light "paper" (the default) or dark, one setting per device: a cookie on the domain (skieratlas.com), so
// every site reads the same one; locally (yarn dev) it's a host-only cookie. localStorage is the fallback for
// a cookie that's blocked, and holds older choices. ?look=dark|paper (from an old address on another domain,
// whose cookie this one can't read) sets it.
// The page is light when <html data-theme="paper">, dark without it. Buttons marked data-theme-toggle switch
// it ("row": a menu row that also says which theme is on).
(function () {
  const KEY = 'nca.look';
  const SHARED = '__COOKIE_DOMAIN__';
  const DOMAIN = location.hostname === SHARED || location.hostname.endsWith(`.${SHARED}`) ? SHARED : '';
  const get = () => {
    const m = document.cookie.match(/(?:^|;\s*)nca_look=(dark|paper)/);
    if (m) return m[1];
    try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'paper'; } catch { return 'paper'; }
  };
  const save = t => {
    document.cookie = `nca_look=${t}; Path=/; Max-Age=31536000; SameSite=Lax${DOMAIN ? `; Domain=${DOMAIN}; Secure` : ''}`;
    try { localStorage.setItem(KEY, t); } catch { /* blocked: the cookie carries it */ }
  };
  const handed = /[?&]look=(dark|paper)(?:&|$)/.exec(location.search);
  if (handed) {
    save(handed[1]);
    const rest = location.search.slice(1).split('&').filter(p => !p.startsWith('look=')).join('&');
    try { history.replaceState(history.state, '', location.pathname + (rest ? `?${rest}` : '') + location.hash); } catch { /* keep the address */ }
  }

  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SUN = svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>');
  const MOON = svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>');
  let shown = null;
  const apply = t => {
    shown = t;
    const root = document.documentElement;
    if (t === 'dark') delete root.dataset.theme; else root.dataset.theme = 'paper';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = t === 'dark' ? '#05080d' : '#f3e8cc';
    document.querySelectorAll('[data-theme-toggle]').forEach(b => {
      b.setAttribute('aria-pressed', String(t === 'dark'));
      b.title = t === 'dark' ? 'Switch to light' : 'Switch to dark';
      b.innerHTML = b.dataset.themeToggle === 'row'
        ? `<i>${t === 'dark' ? MOON : SUN}</i><span>Theme</span><em>${t === 'dark' ? 'Dark' : 'Light'}</em>`
        : t === 'dark' ? SUN : MOON;
    });
    document.dispatchEvent(new CustomEvent('themechange', { detail: t }));
  };
  apply(get());

  // A page can come back without loading again: Back / Forward restore it from the browser's cache as it
  // was, and a tab left open in the background keeps the theme it had. Each time a page is shown again, it
  // catches up with the setting. pagereveal fires before the restored page is drawn (Chrome 123+,
  // Safari 18.2+); pageshow is the fallback.
  const sync = () => { const t = get(); if (t !== shown) apply(t); };
  addEventListener('pagereveal', sync);
  addEventListener('pageshow', sync);
  // and a link tapped to leave is let go of: on phones it kept its focus (and the map region its highlight)
  addEventListener('pageshow', e => { const el = document.activeElement; if (e.persisted && el && el !== document.body) el.blur(); });
  addEventListener('focus', sync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  document.addEventListener('DOMContentLoaded', () => {
    apply(get());
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-theme-toggle]');
      if (!b) return;
      const next = get() === 'dark' ? 'paper' : 'dark';
      save(next);
      // a quick cross-fade between the two themes where the browser can, else a plain switch
      if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const root = document.documentElement;
        root.classList.add('theme-fade');
        document.startViewTransition(() => apply(next)).finished.finally(() => root.classList.remove('theme-fade'));
      } else apply(next);
    });
  });
})();
