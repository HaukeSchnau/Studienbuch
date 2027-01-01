import { DetailBlock, LegalPage } from "./LegalPage.tsx";
import { Operator } from "./Operator.ts";

/**
 * The privacy notice for the website and the app, which have different controllers: Urbs UG for
 * the website, the school for the app, with Urbs UG as its processor (Art. 28 GDPR). The claims
 * about encryption follow encryption.md and D42: they name what the server still reads, and the
 * limit that we ship the app's code ourselves.
 */
export function Datenschutz() {
  const { entity, processors, supervisoryAuthority } = Operator;

  return (
    <LegalPage title="Datenschutzerklärung">
      <p>
        Diese Erklärung gilt für die Website <strong>beta.studienbuch.app</strong> und für die
        Studienbuch-App für Android, iOS und den Browser. Beide werden getrennt beschrieben, weil
        sich unterscheidet, wer über die Verarbeitung entscheidet.
      </p>

      <h2>1. Verantwortliche Stelle</h2>
      <p>Für diese Website ist verantwortlich im Sinne der Datenschutz-Grundverordnung (DSGVO):</p>
      <DetailBlock label="Verantwortliche">
        {entity.legalName}
        <br />
        {entity.street}
        <br />
        {entity.postalCode} {entity.city}
        <br />
        {entity.country}
        <br />
        E-Mail: <a href={`mailto:${entity.email}`}>{entity.email}</a>
      </DetailBlock>
      <p>
        Für die in der App verarbeiteten Schuldaten ist die jeweilige Schule verantwortlich. Wir
        verarbeiten diese Daten ausschließlich in ihrem Auftrag und nach ihren Weisungen
        (Artikel&nbsp;28 DSGVO). Näheres unter Abschnitt&nbsp;3.
      </p>
      <p>
        Eine Datenschutzbeauftragte oder einen Datenschutzbeauftragten müssen wir nach
        Artikel&nbsp;37 DSGVO nicht benennen. Fragen zum Datenschutz richten Sie bitte an die oben
        genannte E-Mail-Adresse.
      </p>

      <h2>2. Nutzung der Website</h2>

      <h3>Server-Logfiles</h3>
      <p>
        Bei jedem Aufruf der Website protokolliert unser Server Datum und Uhrzeit, die abgerufene
        Adresse und den HTTP-Statuscode. Um wiederholte Versuche bei Registrierung, Anmeldung,
        Passwörtern, E-Mail-Codes und Zugangscodes zu begrenzen, zählt der Server außerdem in
        Zeitfenstern von 10&nbsp;Sekunden bis zu einer Stunde: Anfragen je IP-Adresse und Funktion,
        bei Registrierungen auch je IP-Adresse und Zugangscode; falsche Passwörter und angeforderte
        Code-E-Mails je E-Mail-Adresse; und fehlgeschlagene Einlösungen von Zugangscodes je
        IP-Adresse und je eingegebenem Code, den er dafür nur als kryptografischen Hash festhält.
        Diese Zählungen liegen nur im Arbeitsspeicher; abgelaufene löscht der Server bei späteren
        Anfragen, spätestens bei seinem nächsten Neustart.
      </p>
      <p>
        Rechtsgrundlage ist Artikel&nbsp;6 Absatz&nbsp;1 Buchstabe&nbsp;f DSGVO. Unser berechtigtes
        Interesse liegt im sicheren und stabilen Betrieb der Website sowie in der Abwehr von
        Angriffen. Die Protokolle löschen wir nach höchstens 10&nbsp;Tagen. Nur Auszüge, die wir zur
        Aufklärung eines konkreten Sicherheitsvorfalls brauchen, bewahren wir länger auf, bis der
        Vorfall abgeschlossen ist. Eine Zusammenführung mit anderen Daten findet nicht statt.
      </p>

      <h3>Keine Cookies auf den informativen Seiten</h3>
      <p>
        Die Startseite, dieses Impressum und diese Datenschutzerklärung setzen keine Cookies und
        speichern nichts in Ihrem Browser. Wir binden keine Werbe- oder Analysedienste ein.
      </p>

      <h3>Schriftarten</h3>
      <p>
        Die verwendete Schriftart wird von unserem eigenen Server ausgeliefert. Es besteht keine
        Verbindung zu Google Fonts oder einem anderen fremden Content-Delivery-Network, und es wird
        keine IP-Adresse an Dritte übertragen.
      </p>

      <h3>Kontaktaufnahme</h3>
      <p>
        Wenn Sie uns per E-Mail schreiben, verarbeiten wir Ihre Angaben zur Bearbeitung der Anfrage.
        Rechtsgrundlage ist Artikel&nbsp;6 Absatz&nbsp;1 Buchstabe&nbsp;b DSGVO bei
        vertragsbezogenen Anfragen, sonst Artikel&nbsp;6 Absatz&nbsp;1 Buchstabe&nbsp;f DSGVO. Wir
        löschen die Nachrichten, sobald sie nicht mehr benötigt werden und keine gesetzlichen
        Aufbewahrungspflichten entgegenstehen. An Adressen unter studienbuch.app können Sie uns
        nicht schreiben. Solche Nachrichten verwirft unser E-Mail-Dienstleister Scaleway, ohne dass
        wir sie erhalten.
      </p>

      <h2>3. Nutzung der App</h2>

      <h3>Rollenverteilung</h3>
      <p>
        Die App wird von Schulen lizenziert. Die Schule entscheidet, welche Daten verarbeitet werden
        und wer Zugang erhält, und ist damit datenschutzrechtlich verantwortlich. Wir stellen die
        technische Verarbeitung bereit und handeln als Auftragsverarbeiterin nach Artikel&nbsp;28
        DSGVO. Grundlage ist ein Vertrag zur Auftragsverarbeitung mit der jeweiligen Schule.
      </p>
      <p>
        Anfragen zu Ihren Daten in der App richten Sie deshalb bitte zuerst an Ihre Schule. Wenn Sie
        sich an uns wenden, leiten wir die Anfrage an die Schule weiter oder unterstützen sie bei
        der Beantwortung.
      </p>

      <h3>Ende-zu-Ende-Verschlüsselung</h3>
      <p>
        Was Sie selbst in Ihr Studienbuch eintragen, wird auf Ihrem Gerät verschlüsselt, bevor es
        das Gerät verlässt: Noten, Unterschriften, Fehlzeiten mit ihren Gründen, Hausaufgaben, Fotos
        und Ihr Profil mit Ihrem Namen. Auf unseren Servern und bei unseren Dienstleistern liegen
        diese Inhalte nur verschlüsselt. Öffnen können sie nur Ihre Geräte, Ihr Passkey und Ihre
        Notfallkarte. Wir können diese Inhalte weder lesen noch herausgeben oder wiederherstellen.
      </p>
      <p>
        Fotos verkleinert die App vor dem Verschlüsseln und entfernt Zusatzdaten wie den
        Aufnahmeort. Manche Kamera-Apps speichern zusätzlich eine eigene Kopie in der Galerie Ihres
        Geräts. Darauf hat Studienbuch keinen Einfluss.
      </p>
      <p>
        Den Grund einer Fehlzeit können Sie angeben, müssen es aber nicht. Ein Wort wie „krank“ ist
        bereits eine Gesundheitsangabe; eine Diagnose braucht die App nie. Auch der Grund wird nur
        verschlüsselt gespeichert.
      </p>
      <p>
        Die Verschlüsselung schützt Ihre Inhalte, wenn Daten von unseren Servern abfließen oder
        jemand unbefugt auf sie zugreift. Sie hat vier Grenzen. Zwei davon gelten für jede
        vergleichbare App: Wir liefern die App selbst aus, im Browser bei jedem Aufruf, und eine
        absichtlich veränderte App könnte Inhalte vor der Verschlüsselung abgreifen. Und auf einem
        entsperrten Gerät sind die Inhalte so lesbar wie in jeder anderen App.
      </p>
      <p>
        Die dritte Grenze betrifft nur die App im Browser. Auch dort speichert die App Ihre Einträge
        und die Schlüssel Ihres Studienbuchs verschlüsselt. Den Schlüssel dazu verwahrt aber der
        Browser selbst in Ihrem Browserprofil. Wer eine vollständige Kopie dieses Profils hat, kann
        Ihre Einträge deshalb lesen. Auf einem Computer, den auch andere nutzen, wählen Sie deshalb
        „Öffentlicher Computer“ (siehe „Speicherung auf dem Gerät“). Die Apps für iPhone und Android
        verwahren den Schlüssel im geschützten Schlüsselspeicher des Geräts.
      </p>
      <p>
        Die vierte Grenze betrifft verlorene Geräte. Entfernen Sie ein Gerät in der App, erhält Ihr
        Studienbuch neue Schlüssel, und die Schlüssel des entfernten Geräts öffnen neue Einträge
        nicht mehr. Prüfen Sie dabei die Liste aller Zugänge. Entfernen Sie dort, was Sie nicht
        kennen, und ersetzen Sie Ihre Notfallkarte, wenn jemand anderes sie haben könnte. Ein
        fremdes Gerät und eine solche Karte öffnen sonst auch künftige Einträge. Mit einem fremden
        Passkey kann sich jemand weiter in Ihrem Konto anmelden, dort etwa Ihre Kurse sehen oder das
        Konto löschen und in manchen Fällen auch Einträge lesen. Wer unsere Server kontrolliert und
        zugleich die Schlüssel des verlorenen Geräts hat, könnte außerdem lesen, was Sie danach auf
        einem neu eingerichteten oder länger nicht verbundenen Gerät eintragen. Hatte jemand beides
        schon, bevor Sie das Gerät entfernt haben, könnte diese Person alles lesen, was Sie danach
        auf irgendeinem Gerät eintragen, ohne dass Sie es in der Liste erkennen.
      </p>

      <h3>Verarbeitete Daten</h3>
      <p>Diese Daten können wir lesen, weil Anmeldung, Abgleich und Stundenplan sie brauchen:</p>
      <ul>
        <li>
          Kontodaten: Ihre Anmeldedaten. Das sind die öffentlichen Schlüsseldaten Ihres Passkeys und
          ein Prüfwert Ihrer Notfallkarte, aus dem sich die Karte nicht zurückrechnen lässt, mit der
          Angabe, ob sie schon jemand benutzt hat; biometrische Merkmale verlassen Ihr Gerät nicht.
          Dazu speichern wir, wann ein Passkey oder eine Notfallkarte angelegt wurde, auf welchem
          Gerät die Karte erstellt und auf welchem der Passkey zuletzt mit Ihrem Studienbuch
          verbunden wurde. Zu einem Passkey speichern wir außerdem, welche Art von Passwortmanager
          oder Sicherheitsschlüssel ihn verwahrt, soweit dieser es mitteilt, wie sich Geräte mit ihm
          verbinden, etwa über USB oder Bluetooth, und ob er synchronisiert wird. Eine
          E-Mail-Adresse und ein Passwort speichern wir nur, wenn jemand sich damit registriert oder
          sie in der App hinzugefügt hat, das Passwort nur als kryptografischen Hash. Dazu speichern
          wir, wann das Passwort zuletzt zurückgesetzt wurde. Wird die Adresse nicht mit dem Code
          bestätigt, den wir an sie senden, löschen wir sie nach wenigen Stunden (Abschnitt&nbsp;5);
          ein bestehendes Konto bleibt dabei, wie es war. Ändern oder entfernen Sie Ihre Adresse,
          schicken wir an die bisherige einmal einen Hinweis. Konten ohne E-Mail-Adresse erhalten
          eine zufällige interne Kennung, an die nie eine E-Mail geht.
        </li>
        <li>
          Sitzungs- und Gerätedaten wie Anmelde- und Ablaufzeit, die Art der Anmeldung (Passwort,
          Passkey oder Notfallkarte), die Kennung des Browsers oder der App (User-Agent), eine
          zufällige Kennung je Gerät für den Abgleich, die Zeitpunkte, zu denen sich Ihre Geräte
          melden, sowie kurzlebige Bestätigungs- und Wiederherstellungstoken. IP-Adressen speichern
          wir dabei nicht.
        </li>
        <li>
          zu jeder Änderung, die ein Gerät überträgt: welches Gerät welchen Eintrag wann geändert
          hat und ob der Server die Änderung übernommen hat; bei verschlüsselten Einträgen ohne
          ihren Inhalt, bei der Kurswahl mit Halbjahr, Jahrgang, Klasse und den gewählten Kursen
        </li>
        <li>
          Ruft ein Gerät die Schlüsselsicherung Ihres Kontos ab, um sie mit einem Passkey oder der
          Notfallkarte zu öffnen, speichern wir den Zeitpunkt und das Verfahren, bei einem Passkey
          auch dessen Kennung. Damit begrenzen wir diese Abrufe je Anmeldung auf 20 am Tag, und auf
          Ihre Anfrage nennen wir Ihnen diese Einträge, damit Sie prüfen können, ob alle von Ihnen
          stammen.
        </li>
        <li>
          beim Versand von Konto-E-Mails die Empfängeradresse, den Nachrichteninhalt und technische
          Zustellinformationen
        </li>
        <li>
          Schulzugang, Zugangsart und Status des eingelösten Zugangscodes; der Code selbst wird nur
          als kryptografischer Hash gespeichert
        </li>
        <li>
          Ihre Kurswahl, also Ihr Jahrgang, Ihre Klasse und welche Kurse Sie in welchem Halbjahr
          belegen
        </li>
        <li>Stundenplan, Vertretungen und Kursinformationen Ihrer Schule</li>
        <li>
          die ungefähre Größe Ihrer verschlüsselten Einträge, die wir auf feste Stufen aufgefüllt
          speichern
        </li>
        <li>
          zu Ihren Fotos: wie viele zu einem Eintrag gehören, ihre auf feste Stufen aufgefüllte
          Größe und wann Ihr Konto sie hochgeladen hat
        </li>
        <li>
          verschlüsselte Sicherungen Ihrer Schlüssel, die sich nur mit Ihrem Passkey, einem Ihrer
          Geräte oder Ihrer Notfallkarte öffnen lassen, mit Angaben dazu, wann und wodurch sie
          erneuert wurden
        </li>
      </ul>
      <p>
        Nur verschlüsselt erreichen uns: Noten und Unterschriften, Fehlzeiten mit Gründen,
        Hausaufgaben, Fotos, Ihr Profil im Studienbuch und die Kurse vergangener Halbjahre, die Sie
        nachtragen oder die die App für Sie festhält.
      </p>
      <p>
        Einige weitere Angaben, etwa den Tag der letzten Nutzung oder Zeitpunkt und Grund einer
        Sperre, speichern wir nur, um Löschfristen einzuhalten und Konten zu schützen. Sie stehen in
        Abschnitt&nbsp;5.
      </p>

      <h3>Konto und Schulzugang</h3>
      <p>
        Ein Konto braucht weder eine E-Mail-Adresse noch Ihren Namen. Ihren Anzeigenamen kennen nur
        Ihre Geräte. Anonym ist ein Konto damit trotzdem nicht: Schulzugang und Kurswahl können
        zusammen mit dem Stundenplan der Schule auf eine bestimmte Person hindeuten.
      </p>
      <p>
        Ein Konto kann länger bestehen als ein einzelner Schulzugang. Die E-Mail-Adresse dient der
        Anmeldung, der Bestätigung, der Wiederherstellung und Hinweisen zu Ihrem Konto; sie wird
        nicht als Nachweis einer Schulzugehörigkeit verwendet. Die Schule erhält von uns keine
        Zuordnung zwischen Zugangscode und Konto oder E-Mail-Adresse, es sei denn, sie verlangt bei
        Vertragsende ausdrücklich auch diese Daten.
      </p>
      <p>
        Zugangscodes enthalten nur die Schule, keinen Namen und keine Klasse. Ihren Namen tragen Sie
        selbst ein, und er liegt nur verschlüsselt bei uns. Automatisch importierte Schuldaten
        werden nicht allein aufgrund gleicher Namen oder E-Mail-Adressen mit Ihrem Konto verknüpft.
      </p>

      <h3>Speicherung auf dem Gerät</h3>
      <p>
        Studienbuch speichert Ihre Daten zuerst in einer Datenbank auf Ihrem Gerät und gleicht sie
        mit unseren Servern ab, sobald eine Verbindung besteht. Die App ist dadurch auch ohne Netz
        nutzbar. Im Browser liegen diese Datenbank, Ihr Anmeldeschlüssel (Sitzungstoken) und ein
        Schlüssel, der Ihre Daten auf diesem Gerät schützt, im Speicher des Browsers. Das ist für
        den von Ihnen angeforderten Dienst unbedingt erforderlich (§&nbsp;25 Absatz&nbsp;2
        Nummer&nbsp;2 TDDDG). Auf einem öffentlichen Computer können Sie bei der Anmeldung
        „Öffentlicher Computer“ wählen. Dann liegen Ihre Einträge und Schlüssel nur im
        Arbeitsspeicher. Sobald Sie sich abmelden, die Seite neu laden oder den Tab schließen, sind
        sie auf dem Computer gelöscht; was schon übertragen ist, bleibt verschlüsselt auf unserem
        Server. Während einer Registrierung oder einer Passwort-Zurücksetzung behält der Browser
        Ihre E-Mail-Adresse, bis alle Browserfenster geschlossen sind, und länger, wenn er die
        letzte Sitzung wiederherstellt. Schließen Sie deshalb am Ende alle Browserfenster. Die
        Programmdateien der App behält der Browser. Manche Browser löschen gespeicherte Websitedaten
        von selbst, wenn Sie Studienbuch längere Zeit nicht öffnen, Safari zum Teil schon nach
        sieben Tagen. An Ihre Einträge kommen Sie dann nur mit einem anderen Gerät, der Notfallkarte
        oder einem Passkey, der das Studienbuch öffnen kann.
      </p>

      <h3>Wiederherstellung</h3>
      <p>
        Ein neues Gerät erhält Ihre Schlüssel über ein Gerät, das Sie schon nutzen, über einen
        Passkey oder über die Notfallkarte, die die App beim Einrichten ausgibt. Manche Passkeys
        können nur anmelden und das Studienbuch nicht öffnen. Die App sagt Ihnen das, und Sie
        brauchen dann eine Notfallkarte oder ein weiteres Gerät. Haben Sie kein Gerät, keine
        Notfallkarte und keinen Passkey mehr, der das Studienbuch öffnet, können wir Ihre
        verschlüsselten Inhalte nicht wiederherstellen: Ihre Schlüssel liegen bei uns nur
        verschlüsselt, und wir können sie nicht öffnen. Konto, Stundenplan und Kurswahl bleiben
        erhalten.
      </p>
      <p>
        Haben Sie Ihr Konto ohne E-Mail-Adresse angelegt oder Ihre Adresse entfernt, meldet die
        Notfallkarte Sie an, auch wenn Sie später eine Adresse hinzufügen. Wer die Karte hat, kommt
        dann in Ihr Konto und kann Ihre Einträge lesen. Bewahren Sie sie deshalb sicher auf, und
        ersetzen Sie sie in der App, wenn Sie sie verloren haben. Dafür müssen Sie sich neu
        anmelden, etwa mit einem Passkey. Die alte Karte gilt nicht mehr, sobald Sie die neue
        bestätigt haben. War die verlorene Karte Ihr einziger Weg, sich anzumelden, können Sie weder
        eine neue erstellen noch Ihr Konto selbst löschen. Sichern Sie dann Ihre Einträge in der App
        als PDF, und bitten Sie Ihre Schule, das Konto löschen zu lassen. Richten Sie deshalb am
        besten auch einen Passkey ein. Eine E-Mail-Adresse bringt Sie über „Passwort vergessen“ nur
        in Ihr Konto zurück; Ihre verschlüsselten Einträge öffnet sie nicht.
      </p>

      <h3>Übernahme aus dem Stundenplansystem</h3>
      <p>
        Klassen, Kurse, Stundenpläne und Vertretungen werden aus dem Stundenplansystem der Schule
        übernommen, etwa WebUntis. Die Schule entscheidet über diese Übermittlung und über ihren
        Umfang.
      </p>

      <h3>Technische Protokolle</h3>
      <p>
        Damit wir Fehler und Leistungsprobleme erkennen, protokolliert unser Server technische
        Abläufe. Diese Protokolle enthalten Kennungen und Zeitpunkte, aber keine Inhalte Ihrer
        Einträge: Diese erreichen den Server nur verschlüsselt. Wir löschen die Protokolle nach
        höchstens 10&nbsp;Tagen. Nur Auszüge, die wir zur Aufklärung eines konkreten
        Sicherheitsvorfalls brauchen, bewahren wir länger auf, bis der Vorfall abgeschlossen ist.
      </p>

      <h3>Absturzberichte</h3>
      <p>
        Stürzt die App ab oder tritt ein unerwarteter Fehler auf, sendet sie später, meist beim
        nächsten Start, einen kurzen Bericht an unseren Server: die Art des Fehlers, die Stelle im
        Programmcode, die Version der App, das Betriebssystem mit seiner Hauptversion, die geöffnete
        Ansicht ohne ihre Inhalte, außerdem, wie oft der Fehler auftrat und an welchem Tag und in
        welcher Stunde zum ersten Mal. Der Bericht enthält keine Fehlertexte, keine Inhalte Ihrer
        Einträge und keine Kennung Ihres Kontos oder Geräts. Ihre IP-Adresse speichern wir dabei
        nicht. Bis zum Senden liegen die Berichte auf Ihrem Gerät, im Modus „Öffentlicher Computer“
        nur im Arbeitsspeicher; nach 7&nbsp;Tagen sendet die App sie nicht mehr und löscht sie beim
        nächsten Start. Unter Profil → Diagnose sehen Sie sie und können das Senden abschalten. Auf
        unserem Server löschen wir sie nach höchstens 10&nbsp;Tagen. Die Berichte dienen allein
        dazu, Fehler der App zu beheben; das Speichern auf dem Gerät ist dafür unbedingt
        erforderlich (§&nbsp;25 Absatz&nbsp;2 Nummer&nbsp;2 TDDDG). Wir verarbeiten sie im Auftrag
        Ihrer Schule.
      </p>

      <h3>Unterschriften</h3>
      <p>
        Eltern und Lehrkräfte können auf Ihrem Gerät unterschreiben, etwa zu einer Fehlzeit. Die App
        speichert die gezeichnete Linie und den Tag, verschlüsselt wie Ihre übrigen Einträge. Sie
        prüft nicht, wer unterschrieben hat, und wertet die Unterschrift nicht aus. Wir können sie
        nicht lesen, und die Schule erhält sie nicht von uns. Ob sie als Entschuldigung genügt,
        entscheidet die Schule. In der App lässt sie sich wieder entfernen.
      </p>

      <h3>Minderjährige</h3>
      <p>
        Die App richtet sich an Schülerinnen und Schüler und wird überwiegend von Minderjährigen
        genutzt. Die Verarbeitung erfolgt nicht auf Grundlage einer Einwilligung der Nutzenden,
        sondern für den von der Schule bereitgestellten Zugang und in ihrem Auftrag. Die Schule gibt
        ausschließlich unpersönliche Zugangscodes aus; die nutzende Person entscheidet selbst,
        welche zulässigen Konto- und Schuldaten sie verwendet.
      </p>

      <h2>4. Empfänger und Auftragsverarbeiter</h2>
      <p>
        Wir geben personenbezogene Daten nicht zu Werbezwecken weiter und verkaufen sie nicht.
        Eingebunden sind ausschließlich die folgenden Dienstleister, jeweils auf Grundlage eines
        Vertrags zur Auftragsverarbeitung:
      </p>
      <ul>
        {processors.map((processor) => (
          <li key={processor.name}>
            <strong>{processor.name}</strong>, {processor.address}: {processor.purpose}.
            Verarbeitung in: {processor.location}.
          </li>
        ))}
      </ul>
      <p>
        Unsere Server stehen bei einem deutschen Anbieter in Deutschland. Fotos, die Sie an
        Hausaufgaben anhängen, speichern wir verschlüsselt bei Scaleway in Paris. Sie laufen immer
        über unseren Server; Scaleway erhält dabei weder den Schlüssel noch Angaben zu Ihrem Konto
        oder Ihre IP-Adresse. Datensicherungen speichern wir bei Backblaze in einem Rechenzentrum in
        Amsterdam, und zwar nur verschlüsselt, mit einem Schlüssel, der nur bei uns liegt.
        Cloudflare beantwortet nur die DNS-Anfragen für unsere Domain; Ihre Anfragen an die App und
        Ihre Einträge laufen nicht über Cloudflare. Backblaze, Inc. und Cloudflare, Inc. haben ihren
        Sitz in den USA; ein Zugriff von dort ist rechtlich nicht auszuschließen. Die Übermittlung
        an diese beiden Unternehmen in den USA stützen wir auf den Angemessenheitsbeschluss der
        EU-Kommission zum EU-US Data Privacy Framework (Artikel&nbsp;45 DSGVO), unter dem beide
        zertifiziert sind. Soweit Cloudflare DNS-Anfragen in Rechenzentren in Ländern ohne
        Angemessenheitsbeschluss beantwortet, gelten die Standardvertragsklauseln der EU-Kommission
        (Artikel&nbsp;46 Absatz&nbsp;2 Buchstabe&nbsp;c DSGVO) aus Cloudflares
        Auftragsverarbeitungsvertrag.
      </p>

      <h2>5. Speicherdauer</h2>
      <table>
        <caption>Die wichtigsten Fristen. Ausnahmen stehen darunter.</caption>
        <thead>
          <tr>
            <th scope="col">Was</th>
            <th scope="col">Wie lange</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Ihr Konto mit Ihren Einträgen</th>
            <td>bis Sie es löschen, sonst bis 13&nbsp;Monate nach der letzten Nutzung</td>
          </tr>
          <tr>
            <th scope="row">Vergangene Stunden und Vertretungen</th>
            <td>28&nbsp;Tage</td>
          </tr>
          <tr>
            <th scope="row">Antworten des Stundenplansystems</th>
            <td>35&nbsp;Tage</td>
          </tr>
          <tr>
            <th scope="row">Server-Protokolle und Absturzberichte</th>
            <td>bis zu 10&nbsp;Tage</td>
          </tr>
          <tr>
            <th scope="row">Datensicherungen</th>
            <td>bis zu 35&nbsp;Tage</td>
          </tr>
        </tbody>
      </table>

      <h3>Daten der Schule</h3>
      <p>
        Stundenplan, Kurse und die übrigen Daten der Schule speichern wir, solange die Schule
        Studienbuch einsetzt. Danach löschen wir sie oder geben sie zurück, wie die Schule es
        anweist.
      </p>
      <ul>
        <li>
          Vergangene Stunden mit ihren Vertretungen und Entfällen löschen wir täglich, sobald sie
          mehr als 28&nbsp;Tage zurückliegen, auch wenn der Stundenplan gerade nicht aktualisiert
          wird. Die Geräte entfernen sie beim nächsten Abgleich.
        </li>
        <li>
          Die Antworten des Stundenplansystems auf unsere Abrufe löschen wir täglich, sobald sie
          mehr als 35&nbsp;Tage alt sind. Länger behalten wir nur die jeweils neueste Antwort auf
          Abrufe, die nicht nach Tagen gegliedert sind, etwa die Angaben zur Schule mit ihren Ferien
          und, je Schuljahr, die Listen der Klassen, Fächer, Lehrkräfte, Räume und Klausuren sowie,
          ohne Namen, der Schülerinnen und Schüler. Um unseren Abgleich zu prüfen, lesen wir nachts
          die Stundenpläne der Oberstufe. Daraus behalten wir bis zum Ende des Halbjahres, welche
          Kurse eine Schülerin oder ein Schüler belegt, ohne Namen und nur unter der Nummer aus dem
          Stundenplansystem.
        </li>
      </ul>

      <h3>Ihr Konto</h3>
      <p>
        Ihr Konto mit Zugangsdaten und Einträgen speichern wir, bis einer dieser Fälle eintritt:
      </p>
      <ul>
        <li>
          <strong>Sie löschen es.</strong> Das können Sie in der App, sobald Sie mit dem Internet
          verbunden sind. Haben Sie Ihr Passwort in den letzten 24&nbsp;Stunden zurückgesetzt, geht
          das zu Ihrem Schutz erst danach oder sofort, wenn Sie sich mit einem Passkey oder einer
          Notfallkarte anmelden.
        </li>
        <li>
          <strong>Niemand nutzt es.</strong> Hat sich 13&nbsp;Monate lang kein Gerät mit dem Konto
          angemeldet oder abgeglichen, löschen wir es. Vorher weist die App auf den Geräten des
          Kontos darauf hin, und Konten mit bestätigter E-Mail-Adresse erhalten eine E-Mail, sofern
          es die Adresse noch gibt. Dafür speichern wir, solange das Konto besteht, den Tag, an dem
          sich zuletzt eines Ihrer Geräte gemeldet hat. Solange ein Konto bei uns vollständig
          gesperrt ist, löschen wir es nicht aus diesem Grund. Heben wir die Sperre ganz oder
          teilweise auf, bleiben mindestens 30&nbsp;Tage; den Zeitpunkt speichern wir, bis sich
          wieder ein Gerät meldet.
        </li>
        <li>
          <strong>Die E-Mail-Adresse wurde nie bestätigt.</strong> Ein Konto, das mit einer solchen
          Adresse angelegt wurde, löschen wir mit allen seinen Daten spätestens drei Stunden nach
          der letzten Anmeldung mit dieser Adresse oder der letzten Anforderung eines
          Bestätigungscodes.
        </li>
        <li>
          <strong>Ihre Schule weist uns an.</strong> Darum können Sie Ihre Schule bitten, etwa wenn
          Sie sich nicht mehr anmelden können. Dann löschen wir Ihre Daten an dieser Schule und auch
          Ihr Konto, wenn es zu keiner anderen Schule gehört.
        </li>
        <li>
          <strong>Der Einsatz an Ihrer Schule endet.</strong> Dann löschen wir nach Weisung der
          Schule auch Ihr Konto, wenn es zu keiner anderen Schule gehört. Die App nennt Ihnen vorher
          den Tag, damit Sie Ihre Einträge sichern können.
        </li>
      </ul>
      <p>Spätestens mit dem Konto löschen wir auch diese Angaben, meist aber schon vorher:</p>
      <ul>
        <li>
          Eine E-Mail-Adresse, die Sie hinzufügen und nicht bestätigen: nach spätestens zwei
          Stunden. Eine Adresse, die Sie entfernen, und Ihr Passwort: sobald der Hinweis an die
          Adresse verschickt ist.
        </li>
        <li>Abgelaufene Sitzungen sowie Bestätigungs- und Wiederherstellungstoken: stündlich.</li>
        <li>
          Die Angaben zu übertragenen Änderungen: 90&nbsp;Tage, nachdem der Server die Änderung
          beantwortet hat.
        </li>
        <li>Die Einträge zu Abrufen Ihrer Schlüsselsicherung: nach 12&nbsp;Monaten.</li>
        <li>
          Die Kennung eines Geräts für den Abgleich und alles, was noch für das Gerät bereitliegt:
          wenn es sich 12&nbsp;Monate lang nicht gemeldet hat.
        </li>
        <li>
          Zeitpunkt und Grund einer Sperre, etwa die Nummer eines Sicherheitsvorfalls: sobald wir
          die Sperre ganz aufheben.
        </li>
        <li>
          Von gelöschten Einträgen behalten wir 180&nbsp;Tage lang nur einen Vermerk ohne Inhalt: wo
          der Eintrag lag, seine Kennung und den Tag der Löschung. So löschen ihn auch Geräte, die
          so lange nicht abgeglichen haben.
        </li>
      </ul>
      <p>
        Löschen Sie ein Foto, den Eintrag mit dem Foto oder Ihr Konto, löschen wir die
        verschlüsselte Bilddatei spätestens 35&nbsp;Tage danach.
      </p>
      <p>
        Löschen Sie etwas ohne Internetverbindung, erreicht uns die Löschung erst, wenn sich Ihr
        Gerät wieder verbindet. Erst dann beginnen die in diesem Abschnitt genannten Fristen.
      </p>

      <h3>Ihre Geräte</h3>
      <p>
        Daten auf dem Gerät werden mit der Deinstallation der App oder dem Löschen der Websitedaten
        im Browser entfernt. Auf iPhones und iPads behält das Betriebssystem dabei die Schlüssel und
        die Anmeldung im geschützten Speicher des Geräts, bis Sie Studienbuch neu installieren oder
        das Gerät zurücksetzen. Ihre Einträge sind trotzdem gelöscht, und andere Apps können diesen
        Speicher nicht lesen. Melden Sie sich vor dem Löschen der App ab, entfernt Studienbuch auch
        die Schlüssel und die Anmeldung.
      </p>
      <p>
        Von Ihrem Konto bleibt nach dem Abmelden nur ein Prüfwert auf dem Gerät. Er ist aus der
        zufälligen Kennung Ihres Kontos und Ihren öffentlichen Schlüsseln berechnet und enthält
        weder Ihren Namen noch Ihre E-Mail-Adresse oder Ihre Einträge. Er öffnet nichts und
        verhindert, dass dem Gerät später ein alter Schlüssel untergeschoben wird. Er verschwindet
        mit der App, auf iPhones und iPads erst mit der nächsten Installation oder dem Zurücksetzen
        des Geräts, im Browser mit den Websitedaten. Im Modus „Öffentlicher Computer“ entsteht er
        nicht.
      </p>
      <p>
        Wird Ihr Konto gelöscht, löschen auch Ihre Geräte ihre Kopie, wenn sie sich innerhalb von
        13&nbsp;Monaten wieder verbinden. Das gilt für Geräte, die dann noch angemeldet sind oder
        deren Sitzungen wir in den 90&nbsp;Tagen davor gezielt für Ihr Konto beendet haben, etwa bei
        einer Sperre. Auch ein Gerät, das Sie in der App entfernen oder das wir für Sie entfernen,
        löscht seine Kopie, wenn es sich innerhalb von 13&nbsp;Monaten danach wieder verbindet. Auf
        allen anderen Geräten bleiben Ihre Einträge, auch wenn ein neues Passwort oder eine neue
        Notfallkarte sie abgemeldet hat, bis Sie dort die App oder die Websitedaten löschen.
      </p>
      <p>
        Endet der Einsatz an Ihrer Schule, zeigt die App vor dem Löschen einen letzten Hinweis, mit
        dem Sie Ihre Einträge sichern können; sobald Sie ihn bestätigen, löscht sie die Kopie. Auf
        einem öffentlichen Computer, auf entfernten Geräten und auf Geräten, auf denen Ihr
        Studienbuch nie geöffnet war, entfällt dieser Hinweis.
      </p>

      <h3>Beendete Sitzungen</h3>
      <p>
        In diesen Fällen behalten wir von den betroffenen Sitzungen einen nicht umkehrbaren Prüfwert
        und den Zeitpunkt:
      </p>
      <ul>
        <li>
          <strong>Nach dem Löschen eines Kontos oder dem Entfernen eines Geräts:</strong> bis zu
          13&nbsp;Monate, ohne Kennung des Kontos und mit dem Grund, etwa ob der Einsatz an Ihrer
          Schule geendet hat. So erfährt ein Gerät, das sich später meldet, warum es abgemeldet ist,
          und löscht seine Kopie.
        </li>
        <li>
          <strong>Wenn wir nur die Sitzungen Ihres Kontos beenden,</strong> etwa bei einer Sperre:
          bis zu 90&nbsp;Tage mit Bezug zum Konto. Das Gerät behält dann seine Kopie und löscht sie
          nur, wenn in dieser Zeit auch das Konto gelöscht wird.
        </li>
        <li>
          <strong>
            Nach dem Entfernen eines Geräts, nach einer Sperre und wenn ein anderer Vorgang Ihre
            Geräte abmeldet,
          </strong>{" "}
          etwa eine neue Notfallkarte, nicht aber ein neues Passwort: bei Ihrem Konto, bis ein Gerät
          den Schlüssel Ihres Studienbuchs erneuert hat, und danach 35&nbsp;Tage, längstens bis zur
          Löschung des Kontos. So gilt die Erneuerung auch, wenn wir eine Datensicherung einspielen
          müssen.
        </li>
      </ul>

      <h3>Datensicherungen und Protokolle</h3>
      <p>
        Datensicherungen bewahren wir bis zu 35&nbsp;Tage auf. Was wir löschen, auch die Sicherungen
        Ihrer Schlüssel, bleibt darin bis zu 35&nbsp;Tage länger. Server-Protokolle und
        Absturzberichte bewahren wir bis zu 10&nbsp;Tage auf, Auszüge zu einem Sicherheitsvorfall
        bis zu dessen Abschluss. Gesetzliche Aufbewahrungspflichten, etwa aus Handels- und
        Steuerrecht, bleiben unberührt.
      </p>
      <p>
        Damit eine Löschung auch nach dem Einspielen einer Datensicherung bestehen bleibt, merken
        wir uns gelöschte Konten und entfernte E-Mail-Adressen bis zu 35&nbsp;Tage außerhalb der
        Datenbank: nur die zufällige Kennung des Kontos, bei der Löschung für eine einzelne Schule
        auch deren Kennung, die Art der Löschung und den Zeitpunkt.
      </p>

      <h2>6. Ihre Rechte</h2>
      <p>Sie haben nach der DSGVO das Recht auf</p>
      <ul>
        <li>Auskunft über die zu Ihnen gespeicherten Daten (Artikel&nbsp;15)</li>
        <li>Berichtigung unrichtiger Daten (Artikel&nbsp;16)</li>
        <li>Löschung (Artikel&nbsp;17)</li>
        <li>Einschränkung der Verarbeitung (Artikel&nbsp;18)</li>
        <li>Datenübertragbarkeit (Artikel&nbsp;20)</li>
        <li>
          Widerspruch gegen Verarbeitungen auf Grundlage berechtigter Interessen (Artikel&nbsp;21)
        </li>
      </ul>
      <p>
        Verschlüsselte Inhalte können wir nicht lesen. Sie sehen sie vollständig in der App auf
        Ihren Geräten; über alle übrigen Daten geben wir Auskunft. In der App können Sie Ihre
        Einträge mit den Fotos als PDF sichern, außer im Modus „Öffentlicher Computer“. Die Datei
        entsteht auf Ihrem Gerät, und wir erhalten sie nicht. Fehlt ein Foto auf dem Gerät, lädt die
        App es dafür verschlüsselt von unserem Server.
      </p>
      <p>
        Soweit eine Verarbeitung auf einer Einwilligung beruht, können Sie diese jederzeit mit
        Wirkung für die Zukunft widerrufen (Artikel&nbsp;7 Absatz&nbsp;3 DSGVO).
      </p>
      <p>
        Ein Konto ohne E-Mail-Adresse ist weder mit einem Namen noch mit einer E-Mail-Adresse
        verknüpft. Weder Ihre Schule noch wir erheben zusätzliche Daten, nur um es einer Person
        zuzuordnen (Artikel&nbsp;11 Absatz&nbsp;1 DSGVO). Ihre Rechte üben Sie deshalb am
        einfachsten in der App aus: Dort sehen Sie Ihre Einträge vollständig und können Ihr Konto
        löschen. Können Sie sich nicht mehr anmelden und hat Ihr Konto eine E-Mail-Adresse, kommen
        Sie über „Passwort vergessen“ wieder hinein. Sonst wenden Sie sich an Ihre Schule. Sie
        prüft, ob das Konto Ihnen gehört (Artikel&nbsp;12 Absatz&nbsp;6 DSGVO), und weist uns an.
        Dafür braucht sie die Konto-ID. Die App zeigt sie unter Profil, Diagnose auf jedem Gerät,
        das Ihr Konto noch kennt, auch wenn Ihre Anmeldung dort abgelaufen ist, aber nicht mehr,
        wenn Sie sich abgemeldet haben. Kennt kein Gerät mehr Ihr Konto, können wir es Ihnen nicht
        sicher zuordnen (Artikel&nbsp;11 DSGVO). Wir löschen es dann 13&nbsp;Monate nach der letzten
        Nutzung (Abschnitt&nbsp;5).
      </p>

      <h2>7. Beschwerderecht</h2>
      <p>
        Sie können sich jederzeit bei einer Datenschutz-Aufsichtsbehörde beschweren (Artikel&nbsp;77
        DSGVO). Für uns zuständig ist:
      </p>
      <DetailBlock label="Aufsichtsbehörde">
        {supervisoryAuthority.name}
        <br />
        {supervisoryAuthority.address}
        <br />
        <a href={supervisoryAuthority.url} rel="noreferrer" target="_blank">
          {supervisoryAuthority.url.replace("https://", "")}
        </a>
      </DetailBlock>

      <h2>8. Änderungen dieser Erklärung</h2>
      <p>
        Wir passen diese Erklärung an, wenn sich die Verarbeitung ändert. Es gilt jeweils die hier
        veröffentlichte Fassung mit dem oben genannten Stand.
      </p>
    </LegalPage>
  );
}
