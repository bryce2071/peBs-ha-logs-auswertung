"""Journal-Zeilen lesen und nur das Neue seit dem letzten Abruf verarbeiten."""

from __future__ import annotations

from pebs_logs_auswertung import zeilen as z

HOST = """2026-01-31 12:00:00.123+01:00 rechner bluetoothd[600]: Path /org/bleak/1 reserved
2026-01-31 12:00:01.000+01:00 rechner kernel: usb 1-1.3: USB disconnect, device number 5
2026-01-31 12:00:02.500+01:00 rechner dockerd[512]: time="2026-01-31T11:00:02Z" level=error msg="kaputt"
"""
SUPERVISOR = """2026-01-31 12:00:00.123+01:00 \x1b[32mINFO (MainThread) [supervisor.resolution.check] System checks complete\x1b[0m
2026-01-31 12:00:05.000+01:00 2026-01-31 12:00:05.000 WARNING (MainThread) [supervisor.apps.app] Watchdog found app evcc is failed, restarting...
2026-01-31 12:00:06.000+01:00 ERROR (SyncWorker_2) [supervisor.docker] Fehler
Traceback (most recent call last):
  File "x.py", line 1
"""
APP = """2026-01-31 12:00:00.000+01:00 [12:00:00] INFO: alles gut
2026-01-31 12:00:01.000+01:00 time="x" level=error msg="geht nicht"
2026-01-31 12:00:02.000+01:00 1766500000: Client steckdose-7 disconnected, not authorised.
2026-01-31 12:00:03.000+01:00 [lp-2  ] ERROR 2026/01/31 12:00:03 vehicle range: unexpected status: 404
2026-01-31 12:00:04.000+01:00 the error rate is fine
"""


def test_host_mit_programm() -> None:
    zeilen = z.lesen(HOST, "host")
    assert [(x.name, x.stufe) for x in zeilen] == [("bluetoothd", ""), ("kernel", ""), ("dockerd", "ERROR")]
    assert zeilen[1].text == "usb 1-1.3: USB disconnect, device number 5"
    assert round(zeilen[1].zeit - zeilen[0].zeit, 3) == 0.877


def test_supervisor_mit_farben_und_folgezeilen() -> None:
    zeilen = z.lesen(SUPERVISOR, "supervisor")
    assert [(x.stufe, x.name) for x in zeilen] == [("INFO", "supervisor.resolution.check"),
                                                    ("WARNING", "supervisor.apps.app"), ("ERROR", "supervisor.docker")]
    assert zeilen[1].text == "Watchdog found app evcc is failed, restarting..."
    assert zeilen[2].text.startswith("Fehler\nTraceback") and 'File "x.py"' in zeilen[2].text


def test_app_stufe_raten() -> None:
    assert [x.stufe for x in z.lesen(APP, "app")] == ["INFO", "ERROR", "", "ERROR", ""]


def test_nur_neue_zeilen() -> None:
    zeilen = z.lesen(HOST, "host")
    frisch, marke = z.neue(zeilen, None)
    assert len(frisch) == 3 and marke["n"] == 1
    assert z.neue(zeilen, marke) == ([], marke)
    mehr = z.lesen(HOST + "2026-01-31 12:00:02.500+01:00 rechner kernel: zwei zur selben Zeit\n"
                   "2026-01-31 12:00:09.000+01:00 rechner kernel: neu\n", "host")
    frisch, marke2 = z.neue(mehr, marke)
    assert [x.text for x in frisch] == ["zwei zur selben Zeit", "neu"]
    assert marke2["zeit"] > marke["zeit"]
    # ältere Zeilen (z. B. nach einem kürzeren Abruf) ändern die Marke nicht
    assert z.neue(zeilen[:1], marke2) == ([], marke2)


def test_leer_und_unlesbar() -> None:
    assert z.lesen("", "host") == []
    assert z.lesen("ohne Zeitstempel\nnoch eine", "app") == []
