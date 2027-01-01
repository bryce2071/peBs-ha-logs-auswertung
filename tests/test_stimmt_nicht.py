"""„stimmt nicht“ und eigene Antworten (ab 1.12.0) – gleiche Regeln in allen peBs-Integrationen mit Hinweisen."""
from pebs_logs_auswertung import hinweise as hs


def test_stimmt_nicht_und_eigene_antworten():
    """„stimmt nicht“ schließt ab; eine eigene Antwort wird gedeutet, sonst steht der Hinweis auf „zu klären“."""
    heute, zeit = "2027-01-10", "2027-01-10T12:00:00+01:00"
    a = hs.antwort_neu("falsch", None, heute, zeit)
    st = hs.stand(a, heute)
    assert st["status"] == "falsch" and st["zu"] and not st["offen"]
    assert hs.verbund_status(a, heute) == "ignoriert" and hs.STATUS_TEXT["falsch"] == "stimmt nicht"
    assert hs.antwort_neu("stimmt_nicht", None, heute, zeit)["status"] == "falsch"
    a = hs.antwort_neu("eigen:Das war ein  Fehlalarm", None, heute, zeit)
    assert a["status"] == "falsch" and a["eigen"] == "Das war ein Fehlalarm"
    assert hs.stand(a, heute)["eigen"] == "Das war ein Fehlalarm"
    a = hs.antwort_neu("eigen:ist längst bezahlt", None, heute, zeit)
    assert a["status"] == "erledigt"
    a = hs.antwort_neu("eigen:Blaubeerkuchen", None, heute, zeit)
    assert a["status"] == "zu_klaeren" and hs.stand(a, heute)["offen"] and a["eigen"] == "Blaubeerkuchen"
    a = hs.antwort_neu("eigen:mache ich später", None, heute, zeit)
    assert a["status"] == "offen" and a["spaeter"] > heute and hs.stand(a, heute)["status"] == "spaeter"
    assert hs.deuten("") == "" and hs.eigen_text("erledigt") == ""
