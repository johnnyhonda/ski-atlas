// /favorites/ (core/build/favorites.ts): for each region with starred points, a heading and that region's
// Snowfall cards, drawn by the region's own cards.js (core/web/src/entries/cards.js) with its own forecast
// settings. Stars live on the device, per region, at "<prefix>.favResorts" (as resorts.js keeps them).
(function () {
  var regions = JSON.parse(document.getElementById('regions').textContent);
  var list = document.getElementById('list'), status = document.getElementById('status'), legend = document.getElementById('legend');
  var STAR = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/></svg>';
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var count = function (key) { try { return (JSON.parse(localStorage.getItem(key + '.favResorts')) || []).length; } catch (e) { return 0; } };
  var EMPTY = '<div class="fav-empty"><p><b>Nothing starred yet.</b></p><p>Star a resort or pass with ' + STAR + ' on a region\'s Snowfall page and it shows here.</p></div>';

  var starred = regions.filter(function (r) { return count(r.key) > 0; });
  if (!starred.length) { list.innerHTML = EMPTY; status.textContent = ''; return; }
  status.textContent = 'Loading…';
  // a section per region: its name (opening its Snowfall page) over its cards
  list.innerHTML = starred.map(function (r) {
    return '<section class="fav-region" data-key="' + r.key + '"><h2 class="rgroup"><a href="' + r.path + 'resorts">' + esc(r.name.replace(/ Ski Atlas$/, '')) + '</a></h2><div class="rlist fav-cards"></div></section>';
  }).join('');
  var left = function () {
    if (!regions.some(function (r) { return count(r.key) > 0; })) { list.innerHTML = EMPTY; status.textContent = ''; legend.innerHTML = ''; }
  };
  var results = starred.map(function (r) {
    var section = list.querySelector('[data-key="' + r.key + '"]');
    var cards = section.querySelector('.fav-cards');
    return import(r.path + 'cards.js').then(function (m) {
      if (!legend.innerHTML) legend.innerHTML = m.legend();
      return m.mount(cards, { onChange: function (n) { if (!n) section.remove(); left(); } });
    }).catch(function (e) {
      cards.innerHTML = '<div class="banner warn">' + esc(r.name) + ': couldn\'t load its forecasts (' + esc(e.message) + ')</div>';
      return { ok: 0, at: null, saved: false };
    });
  });
  Promise.all(results).then(function (rs) {
    var ok = rs.filter(function (x) { return x && x.ok; });
    if (!ok.length) { status.textContent = list.querySelector('.fav-region') ? 'Forecasts unavailable' : ''; return; }
    var at = Math.min.apply(null, ok.map(function (x) { return x.at; })), saved = ok.some(function (x) { return x.saved; });
    status.textContent = (saved ? 'Saved ' : 'Updated ') + new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + (saved ? ", couldn't update" : '');
  });
  // back here from a region (restored from the back/forward cache), where stars may have changed
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });
})();
