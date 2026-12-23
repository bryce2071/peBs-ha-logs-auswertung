"""Zeilen aus dem Journal lesen (Supervisor, Betriebssystem, Apps).

Reine Logik ohne Home Assistant. Der Supervisor liefert das Journal als Text:

- ``format=verbose``: ``2026-01-31 12:00:00.123+01:00 rechner programm[123]: Meldung``
- ``format=timestamp``: ``2026-01-31 12:00:00.123+01:00 Meldung``

Zeilen ohne Zeitstempel am Anfang gehören zur Meldung davor (mehrzeilige Meldungen).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime

ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
KOPF = re.compile(r"^(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?) ?(.*)$")
PROGRAMM = re.compile(r"^(\S+) ([^\s:\[\]]+)(?:\[(\d+)\])?: ?(.*)$", re.S)
# Zeilen von Python-Programmen: „[2026-01-31 12:00:00.123 ]INFO (MainThread) [paket.modul] Text“
PYTHON = re.compile(
    r"^(?:\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:[.,]\d+)?\S* )?(DEBUG|INFO|WARNING|ERROR|CRITICAL) \(([^)]*)\) "
    r"\[([^\]]+)\] (.*)$", re.S)
STUFE_WORT = re.compile(
    r"(?:^|[\s\[(<|=:\"'])(?P<s>FATAL|CRITICAL|CRIT|PANIC|ERROR|ERR|WARNING|WARN|INFO|NOTICE|DEBUG|TRACE)"
    r"(?:$|[\s\])>|:,\"'])", re.I)
STUFE_NAME = {"FATAL": "CRITICAL", "CRITICAL": "CRITICAL", "CRIT": "CRITICAL", "PANIC": "CRITICAL", "ERROR": "ERROR",
              "ERR": "ERROR", "WARNING": "WARNING", "WARN": "WARNING", "INFO": "INFO", "NOTICE": "INFO",
              "DEBUG": "DEBUG", "TRACE": "DEBUG"}
MAX_TEXT = 2000


@dataclass
class Zeile:
    zeit: float
    stufe: str
    name: str
    text: str


def _zeit(kopf: str) -> float | None:
    t = kopf.replace(",", ".").replace(" ", "T", 1)
    if t.endswith("Z"):
        t = t[:-1] + "+00:00"
    if re.search(r"[+-]\d{4}$", t):
        t = t[:-2] + ":" + t[-2:]
    try:
        d = datetime.fromisoformat(t)
    except ValueError:
        return None
    return d.timestamp() if d.tzinfo else d.astimezone().timestamp()


def stufe_raten(text: str) -> str:
    """Stufe aus einer freien Zeile lesen (Apps schreiben jede anders): das erste Stufenwort in den ersten Zeichen."""
    if m := STUFE_WORT.search(text[:90]):
        wort = m.group("s")
        # klein geschriebene Wörter nur in typischer Form („level=error“, „[error]“), sonst ist es Fließtext
        if wort.isupper() or re.search(r"(?:level=|\[|<|\")" + re.escape(wort), text[:90]):
            return STUFE_NAME[wort.upper()]
    return ""


def lesen(text: str, art: str) -> list[Zeile]:
    """Journal-Text in Zeilen zerlegen. art: ``host`` (mit Programmnamen), ``supervisor`` oder ``app``."""
    aus: list[Zeile] = []
    for roh in ANSI.sub("", text or "").splitlines():
        if not roh.strip():
            continue
        k = KOPF.match(roh)
        zeit = _zeit(k.group(1)) if k else None
        if zeit is None:
            if aus and len(aus[-1].text) < MAX_TEXT:
                aus[-1].text = (aus[-1].text + "\n" + roh.rstrip())[:MAX_TEXT]
            continue
        rest = k.group(2) if k else roh
        name, stufe = "", ""
        if art == "host":
            if p := PROGRAMM.match(rest):
                name, rest = p.group(2), p.group(4)
            if m := re.search(r"\blevel=(\w+)", rest[:120]):
                stufe = STUFE_NAME.get(m.group(1).upper(), "")
        elif p := PYTHON.match(rest):
            stufe, name, rest = p.group(1), p.group(3), p.group(4)
        else:
            stufe = stufe_raten(rest)
        aus.append(Zeile(zeit, stufe, name, rest[:MAX_TEXT]))
    return aus


def neue(zeilen: list[Zeile], marke: dict | None) -> tuple[list[Zeile], dict]:
    """Nur die Zeilen nach der Marke des letzten Abrufs. Marke = {zeit, n}: bis zu dieser Zeit ist gelesen, n Zeilen
    mit genau dieser Zeit schon mitgezählt. Liefert die neuen Zeilen und die neue Marke."""
    zeilen = sorted(zeilen, key=lambda z: z.zeit)
    bis = float((marke or {}).get("zeit") or 0)
    schon = int((marke or {}).get("n") or 0)
    frisch: list[Zeile] = []
    gleich = 0
    for z in zeilen:
        if z.zeit < bis:
            continue
        if z.zeit == bis:
            gleich += 1
            if gleich <= schon:
                continue
        frisch.append(z)
    if not zeilen:
        return [], dict(marke or {})
    letzte = zeilen[-1].zeit
    if letzte < bis:
        return [], dict(marke or {})
    return frisch, {"zeit": letzte, "n": sum(1 for z in zeilen if z.zeit == letzte)}
