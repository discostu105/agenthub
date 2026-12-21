// Filters the list of endpoints, layers or datasets on a detail page.
(function () {
  var input = document.getElementById('rq');
  var list = document.getElementById('resources');
  if (!list) return;
  var items = Array.prototype.slice.call(list.children);
  var count = document.getElementById('rcount');
  var empty = document.getElementById('rempty');
  var total = count.textContent;

  function apply(value) {
    var words = value.toLowerCase().split(/\s+/).filter(Boolean);
    var shown = 0;
    items.forEach(function (item) {
      var ok = words.every(function (w) { return item.dataset.text.indexOf(w) !== -1; });
      item.hidden = !ok;
      if (ok) shown++;
    });
    count.textContent = words.length ? shown + ' von ' + items.length + ' Treffern' : total;
    empty.hidden = shown !== 0;
  }

  var initial = new URLSearchParams(location.search).get('q') || '';
  if (input) {
    input.addEventListener('input', function () { apply(input.value); });
    input.value = initial;
  }
  if (initial) {
    apply(initial);
    document.getElementById('inhalte').scrollIntoView();
  }
})();
