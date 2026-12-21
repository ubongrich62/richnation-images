// Applies dark / light mode before the page draws (no flash). Default follows the phone/computer setting.
(function () {
  var saved = localStorage.getItem('rng-theme');
  var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
