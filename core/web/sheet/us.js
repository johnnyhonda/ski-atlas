// Hovering, focusing or tapping a state names it: an atlas's state then opens it (it's a link), any other
// says it isn't covered yet
(function () {
  var hint = document.querySelector('.hint'), shown = null;
  var show = function (el) {
    if (shown) shown.classList.remove('hover');
    shown = el;
    if (!el) { hint.hidden = true; return; }
    el.classList.add('hover');
    hint.textContent = el.getAttribute('data-name') + ' · ' + el.getAttribute('data-note');
    hint.classList.toggle('on', el.classList.contains('on'));
    hint.hidden = false;
  };
  document.querySelectorAll('.state').forEach(function (el) {
    el.addEventListener('pointerenter', function () { show(el); });
    el.addEventListener('focus', function () { show(el); });
    el.addEventListener('click', function () { show(el); });
    el.addEventListener('blur', function () { if (shown === el) show(null); });
  });
  document.querySelector('.map').addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') show(null); });
  // back from a state's page (the browser's back-forward cache keeps the page as it was): the tapped state unlit
  window.addEventListener('pageshow', function (e) { if (e.persisted) show(null); });
})();

// The star button fills in when anything is starred, in any region (its points' stars are kept at
// "<region prefix>.favResorts": resorts.js)
(function () {
  var btn = document.querySelector('.look.star');
  if (!btn) return;
  var mark = function () {
  var any = false;
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (/\.favResorts$/.test(k) && (JSON.parse(localStorage.getItem(k)) || []).length) { any = true; break; }
    }
  } catch (e) { /* private mode */ }
  btn.classList.toggle('on', any);
  };
  mark();
  window.addEventListener('pageshow', mark);   // back from a region, where a star may have changed
})();
