// Filters the list of endpoints, layers or datasets on an entry page.
import { matcher } from './search.js';

const input = document.getElementById('rq');
const items = [...document.getElementById('resources').children];
const count = document.getElementById('rcount');
const empty = document.getElementById('rempty');
const total = count.textContent;
const all = document.getElementById('rall');
const SHORT = 20;
let open = items.length <= SHORT + 5;

function apply(value) {
  const fits = matcher(value);
  let shown = 0;
  for (const item of items) {
    const hit = fits(item.dataset.text);
    if (hit) shown++;
    // A long list starts short. A search always shows everything it finds.
    item.hidden = !hit || (!open && !value.trim() && shown > SHORT);
  }
  all.hidden = open || Boolean(value.trim());
  count.textContent = value.trim() ? `${shown} von ${items.length} Treffern` : total;
  empty.hidden = shown !== 0;
}

all.textContent = `Alle ${items.length} zeigen`;
all.addEventListener('click', () => {
  open = true;
  apply('');
  items[SHORT].querySelector('a')?.focus();
});

const initial = new URLSearchParams(location.search).get('q') ?? '';
if (input) {
  input.addEventListener('input', () => apply(input.value));
  input.value = initial;
}
apply(initial);
if (initial) {
  location.hash = 'inhalte';
}
