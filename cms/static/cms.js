// Appearance (same preferences as the wiki pages) and small editor helpers.
(function () {
  try {
    var p = JSON.parse(localStorage.getItem('appearance') || '{}');
    var c = document.documentElement.classList;
    c.remove('skin-auto'); c.add('skin-' + (p.skin || 'auto'));
  } catch (e) {}
})();

document.addEventListener('DOMContentLoaded', function () {
  // Ask before destructive actions.
  document.querySelectorAll('form[data-confirm]').forEach(function (f) {
    f.addEventListener('submit', function (e) { if (!confirm(f.dataset.confirm)) e.preventDefault(); });
  });

});
