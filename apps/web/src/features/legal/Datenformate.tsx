import { schemaPath, summary, tables, version } from "virtual:export-format";

import { LegalPage } from "./LegalPage.tsx";

/**
 * The online register of the formats a school gets its data back in (Data Act Art. 26(b)). It
 * reads the export's own format and tables, so a release that changes them changes the page.
 */
export function Datenformate() {
  return (
    <LegalPage title="Datenformate" updated={`Schema-Version ${version}`}>
      <p>
        Verlässt eine Schule Studienbuch, erhält sie die Schuldaten, die Studienbuch für sie
        verarbeitet hat, als ZIP-Archiv zurück. Diese Seite nennt das Format dieses Archivs nach
        Art.&nbsp;26 Buchst.&nbsp;b der Verordnung (EU) 2023/2854 (Data Act). Sie entsteht aus der
        laufenden Version von Studienbuch und ändert sich mit ihr.
      </p>

      <h2>Format</h2>
      <p>{summary}.</p>
      <p>
        Schema-Version {version}:{" "}
        <a href={schemaPath} download>
          JSON Schema herunterladen
        </a>
        . Dieselbe Datei liegt jedem Archiv als schema.json bei.
      </p>
      <p>
        Außerdem enthält das Archiv eine Beschreibung auf Deutsch (README.txt), ein Manifest mit den
        Prüfsummen der Dateien und den Zeilenzahlen der Tabellen (manifest.json) und die Zahlen
        unten (counts.json).
      </p>

      <h2>Tabellen</h2>
      <p>
        Jede Tabelle steht in einer eigenen Datei school/&lt;Tabelle&gt;.jsonl. Jede Zeile darin ist
        ein JSON-Objekt mit dem Schlüssel der Zeile (id) und ihren Feldern (data).
      </p>
      <ul>
        {tables.map(({ name, holds }) => (
          <li key={name}>
            <strong>{name}</strong>: {holds}
          </li>
        ))}
      </ul>

      <h2>Was das Archiv nicht enthält</h2>
      <p>
        Das Archiv enthält die Daten der Schule, nicht die der Schülerinnen und Schüler: Ihre
        Notizbücher und Kurswahlen bleiben draußen. Was sie in ihr Notizbuch eintragen, etwa
        Hausaufgaben, Noten und Fehlzeiten, ist zudem Ende-zu-Ende-verschlüsselt, und Studienbuch
        kann es nicht lesen. Das Archiv nennt davon nur Zahlen: Konten, Notizbücher, verschlüsselte
        Einträge, Zugangscodes und die Zulassungen über diese Codes.
      </p>
      <p>
        Verlangt die Schule auch diese Daten, gibt Urbs sie einmalig gesondert heraus: Konten,
        Zugangsstatus und Kurswahlen als JSON nach demselben Muster, verschlüsselte Einträge
        unverändert. Die verschlüsselten Einträge können nur die Schülerinnen und Schüler selbst
        lesen, solange ihr Konto besteht, die Schule und Urbs nicht.
      </p>
    </LegalPage>
  );
}
