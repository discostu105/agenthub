// The badge that sources can put on their own site.
import { SITE_URL } from '../config.mjs';
import { projectsUsing } from '../katalog.mjs';
import { codeBox, icon } from './layout.mjs';
import { esc, num } from './text.mjs';

export function badgeSvg(count) {
  const left = 'Agent Hub Austria';
  const right = `${num(count)} ${count === 1 ? 'Projekt baut' : 'Projekte bauen'} darauf`;
  // Fonts differ between systems; textLength pins every text to the width the badge was laid out for.
  const width = (text) => Math.round(text.length * 6.4);
  const lw = 6 + 10 + 5 + width(left) + 7;
  const rw = 7 + width(right) + 7;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + rw}" height="20" role="img" aria-label="${esc(left)}: ${esc(right)}">
<title>${esc(left)}: ${esc(right)}</title>
<clipPath id="r"><rect width="${lw + rw}" height="20" rx="3"/></clipPath>
<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#0b1020"/><rect x="${lw}" width="${rw}" height="20" fill="#17704f"/></g>
<rect x="6" y="5" width="10" height="10" fill="#c8102e"/><rect x="6" y="8.33" width="10" height="3.33" fill="#fff"/>
<g fill="#fff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11"><text x="21" y="14" textLength="${width(left)}" lengthAdjust="spacingAndGlyphs">${esc(left)}</text><text x="${lw + 7}" y="14" textLength="${width(right)}" lengthAdjust="spacingAndGlyphs">${esc(right)}</text></g>
</svg>
`;
}

export function badgeSection(e, byId) {
  const n = projectsUsing(e, byId);
  if (!n) return '';
  const img = `${SITE_URL}/badge/${e.id}.svg`;
  const link = `${SITE_URL}/e/${e.id}/`;
  const alt = `${n} ${n === 1 ? 'Projekt baut' : 'Projekte bauen'} auf ${e.name} auf`;
  return `<details class="fold" id="abzeichen"><summary>Abzeichen für die eigene Website${icon('winkel')}</summary>
<p>Es zeigt, wie viele Projekte im Katalog auf ${esc(e.name)} aufbauen. Die Zahl wird täglich aktualisiert.</p>
<p><a href="${esc(link)}"><img src="../../badge/${e.id}.svg" alt="${esc(alt)}"></a></p>
${codeBox('HTML', `<a href="${esc(link)}"><img src="${esc(img)}" alt="${esc(alt)}"></a>`)}
${codeBox('Markdown', `[![${alt}](${img})](${link})`)}</details>`;
}
