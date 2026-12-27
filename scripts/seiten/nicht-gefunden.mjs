// 404.html. It is served at any address, so everything on it needs a path from the top.
import { SITE_URL, config } from '../config.mjs';
import { viewOf } from '../karte.mjs';
import { LINKS, page, sub } from './layout.mjs';

export function notFoundPage() {
  const root = `${new URL(SITE_URL).pathname.replace(/\/$/, '')}/`;
  return page({
    title: `Nicht gefunden | ${config.title}`,
    description: 'Diese Seite gibt es nicht.',
    root,
    bodyClass: 'lost',
    body: sub({
      root,
      title: 'Hier ist das Licht ausgegangen',
      lede: 'Diese Seite gibt es nicht. Vielleicht wurde der Eintrag archiviert, weil seine Adresse 30 Tage lang nicht erreichbar war.',
      links: LINKS([
        ['Zum Katalog', `${root}#katalog`],
        ['Zur Karte', `${root}atlas/`],
      ]),
      view: { ...viewOf({ place: 'Linz' }), zoom: 2.2, label: 'nicht gefunden' },
      body: '',
    }),
  });
}
