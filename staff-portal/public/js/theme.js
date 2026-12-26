// Applies dark / light mode before the page draws (no flash). Default follows the phone/computer setting.
(function () {
  var saved = localStorage.getItem('rng-theme');
  var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  // Company look (animations), saved on this device; app.js refreshes it from the server.
  var look = {};
  try { look = JSON.parse(localStorage.getItem('rng-look') || '{}'); } catch (e) {}
  var map = { splash: 'splash', login_bg: 'login', app_bg: 'app', page: 'page', welcome: 'welcome', cards: 'cards', motion: 'motion', ripple: 'ripple', shine: 'shine', glass: 'glass' };
  for (var k in map) if (look[k] !== undefined) document.documentElement.setAttribute('data-fx-' + map[k], look[k] === true ? 'on' : look[k] === false ? 'off' : look[k]);
  if (look.splash === 'off' || look.motion === 'off') document.documentElement.classList.add('splash-seen');
  // The opening animation plays once each time the app is opened (not on every reload).
  try { if (sessionStorage.getItem('rng-splash')) document.documentElement.classList.add('splash-seen'); } catch (e) {}
})();
