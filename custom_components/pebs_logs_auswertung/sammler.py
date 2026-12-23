"""Mitschreiben: ein Empfänger am Haupt-Logger von Home Assistant, der Warnungen und Fehler nur einreiht.

``emit`` läuft in dem Programmteil, der gerade etwas ins Log schreibt – auch mitten in der Ereignisschleife. Darum
passiert hier so wenig wie möglich: Text bilden, kürzen, in eine begrenzte Schlange legen. Ausgewertet wird später,
gesammelt einmal je Minute.
"""

from __future__ import annotations

import logging
import re
from collections import deque
from typing import Any

from .regeln import Eintrag

TEXT_MAX = 2000


class Sammler(logging.Handler):
    def __init__(self, groesse: int) -> None:
        super().__init__(logging.WARNING)
        self.schlange: deque[Eintrag] = deque(maxlen=groesse)
        self.gesamt = 0

    def emit(self, record: logging.LogRecord) -> None:
        try:
            text = record.getMessage()
        except Exception:  # noqa: BLE001 – eine kaputte Meldung darf das Schreiben ins Log nicht stören
            text = str(record.msg)
        ausnahme = ""
        if record.exc_info and record.exc_info[0] is not None:
            try:
                ausnahme = f"{record.exc_info[0].__name__}: {record.exc_info[1]}"[:500]
            except Exception:  # noqa: BLE001
                ausnahme = record.exc_info[0].__name__
        self.gesamt += 1
        self.schlange.append(Eintrag(record.created, "core", record.levelname, record.name, text[:TEXT_MAX], ausnahme,
                                     record.pathname or ""))

    def leeren(self) -> list[Eintrag]:
        aus: list[Eintrag] = []
        while True:
            try:
                aus.append(self.schlange.popleft())
            except IndexError:
                return aus


def aus_systemlog(eintraege: list[dict[str, Any]], vor: float) -> list[tuple[Eintrag, int]]:
    """Was Home Assistant schon gesammelt hat, bevor mitgeschrieben wurde (Einträge der Seite „Protokolle“)."""
    aus: list[tuple[Eintrag, int]] = []
    for e in eintraege or []:
        try:
            zeit = float(e.get("timestamp") or 0)
            if not zeit or zeit >= vor:
                continue
            meldung = e.get("message") or []
            text = str(meldung[-1] if isinstance(meldung, list) and meldung else meldung or "")
            quelle = e.get("source") or ("", 0)
            ausnahme = str(e.get("exception") or "").strip().splitlines()[-1:] or [""]
            aus.append((Eintrag(zeit, "core", str(e.get("level") or "WARNING"), str(e.get("name") or ""),
                                text[:TEXT_MAX], ausnahme[0][:500], str(quelle[0] or "")),
                        max(1, int(e.get("count") or 1))))
        except (TypeError, ValueError, IndexError):
            continue
    return aus


_DATEI = re.compile(r'File "([^"]*(?:custom_components|homeassistant/components)/[^"]+)"')


def aus_journal(zeit: float, stufe: str, name: str, text: str) -> Eintrag:
    """Ein Eintrag aus dem Journal von Home Assistant: erste Zeile = Meldung, darunter der Fehlerverlauf.

    Meldungen aus dem Browser (Karten) bleiben ganz – dort steht die betroffene Datei in den Folgezeilen. Sonst wird
    aus dem Fehlerverlauf die letzte Zeile (die Ausnahme) und die letzte Datei einer Integration genommen.
    """
    kopf, _, rest = text.partition("\n")
    rest = rest.strip()
    if not rest or name.startswith("frontend."):
        return Eintrag(zeit, "core", stufe, name, text[:TEXT_MAX])
    dateien = _DATEI.findall(rest)
    return Eintrag(zeit, "core", stufe, name, kopf[:TEXT_MAX], rest.splitlines()[-1].strip()[:500],
                   dateien[-1] if dateien else "")
