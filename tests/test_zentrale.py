"""Neustart-Zentrale: Wünsche sammeln, Hindernisse, Prüfung danach, wann Claude gefragt wird."""

from pebs_logs_auswertung import zentrale

T = 1_800_000_000.0


def leer():
    return zentrale.ergaenzen({})


def test_wunsch_je_chat_ein_eintrag():
    z = leer()
    assert zentrale.wuenschen(z, "Chat A", "Integration 1.2.0", T)["neu"]
    assert not zentrale.wuenschen(z, "chat a", "integration 1.2.0", T + 1)["neu"]
    zentrale.wuenschen(z, "Chat A", "Integration 1.3.0", T + 2)
    zentrale.wuenschen(z, "Chat B", "Karte", T + 3)
    assert [(w["chat"], len(w["was"])) for w in z["wuensche"]] == [("Chat A", 2), ("Chat B", 1)]
    assert not zentrale.wuenschen(z, "", "x", T)["ok"] and not zentrale.wuenschen(z, "C", " ", T)["ok"]
    assert zentrale.zurueckziehen(z, "CHAT A") and len(z["wuensche"]) == 1


def test_arbeit_sperrt_und_laeuft_ab():
    z = leer()
    zentrale.arbeiten(z, "Chat A", "installiert gerade", 10, T)
    (h,) = zentrale.hindernisse(z, T, False, [])
    assert h["art"] == "arbeit" and not h["fest"]
    assert zentrale.hindernisse(z, T + 601, False, []) == []
    zentrale.aufraeumen(z, T + 601)
    assert z["arbeit"] == []
    zentrale.arbeiten(z, "Chat A", "", 999, T)
    assert z["arbeit"][0]["bis"] == T + zentrale.ARBEIT_MAX * 60
    zentrale.wuenschen(z, "Chat A", "fertig installiert", T)  # der Wunsch beendet „arbeite noch“
    assert z["arbeit"] == []


def test_update_und_backup_sind_fest():
    h = zentrale.hindernisse(leer(), T, True, ["Beispiel-App"])
    assert [x["art"] for x in h] == ["backup", "update"] and all(x["fest"] for x in h)


def test_nach_start_erledigt_und_fehlende():
    z = leer()
    zentrale.wuenschen(z, "Vorher", "a", T)
    zentrale.wuenschen(z, "Danach", "b", T + 100)
    z["geladen"] = {"1": "Eins", "2": "Zwei", "3": "Ausgeschaltet"}
    r = zentrale.nach_start(z, T + 50, T + 60, {"1": "loaded", "2": "setup_retry", "4": "setup_error"})
    assert [w["chat"] for w in r["erledigt"]] == ["Vorher"] and [w["chat"] for w in z["wuensche"]] == ["Danach"]
    assert r["nicht_da"] == [{"name": "Zwei", "stand": "setup_retry"}]


def test_nur_auffaelliges_und_nicht_doppelt():
    z = leer()
    assert zentrale.auffaelliges({"art": "neustart", "langsam": False}, [], []) == []
    a = zentrale.auffaelliges({"langsam": True, "analyse": {"kurz": "Gewartet auf X, 40 Sekunden"}}, [], [])
    b = zentrale.auffaelliges({"langsam": True, "analyse": {"kurz": "Gewartet auf X, 55 Sekunden"}}, [], [])
    assert zentrale.spur(a) == zentrale.spur(b)
    assert zentrale.fragen_erlaubt(z, zentrale.spur(a), T)
    z["gefragt"].append({"zeit": T, "spur": zentrale.spur(a)})
    assert not zentrale.fragen_erlaubt(z, zentrale.spur(b), T + 60)
    z["gefragt"] += [{"zeit": T, "spur": "x"}, {"zeit": T, "spur": "y"}]
    assert not zentrale.fragen_erlaubt(z, "neu", T + 60) and zentrale.fragen_erlaubt(z, "neu", T + 90000)


def test_kontext_passt_in_die_frage():
    lauf = {"zeit": "2026-01-02T03:04:05+01:00", "dauer": 400, "normal": {"dauer": 200}, "art": "neustart",
            "analyse": {"kurz": "k", "punkte": [{"titel": "t", "text": "x" * 900, "sicher": True}] * 6, "log": []}}
    text = zentrale.frage_kontext(lauf, ["Langsamer als sonst: k"], [{"chat": "A", "was": ["b"]}])
    assert len(text) <= 3500 and "belegt" in text


def test_zweite_kontrolle_nach_dem_neuladen():
    assert zentrale.kontrolle_offen({"letzter": {}}, 1000, 600) is None
    offen = {"letzter": {"geprueft": 1000, "endgueltig": False}}
    assert zentrale.kontrolle_offen(offen, 1100, 600) == 500
    assert zentrale.kontrolle_offen(offen, 1700, 600) == 30
    assert zentrale.kontrolle_offen(offen, 9000, 600) is None
    assert zentrale.kontrolle_offen({"letzter": {"geprueft": 1000, "endgueltig": True}}, 1100, 600) is None
