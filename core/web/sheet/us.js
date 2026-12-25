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
})();
