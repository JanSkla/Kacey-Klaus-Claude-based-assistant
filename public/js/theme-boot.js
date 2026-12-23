/* The look before the first paint. A classic script in <head>: it only repeats
   what ui/theme.js worked out last time (kacey.theme.now = { theme, until }),
   so an evening page does not flash the day's colours. ui/theme.js then decides. */
(function () {
  var t = 'day';
  try {
    var mode = localStorage.getItem('kacey.theme');
    var last = JSON.parse(localStorage.getItem('kacey.theme.now') || 'null');
    if (mode === 'day' || mode === 'evening') t = mode;
    else if (last && last.until && Date.now() < last.until) t = last.theme;
    else if (last && last.until && Date.now() - last.until < 28800000) t = last.theme === 'day' ? 'evening' : 'day';
  } catch (e) { /* private mode */ }
  var q = /[?&]theme=(day|evening)\b/.exec(location.search);
  document.documentElement.setAttribute('data-theme', q ? q[1] : t === 'evening' ? 'evening' : 'day');
})();
