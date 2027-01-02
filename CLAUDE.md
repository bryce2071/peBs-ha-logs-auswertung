# peBs Logs-Auswertung – Hinweise für die Arbeit am Repo

**Erster Schritt bei jeder Änderung** (Regel des Nutzers vom 2.1.2027): die Prüfliste durchgehen – `docs/pruefliste.md` im Repo
peBs-ha-assistent. Sind alle festen Regeln in dieser Karte enthalten und richtig umgesetzt, und stimmen die Hilfetexte hinter dem
Fragezeichen noch? Was fehlt oder falsch ist, gleich mit ändern und ihm danach sagen. Schnellprüfung (zeigt nur Abweichungen):
`python werkzeuge/karten_pruefen.py <Repo-Ordner>` im Repo peBs-ha-assistent.

## Überblick: Was die Integration kann und wo es steht

Durchsucht die Logs von Home Assistant nach Angriffsversuchen, Bremsen, Blockaden und Fehlern. Ein Hinweis je Ursache
(nicht je Logzeile), zum Abhaken. Nur lesen (Ausnahmen: Neustart-Zentrale, Speicher entlasten), keine Zugangsdaten. In Home Assistant: Dashboard „Sonstiges“, Tab „Logs“
(`dashboard-sonstiges/logs`, Karte `custom:pebs-logs-auswertung-karte`). Karte und Dienste nur für Administratoren.

| Thema | Datei |
| --- | --- |
| Regeln: welche Logzeile ergibt welchen Hinweis (Bereiche, Texte, Schritte „Was tun“, Schwellen) | `regeln.py` |
| Journal-Text von System, Supervisor, Apps in Zeilen zerlegen; nur Neues seit dem letzten Lesen | `zeilen.py` |
| Funde zählen, Hinweise bilden, wieder öffnen, aufräumen, Zugriffe je Adresse, Startzeiten, Log-Flut | `auswertung.py` |
| Zustände der Hinweise (wie „Zu tun“ im peBs Assistenten), Verbund-Kennung | `hinweise.py` |
| Neustarts: Liste, Dauer, Analyse langsamer Neustarts | `neustarts.py` |
| Neustart-Zentrale: Wünsche, Hindernisse, Prüfung danach, wann Claude gefragt wird | `zentrale.py` |
| Updates vor dem Neustart: was offen ist, Vorschlag, Reihenfolge, Zustände des Auftrags | `updates.py` |
| Neustart auslösen: warten, Updates installieren, neu starten, abbrechen, nach Updates suchen | `ablauf.py` |
| Stillstände messen (Puls, Speicherbereinigung, Programmstelle), Speicher entlasten, Reiter „Tempo“ | `stillstand.py` |
| Mitschreiben am Haupt-Logger (Warnung und höher), Einträge aus Protokoll und Journal | `sammler.py` |
| Journale und App-Liste über den Supervisor holen | `quellen.py` |
| Ablauf, Speichern, Ergebnis für Karte und Sensoren, Abhaken, Meldung an die Zentrale | `koordinator.py` |
| Dienste, Websocket (`…/daten`, `…/abonnieren`), Karte ausliefern | `__init__.py` |
| Einrichtung und Optionen | `config_flow.py`, `const.py` |
| Karte (Reiter Hinweise, Sicherheit, Tempo, Neustarts, Log-Flut) | `frontend/pebs-logs-auswertung-karte.js` |

- **Bereiche** (`BEREICHE` in `regeln.py`): Sicherheit, Bremsen & Blockaden, Verbindungen, Automationen & Vorlagen,
  Integrationen, Datenbank & Statistik, System & Hardware, Vor dem nächsten Update, Dashboards & Karten.
- **Quellen:** Home Assistant selbst wird laufend mitgeschrieben (`Sammler`, einmal je Minute ausgewertet). System,
  Supervisor und laufende Apps: das Ende der Journale alle 15 Minuten (Option), Marke je Quelle in `daten["marken"]`.
  Beim allerersten Lauf wird einmal `/core/logs` nachgelesen (`_core_einmal`, Merker `core_einmal`).
- **Hinweis-Leben:** Schwelle im Fenster der Regel erreicht → Hinweis. 14 Tage nichts mehr im Log → verschwindet.
  Zähler und Funde 30 Tage. „Erledigt“ und „nichts zu tun“ kommen zurück, wenn es wieder auftritt (`wieder_ab`),
  „ignoriert“ und „nein“ bleiben zu. Stufe: `warnung`, `pruefen`, `info`; bei „veraltet“ nach Monaten bis zur Frist.
- **Sicherheit:** abgewiesene Zugriffe je Adresse (`ip_art`: heim / aussen), ab 5 am Tag von einer Adresse eigener
  Hinweis, aus dem Heimnetz ab 3; SSH und MQTT aus den App-Journalen. Dazu zwei Hinweise aus dem Zustand statt aus
  dem Log (`SPERRE_AUS`, `MFA_FEHLT` in `koordinator.py`).
- **Tempo:** gemessene Startzeiten je Integration (`async_get_setup_timings`), Hinweis ab 20 Sekunden.
- **Beispiele aus dem Log** werden mit `saeubern` gekürzt; Passwörter, Zugangsschlüssel und geheime Adressen unkenntlich.
- **Entitäten:** `sensor.pebs_logs_status`, `…_offene_hinweise` (Attribut `bereiche`), `…_abgewiesene_anmeldungen`,
  `…_warnungen_fehler`, `button.pebs_logs_auswerten`. Sensoren zeigen nur Zahlen.
- **Dienste:** `auswerten`, `daten`, `diagnose` (welche Journale gelesen wurden – zum Prüfen nach Änderungen),
  `hinweis_antwort`, `hinweise_antwort` (mehrere auf einmal), `eintrag_erledigt` (für den peBs Assistenten), `neustart` (Zentrale); `daten` mit `hinweis` oder
  `neustart` liefert nur diesen einen.
- **Speicher:** `.storage/pebs_logs_auswertung.<Eintrag>`; wird beim Entfernen des Eintrags gelöscht. Nach einer
  Änderung an Regeln bleiben alte Funde bis zu 14 Tage als Hinweis stehen.
- **Karte ohne Home Assistant prüfen:** Seite mit Attrappen für `ha-card`/`ha-icon` und Daten aus `auswertung.py`
  in einem Browser ohne Fenster laden (412 px breit), auf Fehler und waagerechtes Rollen prüfen.

## Regeln für die Arbeit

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
- **Nur lesen:** Die Integration verändert nichts am System, außer Neustart und angehakten Updates über den Dienst `neustart` und `gc.freeze()` (Option `speicher_entlasten`). `sammler.emit` läuft im schreibenden Programmteil und
  darf nichts Teures tun und nie selbst ins Log schreiben.
- **Karte:** Die Blöcke „gleich in allen peBs-Karten“ (PebsPosition … PebsVerbund) unverändert lassen. Neue
  Funktionen in der Karte als zugeklappte Erklärung (`_hilfe`) auf dem betroffenen Reiter beschreiben.
- Hinweise abhaken wie „Zu tun“ im peBs Assistenten; Zustände in `hinweise.py`, Karte und `services.yaml` gleich.
  Mehrere auf einmal: Abschnitt „Mehrere Hinweise auf einmal abhaken“.
- `PebsPosition` ab 1.0.3: fängt `wurzel.innerHTML = …` ab und hält die Höhe der Karte, bis die neue `ha-card` ihren
  Inhalt zeigt (Lit zeichnet erst im nächsten Microtask – vorher rollte die Seite beim Tippen ganz nach oben); beim
  Tippen gelten zuerst Elemente mit `data-…`/`id`, dann erst Klassen. Gleich in allen peBs-Karten (seit 24.12.2026).
- **Neustarts** (ab 1.1.0): Zeiten aus dem Journal des Supervisors (`aus_supervisor`), ergänzt um selbst Erlebtes
  (`_beendet`, `_lauf_ergaenzen`); Kennung ist `hoch` (± 45 s). Die Analyse wird einmal je langsamem Neustart gebildet
  und gespeichert – ändert sich ihre Logik, bleiben alte Texte stehen.

## Neustart-Zentrale (ab 1.4.0, Regel für alle Claude-Chats)

- Anlass (29.12.2026): Der Nutzer arbeitet in mehreren Chats gleichzeitig, jeder startete Home Assistant selbst neu –
  261-mal in 15 Tagen, 173-mal keine 30 Minuten nach dem vorigen.
- **So arbeitet jeder Chat:** Vor einer Installation `neustart` mit `aktion: arbeite` (chat, was), danach
  `aktion: wunsch` (chat = Thema des Chats, was = Integration und Version). Den Nutzer
  nicht zum Neustart auffordern und ihn nicht in seine To-Dos schreiben – er startet nach Gefühl neu (sein Wunsch vom
  2.1.2027). **Nie selbst neu starten** (auch nicht über `ha_restart`). Erst wenn der Nutzer im Chat „neu
  starten“ sagt: `aktion: ausfuehren`; `trotzdem: true` nur, wenn er auch das will. Er kann auch selbst in der Karte
  tippen. Nach dem Start `aktion: stand` → `letzter` (`nicht_da`, `erledigt`, `endgueltig`).
- Auf Update und Backup wird immer gewartet, auf „arbeite noch“ (läuft nach höchstens 120 Minuten ab) nur ohne `trotzdem`.
  Die Konfiguration prüft `homeassistant.restart` selbst.
- **Updates mitmachen und warten (ab 1.6.0,** Wunsch des Nutzers vom 29.12.2026: nicht erst nach dem Neustart merken, dass
  noch Updates offen waren**):** `ausfuehren` legt einen Auftrag an (`daten["zentrale"]["auftrag"]`, Phasen in `updates.py`)
  und kehrt gleich zurück; `Ablauf._lauf` wartet (`WARTEN_MAX_S`), installiert nacheinander, wartet noch einmal, startet neu.
  Felder: `updates` (Entitäten), `empfohlene_updates` (sucht vorher selbst). Aktionen `suchen`, `abbrechen` (bei einem
  beendeten Auftrag: Meldung weg). Sagt der Nutzer im Chat „neu starten“, kommen seit 30.12.2026 die offenen
  Marketplace-Updates immer mit (sein Wunsch, für alle Chats): erst `suchen`, dann `ausfuehren` mit `updates` = alle
  Einträge mit `art` „marketplace“. Kern und Apps nur, wenn er „mit Updates“ sagt (`empfohlene_updates: true`). Vorher
  `stand` lesen: Hat ein anderer Chat gerade erst neu gestartet und ist kein Wunsch mehr offen, nicht noch einmal.
  - Nicht vorgeschlagen: neue Monatsversion des Kerns (Jahr.Monat anders), Betriebssystem. Beide starten selbst neu, deshalb
    zuletzt, nur eins davon, mit Backup. Nicht dabei: Supervisor, Firmware, NAS und Container (`art_von`).
  - Fehler → kein Neustart; schon installierte Marketplace-Updates werden als Wunsch „Updates aus der Neustart-Zentrale“
    eingetragen. Nach dem Start trägt `updates.abschliessen` das Ergebnis in `letzter["updates"]` ein.
  - Suche: Supervisor über `homeassistant.update_entity` (je eine Entität von Kern und Apps lädt alle). Für den Marketplace
    gibt es keinen Dienst (eigene Repositories sieht er nur alle 48 Stunden nach) – `_marketplace_suchen` nutzt dessen
    Objekt (`runtime_data`, geprüft an 2026.12.4). Ändert Home Assistant das, steht nur ein Hinweis in der Karte.
  - Suche im echten System geprüft am 29.12.2026, 19:13 (Neustart 19:07): alles gelesen, kein Hinweis, unter einer Minute.
    Zwei Minuten nach dem Start lief dieselbe Suche in die Zeitgrenze, weil der Abgleich des Assistenten Home Assistant 29
    Sekunden anhielt (behoben in Assistent 1.103.2). Über ha-mcp antwortet `suchen` erst nach dessen Wartezeit – danach
    `stand` lesen. „Updates installieren und neu starten“ lief im echten System zuletzt am 30.12.2026 um 02:01: zwei
    Marketplace-Updates installiert (`letzter.updates` = fertig), drei Wünsche aus anderen Chats miterledigt.
  - Installationen laufen in eigener Aufgabe (`_aufrufen`), damit Neuladen dieser Integration sie nicht abreißt.
- Kein Neustart, den der Nutzer nicht ausgelöst hat, auch nicht nachts: Die Loop-Alarme hängen an Home Assistant.
- `nach_start` erledigt alle Wünsche, egal wer neu gestartet hat. Verglichen wird mit `geladen` (beim Herunterfahren
  gemerkt), vorläufig nach 90 Sekunden, endgültig nach `NACHKONTROLLE_S`.
- **Auffälliges an Claude** (Einstellung `claude_neustart`, Standard aus): `pebs_assistent.frage` mit gekürztem Log,
  höchstens drei am Tag, dieselbe Auffälligkeit (`spur`, ohne Zahlen) nur einmal in 7 Tagen. Die Antwort steht am
  Neustart (Schlüssel `neustart:<fertig>`, in Python `wg_schluessel`, in der Karte `PebsWeitergeben`).
- **„Umsetzen lassen“** an offenen Hinweisen und auffälligen Neustarts (`_umsetzen`, wie in peBs Update-Überwachung):
  öffnet `claude.ai/new?q=…` mit dem Auftrag; Claude holt die Einzelheiten mit `daten`. Keine Logzeilen in den Link.
- Beim Nutzer seit 29.12.2026 eingeschaltet. Wird die Integration vor der zweiten Kontrolle neu geladen (Einstellungen
  gespeichert), holt `zentrale.kontrolle_offen` sie seit 1.5.0 nach. Geprüft am 29.12.2026 (Neustart 18:06, vom Nutzer
  über die Karte): Wunsch erledigt, zweite Kontrolle endgültig, nichts fehlte. Eine echte Frage an Claude kam noch nicht vor.
- Orange Zahl am Reiter „Neustarts“ = `sensor.pebs_logs_neustart_wuensche`; im Menü zählt sie über „peBs Menü-Zahlen“.

## Stillstände messen (ab 1.5.0)

- Anlass (29.12.2026): „Updating state … took“ traf auch triviale Sensoren (evcc, SolarNet), fast immer 2,8–3,0 Sekunden,
  einmal 6,6. Das Log nennt nur, wer gerade an der Reihe war, nicht die Ursache. Verdacht: Pythons Speicherbereinigung
  (volle Runde über alle Objekte, hält alles an) – belegen soll es diese Messung.
- `Waechter`: Puls in der Schleife alle `PULS_S` (`loop.call_later`, Verspätung ab `AB_S` = Stillstand), `gc.callbacks`
  (Dauer jedes Aufräumens ab `SPEICHER_AB_S`), eigener Thread für die Programmstelle (`ort`: nur Datei und Funktion).
  Ursache „speicher“, wenn mindestens `SPEICHER_ANTEIL` des Stillstands auf das Aufräumen fällt, sonst „programm“ (Probe)
  oder „unklar“. Die Rückrufe messen nur; gebucht wird einmal je Minute (`stillstand.buchen` in `_leeren`).
- Speicher: `daten["stillstand"]` {liste, speicher je Tag [Anzahl, Summe, längstes]}, 30 Tage. Dienst `daten` → `stillstand`.
- Probe außerhalb von Home Assistant (29.12.2026): volles Aufräumen über 5 Mio. Objekte dauerte 1,12 s, nach `gc.freeze()`
  0,0 s. Das zeigt nur, dass die Größenordnung möglich ist – kein Beleg für das echte System.
- Erste Messung (29.12.2026, 19:06–19:12, nach dem Neustart 19:07): zwei Ursachen. **Speicher:** volle Runden dauern
  2,5–2,95 s und halten alles an, genau die Länge der früheren Stillstände – Verdacht damit belegt; wie oft das im
  Alltag vorkommt, zeigt erst eine längere Messung. **Programm:** peBs Assistent 29,1 s (Zahlungsabgleich) und 10 s
  (`kosten_belege`) → 1.103.2; dazu kurz nach dem Start peBs Kontoauszüge (`buchungen.suchen` 5,2 s), Functions Board (6,2 s,
  fremd), peBs Hausanalyse (`zeilen_aus_statistik` 4 s). Viele kurze um 1–2 s ohne eigene Stelle: Last in anderen Threads.
- **Speicher entlasten (ab 1.7.0,** Option `speicher_entlasten`, Standard an; Ja des Nutzers am 29.12.2026**):** 600 Sekunden nach
  dem fertigen Start wird vorgemerkt (`entlasten_vormerken`), nach dem nächsten gründlichen Aufräumen (Runde 2 oder ab
  0,5 s) ruft der Puls `gc.freeze()` auf (`entlasten_wenn_moeglich`). Selbst löst das kein Aufräumen aus: kein zusätzlicher
  Stillstand, und es wird kaum Abfall eingefroren. Einmal je Lauf von Home Assistant (Merker `hass.data[DOMAIN]["entlastet"]`,
  übersteht Neuladen); Ausschalten oder Entfernen → `gc.unfreeze()`. Stand in `daten["stillstand"]["entlastet"]` {zeit,
  vorher, anzahl, laengste}. `gc.get_freeze_count()` nie im Betrieb aufrufen: zählt jedes Objekt (0,4 s bei 9 Mio.).
  Geprüft mit Python 3.14.6 (Gerät: 3.14.10): `freeze` und `unfreeze` unter 1 ms. Danach räumt Python öfter gründlich auf,
  aber nur noch über Neues – wächst das stark, dauert es wieder länger.
- Stand der Messung am 29.12.2026, 19:36 (rund 30 Minuten Betrieb, davon viel Start): Programm 66-mal, zusammen 237 s,
  Speicher 6-mal, zusammen 17 s. **Der größere Teil kommt also von Integrationen**, vor allem peBs Assistent
  `zahlung_status` (1.103.2 und 1.104.1) und peBs Kontoauszüge, Suche in den Buchungen (`_passt`, je 5–6 s am Stück;
  behoben in Kontoauszüge 1.52.3).
- Nachgemessen am 30.12.2026 (Lauf 00:58–02:01 mit 1.8.0, Assistent 1.109.1, Kontoauszüge 1.52.3): Assistent `zahlung_status` und
  Kontoauszüge `_passt` kommen nicht mehr vor. Nach den ersten zehn Minuten in 52 Minuten 26 Stillstände, zusammen 48 s,
  längster 4,1 s; davon keiner durch das Aufräumen des Speichers (davor noch einer mit 2,8 s um 01:03). Passt dazu, dass
  das Entlasten wirkt; den Stand `entlastet` dieses Laufs hat der Neustart um 02:01 gelöscht. Übrig: peBs Kostenaufstellung
  `norm` (5-mal, 1.20.1 aktiv seit 02:05), `dhcp` (5-mal, bis 3,3 s, Home Assistant selbst), pyscript (3-mal, je rund 2 s).
- `daten` → `stillstand.liste` liefert nur die neuesten 60; für lange Läufe vor dem nächsten Neustart auswerten.
- Nachgemessen am 30.12.2026, 02:31 (Lauf seit 02:05): **Entlasten wirkt** – längstes gründliches Aufräumen vorher 3,12 s, seit 02:16
  bei sieben Runden höchstens 0,27 s. pyscript (alle 15 Minuten rund 2 s) war der Fahrzeugplan des Nutzers, in einem anderen
  Chat um 02:06 behoben; um 02:15 und 02:30 kein Stillstand mehr. Seit 02:17 nur noch peBs News (`logik.py`, `koennte`: 1,05 und
  2,92 s um 02:29) – behoben in News 1.9.2, aktiv seit dem Neustart 02:50; ein ganzer Suchlauf um 03:05 ohne Stillstand in
  peBs News.
- Stand 30.12.2026, 03:09 (Lauf seit 02:53): entlastet um 03:04 (vorher 2,99 s, danach höchstens 0,4 s in fünf Minuten). Auffällig
  bleibt der Zahlungsabgleich im peBs Assistenten (`_aehnlich`, `frei`, `zahlung_finden`): kurz nach dem Start mehrere Stillstände
  von 1–2 s hintereinander (02:08 und 03:06–03:07) – ein einzelner Schritt zwischen zwei Pausen dauert noch zu lange. Behoben in
  Assistent 1.110.1 (Suche im Hintergrund), aktiv seit dem Neustart 10:48.
- Nachgemessen am 30.12.2026, 10:48 (Lauf 02:53–10:48, fast acht Stunden): **Entlasten hält** – 137 gründliche Runden, längste 0,77 s
  (vorher 2,99 s). Von 03:10 bis 10:48 nur 15 Stillstände, längster 2,8 s, 14 davon durch Functions Board (`prints.py`, `uses.py`;
  fremde Integration), keiner durch peBs-Integrationen.
- Functions Board am 30.12.2026, 11:14 auf Wunsch des Nutzers komplett deinstalliert (Eintrag, eigene Daten, Marketplace-Dateien),
  seit dem Neustart 11:31 ganz weg; in den ersten acht Minuten danach kein Stillstand mehr mit `prints.py` oder `uses.py`.
- Nachgemessen am 30.12.2026, 11:10 mit Assistent 1.110.1: Abgleich um 11:08 allein angestoßen (Dienst `zahlung`, `pruefen`; 52
  Rechnungen) ohne Stillstand ab 1 s. Beim Start (10:54) noch einer mit 2,2 s in `_gueltige_nummer`, vorher 10 und mehr.

## Mehrere Hinweise auf einmal abhaken (ab 1.8.0)

- Wunsch des Nutzers (30.12.2026, bei 44 offenen Hinweisen): ein Knopf „Alle als erledigt markieren“, als zweite
  Möglichkeit auswählen (anhaken), dann „Ausgewählte als erledigt markieren“, dazu „Alle auswählen“ und „Keins auswählen“.
- **Karte** (Reiter „Hinweise“, Leiste unter der Überschrift, `_hLeisteHtml`): „Alle als erledigt markieren“ fragt erst
  nach (`_hAlleSicher`, mit Anzahl und gewähltem Bereich) und meint die offenen Hinweise, die gerade zu sehen sind
  (`_hOffen` – mit Bereichsfilter nur dieser Bereich; zurückgestellte und abgeschlossene nie). „Auswählen“ (`_hWahl`,
  Set der Kennungen): statt des Kreises ein Kästchen (`.haken.wahl`, `h-wahl`), Leiste mit „N von M ausgewählt“, alle,
  keins, „… als erledigt markieren“, „anderer Zustand …“ (`select.h-mehr-wahl`; ohne „offen“, „erledigt“ und „später“ –
  später braucht einen Tag) und „Fertig“; ab vier offenen Hinweisen steht die Leiste auch unter der Liste. Auf den
  anderen Reitern (`_bereichHinweise`) gibt es keine Auswahl.
- **Dienst `hinweise_antwort`:** `ids` + `status` (alle gleich, Standard erledigt) oder `eintraege` [{id, status,
  spaeter}] (je Hinweis eigener Zustand – so arbeitet „Rückgängig“ der Karte, `h-zurueck-mehr`). Höchstens
  `MEHRERE_MAX`. Erst wird alles geprüft (ein falscher Zustand ändert nichts), dann einmal gespeichert und einmal neu
  gezeichnet; der Verbund wird je geändertem Hinweis gemeldet. Logik: `hinweise.mehrere`, Test in `tests/test_hinweise.py`.
  Antwort {ok, anzahl, text, geaendert [{id, status, spaeter, vorher}], fehlen}.
- Für Claude im Chat: mehrere Hinweise mit einem Aufruf von `hinweise_antwort` abhaken statt einzeln.
- Erklärt zugeklappt auf dem Reiter („Erklärung: Mehrere Hinweise auf einmal abhaken“). In der Karte geprüft mit
  Attrappen im Browser ohne Fenster (412 px).
- Stand 30.12.2026, 01:55: 1.8.0 läuft seit dem Neustart um 00:58 (über die Neustart-Zentrale, Wunsch erledigt, nichts
  fehlte). Der Dienst ist im echten System da und antwortet (Probe mit einer Kennung, die es nicht gibt: nichts
  geändert, `fehlen` gefüllt). Echte Hinweise wurden dabei nicht abgehakt – das Abhaken in der Karte hat der Nutzer
  noch nicht zurückgemeldet. Klein und offen: Der Text bei „nichts geändert“ plus fehlenden Kennungen liest sich holprig.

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
  Vorbild: Repo peBs-ha-assistent, `dubletten_logik.py`, `dubletten.py`, in der Karte `_dublettenHtml` und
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

## „Antworten“ im Baustein „Weitergeben“ (gemeinsamer Baustein, von Anfang an; Erklärung in der Karte ab 1.2.1)

- Wunsch des Nutzers (20.12.2026): direkt unter Claudes Antwort antworten können, ohne woandershin zu springen.
- Unter der letzten beantworteten Rückfrage aus „Claude fragen“ steht „Antworten“ – das Feld öffnet sich genau dort
  (`fragenFormular(karte, k, auf)`), gesendet über `pebs_assistent.frage` mit `antwort_auf`; Claude sieht dabei Frage
  und Antwort davor. Erklärung zugeklappt in der Hilfe („Claude antworten“). Abhaken durch Claude: diese
  Karte gibt bei offenen Einträgen `erledigen` (domain, ziel, was) mit, der peBs Assistent ruft danach
  `eintrag_erledigt` auf (ab Assistent 1.68.0). Den Baustein in allen peBs-Karten gleich halten (Vorlage: eine
  aktuelle Karte, z. B. peBs Kontoauszüge).

## Fragen an Claude als orange Zahl (ab 1.3.0, Regel für alle peBs-Karten mit „Claude fragen“)

- Wunsch des Nutzers (27.12.2026): Alles, was er in Home Assistant in ein Claude-Feld eingibt, bekommt eine orange Zahl
  und zählt in jedem Bereich mit, wo das geht – vom Absenden, bis die Antwort gesehen ist.
- Der Baustein „Weitergeben“ (gleich in allen peBs-Karten, Stand peBs Assistent 1.97.0) schickt beim Fragen den Reiter
  mit (`pebsReiter()` der Karte) und hat die Helfer `claudeAnzahl` (je Eintrag, Schlüssel wie bei
  `PebsWeitergeben.knoepfe`), `claudeJeReiter` (Fragen ohne oder mit unbekanntem Reiter zählen beim angegebenen Reiter,
  so ergeben die Reiter zusammen alle Fragen der Karte), `claudeZahl` (orange mit Sprechblase, `.pebs-claude-zahl`) und
  `claudeNeu` (in `set hass`: neu zeichnen, wenn sich die Zahlen ändern). Daten: `sensor.pebs_assistent_in_arbeit`,
  Attribute `claude_schluessel` und `claude_reiter`. peBs Menü-Zahlen färbt die Zahl grau, wenn „Fragen an Claude“ der
  Karte nicht mitzählt.
- Hier: Zahl an den Reitern (`claudeJeReiter`, ältere Fragen ohne Reiter beim ersten Reiter), `pebsReiter()` = `this._tab`, `set hass` zeichnet bei `claudeNeu` neu. Die Hinweise tragen die Zahl am Knopf „Claude fragen“ (peBs Menü-Zahlen). Hilfe: Punkt in „Wichtig zu wissen“.
- Neue Einträge mit „Claude fragen“ bekommen die Zahl ebenso, neue Bereiche die Summe ihrer Einträge.

## Veröffentlichung: Lizenz, Haftungsausschluss, keine echten Daten

Das Repo ist öffentlich. Seit 6.12.2026 gilt (so für alle peBs-Repos festgelegt):

- Lizenz MIT (Datei `LICENSE`). Die README endet mit dem Abschnitt „Haftungsausschluss“ (privates Hobbyprojekt,
  kostenlos und ohne Gewähr, Nutzung auf eigene Gefahr, darunter eine englische Zeile) – beim Überarbeiten der
  README stehen lassen.
- Tests, Beispiele und Kommentare nur mit erfundenen Namen und Orten (z. B. „Musterstadt“): keine echten Namen,
  Adressen, Koordinaten, Kennzeichen, Vertrags- oder Versichertennummern, Zugangsdaten oder Messwerte.

## ✕ zum Leeren (gemeinsamer Baustein)

- Regel für alle peBs-Karten (Wunsch des Nutzers vom 8.12.2026): in jedem Eingabe- und Suchfeld ein ✕ zum Löschen des
  Eingetippten. `PebsLeeren` in `custom_components/pebs_logs_auswertung/frontend/pebs-logs-auswertung-karte.js` steht
  vor „Markieren und kopieren“ und ist in allen peBs-Karten mit Eingabefeldern gleich – Änderungen in allen Karten
  mitziehen; für neue Karten unverändert aus einer bestehenden nehmen. Eingebunden mit
  `PebsLeeren.anbinden(this.shadowRoot)` in `PebsLogsAuswertungKarte`. Neue Felder brauchen nichts: Der Baustein
  kennzeichnet sie selbst (MutationObserver, Attribut `data-pebs-x`).
- Verhalten: Steht etwas im Feld, zeigt es rechts ein ✕ – in Suchfeldern immer (`type="search"` oder „such“, „search“,
  „filter“ in Name, Klasse, Platzhalter bzw. `data-*` → `data-pebs-x="suche"`), in anderen Feldern nur mit Fokus, am
  Rechner auch beim Darüberfahren. Schmale Felder (unter 110 px, `data-pebs-x-eng`) bekommen ein kleineres ✕,
  mehrzeilige eins oben rechts (links vom Rollbalken). Tipp aufs ✕: Feld leer, `input` sofort, `change` beim Verlassen
  des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt war; ein nicht ausgewähltes Suchfeld bekommt dabei
  keinen Fokus (am Handy geht keine Tastatur auf). Strg+Z gleich danach holt den Text zurück.
- Technik: Das ✕ ist ein Hintergrundbild im Feld (kein zusätzliches Element, das Layout bleibt); der Tipp in seinen
  Bereich wird in der Capture-Phase der Wurzel abgefangen (`pointerdown`, `mousedown`, `click`). Felder ohne
  Platzhalter bekommen `placeholder=" "`, damit `:placeholder-shown` „leer“ erkennt. Seit 28.12.2026 (Version 1.3.1)
  prüft auch `mousedown` den Tipp, wenn kein `pointerdown` ankam – am Handy schluckt der Griff zum Vergrößern
  niedriger Textfelder (unten rechts, für Finger rund 30 px groß) sonst die Berührung, nur `mousedown` und `click`
  kommen an.
- Ohne ✕ bleiben Datum und Uhrzeit, Haken, Schieber und Dateiauswahl, schreibgeschützte Felder und Felder mit
  `data-pebs-x="aus"` – für Felder mit eigenem Knopf zum Leeren (hier keins).
- Erklärt zugeklappt unter „Wichtig zu wissen“ (Punkt „✕ zum Leeren“, seit 1.3.2).

## Fragezeichen und Zahnrad (ab 1.9.0, gemeinsamer Baustein `PebsLeiste`)

- Regel des Nutzers für alle peBs-Karten (30.12.2026, Muster: peBs FRITZ!Box-Infos 1.14.0): Erklärungen stehen nur hinter
  einem Fragezeichen, Einstellungen nur hinter einem Zahnrad – beide rechts außen in einer schmalen Zeile über der Karte.
  Nur die Zeichen öffnen (nicht die Zeile, kein Pfeil nach unten). Der Bereich geht direkt darunter auf: Erklärungen grün
  umrandet, Einstellungen blau (`#1976d2`), Kopf- und Fußzeile in der Rahmenfarbe mit Pfeil nach oben, beide schließen auf
  ganzer Breite. Abschnitte der Erklärungen als kräftige Balken: „Zu den Einstellungen“ (nur solange sie offen sind),
  „Zum Reiter …“ (nur der gerade offene Reiter – nicht überall dieselbe Hilfe), „Allgemein“.
- Baustein `PebsLeiste` (Block „Fragezeichen und Zahnrad (gleich in allen peBs-Karten)“, Vorlage: peBs-ha-update-ueberwachung (ab 1.3.0)) –
  unverändert übernehmen. Er hält Zeile und Bereiche in einem eigenen Knoten (`#pl`) und setzt ihn nach jedem Zeichnen an
  den Anfang des Schattenbaums: `PebsLeiste.zeichnen(this, { hilfe, einst, einstHilfe, geaendert, neu })` direkt nach
  dem Zeichnen, vor dem Anbinden der Klicks. Offen/zu: `PebsLeiste.offen(karte, name)`, `PebsLeiste.oeffnen(…)`.
- peBs Menü-Zahlen (ab 2.14.0): `pebsEinstellungenPlatz()` gibt `PebsLeiste.platz(this)` zurück – bei offenen
  Einstellungen `#pl-mz`, sonst `null`. Dort stehen die Schalter „Im Menü mitzählen“; Menü-Zahlen zeigt für die Karte kein
  eigenes Zahnrad mehr. Hat die Karte keine eigenen Einstellungen, zeigt sie das Zahnrad nur, wenn Menü-Zahlen nachfragt.
- In dieser Karte:
  - Keine eigenen Einstellungen in der Karte (die stehen unter Geräte & Dienste): nur das Fragezeichen; das Zahnrad erscheint für die Schalter von Menü-Zahlen.
  - `_render` sammelt die `_hilfe`-Blöcke des offenen Reiters in `this._plTeile` und gibt sie als „Zum Reiter …“ weiter; `_hilfeAllgemein()` steht unter „Allgemein“ und nicht mehr über den Reitern.
- Auf- und Zuklappen: gemeinsamer Baustein `PebsKlappen` (unverändert aus peBs News 1.10.0), eingebunden mit
  `PebsKlappen.anbinden(shadowRoot)` – Doppelpfeil rechts an jeder aufklappbaren Zeile, ganze Zeile antippbar, Zeile
  „Zuklappen“ am Ende; ausnehmen mit `data-pebs-klapp="aus"`. Keine eigene `summary::after`-Gestaltung in der Karte.
- Neue Erklärungen weiter mit `_hilfe(…)` im betroffenen Reiter schreiben – sie landen von selbst hinter dem Fragezeichen.
  Nicht wieder unten in den Reiter oder als eigenen Reiter „Hilfe“/„Einstellungen“ bauen.
- Geprüft am 30.12.2026 im Test-Browser (echtes Chrome mit nachgebautem Home Assistant: Fragezeichen, Reiterwechsel,
  Zuklappen, Platz für Menü-Zahlen übersteht das Neuzeichnen); im echten Home Assistant vom Nutzer noch nicht angesehen.

### Zeilenfarben, Version in der Kopfzeile (ab 1.9.1, Baustein `PebsLeiste` wie in peBs-ha-youtube 1.26.5)

- Aufklappbare Zeilen im grünen und blauen Bereich hinterlegt (`--pl-zeile` grau, `--pl-zeile-offen` hellgrün/hellblau, oben und „Zuklappen“ unten) und schmaler.
- Im blauen Bereich keine Trennlinien (`section`, `hr`) und kein Leerraum vor den Überschriften-Balken.
- Versionsnummer rechts in der Kopfzeile: Getter `pebsVersion` der Karte (oder `version` an `PebsLeiste.zeichnen`); eigene Versionszeilen in Erklärungen/Einstellungen entfernt.

## Kleines Fragezeichen am Abschnitt (ab 1.10.0)

- Wunsch des Nutzers (31.12.2026, Regel für alle peBs-Karten, Vorbild peBs Assistent 1.113.0): Die Erklärung zu einem
  einzelnen Abschnitt oder Kasten steht nicht oben hinter dem großen Fragezeichen, sondern hinter einem kleinen grünen
  Fragezeichen rechts in der Überschrift des Abschnitts. Hinter dem großen Fragezeichen bleibt, was die ganze Karte, einen
  ganzen Reiter oder die Einstellungen erklärt.
- Baustein in der Karte: `_hilfeK(key, titel, punkte, nachsatz)` → `{ knopf, text }` (gleich in allen Karten mit diesem
  Umbau; Stil `.hk-knopf`, `.hk-text`, `.hk-zu`, `.hk-kopf`). `knopf` gehört in die Überschrift, `text` direkt darunter.
  Auf und zu geht ohne Neuzeichnen (ein Klick-Hörer an der Wurzel, Attribut `data-hk`); offen bleibt über `_hkOffen`
  auch nach dem Neuzeichnen. Kein Knopf in einen `<button>` setzen.
- Hier: „Neustart-Zentrale“ (`zentrale`) und „Stillstände“ (`stillstand`); die übrigen Erklärungen gelten für einen ganzen Reiter und bleiben hinter dem großen Fragezeichen.
- Neue Abschnitte mit eigener Erklärung genauso bauen, nicht mit `_hilfe(…)`.
- Geprüft am 31.12.2026: Baustein für sich im Test-Browser (öffnen, schließen, Neuzeichnen, 40 px Tippfläche), die Karte
  selbst nur mit `node --check` und den Tests – nicht im Bild und nicht im echten Home Assistant.

## Zustand als helles Feld mit Liste (ab 1.11.0, gemeinsamer Baustein `PebsAuswahl`)

- Wunsch des Nutzers (1.1.2027): Auswahlfelder sollen überall aussehen wie „Gerätekategorie“ in peBs Geräteverwaltung –
  helles Feld mit Wert und Pfeil, darunter klappt die Liste auf. Vorlage war „Stand“ in peBs Hausanalyse Live 1.31.0; nach
  seiner Freigabe am 1.1.2027 in allen Karten mit Zustands-Auswahl in einem Rutsch eingebaut (Krankenkassenleistungen,
  Kontoauszüge, Strom & Wasser, Versicherungen, Google Play, Update-Überwachung, Logs-Auswertung, Assistent).
- `PebsAuswahl` steht vor „✕ zum Leeren“ und ist in allen diesen Karten gleich – Änderungen überall mitziehen. Eingebunden
  mit `PebsAuswahl.anbinden(this.shadowRoot, "select.st-wahl")` direkt nach `PebsLeeren.anbinden(…)`.
- Das `<select class="st-wahl">` bleibt im HTML der Karte und in den Tests, wie es ist: Der Baustein blendet es aus
  (`pebs-aw-quelle`), stellt dahinter `button.pebs-aw-knopf` und beim Antippen `.pebs-aw-box` (ab 9 Einträgen mit
  Suchfeld, Gruppen aus `<optgroup>`), setzt beim Antippen einer Zeile den Wert und löst `change` aus. Nach dem
  Neuzeichnen der Karte öffnet er eine offene Liste wieder (Schlüssel aus den `data-…`-Attributen des Felds).
- Weitere Auswahlfelder der Karte bekommen den Baustein über die Auswahl im zweiten Argument von `anbinden` – bisher
  bewusst nur der Zustand; die übrigen Felder (Zeitraum, Sortierung, Filter …) sind normale Auswahlfelder geblieben.
- Hilfe: „Wichtig zu wissen“ (Punkt „Zustand als helles Feld mit Liste“). Geprüft am 1.1.2027 nur der Baustein allein im
  Test-Browser (Handybreite), nicht diese Karte im Bild.

## `PebsAuswahl` Fassung 2 (ab 1.11.1)

- Nur der gemeinsame Baustein ist ersetzt (gleich in allen Karten damit): kann jetzt auch `<input list>` und „neu
  anlegen“ (`data-pebs-aw-neu`), gebraucht in Geräteverwaltung und Medikamente. Hier ändert sich nichts Sichtbares.
- Entscheidung des Nutzers (1.1.2027): In dieser Karte bleibt es beim Zustand – die übrigen Auswahlfelder nicht umbauen.

## „Stimmt nicht“ und eigene Antworten (ab 1.12.0)

- Wunsch des Nutzers (1.1.2027): „stimmt nicht“ und eigene Antworten nicht nur in der Hausanalyse, sondern in jeder
  Karte mit „Stand“/„Zustand“. In einem Rutsch eingebaut in Krankenkassenleistungen, Kontoauszüge, Strom & Wasser,
  Versicherungen, Google Play, Update-Überwachung und Logs-Auswertung (Vorlage: peBs Hausanalyse Live 1.28.0).
- `hinweise.py` (Block gleich in allen diesen Integrationen – Änderungen überall mitziehen): Zustand `falsch`
  („stimmt nicht“, Alias `stimmt_nicht`; Abschluss ohne Tun; Verbund: ignoriert). Eigene Antwort = Dienst-Wert
  `eigen:<Text>` (höchstens 60 Zeichen): `deuten` (Muster `DEUTUNG`, Reihenfolge zählt) → Zustand, sonst „zu klären“;
  „später“ ohne Tag = 30 Tage. Der Text steht als `eigen` an der Antwort und im Stand (`stand()`).
- Dienstschema: Der Zustand nimmt zusätzlich `eigen:…` (`vol.Match`). Mit Assistent: `assistent.py` – `FORM_ZUSTAND`
  mit `falsch`, Feld `eigene_antwort` (geht vor dem Zustand).
- Karte: `AUFGABE_STATUS` mit „stimmt nicht“; `select.st-wahl` trägt `data-pebs-aw-neu` (Neues über das Suchfeld von
  `PebsAuswahl`), `_hStatusWahl` schickt dann `eigen:<Text>`; `statusWahl(st, spaeter, eigen)` zeigt die Gruppe „eigene
  Antworten“ aus `EIGENE_ANTWORTEN` (gesammelt aus den Hinweisen, die eine tragen – keine eigene Liste im Speicher).
- Seit 1.13.0 wird daraus gelernt und nach Unklarem gefragt (nächster Abschnitt) – bis dahin bewusst nicht.
- Test: `tests/test_stimmt_nicht.py`. Karte nur mit `node --check` geprüft, nicht im Bild.

## Aus Antworten lernen, nach unklaren fragen (ab 1.13.0)

- Wunsch des Nutzers (1.1.2027): Die Karten sollen immer aus seinen Antworten lernen, und bei unklaren eigenen Antworten
  soll der Persönliche Assistent nachfragen – in allen eigenen Integrationen mit „Stand“/„Zustand“.
- `lernen.py` (gleich in Krankenkassenleistungen, Kontoauszüge, Strom & Wasser, Versicherungen, Google Play,
  Update-Überwachung, Logs-Auswertung, Assistent – Änderungen überall mitziehen; Vorlage Hausanalyse 1.28.0/1.30.0):
  Speicher `daten["lernen"]` = `wissen` (Antworten von Hand mit „stimmt nicht“, Notiz oder eigenem Text, höchstens 300) und
  `eigene` (Bedeutungen). Dieselbe Sache = Kennung ohne Datum (`spur`) oder gleicher Titel ohne Zahlen (`titel_spur`, nur zum
  Anzeigen). Ab zweimal „stimmt nicht“ zur selben Kennung: mittlere Stufe → Info, wichtige nie. Wird eine Antwort ersetzt
  oder zurückgenommen, fällt ihr Eintrag weg (`@lernend`).
- Unklar (`hinweise.deuten` leer) → Gruppe `antworten` in `assistent_offen` („Was bedeutet deine Antwort …?“, nur wenn es
  etwas zu fragen gibt); die Wahl gilt für alle gleichen Antworten, steht in `hinweise.GELERNT` und geht als Ereignis
  `pebs_antwort_bedeutung` an die anderen peBs-Integrationen – jede Frage nur einmal.
- Hier: `_ergebnis_bilden` → `lernen.anwenden`; `async_hinweis_antwort` trägt `@lernend`, `async_hinweise_antwort` ruft
  `lernen.zurueck`. Zurückgestuft wird `art` pruefen → info. Neue Dienste `assistent_offen` und `assistent_entscheiden` nur für
  diese Frage – die Hinweise bleiben in der Karte; ohne Administratorrechte leer.
- Karte: `wissenHtml` (blauer Kasten `.pebs-wissen`, Feld `wissen.satz`). Erklärt unter „Wichtig zu wissen“ („Lernt aus deinen
  Antworten“) samt Aufbewahrung. Neue Integrationen mit Hinweisen: `lernen.py` ebenso einbauen.
- Test: `tests/test_lernen.py`.

### „Was bedeutet deine Antwort …?“ zeigt die Hinweise dazu (ab 1.13.1)

- `lernen.py` (gleich in allen Integrationen damit): Die Frage bringt unter `details` die Hinweise mit, bei denen so geantwortet
  wurde – Titel, Tag, Text, Notiz (Regel vom 2.1.2027: Jede Frage bringt alles zum Beantworten mit).


## Aufklappen statt Springen, Doppelpfeil an jeder Zeile (ab 1.14.0)

- Regeln des Nutzers (2.1.2027) für alle peBs-Karten: (1) „So wenig wie möglich rumspringen“ – was er antippt, öffnet sich
  genau dort als aufklappender Bereich; springen darf nur der Weg in den Persönlichen Berater. (2) Jede aufklappbare Zeile
  hat rechts einen Doppelpfeil (kein einfacher Pfeil links – der sieht aus wie ein Haken), reagiert auf ganzer Breite und
  hat unten eine Zeile „Zuklappen“, ebenfalls auf ganzer Breite.
- Baustein `PebsKlappen` (Stand 02.01.2027, gleich in allen Karten) kann das auch für Bereiche mit eigenem Verfahren:
  `${PebsKlappen.kopf(offen)}` in die Zeile oben (`kopf(offen, true)` mit dem Wort „aufklappen“, `kopf(offen, false, true)`,
  wenn der Inhalt in derselben Zeile steckt), `${PebsKlappen.fuss('data-aktion="…"')}` ans Ende mit denselben data-Angaben,
  `${PebsKlappen.kopfKlein(offen)}` an kleine Knöpfe. Keine eigenen `mdi:chevron-up/down` mehr in solche Zeilen.
- Baustein `PebsEinblenden` („An Ort und Stelle aufklappen“, gleich in allen Karten): `PebsEinblenden.fuer(this)` mit `.aktionen` (wer
  bekommt den Doppelpfeil) und `.orte`; beim Antippen `.umschalten(el, () => html)`, nach jedem Zeichnen und vor dem Anbinden der
  Klicks `.zeichnen()`, beim Wechsel des Reiters `.leeren()`.

## Volle Breite

Regel des Nutzers (30.12.2026) für alle peBs-Karten: Die Karte nutzt immer die ganze Breite, passend zum Gerät. Keine feste
Höchstbreite (`max-width` in Pixeln) und kein `margin: 0 auto` am äußeren Rahmen (`:host`, `ha-card`, äußerster Behälter); begrenzt
werden dürfen nur Teile im Inneren. Steht eine Karte allein auf einer Ansicht, gehört sie in eine Ansicht vom Typ `panel`.
In der Karte hinter dem Fragezeichen erklärt („Volle Breite“).

## Reiterleiste halten (ab 1.14.2, gemeinsamer Baustein `PebsReiter`)

- Anlass (2.1.2027, zuerst in peBs Kontoauszüge 1.69.1 aufgefallen): Passt die Reiterleiste `.tabs` nicht ins Bild, sprang sie bei jedem
  Neuzeichnen an den Anfang zurück, der angetippte Reiter war nicht mehr zu sehen.
- `PebsReiter` steht vor „✕ zum Leeren“ und ist in allen Karten damit gleich – Änderungen überall mitziehen. Eingebunden mit
  `PebsReiter.anbinden(this.shadowRoot)` nach `PebsLeeren.anbinden(…)`. Er merkt sich, wie weit die Leiste gerollt ist, setzt das vor dem
  nächsten Bild wieder ein und rollt nach einem Reiterwechsel nur so weit, dass der gewählte ganz zu sehen ist.
- Der gewählte Reiter muss `an`, `aktiv` oder `aria-selected="true"` tragen. Karten, deren Leiste beim Neuzeichnen dasselbe Element bleibt
  (BVB, FRITZ!Box, Kaufwünsche), brauchen ihn nicht. Kontoauszüge hat dafür `_reiterHalten`.
- Geprüft am 2.1.2027 im Test-Browser (echtes Chrome, leere Inhalte, 360, 390 und 820 px breit), nicht auf einem echten Gerät.
