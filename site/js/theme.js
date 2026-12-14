// The whole theme, in one classic script that runs before first paint (it sits in <head>, before the stylesheet):
// it marks the page as scripted, sets the theme (a stored choice wins; otherwise the system's), gives the browser
// bar the page colour, and runs the theme button. The stylesheet hides the button under .no-js, and this script
// removes .no-js only after it has bound the button's click, so the button never shows without its handler: not on
// a page opened from disk, not when js/main.js fails, not in a browser without modules. For the same reason it is
// written without newer syntax. The hero mark hears a change through the 'rb:theme' event.
(function () {
  var root = document.documentElement;
  /** --bg of css/site.css per theme, for the browser bar (the theme-color meta). */
  var THEME_COLOR = { light: '#faf6f0', dark: '#14110e' };
  var system = null;
  try { system = window.matchMedia('(prefers-color-scheme: dark)'); } catch (e) { /* no matchMedia */ }

  function stored() {
    var value = null;
    try { value = localStorage.getItem('rb-site-theme'); } catch (e) { /* storage unavailable */ }
    return value === 'light' || value === 'dark' ? value : null;
  }
  function current() {
    return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }
  // The button is in the body: it does not exist yet on the first apply, so the label is set again once it does.
  function label() {
    var button = document.getElementById('theme-toggle');
    if (button) button.setAttribute('aria-label', current() === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme');
  }
  function apply(theme) {
    root.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLOR[theme]);
    label();
    try { document.dispatchEvent(new CustomEvent('rb:theme', { detail: theme })); } catch (e) { /* no CustomEvent */ }
  }

  apply(stored() || (system && system.matches ? 'dark' : 'light'));

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || !target.closest || !target.closest('#theme-toggle')) return;
    var next = current() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('rb-site-theme', next); } catch (e) { /* storage unavailable */ }
    apply(next);
  });
  // Follow the system only while the visitor has not chosen.
  if (system) {
    var follow = function () { if (!stored()) apply(system.matches ? 'dark' : 'light'); };
    if (system.addEventListener) system.addEventListener('change', follow);
    else if (system.addListener) system.addListener(follow);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', label);
  else label();

  // Last: the button shows only now that its handler is bound.
  root.classList.remove('no-js');
  root.classList.add('js');
})();
