import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPages } from '../scripts/check-dist.mjs';

const page = (body) => `<title>x</title>${body}`;
const check = (files, site = 'https://x.at') =>
  checkPages(
    Object.keys(files).filter((f) => f.endsWith('.html')),
    {
      site,
      read: (p) => files[p],
      has: (p) => p in files || `${p}index.html` in files || `${p}/index.html` in files,
    },
  );

test('Fertige Website: heile Seiten bleiben ohne Befund', () => {
  assert.deepEqual(
    check({
      'index.html': page(
        '<a href="e/a/#teil">a</a><a href="?art=api#oben">f</a><h1 id="oben"></h1><a href="https://woanders.at/fehlt">b</a><a href="mailto:x@x.at">m</a><img src="b.svg">',
      ),
      'e/a/index.html': page(
        '<h2 id="teil">Funktion undefined in JavaScript</h2><a href="../../">zurück</a><a href="https://x.at/b.svg">b</a>',
      ),
      'b.svg': '',
    }),
    [],
  );
  assert.deepEqual(
    check({ 'index.html': page('<a href="e/">e</a><a href="/hub/e/">e</a>'), 'e/index.html': page('') }, 'https://x.github.io/hub'),
    [],
  );
});

test('Fertige Website: tote Links, fehlende Anker und fehlende Werte fallen auf', () => {
  const found = (body) => check({ 'index.html': page(body), 'e/index.html': page('<p id="da"></p>') }).join('\n');
  assert.match(found('<a href="weg/">x</a>'), /Link ins Leere: \/weg\//);
  assert.match(found('<a href="https://x.at/weg">x</a>'), /Link ins Leere: \/weg/);
  assert.match(found('<a href="e/#fehlt">x</a>'), /Anker fehlt: \/e\/#fehlt/);
  assert.match(found('<p>undefined</p>'), /fehlender Wert/);
  assert.match(found('<a href="https://woanders.at/undefined/">x</a>'), /fehlender Wert/);
  assert.match(found('<b style="--w:1">NaN</b>'), /fehlender Wert/);
  assert.match(found('<p>[object Object]</p>'), /fehlender Wert/);
  assert.match(found('<i id="a"></i><i id="a"></i>'), /kommt mehrfach vor/);
  assert.match(check({ 'index.html': '<p></p>' }).join(), /kein Titel/);
});
