"""Neustarts von Home Assistant: wann, wie lange – und wenn es länger dauerte als sonst, woran es vermutlich lag.

Reine Logik ohne Home Assistant (testbar mit ``python -m pytest tests``). Ein Neustart ist ein Wörterbuch:

- ``beginn``: Herunterfahren beginnt (fehlt nach Absturz oder Stromausfall), ``hoch``: Home Assistant wird neu
  gestartet, ``fertig``: alles geladen. Alles Unix-Zeiten; ``hoch`` ist die Kennung.
- ``art``: ``neustart`` · ``update`` · ``system`` (das ganze Gerät) · ``unerwartet`` · ``abgebrochen``
- ``wer``, ``neu`` (geänderte Versionen), ``laden`` (langsamste Integrationen), ``analyse`` (nur wenn langsam)

Mit Supervisor kommen die Zeiten aus dessen Journal – so stehen auch Neustarts in der Liste, die niemand
mitgeschrieben hat. Ohne Supervisor zählt, was die Integration selbst beim Beenden und Starten festhält.
"""

from __future__ import annotations

import re
from collections import Counter
from datetime import tzinfo
from statistics import median
from typing import Any

from .auswertung import iso, saeubern
from .zeilen import Zeile

MAX = 300  # so viele Neustarts bleiben gespeichert
LADEN_HALTEN = 60  # nur bei so vielen auch die Ladezeiten der Integrationen
GLEICH_S = 45  # näher beieinander ist es derselbe Neustart
BEGINN_MAX_S = 1200  # länger her gehört das Beenden nicht mehr zu diesem Start
VERGLEICH = 20  # „normal“ = mittlerer Wert der letzten 20
VERGLEICH_MIN = 3
LANGSAM_S = 30
LANGSAM_ANTEIL = 1.2
START_NACHLAUF_S = 90  # die Ladezeiten werden so lange nach dem Start abgelegt (START_WARTEN_S)

_STOPP = re.compile(r"^(?:Restarting|Stopping) homeassistant\b")
_HOCH = re.compile(r"^Wait until Home Assistant is ready")
_STAND = re.compile(r"Core state changed to .*?core_state='(\w+)'")
_UPDATE = re.compile(r"^Updating Home Assistant to version (\S+)")
_SYSTEM = re.compile(r"^(?:Initializing Supervisor setup|Initialize Supervisor setup)")


# ---------------------------------------------------------------- Neustarts sammeln

def aus_supervisor(zeilen: list[Zeile]) -> list[dict[str, Any]]:
    """Alle abgeschlossenen Neustarts aus dem Journal des Supervisors, älteste zuerst."""
    aus: list[dict[str, Any]] = []
    if not zeilen:
        return aus
    zeilen = sorted(zeilen, key=lambda z: z.zeit)
    beginn: float | None = None
    version = ""
    system: float | None = None
    lauf: dict[str, Any] | None = None
    for z in zeilen:
        t = z.text
        if _STOPP.match(t):
            if lauf is not None:  # beendet, bevor der Start fertig war
                aus.append({**lauf, "fertig": z.zeit, "art": "abgebrochen"})
                lauf, beginn = None, None
            if beginn is None or z.zeit - beginn > BEGINN_MAX_S:
                beginn = z.zeit
        elif m := _UPDATE.match(t):
            version = m.group(1)
        elif _SYSTEM.match(t):
            system = z.zeit
        elif _HOCH.match(t):
            if lauf is not None:
                aus.append({**lauf, "fertig": z.zeit, "art": "abgebrochen"})
            if beginn is not None and z.zeit - beginn > BEGINN_MAX_S:
                beginn = None
            lauf = {"beginn": beginn, "hoch": z.zeit, "fertig": None}
            if system is not None and z.zeit - system < BEGINN_MAX_S:
                lauf["art"] = "system"
            elif version:
                lauf["art"] = "update"
                lauf["neu"] = [{"name": "Home Assistant", "von": "", "auf": version}]
            elif beginn is not None:
                lauf["art"] = "neustart"
            elif z.zeit - zeilen[0].zeit < BEGINN_MAX_S:
                lauf["art"] = "neustart"  # das Beenden stand vielleicht vor dem gelesenen Stück
                lauf["anfang_fehlt"] = True
            else:
                lauf["art"] = "unerwartet"
            beginn, version, system = None, "", None
        elif lauf is not None and (m := _STAND.search(t)):
            if "offline_db_migration=True" in t:
                lauf["datenbank"] = True
            if m.group(1) == "RUNNING":
                aus.append({**lauf, "fertig": z.zeit})
                lauf = None
    return aus


def aufnehmen(daten: dict[str, Any], lauf: dict[str, Any]) -> bool:
    """Einen Neustart eintragen; denselben nur um fehlende Angaben ergänzen. True, wenn er neu ist."""
    liste = daten["neustarts"]
    for alt in liste:
        if abs(alt["hoch"] - lauf["hoch"]) >= GLEICH_S:
            continue
        if alt.get("beginn") is None and lauf.get("beginn") is not None:
            alt["beginn"] = lauf["beginn"]
            alt.pop("anfang_fehlt", None)
            if alt.get("art") == "unerwartet":
                alt["art"] = lauf.get("art") or "neustart"
        for k in ("wer", "neu", "datenbank"):
            if lauf.get(k) and (not alt.get(k) or (k == "neu" and len(lauf[k]) > len(alt[k]))):
                alt[k] = lauf[k]
        if lauf.get("art") in ("system", "update") and alt.get("art") in ("neustart", "unerwartet"):
            alt["art"] = lauf["art"]
        return False
    liste.append({k: v for k, v in lauf.items() if v not in (None, "", [])} | {"beginn": lauf.get("beginn")})
    liste.sort(key=lambda x: x["hoch"])
    del liste[:-MAX]
    return True


def ladezeiten(daten: dict[str, Any]) -> None:
    """Die gemessenen Ladezeiten der Integrationen (``starts``) dem passenden Neustart zuordnen."""
    for s in daten["starts"]:
        for lauf in reversed(daten["neustarts"]):
            if "laden" not in lauf and abs(s["zeit"] - START_NACHLAUF_S - lauf["fertig"]) < GLEICH_S:
                lauf["laden"] = [list(x) for x in s.get("laengste", [])]
                break
    for lauf in daten["neustarts"][:-LADEN_HALTEN]:
        lauf.pop("laden", None)


# ---------------------------------------------------------------- Was ist normal?

def dauer(lauf: dict[str, Any]) -> float:
    return lauf["fertig"] - (lauf["hoch"] if lauf.get("beginn") is None else lauf["beginn"])


def _vergleich(liste: list[dict[str, Any]], lauf: dict[str, Any]) -> list[dict[str, Any]]:
    """Die letzten Neustarts davor; gibt es davon zu wenige, auch die danach."""
    gut = [x for x in liste if x is not lauf and x.get("art") != "abgebrochen"]
    davor = [x for x in gut if x["hoch"] < lauf["hoch"]][-VERGLEICH:]
    return davor if len(davor) >= 5 else (davor + [x for x in gut if x["hoch"] > lauf["hoch"]])[:VERGLEICH]


def normal(liste: list[dict[str, Any]], lauf: dict[str, Any]) -> dict[str, float] | None:
    """Übliche Dauer: {beenden, starten, dauer} in Sekunden; None, solange es zu wenig zum Vergleichen gibt."""
    andere = _vergleich(liste, lauf)
    if len(andere) < VERGLEICH_MIN:
        return None
    starten = median(x["fertig"] - x["hoch"] for x in andere)
    enden = [x["hoch"] - x["beginn"] for x in andere if x.get("beginn") is not None]
    beenden = median(enden) if enden else 0.0
    return {"beenden": beenden, "starten": starten,
            "dauer": starten + (beenden if lauf.get("beginn") is not None else 0.0)}


def langsam(lauf: dict[str, Any], n: dict[str, float] | None) -> bool:
    if n is None or lauf.get("art") == "abgebrochen":
        return False
    d = dauer(lauf)
    return d - n["dauer"] >= LANGSAM_S and d >= n["dauer"] * LANGSAM_ANTEIL


# ---------------------------------------------------------------- Woran lag es?

_PFAD = re.compile(r"(?:custom_components|homeassistant/components)/(\w+)/")
_LOGGER = re.compile(r"^(?:custom_components|homeassistant\.components)\.(\w+)")
_WARTET = re.compile(r"^Setup timed out for (?:bootstrap|stage \d)")
_LANG = re.compile(r"^Waiting for integrations to complete setup")
_KEINE_ANTWORT = re.compile(r"time(?:d )?out|closing transport|connection was lost|cannot connect|"
                            r"taking over 10 seconds|longer than the scheduled", re.I)
_BLOCKIERT = re.compile(r"^Updating state for (\S+) .*?(?:custom_components|homeassistant\.components)\.(\w+)\..*?"
                        r"took ([\d.]+) seconds", re.S)
_HAENGT = re.compile(r"still running after|could not be canceled|not properly shutdown|shutdown stage", re.I)
_DB = re.compile(r"not shut ?down cleanly|unfinished session|upgrade the database|schema (?:upgrade|migration)|"
                 r"database is about to upgrade", re.I)
_RAUSCHEN = re.compile(r"We found a custom integration|deprecated|will (?:stop working|be removed)|"
                       r"nicht gefunden|are missing or not currently available|Already running")


# Meldungen dieser Bausteine betreffen Entitäten irgendeiner Integration – sie selbst sind nie die Ursache
_ALLGEMEIN = {"sensor", "binary_sensor", "switch", "light", "climate", "number", "select", "button", "cover", "fan",
              "media_player", "update", "calendar", "camera", "automation", "script", "device_tracker", "recorder",
              "websocket_api", "http", "template", "homeassistant", "system_log", "weather", "event", "text", "lock"}


def integration(z: Zeile, logger: dict[str, str]) -> str:
    """Zu welcher Integration gehört die Zeile? Leer, wenn es nur der Kern von Home Assistant ist."""
    if m := _LOGGER.match(z.name):
        return "" if m.group(1) in _ALLGEMEIN else m.group(1)
    teile = z.name.split(".")
    for n in range(len(teile), 0, -1):
        if d := logger.get(".".join(teile[:n])):
            return d
    return ""


def _wartende(text: str) -> tuple[list[str], list[str]]:
    """Aus „Setup timed out … waiting on {<Task pending …>}“: (alle Integrationen, davon mit eigenem Zeitgeber)."""
    alle: list[str] = []
    zeitgeber: list[str] = []
    for stueck in re.split(r"(?=<Task (?:pending|finished|cancelling))", text):
        if not stueck.startswith("<Task pending") or not (m := _PFAD.search(stueck)):
            continue
        if m.group(1) not in alle:
            alle.append(m.group(1))
        if "name='call_later" in stueck and m.group(1) not in zeitgeber:
            zeitgeber.append(m.group(1))
    return alle, zeitgeber


def _s(x: float) -> str:
    x = round(x)
    return f"{x // 60}:{x % 60:02d} Minuten" if x >= 60 else f"{x} Sekunden"


def _liste(namen: list[str], n: int = 5) -> str:
    kopf = ", ".join(namen[:n])
    return kopf + (f" und {len(namen) - n} weitere" if len(namen) > n else "")


def analysieren(liste: list[dict[str, Any]], lauf: dict[str, Any], core: list[Zeile], tz: tzinfo | None,
                namen: dict[str, str] | None = None, logger: dict[str, str] | None = None) -> dict[str, Any] | None:
    """Vermutete Ursachen eines langsamen Neustarts: {kurz, punkte[{icon, titel, text, sicher}], log[]}; None, wenn
    er nicht auffällig war. ``sicher``: True = steht so im Log bzw. ist gemessen, False = Vermutung."""
    n = normal(liste, lauf)
    if n is None or not langsam(lauf, n):
        return None
    namen, logger = namen or {}, logger or {}

    def name(d: str) -> str:
        return namen.get(d) or d

    von = lauf["hoch"] if lauf.get("beginn") is None else lauf["beginn"]
    log_da = any(z.zeit < lauf["hoch"] for z in core)  # reicht das Journal bis vor den Start zurück?
    zeilen = [z for z in core if von - 5 <= z.zeit <= lauf["fertig"] + 5 and not _RAUSCHEN.search(z.text[:600])]
    beim_ende = [z for z in zeilen if z.zeit < lauf["hoch"]]
    beim_start = [z for z in zeilen if z.zeit >= lauf["hoch"]]
    starten = lauf["fertig"] - lauf["hoch"]
    mehr_start = starten - n["starten"]
    mehr_ende = lauf["hoch"] - lauf["beginn"] - n["beenden"] if lauf.get("beginn") is not None else 0.0
    punkte: list[dict[str, Any]] = []
    log: list[Zeile] = []

    def punkt(rang: int, icon: str, titel: str, text: str, sicher: bool = False) -> None:
        punkte.append({"rang": rang, "icon": icon, "titel": titel, "text": text, "sicher": sicher})

    if lauf.get("datenbank") or (db := next((z for z in beim_start if _DB.search(z.text)), None)):
        punkt(1, "mdi:database-cog-outline", "Datenbank geprüft oder umgebaut",
              "Beim Start wurde die Datenbank repariert oder auf eine neue Version gebracht. Das passiert nach einem "
              "Absturz oder Update und ist beim nächsten Neustart vorbei.", True)
        if not lauf.get("datenbank"):
            log.append(db)
    if lauf.get("art") == "update":
        punkt(2, "mdi:package-up", "Update von Home Assistant",
              "Nach einem Update dauert der erste Start länger, weil Bausteine neu geladen werden.")
    if lauf.get("art") == "system":
        punkt(2, "mdi:power", "Das ganze Gerät wurde gestartet",
              "Dann starten auch alle Apps gleichzeitig und teilen sich Prozessor und Speicher.")

    if mehr_start >= LANGSAM_S / 2:
        if z := next((z for z in beim_start if _WARTET.match(z.text)), None):
            alle, zeitgeber = _wartende(z.text)
            log.append(z)
            if alle:
                text = (f"Home Assistant hat bis zu seiner Zeitgrenze gewartet und dann ohne sie weitergemacht: "
                        f"{_liste([name(d) for d in alle], 6)}.")
                if zeitgeber:
                    text += (f" Aufgaben, die eigentlich erst nach dem Start laufen sollten, fielen noch in den Start: "
                             f"{_liste([name(d) for d in zeitgeber])}.")
                punkt(3, "mdi:timer-alert-outline", f"Gewartet auf {_liste([name(d) for d in alle], 2)}", text, True)
        laenger = _laenger_geladen(_vergleich(liste, lauf), lauf)
        if laenger:
            punkt(4, "mdi:puzzle-outline", f"{name(laenger[0][0])} lud langsamer als sonst",
                  "Gemessene Ladezeit: " + ", ".join(f"{name(d)} {round(s)} statt {round(ueblich)} Sekunden"
                                                     for d, s, ueblich in laenger[:4]) + ".", True)
        pdf = [z for z in beim_start if z.name.split(".")[0] in ("pypdf", "pdfminer", "pdfplumber", "fitz")]
        if pdf:
            punkt(5, "mdi:file-pdf-box", "PDF-Dateien wurden während des Starts gelesen",
                  "Eine Integration hat schon beim Start PDFs ausgewertet. Das lastet den Prozessor aus und bremst "
                  "alles, was gleichzeitig startet.")
            log.append(pdf[0])
        block = [(float(m.group(3)), m.group(2), m.group(1), z) for z in beim_start
                 if (m := _BLOCKIERT.match(z.text)) and float(m.group(3)) >= 1]
        if block:
            block.sort(key=lambda x: -x[0])
            je = list(dict.fromkeys(d for _s1, d, _e, _z in block))
            punkt(9, "mdi:pause-octagon-outline", f"{name(je[0])} hat Home Assistant kurz angehalten",
                  f"Während eine Integration rechnet, steht alles andere. Am längsten: {block[0][2]} mit "
                  f"{str(round(block[0][0], 1)).replace('.', ',')} Sekunden"
                  + (f"; auch {_liste([name(d) for d in je[1:]], 3)}" if je[1:] else "") + ".", True)
            log.append(block[0][3])
        stumm = Counter(d for z in beim_start if _KEINE_ANTWORT.search(z.text[:600]) and (d := integration(z, logger)))
        if len(stumm) >= 5:
            punkt(6, "mdi:lan-disconnect", f"{len(stumm)} Integrationen bekamen gleichzeitig keine Antwort",
                  f"Betroffen: {_liste([name(d) for d, _n in stumm.most_common()], 6)}. Trifft es so viele auf einmal, "
                  "liegt es meist nicht an den Geräten, sondern daran, dass Home Assistant überlastet war oder das "
                  "Netz kurz weg war.")
        # Wer war in der Zeit beschäftigt, die es länger gedauert hat als sonst?
        spaet = Counter(d for z in beim_start if z.zeit > lauf["hoch"] + n["starten"]
                        and z.stufe in ("WARNING", "ERROR", "CRITICAL") and (d := integration(z, logger)))
        auffaellig = [(d, k) for d, k in spaet.most_common(4) if k >= 2]
        if auffaellig:
            punkt(8, "mdi:magnify", f"In der zusätzlichen Zeit fiel {name(auffaellig[0][0])} auf",
                  "Als der Start normalerweise längst fertig wäre, kamen Fehler und Warnungen von: "
                  + ", ".join(f"{name(d)} ({k})" for d, k in auffaellig) + ".")
            log += [z for z in beim_start if z.zeit > lauf["hoch"] + n["starten"]
                    and integration(z, logger) == auffaellig[0][0]][:2]
        if not punkte and (z := next((z for z in beim_start if _LANG.match(z.text)), None)):
            offen = list(dict.fromkeys(re.findall(r"\('(\w+)'", z.text)))
            punkt(7, "mdi:progress-clock", "Mehrere Integrationen brauchten lange",
                  f"Nach einer Minute waren noch nicht fertig: {_liste([name(d) for d in offen], 6)}.", True)
            log.append(z)

    if mehr_ende >= LANGSAM_S / 2:
        haengt = [z for z in beim_ende if _HAENGT.search(z.text) and "homeassistant.restart" not in z.text[:200]]
        wer = list(dict.fromkeys(d for z in haengt if (d := next(iter(_PFAD.findall(z.text)), "")
                                                       or integration(z, logger))))
        punkt(0 if mehr_ende > mehr_start else 10, "mdi:power-sleep", "Das Herunterfahren dauerte länger",
              f"Bis alles beendet war, vergingen {_s(lauf['hoch'] - lauf['beginn'])} statt {_s(n['beenden'])}. "
              + (f"Nicht rechtzeitig beendet: {_liste([name(d) for d in wer])}." if wer else
                 "Home Assistant wartet dabei, bis laufende Aufgaben fertig sind."
                 + (" Wer gebremst hat, steht nicht im Log." if log_da else "")), bool(wer))
        log += haengt[:2]

    punkte.sort(key=lambda p: p.pop("rang"))
    if not log_da:
        punkte.append({"icon": "mdi:text-box-remove-outline", "titel": "Kein Log mehr da", "sicher": True,
                       "text": "Das Log von Home Assistant reicht nicht mehr bis zu diesem Neustart zurück. Mehr lässt "
                               "sich nachträglich nicht sagen."})
    if not punkte:
        kurz = "Im Log steht kein Hinweis auf die Ursache."
    else:
        kurz = " · ".join(p["titel"] for p in punkte[:2])
    gesehen: list[dict[str, Any]] = []
    for z in sorted(log, key=lambda z: z.zeit):
        gesehen.append({"zeit": z.zeit, "text": saeubern(f"{z.name}: {z.text}", 260)})
    return {"kurz": kurz, "punkte": punkte, "log": gesehen[:6]}


def _laenger_geladen(andere: list[dict[str, Any]], lauf: dict[str, Any]) -> list[tuple[str, float, float]]:
    """Integrationen, die deutlich länger geladen haben als sonst: (Kennung, Sekunden, üblich)."""
    mit = [dict(map(tuple, x["laden"])) for x in andere if x.get("laden")]
    if len(mit) < VERGLEICH_MIN:
        return []
    aus = []
    for d, s in lauf.get("laden") or []:
        # wer in einer Liste der langsamsten fehlt, war höchstens so langsam wie deren letzter Eintrag
        ueblich = median(x.get(d, min(x.values())) for x in mit)
        if s - ueblich >= 8 and s >= ueblich * 1.4:
            aus.append((d, s, ueblich))
    return sorted(aus, key=lambda x: x[2] - x[1])


# ---------------------------------------------------------------- Zahlen für die Karte

def fuer_karte(daten: dict[str, Any], tz: tzinfo | None, namen: dict[str, str] | None = None) -> list[dict[str, Any]]:
    """Alle Neustarts, neueste zuerst."""
    namen = namen or {}
    liste = daten["neustarts"]
    aus = []
    for lauf in reversed(liste):
        n = normal(liste, lauf)
        beginn = lauf.get("beginn")
        x: dict[str, Any] = {
            "zeit": iso(lauf["hoch"] if beginn is None else beginn, tz), "fertig": iso(lauf["fertig"], tz),
            "art": lauf.get("art") or "neustart", "dauer": round(dauer(lauf)),
            "beenden": None if beginn is None else round(lauf["hoch"] - beginn),
            "starten": round(lauf["fertig"] - lauf["hoch"]), "langsam": langsam(lauf, n),
        }
        if n:
            x["normal"] = {k: round(v) for k, v in n.items()}
        for k in ("wer", "neu", "anfang_fehlt"):
            if lauf.get(k):
                x[k] = lauf[k]
        if lauf.get("laden"):
            x["laden"] = [[namen.get(d) or d, s] for d, s in lauf["laden"][:8]]
        if x["langsam"] and lauf.get("analyse"):
            a = lauf["analyse"]
            x["analyse"] = {**a, "log": [{"zeit": iso(z["zeit"], tz), "text": z["text"]} for z in a["log"]]}
        aus.append(x)
    return aus
