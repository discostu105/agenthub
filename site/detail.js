// Filters the list of endpoints, layers or datasets on an entry page.
import { matcher } from './search.js';

const input = document.getElementById('rq');
const items = [...document.getElementById('resources').children];
const count = document.getElementById('rcount');
const empty = document.getElementById('rempty');
const total = count.textContent;

function apply(value) {
  const fits = matcher(value);
  let shown = 0;
  for (const item of items) {
    item.hidden = !fits(item.dataset.text);
    if (!item.hidden) shown++;
  }
  count.textContent = value.trim() ? `${shown} von ${items.length} Treffern` : total;
  empty.hidden = shown !== 0;
}

const initial = new URLSearchParams(location.search).get('q') ?? '';
if (input) {
  input.addEventListener('input', () => apply(input.value));
  input.value = initial;
}
if (initial) {
  apply(initial);
  location.hash = 'inhalte';
}
