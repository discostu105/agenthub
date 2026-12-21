// Filters the server-rendered list. Without JavaScript the full list stays visible.
(function () {
  var q = document.getElementById('q');
  var ai = document.getElementById('ai');
  var free = document.getElementById('free');
  var count = document.getElementById('count');
  var empty = document.getElementById('empty');
  var rows = Array.prototype.slice.call(document.querySelectorAll('#list .row'));
  var chips = Array.prototype.slice.call(document.querySelectorAll('.filters .chip'));
  var regions = Array.prototype.slice.call(document.querySelectorAll('.regions .chip'));
  var lands = Array.prototype.slice.call(document.querySelectorAll('.map .land'));
  var type = '';
  var land = '';

  function setLand(value) {
    land = value;
    regions.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.land === land)); });
    lands.forEach(function (p) { p.classList.toggle('on', p.dataset.land === land); });
    apply();
  }

  function apply() {
    var words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    var shown = 0;
    rows.forEach(function (row) {
      var d = row.dataset;
      var ok = (!type || d.type === type) && (!land || d.land === land) &&(!ai.checked || d.ai === '1') && (!free.checked || d.commercial === '0') &&
        words.every(function (w) { return d.text.indexOf(w) !== -1; });
      row.hidden = !ok;
      if (ok) shown++;
    });
    count.textContent = shown === rows.length ? rows.length + ' Einträge' : shown + ' von ' + rows.length + ' Einträgen';
    empty.hidden = shown !== 0;
  }

  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      type = chip.dataset.type;
      chips.forEach(function (c) { c.setAttribute('aria-pressed', String(c === chip)); });
      apply();
    });
  });
  regions.forEach(function (b) {
    b.addEventListener('click', function () { setLand(b.dataset.land); });
  });
  lands.forEach(function (p) {
    if (!p.classList.contains('has')) return;
    p.addEventListener('click', function () { setLand(land === p.dataset.land ? '' : p.dataset.land); });
  });
  q.addEventListener('input', apply);
  ai.addEventListener('change', apply);
  free.addEventListener('change', apply);

  var initial = new URLSearchParams(location.search).get('q');
  if (initial) { q.value = initial; apply(); }
})();
