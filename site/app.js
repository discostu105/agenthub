// The catalog on the start page: connects the search and filter engine with the page.
// Without JavaScript the full, server-rendered list stays visible.
import { FACETS, activeFilters, bare, createEngine, emptyState, fold, fromQuery, marks, toQuery, toggle, without } from './search.js';
import { loadPlaces, placesIn } from './orte.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const num = (n) => n.toLocaleString('de-AT');
const list = (text) => (text ? text.split(',') : []);
const PAGE = 40;

const q = $('q'),
  sort = $('sort'),
  box = $('list'),
  more = $('more'),
  finder = $('finder'),
  catalog = $('katalog'),
  facets = $('facets');
const rows = new Map([...box.children].map((row) => [row.dataset.id, row]));

const engine = createEngine(
  [...rows.values()].map((row) => {
    const d = row.dataset;
    return {
      id: d.id,
      name: row.querySelector('.name').textContent,
      summary: row.querySelector('.summary').textContent,
      provider: row.querySelector('.prov').textContent,
      type: d.type,
      theme: d.theme,
      level: d.level,
      land: d.land,
      region: d.region,
      auth: d.auth === 'unknown' ? '' : d.auth,
      tags: list(d.tags),
      formats: list(d.formats),
      sources: list(d.sources),
      props: list(d.props),
      year: d.year ? Number(d.year) : null,
      used: Number(d.used),
      score: Number(d.score),
    };
  }),
);

// ---- Facets as the server rendered them ----

const groups = [...facets.querySelectorAll('.facet')]
  .filter((g) => g.dataset.key !== 'years')
  .map((g) => ({
    key: g.dataset.key,
    title: g.dataset.title,
    node: g,
    long: 'long' in g.dataset,
    open: false,
    badge: g.querySelector('.fsel'),
    ul: g.querySelector('ul'),
    all: g.querySelector('.all'),
    none: g.querySelector('.none'),
    find: g.querySelector('.ffind'),
    options: [...g.querySelectorAll('.opt')].map((li, i) => ({
      i,
      li,
      value: li.dataset.value,
      label: li.querySelector('.ol').textContent,
      names: li.dataset.names.split('|').map(fold),
      input: li.querySelector('input'),
      not: li.querySelector('.not'),
      n: li.querySelector('.on'),
    })),
  }));
const groupOf = Object.fromEntries(groups.map((g) => [g.key, g]));
const known = Object.fromEntries(FACETS.map((f) => [f.key, new Set(groupOf[f.key]?.options.map((o) => o.value))]));
const options = groups.flatMap((g) => g.options.map((o) => ({ key: g.key, value: o.value, names: o.names, label: o.label })));
const labelOf = (key, value) => groupOf[key].options.find((o) => o.value === value)?.label ?? value;
const lands = [...facets.querySelectorAll('[data-land]')];
const yearBox = facets.querySelector('[data-key="years"]');
const span = [Number(yearBox.dataset.from), Number(yearBox.dataset.to)];
const bars = [...yearBox.querySelectorAll('.bars i')];
const yFrom = $('yfrom'),
  yTo = $('yto');
const wide = matchMedia('(min-width: 60.01rem)');

let state = emptyState();
let limit = PAGE;

// ---- Address ----

function readAddress() {
  state = fromQuery(location.search, known);
  if (state.years) {
    state.years = [Math.max(span[0], state.years[0]), Math.min(span[1], state.years[1])];
    if (state.years[0] > state.years[1] || (state.years[0] === span[0] && state.years[1] === span[1])) state.years = null;
  }
  limit = Number(history.state?.limit) || PAGE;
  q.value = state.q;
  if (state.q) loadResources();
}
let pending = 0;
function writeAddress(push) {
  clearTimeout(pending);
  const query = toQuery(state);
  const url = location.pathname + (query ? `?${query}` : '') + location.hash;
  if (push && url !== location.pathname + location.search + location.hash) history.pushState({ limit }, '', url);
  else history.replaceState({ limit }, '', url);
}

// Changes made with one click each get a step in the browser history; typing does not.
function change(next, { typing = false, reveal = false } = {}) {
  if (!typing) writeAddress(false);
  state = next;
  limit = PAGE;
  if (!typing && q.value !== state.q) q.value = state.q;
  render();
  if (typing) {
    clearTimeout(pending);
    pending = setTimeout(() => writeAddress(false), 300);
  } else writeAddress(true);
  toResults(reveal);
}

// Brings the top of the results into view: always when `reveal`, otherwise only when scrolled past it.
function toResults(reveal) {
  if (facets.matches(':modal')) return;
  const top = Math.ceil(catalog.getBoundingClientRect().top + scrollY - finder.offsetHeight);
  if (scrollY > top || (reveal && scrollY < top)) scrollTo({ top, behavior: 'instant' });
}

// ---- Contents of the sources: loaded once, when a search begins ----

let loading = null;
let places = null;
let failed = false;
function loadResources() {
  if (!places) {
    places = [];
    loadPlaces('').then((list) => {
      places = list;
      if (state.q) drawPlaces();
    });
  }
  loading ??= fetch('api/v1/resources.json')
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((data) => {
      engine.addResources(data.resources.map((r) => ({ entry: r[0], label: r[3] || r[2], text: `${r[2]} ${r[3]}` })));
    })
    .catch((error) => {
      console.warn('Inhalte der Quellen nicht geladen', error);
      failed = true;
      engine.settle();
    })
    .then(() => {
      if (state.q) render();
    });
}

// ---- Drawing ----

function marked(node, text, terms, loose) {
  let at = 0;
  const parts = [];
  for (const [from, to] of marks(text, terms, loose)) {
    parts.push(text.slice(at, from), el('mark', { textContent: text.slice(from, to) }));
    at = to;
  }
  node.replaceChildren(...parts, text.slice(at));
}

const markedRows = new Set();
function drawRows(result) {
  const shown = result.hits.slice(0, limit);
  for (const { doc, inside, insideQuery } of shown) {
    const row = rows.get(doc.id);
    if (!result.terms.length && !markedRows.has(doc.id)) continue;
    marked(row.querySelector('.name'), doc.name, result.terms, true);
    marked(row.querySelector('.summary'), doc.summary, result.terms);
    row.querySelector('.hits')?.remove();
    if (result.terms.length) markedRows.add(doc.id);
    else markedRows.delete(doc.id);
    if (!inside.length) continue;
    const text = el('span');
    marked(text, inside.slice(0, 3).join(', ') + (inside.length > 3 ? ' und weitere' : ''), result.terms);
    const link = el('a', {
      href: `e/${doc.id}/?q=${encodeURIComponent(insideQuery)}`,
      textContent: `${num(inside.length)} Treffer in den Inhalten`,
    });
    row.querySelector('.main').append(el('p', { className: 'hits' }, link, ' ', text));
  }
  box.replaceChildren(...shown.map((h) => rows.get(h.doc.id)));
}

function drawFacets(result) {
  for (const g of groups) {
    const chosen = state[g.key];
    const n = (o) => result.counts[g.key][o.value] ?? 0;
    g.badge.hidden = !chosen.length;
    g.badge.textContent = chosen.length;
    for (const o of g.options) {
      const count = n(o);
      const not = chosen.includes(`-${o.value}`);
      o.n.textContent = num(count);
      o.input.checked = chosen.includes(o.value);
      o.li.classList.toggle('chosen', o.input.checked);
      o.li.classList.toggle('without', not);
      o.li.classList.toggle('zero', !count && !o.input.checked && !not);
      o.not.setAttribute('aria-pressed', String(not));
    }
    if (g.long) drawLong(g, n);
  }
  const most = Math.max(1, ...lands.map((l) => result.counts.land[l.dataset.land] ?? 0));
  for (const l of lands) {
    const v = l.dataset.land;
    l.style.setProperty('--s', Math.sqrt((result.counts.land[v] ?? 0) / most).toFixed(2));
    l.classList.toggle('chosen', state.land.includes(v));
    l.classList.toggle('without', state.land.includes(`-${v}`));
  }
  drawYears(result.years);
}

// Long lists show what matters most for the current result; the rest is one click or a few letters away.
// The order cannot jump under the pointer: a facet's own choices do not change its counts.
function drawLong(g, n) {
  const order = [...g.options].sort((a, b) => n(b) - n(a) || a.i - b.i);
  const word = g.open && g.find ? fold(g.find.value.trim()) : '';
  let room = 7;
  for (const o of order) {
    const chosen = o.li.classList.contains('chosen') || o.li.classList.contains('without');
    const fits = g.open ? !word || o.names.some((name) => name.includes(word)) : n(o) > 0 && room-- > 0;
    o.li.hidden = !fits && !chosen;
  }
  if (order.some((o, i) => g.ul.children[i] !== o.li)) g.ul.replaceChildren(...order.map((o) => o.li));
  if (g.find) g.find.hidden = !g.open;
  g.none.hidden = order.some((o) => !o.li.hidden);
  g.all.hidden = false;
  g.all.textContent = g.open ? 'Weniger zeigen' : `Alle ${g.options.length} zeigen`;
  g.all.setAttribute('aria-expanded', String(g.open));
}

function drawYears(counts) {
  const [from, to] = state.years ?? span;
  const most = Math.max(1, ...Object.values(counts));
  for (const bar of bars) {
    const year = Number(bar.dataset.year);
    const n = counts[year] ?? 0;
    bar.title = `${year}: ${n === 1 ? '1 Eintrag' : `${num(n)} Einträge`}`;
    bar.firstChild.style.height = `${n ? Math.max(4, (100 * n) / most) : 0}%`;
    bar.classList.toggle('out', year < from || year > to);
  }
  yFrom.value = from;
  yTo.value = to;
  // When both handles meet at the right end, the left one has to stay reachable.
  yFrom.style.zIndex = from === span[1] ? 2 : '';
  yFrom.parentNode.style.setProperty('--a', (from - span[0]) / (span[1] - span[0]));
  yFrom.parentNode.style.setProperty('--b', (to - span[0]) / (span[1] - span[0]));
  const badge = yearBox.querySelector('.fsel');
  badge.hidden = !state.years;
  badge.textContent = yearText();
}
const yearText = () =>
  state.years ? (state.years[0] === state.years[1] ? String(state.years[0]) : `${state.years[0]} bis ${state.years[1]}`) : '';

const svg = (name) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('class', 'i');
  s.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  s.append(use);
  return s;
};
function nameOf({ key, value }) {
  if (key === 'years') return yearText();
  if (key === 'q') return `„${value}“`;
  const label = labelOf(key, bare(value));
  if (value[0] === '-') return `ohne ${label}`;
  return key === 'source' ? `baut auf ${label}` : key === 'tag' ? `Schlagwort ${label}` : label;
}

// The line under the search field: filters the typed words could mean, then the active ones.
function drawStrip() {
  const active = activeFilters(state);
  const offers = state.q ? engine.suggest(state, options, 4) : [];
  $('presets').hidden = Boolean(active.length || state.q);
  const live = $('live');
  live.replaceChildren(
    ...offers.map((s) => {
      const what = s.filters.map(nameOf).join(' + ') + (s.rest ? ` und „${s.rest}“` : '');
      const b = el(
        'button',
        { type: 'button', className: 'pill offer', title: 'Als Filter verwenden' },
        svg('plus'),
        what,
        ' ',
        el('span', { textContent: num(s.count) }),
      );
      b.setAttribute('aria-label', `Filtern nach ${what}, ${s.count === 1 ? '1 Eintrag' : `${num(s.count)} Einträge`}`);
      b.addEventListener('click', () => {
        change(s.state, { reveal: true });
        q.focus({ preventScroll: true });
      });
      return b;
    }),
    ...active.map((a, i) => {
      const b = el('button', { type: 'button', className: `pill active${a.value[0] === '-' ? ' without' : ''}` }, nameOf(a), svg('zu'));
      b.setAttribute('aria-label', `Filter entfernen: ${nameOf(a)}`);
      b.addEventListener('click', () => {
        change(without(state, a));
        const left = live.querySelectorAll('.active');
        (left[Math.min(i, left.length - 1)] ?? q).focus({ preventScroll: true });
      });
      return b;
    }),
    ...(active.length > 1
      ? [
          el('button', {
            type: 'button',
            className: 'link',
            textContent: 'Alle entfernen',
            onclick: () => {
              clear();
              q.focus({ preventScroll: true });
            },
          }),
        ]
      : []),
  );
  for (const b of document.querySelectorAll('[data-reset]')) b.hidden = !active.length;
  $('fnum').hidden = !active.length;
  $('fnum').textContent = active.length;
}
const clear = () => change({ ...emptyState(), q: state.q, sort: state.sort });

// A search that names a municipality leads to its page first.
function drawPlaces() {
  const hits = state.q ? placesIn(places ?? [], state.q) : [];
  const node = $('orte');
  node.hidden = !hits.length;
  node.replaceChildren(
    ...hits.map((p) =>
      el(
        'a',
        { href: `ort/${p.slug}/` },
        el('b', { textContent: p.name }),
        el('span', { textContent: p.area }),
        el('span', { className: 'what', textContent: 'Welche Daten es über den Ort gibt und was man damit herausfinden kann' }),
      ),
    ),
  );
}

function drawEmpty() {
  const ways = engine.relax(state);
  $('relax').replaceChildren(
    ...(ways.length
      ? [
          el('p', {
            textContent: ways.length === 1 ? 'So gibt es wieder Treffer:' : 'So gibt es wieder Treffer, mit einem davon weniger:',
          }),
          el(
            'div',
            { className: 'ways' },
            ...ways.map((w) =>
              el(
                'button',
                { type: 'button', className: 'pill', onclick: () => change(w.state) },
                w.value[0] === '-' ? `${nameOf(w)} aufheben ` : `Ohne ${nameOf(w)} `,
                el('span', { textContent: num(w.count) }),
              ),
            ),
          ),
        ]
      : activeFilters(state).length || state.q
        ? [
            el('button', {
              type: 'button',
              className: 'btn',
              textContent: 'Suche und Filter leeren',
              onclick: () => change({ ...emptyState(), sort: state.sort }),
            }),
          ]
        : []),
  );
}

function render() {
  const result = engine.run(state);
  const total = result.hits.length;
  drawRows(result);
  drawFacets(result);
  drawStrip();
  drawPlaces();
  const all = rows.size;
  $('count').textContent = total === all ? `${num(all)} Einträge` : `${num(total)} von ${num(all)} Einträgen`;
  $('fdone').textContent = total ? `${total === 1 ? '1 Eintrag' : `${num(total)} Einträge`} zeigen` : 'Kein Eintrag passt';
  const notes = result.corrections.map((c) => `Nichts zu „${c.from}“ gefunden. Gezeigt wird „${c.to}“.`);
  if (failed && state.q)
    notes.push('Endpunkte, Ebenen und Datensätze der Quellen konnten nicht geladen werden. Durchsucht werden nur die Einträge selbst.');
  $('notice').textContent = notes.join(' ');
  $('notice').hidden = !notes.length;
  more.hidden = total <= limit;
  more.textContent = `Weitere ${num(Math.min(PAGE, total - limit))} von ${num(total - limit)} zeigen`;
  $('empty').hidden = total > 0;
  box.hidden = !total;
  if (!total) drawEmpty();
  sort.value = state.sort;
  box.dataset.sort = state.sort;
  sort.options[0].textContent = result.terms.some((t) => !t.neg) ? 'Beste Treffer' : 'Empfohlen';
}

// ---- Events ----

for (const g of groups) {
  for (const o of g.options) {
    o.input.addEventListener('change', () => change(toggle(state, g.key, o.value)));
    o.not.addEventListener('click', () => change(toggle(state, g.key, o.value, 'not')));
    if (g.key === 'land') {
      const shape = lands.find((l) => l.dataset.land === o.value);
      if (!shape) continue;
      shape.addEventListener('click', () => change(toggle(state, 'land', o.value)));
      for (const [from, to] of [
        [shape, o.li],
        [o.li, shape],
      ]) {
        from.addEventListener('pointerenter', () => to.classList.add('hover'));
        from.addEventListener('pointerleave', () => to.classList.remove('hover'));
      }
    }
  }
  g.all?.addEventListener('click', () => {
    g.open = !g.open;
    if (g.find) g.find.value = '';
    drawFacets(engine.run(state));
    if (g.open) g.find?.focus({ preventScroll: true });
  });
  g.find?.addEventListener('input', () => drawFacets(engine.run(state)));
}

function yearsFrom(a, b) {
  const years = [Math.min(a, b), Math.max(a, b)];
  return years[0] === span[0] && years[1] === span[1] ? null : years;
}
for (const input of [yFrom, yTo]) {
  // While dragging only the picture changes; letting go makes it a step in the history.
  input.addEventListener('input', () => {
    if (input === yFrom) yFrom.value = Math.min(yFrom.value, yTo.value);
    else yTo.value = Math.max(yFrom.value, yTo.value);
    state = { ...state, years: yearsFrom(Number(yFrom.value), Number(yTo.value)) };
    limit = PAGE;
    render();
  });
  input.addEventListener('change', () => {
    writeAddress(true);
    toResults(false);
  });
}
for (const bar of bars) {
  bar.addEventListener('click', () => {
    const year = Number(bar.dataset.year);
    const same = state.years && state.years[0] === year && state.years[1] === year;
    change({ ...state, years: same ? null : [year, year] });
  });
}

q.addEventListener('focus', loadResources, { once: true });
q.addEventListener('input', () => {
  loadResources();
  const starts = q.value.trim() && !state.q.trim();
  change({ ...state, q: q.value.trim() }, { typing: true, reveal: Boolean(starts) });
});
q.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    writeAddress(false);
    toResults(true);
  }
});
sort.addEventListener('change', () => change({ ...state, sort: sort.value }));
more.addEventListener('click', () => {
  const next = box.children.length;
  limit += PAGE;
  render();
  writeAddress(false);
  box.children[next]?.querySelector('.name').focus({ preventScroll: true });
});
for (const b of document.querySelectorAll('[data-reset]')) b.addEventListener('click', clear);
$('presets').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  change({ ...fromQuery(a.getAttribute('href').slice(1).split('#')[0], known), sort: state.sort }, { reveal: true });
  $('live').querySelector('.active')?.focus({ preventScroll: true });
});
box.addEventListener('click', (e) => {
  const a = e.target.closest('.tag');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  if (!state.tag.includes(a.dataset.tag)) change(toggle(state, 'tag', a.dataset.tag));
});

// On small screens the filter panel is a sheet from below, on wide ones a column beside the list.
$('fopen').addEventListener('click', () => facets.showModal());
$('fclose').addEventListener('click', () => facets.close());
$('fdone').addEventListener('click', () => facets.close());
facets.addEventListener('click', (e) => {
  if (e.target === facets) facets.close();
});
facets.addEventListener('close', () => toResults(false));
wide.addEventListener('change', () => {
  if (wide.matches && facets.open) facets.close();
});

const stuck = () => finder.classList.toggle('stuck', finder.getBoundingClientRect().top < 1);
addEventListener('scroll', stuck, { passive: true });
addEventListener('popstate', () => {
  readAddress();
  render();
});

readAddress();
render();
stuck();
// A link with a query from another page leads straight to the results.
if (toQuery(state) && !location.hash && !history.state) toResults(true);
