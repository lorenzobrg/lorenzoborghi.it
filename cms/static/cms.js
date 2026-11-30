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

  var editor = document.getElementById('editor');
  if (!editor) return;
  var source = document.getElementById('source');
  var preview = editor.querySelector('[data-panel=preview]');
  var tabs = editor.querySelectorAll('[data-tab]');
  var dirty = false;
  source.addEventListener('input', function () { dirty = true; });
  editor.addEventListener('submit', function () { dirty = false; });
  window.addEventListener('beforeunload', function (e) { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      var which = tab.dataset.tab;
      tabs.forEach(function (t) { t.setAttribute('aria-selected', String(t === tab)); });
      source.hidden = which !== 'write';
      preview.hidden = which !== 'preview';
      if (which === 'preview') {
        preview.textContent = 'Loading preview…';
        fetch('/api/preview/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ source: source.value }),
        })
          .then(function (r) { return r.text(); })
          .then(function (html) { preview.innerHTML = html; })
          .catch(function () { preview.textContent = 'Preview failed. Check your connection.'; });
      }
    });
  });
});
