// Finds a municipality by name and opens its page. Works for every form.ortfind; the list of names is loaded on first use.
import { findPlaces, loadPlaces, norm } from './orte.js';

const MAX = 8;
for (const form of document.querySelectorAll('.ortfind')) {
  const input = form.querySelector('input'),
    box = form.querySelector('ul'),
    root = form.dataset.root;
  let hits = [],
    at = -1;

  const load = () => loadPlaces(root);
  const href = (hit) => `${root}ort/${hit.slug}/`;

  function select(i) {
    at = i;
    [...box.children].forEach((li, n) => li.setAttribute('aria-selected', String(n === at)));
    if (at >= 0) input.setAttribute('aria-activedescendant', `ort-${at}`);
    else input.removeAttribute('aria-activedescendant');
  }
  function close() {
    box.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    select(-1);
  }

  async function show() {
    const text = input.value;
    const list = await load();
    if (text !== input.value) return;
    hits = findPlaces(list, text, MAX);
    box.replaceChildren(
      ...hits.map((hit, i) => {
        const li = document.createElement('li'),
          a = document.createElement('a'),
          area = document.createElement('span');
        li.id = `ort-${i}`;
        li.setAttribute('role', 'option');
        a.href = href(hit);
        a.tabIndex = -1;
        a.textContent = hit.name;
        area.textContent = hit.area;
        a.append(area);
        li.append(a);
        return li;
      }),
    );
    if (!hits.length && norm(text) && list.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'Keine Gemeinde gefunden. Ortsteile stehen unter dem Namen ihrer Gemeinde.';
      box.append(li);
    }
    box.hidden = !box.children.length;
    input.setAttribute('aria-expanded', String(!box.hidden));
    select(-1);
  }

  input.addEventListener('focus', load, { once: true });
  input.addEventListener('input', show);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !box.hidden) {
      e.stopPropagation();
      close();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length) {
      e.preventDefault();
      if (box.hidden) {
        show();
        return;
      }
      select((at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const picked = at >= 0 && !box.hidden ? hits[at] : null;
    if (!picked) await show();
    const hit = picked ?? hits[0];
    if (hit) location.href = href(hit);
  });
  document.addEventListener('click', (e) => {
    if (!form.contains(e.target)) close();
  });

  // Arrived from a form without JavaScript: ?q=Graz
  const asked = new URLSearchParams(location.search).get('q');
  if (asked && form.closest('.sub')) {
    input.value = asked;
    show();
  }
}
