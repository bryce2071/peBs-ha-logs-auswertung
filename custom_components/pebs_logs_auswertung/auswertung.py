"""Auswertung: Treffer zu Funden sammeln, daraus Hinweise bilden, Log-Flut und Zugriffe zählen.

Reine Logik ohne Home Assistant (testbar mit ``python -m pytest tests``). Alles steht in einem Wörterbuch, das sich
als JSON speichern lässt:

- ``funde``: je Kennung (``<Regel>:<Schlüssel>``) Anzahl, erster und letzter Zeitpunkt, Anzahl je Tag, die letzten
  Beispiele, gesammelte Werte (z. B. betroffene Entitäten) und ob daraus gerade ein Hinweis wird.
- ``ips``: abgewiesene Zugriffe je Adresse.
- ``flut``: je Tag und Quelle [Warnungen, Fehler, Sonstiges].
- ``starts``: die Dauer der Integrationen bei den letzten Starts von Home Assistant.
- ``neustarts``: alle Neustarts mit Dauer und Analyse (siehe neustarts.py), ``stopp``: wann zuletzt beendet wurde,
  ``versionen``: Versionen beim letzten Start (was ist seitdem neu?).
- ``antworten``: Zustand der Hinweise (siehe hinweise.py), ``marken``: bis wohin die Journale gelesen sind.

Ein Fund wird zum Hinweis, sobald er im Fenster seiner Regel oft genug vorkam. Der Hinweis verschwindet von selbst,
wenn ``RUHE_TAGE`` lang nichts mehr dazu im Log stand.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, tzinfo
from typing import Any

from . import hinweise as hw
from .regeln import (
    BEREICHE,
    NACH_ID,
    SCHWER,
    Eintrag,
    Regel,
    Treffer,
    Umfeld,
    einordnen,
    flut_name,
    fund_id,
    ip_art,
    monate_bis,
)

HALTEN_TAGE = 30  # so lange bleiben Zähler und Funde
RUHE_TAGE = 14  # so lange ohne neues Vorkommen → der Hinweis verschwindet
VERLAUF_TAGE = 14
BEISPIELE = 3
WERTE_MAX = 8
FUNDE_MAX = 400
IPS_MAX = 300
FLUT_NAMEN_MAX = 80
GEHAEUFT = 5  # so viele abgewiesene Anmeldungen einer Adresse an einem Tag → eigener Hinweis
START_LANGSAM = 20.0  # Sekunden beim Start, ab denen eine Integration als langsam gilt
STARTS_MAX = 10
NACHLAUF_S = 3600  # so lange nach „erledigt“ zählen neue Vorkommen noch nicht als „wieder aufgetreten“
STUFE_RANG = {"warnung": 0, "pruefen": 1, "info": 2}

_GEHEIM = (
    (re.compile(r"(?i)\b(pass(?:wor[dt])?|passwd|pwd|token|secret|api[_-]?key|apikey|authorization|bearer|"
                r"access[_-]?key|client[_-]?secret|cookie)\b(\s*[=:]\s*|\s+)(\"[^\"]*\"|'[^']*'|\S+)"), r"\1\2***"),
    (re.compile(r"\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}"), "***"),  # Zugangsschlüssel (JWT)
    (re.compile(r"(?i)(/api/webhook/|/private_|/mcp/|/secret/)[\w\-.~%]+"), r"\1***"),
    # lange Zeichenketten mit Buchstaben und Ziffern, aber ohne Unterstriche (Entitäten und Dateinamen bleiben lesbar)
    (re.compile(r"\b(?=[A-Za-z0-9\-]*[0-9])(?=[A-Za-z0-9\-]*[A-Za-z])[A-Za-z0-9\-]{32,}\b"), "***"),
    (re.compile(r"(?i)(https?://)[^/\s:@]+:[^/\s@]+@"), r"\1***@"),
)


def leer() -> dict[str, Any]:
    return {"funde": {}, "ips": {}, "flut": {}, "starts": [], "antworten": {}, "marken": {}, "neustarts": [],
            "stopp": {}, "versionen": {}, "zentrale": {}, "stillstand": {},
            "lernen": {"wissen": [], "eigene": {}}}


def ergaenzen(daten: dict[str, Any] | None) -> dict[str, Any]:
    """Gespeicherte Daten auf den erwarteten Aufbau bringen."""
    aus = leer()
    if isinstance(daten, dict):
        for k, v in aus.items():
            if isinstance(daten.get(k), type(v)):
                aus[k] = daten[k]
    return aus


def tag(zeit: float, tz: tzinfo | None) -> str:
    return datetime.fromtimestamp(zeit, tz).date().isoformat()


def iso(zeit: float | None, tz: tzinfo | None) -> str:
    return datetime.fromtimestamp(zeit, tz).isoformat(timespec="seconds") if zeit else ""


def saeubern(text: str, laenge: int = 400) -> str:
    """Beispieltext für die Anzeige: Zugangsdaten und lange Schlüssel unkenntlich, höchstens drei Zeilen."""
    t = "\n".join(z.rstrip() for z in str(text or "").splitlines()[:3] if z.strip())
    for muster, ersatz in _GEHEIM:
        t = muster.sub(ersatz, t)
    return t if len(t) <= laenge else t[: laenge - 1] + "…"


# ---------------------------------------------------------------- aufnehmen

def aufnehmen(daten: dict[str, Any], e: Eintrag, umfeld: Umfeld | None, tz: tzinfo | None, n: int = 1) -> list[str]:
    """Eine Zeile verbuchen (n-mal, wenn sie schon zusammengefasst ist). Antwort: Kennungen der berührten Funde."""
    umfeld = umfeld or Umfeld()
    t = tag(e.zeit, tz)
    _flut_buchen(daten, t, flut_name(e, umfeld), e.stufe, n)
    beruehrt: list[str] = []
    for tr in einordnen(e, umfeld):
        if tr.regel.id in ("anmeldung", "ssh_anmeldung"):
            beruehrt += _zugriff_buchen(daten, tr, e, t, n)
        else:
            beruehrt.append(_fund_buchen(daten, tr.regel, tr.schluessel, tr.integration, e.zeit, t, e.text, tr.werte,
                                         tr.zahl, tr.bis, n))
    return beruehrt


def _flut_buchen(daten: dict[str, Any], t: str, name: str, stufe: str, n: int) -> None:
    je_tag = daten["flut"].setdefault(t, {})
    if name not in je_tag and len(je_tag) >= FLUT_NAMEN_MAX:
        name = "(weitere)"
    z = je_tag.setdefault(name, [0, 0, 0])
    z[1 if stufe in SCHWER else 0 if stufe == "WARNING" else 2] += n


def _fund_buchen(daten: dict[str, Any], regel: Regel, schluessel: str, integration: str, zeit: float, t: str,
                 text: str, werte: dict[str, str] | None = None, zahl: float | None = None, bis: str = "",
                 n: int = 1) -> str:
    fid = fund_id(regel, schluessel)
    funde = daten["funde"]
    f = funde.get(fid)
    if f is None:
        if len(funde) >= FUNDE_MAX:
            _funde_kuerzen(daten)
        f = funde[fid] = {"regel": regel.id, "schluessel": schluessel, "integration": integration, "anzahl": 0,
                          "erst": zeit, "zuletzt": zeit, "tage": {}, "beispiele": [], "werte": {}, "seit_antwort": 0}
    f["anzahl"] += n
    f["tage"][t] = f["tage"].get(t, 0) + n
    f["erst"] = min(f["erst"], zeit)
    f["zuletzt"] = max(f["zuletzt"], zeit)
    if not f.get("hinweis") and not regel.rauschen:
        # Schwelle im Fenster der Regel erreicht? (gerechnet ab dem Tag dieser Zeile – so zählt auch Nachgelesenes)
        ende = datetime.fromisoformat(t).date()
        fenster = [(ende - timedelta(days=i)).isoformat() for i in range(max(1, regel.fenster))]
        if _summe(f["tage"], fenster) >= regel.schwelle:
            f["hinweis"] = True
    if zeit > float(f.get("antwort_ts") or 0) + NACHLAUF_S:
        f["seit_antwort"] = int(f.get("seit_antwort") or 0) + n
    if text:
        kurz = saeubern(text)
        for b in f["beispiele"]:
            if b["text"] == kurz:
                b["zeit"] = max(b["zeit"], zeit)
                break
        else:
            f["beispiele"].append({"zeit": zeit, "text": kurz})
            f["beispiele"] = sorted(f["beispiele"], key=lambda b: b["zeit"])[-BEISPIELE:]
    for name, wert in (werte or {}).items():
        liste = f["werte"].setdefault(name, [])
        wert = saeubern(wert, 160)
        if wert in liste:
            liste.remove(wert)
        liste.append(wert)
        del liste[:-WERTE_MAX]
    if zahl is not None:
        f["max"] = max(float(f.get("max") or 0), zahl)
        f["letzter_wert"] = zahl
    if bis and (not f.get("bis") or _version(bis) < _version(f["bis"])):
        f["bis"] = bis
    return fid


def _version(v: str) -> tuple[int, int]:
    m = re.match(r"(\d{4})\.(\d{1,2})", str(v or ""))
    return (int(m.group(1)), int(m.group(2))) if m else (9999, 0)


def _funde_kuerzen(daten: dict[str, Any]) -> None:
    """Zu viele Funde: die ältesten ohne Antwort und ohne Hinweis zuerst entfernen."""
    funde = daten["funde"]
    reihe = sorted(funde, key=lambda k: (bool(funde[k].get("hinweis")), k in daten["antworten"], funde[k]["zuletzt"]))
    for k in reihe[: max(1, len(funde) // 10)]:
        funde.pop(k, None)


def _zugriff_buchen(daten: dict[str, Any], tr: Treffer, e: Eintrag, t: str, n: int) -> list[str]:
    ip = tr.werte.get("ip") or tr.schluessel or "unbekannt"
    art = ip_art(ip)
    ips = daten["ips"]
    if ip not in ips and len(ips) >= IPS_MAX:
        for alt in sorted(ips, key=lambda k: ips[k]["zuletzt"])[: IPS_MAX // 10]:
            ips.pop(alt)
    z = ips.setdefault(ip, {"art": art, "anzahl": 0, "erst": e.zeit, "zuletzt": e.zeit, "tage": {}, "host": "",
                            "urls": [], "agent": "", "dienste": []})
    z["anzahl"] += n
    z["tage"][t] = z["tage"].get(t, 0) + n
    z["zuletzt"] = max(z["zuletzt"], e.zeit)
    z["erst"] = min(z["erst"], e.zeit)
    if tr.werte.get("host"):
        z["host"] = tr.werte["host"]
    if tr.werte.get("agent"):
        z["agent"] = tr.werte["agent"]
    for name, feld in (("url", "urls"), ("dienst", "dienste")):
        wert = tr.werte.get(name)
        if wert:
            if wert in z[feld]:
                z[feld].remove(wert)
            z[feld].append(wert)
            del z[feld][:-6]
    dienst = tr.werte.get("dienst", "Web")
    ziel = f" – wollte {tr.werte['url']} aufrufen" if tr.werte.get("url") else ""
    host = f" ({z['host']})" if z["host"] else ""
    text = f"{dienst}: {ip}{host}{ziel}"
    aus: list[str] = []
    if art == "heim":
        aus.append(_fund_buchen(daten, NACH_ID["zugriff_heim"], ip, "http", e.zeit, t, text, n=n))
    else:
        aus.append(_fund_buchen(daten, NACH_ID["zugriff_aussen"], "", "http", e.zeit, t, text, {"adresse": ip}, n=n))
        heute = z["tage"][t]
        if heute >= GEHAEUFT:
            # beim Überschreiten einmal mit allem von heute, danach jede weitere Zeile einzeln
            menge = heute if heute - n < GEHAEUFT else n
            aus.append(_fund_buchen(daten, NACH_ID["zugriff_gehaeuft"], ip, "http", e.zeit, t, text, n=menge))
    return aus


def startzeiten(daten: dict[str, Any], zeiten: dict[str, float], zeit: float, tz: tzinfo | None) -> None:
    """Dauer der Integrationen beim Start merken; besonders langsame werden zu Funden."""
    reihe = sorted(((d, round(float(s), 1)) for d, s in (zeiten or {}).items() if s and s > 0), key=lambda x: -x[1])
    if not reihe:
        return
    daten["starts"].append({"zeit": zeit, "anzahl": len(reihe), "laengste": reihe[:20],
                            "summe": round(sum(s for _d, s in reihe), 1)})
    del daten["starts"][:-STARTS_MAX]
    t = tag(zeit, tz)
    for domain, sek in reihe:
        if sek < START_LANGSAM:
            break
        text = f"{domain} hat beim Start {str(sek).replace('.', ',')} Sekunden gebraucht."
        _fund_buchen(daten, NACH_ID["start_langsam"], domain, domain, zeit, t, text, zahl=sek)


# ---------------------------------------------------------------- Hinweise

def _tage_zurueck(jetzt: float, tz: tzinfo | None, n: int) -> list[str]:
    heute = datetime.fromtimestamp(jetzt, tz).date()
    return [(heute - timedelta(days=i)).isoformat() for i in range(n)]


def _summe(tage: dict[str, int], liste: list[str]) -> int:
    return sum(int(tage.get(t, 0)) for t in liste)


def _zahl_text(n: float) -> str:
    return (f"{n:.2f}" if n < 10 else f"{n:.1f}").replace(".", ",").rstrip("0").rstrip(",")


def hinweise_bilden(daten: dict[str, Any], jetzt: float, tz: tzinfo | None, ha_version: str = "") -> list[dict[str, Any]]:
    """Aus den Funden die Hinweise bilden (ohne Antworten – die hängt hinweise.anwenden an)."""
    aus: list[dict[str, Any]] = []
    letzte = _tage_zurueck(jetzt, tz, HALTEN_TAGE)
    for fid, f in daten["funde"].items():
        regel = NACH_ID.get(f.get("regel"))
        if regel is None or regel.rauschen:
            continue
        im_fenster = _summe(f["tage"], letzte[: regel.fenster])
        if im_fenster >= regel.schwelle:
            f["hinweis"] = True
        ruhe = max(RUHE_TAGE, regel.fenster)
        if f.get("hinweis") and jetzt - f["zuletzt"] > ruhe * 86400:
            f["hinweis"] = False
        if not f.get("hinweis"):
            continue
        if regel.id == "langsam_start" and (daten["funde"].get(fund_id(NACH_ID["start_langsam"], f["schluessel"]))
                                            or {}).get("hinweis"):
            continue  # dieselbe Integration steht schon mit ihrer gemessenen Startzeit da
        stufe = regel.stufe
        if regel.warn_ab and im_fenster >= regel.warn_ab:
            stufe = "warnung"
        text = regel.text
        anzeige = f.get("schluessel") or f.get("integration") or ""
        zusatz: list[str] = []
        if regel.id == "veraltet":
            monate = monate_bis(ha_version, f.get("bis", ""))
            if f.get("bis"):
                zusatz.append(f"Schluss ist mit Home Assistant {f['bis']}."
                              + (f" Das sind noch etwa {monate} Monats-Updates." if monate and monate > 0 else
                                 " Diese Version ist schon erreicht." if monate is not None else ""))
            if monate is not None:
                stufe = "warnung" if monate <= 1 else "pruefen" if monate <= 4 else "info"
        if f.get("max") and regel.zahl:
            zusatz.append(f"Längste gemessene Dauer: {_zahl_text(f['max'])} Sekunden.")
        if regel.id == "start_langsam" and f.get("letzter_wert"):
            zusatz.append(f"Beim letzten Start: {_zahl_text(f['letzter_wert'])} Sekunden.")
        if f["werte"].get("adresse") and regel.id == "verbindung":
            zusatz.append("Betroffene Adresse im Heimnetz: " + ", ".join(f["werte"]["adresse"][-3:]) + ".")
        name, _icon = BEREICHE.get(regel.bereich, (regel.bereich, ""))
        aus.append({
            "id": fid, "regel": regel.id, "bereich": regel.bereich, "bereich_name": name, "art": stufe,
            "icon": regel.icon, "titel": regel.titel.format(s=anzeige).strip(),
            "text": " ".join([text, *zusatz]).strip(), "tun": list(regel.tun),
            "integration": f.get("integration") or "", "schluessel": f.get("schluessel") or "",
            "anzahl": f["anzahl"], "heute": _summe(f["tage"], letzte[:1]), "woche": _summe(f["tage"], letzte[:7]),
            "erst": iso(f["erst"], tz), "zuletzt": iso(f["zuletzt"], tz),
            "verlauf": [int(f["tage"].get(t, 0)) for t in reversed(letzte[:VERLAUF_TAGE])],
            "beispiele": [{"zeit": iso(b["zeit"], tz), "text": b["text"]} for b in reversed(f["beispiele"])],
            "werte": {k: list(v) for k, v in f["werte"].items()}, "bis": f.get("bis", ""),
            "wieder": iso(f.get("wieder"), tz) if f.get("wieder") else "",
        })
    # Rang: Warnungen zuerst, darin das Neueste oben
    aus.sort(key=lambda h: h["zuletzt"], reverse=True)
    aus.sort(key=lambda h: STUFE_RANG.get(h["art"], 3))
    return aus


def wieder_oeffnen(daten: dict[str, Any], jetzt: float) -> list[str]:
    """„Erledigt“ und „nichts zu tun“ gelten für das, was bis dahin im Log stand: Tritt es danach wieder oft genug
    auf, fällt die Antwort weg – der Hinweis steht wieder offen. Antwort: die betroffenen Kennungen."""
    auf: list[str] = []
    for hid, a in list(daten["antworten"].items()):
        if not isinstance(a, dict) or a.get("status") not in hw.KOMMT_WIEDER:
            continue
        f = daten["funde"].get(hid)
        regel = NACH_ID.get((f or {}).get("regel"))
        if not f or not regel:
            continue
        if int(f.get("seit_antwort") or 0) >= regel.wieder_ab:
            daten["antworten"].pop(hid)
            f["wieder"] = jetzt
            f["seit_antwort"] = 0
            f["hinweis"] = True
            auf.append(hid)
    return auf


def beantwortet(daten: dict[str, Any], hid: str, jetzt: float) -> None:
    """Ein Hinweis wurde beantwortet: ab jetzt neu zählen, was danach kommt."""
    f = daten["funde"].get(hid)
    if f:
        f["seit_antwort"] = 0
        f["antwort_ts"] = jetzt
        f.pop("wieder", None)


def aufraeumen(daten: dict[str, Any], jetzt: float, tz: tzinfo | None, heute: str) -> None:
    grenze_tag = _tage_zurueck(jetzt, tz, HALTEN_TAGE)[-1]
    grenze = jetzt - HALTEN_TAGE * 86400
    for fid in [k for k, f in daten["funde"].items() if f["zuletzt"] < grenze]:
        daten["funde"].pop(fid)
    for f in daten["funde"].values():
        for t in [t for t in f["tage"] if t < grenze_tag]:
            f["tage"].pop(t)
    for ip in [k for k, z in daten["ips"].items() if z["zuletzt"] < grenze]:
        daten["ips"].pop(ip)
    for z in daten["ips"].values():
        for t in [t for t in z["tage"] if t < grenze_tag]:
            z["tage"].pop(t)
    for t in [t for t in daten["flut"] if t < grenze_tag]:
        daten["flut"].pop(t)
    hw.aufraeumen(daten["antworten"], heute)


# ---------------------------------------------------------------- Zahlen für die Karte

def log_flut(daten: dict[str, Any], jetzt: float, tz: tzinfo | None, anzahl: int = 15) -> dict[str, Any]:
    """Wer schreibt am meisten? Tage (letzte 14) und die größten Quellen der letzten 7 Tage."""
    letzte = _tage_zurueck(jetzt, tz, VERLAUF_TAGE)
    tage = []
    for t in reversed(letzte):
        je = daten["flut"].get(t, {})
        tage.append({"tag": t, "warnungen": sum(z[0] for z in je.values()), "fehler": sum(z[1] for z in je.values()),
                     "sonstiges": sum(z[2] for z in je.values())})
    woche: dict[str, list[int]] = {}
    for t in letzte[:7]:
        for name, z in daten["flut"].get(t, {}).items():
            s = woche.setdefault(name, [0, 0, 0])
            for i in range(3):
                s[i] += z[i]
    quellen = []
    for name, z in sorted(woche.items(), key=lambda x: -(x[1][0] + x[1][1] + x[1][2]))[:anzahl]:
        je = daten["flut"].get(letzte[0], {}).get(name, [0, 0, 0])
        quellen.append({"name": name, "warnungen": z[0], "fehler": z[1], "sonstiges": z[2], "summe": sum(z),
                        "heute": sum(je),
                        "verlauf": [sum(daten["flut"].get(t, {}).get(name, [0, 0, 0])) for t in reversed(letzte)]})
    heute = tage[-1] if tage else {"warnungen": 0, "fehler": 0, "sonstiges": 0}
    return {"tage": tage, "quellen": quellen, "heute": heute,
            "woche": {"warnungen": sum(z[0] for z in woche.values()), "fehler": sum(z[1] for z in woche.values()),
                      "sonstiges": sum(z[2] for z in woche.values())}}


def zugriffe(daten: dict[str, Any], jetzt: float, tz: tzinfo | None, anzahl: int = 60) -> dict[str, Any]:
    """Abgewiesene Zugriffe: je Adresse und als Verlauf der letzten 14 Tage."""
    letzte = _tage_zurueck(jetzt, tz, VERLAUF_TAGE)
    liste = []
    for ip, z in sorted(daten["ips"].items(), key=lambda x: -x[1]["zuletzt"])[:anzahl]:
        liste.append({"ip": ip, "art": z.get("art", "unklar"), "anzahl": z["anzahl"], "heute": int(z["tage"].get(letzte[0], 0)),
                      "woche": _summe(z["tage"], letzte[:7]), "erst": iso(z["erst"], tz), "zuletzt": iso(z["zuletzt"], tz),
                      "host": z.get("host", ""), "urls": list(z.get("urls", [])), "agent": z.get("agent", ""),
                      "dienste": list(z.get("dienste", []))})
    verlauf = []
    for t in reversed(letzte):
        aussen = sum(int(z["tage"].get(t, 0)) for z in daten["ips"].values() if z.get("art") != "heim")
        heim = sum(int(z["tage"].get(t, 0)) for z in daten["ips"].values() if z.get("art") == "heim")
        verlauf.append({"tag": t, "aussen": aussen, "heim": heim})
    return {"adressen": liste, "verlauf": verlauf, "heute": sum(v["aussen"] + v["heim"] for v in verlauf[-1:]),
            "woche": sum(v["aussen"] + v["heim"] for v in verlauf[-7:]),
            "aussen_woche": sum(v["aussen"] for v in verlauf[-7:]), "heim_woche": sum(v["heim"] for v in verlauf[-7:])}


def starts(daten: dict[str, Any], tz: tzinfo | None) -> list[dict[str, Any]]:
    return [{"zeit": iso(s["zeit"], tz), "anzahl": s.get("anzahl", 0), "summe": s.get("summe", 0),
             "laengste": [list(x) for x in s.get("laengste", [])]} for s in reversed(daten["starts"])]
