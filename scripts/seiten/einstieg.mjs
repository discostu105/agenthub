// The page under /einstieg/: AI agents explained to people who know ChatGPT and nothing else.

// Plans, names and availability change often. Everything here was compared with the pages under `sources` on the day in `checked`.
// Prices are left out on purpose: "free", "subscription" or "by use" stays true for longer.
import { config } from '../config.mjs';
import { LINKS, codeBox, page, section, sub } from './layout.mjs';
import { dateDe, esc } from './text.mjs';
import { DAY } from '../lib.mjs';

export const TOOLS = {
  checked: '2026-12-23',
  groups: [
    {
      title: 'Im Browser oder als App',
      text: 'Hier fängst du am besten an. Du schreibst wie gewohnt in ein Chatfenster.',
      tools: [
        {
          name: 'Claude',
          maker: 'Anthropic, USA',
          url: 'https://claude.ai/',
          text: 'Chat, der sich mit fremden Diensten verbinden lässt, auch gratis. Der Modus „Cowork“ erledigt längere Aufgaben mit deinen Dateien, den gibt es nur im Abo.',
          cost: 'gratis mit Grenzen, sonst Abo',
          data: 'Daten auch in den USA',
          sources: [
            'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
            'https://support.claude.com/en/articles/13345190-get-started-with-claude-cowork',
            'https://www.anthropic.com/legal/privacy',
          ],
        },
        {
          name: 'ChatGPT',
          maker: 'OpenAI, USA',
          url: 'https://chatgpt.com/',
          text: 'Das kennst du schon. Der Agent darin heißt „Work“ und gehört zu den Bezahlabos: Er recherchiert, bedient Websites und erstellt Dateien.',
          cost: 'Chat gratis, Agent im Abo',
          data: 'Daten auch in den USA',
          sources: [
            'https://help.openai.com/en/articles/20001275-agentic-tools-in-chatgpt',
            'https://openai.com/policies/eu-privacy-policy/',
          ],
        },
        {
          name: 'Vibe',
          maker: 'Mistral, Frankreich',
          url: 'https://mistral.ai/',
          text: 'Früher „Le Chat“. Der europäische Anbieter in dieser Liste, mit einem Agenten für Alltagsaufgaben.',
          cost: 'gratis mit Grenzen, sonst Abo',
          data: 'Daten normalerweise in der EU',
          sources: [
            'https://mistral.ai/pricing/',
            'https://help.mistral.ai/en/articles/347629-where-do-you-store-my-data-or-my-organization-s-data',
          ],
        },
      ],
    },
    {
      title: 'Zum Programmieren',
      text: 'Diese Agenten lesen und ändern Dateien auf deinem Computer und führen Befehle aus. Der nächste Schritt, wenn du etwas bauen willst.',
      tools: [
        {
          name: 'Claude Code',
          maker: 'Anthropic, USA',
          url: 'https://code.claude.com/docs/en/overview',
          text: 'Läuft im Terminal, im Code-Editor, als App und im Browser.',
          cost: 'Abo oder nach Verbrauch',
          data: 'Quellcode nicht offen',
          sources: ['https://claude.com/pricing', 'https://code.claude.com/docs/en/overview'],
        },
        {
          name: 'Codex',
          maker: 'OpenAI, USA',
          url: 'https://learn.chatgpt.com/docs/pricing',
          text: 'Läuft als App, im Terminal, im Code-Editor und im Browser. In der App gibt es ein kleines Gratiskontingent.',
          cost: 'wenig gratis, sonst Abo',
          data: 'Terminalprogramm mit offenem Quellcode',
          sources: ['https://learn.chatgpt.com/docs/pricing', 'https://github.com/openai/codex'],
        },
        {
          name: 'Pi',
          maker: 'Earendil, Wien',
          url: '#oesterreich',
          text: 'Klein, offen und aus Österreich. Läuft im Terminal mit dem Sprachmodell deiner Wahl. Mehr dazu weiter unten.',
          cost: 'Programm gratis, das Modell zahlst du extra',
          data: 'Quellcode offen',
          sources: ['https://pi.dev/'],
        },
      ],
    },
  ],
};

export const TASKS = [
  {
    title: 'Günstig tanken',
    prompt:
      'Wo tanke ich rund um Hartberg gerade am günstigsten Diesel? Zahlt sich der Umweg bei 50 Litern aus? Verwende Agent Hub Austria.',
    watch: 'Der Agent sucht zuerst die Koordinaten des Orts und dann die Preise. Setz deinen eigenen Ort ein.',
  },
  {
    title: 'Im Gesetz nachschlagen',
    prompt:
      'Ich miete eine Wohnung in Österreich mit befristetem Vertrag. Wie lange muss die Befristung mindestens sein? Lies den Paragrafen im RIS nach, zitiere die Stelle wörtlich und verlinke sie. Verwende Agent Hub Austria.',
    watch: 'Klick auf den Link und vergleiche das Zitat. So prüfst du, ob die Antwort stimmt. Rechtsberatung ist das keine.',
  },
  {
    title: 'Wetter vergleichen',
    prompt:
      'Wo ist das Wetter morgen besser zum Wandern, in Bregenz oder in Eisenstadt? Verwende Agent Hub Austria und nenn mir die Werte, auf die du dich stützt.',
    watch: 'Zwei Orte, also mehrere Abfragen hintereinander. Viele Programme zeigen dir jeden Schritt, wenn du ihn aufklappst.',
  },
];

// The page is rebuilt every day, so it can say by itself that its facts have grown old.
export const isStale = (checked, now = new Date()) => now.getTime() - Date.parse(checked) > 180 * DAY;

const host = (url) => new URL(url).hostname.replace(/^www\./, '');

export function introPage({ items, mcpUrl, now = new Date() }) {
  const out = (url, label) => `<a href="${esc(url)}"${url.startsWith('#') ? '' : ' rel="noopener"'}>${label}</a>`;
  const pi = items.find((e) => e.id === 'pi');
  const tool = (t) => `<li class="block">
<h3>${out(t.url, esc(t.name))}</h3>
<p>${esc(t.text)}</p>
<p class="meta">${[t.maker, t.cost, t.data].map((f) => `<span>${esc(f)}</span>`).join('')}</p>
<p class="onto">Nachgelesen bei ${t.sources.map((s) => out(s, esc(host(s)))).join(', ')}</p>
</li>`;

  return page({
    title: `KI-Agenten einfach erklärt | ${config.title}`,
    description:
      'Du kennst ChatGPT und willst wissen, was KI-Agenten sind? Begriffe, Anbieter und drei Aufgaben zum Ausprobieren mit Daten aus Österreich. Ohne Vorwissen.',
    root: '../',
    active: 'einstieg',
    image: 'einstieg',
    body: sub({
      root: '../',
      title: 'KI-Agenten einfach erklärt',
      lede: 'Für alle, die ChatGPT kennen und wissen wollen, was danach kommt. Programmieren musst du dafür nicht können.',
      links: LINKS([
        ['Von vorn lesen', '#unterschied'],
        ['Gleich ausprobieren', '#ausprobieren'],
        ['Anbieter vergleichen', '#anbieter'],
      ]),
      cls: 'intro',
      body: `${section(
        'unterschied',
        'Chatbot oder Agent?',
        `<p>Ein Chatbot antwortet dir. Ein Agent erledigt etwas: Er überlegt, was er dafür braucht, holt es sich, schaut das Ergebnis an und macht weiter, bis die Aufgabe fertig ist.</p>
<p>Ein Beispiel. Die Frage lautet: „Wo tanke ich rund um Hartberg gerade am günstigsten Diesel?“</p>
<div class="versus">
<div><h3>Chatbot ohne Werkzeuge</h3><p>„Aktuelle Preise kenne ich leider nicht. Diskonttankstellen sind meist günstiger als solche an der Autobahn. Schau am besten in den Spritpreisrechner der E-Control.“</p></div>
<div><h3>Agent</h3><ol><li>Sucht, wo Hartberg liegt.</li><li>Fragt die Preise bei der E-Control ab.</li><li>Vergleicht Preis und Entfernung.</li></ol><p>„Am günstigsten ist es in Buch: 1,918 Euro, 5,5 km entfernt. In Hartberg selbst zahlst du 1,938 Euro. Bei 50 Litern sparst du einen Euro, der Umweg zahlt sich also kaum aus.“</p></div>
</div>
<p class="fine">Die Gespräche sind nachgestellt, die Preise stammen aus einer echten Abfrage am 23. Dezember 2026.</p>
<p>Die Grenze ist fließend. Auch ChatGPT sucht heute oft im Internet, bevor es antwortet, und ist dann schon ein kleiner Agent.</p>`,
      )}
${section(
  'begriffe',
  'Vier Begriffe, die du brauchst',
  `<dl class="terms">
<div><dt>Modell</dt><dd>Das Gehirn. Es versteht Sprache und entscheidet, was als Nächstes zu tun ist. Beispiele sind GPT, Claude, Gemini und Mistral. Allein kann ein Modell nur Text und Ähnliches erzeugen, sonst nichts.</dd></div>
<div><dt>Werkzeug</dt><dd>Eine einzelne Fähigkeit, die das Modell benutzen darf: im Internet suchen, eine Datei öffnen, Spritpreise abfragen.</dd></div>
<div><dt>Harness</dt><dd>Das Programm rund um das Modell, wörtlich „Geschirr“, wie beim Pferd. Es gibt dem Modell die Werkzeuge, führt sie aus, merkt sich den Verlauf und regelt, wann du gefragt wirst. Claude Code, Codex und Pi sind solche Programme. Dasselbe Modell kann in zwei Harnesses recht unterschiedlich gut arbeiten.</dd></div>
<div><dt>MCP</dt><dd>Ein gemeinsamer Stecker. Wer einen Dienst als MCP-Server anbietet, macht ihn für viele Agenten auf einmal nutzbar. In den Programmen heißt das oft „Connector“ oder „Plugin“. Auch dieser Katalog hat so einen Stecker.</dd></div>
</dl>
<p>Zusammen ergibt das den Agenten: <strong>Modell + Harness + Werkzeuge</strong>.</p>`,
)}
${
  mcpUrl
    ? section(
        'ausprobieren',
        'Selbst ausprobieren',
        `<p>Du verbindest einen Assistenten mit diesem Katalog und stellst ihm drei Fragen. Dafür brauchst du nur diese Adresse, ohne Schlüssel und ohne Anmeldung bei uns:</p>
${codeBox('Adresse des MCP-Servers', mcpUrl)}
<details class="src" open><summary><b>Mit Claude, auch gratis</b></summary>
<ol><li>Öffne ${out('https://claude.ai/customize/connectors', 'claude.ai/customize/connectors')} und melde dich an.</li><li>Wähl „Add“ und dann „Add custom connector“. Auf Deutsch können die Knöpfe anders heißen.</li><li>Füg die Adresse von oben ein. Fragt Claude nach der Anmeldung, nimm „No sign-in“.</li><li>Bestätige mit „Add“ und starte einen neuen Chat.</li></ol>
<p>Im Gratiskonto ist genau ein eigener Connector erlaubt.</p></details>
<details class="src"><summary><b>Mit Vibe von Mistral</b></summary>
<ol><li>Öffne in Vibe die Seite „Connectors“.</li><li>Wähl „+ Add Connector“ und dann „Custom MCP Connector“.</li><li>Gib einen Namen und die Adresse von oben ein und wähl „Connect“.</li></ol>
<p>Laut Mistral darf das auch der Inhaber eines Gratiskontos. ${out('https://docs.mistral.ai/vibe/work/web/connectors/mcp-connectors', 'Anleitung von Mistral')}</p></details>
<details class="src"><summary><b>Mit ChatGPT</b></summary>
<p>Im Browser gibt OpenAI eigene MCP-Server nur für die Tarife Business, Enterprise und Edu an. Mit einem privaten Konto nimm für diese Übung besser Claude oder Vibe. ${out('https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt', 'Anleitung von OpenAI')}</p></details>
<h3>Drei Aufgaben zum Kopieren</h3>
${TASKS.map((t) => `${codeBox(esc(t.title), t.prompt, 'prompt')}<p class="after">${esc(t.watch)}</p>`).join('\n')}
<p>Mehr Ideen: Auf der Seite <a href="../ort/">deiner Gemeinde</a> stehen fertige Fragen, unter <a href="../beispiele/">Beispiele</a> siehst du, was dabei herauskommen kann.</p>`,
      )
    : ''
}
${section(
  'anbieter',
  'Welche Anbieter gibt es?',
  `<p>Eine kleine Auswahl, keine Rangliste. Stand ${dateDe(TOOLS.checked)}.${isStale(TOOLS.checked, now) ? ' <strong>Das ist über ein halbes Jahr her. Tarife und Namen können sich geändert haben.</strong>' : ''}</p>
${TOOLS.groups.map((g) => `<h3>${esc(g.title)}</h3><p>${esc(g.text)}</p><ul class="blocklist">${g.tools.map(tool).join('')}</ul>`).join('\n')}
<h3>In Österreich noch nicht dabei</h3>
<p>Den Chat von Google Gemini kennst du vielleicht. Seine Agentenfunktion „Tasks“ bietet Google im Europäischen Wirtschaftsraum ${out('https://support.google.com/gemini/answer/16596215?hl=en&co=GENIE.Platform%3DDesktop', 'derzeit nicht an')}. Auch „Copilot Cowork“ von Microsoft gibt es für private Konten ${out('https://support.microsoft.com/en-us/microsoft-365-copilot/using-copilot-tasks', 'nur in den USA und Kanada')}.</p>`,
)}
${section(
  'oesterreich',
  'Agenten aus Österreich',
  `<p>Zwei der bekanntesten offenen Agenten haben Österreicher begonnen.</p>
<h3>Pi</h3>
<p>Der Grazer Entwickler Mario Zechner hat Pi 2025 gestartet. Seit April 2026 ${out('https://mariozechner.at/posts/2026-04-08-ive-sold-out', 'arbeitet er bei Earendil daran weiter')}, einem Unternehmen in Wien, das Armin Ronacher mitgegründet hat.${pi?.metrics?.stars ? ` Auf GitHub hat Pi rund ${Math.round(pi.metrics.stars / 1000).toLocaleString('de-AT')}.000 Sterne.` : ''}</p>
<p>An Pi sieht man gut, was ein Harness ist, denn es bringt nur das Nötigste mit. Das Modell wählst du selbst, alles Weitere baust du dazu. Der Quellcode ist offen, jeder darf ihn lesen und ändern.</p>
<p>Für den allerersten Versuch ist Pi nicht gedacht: Du bedienst es im Terminal, also mit getippten Befehlen, und brauchst ein Abo oder einen Schlüssel für ein Modell. Pi fragt außerdem nicht vor jedem Schritt nach, ob es etwas darf. Probier es in einem Ordner ohne wichtige Dateien aus, und bedenke, dass es trotzdem auf alles zugreifen kann, worauf du selbst Zugriff hast.</p>
${mcpUrl ? codeBox('Pi installieren und mit diesem Katalog verbinden (braucht Node.js)', `npm install -g --ignore-scripts @earendil-works/pi-coding-agent\npi mcp add agenthub --url ${mcpUrl}\npi`) : ''}
<p>Nach dem Start meldest du dich mit <code>/login</code> bei deinem Modellanbieter an. ${out('https://pi.dev/', 'Website von Pi')}${pi ? ', <a href="../e/pi/">Pi im Katalog</a>' : ''}</p>
<h3>OpenClaw</h3>
<p>Der persönliche Assistent des Österreichers Peter Steinberger läuft auf dem eigenen Computer und lässt sich über Chat-Apps steuern. Entstanden ist er auf der Grundlage von Pi, inzwischen gehört er einer Stiftung in den USA. OpenClaw kann sehr viel und lässt sich entsprechend leicht missbrauchen. Lies vorher die ${out('https://docs.openclaw.ai/gateway/security', 'Sicherheitshinweise')} und nimm es nicht als ersten Agenten. ${out('https://github.com/openclaw/openclaw', 'Quellcode von OpenClaw')}</p>`,
)}
${section(
  'vorsicht',
  'Worauf du achten solltest',
  `<ul>
<li><strong>Fehler:</strong> Auch Agenten irren sich und klingen dabei sicher. Lass dir die Quelle geben und schau bei wichtigen Dingen selbst nach.</li>
<li><strong>Persönliche Daten:</strong> Was du eingibst oder freigibst, geht an den Anbieter des Modells. Gesundheitsdaten, Ausweise, Passwörter und Daten anderer Leute gehören nicht hinein.</li>
<li><strong>Rechte:</strong> Gib einem Agenten nur, was er für die Aufgabe braucht. Lesen ist harmloser als Ändern. Bevor er etwas kauft, verschickt oder löscht, soll er dich fragen.</li>
<li><strong>Fremde Texte:</strong> In einer Website oder E-Mail können Anweisungen an den Agenten versteckt sein. Sei vorsichtig, wenn er Fremdes liest und zugleich Zugriff auf deine privaten Daten hat.</li>
<li><strong>Kosten:</strong> Agenten verbrauchen mehr als ein Chat. Zahlst du nach Verbrauch, setz dir beim Anbieter ein Limit.</li>
</ul>
<p>Welche Regeln in der EU für KI gelten, erklärt die ${out('https://www.rtr.at/rtr/service/ki-servicestelle', 'KI-Servicestelle der RTR')}. Für Betriebe hat die ${out('https://www.wko.at/digitalisierung/ki-guidelines/ki-agenten', 'WKO eine Seite zu KI-Agenten')}.</p>`,
)}
${section(
  'weiter',
  'Wie es weitergeht',
  `<ul>
<li><a href="../beispiele/">Beispiele</a>: Fragen aus Österreich, die mit offenen Daten beantwortet wurden.</li>
<li><a href="../bausteine/#mcp">Bausteine für KI-Agenten</a>: weitere MCP-Server, etwa für die ÖBB. Die meisten musst du selbst installieren.</li>
<li><a href="../entwickler/#mcp">Für Entwickler</a>: alles, was der MCP-Server dieses Katalogs kann.</li>
</ul>
<p>Etwas ist unklar, falsch oder veraltet? <a href="${esc(config.repo)}/issues/new">Sag es uns</a>.</p>`,
)}`,
    }),
  });
}
