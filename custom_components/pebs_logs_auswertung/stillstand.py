"""Stillstände messen (ab 1.5.0): Wann stand ganz Home Assistant – und was hat es angehalten?

Home Assistant arbeitet alles in einer Schleife ab. Drei Messungen laufen nebeneinander:

* Puls: Ein Zeitgeber in der Schleife schlägt alle PULS_S Sekunden. Kommt er zu spät, stand die Schleife so lange.
* Speicher: Python räumt den Arbeitsspeicher von Zeit zu Zeit auf und hält dabei alles an. Dauer über ``gc.callbacks``.
* Entlasten (ab 1.7.0, abschaltbar): Was nach dem Start dauerhaft im Speicher liegt, nimmt ``gc.freeze()`` vom
  Aufräumen aus – direkt nach einem gründlichen Aufräumen, damit kein Abfall mit eingefroren wird.
* Probe: Bleibt der Puls aus, sieht ein eigener Thread nach, an welcher Stelle im Programm gerade gearbeitet wird.

Die Rückrufe laufen mitten im Betrieb: nur messen und einreihen, nie ins Log schreiben. Ohne Home Assistant testbar.
"""

from __future__ import annotations

import gc
import sys
import threading
import time
from collections import deque
from collections.abc import Callable
from datetime import tzinfo
from typing import Any

from .auswertung import iso, tag

PULS_S = 0.5
AB_S = 1.0  # so lange muss die Schleife stehen, damit es zählt
SPEICHER_AB_S = 0.05  # kürzeres Aufräumen wird nicht gemerkt
SPEICHER_ANTEIL = 0.5  # so viel des Stillstands muss auf das Aufräumen fallen, damit es die Ursache ist
PROBEN_MAX = 4
ENTLASTEN_NACH_S = 600  # so lange nach dem Start: bis dahin haben die Integrationen ihre Daten geladen
GRUENDLICH = 2  # die Runde über alle Objekte (Python zählt 0, 1, 2)
GRUENDLICH_AB_S = 0.5  # zählt ebenso, falls Python seine Runden einmal anders nummeriert
HALTEN_TAGE = 30
MAX = 300
ZEIGEN = 60
_TEILE = ("custom_components/", "homeassistant/components/")


def ort(rahmen: Any) -> dict[str, str]:
    """Aus einem laufenden Programmstück: Integration und Stelle. Nur Datei- und Funktionsnamen, keine Werte."""
    erste, treffer = "", None
    while rahmen is not None:
        datei = rahmen.f_code.co_filename.replace("\\", "/")
        stelle = f"{'/'.join(datei.split('/')[-2:])} · {rahmen.f_code.co_name}"
        erste = erste or stelle
        for teil in _TEILE:
            if treffer is None and teil in datei:
                treffer = {"domain": datei.split(teil, 1)[1].split("/")[0], "stelle": stelle}
        rahmen = rahmen.f_back
    return treffer or {"domain": "", "stelle": erste}


class Waechter:
    def __init__(self, uhr: Callable[[], float] = time.perf_counter, wand: Callable[[], float] = time.time) -> None:
        self._uhr, self._wand = uhr, wand
        self.funde: deque[dict[str, Any]] = deque(maxlen=MAX)
        self._speicher: deque[tuple[float, float]] = deque(maxlen=200)  # (Beginn, Ende) jedes längeren Aufräumens
        self.speicher_neu: deque[tuple[float, float]] = deque(maxlen=2000)  # (Uhrzeit, Dauer) zum Zählen je Tag
        self._gc_beginn: float | None = None
        self._warten = False  # auf das nächste gründliche Aufräumen, um danach zu entlasten
        self._gruendlich: float | None = None  # Dauer dieses Aufräumens
        self._letzter: float | None = None
        self._proben: list[dict[str, str]] = []
        self._haupt = threading.main_thread().ident
        self._schluss = threading.Event()
        self._thread: threading.Thread | None = None

    # ------------------------------------------------------------ Messen

    def speicher(self, phase: str, info: dict[str, Any]) -> None:
        """Rückruf der Speicherbereinigung (``gc.callbacks``)."""
        jetzt = self._uhr()
        if phase == "start":
            self._gc_beginn = jetzt
        elif self._gc_beginn is not None:
            beginn, self._gc_beginn = self._gc_beginn, None
            if jetzt - beginn >= SPEICHER_AB_S:
                self._speicher.append((beginn, jetzt))
                self.speicher_neu.append((self._wand(), jetzt - beginn))
            if self._warten and (info.get("generation") == GRUENDLICH or jetzt - beginn >= GRUENDLICH_AB_S):
                self._gruendlich = jetzt - beginn

    def entlasten_wenn_moeglich(self) -> dict[str, Any] | None:
        """In der Schleife nach jedem Puls: Wurde gerade gründlich aufgeräumt, ist jetzt der richtige Moment. Selbst
        löst das kein Aufräumen aus – es kostet also keinen weiteren Stillstand. Antwort: Zeit und Dauer davor."""
        if self._gruendlich is None:
            return None
        dauer, self._gruendlich, self._warten = self._gruendlich, None, False
        gc.freeze()
        return {"zeit": self._wand(), "vorher": round(dauer, 2), "anzahl": 0, "laengste": 0.0}

    def entlasten_vormerken(self) -> None:
        self._warten = True

    def puls(self, start: bool = False) -> None:
        """Schlägt in der Schleife von Home Assistant."""
        jetzt, letzter = self._uhr(), self._letzter
        self._letzter = jetzt
        proben, self._proben = self._proben, []
        if letzter is None:
            return
        soll = letzter + PULS_S
        if jetzt - soll < AB_S:
            return
        geraeumt = sum(max(0.0, min(e, jetzt) - max(b, letzter)) for b, e in self._speicher)
        dauer = jetzt - soll
        fund: dict[str, Any] = {"zeit": self._wand() - dauer, "dauer": round(dauer, 2),
                                "speicher": round(min(geraeumt, jetzt - letzter), 2), "ursache": "unklar",
                                "domain": "", "stelle": ""}
        if geraeumt >= dauer * SPEICHER_ANTEIL:
            fund["ursache"] = "speicher"
        elif proben:
            # die Stelle, die am häufigsten gesehen wurde; bei Gleichstand die früheste
            zaehl = [(p["domain"], p["stelle"]) for p in proben]
            fund["domain"], fund["stelle"] = max(zaehl, key=zaehl.count)
            fund["ursache"] = "programm"
        if start:
            fund["start"] = True
        self.funde.append(fund)

    def probe(self, rahmen: dict[int, Any] | None = None) -> None:
        """Im eigenen Thread: Steht die Schleife gerade? Dann merken, wo sie steht."""
        letzter = self._letzter
        if letzter is None or self._uhr() - letzter < PULS_S + AB_S * 0.6 or len(self._proben) >= PROBEN_MAX:
            return
        haupt = (rahmen if rahmen is not None else sys._current_frames()).get(self._haupt or 0)  # noqa: SLF001
        if haupt is not None:
            self._proben.append(ort(haupt))

    # ------------------------------------------------------------ An und aus

    def an(self) -> None:
        self._haupt = threading.get_ident()  # aufgerufen aus der Schleife
        gc.callbacks.append(self.speicher)
        self._schluss.clear()
        self._thread = threading.Thread(target=self._lauf, name="pebs_logs_stillstand", daemon=True)
        self._thread.start()

    def aus(self) -> None:
        self._schluss.set()
        if self.speicher in gc.callbacks:
            gc.callbacks.remove(self.speicher)

    def _lauf(self) -> None:
        while not self._schluss.wait(PULS_S / 2):
            self.probe()


# ---------------------------------------------------------------- Verbuchen und Zeigen

def entlasten_aufheben() -> None:
    gc.unfreeze()


def buchen(daten: dict[str, Any], w: Waechter, tz: tzinfo | None) -> bool:
    """Gemessenes in die gespeicherten Daten übernehmen. Antwort: gab es einen neuen Stillstand?"""
    s = daten["stillstand"]
    liste, tage = s.setdefault("liste", []), s.setdefault("speicher", {})
    neu = False
    while w.funde:
        liste.insert(0, w.funde.popleft())
        neu = True
    del liste[MAX:]
    while w.speicher_neu:
        zeit, dauer = w.speicher_neu.popleft()
        t = tage.setdefault(tag(zeit, tz), [0, 0.0, 0.0])
        t[0] += 1
        t[1] = round(t[1] + dauer, 2)
        t[2] = round(max(t[2], dauer), 2)
        if (e := s.get("entlastet")) and zeit > e["zeit"]:
            e["anzahl"] += 1
            e["laengste"] = round(max(e["laengste"], dauer), 2)
    return neu


def aufraeumen(daten: dict[str, Any], jetzt: float, tz: tzinfo | None) -> None:
    s, grenze = daten["stillstand"], jetzt - HALTEN_TAGE * 86400
    s["liste"] = [f for f in s.get("liste", []) if f["zeit"] >= grenze]
    s["speicher"] = {t: v for t, v in s.get("speicher", {}).items() if t >= tag(grenze, tz)}


def zeigen(daten: dict[str, Any], jetzt: float, tz: tzinfo | None, namen: dict[str, str]) -> dict[str, Any]:
    """Für Karte und Dienst: die letzten Stillstände, je Ursache gezählt (7 Tage), Aufräumen des Speichers heute."""
    s = daten["stillstand"]
    liste = s.get("liste", [])
    woche = [f for f in liste if f["zeit"] >= jetzt - 7 * 86400]
    arten = {a: {"anzahl": len(x), "summe": round(sum(f["dauer"] for f in x), 1)}
             for a in ("speicher", "programm", "unklar") if (x := [f for f in woche if f["ursache"] == a])}
    n, summe, laengste = s.get("speicher", {}).get(tag(jetzt, tz), [0, 0.0, 0.0])
    return {"liste": [{**f, "zeit": iso(f["zeit"], tz), "name": namen.get(f["domain"], f["domain"])}
                      for f in liste[:ZEIGEN]],
            "heute": sum(1 for f in liste if tag(f["zeit"], tz) == tag(jetzt, tz)), "woche": len(woche),
            "laengster": max((f["dauer"] for f in woche), default=0), "arten": arten,
            "entlastet": {**e, "zeit": iso(e["zeit"], tz)} if (e := s.get("entlastet")) else None,
            "speicher_heute": {"anzahl": n, "summe": summe, "laengste": laengste}}
