// A state's sheet: the (i) button beside the light / dark switch shrinks the region cartouches to their
// names, so the map and its labels show (on phones the full cartouches cover most of it), and brings them
// back. The choice is kept on this device (localStorage nca_cards).
(() => {
  const KEY = 'nca_cards';
  const body = document.body;
  const button = document.querySelector('[data-cards-toggle]');
  const get = () => { try { return localStorage.getItem(KEY) === 'min'; } catch { return false; } };
  const apply = min => {
    body.classList.toggle('cards-min', min);
    if (!button) return;
    button.setAttribute('aria-pressed', String(!min));
    button.title = min ? 'Show region details' : 'Hide region details';
  };
  apply(get());
  button?.addEventListener('click', () => {
    const min = !body.classList.contains('cards-min');
    try { localStorage.setItem(KEY, min ? 'min' : 'full'); } catch { /* private mode: for this visit only */ }
    apply(min);
  });
  // a page restored from the back / forward cache catches up with a choice made on another page
  addEventListener('pageshow', () => apply(get()));
})();
