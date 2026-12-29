"""Stillstände: Puls, Speicherbereinigung, Probe, Verbuchen."""

import gc
import sys
import threading
import time
from datetime import timezone

from pebs_logs_auswertung import auswertung, stillstand as S

UTC = timezone.utc


class Uhr:
    t = 100.0

    def __call__(self):
        return self.t


def neu():
    u = Uhr()
    return u, S.Waechter(u, lambda: 1_000_000.0 + u.t)


def test_puls_im_takt_ist_kein_stillstand():
    u, w = neu()
    for _ in range(5):
        w.puls()
        u.t += S.PULS_S + 0.3
    assert not w.funde


def test_speicher_als_ursache():
    u, w = neu()
    w.puls()
    u.t += 0.2
    w.speicher("start", {})
    u.t += 2.9
    w.speicher("stop", {})
    w.puls()
    f = w.funde[0]
    assert f["ursache"] == "speicher" and f["speicher"] == 2.9 and 2.5 < f["dauer"] < 2.7
    assert len(w.speicher_neu) == 1


def test_kurzes_aufraeumen_zaehlt_nicht():
    u, w = neu()
    w.speicher("start", {})
    u.t += 0.01
    w.speicher("stop", {})
    w.speicher("stop", {})  # ohne Beginn (gerade erst eingeschaltet)
    assert not w.speicher_neu


def test_programm_als_ursache_und_unklar():
    u, w = neu()
    w._haupt = 7
    w.puls()
    u.t += 0.6
    w.probe({7: sys._getframe()})
    assert not w._proben  # noch nicht lange genug
    u.t += 1.5
    for _ in range(9):
        w.probe({7: sys._getframe()})
    assert len(w._proben) == S.PROBEN_MAX
    w.puls(start=True)
    f = w.funde[0]
    assert f["ursache"] == "programm" and "test_programm" in f["stelle"] and f["start"]
    u.t += 5
    w.puls()
    assert w.funde[1]["ursache"] == "unklar" and "start" not in w.funde[1]


def test_ort_nennt_die_integration():
    raum = {}
    exec(compile("import sys\ndef rechnen():\n    return sys._getframe()\n",
                 "/config/custom_components/beispiel/kern.py", "exec"), raum)
    o = S.ort(raum["rechnen"]())
    assert o == {"domain": "beispiel", "stelle": "beispiel/kern.py · rechnen"}


def test_echt_an_und_aus():
    w = S.Waechter()
    w.an()
    try:
        assert w.speicher in gc.callbacks
        w.puls()
        ende = time.perf_counter() + S.PULS_S + S.AB_S + 0.3
        while time.perf_counter() < ende:
            pass
        w.puls()
        assert w.funde and w.funde[0]["ursache"] == "programm"
    finally:
        w.aus()
    assert w.speicher not in gc.callbacks
    w._thread.join(2)
    assert not any(t.name == "pebs_logs_stillstand" for t in threading.enumerate())


def test_buchen_zeigen_aufraeumen():
    daten = auswertung.ergaenzen({})
    u, w = neu()
    w.puls()
    w.speicher("start", {})
    u.t += 3
    w.speicher("stop", {})
    w.puls()
    assert S.buchen(daten, w, UTC) and not S.buchen(daten, w, UTC)
    z = S.zeigen(daten, 1_000_110.0, UTC, {})
    assert z["heute"] == z["woche"] == 1 and z["arten"]["speicher"]["anzahl"] == 1
    assert z["speicher_heute"]["laengste"] == 3 and z["liste"][0]["zeit"].startswith("1970-")
    S.aufraeumen(daten, 1_000_110.0 + 40 * 86400, UTC)
    assert not daten["stillstand"]["liste"] and not daten["stillstand"]["speicher"]
