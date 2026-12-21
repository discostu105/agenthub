// "/" or Ctrl+K jumps into the search field of the page; Escape leaves an empty one.
(function () {
  var field = document.querySelector('[data-search]');
  if (!field) return;
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && e.target === field && !field.value) { field.blur(); return; }
    if (document.querySelector('dialog:modal')) return;
    var typing = /^(input|textarea|select)$/i.test(e.target.tagName) && !/^(checkbox|range)$/.test(e.target.type);
    var slash = e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!slash && !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) return;
    e.preventDefault();
    field.focus();
    field.select();
  });
})();
