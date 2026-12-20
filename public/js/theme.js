// Applies the saved colour theme before the page paints, then wires the theme switch.
(function () {
  var KEY = 'codelens.theme';
  var root = document.documentElement;
  function get() { try { return localStorage.getItem(KEY) || 'system'; } catch (e) { return 'system'; } }
  function apply(t) {
    if (t === 'light' || t === 'dark') root.setAttribute('data-theme', t);
    else root.removeAttribute('data-theme');
    var btns = document.querySelectorAll('[data-theme-set]');
    for (var i = 0; i < btns.length; i++) btns[i].setAttribute('aria-checked', String(btns[i].getAttribute('data-theme-set') === t));
  }
  apply(get());
  document.addEventListener('DOMContentLoaded', function () {
    apply(get());
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-theme-set]');
      if (!b) return;
      var t = b.getAttribute('data-theme-set');
      try { localStorage.setItem(KEY, t); } catch (err) { /* private mode */ }
      apply(t);
    });
  });
})();
