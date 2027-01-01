"""Hinweise abhaken – mit denselben Zuständen wie „Zu tun“ im peBs Assistenten (gleich in den peBs-Integrationen).

Reine Logik ohne Home Assistant (testbar mit ``python -m pytest tests``):

- Zustände: offen, zu prüfen, zu klären, wartet auf Antwort, später (bis zu einem Tag) – abgeschlossen: erledigt und
  ohne Tun nichts zu tun, nein – mache ich nicht, ignoriert. Schlüssel wie im Assistenten (``hat_sich_erledigt`` heißt
  in der Anzeige „nichts zu tun“, ``abgelehnt`` „nein – mache ich nicht“).
- Antworten stehen je Hinweis-Kennung im Speicher der Integration (``daten["antworten"]``).
- Besonderheit hier: „erledigt“ und „nichts zu tun“ gelten für das, was bis dahin im Log stand. Tritt dasselbe danach
  wieder auf (so oft, wie die Regel verlangt), kommt der Hinweis zurück – mit „wieder da“. „Ignoriert“ und „nein –
  mache ich nicht“ bleiben abgeschlossen, egal wie oft es wieder auftritt.
"""

from __future__ import annotations

import hashlib
from datetime import date, timedelta
from typing import Any

STATUS = ("offen", "zu_pruefen", "zu_klaeren", "wartet", "erledigt", "hat_sich_erledigt", "abgelehnt", "ignoriert", "falsch")
ABSCHLUSS = ("erledigt", "hat_sich_erledigt", "abgelehnt", "ignoriert", "falsch")
OHNE_TUN = ("hat_sich_erledigt", "abgelehnt", "ignoriert", "falsch")
# Nur diese Abschlüsse lassen einen Hinweis wiederkommen, wenn die Sache erneut auftritt
KOMMT_WIEDER = ("erledigt", "hat_sich_erledigt")
STATUS_TEXT = {
    "offen": "offen", "zu_pruefen": "zu prüfen", "zu_klaeren": "zu klären", "wartet": "wartet auf Antwort",
    "spaeter": "später", "erledigt": "erledigt", "hat_sich_erledigt": "nichts zu tun",
    "abgelehnt": "nein – mache ich nicht", "ignoriert": "ignoriert", "falsch": "stimmt nicht",
}
# andere Schreibweisen (Dienst von Hand, ältere Karten, Claude)
ALIAS = {"stimmt_nicht": "falsch", "nichts_zu_tun": "hat_sich_erledigt", "nein": "abgelehnt", "ignorieren": "ignoriert",
         "wieder_offen": "offen", "zuruecksetzen": "offen", "pruefen": "zu_pruefen", "klaeren": "zu_klaeren"}
SPAETER_MAX_TAGE = 730
# Stand im peBs-Verbund (offen | erledigt | ignoriert | spaeter)
VERBUND = {"erledigt": "erledigt", "hat_sich_erledigt": "erledigt", "abgelehnt": "ignoriert", "ignoriert": "ignoriert", "falsch": "ignoriert",
           "spaeter": "spaeter"}
# Antworten zu Hinweisen, die es nicht mehr gibt, so lange behalten
VERGESSEN_TAGE = 120
ANTWORTEN_MAX = 600
# So viele Hinweise auf einmal (Dienst hinweise_antwort: „Alle als erledigt“, Auswahl in der Karte)
MEHRERE_MAX = 500


def zentrale_id(hid: str) -> str:
    """Kennung eines Hinweises für die Zentrale im peBs Assistenten (kurz, nur ASCII)."""
    return "lg" + hashlib.sha1(f"pebs_logs_auswertung|{hid}".encode()).hexdigest()[:14]  # noqa: S324


def _d(iso: Any) -> date | None:
    try:
        return date.fromisoformat(str(iso)[:10]) if iso else None
    except ValueError:
        return None

# ---------------------------------------------------------------- „stimmt nicht“ und eigene Antworten
#
# - „stimmt nicht“ (``falsch``): Der Hinweis war falsch. Abgeschlossen ohne Tun; im peBs-Verbund zählt er als ignoriert.
# - Eigene Antwort: freier Text statt eines Zustands, im Dienst als ``eigen:<Text>``. ``deuten`` liest daraus einen
#   Zustand; gelingt das nicht, steht der Hinweis auf „zu klären“. Der Text bleibt an der Antwort (Feld ``eigen``).
#   Gleich in allen peBs-Integrationen mit dieser Datei (Vorlage: peBs Hausanalyse Live 1.28.0).
EIGEN = "eigen:"
EIGEN_MAX = 60
EIGEN_SPAETER_TAGE = 30
# Reihenfolge zählt: „war gar nicht so“ vor „nicht“, „mache ich nicht“ vor „mache“
DEUTUNG: tuple[tuple[str, str], ...] = (
    ("falsch", r"stimmt\s+(so\s+)?nicht|falsch|fehlalarm|fehlmeldung|irrtum|unsinn|quatsch|war\s+(gar\s+|ja\s+)?nicht\s+so"
               r"|gar\s+nicht\s+(so|wahr)|trifft\s+nicht\s+zu|gibt\s+es\s+nicht"),
    ("abgelehnt", r"(mache|mach|will|möchte)\s+ich\s+nicht|kommt\s+nicht\s+in\s*frage|\bnein\b"),
    ("ignoriert", r"ignor|egal|interessiert\s+(mich\s+)?nicht|nicht\s+wichtig|unwichtig"),
    ("spaeter", r"später|spaeter|morgen|nächste\s+woche|irgendwann|keine\s+zeit"),
    ("wartet", r"\bwarte|angefragt|bestellt|unterwegs|beantragt|termin\s+(ist\s+)?(gemacht|vereinbart)"),
    ("zu_klaeren", r"klär|klaer|nachfragen|\bfrage\b|weiß\s+(ich\s+)?nicht|unklar"),
    ("zu_pruefen", r"prüf|pruef|schau|nachsehen|kontrollier|beobacht"),
    ("erledigt", r"erledigt|gemacht|behoben|bezahlt|überwiesen|gekündigt|getauscht|gewechselt|umgestellt|geändert|geaendert|\bfertig\b"),
    ("hat_sich_erledigt", r"gewollt|absicht|passt(\s+so)?|in\s+ordnung|\bok\b|okay|nichts\s+zu\s+tun|so\s+richtig|bleibt\s+so|normal"),
)


def eigen_text(status: Any) -> str:
    """Der Text einer eigenen Antwort (``eigen:<Text>``), sonst „“."""
    s = str(status or "").strip()
    return " ".join(s[len(EIGEN):].split())[:EIGEN_MAX] if s.lower().startswith(EIGEN) else ""


GELERNT: dict[str, str] = {}  # eigene Antwort (klein) → Zustand: was du unter „Zu entscheiden“ gesagt hast (lernen.py)


def deuten(text: Any) -> str:
    """Eigene Antwort → Zustand oder „“, wenn der Text nichts davon erkennen lässt."""
    import re

    t = " ".join(str(text or "").split()).casefold()
    if not t:
        return ""
    if t[:EIGEN_MAX] in GELERNT:
        return GELERNT[t[:EIGEN_MAX]]
    for bedeutung, muster in DEUTUNG:
        if re.search(muster, t):
            return bedeutung
    return ""


def eigen_spaeter(status: Any, spaeter: Any, heute: str) -> Any:
    """Tag für „später“ aus einer eigenen Antwort ohne Tag: in EIGEN_SPAETER_TAGE Tagen."""
    if spaeter or not eigen_text(status):
        return spaeter
    h = _d(heute) or date.today()
    return (h + timedelta(days=EIGEN_SPAETER_TAGE)).isoformat()


def status_sauber(status: Any) -> str:
    if eigen_text(status):  # eigene Antwort: gedeutet, sonst „zu klären“
        return deuten(eigen_text(status)) or "zu_klaeren"
    s = str(status or "").strip().lower()
    s = ALIAS.get(s, s)
    if s != "spaeter" and s not in STATUS:
        raise ValueError(f"Unbekannter Zustand „{status}“.")
    return s


def spaeter_sauber(wert: Any, heute: str) -> str:
    """Tag für „später“: ab morgen, höchstens SPAETER_MAX_TAGE voraus."""
    tag, h = _d(wert), _d(heute)
    if not tag or not h:
        raise ValueError("Für „später“ einen Tag angeben (JJJJ-MM-TT).")
    if tag <= h:
        raise ValueError("„Später“ geht ab morgen.")
    if tag > h + timedelta(days=SPAETER_MAX_TAGE):
        raise ValueError(f"„Später“ höchstens {SPAETER_MAX_TAGE} Tage voraus.")
    return tag.isoformat()


def antwort_neu(status: Any, spaeter: Any, heute: str, zeit: str, von: str = "hand") -> dict[str, Any] | None:
    """Neue Antwort aus dem Dienst. None = wieder offen (die gespeicherte Antwort fällt weg)."""
    s = status_sauber(status)
    if s == "offen":
        return None
    a: dict[str, Any] = {"status": s, "zeit": zeit, "von": von}
    if eigen_text(status):
        a["eigen"] = eigen_text(status)
    if s == "spaeter":
        a["status"] = "offen"
        a["spaeter"] = spaeter_sauber(eigen_spaeter(status, spaeter, heute), heute)
    return a


def mehrere(antworten: dict[str, dict[str, Any]], eintraege: list[dict[str, Any]], bekannt: set[str], heute: str,
            zeit: str) -> tuple[list[dict[str, Any]], list[str]]:
    """Mehrere Hinweise auf einmal setzen (ab 1.8.0). eintraege: [{id, status, spaeter}] – je Hinweis ein eigener
    Zustand, damit „Rückgängig“ jeden wieder dorthin stellt, wo er war. Erst wird alles geprüft: Ist ein Zustand
    falsch, ändert sich nichts (ValueError). Hinweise, die es nicht mehr gibt, und solche, die schon so stehen, werden
    übersprungen. Antwort: (geändert [{id, status, spaeter, vorher, alt}], fehlen [id]) – alt ist die Antwort davor."""
    plan: list[tuple[str, dict[str, Any] | None]] = []
    fehlen: list[str] = []
    schon: set[str] = set()
    for e in eintraege[:MEHRERE_MAX]:
        hid = str((e or {}).get("id") or "").strip()
        if not hid or hid in schon:
            continue
        schon.add(hid)
        neu = antwort_neu(e.get("status"), e.get("spaeter"), heute, zeit)
        if hid not in bekannt:
            fehlen.append(hid)
            continue
        plan.append((hid, neu))
    aus: list[dict[str, Any]] = []
    for hid, neu in plan:
        alt = antworten.get(hid)
        vor, nach = stand(alt, heute), stand(neu, heute)
        if (vor["status"], vor.get("spaeter", "")) == (nach["status"], nach.get("spaeter", "")):
            continue
        if neu is None:
            antworten.pop(hid, None)
        else:
            antworten[hid] = {**neu, "gesehen": heute}
        aus.append({"id": hid, "status": nach["status"], "spaeter": nach.get("spaeter", ""),
                    "vorher": {"status": vor["status"], "spaeter": vor.get("spaeter", "")}, "alt": alt})
    return aus, fehlen


def stand(antwort: dict[str, Any] | None, heute: str) -> dict[str, Any]:
    """Was die Karte zu einem Hinweis zeigt: status (mit „spaeter“, solange zurückgestellt), offen (steht unter den
    Hinweisen), zu (abgeschlossen), spaeter (Tag), wieder (zurückgestellt gewesen, der Tag ist da), zeit, von, notiz."""
    a = antwort if isinstance(antwort, dict) else {}
    s = a.get("status") if a.get("status") in STATUS else "offen"
    tag = str(a.get("spaeter") or "")
    aus: dict[str, Any] = {"status": s, "offen": s not in ABSCHLUSS, "zu": s in ABSCHLUSS}
    if tag and s not in ABSCHLUSS:
        if tag > heute:
            aus.update(status="spaeter", offen=False, spaeter=tag)
        else:
            aus["wieder"] = tag
    for f in ("zeit", "von", "notiz", "auftrag", "eigen"):
        if a.get(f):
            aus[f] = a[f]
    return aus


def verbund_status(antwort: dict[str, Any] | None, heute: str) -> str:
    """Stand für den peBs-Verbund: offen | erledigt | ignoriert | spaeter."""
    return VERBUND.get(stand(antwort, heute)["status"], "offen")


def anwenden(liste: list[dict[str, Any]], antworten: dict[str, dict[str, Any]], heute: str) -> int:
    """Antworten an die Hinweise hängen; merkt sich, wann ein Hinweis zuletzt da war. Antwort: Zahl der offenen."""
    for h in liste:
        a = antworten.get(str(h.get("id") or ""))
        if isinstance(a, dict) and a.get("gesehen") != heute:
            a["gesehen"] = heute
        h["antwort"] = stand(a, heute)
    return sum(1 for h in liste if (h.get("antwort") or {}).get("offen", True))


def aufraeumen(antworten: dict[str, dict[str, Any]], heute: str) -> int:
    """Antworten zu Hinweisen, die lange nicht mehr da waren, vergessen; höchstens ANTWORTEN_MAX behalten."""
    h = _d(heute)
    weg = 0
    if h:
        grenze = (h - timedelta(days=VERGESSEN_TAGE)).isoformat()
        for k in [k for k, a in antworten.items() if str((a or {}).get("gesehen") or (a or {}).get("zeit") or "")[:10]
                  < grenze]:
            antworten.pop(k)
            weg += 1
    if len(antworten) > ANTWORTEN_MAX:
        alt = sorted(antworten, key=lambda k: str(antworten[k].get("gesehen") or antworten[k].get("zeit") or ""))
        for k in alt[:len(antworten) - ANTWORTEN_MAX]:
            antworten.pop(k)
            weg += 1
    return weg


def wg_schluessel(quelle: str, eintrag_id: str) -> str:
    """Schlüssel eines Eintrags wie PebsWeitergeben.schluessel in der Karte (FNV-1a über UTF-16, Basis 36) – daran
    hängen Claude-Fragen und Aufgaben („Als Aufgabe“) eines Hinweises."""
    h = 0x811C9DC5
    roh = f"{quelle}|{eintrag_id}".encode("utf-16-le")
    for i in range(0, len(roh), 2):
        h ^= roh[i] | (roh[i + 1] << 8)
        h = (h * 0x01000193) & 0xFFFFFFFF
    ziffern = "0123456789abcdefghijklmnopqrstuvwxyz"
    aus = ""
    while True:
        h, r = divmod(h, 36)
        aus = ziffern[r] + aus
        if not h:
            return f"w{aus}"
