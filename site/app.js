// Filters the server-rendered list. Without JavaScript the full list stays visible.
(function () {
  var q = document.getElementById('q');
  var ai = document.getElementById('ai');
  var free = document.getElementById('free');
  var count = document.getElementById('count');
  var empty = document.getElementById('empty');
  var rows = Array.prototype.slice.call(document.querySelectorAll('#list .row'));
  var chips = Array.prototype.slice.call(document.querySelectorAll('.filters .chip[data-type]'));
  var levelChips = Array.prototype.slice.call(document.querySelectorAll('.levels .chip'));
  var more = document.getElementById('more');
  var PAGE = 40, limit = PAGE, level = '';
  var regions = Array.prototype.slice.call(document.querySelectorAll('.regions .chip'));
  var lands = Array.prototype.slice.call(document.querySelectorAll('.map .land'));
  var type = '';
  var land = '';

  function setLand(value) {
    land = value;
    limit = PAGE;
    regions.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.land === land)); });
    lands.forEach(function (p) { p.classList.toggle('on', p.dataset.land === land); });
    apply();
  }

  // Endpoints, layers and datasets of all sources, loaded once when the first search starts.
  var resources = null;
  var loading = false;
  function loadResources() {
    if (resources || loading) return;
    loading = true;
    fetch('api/v1/resources.json').then(function (r) { return r.json(); }).then(function (data) {
      resources = data.resources.map(function (r) { return { entry: r[0], label: r[3] || r[2], text: (r[2] + ' ' + r[3]).toLowerCase() }; });
      apply();
    }).catch(function () { loading = false; });
  }

  function hitsFor(words) {
    var byEntry = {};
    if (!resources || !words.length) return byEntry;
    resources.forEach(function (r) {
      if (words.every(function (w) { return r.text.indexOf(w) !== -1; })) (byEntry[r.entry] = byEntry[r.entry] || []).push(r.label);
    });
    return byEntry;
  }

  function showHits(row, labels, query) {
    var old = row.querySelector('.hits');
    if (old) old.remove();
    if (!labels) return;
    var p = document.createElement('p');
    p.className = 'hits';
    var a = document.createElement('a');
    a.href = 'e/' + row.dataset.id + '/?q=' + encodeURIComponent(query);
    a.textContent = labels.length === 1 ? '1 Treffer in den Inhalten' : labels.length + ' Treffer in den Inhalten';
    p.appendChild(a);
    p.appendChild(document.createTextNode(': ' + labels.slice(0, 3).join(', ') + (labels.length > 3 ? ' und weitere' : '')));
    row.querySelector('.main').appendChild(p);
  }

  function apply() {
    var query = q.value.trim();
    var words = query.toLowerCase().split(/\s+/).filter(Boolean);
    var hits = hitsFor(words);
    var shown = 0;
    rows.forEach(function (row) {
      var d = row.dataset;
      var inRow = words.every(function (w) { return d.text.indexOf(w) !== -1; });
      var ok = (!type || d.type === type) && (!level || d.level === level) && (!land || d.land === land) && (!ai.checked || d.ai === '1') && (!free.checked || d.commercial === '0') &&
        (inRow || !!hits[d.id]);
      if (ok) shown++;
      // Only the first pages are laid out; the button below reveals the next ones.
      row.hidden = !ok || shown > limit;
      showHits(row, ok && shown <= limit ? hits[d.id] : null, query);
    });
    more.hidden = shown <= limit;
    more.textContent = 'Mehr anzeigen (' + (shown - limit) + ' weitere)';
    count.textContent = shown === rows.length ? rows.length + ' Einträge' : shown + ' von ' + rows.length + ' Einträgen';
    empty.hidden = shown !== 0;
  }

  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      type = chip.dataset.type;
      chips.forEach(function (c) { c.setAttribute('aria-pressed', String(c === chip)); });
      limit = PAGE;
      apply();
    });
  });
  levelChips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      level = chip.dataset.level;
      levelChips.forEach(function (c) { c.setAttribute('aria-pressed', String(c === chip)); });
      limit = PAGE;
      apply();
    });
  });
  more.addEventListener('click', function () { limit += PAGE; apply(); });
  regions.forEach(function (b) {
    b.addEventListener('click', function () { setLand(b.dataset.land); });
  });
  lands.forEach(function (p) {
    if (!p.classList.contains('has')) return;
    p.addEventListener('click', function () { setLand(land === p.dataset.land ? '' : p.dataset.land); });
  });
  q.addEventListener('input', function () { limit = PAGE; loadResources(); apply(); });
  ai.addEventListener('change', function () { limit = PAGE; });
  free.addEventListener('change', function () { limit = PAGE; });
  ai.addEventListener('change', apply);
  free.addEventListener('change', apply);

  var initial = new URLSearchParams(location.search).get('q');
  if (initial) { q.value = initial; loadResources(); }
  apply();
})();
