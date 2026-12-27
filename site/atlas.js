// Atlas: three views on the same catalog.
//   Geflecht  - sources as blocks, the projects built on them as dots, joined by ribbons whose width is the number of projects
//   Landkarte - Austria at night: every municipality is a light, brighter the more it publishes; each leads to its page
//   Zeitreise - the Geflecht view with a year control, so the catalog can be watched growing
// Everything is drawn on one canvas so that thousands of marks stay smooth while panning and zooming.
(function () {
  const canvas = document.getElementById('atlas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const $ = function (id) {
    return document.getElementById(id);
  };
  const q = $('aq'),
    status = $('astatus'),
    panel = $('apanel'),
    legend = $('alegend'),
    tip = $('atip');
  const groupbar = $('agroup'),
    groupButtons = Array.prototype.slice.call(document.querySelectorAll('#agroup button'));
  const timebar = $('atime'),
    playButton = $('aplay'),
    yearInput = $('ayear'),
    yearLabel = $('ayearlabel');
  const tabs = Array.prototype.slice.call(document.querySelectorAll('.atabs button'));
  const presets = Array.prototype.slice.call(document.querySelectorAll('.apresets button'));

  const BG = '#0b1020',
    INK = '#e9edf5',
    MUTED = '#8e99b0',
    GROUP = '#c9d1e2',
    FONT = 'px Plex, system-ui, sans-serif';
  const BLOCKW = 210,
    ROWH = 5,
    CAP = 60,
    HEAD = 30,
    PAD = 8,
    GAP = 22,
    LANEGAP = 80,
    LANEHEAD = 46;
  const PITCH = 22,
    DOT = 8,
    CLABEL = 34,
    CGAP = 26;
  const LEVELS = [
    { id: 'eu', label: 'EU' },
    { id: 'bund', label: 'Bund' },
    { id: 'land', label: 'Länder' },
    { id: 'gemeinde', label: 'Städte und Gemeinden' },
    { id: 'forschung', label: 'Forschung' },
    { id: 'unternehmen', label: 'Unternehmen' },
    { id: 'community', label: 'Community' },
  ];
  const TYPE = { api: 'API', 'data-service': 'Datendienst', project: 'Anwendung', product: 'Produkt' };
  const MAPK = 420,
    LON0 = 9.45,
    LAT1 = 49.07,
    COS = Math.cos((47.7 * Math.PI) / 180);

  let THEMES = [],
    themeById = {},
    themeOrder = {};
  let nodes = [],
    byId = {},
    sources = [],
    projects = [],
    pubs = [],
    laender = {},
    places = {},
    capitals = {};
  let groups = [],
    clusters = [],
    landLabels = [],
    strip = null;
  const worlds = { flow: { w: 1, h: 1 }, map: { w: 1, h: 1 }, galaxy: { x: 0, y: 0, w: 1, h: 1 } };
  const cams = { flow: { x: 0, y: 0, k: 1 }, map: { x: 0, y: 0, k: 1 }, galaxy: { x: 0, y: 0, k: 1 } };
  let gclusters = [],
    ganim = null,
    gmode = 'quelle';
  const size = { w: 1, h: 1, dpr: 1 };
  const S = {
    view: 'flow',
    sel: null,
    row: null,
    pub: null,
    words: [],
    theme: '',
    ai: false,
    year: 9999,
    minYear: 2012,
    maxYear: 2026,
    portrait: false,
  };
  let timer = null,
    counts = { resources: 0, links: 0 };

  function camKey() {
    return S.view === 'map' ? 'map' : S.view === 'galaxy' ? 'galaxy' : 'flow';
  }
  function cam() {
    return cams[camKey()];
  }
  function world() {
    return worlds[camKey()];
  }
  function inTime(n) {
    return n.source || S.view !== 'time' || (n.year || S.minYear) <= S.year;
  }

  // ---------- data ----------
  function build(atlas, resources) {
    THEMES = atlas.themes;
    THEMES.forEach(function (t, i) {
      themeById[t.id] = t;
      themeOrder[t.id] = i;
    });
    laender = atlas.laender;
    places = atlas.places;
    capitals = atlas.capitals;
    atlas.entries.forEach(function (e) {
      const n = {
        id: e.id,
        name: e.name,
        type: e.type,
        theme: e.theme,
        level: e.level,
        provider: e.provider,
        land: e.land,
        place: e.place,
        ai: e.ai,
        score: e.score,
        year: e.year,
        summary: e.summary,
        builds: e.builds_on || [],
        used: e.used_by || [],
        source: e.type === 'api' || e.type === 'data-service',
        rows: [],
        shown: [],
        hit: false,
        rowHits: 0,
        text: (e.name + ' ' + e.summary + ' ' + e.provider + ' ' + (e.place || '')).toLowerCase(),
      };
      nodes.push(n);
      byId[n.id] = n;
      (n.source ? sources : projects).push(n);
    });
    resources.forEach(function (r) {
      const n = byId[r[0]];
      if (n) n.rows.push({ node: n, label: r[3] || r[2], text: (r[2] + ' ' + r[3]).toLowerCase(), weight: r[4] || 0, hit: false });
    });
    counts.resources = resources.length;
    nodes.forEach(function (n) {
      n.builds = n.builds.filter(function (id) {
        return byId[id];
      });
      n.used = n.used.filter(function (id) {
        return byId[id];
      });
      counts.links += n.builds.length;
    });
    pubs = atlas.towns.map(function (p) {
      return {
        name: p[0],
        land: p[1],
        lon: p[2],
        lat: p[3],
        count: p[4],
        slug: p[5],
        district: p[6],
        people: p[7],
        text: p[0].toLowerCase(),
        hit: false,
      };
    });
    const years = projects
      .map(function (n) {
        return n.year;
      })
      .filter(Boolean);
    S.maxYear = years.length ? Math.max.apply(null, years) : new Date().getFullYear();
    S.minYear = years.length ? Math.max(2010, Math.min.apply(null, years)) : S.maxYear;
    S.year = S.maxYear;
  }

  // ---------- Geflecht ----------
  function placeRows(n) {
    let rows = n.rows;
    if (S.words.length)
      rows = rows
        .filter(function (r) {
          return r.hit;
        })
        .concat(
          rows.filter(function (r) {
            return !r.hit;
          }),
        );
    n.shown = rows.slice(0, CAP);
    const max = n.shown.reduce(function (m, r) {
      return Math.max(m, r.weight);
    }, 0);
    n.shown.forEach(function (row, i) {
      row.x = n.x + PAD;
      row.y = n.y + HEAD + i * ROWH;
      row.w = max ? 14 + (BLOCKW - PAD * 2 - 14) * Math.sqrt(row.weight / max) : Math.min(BLOCKW - PAD * 2, 16 + row.label.length * 2.1);
    });
  }

  // Landscape screens get the arrangement that fills them best: several widths and cluster widths are tried.
  function layoutFlow() {
    if (S.portrait) return layoutWith(930, 0);
    let best = null,
      rect = canvas.getBoundingClientRect(),
      W = rect.width || 1400,
      H = rect.height || 700;
    [1600, 2100, 2600, 3100, 3600, 4200, 4800, 5600].forEach(function (wrap) {
      [18, 26, 36, 48, 64].forEach(function (cols) {
        layoutWith(wrap, cols);
        const k = Math.min(W / worlds.flow.w, H / worlds.flow.h);
        if (!best || k > best.k) best = { k: k, wrap: wrap, cols: cols };
      });
    });
    layoutWith(best.wrap, best.cols);
  }

  function layoutWith(wrap, clusterCols) {
    groups = [];
    clusters = [];
    let gx = 0,
      gy = 0,
      rowH = 0,
      sourcesW = 0;
    LEVELS.forEach(function (level) {
      const list = sources
        .filter(function (n) {
          return n.level === level.id;
        })
        .sort(function (a, b) {
          return themeOrder[a.theme] - themeOrder[b.theme] || b.rows.length - a.rows.length || b.score - a.score;
        });
      if (!list.length) return;
      const cols = Math.min(S.portrait ? 4 : 6, Math.max(2, Math.ceil(Math.sqrt(list.length * 1.4))));
      let width = cols * (BLOCKW + GAP) - GAP,
        x = 0,
        y = LANEHEAD,
        shelfH = 0;
      list.forEach(function (n) {
        n.w = BLOCKW;
        n.h = HEAD + (n.rows.length ? Math.min(n.rows.length, CAP) * ROWH + PAD : 8);
        if (x > 0 && x + n.w > width) {
          x = 0;
          y += shelfH + GAP;
          shelfH = 0;
        }
        n.gx = x;
        n.gy = y;
        x += n.w + GAP;
        shelfH = Math.max(shelfH, n.h);
      });
      const g = { label: level.label, list: list, w: width, h: y + shelfH };
      if (gx > 0 && gx + g.w > wrap) {
        gx = 0;
        gy += rowH + LANEGAP;
        rowH = 0;
      }
      g.x = gx;
      g.y = gy;
      list.forEach(function (n) {
        n.x = g.x + n.gx;
        n.y = g.y + n.gy;
        placeRows(n);
      });
      groups.push(g);
      gx += g.w + LANEGAP;
      rowH = Math.max(rowH, g.h);
      sourcesW = Math.max(sourcesW, g.x + g.w);
    });
    const sourcesH = gy + rowH;

    // Each project belongs to the cluster of the first source it builds on. Clusters are ordered like their sources,
    // so ribbons run roughly parallel instead of crossing.
    const bySource = {},
      loose = [];
    projects.forEach(function (p) {
      const first = p.builds.filter(function (id) {
        return byId[id].source;
      })[0];
      if (first) (bySource[first] = bySource[first] || []).push(p);
      else loose.push(p);
    });
    const order = function (a, b) {
      return (a.year || 0) - (b.year || 0) || b.score - a.score;
    };
    Object.keys(bySource).forEach(function (id) {
      clusters.push({ source: byId[id], list: bySource[id].sort(order) });
    });
    clusters.sort(function (a, b) {
      return S.portrait
        ? a.source.y - b.source.y || a.source.x - b.source.x
        : a.source.y + a.source.x * 0.02 - (b.source.y + b.source.x * 0.02);
    });
    if (loose.length) clusters.push({ source: null, list: loose.sort(order) });

    const cols = S.portrait ? Math.floor(sourcesW / PITCH) : clusterCols;
    let cx = S.portrait ? 0 : sourcesW + 520,
      cy = S.portrait ? sourcesH + 260 : 0;
    clusters.forEach(function (c) {
      c.cols = cols;
      c.x = cx;
      c.y = cy;
      c.rows = Math.ceil(c.list.length / cols);
      c.h = CLABEL + c.rows * PITCH;
      c.list.forEach(function (p, i) {
        p.cluster = c;
        p.index = i;
        p.x = c.x + (i % cols) * PITCH + PITCH / 2;
        p.y = c.y + CLABEL + Math.floor(i / cols) * PITCH + PITCH / 2;
      });
      cy += c.h + CGAP;
    });
    worlds.flow.w = S.portrait ? sourcesW : cx + cols * PITCH;
    worlds.flow.h = Math.max(sourcesH, cy - CGAP);
  }

  function visibleCount(c) {
    let n = 0;
    for (let i = 0; i < c.list.length; i++) if (inTime(c.list[i])) n++;
    return n;
  }

  function related(n) {
    const set = {};
    set[n.id] = true;
    n.builds.forEach(function (id) {
      set[id] = true;
    });
    n.used.forEach(function (id) {
      set[id] = true;
    });
    return set;
  }
  function filtering() {
    return !!(S.sel || S.theme || S.ai || S.words.length);
  }
  function isOn(n, hl) {
    if (hl && !hl[n.id]) return false;
    if (S.theme && n.theme !== S.theme) return false;
    if (S.ai && !n.ai) return false;
    if (S.words.length && !n.hit && !n.rowHits) return false;
    return true;
  }
  function fitText(text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let cut = text;
    while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidth) cut = cut.slice(0, -1);
    return cut + '…';
  }
  function label(text, x, y, sizePx, color, weight) {
    ctx.font = (weight || '600') + ' ' + sizePx + FONT;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  // Labels that must stay readable at any zoom: a dark rim lifts them off the marks, and a label that would run into
  // one already set is left out. Call them in order of importance. Returns whether the label was drawn.
  let taken = [];
  function clearLabels() {
    taken = [];
  }
  function reserve(x, y, w, h) {
    for (let i = 0; i < taken.length; i++) {
      const t = taken[i];
      if (x < t[0] + t[2] && x + w > t[0] && y < t[1] + t[3] && y + h > t[1]) return false;
    }
    taken.push([x, y, w, h]);
    return true;
  }
  function tag(lines, x, y, px, k, color, weight, force) {
    if (typeof lines === 'string') lines = [lines];
    // Drawn in screen pixels: a tiny font enlarged by the camera would lose its letter spacing.
    let c = cam(),
      sx = x * k + c.x,
      sy = y * k + c.y,
      step = px * 1.18,
      drawn = false;
    ctx.save();
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    ctx.font = (weight || '600') + ' ' + px + FONT;
    const w = lines.reduce(function (m, l) {
      return Math.max(m, ctx.measureText(l).width);
    }, 0);
    const left = ctx.textAlign === 'center' ? sx - w / 2 : sx;
    // y is the middle of the last line; further lines stand above it.
    if (reserve(left - 2, sy - (lines.length - 1) * step - step / 2, w + 4, lines.length * step) || force) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(11,16,32,0.88)';
      ctx.fillStyle = color;
      lines.forEach(function (l, i) {
        const ly = sy - (lines.length - 1 - i) * step;
        ctx.strokeText(l, sx, ly);
        ctx.fillText(l, sx, ly);
      });
      drawn = true;
    }
    ctx.restore();
    return drawn;
  }

  function ribbon(c, alpha) {
    const s = c.source,
      n = visibleCount(c);
    if (!s || !n) return;
    const t = Math.min(90, 4 + Math.sqrt(n) * 5);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = themeById[s.theme].color;
    ctx.beginPath();
    if (S.portrait) {
      const x1 = s.x + s.w / 2,
        y1 = s.y + s.h,
        x2 = c.x + 30 + t / 2,
        y2 = c.y + CLABEL - 4,
        dy = Math.max(80, (y2 - y1) * 0.5);
      ctx.moveTo(x1 - t / 2, y1);
      ctx.bezierCurveTo(x1 - t / 2, y1 + dy, x2 - t / 2, y2 - dy, x2 - t / 2, y2);
      ctx.lineTo(x2 + t / 2, y2);
      ctx.bezierCurveTo(x2 + t / 2, y2 - dy, x1 + t / 2, y1 + dy, x1 + t / 2, y1);
    } else {
      const ax = s.x + s.w,
        ay = s.y + Math.min(s.h, HEAD) / 2,
        bx = c.x - 10;
      const rowsNow = Math.ceil(n / c.cols) * PITCH,
        by = c.y + CLABEL + rowsNow / 2,
        te = Math.max(t, rowsNow);
      const dx = Math.max(120, (bx - ax) * 0.5);
      ctx.moveTo(ax, ay - t / 2);
      ctx.bezierCurveTo(ax + dx, ay - t / 2, bx - dx, by - te / 2, bx, by - te / 2);
      ctx.lineTo(bx, by + te / 2);
      ctx.bezierCurveTo(bx - dx, by + te / 2, ax + dx, ay + t / 2, ax, ay + t / 2);
    }
    ctx.closePath();
    ctx.fill();
  }

  function thinLink(a, b, alpha, k) {
    const x1 = a.source ? a.x + a.w / 2 : a.x,
      y1 = a.source ? a.y + Math.min(a.h, HEAD) / 2 : a.y;
    const x2 = b.source ? b.x + b.w / 2 : b.x,
      y2 = b.source ? b.y + Math.min(b.h, HEAD) / 2 : b.y;
    const dx = (x2 - x1) * 0.5;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = themeById[a.theme].color;
    ctx.lineWidth = Math.max(1.6, 1.6 / k);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    if (S.portrait) ctx.bezierCurveTo(x1, y1 + (y2 - y1) * 0.5, x2, y2 - (y2 - y1) * 0.5, x2, y2);
    else ctx.bezierCurveTo(x1 + dx, y1, x2 - dx, y2, x2, y2);
    ctx.stroke();
  }

  function drawFlow(k, box) {
    const hl = S.sel ? related(S.sel) : null,
      filt = filtering();
    ctx.textBaseline = 'middle';
    clusters.forEach(function (c) {
      const on =
        !filt ||
        (c.source && isOn(c.source, hl)) ||
        c.list.some(function (p) {
          return isOn(p, hl);
        });
      ribbon(c, on ? (S.sel && c.source === S.sel ? 0.62 : filt ? 0.42 : S.portrait ? 0.2 : 0.3) : 0.05);
    });
    // Further links only for the current selection: a project's second and third source, or a source built on another source.
    if (S.sel) {
      S.sel.builds.forEach(function (id) {
        const b = byId[id];
        if (S.sel.source || !S.sel.cluster || S.sel.cluster.source !== b) thinLink(b, S.sel, 0.9, k);
      });
      if (S.sel.source)
        S.sel.used.forEach(function (id) {
          const u = byId[id];
          if ((u.source || !u.cluster || u.cluster.source !== S.sel) && inTime(u)) thinLink(S.sel, u, 0.75, k);
        });
    }

    const rowsText = k * ROWH >= 8,
      rowsBars = k * ROWH >= 1.5;
    sources.forEach(function (n) {
      if (n.x > box.r || n.x + n.w < box.l || n.y > box.b || n.y + n.h < box.t) return;
      const color = themeById[n.theme].color,
        on = !filt || isOn(n, hl),
        isSel = S.sel === n;
      ctx.globalAlpha = on ? 1 : 0.13;
      ctx.fillStyle = isSel ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)';
      ctx.fillRect(n.x, n.y, n.w, n.h);
      ctx.strokeStyle = isSel ? INK : color;
      ctx.lineWidth = Math.max(isSel ? 2 : 1, (isSel ? 1.8 : 0.9) / k);
      ctx.strokeRect(n.x, n.y, n.w, n.h);
      ctx.fillStyle = color;
      ctx.fillRect(n.x, n.y, 4, HEAD);
      const nameSize = Math.min(30, Math.max(13, 11 / k));
      if (k * nameSize >= 9.5) {
        ctx.font = '600 ' + nameSize + FONT;
        const total = n.rows.length > n.shown.length && k * 11 >= 6.5 ? String(n.rows.length) : '';
        ctx.fillStyle = INK;
        ctx.fillText(fitText(n.name, n.w - 20 - (total ? 34 : 0)), n.x + 12, n.y + HEAD / 2 + 0.5);
        if (total) {
          ctx.textAlign = 'right';
          label(total, n.x + n.w - 8, n.y + HEAD / 2 + 0.5, 11, MUTED, '400');
          ctx.textAlign = 'left';
        }
      }
      if (!n.shown.length) return;
      if (!rowsBars) {
        // From far away a filled area says "there is a lot in here" without drawing every line.
        ctx.globalAlpha = (on ? 1 : 0.13) * 0.2;
        ctx.fillStyle = color;
        ctx.fillRect(n.x + PAD, n.y + HEAD, n.w - PAD * 2, n.h - HEAD - PAD);
        return;
      }
      for (let i = 0; i < n.shown.length; i++) {
        const row = n.shown[i];
        if (row.y > box.b || row.y + ROWH < box.t) continue;
        const bright = (S.words.length && row.hit) || S.row === row,
          dim = S.words.length && !row.hit;
        ctx.globalAlpha = (on ? 1 : 0.13) * (dim ? 0.16 : bright ? 1 : 0.62);
        ctx.fillStyle = bright ? '#ffffff' : color;
        if (rowsText) {
          ctx.font = (bright ? '600 ' : '') + '3.9' + FONT;
          ctx.fillText(fitText(row.label + (row.weight ? '  ' + row.weight : ''), BLOCKW - PAD * 2), row.x, row.y + ROWH / 2);
        } else ctx.fillRect(row.x, row.y + 1, row.w, ROWH - 2.2);
      }
    });

    clusters.forEach(function (c) {
      if (c.x > box.r || c.x + c.cols * PITCH < box.l || c.y > box.b || c.y + c.h < box.t) return;
      const shownCount = visibleCount(c);
      if (!shownCount) return;
      const color = c.source ? themeById[c.source.theme].color : MUTED;
      const labelOn =
        !filt ||
        (c.source && isOn(c.source, hl)) ||
        c.list.some(function (p) {
          return isOn(p, hl);
        });
      ctx.globalAlpha = !shownCount ? 0.25 : labelOn ? 1 : 0.2;
      const fs = Math.min(30, Math.max(14, 11 / k));
      if (k * fs >= 9.5)
        label(
          fitText((c.source ? c.source.name : 'Ohne Verknüpfung zu einer Quelle') + '  ' + shownCount, c.cols * PITCH),
          c.x,
          c.y + CLABEL / 2 - 2,
          fs,
          color,
        );
      for (let i = 0; i < c.list.length; i++) {
        const p = c.list[i];
        if (!inTime(p)) continue;
        const on = !filt || isOn(p, hl),
          hit = S.words.length && p.hit;
        ctx.globalAlpha = on ? 1 : 0.12;
        ctx.fillStyle = themeById[p.theme].color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, S.sel === p ? DOT + 1.6 : DOT, 0, 6.2832);
        ctx.fill();
        if (hit || S.sel === p || (S.view === 'time' && p.year === S.year && S.year > S.minYear)) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(1.4, 1.4 / k);
          ctx.stroke();
        }
      }
      if (k * PITCH >= 70) {
        // Close enough that names fit under the dots.
        ctx.textAlign = 'center';
        c.list.forEach(function (p) {
          if (!inTime(p) || p.x < box.l || p.x > box.r || p.y < box.t || p.y > box.b) return;
          ctx.globalAlpha = !filt || isOn(p, hl) ? 0.95 : 0.2;
          label(fitText(p.name, PITCH - 1), p.x, p.y + DOT + 1.6, 2, INK, '400');
        });
        ctx.textAlign = 'left';
      }
    });
    flowLabels(k, hl, filt);
    ctx.globalAlpha = 1;
  }

  function short(name) {
    return name.length > 27 ? name.slice(0, 26).trim() + '…' : name;
  }
  // Seen from afar no name fits into its box. The most used sources and the largest groups get theirs at reading size.
  function flowLabels(k, hl, filt) {
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
    const small = size.w < 700;
    groups.forEach(function (g) {
      tag(g.label, g.x, g.y + LANEHEAD - 8 / k - 6, small ? 12 : 13, k, '#ffffff', '650', true);
    });
    if (k * Math.min(30, Math.max(14, 11 / k)) < 9.5) {
      clusters
        .slice()
        .sort(function (a, b) {
          return b.list.length - a.list.length;
        })
        .forEach(function (c) {
          const n = visibleCount(c);
          if (
            !n ||
            (filt &&
              !(
                (c.source && isOn(c.source, hl)) ||
                c.list.some(function (p) {
                  return isOn(p, hl);
                })
              ))
          )
            return;
          tag(
            short(c.source ? c.source.name : 'Ohne Verknüpfung') + '  ' + n,
            c.x,
            c.y + CLABEL - 8 / k,
            11.5,
            k,
            c.source ? themeById[c.source.theme].color : GROUP,
          );
        });
    }
    if (k * Math.min(30, Math.max(13, 11 / k)) < 9.5) {
      sources
        .slice()
        .sort(function (a, b) {
          return b.used.length - a.used.length || b.rows.length - a.rows.length;
        })
        .forEach(function (n) {
          if (n.used.length < 5 && n.rows.length < 300 && !filt) return;
          if (filt && !isOn(n, hl)) return;
          tag(short(n.name), n.x, n.y + 8 / k, 11, k, INK);
        });
    }
  }

  function pickFlow(p, k) {
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      if (p.x < c.x || p.x > c.x + c.cols * PITCH || p.y < c.y + CLABEL || p.y > c.y + c.h) continue;
      const index = Math.floor((p.y - c.y - CLABEL) / PITCH) * c.cols + Math.floor((p.x - c.x) / PITCH);
      const node = c.list[index];
      return node && inTime(node) ? { node: node } : null;
    }
    for (let j = sources.length - 1; j >= 0; j--) {
      const n = sources[j];
      if (p.x < n.x || p.x > n.x + n.w || p.y < n.y || p.y > n.y + n.h) continue;
      if (k * ROWH >= 8 && p.y > n.y + HEAD) {
        for (let r = 0; r < n.shown.length; r++) if (p.y >= n.shown[r].y && p.y <= n.shown[r].y + ROWH) return { node: n, row: n.shown[r] };
      }
      return { node: n };
    }
    return null;
  }

  // ---------- Landkarte ----------
  function project(lon, lat) {
    return [(lon - LON0) * COS * MAPK, (LAT1 - lat) * MAPK];
  }

  const LABELOFF = {
    Wien: [0, -70],
    Oberösterreich: [-60, 70],
    Tirol: [-60, 60],
    Salzburg: [30, 60],
    Niederösterreich: [-40, -110],
    Steiermark: [-120, -20],
    Kärnten: [-60, -20],
    Burgenland: [30, 40],
    Vorarlberg: [0, 60],
  };
  function layoutMap() {
    let maxX = 0,
      maxY = 0;
    landLabels = Object.keys(laender).map(function (name) {
      const ring = laender[name].reduce(function (a, b) {
        return b.length > a.length ? b : a;
      });
      let sx = 0,
        sy = 0;
      ring.forEach(function (pt) {
        const xy = project(pt[0], pt[1]);
        sx += xy[0];
        sy += xy[1];
        maxX = Math.max(maxX, xy[0]);
        maxY = Math.max(maxY, xy[1]);
      });
      // A little off the middle where a capital and its entries would lie under the name.
      const off = LABELOFF[name] || [0, 0];
      return { name: name, x: sx / ring.length + off[0], y: sy / ring.length + off[1] };
    });
    pubs.forEach(function (p) {
      const xy = project(p.lon, p.lat);
      p.x = xy[0];
      p.y = xy[1];
      p.r = 1.2 + Math.sqrt(p.count) * 0.34;
    });
    pubs.sort(function (a, b) {
      return a.count - b.count;
    });

    // Entries that belong to a place or a state spiral around it; nationwide ones line up below the map.
    const anchors = {},
      national = [];
    nodes.forEach(function (n) {
      const key = n.place && places[n.place] ? n.place : capitals[n.land];
      if (!key || !places[key]) {
        national.push(n);
        return;
      }
      (anchors[key] = anchors[key] || []).push(n);
    });
    Object.keys(anchors).forEach(function (key) {
      const c = project(places[key].lon, places[key].lat);
      const list = anchors[key].sort(function (a, b) {
        return (b.source ? 1 : 0) - (a.source ? 1 : 0) || b.score - a.score;
      });
      const start = list.length > 30 ? 16 : 9;
      list.forEach(function (n, i) {
        const radius = start + 5.4 * Math.sqrt(i),
          angle = i * 2.39996;
        n.mx = c[0] + radius * Math.cos(angle);
        n.my = c[1] + radius * Math.sin(angle);
      });
    });
    let pitch = 12,
      top = maxY + (S.portrait ? 210 : 110);
    if (S.portrait) {
      // On a tall screen the nationwide entries become a field that fills the space under the map.
      const rect = canvas.getBoundingClientRect(),
        room = maxX * (rect.height / Math.max(1, rect.width)) - top - 30;
      pitch = Math.max(19, Math.min(64, Math.floor(Math.sqrt((maxX * Math.max(room, 1)) / Math.max(1, national.length)) * 0.97)));
    }
    const cols = Math.floor(maxX / pitch);
    national.sort(function (a, b) {
      return (b.source ? 1 : 0) - (a.source ? 1 : 0) || themeOrder[a.theme] - themeOrder[b.theme] || b.score - a.score;
    });
    national.forEach(function (n, i) {
      n.mx = (i % cols) * pitch + pitch / 2;
      n.my = top + Math.floor(i / cols) * pitch + pitch / 2;
      n.ms = Math.max(1, pitch / 19);
    });
    strip = { y: top - (S.portrait ? 60 : 34), count: national.length };
    worlds.map.w = maxX;
    worlds.map.h = top + Math.ceil(national.length / cols) * pitch + 10;
  }

  function drawMap(k, box) {
    const hl = S.sel ? related(S.sel) : null,
      filt = filtering();
    ctx.lineJoin = 'round';
    Object.keys(laender).forEach(function (name) {
      ctx.beginPath();
      laender[name].forEach(function (ring) {
        ring.forEach(function (pt, i) {
          const xy = project(pt[0], pt[1]);
          if (i) ctx.lineTo(xy[0], xy[1]);
          else ctx.moveTo(xy[0], xy[1]);
        });
        ctx.closePath();
      });
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#10182c';
      ctx.fill('evenodd');
      ctx.strokeStyle = '#34405f';
      ctx.lineWidth = Math.max(1, 1 / k);
      ctx.stroke();
    });

    // Lights: a soft halo plus a bright core, added up where they overlap. Marks grow more slowly than the map when zooming in.
    const searching = S.words.length > 0,
      s = k > 1 ? Math.pow(k, -0.7) : 1;
    ctx.globalCompositeOperation = 'lighter';
    pubs.forEach(function (p) {
      if (p.x < box.l - 30 || p.x > box.r + 30 || p.y < box.t - 30 || p.y > box.b + 30) return;
      ctx.globalAlpha = (searching && !p.hit) || S.sel ? 0.2 : 1;
      // No data of its own: an unlit dot.
      if (!p.count) {
        ctx.fillStyle = 'rgba(142,153,176,0.75)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.3 * s, 0, 6.2832);
        ctx.fill();
        return;
      }
      ctx.fillStyle = 'rgba(255,196,100,0.16)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 2.7 * s, 0, 6.2832);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,236,190,0.95)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, (p.r * 0.5 + 0.7) * s, 0, 6.2832);
      ctx.fill();
    });
    ctx.globalCompositeOperation = 'source-over';
    pubs.forEach(function (p) {
      if (!(p.hit || S.pub === p)) return;
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2 / k;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * s + 5 / k, 0, 6.2832);
      ctx.stroke();
    });

    ctx.textBaseline = 'middle';
    nodes.forEach(function (n) {
      if (n.mx < box.l || n.mx > box.r || n.my < box.t || n.my > box.b) return;
      const on = !filt || isOn(n, hl);
      ctx.globalAlpha = on ? 1 : 0.14;
      ctx.fillStyle = themeById[n.theme].color;
      const z = s * (n.ms || 1);
      if (n.source) ctx.fillRect(n.mx - 4 * z, n.my - 4 * z, 8 * z, 8 * z);
      else {
        ctx.beginPath();
        ctx.arc(n.mx, n.my, 3.3 * z, 0, 6.2832);
        ctx.fill();
      }
      if (S.sel === n || (S.words.length && n.hit)) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.4, 1.4 / k);
        ctx.beginPath();
        ctx.arc(n.mx, n.my, 7 * z, 0, 6.2832);
        ctx.stroke();
      }
    });
    if (S.sel) {
      ctx.lineWidth = Math.max(1.2, 1.2 / k);
      S.sel.builds.concat(S.sel.used).forEach(function (id) {
        const o = byId[id];
        ctx.globalAlpha = 0.7;
        ctx.strokeStyle = themeById[S.sel.theme].color;
        const mx = (S.sel.mx + o.mx) / 2,
          my = (S.sel.my + o.my) / 2 - Math.abs(S.sel.mx - o.mx) * 0.18 - 20;
        ctx.beginPath();
        ctx.moveTo(S.sel.mx, S.sel.my);
        ctx.quadraticCurveTo(mx, my, o.mx, o.my);
        ctx.stroke();
      });
    }

    ctx.globalAlpha = 1;
    // Place names appear as you zoom in: first the most active municipalities, then all.
    const minCount = k >= 4.2 ? 0 : k >= 2.2 ? 45 : k >= 1.2 ? 140 : 100000;
    if (strip) tag('Österreichweit: ' + strip.count + ' Einträge ohne festen Ort', 0, strip.y, 13, k, INK, '600', true);
    if (k < 1.5) {
      ctx.textAlign = 'center';
      landLabels.forEach(function (l) {
        tag(l.name, l.x, l.y, size.w < 700 ? 11 : 14, k, '#ffffff');
      });
      ctx.textAlign = 'left';
    }
    for (let i = pubs.length - 1; i >= 0; i--) {
      const p = pubs[i],
        chosen = p.hit || S.pub === p;
      if (p.count < minCount && !chosen) continue;
      if (p.x < box.l || p.x > box.r || p.y < box.t || p.y > box.b) continue;
      tag(p.name, p.x + p.r * s + 5 / k, p.y, 11.5, k, chosen ? '#ffffff' : '#d5dbe8', chosen ? '600' : '500', S.pub === p);
    }
  }

  function pickMap(p, k) {
    let best = null,
      bestD = 10 / k + (k > 1 ? 1 : 3);
    nodes.forEach(function (n) {
      const d = Math.hypot(n.mx - p.x, n.my - p.y) / (n.ms || 1);
      if (d < bestD) {
        bestD = d;
        best = { node: n };
      }
    });
    // Whatever lies closer to the pointer wins, an entry or a municipality.
    if (!best) bestD = 1e9;
    pubs.forEach(function (pub) {
      const d = Math.hypot(pub.x - p.x, pub.y - p.y);
      if (d < pub.r * (k > 1 ? Math.pow(k, -0.7) : 1) + 8 / k && d < bestD) {
        bestD = d;
        best = { pub: pub };
      }
    });
    return best;
  }

  // ---------- Galaxie ----------
  // Every entry is a circle. Its size says how much is built on it, its colour is its theme.
  // Circles are packed into clusters, either by theme or around the source they build on.
  const GOLDEN = 2.39996;
  function pack(items, slack) {
    let cum = 0;
    items.forEach(function (it, i) {
      const area = Math.PI * it.r * it.r * slack,
        R = i ? Math.sqrt((cum + area / 2) / Math.PI) : 0;
      cum += area;
      it.x = R * Math.cos(i * GOLDEN);
      it.y = R * Math.sin(i * GOLDEN);
    });
    return items;
  }
  // Pushes overlapping circles apart until none overlap. Heavy circles move less than light ones, and a gentle pull
  // towards the middle during the first rounds keeps the cluster compact. The last rounds only separate.
  function relax(items, gap, rounds, fixFirst, pull, pullY) {
    const n = items.length,
      mass = items.map(function (it) {
        return it.r * it.r;
      });
    for (let round = 0; round < rounds; round++) {
      let worst = 0;
      for (let i = 0; i < n; i++) {
        const a = items[i];
        for (let j = i + 1; j < n; j++) {
          const b = items[j],
            dx = b.x - a.x,
            dy = b.y - a.y,
            min = a.r + b.r + gap;
          if (dx >= min || dx <= -min || dy >= min || dy <= -min) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 >= min * min) continue;
          const d = Math.sqrt(d2) || 0.01,
            over = min - d,
            share = fixFirst && i === 0 ? 0 : mass[j] / (mass[i] + mass[j]);
          if (over > worst) worst = over;
          const ux = dx / d,
            uy = dy / d;
          a.x -= ux * over * share;
          a.y -= uy * over * share;
          b.x += ux * over * (1 - share);
          b.y += uy * over * (1 - share);
        }
      }
      const pulling = pull && round < rounds * 0.55;
      if (pulling)
        for (let m = fixFirst ? 1 : 0; m < n; m++) {
          items[m].x *= pull;
          items[m].y *= pullY || pull;
        }
      if (!pulling && worst < 0.15) break;
    }
  }

  function layoutGalaxy(mode, animate) {
    gmode = mode;
    const byKey = {},
      order = [];
    const add = function (key, label, color, n, first) {
      if (!byKey[key]) {
        byKey[key] = { key: key, label: label, color: color, list: [] };
        order.push(byKey[key]);
      }
      if (first) byKey[key].list.unshift(n);
      else byKey[key].list.push(n);
    };
    nodes.forEach(function (n) {
      n.gr = n.source ? 8 + 3.3 * Math.sqrt(n.used.length) : 5;
      if (mode === 'thema') return add(n.theme, themeById[n.theme].label, themeById[n.theme].color, n);
      if (n.source && n.used.length) return add(n.id, n.name, themeById[n.theme].color, n, true);
      const first = n.source
        ? null
        : n.builds.filter(function (id) {
            return byId[id].source;
          })[0];
      if (first) add(first, byId[first].name, themeById[byId[first].theme].color, n);
      else if (n.source) add('_quellen', 'Quellen, auf denen noch nichts aufbaut', MUTED, n);
      else add('_frei', 'Ohne Verknüpfung zu einer Quelle', MUTED, n);
    });
    order.forEach(function (c) {
      // The source a cluster is named after stays in the middle; everything else is sorted by size.
      const head = mode === 'quelle' && byId[c.key] ? c.list.shift() : null;
      c.list.sort(function (a, b) {
        return b.gr - a.gr || b.score - a.score;
      });
      if (head) c.list.unshift(head);
      const items = c.list.map(function (n) {
        return { n: n, r: n.gr, x: 0, y: 0 };
      });
      pack(items, 1.5);
      relax(items, 2.4, 260, !!head, 0.985);
      c.r =
        items.reduce(function (m, it) {
          return Math.max(m, Math.sqrt(it.x * it.x + it.y * it.y) + it.r);
        }, 0) + 16;
      c.items = items;
    });
    // Small clusters claim a little more room than they fill, so their labels do not run into each other.
    order.forEach(function (c) {
      c.real = c.r;
      c.r = Math.max(c.r, 54);
      c.head = mode === 'quelle' && byId[c.key] ? byId[c.key] : null;
    });
    order.sort(function (a, b) {
      return b.r - a.r;
    });
    pack(order, 1.5);
    // Stretch the arrangement towards the shape of the screen, then push overlapping clusters apart.
    const rect = canvas.getBoundingClientRect(),
      stretch = Math.sqrt(Math.max(0.5, Math.min(2.2, (rect.width || 1) / Math.max(1, rect.height))));
    order.forEach(function (c) {
      c.x *= stretch;
      c.y /= stretch;
    });
    // Pulling harder along the short side of the screen flattens the whole arrangement into its shape.
    const wide = stretch >= 1,
      soft = 0.997,
      hard = 1 - (0.035 * Math.abs(stretch * stretch - 1)) / 1.2 - 0.004;
    relax(order, 40, 400, false, wide ? soft : hard, wide ? hard : soft);
    order.forEach(function (c) {
      c.r = c.real;
    });
    let l = 1e9,
      tp = 1e9,
      r = -1e9,
      b = -1e9;
    order.forEach(function (c) {
      c.items.forEach(function (it) {
        it.n.tx = c.x + it.x;
        it.n.ty = c.y + it.y;
      });
      l = Math.min(l, c.x - c.r);
      r = Math.max(r, c.x + c.r);
      tp = Math.min(tp, c.y - c.r - 34);
      b = Math.max(b, c.y + c.r);
      delete c.items;
    });
    gclusters = order;
    worlds.galaxy = { x: l, y: tp, w: r - l, h: b - tp };
    const still =
      !animate ||
      /[?&]motion=0/.test(location.search) ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    nodes.forEach(function (n) {
      n.fx = n.px === undefined ? 0 : n.px;
      n.fy = n.py === undefined ? 0 : n.py;
      if (still) {
        n.px = n.tx;
        n.py = n.ty;
      }
    });
    if (ganim) cancelAnimationFrame(ganim.id);
    ganim = null;
    if (still) return;
    ganim = { start: performance.now(), id: 0 };
    const step = function (now) {
      const t = Math.min(1, (now - ganim.start) / 900),
        e = 1 - Math.pow(1 - t, 3);
      nodes.forEach(function (n) {
        n.px = n.fx + (n.tx - n.fx) * e;
        n.py = n.fy + (n.ty - n.fy) * e;
      });
      ganim.t = e;
      if (S.view === 'galaxy') draw();
      if (t < 1) ganim.id = requestAnimationFrame(step);
      else ganim = null;
    };
    ganim.id = requestAnimationFrame(step);
  }

  function glow(x, y, inner, outer, color, alpha) {
    const g = ctx.createRadialGradient(x, y, inner, x, y, outer);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(11,16,32,0)');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, outer, 0, 6.2832);
    ctx.fill();
  }
  function wrap(text, width, maxLines) {
    let lines = [''];
    text.split(/\s+/).forEach(function (w) {
      const last = lines[lines.length - 1],
        trial = last ? last + ' ' + w : w;
      if (!last || ctx.measureText(trial).width <= width) lines[lines.length - 1] = trial;
      else lines.push(w);
    });
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] += '…';
    }
    return lines.map(function (l) {
      return fitText(l, width);
    });
  }

  // Sources are drawn as dark discs with a bright rim and their name inside, projects as small solid dots.
  // That keeps a cluster from turning into one wall of colour and makes the two kinds easy to tell apart.
  function drawGalaxy(k, box) {
    const hl = S.sel ? related(S.sel) : null,
      filt = filtering(),
      settle = ganim ? ganim.t || 0 : 1;
    const seen = function (n, pad) {
      return n.px + pad >= box.l && n.px - pad <= box.r && n.py + pad >= box.t && n.py - pad <= box.b;
    };
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    // A soft haze marks each cluster instead of a hard-edged disc.
    gclusters.forEach(function (c) {
      if (c.x + c.r * 1.3 < box.l || c.x - c.r * 1.3 > box.r || c.y + c.r * 1.3 < box.t || c.y - c.r * 1.3 > box.b) return;
      glow(c.x, c.y, c.r * 0.15, c.r * 1.25, c.color, 0.13 * settle);
    });
    if (S.sel) {
      ctx.lineWidth = 1 / k;
      ctx.strokeStyle = themeById[S.sel.theme].color;
      ctx.globalAlpha = 0.3;
      S.sel.builds.concat(S.sel.used).forEach(function (id) {
        const o = byId[id];
        ctx.beginPath();
        ctx.moveTo(S.sel.px, S.sel.py);
        ctx.lineTo(o.px, o.py);
        ctx.stroke();
      });
    }
    // Line widths are given in screen pixels, so rims stay fine at every zoom level.
    const line = Math.min(1.7 / k, 3.2);
    // Projects first, so the rims of the sources stay crisp on top of them.
    nodes.forEach(function (n) {
      if (n.source || !seen(n, n.gr)) return;
      const on = !filt || isOn(n, hl);
      ctx.globalAlpha = on ? 0.92 : 0.09;
      ctx.fillStyle = themeById[n.theme].color;
      ctx.beginPath();
      ctx.arc(n.px, n.py, n.gr, 0, 6.2832);
      ctx.fill();
    });
    nodes.forEach(function (n) {
      if (!n.source || !seen(n, n.gr * 1.7)) return;
      const on = !filt || isOn(n, hl),
        color = themeById[n.theme].color;
      if (on && n.used.length) glow(n.px, n.py, n.gr * 0.9, n.gr * 1.6, color, 0.28);
      ctx.globalAlpha = on ? 1 : 0.12;
      ctx.fillStyle = '#0f1629';
      ctx.beginPath();
      ctx.arc(n.px, n.py, n.gr, 0, 6.2832);
      ctx.fill();
      ctx.globalAlpha = on ? 0.16 : 0.03;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = on ? 1 : 0.12;
      ctx.strokeStyle = color;
      ctx.lineWidth = line;
      ctx.beginPath();
      ctx.arc(n.px, n.py, n.gr - line / 2, 0, 6.2832);
      ctx.stroke();
    });
    // Rings for the selection and for search hits.
    // Dimming everything else already shows the hits. Rings come on top only while they are few enough to read.
    const hitCount = S.words.length
      ? nodes.reduce(function (sum, n) {
          return sum + (n.hit ? 1 : 0);
        }, 0)
      : 0;
    nodes.forEach(function (n) {
      if (!(S.sel === n || (hitCount && hitCount <= 12 && n.hit)) || !seen(n, n.gr + 8)) return;
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2 / k;
      ctx.beginPath();
      ctx.arc(n.px, n.py, n.gr + 3.5 / k, 0, 6.2832);
      ctx.stroke();
    });
    // While a cluster carries its source's name above it, the source itself only shows how many projects build on it.
    const heads = {};
    gclusters.forEach(function (c) {
      if (c.head && k <= 2.6 && Math.max(10.5 / k, Math.min(30, c.r * 0.12)) * k >= 9.5) heads[c.head.id] = true;
    });
    // Names: inside a source as soon as it is large enough on screen, next to a project only when zoomed far in.
    nodes.forEach(function (n) {
      if (!seen(n, n.gr) || (filt && !isOn(n, hl))) return;
      const px = n.gr * k;
      if (heads[n.id]) {
        if (px < 13) return;
        const ns = Math.min(n.gr * 0.62, 20 / k);
        ctx.font = '700 ' + ns + FONT;
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(String(n.used.length), n.px, n.py + ns * 0.04);
        return;
      }
      if (n.source && px >= 26) {
        const fs = Math.max(Math.min(n.gr * 0.3, 13 / k), 9.5 / k),
          width = n.gr * 1.62;
        ctx.font = '600 ' + fs + FONT;
        const count = n.used.length && px >= 44,
          lines = wrap(n.name, width, Math.max(1, Math.floor((n.gr * (count ? 1.05 : 1.35)) / (fs * 1.2))));
        const block = lines.length * fs * 1.2 + (count ? fs * 1.15 : 0),
          y = n.py - block / 2 + fs * 0.6;
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        lines.forEach(function (text, i) {
          ctx.fillText(text, n.px, y + i * fs * 1.2);
        });
        if (count) {
          ctx.font = '400 ' + fs * 0.82 + FONT;
          ctx.fillStyle = themeById[n.theme].color;
          ctx.globalAlpha = 0.95;
          ctx.fillText(n.used.length + (n.used.length === 1 ? ' Projekt' : ' Projekte'), n.px, y + lines.length * fs * 1.2 + fs * 0.05);
        }
      } else if (!n.source && px >= 29) {
        const ps = Math.min(10.5 / k, n.gr * 0.3);
        ctx.font = '600 ' + ps + FONT;
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#0b1020';
        const pl = wrap(n.name, n.gr * 1.74, 4);
        pl.forEach(function (text, i) {
          ctx.fillText(text, n.px, n.py + (i - (pl.length - 1) / 2) * ps * 1.15);
        });
      }
    });
    // A name never covers one of the larger clusters.
    if (k <= 2.6)
      gclusters.forEach(function (c) {
        if (c.r * k > 16) taken.push([(c.x - c.r * 0.75) * k + cam().x, (c.y - c.r * 0.75) * k + cam().y, c.r * 1.5 * k, c.r * 1.5 * k]);
      });
    // Largest clusters first: where space runs out, the small ones wait until someone zooms in.
    if (k <= 2.6)
      gclusters.forEach(function (c) {
        const px = Math.max(11, Math.min(30, c.r * 0.12) * k),
          fs = px / k;
        ctx.font = '600 ' + fs + FONT;
        // Up to two lines, a little wider than the cluster, sitting just above it.
        const lines = wrap(c.label, Math.max(c.r * 2.6, 84 / k), 2);
        ctx.globalAlpha = settle;
        tag(lines, c.x, c.y - c.r - fs * 0.45, px, k, c.color === MUTED ? GROUP : c.color);
      });
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }

  function pickGalaxy(p, k) {
    let best = null,
      bestD = 1e9;
    nodes.forEach(function (n) {
      const d = Math.hypot(n.px - p.x, n.py - p.y) - Math.max(n.gr, 9 / k);
      if (d < 0 && d < bestD) {
        bestD = d;
        best = { node: n };
      }
    });
    return best;
  }

  // ---------- shared drawing, camera ----------
  function draw() {
    const c = cam(),
      k = c.k,
      dpr = size.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.textAlign = 'left';
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, size.w, size.h);
    clearLabels();
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * c.x, dpr * c.y);
    const box = { l: -c.x / k, t: -c.y / k, r: (size.w - c.x) / k, b: (size.h - c.y) / k };
    if (S.view === 'map') drawMap(k, box);
    else if (S.view === 'galaxy') drawGalaxy(k, box);
    else drawFlow(k, box);
    ctx.globalAlpha = 1;
  }

  function fitTo(x, y, w, h, margin, right) {
    const c = cam(),
      m = margin === undefined ? 24 : margin;
    right = right || 0;
    // The top strip stays free for the status line and the zoom buttons.
    const top = 44,
      below = !groupbar.hidden || !timebar.hidden ? 52 : 0;
    c.k = Math.min(12, Math.min((size.w - right - m * 2) / w, (size.h - top - below - m * 2) / h));
    c.x = (size.w - right - w * c.k) / 2 - x * c.k;
    c.y = top + (size.h - top - below - h * c.k) / 2 - y * c.k;
    draw();
  }
  function fit() {
    const w = world(),
      c = cam();
    // The portrait Geflecht is a tall page: fit its width and start at the top, the rest is one swipe away.
    if (S.portrait && S.view !== 'map' && S.view !== 'galaxy') {
      c.k = (size.w - 24) / w.w;
      c.x = 12;
      c.y = 64;
      draw();
      return;
    }
    // The names beside the project groups in the Geflecht run wider than the groups.
    fitTo(w.x || 0, w.y || 0, w.w, w.h, undefined, camKey() === 'flow' ? 130 : 0);
  }
  function zoomAt(sx, sy, factor) {
    const c = cam(),
      k = Math.min(S.view === 'map' ? 30 : 12, Math.max(0.04, c.k * factor));
    c.x = sx - (sx - c.x) * (k / c.k);
    c.y = sy - (sy - c.y) * (k / c.k);
    c.k = k;
    draw();
  }
  function resize() {
    const rect = canvas.getBoundingClientRect();
    size.dpr = Math.min(window.devicePixelRatio || 1, 2);
    size.w = rect.width;
    size.h = rect.height;
    canvas.width = Math.round(rect.width * size.dpr);
    canvas.height = Math.round(rect.height * size.dpr);
    const portrait = rect.width < 700 || rect.width < rect.height * 0.95;
    if (portrait !== S.portrait && nodes.length) {
      S.portrait = portrait;
      layoutFlow();
      layoutMap();
      layoutGalaxy(gmode, false);
      fit();
      return;
    }
    draw();
  }

  // ---------- panel, status ----------
  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function names(ids) {
    const list = ids.map(function (id) {
      return byId[id].name;
    });
    const max = size.w < 700 ? 3 : 8;
    return list.length > max ? list.slice(0, max).join(', ') + ' und ' + (list.length - max) + ' weitere' : list.join(', ');
  }
  function ownData(p) {
    return p.count.toLocaleString('de-AT') + (p.count === 1 ? ' eigener Datensatz' : ' eigene Datensätze');
  }

  function showPanel() {
    panel.textContent = '';
    if (!S.sel && !S.pub) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    const close = el('button', 'Schließen', 'aclose');
    close.type = 'button';
    close.addEventListener('click', function () {
      select(null);
    });
    panel.appendChild(close);
    if (S.pub) {
      const p = S.pub;
      panel.appendChild(el('p', p.name === 'Wien' ? 'Stadt und Land' : p.district + ', ' + p.land, 'ameta'));
      panel.appendChild(el('h2', p.name));
      panel.appendChild(
        el(
          'p',
          p.people.toLocaleString('de-AT') +
            ' Einwohner, ' +
            (p.count ? ownData(p) : 'keine eigenen Datensätze') +
            '. Kennzahlen, Datenquellen und Fragen zum Ort stehen auf seiner Seite.',
        ),
      );
      const a = el('a', 'Alles über ' + p.name, 'aopen');
      a.href = '../ort/' + p.slug + '/';
      panel.appendChild(a);
    } else {
      const n = S.sel;
      panel.appendChild(
        el('p', themeById[n.theme].label + ', ' + TYPE[n.type] + (n.year ? ', seit ' + n.year : '') + ', ' + n.provider, 'ameta'),
      );
      panel.appendChild(el('h2', n.name));
      if (S.row) panel.appendChild(el('p', S.row.label + (S.row.weight ? ', ' + S.row.weight + ' Datensätze' : ''), 'arow'));
      panel.appendChild(el('p', n.summary));
      const facts = [];
      if (n.rows.length)
        facts.push(
          n.rows.length +
            ' Inhalte' +
            (n.rows.length > CAP ? ', im Bild die ersten ' + CAP : '') +
            (S.words.length ? ', davon ' + n.rowHits + ' Treffer' : ''),
        );
      if (n.builds.length) facts.push('Baut auf: ' + names(n.builds));
      if (n.used.length)
        facts.push('Wird genutzt von ' + n.used.length + (n.used.length === 1 ? ' Eintrag: ' : ' Einträgen: ') + names(n.used));
      facts.forEach(function (f) {
        panel.appendChild(el('p', f, 'afact'));
      });
      const link = el('a', 'Eintrag öffnen', 'aopen');
      const query = S.row ? S.row.label : q.value.trim();
      link.href = '../e/' + n.id + '/' + (query && n.rows.length ? '?q=' + encodeURIComponent(query) : '');
      panel.appendChild(link);
    }
    panel.parentNode.scrollTop = 0;
  }

  function select(node, row, pub) {
    S.sel = node || null;
    S.row = row || null;
    S.pub = pub || null;
    showPanel();
    draw();
  }

  function updateStatus(extra) {
    let text;
    if (extra) text = extra;
    else if (S.view === 'map')
      text =
        pubs.length.toLocaleString('de-AT') +
        ' Gemeinden, davon ' +
        pubs
          .filter(function (p) {
            return p.count;
          })
          .length.toLocaleString('de-AT') +
        ' mit eigenen Datensätzen, ' +
        nodes.length +
        ' Einträge';
    else if (S.view === 'time') text = projects.filter(inTime).length + ' Projekte bis ' + S.year;
    else if (S.view === 'galaxy') text = nodes.length + ' Einträge in ' + gclusters.length + ' Gruppen';
    else text = sources.length + ' Quellen, ' + projects.length + ' Projekte, ' + counts.resources.toLocaleString('de-AT') + ' Inhalte';
    status.textContent = text;
  }

  function showTown(p) {
    S.pub = p;
    S.sel = null;
    showPanel();
    fitTo(p.x - 130, p.y - 80, 260, 160, 0);
    if (size.w < 700) {
      cam().y -= size.h * 0.22;
      draw();
    }
  }

  function search() {
    S.words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    let w = S.words,
      rowTotal = 0,
      entryTotal = 0,
      pubHits = [];
    const all = function (text) {
      return (
        w.length > 0 &&
        w.every(function (x) {
          return text.indexOf(x) !== -1;
        })
      );
    };
    nodes.forEach(function (n) {
      n.rowHits = 0;
      n.hit = all(n.text);
      n.rows.forEach(function (r) {
        r.hit = all(r.text);
        if (r.hit) n.rowHits++;
      });
      rowTotal += n.rowHits;
      if (n.hit || n.rowHits) entryTotal++;
      if (n.source && n.rows.length) placeRows(n);
    });
    pubs.forEach(function (p) {
      p.hit = all(p.text);
      if (p.hit) pubHits.push(p);
    });
    if (!w.length) updateStatus();
    else if (S.view === 'map') {
      updateStatus(
        pubHits.length
          ? pubHits.length +
              (pubHits.length === 1 ? ' Gemeinde' : ' Gemeinden') +
              ' und ' +
              entryTotal +
              (entryTotal === 1 ? ' Eintrag' : ' Einträge') +
              ' gefunden'
          : entryTotal
            ? entryTotal + (entryTotal === 1 ? ' Eintrag' : ' Einträge') + ' gefunden'
            : 'Keine Gemeinde und kein Eintrag mit diesem Namen.',
      );
      // A clear winner is brought into view: an exact name, or the only match.
      const exact =
        pubHits.filter(function (p) {
          return p.text === w.join(' ');
        })[0] || (pubHits.length === 1 ? pubHits[0] : null);
      if (exact) {
        showTown(exact);
        return;
      }
    } else
      updateStatus(
        entryTotal
          ? entryTotal + (entryTotal === 1 ? ' Eintrag' : ' Einträge') + ' und ' + rowTotal + ' Inhalte leuchten auf'
          : 'Nichts gefunden. Die Suche prüft Namen, Beschreibungen und alle Inhalte.',
      );
    if (S.sel) showPanel();
    draw();
  }

  // ---------- views, presets, time ----------
  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
      playButton.textContent = 'Abspielen';
    }
  }

  function setYear(year) {
    S.year = Math.max(S.minYear, Math.min(S.maxYear, year));
    yearInput.value = String(S.year);
    yearLabel.textContent = String(S.year);
    if (S.sel && !inTime(S.sel)) {
      S.sel = null;
      showPanel();
    }
    updateStatus();
    draw();
  }

  function setView(view, keepSelection) {
    stop();
    S.view = view;
    tabs.forEach(function (t) {
      t.setAttribute('aria-pressed', String(t.dataset.view === view));
    });
    timebar.hidden = view !== 'time';
    groupbar.hidden = view !== 'galaxy';
    q.placeholder = view === 'map' ? 'Gemeinde oder Eintrag suchen' : 'Suchen lässt Treffer aufleuchten';
    if (!keepSelection) {
      S.sel = null;
      S.row = null;
    }
    S.pub = null;
    if (view === 'time') {
      S.year = S.maxYear;
      yearInput.value = String(S.year);
      yearLabel.textContent = String(S.year);
    }
    showPanel();
    resize();
    // Geflecht and Zeitreise share a camera, but the year control takes room at the bottom.
    const first = !cam().fitted || (camKey() === 'flow' && !S.sel);
    if (first) {
      cam().fitted = true;
      fit();
    }
    // The first visit to the galaxy lets everything fly out from the middle into its place.
    if (view === 'galaxy' && first) {
      nodes.forEach(function (n) {
        n.px = 0;
        n.py = 0;
      });
      layoutGalaxy(gmode, true);
    }
    // On a tall screen the projects sit below the sources. The time view starts there, because that is where things appear.
    if (view === 'time' && S.portrait && clusters.length) {
      cam().y = 64 - clusters[0].y * cam().k;
    }
    if (S.words.length) search();
    else {
      updateStatus();
      draw();
    }
  }

  function focusOn(n) {
    // On a tall screen everything connected never fits legibly. Show the selected block at reading size instead.
    if (S.view === 'galaxy') {
      let gl = 1e9,
        gt = 1e9,
        gr = -1e9,
        gb = -1e9;
      Object.keys(related(n)).forEach(function (id) {
        const o = byId[id];
        gl = Math.min(gl, o.tx - o.gr);
        gt = Math.min(gt, o.ty - o.gr);
        gr = Math.max(gr, o.tx + o.gr);
        gb = Math.max(gb, o.ty + o.gr);
      });
      fitTo(gl, gt, gr - gl, gb - gt, 60);
      // On a phone the detail card covers the lower part, so the selection moves up.
      if (size.w < 700) {
        cam().y -= size.h * 0.17;
        draw();
      }
      return;
    }
    if (S.portrait && S.view !== 'map') {
      const c = cam();
      c.k = (size.w - 24) / world().w;
      c.x = 12;
      c.y = 60 - n.y * c.k;
      return draw();
    }
    const set = Object.keys(related(n)).map(function (id) {
      return byId[id];
    });
    let l = 1e9,
      t = 1e9,
      r = -1e9,
      b = -1e9,
      map = S.view === 'map';
    set.forEach(function (o) {
      const block = o.source && !map;
      const x = map ? o.mx - 8 : block ? o.x : o.x - DOT,
        y = map ? o.my - 8 : block ? o.y : o.y - DOT;
      const w = block ? o.w : 16,
        h = block ? o.h : 16;
      l = Math.min(l, x);
      t = Math.min(t, y);
      r = Math.max(r, x + w);
      b = Math.max(b, y + h);
    });
    fitTo(l, t, r - l, b - t, 50, map ? 0 : 130);
  }

  // On a phone the themes are a sheet; the button that opens it shows which one is chosen.
  const guide = $('aguide'),
    guideButton = document.querySelector('.athemes');
  function closeGuide() {
    if (guide.hidePopover && guide.matches(':popover-open')) guide.hidePopover();
  }
  function markTheme() {
    Array.prototype.forEach.call(legend.children, function (c) {
      c.setAttribute('aria-pressed', String(c.dataset.theme === S.theme));
    });
    guideButton.classList.toggle('on', !!S.theme);
    if (S.theme) guideButton.style.setProperty('--c', themeById[S.theme].color);
  }

  function preset(name) {
    presets.forEach(function (b) {
      b.setAttribute('aria-pressed', 'false');
    });
    S.ai = false;
    S.theme = '';
    q.value = '';
    S.words = [];
    markTheme();
    closeGuide();
    if (name === 'wien' && byId['wien-ogd']) {
      setView('flow');
      search();
      S.sel = byId['wien-ogd'];
      showPanel();
      focusOn(S.sel);
    } else if (name === 'ki') {
      setView('flow');
      S.ai = true;
      search();
      fit();
      updateStatus(
        nodes.filter(function (n) {
          return n.ai;
        }).length + ' Einträge mit KI-Bezug leuchten auf',
      );
      presets.forEach(function (b) {
        if (b.dataset.preset === 'ki') b.setAttribute('aria-pressed', 'true');
      });
    } else if (name === 'gemeinde') {
      setView('map');
      search();
      fit();
      q.focus();
      updateStatus('Gemeindenamen eingeben, zum Beispiel Engerwitzdorf');
    }
  }

  // ---------- interaction ----------
  let pointers = {},
    moved = 0,
    pinch = 0;
  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function pick(sx, sy) {
    const c = cam(),
      p = { x: (sx - c.x) / c.k, y: (sy - c.y) / c.k };
    return S.view === 'map' ? pickMap(p, c.k) : S.view === 'galaxy' ? pickGalaxy(p, c.k) : pickFlow(p, c.k);
  }
  canvas.addEventListener('pointerdown', function (e) {
    canvas.setPointerCapture(e.pointerId);
    pointers[e.pointerId] = pos(e);
    moved = 0;
    pinch = 0;
    tip.hidden = true;
  });
  canvas.addEventListener('pointermove', function (e) {
    const now = pos(e),
      prev = pointers[e.pointerId];
    if (!prev) {
      // Hovering with a mouse names what is under the pointer.
      if (e.pointerType !== 'mouse') return;
      const hit = pick(now.x, now.y);
      const text = hit
        ? hit.pub
          ? hit.pub.name + (hit.pub.count ? ', ' + ownData(hit.pub) : '')
          : hit.row
            ? hit.row.label
            : hit.node.name
        : '';
      tip.hidden = !text;
      tip.textContent = text;
      tip.style.left = Math.min(size.w - 240, now.x + 14) + 'px';
      tip.style.top = now.y + 16 + 'px';
      canvas.style.cursor = text ? 'pointer' : 'grab';
      return;
    }
    const ids = Object.keys(pointers),
      c = cam();
    if (ids.length === 1) {
      c.x += now.x - prev.x;
      c.y += now.y - prev.y;
      moved += Math.abs(now.x - prev.x) + Math.abs(now.y - prev.y);
      pointers[e.pointerId] = now;
      draw();
    } else if (ids.length === 2) {
      pointers[e.pointerId] = now;
      const a = pointers[ids[0]],
        b = pointers[ids[1]],
        dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, dist / pinch);
      pinch = dist;
      moved = 99;
    }
  });
  function release(e) {
    const p = pointers[e.pointerId];
    delete pointers[e.pointerId];
    pinch = 0;
    if (p && moved < 6 && e.type === 'pointerup') {
      const hit = pick(p.x, p.y);
      select(hit ? hit.node : null, hit ? hit.row : null, hit ? hit.pub : null);
    }
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', function () {
    tip.hidden = true;
  });
  canvas.addEventListener(
    'wheel',
    function (e) {
      e.preventDefault();
      const p = pos(e);
      zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
    },
    { passive: false },
  );
  canvas.addEventListener('keydown', function (e) {
    const c = cam(),
      step = 60;
    if (e.key === 'ArrowLeft') c.x += step;
    else if (e.key === 'ArrowRight') c.x -= step;
    else if (e.key === 'ArrowUp') c.y += step;
    else if (e.key === 'ArrowDown') c.y -= step;
    else if (e.key === '+' || e.key === '=') return zoomAt(size.w / 2, size.h / 2, 1.25);
    else if (e.key === '-') return zoomAt(size.w / 2, size.h / 2, 0.8);
    else if (e.key === '0') return fit();
    else if (e.key === 'Escape') return select(null);
    else return;
    e.preventDefault();
    draw();
  });

  $('azin').addEventListener('click', function () {
    zoomAt(size.w / 2, size.h / 2, 1.5);
  });
  $('azout').addEventListener('click', function () {
    zoomAt(size.w / 2, size.h / 2, 1 / 1.5);
  });
  $('afit').addEventListener('click', fit);
  q.addEventListener('input', search);
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      setView(t.dataset.view);
    });
  });
  presets.forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.getAttribute('aria-pressed') === 'true') {
        S.ai = false;
        b.setAttribute('aria-pressed', 'false');
        updateStatus();
        draw();
      } else preset(b.dataset.preset);
    });
  });
  function setGroup(mode, animate) {
    groupButtons.forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.group === mode));
    });
    layoutGalaxy(mode, animate);
    if (S.view === 'galaxy') {
      fit();
      updateStatus();
    }
  }
  groupButtons.forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.group !== gmode) setGroup(b.dataset.group, true);
    });
  });
  yearInput.addEventListener('input', function () {
    stop();
    setYear(Number(yearInput.value));
  });
  playButton.addEventListener('click', function () {
    if (timer) return stop();
    if (S.year >= S.maxYear) setYear(S.minYear);
    playButton.textContent = 'Anhalten';
    timer = setInterval(function () {
      if (S.year >= S.maxYear) stop();
      else setYear(S.year + 1);
    }, 850);
  });

  fetch('../api/v1/atlas.json')
    .then(function (r) {
      return r.json();
    })
    .then(function (atlas) {
      return fetch('../api/v1/resources.json')
        .then(function (r) {
          return r.json();
        })
        .then(function (res) {
          return [atlas, res.resources];
        });
    })
    .then(function (data) {
      build(data[0], data[1]);
      THEMES.forEach(function (t) {
        const count = nodes.filter(function (n) {
          return n.theme === t.id;
        }).length;
        if (!count) return;
        const b = el('button', t.label, 'atheme');
        b.type = 'button';
        b.appendChild(el('span', String(count)));
        b.style.setProperty('--c', t.color);
        b.setAttribute('aria-pressed', 'false');
        b.dataset.theme = t.id;
        b.addEventListener('click', function () {
          S.theme = S.theme === t.id ? '' : t.id;
          markTheme();
          closeGuide();
          draw();
        });
        legend.appendChild(b);
      });
      yearInput.min = String(S.minYear);
      yearInput.max = String(S.maxYear);
      yearInput.value = String(S.maxYear);
      yearLabel.textContent = String(S.maxYear);
      const rect = canvas.getBoundingClientRect();
      S.portrait = rect.width < 700 || rect.width < rect.height * 0.95;
      layoutFlow();
      layoutMap();
      const params = new URLSearchParams(location.search);
      const view = params.get('view');
      gmode = params.get('group') === 'thema' ? 'thema' : 'quelle';
      groupButtons.forEach(function (b) {
        b.setAttribute('aria-pressed', String(b.dataset.group === gmode));
      });
      layoutGalaxy(gmode, false);
      // The map is the start view. A link to one entry opens the Geflecht, where its connections are easier to follow.
      setView(view === 'flow' || view === 'time' || view === 'map' || view === 'galaxy' ? view : byId[params.get('e')] ? 'flow' : 'map');
      if (params.get('year')) setYear(Number(params.get('year')));
      if (params.get('q')) {
        q.value = params.get('q');
        search();
      }
      const town = pubs.filter(function (p) {
        return p.slug === params.get('ort');
      })[0];
      if (town) showTown(town);
      const pre = byId[params.get('e')];
      if (pre) {
        S.sel = pre;
        showPanel();
        if (params.get('focus')) focusOn(pre);
        else draw();
      }
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
      new ResizeObserver(resize).observe(canvas);
    })
    .catch(function () {
      status.textContent = 'Der Atlas konnte nicht geladen werden. Die Liste auf der Startseite zeigt dieselben Daten.';
    });
})();
