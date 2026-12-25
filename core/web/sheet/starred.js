// /starred/ (core/build/starred.ts): the points starred on each region's Snowfall page, grouped by state and
// region, each opening its forecast. Stars live on the device, per region, at "<prefix>.favResorts" (as
// resorts.js keeps them); unstarring here takes it off there too.
(function () {
  var regions = JSON.parse(document.getElementById('regions').textContent);
  var list = document.getElementById('list');
  var STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/></svg>';
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var favs = function (key) { try { return JSON.parse(localStorage.getItem(key + '.favResorts')) || []; } catch (e) { return []; } };
  var setFavs = function (key, f) { try { localStorage.setItem(key + '.favResorts', JSON.stringify(f)); } catch (e) { /* private mode */ } };

  function render() {
    var html = '', any = false, state = null;
    regions.forEach(function (r) {
      var f = favs(r.key);
      var pts = r.points.filter(function (p) { return f.indexOf(p.id) >= 0; });
      if (!pts.length) return;
      any = true;
      if (r.state !== state) { html += (state ? '</section>' : '') + '<section class="star-state"><h2>' + esc(r.state) + '</h2>'; state = r.state; }
      html += '<div class="star-region"><h3><a href="' + r.path + '">' + esc(r.name) + '</a><a class="star-all" href="' + r.path + 'resorts">Snowfall →</a></h3><ul>' +
        pts.map(function (p) {
          return '<li class="star-card"><a class="star-go" href="' + r.path + 'forecast?r=' + encodeURIComponent(p.id) + '">' +
            '<span class="star-badge ' + (p.kind === 'pass' ? 'pass' : 'resort') + '" aria-hidden="true">' + esc(p.initials) +
            (p.logo ? '<img src="' + esc(p.logo) + '" alt="" data-fail="remove">' : '') + '</span>' +
            '<span class="star-name"><b>' + esc(p.name) + '</b><small>' + p.ft.toLocaleString('en-US') + ' ft' + (p.area ? ' · ' + esc(p.area) : '') + '</small></span>' +
            '<span class="star-arrow" aria-hidden="true">→</span></a>' +
            '<button class="star-btn" data-key="' + r.key + '" data-id="' + esc(p.id) + '" aria-pressed="true" aria-label="Unstar ' + esc(p.name) + '">' + STAR + '</button></li>';
        }).join('') + '</ul></div>';
    });
    if (state) html += '</section>';
    list.innerHTML = any ? html : '<div class="star-empty"><p><b>Nothing starred yet.</b></p><p>Star a resort or pass with ' + STAR +
      ' on a region\'s Snowfall page and it shows here, from every state.</p><p>' +
      regions.map(function (r) { return '<a href="' + r.path + 'resorts">' + esc(r.name.replace(/ Ski Atlas$/, '')) + '</a>'; }).join(' · ') + '</p></div>';
  }

  list.addEventListener('click', function (e) {
    var b = e.target.closest('.star-btn');
    if (!b) return;
    var key = b.getAttribute('data-key'), id = b.getAttribute('data-id');
    setFavs(key, favs(key).filter(function (x) { return x !== id; }));
    render();
  });
  // a logo that doesn't load leaves the initials
  document.addEventListener('error', function (e) { if (e.target.getAttribute && e.target.getAttribute('data-fail') === 'remove') e.target.remove(); }, true);
  // back here from a region (the page restored from the back/forward cache): its stars may have changed
  window.addEventListener('pageshow', render);
  window.addEventListener('storage', render);
  render();
})();
