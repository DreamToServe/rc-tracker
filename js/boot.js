// Runs before first paint: applies the saved theme so the page never flashes the wrong colors.
(function () {
  try {
    var vars = JSON.parse(localStorage.getItem('rc_theme_vars') || 'null');
    if (!vars) return;
    var root = document.documentElement;
    for (var k in vars) root.style.setProperty(k, vars[k]);
    if (vars['--scheme']) root.style.colorScheme = vars['--scheme'];
  } catch (e) {}
})();
