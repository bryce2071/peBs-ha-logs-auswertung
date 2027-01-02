"""Aus Antworten lernen, nach unklaren fragen (gleich in allen peBs-Integrationen mit ``lernen.py``)."""

import asyncio

from pebs_logs_auswertung import hinweise as hs
from pebs_logs_auswertung import lernen as L

D1, D2 = "2027-01-01T10:00:00+01:00", "2027-02-01T10:00:00+01:00"


class Bus:
    def __init__(self):
        self.gesendet, self.hoerer = [], []

    def async_listen(self, _art, rueckruf):
        self.hoerer.append(rueckruf)
        return lambda: None

    def async_fire(self, art, daten):
        self.gesendet.append((art, daten))


class Karte:
    """Kleinste Integration: Antworten, Hinweise, Lernen."""

    def __init__(self):
        self.hass = type("H", (), {"bus": Bus()})()
        self.daten = {"antworten": {}, "lernen": L.leer()}
        self.liste = []
        self.zeit = D1
        self.lernen = L.Lernen(self.hass, "probe", "Probe", lambda: self.daten, self.antwort, lambda: None,
                               stufen={"schwere": {"mittel": "info"}})
        self.lernen.start()

    def rechnen(self, *hinweise):
        self.liste = [dict(h) for h in hinweise] or self.liste
        for h in self.liste:
            a = self.daten["antworten"].get(h["id"])
            h["antwort"] = hs.stand(a, "2027-02-02") if a else None
        self.lernen.anwenden(self.liste)
        return self.liste

    @L.lernend
    async def antwort(self, hid, wert, notiz=None):
        neu = hs.antwort_neu(wert, hs.eigen_spaeter(wert, None, "2027-02-02"), "2027-02-02", self.zeit)
        self.daten["antworten"].pop(hid, None)
        if neu:
            self.daten["antworten"][hid] = {**neu, **({"notiz": notiz} if notiz else {})}
        self.rechnen()
        return {"ok": True, "text": "Gespeichert."}


def lauf(x):
    return asyncio.run(x)


def test_lernt_aus_antworten_und_stuft_zurueck():
    k = Karte()
    k.rechnen({"id": "mehr:2026-11:essen", "titel": "Mehr als sonst: Essen", "schwere": "mittel"})
    lauf(k.antwort("mehr:2026-11:essen", "falsch", "war eine Feier"))
    assert not k.liste[0].get("wissen")  # die gültige Antwort steht schon am Hinweis
    k.zeit = D2
    h = k.rechnen({"id": "mehr:2026-12:essen", "titel": "Mehr als sonst: Essen", "schwere": "mittel"})[0]
    assert h["wissen"]["anzahl"] == 1 and "war eine Feier" in h["wissen"]["satz"] and h["schwere"] == "mittel"
    lauf(k.antwort("mehr:2026-12:essen", "falsch"))
    neu = {"id": "mehr:2027-01:essen", "titel": "Mehr als sonst: Essen", "schwere": "mittel"}
    h = k.rechnen(neu, {**neu, "id": "mehr:2027-02:essen", "schwere": "hoch"}, {"id": "x", "titel": "Ganz etwas anderes", "schwere": "mittel"})
    assert h[0]["schwere"] == "info" and h[0]["wissen"]["zurueckgestuft"] and "nur noch als Info" in h[0]["wissen"]["satz"]
    assert h[1]["schwere"] == "hoch" and h[2]["schwere"] == "mittel" and "wissen" not in h[2]
    k.rechnen()  # noch einmal anwenden ändert nichts
    assert k.liste[0]["schwere"] == "info" and k.liste[0]["stufe_vorher"] == {"schwere": "mittel"}


def test_zuruecknehmen_und_notiz():
    k = Karte()
    k.rechnen({"id": "a", "titel": "Rechnung fehlt noch", "schwere": "mittel"})
    lauf(k.antwort("a", "falsch"))
    lauf(k.antwort("a", "offen"))
    assert k.daten["lernen"]["wissen"] == []
    lauf(k.antwort("a", "erledigt", "liegt im Ordner"))
    k.daten["antworten"].clear()
    assert "liegt im Ordner" in k.rechnen()[0]["wissen"]["satz"]
    k.daten["antworten"]["a"] = {"status": "erledigt", "von": "claude", "notiz": "abgehakt", "zeit": D2}
    k.rechnen()
    assert len(k.daten["lernen"]["wissen"]) == 1  # was Claude abhakt, ist keine Antwort des Nutzers


def test_unklare_antwort_wird_gefragt_und_gelernt():
    k = Karte()
    k.rechnen({"id": "a", "titel": "Rechnung fehlt noch", "schwere": "mittel"})
    assert k.lernen.gruppen([]) == []
    r = lauf(k.antwort("a", "eigen:Blaue Mappe"))
    assert "kenne ich noch nicht" in r["text"] and k.daten["antworten"]["a"]["status"] == "zu_klaeren"
    g = k.lernen.gruppen([{"key": "h", "eintraege": []}])[-1]
    assert g["key"] == L.GRUPPE and "Blaue Mappe" in g["eintraege"][0]["titel"] and "Rechnung" in g["eintraege"][0]["hinweis"]
    assert g["eintraege"][0]["details"][0]["titel"] == "Rechnung fehlt noch"  # worum es ging, steht dabei
    assert not lauf(k.lernen.entscheiden("antwort:blaue mappe", "quatsch"))["ok"]
    r = lauf(k.lernen.entscheiden("antwort:blaue mappe", "erledigt"))
    assert r["ok"] and "1 Eintrag" in r["text"] and k.daten["antworten"]["a"]["status"] == "erledigt"
    assert k.hass.bus.gesendet == [(L.EREIGNIS, {"text": "Blaue Mappe", "bedeutung": "erledigt", "von": "probe"})]
    assert k.lernen.gruppen([]) == [] and not lauf(k.lernen.entscheiden("antwort:blaue mappe", "erledigt"))["ok"]
    assert "verstanden als „erledigt“" in lauf(k.antwort("a", "eigen:blaue  mappe"))["text"]
    hs.GELERNT.clear()
    k.lernen.start()  # nach einem Neustart weiter bekannt
    assert hs.deuten("Blaue Mappe") == "erledigt"
    hs.GELERNT.clear()


def test_bedeutung_aus_einer_anderen_integration():
    k = Karte()
    k.rechnen({"id": "a", "titel": "Rechnung fehlt noch", "schwere": "mittel"})
    lauf(k.antwort("a", "eigen:rote Mappe"))
    lauf(k.hass.bus.hoerer[0](type("E", (), {"data": {"text": "Rote Mappe", "bedeutung": "falsch", "von": "andere"}})()))
    assert k.daten["antworten"]["a"]["status"] == "falsch" and not k.hass.bus.gesendet and k.lernen.unklare() == []
    hs.GELERNT.clear()


def test_wissen_ist_begrenzt_und_spuren():
    lern = L.leer()
    for i in range(L.WISSEN_MAX + 5):
        L.merken(lern, {"id": f"h{i}", "titel": "t"}, {"status": "falsch", "zeit": D1})
    assert len(lern["wissen"]) == L.WISSEN_MAX
    assert L.spur("zz:2026:erreicht") == L.spur("zz:2027:erreicht") and L.spur("v20261") == "v20261"
    assert L.titel_spur("Kurz 12") == "" and L.titel_spur("Abbuchung 12,50 € doppelt") == "abbuchung doppelt"
