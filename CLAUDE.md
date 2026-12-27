# peBs Logs-Auswertung – Hinweise für die Arbeit am Repo

- **Version** steht dreimal und muss gleich sein: `manifest.json`, `const.py` (`VERSION`), Karte (`const VERSION`).
  Ein Push auf `main` mit neuer Version erzeugt Tag und Release von selbst (`.github/workflows/release.yml`).
  Commit-Betreff: `x.y.z: Was ist neu`, darunter auf Deutsch, was sich für den Nutzer ändert. Nie von Hand taggen.
- **Öffentliches Repo:** keine echten Adressen, Namen, Hostnamen oder Logzeilen aus einem echten System. In Tests
  nur Adressen aus 203.0.113.x / 198.51.100.x bzw. 192.168.1.x (`tests/test_paket.py` prüft das).
- **Reine Logik ohne Home Assistant** in `regeln.py`, `zeilen.py`, `auswertung.py`, `hinweise.py`,
  `neustarts.py` – mit Tests
  (`python -m pytest tests`). Home Assistant nur in `koordinator.py`, `sammler.py`, `quellen.py`, `__init__.py`.
- **Neue Regel:** in `regeln.py` anlegen (Reihenfolge = Rang, die erste passende gewinnt), mit Erklärung `text`
  und Schritten `tun`; eine Beispielzeile in `tests/beispiele.py` und eine Zeile in `tests/test_regeln.py`.
- **Nur lesen:** Die Integration verändert nichts am System. `sammler.emit` läuft im schreibenden Programmteil und
  darf nichts Teures tun und nie selbst ins Log schreiben.
- **Karte:** Die Blöcke „gleich in allen peBs-Karten“ (PebsPosition … PebsVerbund) unverändert lassen. Neue
  Funktionen in der Karte als zugeklappte Erklärung (`_hilfe`) auf dem betroffenen Reiter beschreiben.
- Hinweise abhaken wie „Zu tun“ im peBs Assistenten; Zustände in `hinweise.py`, Karte und `services.yaml` gleich.
- `PebsPosition` ab 1.0.3: fängt `wurzel.innerHTML = …` ab und hält die Höhe der Karte, bis die neue `ha-card` ihren
  Inhalt zeigt (Lit zeichnet erst im nächsten Microtask – vorher rollte die Seite beim Tippen ganz nach oben); beim
  Tippen gelten zuerst Elemente mit `data-…`/`id`, dann erst Klassen. Gleich in allen peBs-Karten (seit 24.12.2026).
- **Neustarts** (ab 1.1.0): Zeiten aus dem Journal des Supervisors (`aus_supervisor`), ergänzt um selbst Erlebtes
  (`_beendet`, `_lauf_ergaenzen`); Kennung ist `hoch` (± 45 s). Die Analyse wird einmal je langsamem Neustart gebildet
  und gespeichert – ändert sich ihre Logik, bleiben alte Texte stehen.

## Weitere zeigen: Ansicht bleibt stehen (ab 1.1.1)

- Jeder Knopf, der Zeilen nachlädt („Weitere zeigen“, „Alle … zeigen“), bekommt das Attribut `data-pebs-weiter` (bei
  Umschaltern nur zugeklappt). `PebsPosition` hält dann fest, was über dem Knopf steht; die neuen Zeilen wachsen nach unten.

## Zahlen im Menü: Schalter je Bereich (seit 27.12.2026)

- Die Schalter stecken nicht in dieser Integration, sondern in „peBs Menü-Zahlen“ ab 2.1.0
  (`www/peBs-menue-zahlen/peBs-menue-zahlen.js` in Home Assistant, Eintrag `pebs-logs-auswertung-karte` in `KARTEN`).
- Sie brauchen von hier: das Attribut `bereiche` (Name → offen) an `sensor.pebs_logs_offene_hinweise`, die Knöpfe
  `.pchip[data-bereich="…"]` mit `.zahl` und den Reiter `.tab[data-tab="hinweise"]` mit `.zahl`.
- Neuer oder umbenannter Bereich in `BEREICHE` (`regeln.py`): dort in `KARTEN` ebenfalls eintragen.

## Dubletten (Regel für alle peBs-Integrationen, festgelegt am 27.12.2026)

- Wunsch des Nutzers: Vor jedem automatischen Anlegen oder Übernehmen prüfen, ob es das schon gibt.
  - Sicher doppelt: das neue Exemplar von selbst weg, das ältere bleibt mit allem, was daran hängt. Nur eine Meldung
    „… war eine Dublette“ – keine Aufgabe, zählt nirgends mit –, mit „Zurückholen“, wo es geht.
  - Unsicher: eine Frage „Ist das doppelt?“ mit Ja und Nein und beiden Dokumenten bzw. Einträgen direkt darunter
    (nebeneinander, am Handy untereinander). Nur dann eine Aufgabe.
  - Anderes Datum, anderer Betrag, andere Nummer oder eine andere Person im Haushalt: kein Doppel, keine Frage.
- Dokumente (Paperless, Synology Drive) prüft und löscht nur peBs Assistent; hier geht es um die eigenen Einträge.
  Vorbild: Repo peBs-Assistent, `dubletten_logik.py`, `dubletten.py`, in der Karte `_dublettenHtml` und
  `_dubletteFrageHtml` (dort in der CLAUDE.md: „Dubletten ab“).
- Diese Regel ist hier nur festgehalten. Was es in dieser Integration schon gegen Doppeltes gibt, steht oben; bei der
  nächsten passenden Änderung angleichen. Verlangt eine Regel oben ausdrücklich ein OK vor dem Löschen, vorher fragen.

## Aktualisieren-Knopf und „Zuletzt aktualisiert“ (feste Regel für alle peBs-Karten, 27.12.2026)

- Jeder Knopf, der Daten neu holt, nutzt den gemeinsamen Baustein `PebsAktualisieren` (Attribut `data-pebs-ak`, unverändert
  aus den anderen Karten): Solange es läuft, dreht sich das ⟳; danach kurz ✓ (grün) oder rot mit dem Grund. Holt die
  Integration von selbst Daten, setzt die Karte `data-pebs-ak="laeuft"`.
- Beim Knopf steht immer `pebsStand(zeit)`: „Zuletzt aktualisiert: TT.MM.JJJJ, HH:MM Uhr“ – mit Datum, nicht „Stand“,
  „heute“ oder „vor 5 Min.“. `zeit` ist der letzte gelungene Abruf der Integration; lädt der Knopf nur die Ansicht neu,
  der Zeitpunkt dieses Ladens. Nach dem Aktualisieren muss dort die neue Zeit stehen.
- `pebsStand` steht direkt hinter `PebsAktualisieren` und ist in allen peBs-Karten gleich.
