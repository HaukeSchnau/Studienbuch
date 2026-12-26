import { LegalPage } from "./LegalPage.tsx";
import { Operator } from "./Operator.ts";

const created = "25. Dezember 2026";

/** The day this version goes live. */
const updated = "26. Dezember 2026";

/**
 * The accessibility statement, in the legal thread's wording. It describes the version and the
 * deployment its self-assessment covered, so both are written out: a new release changes them only
 * once someone has checked that release.
 */
export function Barrierefreiheit() {
  const { entity } = Operator;

  return (
    <LegalPage title="Erklärung zur Barrierefreiheit" updated={updated}>
      <p>
        Die {entity.legalName} bemüht sich, die App Studienbuch barrierefrei zugänglich zu machen.
        Diese Erklärung gilt für die App Studienbuch für iOS und Android in der Version 2.0.0, für
        die Web-App unter beta.studienbuch.app/app und für die Website beta.studienbuch.app.
      </p>

      <h2>Stand der Vereinbarkeit</h2>
      <p>
        Studienbuch ist mit den Anforderungen der Web Content Accessibility Guidelines (WCAG) 2.1
        auf Stufe AA, wie sie die europäische Norm EN 301 549 V3.2.1 übernimmt, teilweise vereinbar.
        Die nicht barrierefreien Inhalte sind unten aufgeführt.
      </p>

      <h2>Was schon funktioniert</h2>
      <ul>
        <li>
          Alle Funktionen der Web-App lassen sich mit der Tastatur bedienen, außer dem Zeichnen
          einer Unterschrift. Der Fokus ist immer sichtbar, und Dialoge geben ihn beim Schließen an
          die Stelle zurück, von der sie geöffnet wurden.
        </li>
        <li>
          Schaltflächen, Auswahlfelder, Häkchen und die Stunden im Wochenplan haben Namen und
          Zustände, die VoiceOver, TalkBack und Screenreader im Browser vorlesen.
        </li>
        <li>Die Web-App lässt sich auf 400 % vergrößern, ohne dass man seitlich scrollen muss.</li>
        <li>
          Wer in den Einstellungen weniger Bewegung wählt, sieht in der App keine Animationen.
          Ausnahmen sind die drehende Ladeanzeige und unter iOS kurze Übergänge von Apples eigenen
          Bedienelementen, etwa der Tab-Leiste und der Rückfragen.
        </li>
        <li>
          Die Bewegungen auf der Startseite der Website lassen sich mit einem Knopf anhalten. Sie
          stehen auch still, wenn im Betriebssystem „Bewegung reduzieren“ eingestellt ist.
        </li>
        <li>
          Die Farben der Fächer und die Texte darauf erreichen mindestens ein Kontrastverhältnis von
          4,5:1.
        </li>
      </ul>

      <h2>Nicht barrierefreie Inhalte</h2>
      <ul>
        <li>
          Auf dem iPhone lesen Screenreader „Kopiert“ möglicherweise nicht von selbst vor (WCAG
          4.1.3).
        </li>
        <li>
          Die iPhone-App nennt dem System Englisch statt Deutsch als ihre Sprache. Texte, die iOS
          selbst anzeigt, erscheinen deshalb auf Englisch, etwa das Menü zum Kopieren und der
          Druckdialog, und der Zurück-Pfeil heißt für VoiceOver „Back“ (WCAG 3.1.1).
        </li>
      </ul>
      <p>Wir beheben diese Punkte bis zum 28. Februar 2027.</p>
      <p>
        Eine Unterschrift zu einer Fehlzeit lässt sich nur mit Finger, Stift oder Maus zeichnen
        (WCAG 2.1.1). Wer das nicht kann, kann die Entschuldigung wie bisher auf Papier abgeben.
      </p>

      <h2>Erstellung dieser Erklärung</h2>
      <p>
        Diese Erklärung wurde am {created} erstellt. Grundlage ist eine Selbstbewertung vom 11. und
        12. Dezember 2026, ergänzt am 24. und 25. Dezember 2026 und am {updated}: eine automatische
        Prüfung der wichtigsten Bildschirme mit axe-core im hellen und dunklen Modus und eine
        Prüfung von Hand mit Tastatur, Bildschirmvergrößerung, den größten Schriftgrößen von iOS und
        Android und den Bedienungshilfen beider Systeme. Wir überprüfen diese Erklärung mindestens
        einmal im Jahr und nach jeder Behebung.
      </p>

      <h2>Feedback und Kontakt</h2>
      <p>
        Wenn Ihnen eine Barriere auffällt oder Sie Inhalte in einer anderen Form brauchen, schreiben
        Sie uns an <a href={`mailto:${entity.email}`}>{entity.email}</a>. Wir antworten innerhalb
        von zwei Wochen.
      </p>
      <p>
        {entity.legalName}, {entity.street}, {entity.postalCode} {entity.city}
      </p>

      <h2>Freiwillige Erklärung</h2>
      <p>
        Diese Erklärung geben wir freiwillig ab. Bleibt ein Anliegen bei uns ungelöst, wenden Sie
        sich bitte an Ihre Schule.
      </p>
    </LegalPage>
  );
}
