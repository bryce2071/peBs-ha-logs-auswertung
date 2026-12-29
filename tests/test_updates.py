"""Updates vor dem Neustart: Vorschläge, Reihenfolge, Ende mit und ohne Neustart (erfundene Beispiele)."""

from pebs_logs_auswertung import updates, zentrale

T = 1_800_000_000.0


def u(kennung, art, von="1.0.0", auf="1.0.1"):
    return updates.eintrag(f"update.{kennung}", kennung.title(), art, von, auf)


def test_art_von():
    assert updates.art_von("marketplace", "1") == "marketplace"
    assert updates.art_von("hassio", "home_assistant_core_version_latest") == "kern"
    assert updates.art_von("hassio", "home_assistant_os_version_latest") == "system"
    assert updates.art_von("hassio", "home_assistant_supervisor_version_latest") == "supervisor"
    assert updates.art_von("hassio", "core_beispiel_version_latest") == "app"
    assert updates.art_von("zha", "x") == updates.art_von("synology_dsm", "x") == ""


def test_vorschlaege():
    assert u("kern", "kern", "2026.12.4", "2026.12.5")["empfohlen"]
    gross = u("kern", "kern", "2026.12.4", "2027.1.0")
    assert not gross["empfohlen"] and "Monatsversion" in gross["hinweis"]
    assert not u("os", "system", "17.0", "17.1")["empfohlen"]
    assert u("karte", "marketplace", "v1.9.0", "v2.0.0")["hinweis"] == "Großer Versionssprung"
    assert u("karte", "marketplace", "", "abc123")["empfohlen"]


def test_reihenfolge_und_nur_ein_selbststarter():
    offen = [u("os", "system"), u("kern", "kern", "2026.12.4", "2026.12.5"), u("b", "app"), u("a", "marketplace")]
    assert [x["art"] for x in updates.auswaehlen(offen, None, True)] == ["marketplace", "app", "kern"]
    alle = updates.auswaehlen(offen, [x["id"] for x in offen], False)
    assert [x["art"] for x in alle] == ["marketplace", "app", "kern"]
    assert [x["art"] for x in updates.auswaehlen(offen, ["update.os"], False)] == ["system"]
    assert updates.auswaehlen(offen, [], False) == []


def test_ende_ohne_neustart_erinnert():
    z = zentrale.ergaenzen({})
    a = updates.auftrag_neu(z, [u("a", "marketplace"), u("b", "app"), u("c", "marketplace")], False, T)
    a["updates"][0]["stand"] = a["updates"][1]["stand"] = "fertig"
    a["updates"][2]["stand"] = "laeuft"
    assert updates.aktiv(z)
    assert updates.ohne_neustart(z, "abgebrochen", "x") == ["A 1.0.1"]  # Apps brauchen keinen Neustart
    assert not updates.aktiv(z) and a["updates"][2]["stand"] == "offen"
    assert updates.abschliessen(z, {}) == [] and z["auftrag"]


def test_ergebnis_nach_dem_neustart():
    for version, stand in (("2026.12.5", "fertig"), ("2026.12.4", "fehler")):
        z = zentrale.ergaenzen({})
        a = updates.auftrag_neu(z, [u("kern", "kern", "2026.12.4", "2026.12.5")], False, T)
        a["phase"], a["updates"][0]["stand"] = "letztes", "laeuft"
        assert updates.abschliessen(z, {"update.kern": version})[0]["stand"] == stand
        assert z["auftrag"] == {}
