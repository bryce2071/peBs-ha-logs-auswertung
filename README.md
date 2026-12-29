# peBs Logs-Auswertung

Durchsucht die Logs von Home Assistant nach **Angriffsversuchen, Bremsen, Blockaden und Fehlern** und zeigt das
Ergebnis als Hinweise zum Abhaken – ein Hinweis je Ursache, nicht je Logzeile.

Die Integration liest nur. Sie braucht keine Zugangsdaten, sperrt nichts und löscht nichts. Neu gestartet wird Home
Assistant nur, wenn du es über die Neustart-Zentrale auslöst.

## Was ausgewertet wird

| Bereich | Beispiele |
| --- | --- |
| **Sicherheit** | abgewiesene Anmeldungen und Anfragen je Adresse (von außen / aus dem Heimnetz), gehäufte Versuche einer Adresse, gesperrte Adressen, falsche Anmeldungen am Terminal (SSH) und am MQTT-Broker, fehlende automatische Sperre, Administratoren ohne zweiten Faktor |
| **Bremsen & Blockaden** | blockierende Aufrufe in der Ereignisschleife, langsame Abfragen und Zustände, langsamer Start (mit Startzeiten je Integration), übersprungene Läufe von Automationen („Already running“) |
| **Verbindungen** | Geräte und Dienste, die oft nicht erreichbar sind, abgelaufene Zugangsdaten, Abfragegrenzen (429) |
| **Automationen & Vorlagen** | Fehler in Automationen und Skripten, fehlende Entitäten, Fehler in Vorlagen, fehlgeschlagene Aktionen und Benachrichtigungen |
| **Integrationen** | fehlgeschlagene Einrichtung, Entitäten, die nicht angelegt werden, Fehler im Hintergrund |
| **Datenbank & Statistik** | Rückstau des Recorders, zu große Attribute, rückwärts laufende Zähler, ungültige Einheiten |
| **System & Hardware** | Unterspannung, voller Arbeitsspeicher, Datenträgerfehler, USB-Abbrüche, Temperatur, abgestürzte Apps |
| **Vor dem nächsten Update** | alles, was laut Log „in Home Assistant 20xx.x nicht mehr funktioniert“ – mit der Zahl der Monate bis dahin |
| **Dashboards & Karten** | Fehler eigener Karten im Browser |

Dazu die **Log-Flut**: wer am meisten ins Log schreibt, je Tag und je Quelle.

## Quellen

- **Home Assistant**: Die Integration schreibt mit, sobald etwas als Warnung oder Fehler ins Log geht.
- **System, Supervisor und Apps** (nur mit Supervisor): Das Ende der Journale wird regelmäßig gelesen – über den
  Zugang, den Home Assistant zum Supervisor ohnehin hat.

## Karte

`type: custom:pebs-logs-auswertung-karte` – wird von der Integration ausgeliefert und auf allen Dashboards geladen.

Reiter: **Hinweise** · **Sicherheit** · **Tempo** · **Neustarts** · **Log-Flut**. Optionen: `tab` (Start-Reiter:
`hinweise`, `sicherheit`, `tempo`, `neustarts`, `flut`) und `titel`.

Hinweise haben dieselben Zustände wie „Zu tun“ im peBs Assistenten. „Erledigt“ und „nichts zu tun“ gelten für das,
was bisher im Log stand: Tritt es wieder auf, kommt der Hinweis zurück. „Ignoriert“ und „nein – mache ich nicht“
bleiben abgeschlossen. Steht 14 Tage nichts mehr dazu im Log, verschwindet ein Hinweis von selbst.

## Neustarts

Alle Neustarts als Liste: wann, wie lange (Herunterfahren und Starten getrennt), wodurch und was seitdem neu ist.
„Normal“ ist der mittlere Wert der letzten 20. Dauert einer mindestens 30 Sekunden und 20 % länger, wird das Log aus
genau dieser Zeit untersucht: worauf gewartet wurde, welche Integration länger lud als sonst, wer keine Antwort bekam
und was beim Herunterfahren hing. Mit Supervisor werden ältere Neustarts beim ersten Mal aus dessen Journal
nachgelesen. Gespeichert bleiben die letzten 300.

## Stillstände

Der Reiter „Tempo“ zeigt, wann ganz Home Assistant länger als eine Sekunde stand, wie lange und warum: Aufräumen des
Arbeitsspeichers, eine Integration, die zu lange rechnete (mit Stelle), oder unklar.

Ab 1.7.0 entlastet die Integration das Aufräumen: Frühestens zehn Minuten nach dem Start nimmt sie die dauerhaft
gebrauchten Daten davon aus (`gc.freeze()`), damit Home Assistant dabei nicht mehr sekundenlang steht. Das wirkt auf
**ganz Home Assistant**, kann etwas mehr Arbeitsspeicher kosten und lässt sich in den Einstellungen ausschalten.

## Neustart-Zentrale

Arbeiten mehrere Claude-Chats gleichzeitig, startet keiner selbst neu: Jeder trägt mit dem Dienst `neustart` seinen
Wunsch ein, du startest im Reiter „Neustarts“ einmal für alle. Läuft ein Update oder Backup, wartet der Neustart darauf
(höchstens 30 Minuten). Offene Updates von Home Assistant, Apps und Marketplace stehen mit Haken in der Liste und werden
auf Wunsch vorher installiert; die große Monatsversion und das Betriebssystem sind nicht vorgeschlagen. Schlägt ein Update
fehl, wird nicht neu gestartet.
Danach wird verglichen, ob alle Integrationen wieder laufen. Auf Wunsch geht nach einem auffälligen Neustart eine Frage
an Claude (über peBs Assistent).

## Datenschutz

Logs enthalten Adressen und Namen. Karte und Dienste sind deshalb **nur für Administratoren**; die Sensoren zeigen
nur Zahlen. In Beispielen aus dem Log werden Passwörter, Schlüssel und lange Zeichenketten unkenntlich gemacht.
Gespeichert wird im Konfigurationsordner (`.storage`), höchstens 30 Tage zurück (Neustarts: die letzten 300). Nichts verlässt Home Assistant, außer du schaltest „Auffällige Neustarts von Claude ansehen lassen“ ein (Standard: aus) oder tippst auf „Umsetzen lassen“ bzw. „Claude fragen“.

## Entitäten

- `sensor.pebs_logs_offene_hinweise` – Zahl der offenen Hinweise (Attribute: Warnungen, zu prüfen, zur Info)
- `sensor.pebs_logs_abgewiesene_anmeldungen` – abgewiesene Anmeldungen heute
- `sensor.pebs_logs_warnungen_fehler` – Warnungen und Fehler heute
- `sensor.pebs_logs_neustart_wuensche` – wie viele Chats auf einen Neustart warten
- `sensor.pebs_logs_status` – bereit / holt
- `button.pebs_logs_auswerten` – Journale jetzt lesen

## Mehrere Hinweise auf einmal abhaken (ab 1.8.0)

Über der Liste der offenen Hinweise: „Alle als erledigt markieren“ (mit Nachfrage; ist ein Bereich gewählt, nur dessen
Hinweise) und „Auswählen“ – dann hat jeder Hinweis ein Kästchen, dazu „Alle auswählen“, „Keins auswählen“,
„Ausgewählte als erledigt markieren“ und „anderer Zustand …“. Danach steht kurz „Rückgängig“ in der Meldung.

## Dienste

`auswerten`, `daten`, `diagnose`, `hinweis_antwort`, `hinweise_antwort` (mehrere Hinweise auf einmal), `eintrag_erledigt` (für den peBs Assistenten), `neustart` (Neustart-Zentrale).

## Einrichten

Über den Marketplace bzw. HACS als benutzerdefiniertes Repository (Integration) hinzufügen, Home Assistant neu
starten, dann unter Einstellungen → Geräte & Dienste „peBs Logs-Auswertung“ hinzufügen.

## Lizenz

MIT – siehe [LICENSE](LICENSE).

## Haftungsausschluss

Privates Hobbyprojekt – kostenlos und ohne Gewähr. Die Nutzung erfolgt auf eigene Gefahr; prüfe Ergebnisse und
Einstellungen selbst, bevor du dich darauf verlässt.

*Private hobby project, provided free of charge and without any warranty – use at your own risk.*
