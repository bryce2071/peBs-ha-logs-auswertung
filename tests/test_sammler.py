"""Einträge aus dem Journal von Home Assistant (einmaliges Nachlesen) und aus dem Protokoll."""

from __future__ import annotations

import beispiele as b
from pebs_logs_auswertung import regeln as r
from pebs_logs_auswertung.sammler import Sammler, aus_journal, aus_systemlog

FEHLERVERLAUF = """Error doing job: Task exception was never retrieved (task: None)
Traceback (most recent call last):
  File "/usr/src/homeassistant/homeassistant/helpers/entity.py", line 10, in x
    self.async_write_ha_state()
  File "/config/custom_components/beispiel/sensor.py", line 5, in y
    raise ValueError("kaputt")
ValueError: kaputt"""


def test_fehlerverlauf_ergibt_ausnahme_und_integration() -> None:
    e = aus_journal(b.T0, "ERROR", "homeassistant", FEHLERVERLAUF)
    assert e.text == "Error doing job: Task exception was never retrieved (task: None)"
    assert e.ausnahme == "ValueError: kaputt" and e.pfad.endswith("custom_components/beispiel/sensor.py")
    [t] = r.einordnen(e, r.Umfeld())
    assert (t.regel.id, t.schluessel) == ("hintergrund", "beispiel")


def test_karten_meldung_bleibt_ganz() -> None:
    e = aus_journal(b.T0, "ERROR", b.KARTE.name, b.KARTE.text)
    [t] = r.einordnen(e, r.Umfeld())
    assert (t.regel.id, t.schluessel) == ("karte_fehler", "energie-karte")


def test_einzeiler() -> None:
    e = aus_journal(b.T0, "WARNING", b.BAN, b.ANMELDUNG_AUSSEN.text)
    assert e.text == b.ANMELDUNG_AUSSEN.text and not e.ausnahme


def test_aus_systemlog_nur_vor_dem_mitschreiben() -> None:
    liste = [{"timestamp": b.T0 - 5, "message": ["alt", "Setup of zha is taking over 10 seconds."], "level": "WARNING",
              "name": "homeassistant.setup", "source": ["setup.py", 1], "exception": "", "count": 3},
             {"timestamp": b.T0 + 5, "message": ["später"], "level": "ERROR", "name": "x", "count": 1}, {"kaputt": 1}]
    [(e, n)] = aus_systemlog(liste, b.T0)
    assert n == 3 and e.text.startswith("Setup of zha") and e.stufe == "WARNING"


def test_sammler_reiht_nur_ein() -> None:
    import logging

    s = Sammler(3)
    log = logging.Logger("custom_components.beispiel")
    log.addHandler(s)
    log.info("zu leise")
    for i in range(5):
        log.warning("Meldung %s", i)
    try:
        raise ValueError("kaputt")
    except ValueError:
        log.exception("Fehler")
    eintraege = s.leeren()
    assert [e.text for e in eintraege] == ["Meldung 3", "Meldung 4", "Fehler"]  # nur die letzten drei bleiben
    assert eintraege[-1].ausnahme == "ValueError: kaputt" and s.gesamt == 6 and s.leeren() == []
