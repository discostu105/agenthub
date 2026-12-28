// Imprint and privacy page. Name and address come from "owner" in site.config.json; without them neither page is built.
import { config } from '../config.mjs';
import { page, section, sub } from './layout.mjs';
import { esc } from './text.mjs';

export function legalPages({ owner }) {
  const mail = `<a href="mailto:${esc(owner.email)}">${esc(owner.email)}</a>`;
  const who = `<p>${[owner.name, ...owner.address].map(esc).join('<br>')}<br>${mail}</p>`;
  const make = (id, title, description, body) => ({
    id,
    html: page({ title: `${title} | ${config.title}`, description, root: '../', active: id, body: sub({ root: '../', title, body }) }),
  });
  return [
    make(
      'impressum',
      'Impressum',
      `Wer ${config.title} betreibt und wie man Kontakt aufnimmt.`,
      `${section('betreiber', 'Medieninhaber und Betreiber', who)}
${section('richtung', 'Worum es hier geht', `<p>${esc(config.title)} ist ein privates Projekt ohne kommerzielles Interesse. Die Seite informiert unabhängig darüber, welche offenen Daten und Schnittstellen es in Österreich gibt, in welchem Zustand sie sind und was man damit machen kann.</p>`)}
${section(
  'inhalte',
  'Inhalte und Links',
  `<p>Viele Texte und Zahlen stammen aus fremden Quellen oder wurden automatisch erstellt. Sie können Fehler enthalten. Verbindlich ist immer die Quelle selbst.</p>
<p>Ist etwas falsch oder soll ein Eintrag weg, genügt eine E-Mail an ${mail}.</p>`,
)}
${section(
  'lizenz',
  'Lizenz',
  `<p>Der Programmcode steht unter der <a href="${esc(config.repo)}/blob/main/LICENSE">Apache License 2.0</a>.</p>
<p>Die eigenen Katalogtexte und Auswertungen stehen unter <a href="https://creativecommons.org/licenses/by/4.0/deed.de" rel="noopener">CC BY 4.0</a>. Du darfst sie verwenden und ändern, auch kommerziell, wenn du „${esc(config.title)}, agenthub.at“ als Quelle nennst.</p>
<p>Für Daten und Texte anderer Anbieter gelten deren Bedingungen, sie stehen beim jeweiligen Eintrag, soweit bekannt.</p>
<p>Die Schrift IBM Plex Sans steht unter der <a href="../assets/plex-LICENSE.txt">SIL Open Font License</a>.</p>`,
)}`,
    ),
    make(
      'datenschutz',
      'Datenschutz',
      `Welche Daten ${config.title} verarbeitet.`,
      `${section('kurz', 'Kurz gesagt', '<p>Diese Seite setzt keine eigenen Cookies und zeigt keine Werbung. Besuche werden mit Cloudflare Web Analytics gezählt, ohne dich wiederzuerkennen. Ein Konto gibt es nicht.</p>')}
${section('verantwortlich', 'Verantwortlich', who)}
${section(
  'hosting',
  'Aufruf der Seite',
  `<p>Die Seite liegt bei Cloudflare, Inc. (USA). Cloudflare verarbeitet beim Aufruf technische Daten wie IP-Adresse, Zeitpunkt, aufgerufene Adresse und Angaben zum Browser, um die Seite auszuliefern und vor Angriffen zu schützen. Dabei können Daten in die USA gelangen. Mehr dazu in der <a href="https://www.cloudflare.com/privacypolicy/" rel="noopener">Datenschutzerklärung von Cloudflare</a>.</p>
<p>Grundlage ist das berechtigte Interesse, die Seite sicher und zuverlässig anzubieten (Art. 6 Abs. 1 lit. f DSGVO).</p>`,
)}
${section(
  'statistik',
  'Besuchsstatistik',
  `<p>Um zu sehen, welche Seiten gelesen werden und woher Besuche kommen, verwendet die Seite Cloudflare Web Analytics. Dafür lädt dein Browser ein Skript von Cloudflare, Inc. (USA) und schickt technische Angaben dorthin: aufgerufene Seite, verweisende Website, Browser, Betriebssystem, Geräteart und Ladezeiten. Das Land wird aus der Verbindung abgeleitet, dabei wird auch deine IP-Adresse übertragen.</p>
<p>Ausgewertet werden nur Summen, zum Beispiel Aufrufe pro Seite. Laut <a href="https://developers.cloudflare.com/web-analytics/about/" rel="noopener">Cloudflare</a> werden dafür keine personenbezogenen Daten gesammelt. Wer nicht gezählt werden möchte, kann das Skript mit einem Werbeblocker sperren, die Seite funktioniert trotzdem.</p>
<p>Grundlage ist das berechtigte Interesse, die Seite zu verbessern (Art. 6 Abs. 1 lit. f DSGVO).</p>`,
)}
${section(
  'schnittstelle',
  'Schnittstelle und KI-Assistenten',
  `<p>Die Suche auf der Website läuft im Browser. Wer die Schnittstelle oder den MCP-Server verwendet, schickt seine Anfrage an den Server.</p>
<ul>
<li><strong>IP-Adresse:</strong> Sie wird kurz verwendet, um zu viele Anfragen zu bremsen, und nicht dauerhaft gespeichert.</li>
<li><strong>Suchen ohne Treffer:</strong> Ihre einzelnen Wörter werden mit dem Tag gezählt und nach höchstens 30 Tagen beim nächsten Zugriff gelöscht. Die ganze Frage und der Absender werden nicht gespeichert, die Wörter nicht veröffentlicht.</li>
<li><strong>Meldungen und Vorschläge:</strong> Gespeichert werden der Eintrag oder die vorgeschlagene Adresse und der Tag, ohne Absender. Beides ist öffentlich.</li>
<li><strong>Aktuelle Daten:</strong> Fragt ein Assistent etwa das Wetter ab, holt der Server es bei der Quelle. Sie bekommt die abgefragten Angaben, zum Beispiel den Ort, aber nicht deine IP-Adresse.</li>
<li><strong>Fahrstrecken:</strong> Verlangt ein Assistent bei Spritpreisen die Strecke auf der Straße, schickt der Server den Ausgangspunkt, auf etwa 100 Meter gerundet, und die Tankstellen an den Routendienst des FOSSGIS e.V. (Deutschland). Der Verein speichert Anfragen in Protokollen, siehe seine <a href="https://www.fossgis.de/datenschutzerkl%C3%A4rung/" rel="noopener">Datenschutzerklärung</a>. Deine IP-Adresse bekommt er nicht. Damit niemand das Tageslimit für alle verbraucht, zählt der Server je Absender mit und speichert dafür bis zu einem Tag eine täglich wechselnde Kennung, die aus der IP-Adresse berechnet wird, aber nicht die Adresse selbst. Das Ergebnis bleibt bis zu einem Tag bei Cloudflare zwischengespeichert, ohne Bezug zu dir.</li>
</ul>
<p>Grundlage ist auch hier das berechtigte Interesse, die Schnittstelle zu schützen und den Katalog zu verbessern.</p>`,
)}
${section('katalog', 'Personen im Katalog', '<p>Einträge nennen, wer eine Anwendung oder ein Projekt anbietet, manchmal mit Namen oder GitHub-Konto. Diese Angaben stammen aus öffentlichen Quellen wie data.gv.at und GitHub. Wer nicht genannt werden möchte, schreibt eine E-Mail.</p>')}
${section('email', 'E-Mail und GitHub', '<p>E-Mails werden über Cloudflare an ein Postfach bei Google (Gmail) weitergeleitet und nur verwendet, um zu antworten. Links zu GitHub und zu anderen Seiten führen zu deren Betreibern, dort gelten deren Regeln.</p>')}
${section(
  'rechte',
  'Deine Rechte',
  `<p>Du kannst Auskunft, Berichtigung, Löschung und Einschränkung verlangen und der Verarbeitung widersprechen. Eine E-Mail an ${mail} genügt. Beschweren kannst du dich bei der <a href="https://www.dsb.gv.at/" rel="noopener">österreichischen Datenschutzbehörde</a>.</p>
<p>Stand: Dezember 2026</p>`,
)}`,
    ),
  ];
}

// Every page as an address, for search engines.
export const sitemap = (site, files) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${files.map((f) => `<url><loc>${site}/${f.replace(/index\.html$/, '')}</loc></url>`).join('\n')}
</urlset>
`;
