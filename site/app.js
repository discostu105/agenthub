// Filters, sorts and pages the server-rendered list. Without JavaScript the full list stays visible.
// Every setting is mirrored in the address, so a filtered list can be linked.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var q = $('q'), ai = $('ai'), free = $('free'), count = $('count'), empty = $('empty'), more = $('more');
  var levelPick = $('level'), landPick = $('land'), sortPick = $('sort'), reset = $('reset'), toggle = $('ftoggle'), box = $('fbox'), list = $('list'), starts = $('starts');
  var rows = Array.prototype.slice.call(list.querySelectorAll('.row'));
  var typeChips = Array.prototype.slice.call(document.querySelectorAll('.chip[data-type]'));
  var themeChips = Array.prototype.slice.call(document.querySelectorAll('.chip[data-theme]'));
  var PAGE = 40, limit = PAGE, type = '', theme = '';
  var original = rows.slice();

  rows.forEach(function (row) {
    row._name = row.querySelector('.name').textContent.toLowerCase();
    row._text = row.querySelector('.main').textContent.toLowerCase() + ' ' + row.dataset.tags;
  });

  // Endpoints, layers and datasets of all sources, loaded once when the first search starts.
  var resources = null, loading = false;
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

  function sortRows() {
    var mode = sortPick.value, order;
    if (!mode) order = original;
    else {
      order = original.slice().sort(function (a, b) {
        if (mode === 'name') return a._name.localeCompare(b._name, 'de');
        if (mode === 'neu') return b.dataset.year - a.dataset.year || b.dataset.score - a.dataset.score;
        return b.dataset.used - a.dataset.used || b.dataset.score - a.dataset.score;
      });
    }
    rows = order;
    var frag = document.createDocumentFragment();
    order.forEach(function (row) { frag.appendChild(row); });
    list.appendChild(frag);
  }

  function state() {
    return { q: q.value.trim(), art: type, thema: theme, ebene: levelPick.value, region: landPick.value, ki: ai.checked ? '1' : '', frei: free.checked ? '1' : '', sort: sortPick.value };
  }
  function writeAddress(s) {
    var params = new URLSearchParams();
    Object.keys(s).forEach(function (k) { if (s[k]) params.set(k, s[k]); });
    var text = params.toString();
    history.replaceState(null, '', location.pathname + (text ? '?' + text : '') + location.hash);
  }

  function apply() {
    var s = state();
    var words = s.q.toLowerCase().split(/\s+/).filter(Boolean);
    var hits = hitsFor(words);
    var shown = 0;
    rows.forEach(function (row) {
      var d = row.dataset;
      var ok = (!type || d.type === type) && (!theme || d.theme === theme) && (!s.ebene || d.level === s.ebene) && (!s.region || d.land === s.region) &&
        (!ai.checked || d.ai === '1') && (!free.checked || d.commercial === '0') &&
        (words.every(function (w) { return row._text.indexOf(w) !== -1; }) || !!hits[d.id]);
      if (ok) shown++;
      // Only the first pages are laid out; the button below reveals the next ones.
      row.hidden = !ok || shown > limit;
      showHits(row, ok && shown <= limit ? hits[d.id] : null, s.q);
    });
    var filters = [type, theme, s.ebene, s.region, s.ki, s.frei].filter(Boolean).length;
    more.hidden = shown <= limit;
    more.textContent = 'Mehr anzeigen (' + (shown - limit) + ' weitere)';
    count.textContent = shown === rows.length ? rows.length + ' Einträge' : shown + ' von ' + rows.length + ' Einträgen';
    empty.hidden = shown !== 0;
    reset.hidden = !filters;
    toggle.textContent = filters ? 'Filter (' + filters + ')' : 'Filter';
    // While someone searches or filters, the results move up directly under the search field.
    if (starts) starts.hidden = !!(s.q || filters || s.sort);
    document.body.classList.toggle('searching', !!s.q);
    writeAddress(s);
  }

  function press(chips, key, value) { chips.forEach(function (c) { c.setAttribute('aria-pressed', String(c.dataset[key] === value)); }); }
  function changed() { limit = PAGE; apply(); }

  typeChips.forEach(function (chip) { chip.addEventListener('click', function () { type = chip.dataset.type; press(typeChips, 'type', type); changed(); }); });
  themeChips.forEach(function (chip) { chip.addEventListener('click', function () { theme = chip.dataset.theme; press(themeChips, 'theme', theme); changed(); }); });
  [levelPick, landPick, ai, free].forEach(function (control) { control.addEventListener('change', changed); });
  sortPick.addEventListener('change', function () { sortRows(); changed(); });
  more.addEventListener('click', function () { limit += PAGE; apply(); });
  var wasSearching = false;
  q.addEventListener('input', function () {
    loadResources(); changed();
    // With the first letter the search field moves to the top edge, so the results are in view right below it.
    var now = !!q.value.trim();
    if (now && !wasSearching) q.parentNode.scrollIntoView({ block: 'start' });
    wasSearching = now;
  });
  toggle.addEventListener('click', function () {
    var open = box.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  reset.addEventListener('click', function () {
    type = ''; theme = ''; levelPick.value = ''; landPick.value = ''; ai.checked = false; free.checked = false;
    press(typeChips, 'type', ''); press(themeChips, 'theme', '');
    changed();
  });

  var params = new URLSearchParams(location.search);
  var has = function (pick, value) { return Array.prototype.some.call(pick.options, function (o) { return o.value === value; }); };
  if (params.get('q')) { q.value = params.get('q'); loadResources(); }
  if (typeChips.some(function (c) { return c.dataset.type === params.get('art'); })) { type = params.get('art'); press(typeChips, 'type', type); }
  if (themeChips.some(function (c) { return c.dataset.theme === params.get('thema'); })) { theme = params.get('thema'); press(themeChips, 'theme', theme); }
  if (has(levelPick, params.get('ebene'))) levelPick.value = params.get('ebene');
  if (has(landPick, params.get('region'))) landPick.value = params.get('region');
  if (has(sortPick, params.get('sort'))) { sortPick.value = params.get('sort'); sortRows(); }
  ai.checked = params.get('ki') === '1';
  free.checked = params.get('frei') === '1';
  apply();
})();
