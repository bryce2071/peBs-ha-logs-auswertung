"""Neustarts: aus dem Journal lesen, zusammenführen, „normal“ bestimmen, langsame untersuchen."""

from datetime import UTC

import pytest
from pebs_logs_auswertung import auswertung, neustarts
from pebs_logs_auswertung.zeilen import Zeile

T0 = 1_800_000_000.0
KERN = "supervisor.homeassistant.core"


def lauf_zeilen(start, enden=45, starten=150):
    return [Zeile(start, "INFO", "supervisor.docker.manager", "Restarting homeassistant"),
            Zeile(start + enden, "INFO", KERN, "Wait until Home Assistant is ready"),
            Zeile(start + enden + 20, "INFO", KERN, "Home Assistant Core state changed to "
                  "APIState(core_state='NOT_RUNNING', offline_db_migration=False)"),
            Zeile(start + enden + starten, "INFO", KERN, "Home Assistant Core state changed to "
                  "APIState(core_state='RUNNING', offline_db_migration=False)")]


def gefuellt(n=6, letzter=(45, 150)):
    d = auswertung.leer()
    zeilen = [z for i in range(n) for z in lauf_zeilen(T0 + i * 3600)] + lauf_zeilen(T0 + n * 3600, *letzter)
    for x in neustarts.aus_supervisor(zeilen):
        neustarts.aufnehmen(d, x)
    return d


def test_aus_journal_und_nicht_doppelt():
    d = gefuellt()
    assert len(d["neustarts"]) == 7
    assert neustarts.dauer(d["neustarts"][0]) == 195 and d["neustarts"][0]["art"] == "neustart"
    assert not neustarts.aufnehmen(d, {"beginn": T0 + 1, "hoch": T0 + 47, "fertig": T0 + 195, "wer": "Test"})
    assert len(d["neustarts"]) == 7 and d["neustarts"][0]["wer"] == "Test"


def test_absturz_update_und_abbruch():
    ohne = [Zeile(T0 - 9000, "INFO", "x", "anderes")] + lauf_zeilen(T0)[1:]
    (x,) = neustarts.aus_supervisor(ohne)
    assert x["art"] == "unerwartet" and x["beginn"] is None and neustarts.dauer(x) == 150
    (x,) = neustarts.aus_supervisor(lauf_zeilen(T0)[1:])
    assert x["anfang_fehlt"] and x["art"] == "neustart"
    update = [Zeile(T0 - 300, "INFO", KERN, "Updating Home Assistant to version 2026.1.1")] + lauf_zeilen(T0)
    (x,) = neustarts.aus_supervisor(update)
    assert x["art"] == "update" and x["neu"][0]["auf"] == "2026.1.1"
    ab = neustarts.aus_supervisor(lauf_zeilen(T0)[:3] + lauf_zeilen(T0 + 120))
    assert [x["art"] for x in ab] == ["abgebrochen", "neustart"]
    assert neustarts.aus_supervisor(lauf_zeilen(T0)[:3]) == []  # läuft noch


def test_normaler_neustart_ohne_analyse():
    d = gefuellt()
    letzter = d["neustarts"][-1]
    assert neustarts.normal(d["neustarts"], letzter)["dauer"] == 195
    assert neustarts.analysieren(d["neustarts"], letzter, [], UTC) is None
    einer = gefuellt(1, (45, 900))
    assert neustarts.normal(einer["neustarts"], einer["neustarts"][-1]) is None  # zu wenig zum Vergleichen


def test_langsamer_start_nennt_wer_gebremst_hat():
    d = gefuellt(6, (45, 450))
    start = T0 + 6 * 3600
    for i, x in enumerate(d["neustarts"]):
        d["starts"].append({"zeit": x["fertig"] + 90, "laengste": [["zha", 40.0], ["dsm", 32.0 if i == 6 else 9.0]]})
    neustarts.ladezeiten(d)
    core = [Zeile(start - 60, "WARNING", "irgendwer", "vorher"),
            Zeile(start + 480, "WARNING", "homeassistant.bootstrap",
                  "Setup timed out for bootstrap waiting on {<Task pending name='call_later 90' coro=<A.b.<locals>.c() "
                  "running at /config/custom_components/alpha/kern.py:1> wait_for=<Future>>, <Task finished name='x' "
                  "coro=<Z.b() done, defined at /config/custom_components/fertig/kern.py:1>>, <Task pending name='y' "
                  "coro=<Z.b() running at /config/custom_components/beta/kern.py:1>>}")]
    core += [Zeile(start + 300 + i, "ERROR", f"homeassistant.components.{n}", "Timeout") for i, n in
             enumerate(("ring", "fronius", "withings", "nightscout", "mqtt", "sensor"))]
    letzter = d["neustarts"][-1]
    a = neustarts.analysieren(d["neustarts"], letzter, core, UTC, {"alpha": "Alpha", "dsm": "Synology"})
    titel = [p["titel"] for p in a["punkte"]]
    assert titel[0] == "Gewartet auf Alpha, beta" and "fertig" not in a["punkte"][0]["text"].split(":")[1]
    assert "nach dem Start laufen sollten" in a["punkte"][0]["text"]
    assert titel[1] == "Synology lud langsamer als sonst"
    assert "5 Integrationen bekamen gleichzeitig keine Antwort" in titel
    letzter["analyse"] = a
    k = neustarts.fuer_karte(d, UTC)
    assert k[0]["langsam"] and k[0]["analyse"]["kurz"].startswith("Gewartet auf Alpha") and not k[1]["langsam"]


@pytest.mark.parametrize("mit_log", [True, False])
def test_langsames_herunterfahren(mit_log):
    d = gefuellt(6, (120, 150))
    start = T0 + 6 * 3600
    core = [Zeile(start + 80, "WARNING", "homeassistant.runner", "Task could not be canceled and was still running "
                  "after shutdown: <Task coro=<X() running at /config/custom_components/alpha/x.py:1>>")]
    a = neustarts.analysieren(d["neustarts"], d["neustarts"][-1], core if mit_log else [], UTC)
    assert a["punkte"][0]["titel"] == "Das Herunterfahren dauerte länger"
    assert ("alpha" in a["punkte"][0]["text"]) is mit_log
    assert any(p["titel"] == "Kein Log mehr da" for p in a["punkte"]) is not mit_log


def test_alter_speicher_wird_ergaenzt():
    d = auswertung.ergaenzen({"funde": {}, "starts": []})
    assert d["neustarts"] == [] and d["stopp"] == {} and d["versionen"] == {}
