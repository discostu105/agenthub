// Atlas: every source as a block of lines (one line per endpoint, map layer or dataset), every project as a chip,
// connected by "builds on" links. Drawn on a canvas so that thousands of lines stay smooth while panning and zooming.
(function () {
  var canvas = document.getElementById('atlas');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  var q = document.getElementById('aq');
  var status = document.getElementById('astatus');
  var panel = document.getElementById('apanel');
  var legend = document.getElementById('alegend');
  var THEMES = JSON.parse(canvas.dataset.themes);
  var themeById = {};
  THEMES.forEach(function (t) { themeById[t.id] = t; });

  var BG = '#0b1020', INK = '#e9edf5', MUTED = '#8e99b0';
  var BLOCKW = 210, ROWH = 5, CAP = 60, HEAD = 30, PAD = 8, GAP = 22, LANEGAP = 80, LANEHEAD = 46;
  // Sources are grouped by who provides them; colour still says what they are about.
  var LEVELS = [
    { id: 'bund', label: 'Bund' }, { id: 'land', label: 'Länder' }, { id: 'gemeinde', label: 'Städte und Gemeinden' },
    { id: 'forschung', label: 'Forschung' }, { id: 'unternehmen', label: 'Unternehmen' }, { id: 'community', label: 'Community' },
  ];
  var SRCW = 3000, CHIPW = 240, CHIPH = 24;
  var TYPE = { api: 'API', 'data-service': 'Datendienst', project: 'Projekt', product: 'Produkt' };

  var nodes = [], byId = {}, links = [], lanes = [];
  var world = { w: 1, h: 1 };
  var view = { x: 0, y: 0, k: 1 };
  var size = { w: 1, h: 1, dpr: 1 };
  var selected = null, selectedRow = null, themeFilter = '', words = [];

  function isSource(e) { return e.type === 'api' || e.type === 'data-service'; }

  function build(entries, resources) {
    entries.forEach(function (e) {
      var n = { id: e.id, name: e.name, type: e.type, theme: e.theme, level: e.provider.level, shown: [], summary: e.summary, provider: e.provider.name, score: e.score,
        builds: e.builds_on || [], used: e.used_by || [], source: isSource(e), rows: [],
        text: (e.name + ' ' + e.summary + ' ' + e.tags.join(' ') + ' ' + e.provider.name).toLowerCase(), hit: false, rowHits: 0 };
      nodes.push(n);
      byId[n.id] = n;
    });
    resources.forEach(function (r) {
      var n = byId[r[0]];
      if (!n) return;
      var label = r[3] || r[2];
      n.rows.push({ node: n, label: label, text: (r[2] + ' ' + r[3]).toLowerCase(), weight: r[4] || 0, x: 0, y: 0, w: 0, hit: false });
    });
    nodes.forEach(function (n) {
      n.builds.forEach(function (id) { if (byId[id]) links.push({ from: byId[id], to: n }); });
    });
  }

  // No block shows more than CAP lines, so one very active source cannot dwarf the rest; the header carries the full count.
  // While searching, matching lines move to the front so that hits beyond the cap stay visible.
  function placeRows(n) {
    var rows = n.rows;
    if (words.length) rows = rows.filter(function (r) { return r.hit; }).concat(rows.filter(function (r) { return !r.hit; }));
    n.shown = rows.slice(0, CAP);
    var max = n.shown.reduce(function (m, r) { return Math.max(m, r.weight); }, 0);
    n.shown.forEach(function (row, i) {
      row.x = n.x + PAD;
      row.y = n.y + HEAD + i * ROWH;
      row.w = max
        ? 14 + (BLOCKW - PAD * 2 - 14) * Math.sqrt(row.weight / max)
        : Math.min(BLOCKW - PAD * 2, 16 + row.label.length * 2.1);
    });
  }

  function layout() {
    var themeOrder = {};
    THEMES.forEach(function (t, i) { themeOrder[t.id] = i; });
    var groups = [];
    LEVELS.forEach(function (level) {
      var sources = nodes.filter(function (n) { return n.level === level.id && n.source; })
        .sort(function (a, b) { return themeOrder[a.theme] - themeOrder[b.theme] || b.rows.length - a.rows.length || b.score - a.score; });
      if (!sources.length) return;
      var cols = Math.min(6, Math.max(2, Math.ceil(Math.sqrt(sources.length * 1.4))));
      var width = cols * (BLOCKW + GAP) - GAP;
      var x = 0, y = LANEHEAD, shelfH = 0;
      sources.forEach(function (n) {
        n.w = BLOCKW;
        n.h = HEAD + (n.rows.length ? Math.min(n.rows.length, CAP) * ROWH + PAD : 8);
        if (x > 0 && x + n.w > width) { x = 0; y += shelfH + GAP; shelfH = 0; }
        n.gx = x; n.gy = y;
        x += n.w + GAP;
        shelfH = Math.max(shelfH, n.h);
      });
      groups.push({ label: level.label, sources: sources, w: width, h: y + shelfH });
    });

    var x0 = 0, y0 = 0, rowH = 0, sourcesW = 0;
    groups.forEach(function (g) {
      if (x0 > 0 && x0 + g.w > SRCW) { x0 = 0; y0 += rowH + LANEGAP; rowH = 0; }
      g.x = x0; g.y = y0;
      g.sources.forEach(function (n) { n.x = g.x + n.gx; n.y = g.y + n.gy; placeRows(n); });
      lanes.push({ label: g.label, color: '#c9d1e2', x: g.x, y: g.y });
      x0 += g.w + LANEGAP;
      rowH = Math.max(rowH, g.h);
      sourcesW = Math.max(sourcesW, g.x + g.w);
    });
    var sourcesH = y0 + rowH;

    // Projects flow into columns of the same height as the sources, theme after theme, breaking into a new column when full.
    var px = sourcesW + 620, colW = CHIPW + 46, step = CHIPH + 7;
    var limit = Math.max(sourcesH, 1400);
    var col = 0, py = 0;
    THEMES.forEach(function (theme) {
      var projects = nodes.filter(function (n) { return n.theme === theme.id && !n.source; }).sort(function (a, b) { return b.score - a.score; });
      if (!projects.length) return;
      if (py > 0 && py + LANEHEAD + step * 3 > limit) { col++; py = 0; }
      lanes.push({ label: theme.label, color: theme.color, themeId: theme.id, x: px + col * colW, y: py, small: true });
      py += LANEHEAD;
      projects.forEach(function (n) {
        if (py + CHIPH > limit) { col++; py = 0; }
        n.x = px + col * colW; n.y = py; n.w = CHIPW; n.h = CHIPH;
        py += step;
      });
      py += 30;
    });
    world.w = px + (col + 1) * colW - 46;
    world.h = limit;
  }

  function resize() {
    var rect = canvas.getBoundingClientRect();
    size.dpr = Math.min(window.devicePixelRatio || 1, 2);
    size.w = rect.width; size.h = rect.height;
    canvas.width = Math.round(rect.width * size.dpr);
    canvas.height = Math.round(rect.height * size.dpr);
    draw();
  }

  function fit() {
    var margin = 24;
    view.k = Math.min((size.w - margin * 2) / world.w, (size.h - margin * 2) / world.h);
    view.x = (size.w - world.w * view.k) / 2;
    // On narrow screens the details panel covers the lower part, so the picture sits at the top.
    view.y = size.w < 700 ? margin : (size.h - world.h * view.k) / 2;
    draw();
  }

  function zoomAt(sx, sy, factor) {
    var k = Math.min(12, Math.max(0.05, view.k * factor));
    view.x = sx - (sx - view.x) * (k / view.k);
    view.y = sy - (sy - view.y) * (k / view.k);
    view.k = k;
    draw();
  }

  function related(n) {
    var set = {};
    set[n.id] = true;
    n.builds.forEach(function (id) { set[id] = true; });
    n.used.forEach(function (id) { set[id] = true; });
    return set;
  }

  function isActive(n, hl) {
    if (hl && !hl[n.id]) return false;
    if (themeFilter && n.theme !== themeFilter) return false;
    if (words.length && !n.hit && !n.rowHits) return false;
    return true;
  }

  function fitText(text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    var cut = text;
    while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidth) cut = cut.slice(0, -1);
    return cut + '…';
  }

  function draw() {
    var k = view.k, dpr = size.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * view.x, dpr * view.y);
    var left = -view.x / k, top = -view.y / k, right = left + size.w / k, bottomEdge = top + size.h / k;
    var hl = selected ? related(selected) : null;
    var filtering = !!(hl || themeFilter || words.length);
    ctx.textBaseline = 'middle';

    lanes.forEach(function (lane) {
      var fontSize = lane.small ? 15 : Math.min(38, Math.max(20, 12 / k));
      if (lane.small && k * fontSize < 6.5) return;
      ctx.globalAlpha = themeFilter && lane.themeId && themeFilter !== lane.themeId ? 0.25 : 1;
      ctx.fillStyle = lane.color;
      ctx.font = '600 ' + fontSize + 'px Archivo, system-ui, sans-serif';
      ctx.fillText(lane.label, lane.x, lane.y + LANEHEAD / 2 - 4);
    });

    ctx.lineCap = 'round';
    // With hundreds of links each one is drawn fainter, so bundles read as density instead of a solid mass.
    var baseAlpha = filtering ? 0.6 : Math.max(0.16, Math.min(0.5, 60 / links.length));
    links.forEach(function (l) {
      var on = !filtering || (isActive(l.from, hl) && isActive(l.to, hl));
      var strong = hl && on;
      var a = l.from, b = l.to;
      var y1 = a.y + 15, y2 = b.y + (b.source ? 15 : b.h / 2), x1, x2, c1x, c1y, c2x, c2y;
      if (b.x >= a.x + a.w || b.x + b.w <= a.x) {
        var forward = b.x >= a.x + a.w;
        x1 = forward ? a.x + a.w : a.x;
        x2 = forward ? b.x : b.x + b.w;
        var dx = Math.max(90, Math.abs(x2 - x1) * 0.45) * (forward ? 1 : -1);
        c1x = x1 + dx; c1y = y1; c2x = x2 - dx; c2y = y2;
      } else {
        var down = b.y > a.y;
        x1 = a.x + 40; y1 = down ? a.y + a.h : a.y;
        x2 = b.x + 40; y2 = down ? b.y : b.y + b.h;
        var dy = Math.max(40, Math.abs(y2 - y1) * 0.5) * (down ? 1 : -1);
        c1x = x1; c1y = y1 + dy; c2x = x2; c2y = y2 - dy;
      }
      ctx.globalAlpha = on ? (strong ? 0.95 : baseAlpha) : 0.04;
      ctx.strokeStyle = themeById[l.from.theme].color;
      ctx.lineWidth = Math.max(strong ? 2.4 : 1.3, (strong ? 2 : 1.1) / k);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, x2, y2);
      ctx.stroke();
    });

    var showRowText = k * ROWH >= 8;
    nodes.forEach(function (n) {
      if (n.x > right || n.x + n.w < left || n.y > bottomEdge || n.y + n.h < top) return;
      var color = themeById[n.theme].color;
      var on = !filtering || isActive(n, hl);
      var isSel = selected === n;
      ctx.globalAlpha = on ? 1 : 0.13;
      ctx.fillStyle = isSel ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.045)';
      ctx.fillRect(n.x, n.y, n.w, n.h);
      ctx.strokeStyle = isSel ? INK : color;
      ctx.lineWidth = Math.max(isSel ? 2 : 1, (isSel ? 1.6 : 0.8) / k);
      ctx.strokeRect(n.x, n.y, n.w, n.h);
      ctx.fillStyle = color;
      ctx.fillRect(n.x, n.y, 4, n.source ? HEAD : n.h);

      var nameSize = n.source ? Math.min(24, Math.max(13, 10 / k)) : 13;
      if (k * nameSize >= 5.5) {
        ctx.fillStyle = INK;
        ctx.font = '600 ' + nameSize + 'px Archivo, system-ui, sans-serif';
        var total = n.rows.length > n.shown.length && k * 11 >= 6.5 ? String(n.rows.length) : '';
        ctx.fillText(fitText(n.name, n.w - 20 - (total ? 34 : 0)), n.x + 12, n.y + (n.source ? HEAD / 2 : n.h / 2) + 0.5);
        if (total) {
          ctx.fillStyle = MUTED;
          ctx.font = '11px Archivo, system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(total, n.x + n.w - 8, n.y + HEAD / 2 + 0.5);
          ctx.textAlign = 'left';
        }
      }

      for (var i = 0; i < n.shown.length; i++) {
        var row = n.shown[i];
        if (row.y > bottomEdge || row.y + ROWH < top) continue;
        var dim = words.length && !row.hit;
        var bright = (words.length && row.hit) || selectedRow === row;
        ctx.globalAlpha = (on ? 1 : 0.13) * (dim ? 0.16 : bright ? 1 : 0.62);
        ctx.fillStyle = bright ? '#ffffff' : color;
        if (showRowText) {
          ctx.font = (bright ? '600 ' : '') + '3.9px Archivo, system-ui, sans-serif';
          ctx.fillText(fitText(row.label + (row.weight ? '  ' + row.weight : ''), BLOCKW - PAD * 2), row.x, row.y + ROWH / 2);
        } else {
          ctx.fillRect(row.x, row.y + 1, row.w, ROWH - 2.2);
        }
      }
    });
    ctx.globalAlpha = 1;
  }

  function toWorld(sx, sy) { return { x: (sx - view.x) / view.k, y: (sy - view.y) / view.k }; }

  function pick(sx, sy) {
    var p = toWorld(sx, sy);
    for (var i = nodes.length - 1; i >= 0; i--) {
      var n = nodes[i];
      if (p.x < n.x || p.x > n.x + n.w || p.y < n.y || p.y > n.y + n.h) continue;
      if (view.k * ROWH >= 8 && p.y > n.y + HEAD) {
        for (var j = 0; j < n.shown.length; j++) {
          var r = n.shown[j];
          if (p.y >= r.y && p.y <= r.y + ROWH) return { node: n, row: r };
        }
      }
      return { node: n, row: null };
    }
    return null;
  }

  function el(tag, text, cls) {
    var node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }

  function names(ids) {
    var list = ids.map(function (id) { return byId[id] ? byId[id].name : id; });
    return list.length > 8 ? list.slice(0, 8).join(', ') + ' und ' + (list.length - 8) + ' weitere' : list.join(', ');
  }

  function showPanel() {
    panel.textContent = '';
    if (!selected) { panel.hidden = true; return; }
    var n = selected;
    panel.hidden = false;
    // The card goes to the side away from the selected block so it does not cover it.
    panel.classList.toggle('right', (n.x + n.w / 2) * view.k + view.x < size.w / 2);
    var close = el('button', 'Schließen', 'aclose');
    close.type = 'button';
    close.addEventListener('click', function () { select(null, null); });
    panel.appendChild(close);
    panel.appendChild(el('p', themeById[n.theme].label + ', ' + TYPE[n.type] + ', ' + n.provider, 'ameta'));
    panel.appendChild(el('h2', n.name));
    if (selectedRow) panel.appendChild(el('p', selectedRow.label + (selectedRow.weight ? ', ' + selectedRow.weight + ' Datensätze' : ''), 'arow'));
    panel.appendChild(el('p', n.summary));
    var facts = [];
    if (n.rows.length) facts.push(n.rows.length + ' Inhalte' + (n.rows.length > CAP ? ', im Bild die ersten ' + CAP : '') + (words.length ? ', davon ' + n.rowHits + ' Treffer' : ''));
    if (n.builds.length) facts.push('Baut auf: ' + names(n.builds));
    if (n.used.length) facts.push('Wird genutzt von ' + n.used.length + (n.used.length === 1 ? ' Eintrag: ' : ' Einträgen: ') + names(n.used));
    facts.forEach(function (f) { panel.appendChild(el('p', f, 'afact')); });
    var link = el('a', 'Eintrag öffnen', 'aopen');
    var query = selectedRow ? selectedRow.label : q.value.trim();
    link.href = '../e/' + n.id + '/' + (query && n.rows.length ? '?q=' + encodeURIComponent(query) : '');
    panel.appendChild(link);
  }

  function select(node, row) {
    selected = node; selectedRow = row;
    showPanel();
    draw();
  }

  function search() {
    words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    var rowTotal = 0, entryTotal = 0;
    nodes.forEach(function (n) {
      n.rowHits = 0;
      n.hit = words.length > 0 && words.every(function (w) { return n.text.indexOf(w) !== -1; });
      n.rows.forEach(function (r) {
        r.hit = words.length > 0 && words.every(function (w) { return r.text.indexOf(w) !== -1; });
        if (r.hit) n.rowHits++;
      });
      rowTotal += n.rowHits;
      if (n.hit || n.rowHits) entryTotal++;
      if (n.source && n.rows.length) placeRows(n);
    });
    status.textContent = words.length
      ? (entryTotal ? rowTotal + ' Inhalte in ' + entryTotal + (entryTotal === 1 ? ' Eintrag' : ' Einträgen') + ' leuchten auf' : 'Nichts gefunden. Die Suche prüft Namen, Beschreibungen und alle Inhalte.')
      : defaultStatus;
    if (selected) showPanel();
    draw();
  }

  // Pointer handling: one finger or the mouse pans, two fingers pinch, a short tap selects.
  var pointers = {}, moved = 0, pinch = 0;
  function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  canvas.addEventListener('pointerdown', function (e) {
    canvas.setPointerCapture(e.pointerId);
    pointers[e.pointerId] = pos(e);
    moved = 0; pinch = 0;
  });
  canvas.addEventListener('pointermove', function (e) {
    var prev = pointers[e.pointerId];
    if (!prev) return;
    var now = pos(e);
    var ids = Object.keys(pointers);
    if (ids.length === 1) {
      view.x += now.x - prev.x; view.y += now.y - prev.y;
      moved += Math.abs(now.x - prev.x) + Math.abs(now.y - prev.y);
      pointers[e.pointerId] = now;
      draw();
    } else if (ids.length === 2) {
      pointers[e.pointerId] = now;
      var a = pointers[ids[0]], b = pointers[ids[1]];
      var dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, dist / pinch);
      pinch = dist; moved = 99;
    }
  });
  function release(e) {
    var p = pointers[e.pointerId];
    delete pointers[e.pointerId];
    pinch = 0;
    if (p && moved < 6 && e.type === 'pointerup') {
      var hit = pick(p.x, p.y);
      select(hit ? hit.node : null, hit ? hit.row : null);
    }
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    var p = pos(e);
    zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });
  canvas.addEventListener('keydown', function (e) {
    var step = 60;
    if (e.key === 'ArrowLeft') view.x += step; else if (e.key === 'ArrowRight') view.x -= step;
    else if (e.key === 'ArrowUp') view.y += step; else if (e.key === 'ArrowDown') view.y -= step;
    else if (e.key === '+' || e.key === '=') return zoomAt(size.w / 2, size.h / 2, 1.25);
    else if (e.key === '-') return zoomAt(size.w / 2, size.h / 2, 0.8);
    else if (e.key === '0') return fit();
    else if (e.key === 'Escape') return select(null, null);
    else return;
    e.preventDefault();
    draw();
  });

  document.getElementById('azin').addEventListener('click', function () { zoomAt(size.w / 2, size.h / 2, 1.5); });
  document.getElementById('azout').addEventListener('click', function () { zoomAt(size.w / 2, size.h / 2, 1 / 1.5); });
  document.getElementById('afit').addEventListener('click', fit);
  q.addEventListener('input', search);

  THEMES.forEach(function (t) {
    var b = el('button', t.label, 'atheme');
    b.type = 'button';
    b.style.setProperty('--c', t.color);
    b.setAttribute('aria-pressed', 'false');
    b.dataset.theme = t.id;
    b.addEventListener('click', function () {
      themeFilter = themeFilter === t.id ? '' : t.id;
      Array.prototype.forEach.call(legend.children, function (c) { c.setAttribute('aria-pressed', String(c.dataset.theme === themeFilter)); });
      draw();
    });
    legend.appendChild(b);
  });

  var defaultStatus = '';
  Promise.all([
    fetch('../api/v1/catalog.json').then(function (r) { return r.json(); }),
    fetch('../api/v1/resources.json').then(function (r) { return r.json(); }),
  ]).then(function (data) {
    build(data[0].entries, data[1].resources);
    Array.prototype.forEach.call(legend.children, function (c) {
      if (!nodes.some(function (n) { return n.theme === c.dataset.theme; })) c.remove();
    });
    layout();
    defaultStatus = nodes.length + ' Einträge, ' + data[1].resources.length + ' Inhalte, ' + links.length + ' Verknüpfungen';
    status.textContent = defaultStatus;
    resize();
    fit();
    var initial = new URLSearchParams(location.search).get('q');
    if (initial) { q.value = initial; search(); }
    var preselect = byId[new URLSearchParams(location.search).get('e')];
    if (preselect) select(preselect, null);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
    new ResizeObserver(resize).observe(canvas);
  }).catch(function () {
    status.textContent = 'Der Atlas konnte nicht geladen werden. Die Liste auf der Startseite zeigt dieselben Daten.';
  });
})();
