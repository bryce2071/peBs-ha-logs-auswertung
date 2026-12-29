"""Neustart-Zentrale (ab 1.4.0): Wünsche nach einem Neustart sammeln, damit ein Neustart für alle reicht.

Reine Logik ohne Home Assistant (testbar mit ``python -m pytest tests``). Mehrere Claude-Chats arbeiten oft
gleichzeitig an verschiedenen Integrationen. Statt selbst neu zu starten, trägt jeder seinen Wunsch ein; wer noch
mitten in einer Installation steckt, meldet das („arbeit“, läuft von selbst ab). Gestartet wird einmal für alle.

Aufbau von ``daten["zentrale"]``:
- ``wuensche``: [{chat, was[], zeit}] – je Chat ein Eintrag
- ``arbeit``: [{chat, was, bis}] – bitte noch nicht neu starten
- ``geladen``: {Eintrags-Kennung: Titel} – was vor dem Herunterfahren lief
- ``letzter``: Ergebnis des letzten Neustarts mit den erledigten Wünschen
- ``auftrag``: der ausgelöste Neustart mit seinen Updates (ab 1.6.0, siehe ``updates.py``)
- ``gefragt``: [{zeit, spur}] – wozu Claude zuletzt gefragt wurde (nicht zweimal dasselbe)
"""

from __future__ import annotations

from typing import Any

MAX_WUENSCHE = 30
MAX_JE_CHAT = 10
WUNSCH_HALTEN_S = 14 * 86400
ARBEIT_MIN = 30  # Minuten, wenn nichts angegeben ist
ARBEIT_MAX = 120
FRAGEN_JE_TAG = 3
GLEICH_HALTEN_S = 7 * 86400  # dieselbe Auffälligkeit höchstens einmal in dieser Zeit an Claude geben


def ergaenzen(z: dict[str, Any]) -> dict[str, Any]:
    """Fehlende Felder anlegen (ändert z und gibt es zurück)."""
    for k, v in (("wuensche", []), ("arbeit", []), ("geladen", {}), ("letzter", {}), ("gefragt", []), ("auftrag", {})):
        if not isinstance(z.get(k), type(v)):
            z[k] = v
    return z


def _text(wert: Any, laenge: int) -> str:
    return " ".join(str(wert or "").split())[:laenge]


def _gleich(a: str, b: str) -> bool:
    return a.casefold() == b.casefold()


def aufraeumen(z: dict[str, Any], jetzt: float) -> None:
    z["arbeit"] = [a for a in z["arbeit"] if a["bis"] > jetzt]
    z["wuensche"] = [w for w in z["wuensche"] if jetzt - w["zeit"] < WUNSCH_HALTEN_S][-MAX_WUENSCHE:]
    z["gefragt"] = [g for g in z["gefragt"] if jetzt - g["zeit"] < GLEICH_HALTEN_S]


def wuenschen(z: dict[str, Any], chat: Any, was: Any, jetzt: float) -> dict[str, Any]:
    """Wunsch eintragen. Derselbe Chat bekommt keinen zweiten Eintrag, nur einen weiteren Punkt. Wer sich etwas
    wünscht, ist mit seiner Installation fertig – seine Meldung „arbeite noch“ fällt weg."""
    chat, was = _text(chat, 80), _text(was, 200)
    if not chat or not was:
        return {"ok": False, "text": "chat und was angeben: welcher Chat und wofür der Neustart nötig ist."}
    fertig(z, chat)
    eintrag = next((w for w in z["wuensche"] if _gleich(w["chat"], chat)), None)
    if eintrag is None:
        eintrag = {"chat": chat, "was": [], "zeit": jetzt}
        z["wuensche"].append(eintrag)
        del z["wuensche"][:-MAX_WUENSCHE]
    if any(_gleich(x, was) for x in eintrag["was"]):
        return {"ok": True, "neu": False, "text": "Steht schon in der Liste."}
    eintrag["was"] = [*eintrag["was"], was][-MAX_JE_CHAT:]
    eintrag["zeit"] = jetzt
    return {"ok": True, "neu": True, "text": "Eingetragen – der nächste Neustart erledigt es mit."}


def zurueckziehen(z: dict[str, Any], chat: Any) -> bool:
    vorher = len(z["wuensche"])
    z["wuensche"] = [w for w in z["wuensche"] if not _gleich(w["chat"], _text(chat, 80))]
    return len(z["wuensche"]) < vorher


def arbeiten(z: dict[str, Any], chat: Any, was: Any, minuten: Any, jetzt: float) -> dict[str, Any]:
    """„Bitte noch nicht neu starten“ – läuft nach den Minuten von selbst ab, falls ein Chat nie fertig meldet."""
    chat, was = _text(chat, 80), _text(was, 200)
    if not chat:
        return {"ok": False, "text": "chat angeben: welcher Chat noch arbeitet."}
    try:
        dauer = min(ARBEIT_MAX, max(1, int(minuten or ARBEIT_MIN)))
    except (TypeError, ValueError):
        dauer = ARBEIT_MIN
    fertig(z, chat)
    z["arbeit"].append({"chat": chat, "was": was, "bis": jetzt + dauer * 60})
    return {"ok": True, "text": f"Gemerkt – bis zu {dauer} Minuten wird nicht neu gestartet."}


def fertig(z: dict[str, Any], chat: Any) -> bool:
    vorher = len(z["arbeit"])
    z["arbeit"] = [a for a in z["arbeit"] if not _gleich(a["chat"], _text(chat, 80))]
    return len(z["arbeit"]) < vorher


def hindernisse(z: dict[str, Any], jetzt: float, backup: bool, updates: list[str]) -> list[dict[str, Any]]:
    """Was gerade gegen einen Neustart spricht. ``fest``: lässt sich nicht übergehen (Update, Backup)."""
    aus: list[dict[str, Any]] = []
    if backup:
        aus.append({"art": "backup", "fest": True, "text": "Gerade läuft ein Backup."})
    if updates:
        aus.append({"art": "update", "fest": True, "text": f"Gerade wird aktualisiert: {', '.join(updates[:4])}."})
    for a in z["arbeit"]:
        if a["bis"] > jetzt:
            rest = max(1, round((a["bis"] - jetzt) / 60))
            aus.append({"art": "arbeit", "fest": False,
                        "text": f"„{a['chat']}“ arbeitet noch{': ' + a['was'] if a['was'] else ''} "
                                f"(höchstens noch {rest} min)."})
    return aus


def nicht_da(vorher: dict[str, str], jetzt: dict[str, str]) -> list[dict[str, str]]:
    """Integrationen, die vor dem Neustart liefen und jetzt nicht. jetzt: Kennung → Zustand aller Einträge, ohne
    ausgeschaltete; was es nicht mehr gibt oder ausgeschaltet wurde, fehlt darin und zählt nicht."""
    return [{"name": titel, "stand": jetzt[k]} for k, titel in sorted(vorher.items(), key=lambda x: x[1].casefold())
            if k in jetzt and jetzt[k] != "loaded"]


def nach_start(z: dict[str, Any], hoch: float, jetzt: float, zustaende: dict[str, str]) -> dict[str, Any]:
    """Home Assistant läuft wieder: Alle Wünsche von vor dem Start sind erledigt – egal, wer neu gestartet hat."""
    erledigt = [w for w in z["wuensche"] if w["zeit"] < hoch]
    z["wuensche"] = [w for w in z["wuensche"] if w["zeit"] >= hoch]
    z["letzter"] = {"hoch": hoch, "geprueft": jetzt, "endgueltig": False, "erledigt": erledigt,
                    "nicht_da": nicht_da(z["geladen"], zustaende)}
    return z["letzter"]


# ---------------------------------------------------------------- Auffällige Neustarts an Claude geben

def auffaelliges(lauf: dict[str, Any] | None, fehlt: list[dict[str, str]], warnungen: list[str]) -> list[str]:
    """Was an diesem Neustart nicht normal war – leer heißt: nichts zu fragen."""
    aus: list[str] = []
    if lauf:
        if lauf.get("art") == "unerwartet":
            aus.append("Unerwarteter Neustart ohne Herunterfahren")
        if lauf.get("art") == "abgebrochen":
            aus.append("Start abgebrochen")
        if lauf.get("langsam"):
            kurz = (lauf.get("analyse") or {}).get("kurz") or "Ursache unklar"
            aus.append(f"Langsamer als sonst: {kurz}")
    aus += [f"Nicht wieder da: {x['name']}" for x in fehlt]
    aus += [f"Neue Warnung: {w}" for w in warnungen]
    return aus


def spur(punkte: list[str]) -> str:
    """Kennzeichen einer Auffälligkeit ohne Zahlen (Sekunden schwanken, die Ursache ist dieselbe)."""
    return "|".join(sorted("".join(c for c in p.casefold() if not c.isdigit()) for p in punkte))[:600]


def fragen_erlaubt(z: dict[str, Any], kennzeichen: str, jetzt: float) -> bool:
    if any(g["spur"] == kennzeichen for g in z["gefragt"]):
        return False
    return sum(1 for g in z["gefragt"] if jetzt - g["zeit"] < 86400) < FRAGEN_JE_TAG


FRAGE = ("Automatische Frage nach einem auffälligen Neustart von Home Assistant. Erkläre in einfachem Deutsch, was los "
         "war und ob etwas zu tun ist. Unterscheide, was belegt ist und was du vermutest. Lässt es sich durch eine "
         "Änderung an einer peBs-Integration oder Einstellung beheben, sag das und weise auf den Knopf „Umsetzen "
         "lassen“ am Neustart hin. Ist es harmlos oder einmalig, sag das in einem Satz.")


def frage_kontext(lauf: dict[str, Any] | None, punkte: list[str], erledigt: list[dict[str, Any]]) -> str:
    """Text des Eintrags für Claude: Auffälliges, Dauer, Analyse, neue Versionen, langsamste Integrationen, Log."""
    z = ["Auffällig:", *(f"- {p}" for p in punkte)]
    if lauf:
        n = lauf.get("normal") or {}
        z.append(f"Beginn {lauf.get('zeit')}, Dauer {lauf.get('dauer')} s"
                 + (f" (normal {n.get('dauer')} s)" if n else "") + f", Art: {lauf.get('art')}")
        for p in (lauf.get("analyse") or {}).get("punkte") or []:
            z.append(f"- {p.get('titel')} ({'belegt' if p.get('sicher') else 'Vermutung'}): {p.get('text')}")
        if lauf.get("neu"):
            z.append("Neu seit dem Start davor: " + ", ".join(
                f"{x['name']} {x.get('von') or '?'} → {x['auf']}" for x in lauf["neu"][:12]))
        if lauf.get("laden"):
            z.append("Am längsten geladen: " + ", ".join(f"{a} {b} s" for a, b in lauf["laden"][:8]))
        for x in ((lauf.get("analyse") or {}).get("log") or [])[:6]:
            z.append(f"Log {str(x.get('zeit'))[11:19]}: {x.get('text')}")
    if erledigt:
        z.append("Neu gestartet für: " + "; ".join(f"{w['chat']}: {', '.join(w['was'])}" for w in erledigt[:8]))
    return "\n".join(z)[:3500]


def kontrolle_offen(z: dict[str, Any], jetzt: float, nach_s: float) -> float | None:
    """Steht die zweite Kontrolle des letzten Neustarts noch aus? Sekunden bis dahin (ab 1.5.0), sonst None."""
    letzter = z.get("letzter") or {}
    if not letzter or letzter.get("endgueltig") or jetzt - letzter["geprueft"] > 3600:
        return None
    return max(30.0, letzter["geprueft"] + nach_s - jetzt)
