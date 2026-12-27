// "/" or Ctrl+K jumps into the search field of the page; Escape leaves an empty one.
(function () {
  const field = document.querySelector('[data-search]');
  if (!field) return;
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && e.target === field && !field.value) {
      field.blur();
      return;
    }
    if (document.querySelector('dialog:modal')) return;
    const typing = /^(input|textarea|select)$/i.test(e.target.tagName) && !/^(checkbox|range)$/.test(e.target.type);
    const slash = e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!slash && !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) return;
    e.preventDefault();
    field.focus();
    field.select();
  });
})();

// Buttons that copy the code below them.
(function () {
  if (!navigator.clipboard) return;
  document.querySelectorAll('.copy').forEach(function (button) {
    button.hidden = false;
    button.addEventListener('click', function () {
      navigator.clipboard
        .writeText(button.closest('.code').querySelector('code').textContent)
        .then(
          function () {
            button.textContent = 'Kopiert';
          },
          function () {
            button.textContent = 'Kopieren nicht erlaubt';
          },
        )
        .then(function () {
          setTimeout(function () {
            button.textContent = 'Kopieren';
          }, 1800);
        });
    });
  });
})();

// A link to a place on the same page leaves the menu open otherwise.
(function () {
  const nav = document.getElementById('nav');
  if (nav && nav.hidePopover)
    nav.addEventListener('click', function () {
      if (nav.matches(':popover-open')) nav.hidePopover();
    });
})();
