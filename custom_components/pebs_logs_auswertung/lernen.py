"""Aus Antworten lernen und bei unverstandenen nachfragen (gleich in allen peBs-Integrationen mit ``hinweise.py``).

Wunsch des Nutzers (1.1.2027): Die Karten sollen aus jeder Antwort lernen, und was eine eigene Antwort bedeutet, soll der
Persönliche Assistent fragen, wenn die Integration sie nicht versteht. Vorlage: peBs Hausanalyse Live 1.28.0/1.30.0.

- Wissen: Jede Antwort von Hand mit „stimmt nicht“, mit Notiz oder mit eigenem Text bleibt gespeichert, auch wenn es den
  Hinweis nicht mehr gibt (höchstens ``WISSEN_MAX``). Kommt dieselbe Sache wieder, steht am Hinweis, was damals
  geantwortet wurde (``wissen``). Dieselbe Sache = gleiche Kennung ohne Datum darin oder gleicher Titel ohne Zahlen.
- Ab ``ZURUECK_AB``-mal „stimmt nicht“ zur selben Sache wird ein mittlerer Hinweis zur Info; wichtige bleiben wichtig.
- Bedeutungen: Versteht ``hinweise.deuten`` eine eigene Antwort nicht, steht der Hinweis auf „zu klären“, und unter „Zu
  entscheiden“ fragt die Gruppe „antworten“ nach der Bedeutung. Die gilt danach für alle gleichen Antworten, und das
  Ereignis ``pebs_antwort_bedeutung`` gibt sie an die anderen peBs-Integrationen weiter – jede Frage nur einmal.

Speicher: ``daten["lernen"]`` = {"wissen": [...], "eigene": {Schlüssel: {text, bedeutung, zeit}}}. Die Klasse braucht von
Home Assistant nur den Ereignis-Bus (testbar mit ``python -m pytest tests``).
"""

from __future__ import annotations

import functools
import re
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any

from . import hinweise as hs

EREIGNIS = "pebs_antwort_bedeutung"
GRUPPE = "antworten"
WISSEN_MAX = 300
EIGENE_MAX = 200
ZURUECK_AB = 2
BEDEUTUNGEN = ("falsch", "erledigt", "hat_sich_erledigt", "abgelehnt", "ignoriert", "zu_pruefen", "zu_klaeren", "wartet",
               "spaeter")


def leer() -> dict[str, Any]:
    return {"wissen": [], "eigene": {}}


def schluessel(text: Any) -> str:
    return " ".join(str(text or "").split())[:hs.EIGEN_MAX].casefold()


def spur(kennung: Any) -> str:
    """Kennung ohne Datum und Jahr – „mehr:2026-11:essen“ und „mehr:2026-12:essen“ sind dieselbe Sache."""
    return re.sub(r"(?<!\d)(19|20)\d\d(-\d\d){0,2}(?!\d)", "#", str(kennung or ""))


def titel_spur(titel: Any) -> str:
    """Titel ohne Zahlen; zu kurze sagen nichts."""
    t = " ".join(re.sub(r"[\d.,%€()]+", " ", str(titel or "")).split()).casefold()
    return t if len(t) >= 10 else ""


def merkbar(a: dict[str, Any] | None) -> bool:
    """Antworten von Hand, aus denen sich etwas lernen lässt – nicht, was Claude oder der Verbund gesetzt hat."""
    a = a or {}
    return (a.get("von") or "hand") == "hand" and bool(
        a.get("status") == "falsch" or a.get("eigen") or str(a.get("notiz") or "").strip())


def unklar(text: Any) -> bool:
    return bool(schluessel(text)) and not hs.deuten(text)


def merken(lern: dict[str, Any], h: dict[str, Any], a: dict[str, Any]) -> None:
    """Antwort a auf den Hinweis h festhalten (gleiche Kennung und Zeit: auffrischen)."""
    wissen = lern["wissen"]
    hid, zeit = str(h.get("id") or ""), str(a.get("zeit") or "")
    w = {"id": hid, "zeit": zeit, "status": a.get("status") or "offen", "titel": str(h.get("titel") or "")[:200],
         "notiz": str(a.get("notiz") or "")[:600], "eigen": str(a.get("eigen") or "")}
    for i in range(len(wissen) - 1, -1, -1):
        if wissen[i].get("id") == hid and wissen[i].get("zeit") == zeit:
            wissen[i] = w
            return
    wissen.append(w)
    del wissen[:-WISSEN_MAX]


def zurueck(lern: dict[str, Any], hid: str, zeit: Any) -> None:
    """Die Antwort wird gerade ersetzt oder zurückgenommen: ihren Eintrag entfernen, ältere bleiben."""
    lern["wissen"][:] = [w for w in lern["wissen"] if w.get("id") != hid or w.get("zeit") != str(zeit or "")]


def index(lern: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    aus: dict[str, list[dict[str, Any]]] = {}
    for w in lern["wissen"]:
        for k in {f"i|{spur(w.get('id'))}", f"t|{titel_spur(w.get('titel'))}"} - {"t|"}:
            aus.setdefault(k, []).append(w)
    return aus


def zu(idx: dict[str, list[dict[str, Any]]], h: dict[str, Any], jetzt_zeit: Any = "") -> dict[str, Any] | None:
    """Was früher zu dieser Sache geantwortet wurde – ohne die gerade gültige Antwort, die steht schon am Hinweis."""
    hid, aus, schon = str(h.get("id") or ""), [], set()
    eigen = f"i|{spur(hid)}"
    for k in (eigen, f"t|{titel_spur(h.get('titel'))}"):
        for w in idx.get(k) or []:
            if id(w) in schon or (w.get("id") == hid and w.get("zeit") == str(jetzt_zeit or "")):
                continue
            schon.add(id(w))
            aus.append(w)
    if not aus:
        return None
    aus.sort(key=lambda w: str(w.get("zeit") or ""))
    # gezählt wird „stimmt nicht“ nur bei derselben Kennung – ein gleicher Titel kann auch eine andere Sache meinen
    falsch = [w for w in aus if w.get("status") == "falsch" and f"i|{spur(w.get('id'))}" == eigen]
    andere = [w for w in aus if w not in falsch]
    return {"anzahl": len(falsch), "zuletzt": falsch[-1]["zeit"] if falsch else "",
            "notiz": (falsch[-1].get("notiz") or falsch[-1].get("eigen") or "") if falsch else "",
            "antworten": [{"zeit": w.get("zeit") or "", "name": hs.STATUS_TEXT.get(w.get("status"), w.get("status")),
                           "notiz": w.get("notiz") or w.get("eigen") or ""} for w in andere[-3:]]}


def _tag(iso: Any) -> str:
    t = str(iso or "")[:10].split("-")
    return f"{t[2]}.{t[1]}.{t[0]}" if len(t) == 3 else ""


def satz(w: dict[str, Any] | None) -> str:
    """Das Wissen zu einem Hinweis in Worten (Karte, Assistent, Claude)."""
    if not w:
        return ""
    teile = []
    if w.get("anzahl"):
        teile.append(f"Diese Meldung hast du schon {'einmal' if w['anzahl'] == 1 else str(w['anzahl']) + '-mal'} mit „stimmt "
                     f"nicht“ beantwortet" + (f" (zuletzt {_tag(w['zuletzt'])})" if _tag(w.get("zuletzt")) else "")
                     + (f": „{w['notiz']}“" if w.get("notiz") else "") + "."
                     + (" Sie steht deshalb nur noch als Info da." if w.get("zurueckgestuft") else ""))
    if w.get("antworten"):
        teile.append("Früher dazu geantwortet: " + "; ".join(
            " ".join(x for x in (_tag(a["zeit"]), a["name"], f"– „{a['notiz']}“" if a.get("notiz") else "") if x)
            for a in w["antworten"]) + ".")
    return " ".join(teile)


class Lernen:
    """Hängt an der Hauptklasse der Integration. ``daten``: deren Speicher (Schlüssel „lernen“), ``beantworten(id, wert)``:
    derselbe Weg wie aus der Karte, ``betroffen(schluessel)``: Kennungen der Antworten mit diesem eigenen Text,
    ``fertig()``: speichern und die Karten benachrichtigen."""

    def __init__(self, hass: Any, domain: str, name: str, daten: Callable[[], dict[str, Any]],
                 beantworten: Callable[[str, str], Awaitable[Any]], fertig: Callable[[], Any],
                 betroffen: Callable[[str], list[str]] | None = None, stufen: dict[str, dict[str, str]] | None = None) -> None:
        self.hass, self.domain, self.name = hass, domain, name
        self._daten, self._beantworten, self._fertig, self._betroffen = daten, beantworten, fertig, betroffen
        self._idx: dict[str, list[dict[str, Any]]] | None = None
        self.stufen = stufen or {}  # Feld → {mittlere Stufe: Info-Stufe}

    @property
    def lern(self) -> dict[str, Any]:
        d = self._daten().setdefault("lernen", leer())
        for k, v in leer().items():
            if not isinstance(d.get(k), type(v)):
                d[k] = v
        return d

    def start(self) -> Callable[[], None]:
        """Nach dem Laden: gelernte Bedeutungen übernehmen und auf die der anderen Integrationen hören."""
        hs.GELERNT.clear()
        hs.GELERNT.update({k: e["bedeutung"] for k, e in self.lern["eigene"].items() if e.get("bedeutung") in BEDEUTUNGEN})
        return self.hass.bus.async_listen(EREIGNIS, self._von_anderen)

    async def _von_anderen(self, ereignis: Any) -> None:
        d = ereignis.data
        if d.get("von") != self.domain and d.get("bedeutung") in BEDEUTUNGEN and schluessel(d.get("text")):
            await self._setzen(str(d["text"]), d["bedeutung"])

    def zurueck(self, hid: str, alt: dict[str, Any] | None) -> None:
        if alt:
            zurueck(self.lern, str(hid), alt.get("zeit"))

    def antwort_merken(self, hid: str, titel: str, a: dict[str, Any] | None) -> None:
        """Ohne Hinweis-Liste (Aufgaben im peBs Assistenten): die Antwort auf hid ersetzt die bisherige."""
        lern = self.lern
        lern["wissen"][:] = [w for w in lern["wissen"] if w.get("id") != hid]
        if merkbar(a):
            merken(lern, {"id": hid, "titel": titel}, a or {})
        self._idx = None

    def frueher(self, hid: str, titel: str, zeit: Any = "") -> dict[str, Any] | None:
        """``wissen`` zu einem einzelnen Eintrag – der Index wird gemerkt, bis sich etwas ändert."""
        if self._idx is None:
            self._idx = index(self.lern)
        w = zu(self._idx, {"id": hid, "titel": titel}, zeit)
        return {**w, "satz": satz(w)} if w else None

    def anwenden(self, liste: list[dict[str, Any]]) -> None:
        """Nach jedem Rechnen, wenn die Antworten an den Hinweisen hängen: Neues merken, Früheres dazuschreiben."""
        lern = self.lern
        for h in liste:
            if isinstance(h.get("antwort"), dict) and merkbar(h["antwort"]):
                merken(lern, h, h["antwort"])
        idx = index(lern)
        for h in liste:
            for feld, stufe in (h.pop("stufe_vorher", None) or {}).items():
                h[feld] = stufe
            w = zu(idx, h, (h.get("antwort") or {}).get("zeit"))
            h.pop("wissen", None)
            if not w:
                continue
            if w["anzahl"] >= ZURUECK_AB:
                for feld, wechsel in self.stufen.items():
                    if h.get(feld) in wechsel:
                        h["stufe_vorher"] = {feld: h[feld]}
                        h[feld] = wechsel[h[feld]]
                        w["zurueckgestuft"] = True
            w["satz"] = satz(w)
            h["wissen"] = w

    def fuer_claude(self, hoechstens: int = 20) -> dict[str, Any] | None:
        liste = self.lern["wissen"][-hoechstens:]
        return {"hinweis": "Was der Nutzer früher geantwortet hat (status falsch = die Meldung stimmte nicht; notiz und eigen = "
                           "seine Worte). Berücksichtige es: Gleiches nicht noch einmal behaupten oder vorschlagen, wenn es "
                           "danach nicht zutrifft.",
                "eintraege": [{k: v for k, v in w.items() if v and k != "id"} for w in liste]} if liste else None

    # ------------------------------------------------------------ eigene Antworten: Bedeutung

    def unklare(self) -> list[dict[str, Any]]:
        aus: dict[str, dict[str, Any]] = {}
        for w in self.lern["wissen"]:
            if unklar(w.get("eigen")):
                e = aus.setdefault(schluessel(w["eigen"]), {"text": w["eigen"], "zeit": w.get("zeit") or "", "bei": [], "belege": []})
                e["belege"].append(w)
                if w.get("titel") and w["titel"] not in e["bei"]:
                    e["bei"].append(w["titel"])
        return list(aus.values())

    def gruppen(self, gruppen: list[dict[str, Any]], liste: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
        """Für ``assistent_offen``: Früheres an die Einträge schreiben und – nur wenn nötig – die Nachfragen anhängen."""
        saetze = {str(h.get("id")): h["wissen"]["satz"] for h in liste or [] if isinstance(h.get("wissen"), dict)}
        for g in gruppen:
            for e in g.get("eintraege") or []:
                if s := saetze.get(str(e.get("id"))):
                    e["hinweis"] = "\n".join(x for x in (e.get("hinweis"), s) if x)
        texte = {str(h.get("id")): str(h.get("text") or "") for h in liste or []}
        fragen = [{
            # jede Frage bringt mit, worum es geht (Regel vom 2.1.2027): die Hinweise, bei denen so geantwortet wurde
            "details_titel": "Hier hast du so geantwortet",
            "details": [{"id": f"bei:{i}", "datum": str(w.get("zeit") or "")[:10], "titel": w.get("titel") or str(w.get("id") or ""),
                         "text": "\n".join(x for x in (texte.get(str(w.get("id")), ""),
                                                       f"Deine Notiz: {w['notiz']}" if w.get("notiz") else "") if x)}
                        for i, w in enumerate(u["belege"][-8:])],
            "id": "antwort:" + schluessel(u["text"]), "datum": u["zeit"][:10],
            "titel": f"Was bedeutet deine Antwort „{u['text']}“?", "unter": f"Neue eigene Antwort in {self.name}",
            "hinweis": "Diese Antwort lässt sich keinem Zustand zuordnen. Wähle, was sie ab jetzt bedeutet – das gilt dann "
                       "überall, wo du so antwortest, auch in den anderen peBs-Karten."
                       + (f"\nGewählt bei: {'; '.join(u['bei'])[:300]}" if u["bei"] else ""),
            "aktionen": [{"key": z, "name": hs.STATUS_TEXT[z][:1].upper() + hs.STATUS_TEXT[z][1:], "icon": "mdi:tag-outline",
                          **({"haupt": True} if z == "erledigt" else {})} for z in BEDEUTUNGEN],
        } for u in self.unklare()]
        if fragen:
            gruppen = [*gruppen, {
                "key": GRUPPE, "titel": f"{self.name}: Was bedeutet deine Antwort?", "icon": "mdi:tag-plus-outline",
                "text": "Eigene Antworten, die nicht von selbst verstanden wurden. Sag einmal, was sie bedeuten – danach gelten "
                        "sie wie der gewählte Zustand.",
                "leer": "Keine unklaren Antworten.", "eintraege": fragen, "verworfen": []}]
        return gruppen

    async def entscheiden(self, eid: str, aktion: str) -> dict[str, Any]:
        """Antwort auf „Was bedeutet …?“ aus dem Assistenten."""
        u = next((x for x in self.unklare() if "antwort:" + schluessel(x["text"]) == eid), None)
        if u is None:
            return {"ok": False, "fehler": "Diese Frage ist schon beantwortet."}
        if aktion not in BEDEUTUNGEN:
            return {"ok": False, "fehler": "Bitte eine Bedeutung wählen."}
        n = await self._setzen(u["text"], aktion)
        self.hass.bus.async_fire(EREIGNIS, {"text": u["text"], "bedeutung": aktion, "von": self.domain})
        return {"ok": True, "text": f"„{u['text']}“ bedeutet jetzt „{hs.STATUS_TEXT[aktion]}“"
                                    + (f" – {n} {'Eintrag' if n == 1 else 'Einträge'} angepasst." if n else ".")}

    async def _setzen(self, text: str, bedeutung: str) -> int:
        lern, k = self.lern, schluessel(text)
        lern["eigene"].pop(k, None)  # ans Ende: die ältesten fallen zuerst weg
        lern["eigene"][k] = {"text": " ".join(text.split())[:hs.EIGEN_MAX], "bedeutung": bedeutung,
                             "zeit": datetime.now().astimezone().isoformat(timespec="seconds")}
        for alt in list(lern["eigene"])[:-EIGENE_MAX]:
            lern["eigene"].pop(alt)
            hs.GELERNT.pop(alt, None)
        hs.GELERNT[k] = bedeutung
        for w in lern["wissen"]:
            if schluessel(w.get("eigen")) == k:
                w["status"] = bedeutung
        self._idx = None
        betroffen = self._betroffen(k) if self._betroffen else [
            i for i, a in (self._daten().get("antworten") or {}).items()
            if isinstance(a, dict) and schluessel(a.get("eigen")) == k]
        n = 0
        for hid in betroffen:
            r = await self._beantworten(hid, "eigen:" + text)
            if not isinstance(r, dict) or r.get("ok", True):
                n += 1
            elif bedeutung != "spaeter" and isinstance((self._daten().get("antworten") or {}).get(hid), dict):
                self._daten()["antworten"][hid]["status"] = bedeutung  # den Hinweis gibt es gerade nicht
        erg = self._fertig()
        if hasattr(erg, "__await__"):
            await erg
        return n


def verstanden(status: Any) -> str:
    """Zusatz zur Rückmeldung nach einer eigenen Antwort."""
    t = hs.eigen_text(status)
    if not t:
        return ""
    if unklar(t):
        return (f"„{t}“ kenne ich noch nicht – steht auf „zu klären“. Was es bedeutet, fragt dich der Persönliche Assistent "
                "unter „Zu entscheiden“.")
    return f"„{t}“ verstanden als „{hs.STATUS_TEXT.get(hs.deuten(t), '')}“."


def lernend(methode: Callable[..., Awaitable[dict[str, Any]]]) -> Callable[..., Awaitable[dict[str, Any]]]:
    """Für die Antwort-Methode ``(self, id, antwort, …)``: Die bisherige Antwort wird ersetzt (ihr Wissen fällt weg, das neue
    kommt beim Rechnen dazu), und die Rückmeldung sagt, wie eine eigene Antwort verstanden wurde."""

    @functools.wraps(methode)
    async def huelle(self: Any, hid: str, antwort: str, *args: Any, **kw: Any) -> dict[str, Any]:
        wissen = self.lernen.lern["wissen"]
        vorher = list(wissen)
        if not kw.get("verbund_von"):
            self.lernen.zurueck(hid, (self.daten.get("antworten") or {}).get(hid))
        r = await methode(self, hid, antwort, *args, **kw)
        if isinstance(r, dict) and r.get("ok") is False:
            wissen[:] = vorher  # nichts gespeichert – dann auch nichts vergessen
        if isinstance(r, dict) and r.get("ok") and (t := verstanden(antwort)):
            r["text"] = t if unklar(hs.eigen_text(antwort)) else f"{t} {r.get('text') or ''}".strip()
        return r

    return huelle
