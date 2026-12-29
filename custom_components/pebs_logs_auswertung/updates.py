"""Updates vor dem Neustart (ab 1.6.0): was offen ist, was vorgeschlagen wird und wie weit ein Auftrag ist.

Reine Logik ohne Home Assistant (testbar mit ``python -m pytest tests``); installiert wird in ``ablauf.py``.

``daten["zentrale"]["auftrag"]``: {phase, zeit, trotzdem, text, updates: [{id, name, art, von, auf, stand, fehler}]}
- phase: wartet → updates → neustart (bzw. letztes: Kern oder Betriebssystem starten selbst neu); danach gibt es ihn
  nicht mehr. Ohne Neustart zu Ende: abgebrochen, abgelaufen, fehler, unterbrochen – steht in der Karte, bis er
  weggetippt wird.
- stand je Update: offen, laeuft, fertig, fehler
"""

from __future__ import annotations

from typing import Any

WARTEN_MAX_S = 30 * 60  # so lange wartet ein ausgelöster Neustart auf Update, Backup oder einen Chat
AKTIV = ("wartet", "updates", "neustart", "letztes")
WUNSCH_CHAT = "Updates aus der Neustart-Zentrale"
ARTEN = {"marketplace": "Marketplace", "app": "App", "system": "Betriebssystem", "kern": "Home Assistant"}
RANG = {"marketplace": 0, "app": 1, "system": 2, "kern": 2}
STARTET_SELBST = ("kern", "system")


def art_von(plattform: str, kennung: str) -> str:
    """Welche Update-Entität ist was? Leer: hat mit dem Neustart nichts zu tun (Firmware, NAS, Vorlagen …)."""
    if plattform in ("marketplace", "hacs"):
        return "marketplace"
    if plattform != "hassio":
        return ""
    for anfang, art in (("home_assistant_core_", "kern"), ("home_assistant_os_", "system"),
                        ("home_assistant_supervisor_", "supervisor"), ("home_assistant_", "")):
        if kennung.startswith(anfang):
            return art
    return "app"


def _haupt(version: str, teile: int) -> list[str]:
    return str(version or "").lstrip("vV").split(".")[:teile]


def eintrag(kennung: str, name: str, art: str, von: Any, auf: Any) -> dict[str, Any]:
    """Ein offenes Update für die Liste – mit Vorschlag (Haken) und Grund, wenn keiner gesetzt ist."""
    von, auf = str(von or ""), str(auf or "")
    empfohlen, hinweis = True, ""
    if art == "kern":
        if _haupt(von, 2) != _haupt(auf, 2):
            empfohlen, hinweis = False, "Große Monatsversion – sie kann Integrationen lahmlegen. Erst die Neuerungen ansehen."
        else:
            hinweis = "Vorher wird ein Backup gemacht."
    elif art == "system":
        empfohlen, hinweis = False, "Startet das ganze Gerät neu."
    elif _haupt(von, 1) != _haupt(auf, 1) and _haupt(von, 1)[0].isdigit() and _haupt(auf, 1)[0].isdigit():
        hinweis = "Großer Versionssprung"
    return {"id": kennung, "name": name, "art": art, "art_name": ARTEN[art], "von": von, "auf": auf,
            "empfohlen": empfohlen, "hinweis": hinweis}


def sortieren(liste: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(liste, key=lambda u: (RANG[u["art"]], u["art"] == "system", u["name"].casefold()))


def auswaehlen(offen: list[dict[str, Any]], ids: list[str] | None, empfohlene: bool) -> list[dict[str, Any]]:
    """Was installiert wird, in dieser Reihenfolge. Kern und Betriebssystem starten selbst neu – nur eins davon."""
    gewaehlt = [u for u in offen if u["id"] in (ids or []) or (empfohlene and u["empfohlen"])]
    aus: list[dict[str, Any]] = []
    for u in sorted(sortieren(gewaehlt), key=lambda u: (u["art"] in STARTET_SELBST, u["art"] == "system")):
        if u["art"] in STARTET_SELBST and any(x["art"] in STARTET_SELBST for x in aus):
            continue  # bleibt offen: nach dem ersten läuft hier nichts mehr
        aus.append(u)
    return aus


def auftrag_neu(z: dict[str, Any], punkte: list[dict[str, Any]], trotzdem: bool, jetzt: float) -> dict[str, Any]:
    z["auftrag"] = {"phase": "wartet", "zeit": jetzt, "trotzdem": trotzdem, "text": "", "updates": [
        {**{k: u[k] for k in ("id", "name", "art", "von", "auf")}, "stand": "offen", "fehler": ""} for u in punkte]}
    return z["auftrag"]


def aktiv(z: dict[str, Any]) -> bool:
    return (z.get("auftrag") or {}).get("phase") in AKTIV


def ohne_neustart(z: dict[str, Any], phase: str, text: str) -> list[str]:
    """Der Auftrag endet ohne Neustart. Gibt zurück, was schon installiert ist und trotzdem noch einen braucht."""
    a = z["auftrag"]
    a.update(phase=phase, text=" ".join(str(text).split())[:500])
    for u in a["updates"]:
        if u["stand"] == "laeuft":
            u["stand"] = "offen"
    return [f"{u['name']} {u['auf']}" for u in a["updates"] if u["stand"] == "fertig" and u["art"] == "marketplace"]


def abschliessen(z: dict[str, Any], installiert: dict[str, str]) -> list[dict[str, Any]]:
    """Home Assistant läuft wieder: Ergebnis der Updates für „Letzter Neustart“. installiert: Kennung → Version."""
    a = z.get("auftrag") or {}
    if a.get("phase") not in AKTIV:
        return []
    z["auftrag"] = {}
    for u in a["updates"]:
        if u["stand"] == "laeuft":
            da = installiert.get(u["id"], "") == u["auf"]
            u.update(stand="fertig" if da else "fehler", fehler="" if da else "Nach dem Neustart läuft noch die alte Version.")
    return a["updates"]
