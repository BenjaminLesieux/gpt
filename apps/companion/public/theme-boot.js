// Sets <html data-theme> before the first paint, so a window never flashes the
// wrong theme while React loads. A file rather than an inline script: the CSP
// allows scripts from 'self' only. src/lib/theme.ts takes over once mounted and
// reads the same key.
(function () {
  var theme;
  try {
    var stored = localStorage.getItem('gitarpro.theme');
    if (stored === 'dark' || stored === 'light') theme = stored;
  } catch (e) {}
  if (!theme) {
    theme = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
