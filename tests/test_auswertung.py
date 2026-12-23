"""Auswertung: Funde sammeln, Hinweise bilden, wieder öffnen, aufräumen, Zahlen für die Karte."""

from __future__ import annotations

import dataclasses
from datetime import UTC

import beispiele as b
from pebs_logs_auswertung import auswertung as a
from pebs_logs_auswertung import hinweise as hw
from pebs_logs_auswertung.regeln import Umfeld

TAG = 86400.0
UMFELD = Umfeld(apps={"beispiel_app": "Beispiel"})


def um(e, **neu):
    return dataclasses.replace(e, **neu)


def nimm(daten, e, n=1, zeit=None):
    return a.aufnehmen(daten, um(e, zeit=zeit) if zeit is not None else e, UMFELD, UTC, n)


def hinweise(daten, jetzt=b.T0 + 60, version="2026.12.3"):
    return {h["id"]: h for h in a.hinweise_bilden(daten, jetzt, UTC, version)}


def test_schwelle_macht_den_hinweis() -> None:
    d = a.leer()
    nimm(d, b.VERBINDUNG, 9)
    assert "verbindung:tuya_local" not in hinweise(d)
    nimm(d, b.VERBINDUNG)
    h = hinweise(d)["verbindung:tuya_local"]
    assert (h["art"], h["heute"], h["woche"], h["anzahl"]) == ("pruefen", 10, 10, 10)
    assert h["titel"] == "tuya_local ist oft nicht erreichbar"
    assert h["bereich_name"] == "Verbindungen" and h["tun"] and h["verlauf"][-1] == 10
    nimm(d, b.VERBINDUNG, 140)
    assert hinweise(d)["verbindung:tuya_local"]["art"] == "warnung"


def test_hinweis_bleibt_und_verschwindet_nach_ruhe() -> None:
    d = a.leer()
    nimm(d, b.VERBINDUNG, 12)
    spaeter = b.T0 + 5 * TAG  # nicht mehr im Fenster (1 Tag), aber noch keine 14 Tage Ruhe
    assert "verbindung:tuya_local" in hinweise(d, spaeter)
    assert hinweise(d, spaeter)["verbindung:tuya_local"]["heute"] == 0
    assert "verbindung:tuya_local" not in hinweise(d, b.T0 + 15 * TAG)


def test_beispiele_ohne_zugangsdaten_und_hoechstens_drei() -> None:
    d = a.leer()
    for i in range(5):
        nimm(d, um(b.FEHLER, text=f"Fehler {i}: token=abc123geheim password: 'hunter2'", zeit=b.T0 + i))
    f = d["funde"]["fehler:auto"]
    assert len(f["beispiele"]) == 3 and f["beispiele"][-1]["text"].startswith("Fehler 4")
    assert "abc123geheim" not in str(f) and "hunter2" not in str(f) and "token=***" in f["beispiele"][0]["text"]
    assert a.saeubern("https://nutzer:geheim@example.org/x") == "https://***@example.org/x"
    assert a.saeubern("Schlüssel " + "A1b2" * 12) == "Schlüssel ***"
    lang = "sensor.wallbox_garage_gesamte_geladene_energie_seit_dem_letzten_start"
    assert a.saeubern(f"Error adding entity {lang}") == f"Error adding entity {lang}"
    assert a.saeubern("POST /api/webhook/abcDEF123-xyz ok") == "POST /api/webhook/*** ok"
    assert a.saeubern("eyJhbGciOiJI.eyJpc3MiOiJhYmMi.c2lnbmF0dXJl") == "***"


def test_zugriffe_von_aussen_und_gehaeuft() -> None:
    d = a.leer()
    nimm(d, b.ANMELDUNG_AUSSEN)
    h = hinweise(d)
    assert h["zugriff_aussen"]["art"] == "info" and "zugriff_gehaeuft:203.0.113.7" not in h
    assert "203.0.113.7" in h["zugriff_aussen"]["beispiele"][0]["text"] and "/api/" in h["zugriff_aussen"]["beispiele"][0]["text"]
    for _ in range(4):
        nimm(d, b.ANMELDUNG_AUSSEN)
    h = hinweise(d)
    assert h["zugriff_gehaeuft:203.0.113.7"]["art"] == "warnung" and h["zugriff_gehaeuft:203.0.113.7"]["anzahl"] == 5
    nimm(d, b.ANMELDUNG_AUSSEN)
    assert hinweise(d)["zugriff_gehaeuft:203.0.113.7"]["anzahl"] == 6
    z = a.zugriffe(d, b.T0 + 60, UTC)
    assert z["heute"] == 6 and z["aussen_woche"] == 6 and z["heim_woche"] == 0
    eintrag = z["adressen"][0]
    assert (eintrag["ip"], eintrag["art"], eintrag["host"], eintrag["urls"]) == ("203.0.113.7", "aussen",
                                                                              "host.example.net", ["/api/"])


def test_zugriff_aus_dem_heimnetz_ab_drei() -> None:
    d = a.leer()
    nimm(d, b.ANMELDUNG_HEIM, 2)
    assert not hinweise(d)
    nimm(d, b.ANMELDUNG_HEIM)
    h = hinweise(d)["zugriff_heim:192.168.1.50"]
    assert h["art"] == "pruefen" and "192.168.1.50" in h["titel"]
    assert a.zugriffe(d, b.T0 + 60, UTC)["heim_woche"] == 3


def test_ssh_zaehlt_bei_den_zugriffen() -> None:
    d = a.leer()
    a.aufnehmen(d, b.SSH, UMFELD, UTC)
    assert a.zugriffe(d, b.T0 + 60, UTC)["adressen"][0]["dienste"] == ["SSH"]


def test_veraltet_stufe_nach_abstand() -> None:
    d = a.leer()
    nimm(d, b.VERALTET)
    nimm(d, b.VERALTET_KONSTANTE)
    h = hinweise(d, version="2026.12.3")
    assert h["veraltet:sonoff"]["art"] == "info" and "2027.12" in h["veraltet:sonoff"]["text"]
    assert h["veraltet:wattpilot"]["art"] == "info"  # noch 5 Monate
    h = hinweise(d, version="2027.2.0")
    assert h["veraltet:wattpilot"]["art"] == "pruefen"
    assert hinweise(d, version="2027.4.1")["veraltet:wattpilot"]["art"] == "warnung"


def test_startzeiten() -> None:
    d = a.leer()
    a.startzeiten(d, {"zha": 42.31, "sun": 0.02, "mqtt": 3.0, "leer": 0}, b.T0, UTC)
    h = hinweise(d)
    assert list(h) == ["start_langsam:zha"] and "42,3 Sekunden" in h["start_langsam:zha"]["text"]
    s = a.starts(d, UTC)
    assert s[0]["anzahl"] == 3 and s[0]["laengste"][0] == ["zha", 42.3]
    for i in range(15):
        a.startzeiten(d, {"zha": 1.0}, b.T0 + i, UTC)
    assert len(d["starts"]) == a.STARTS_MAX


def test_langsamer_start_nur_einmal_je_integration() -> None:
    d = a.leer()
    nimm(d, b.LANGSAM_START)
    assert list(hinweise(d)) == ["langsam_start:zha"]
    a.startzeiten(d, {"zha": 42.0}, b.T0, UTC)
    assert list(hinweise(d)) == ["start_langsam:zha"]


def test_erledigt_kommt_wieder_ignoriert_nicht() -> None:
    d = a.leer()
    nimm(d, b.APP_NEUSTART)
    hid = "app_absturz:evcc"
    assert hid in hinweise(d)
    d["antworten"][hid] = {"status": "erledigt", "zeit": "x"}
    a.beantwortet(d, hid, b.T0 + 10)
    nimm(d, b.APP_NEUSTART, 5, zeit=b.T0 + 100)  # im Nachlauf: zählt nicht als „wieder aufgetreten“
    assert a.wieder_oeffnen(d, b.T0 + 200) == []
    nimm(d, b.APP_NEUSTART, zeit=b.T0 + 2 * 3600)
    assert a.wieder_oeffnen(d, b.T0 + 2 * 3600) == []  # erst ab zwei neuen
    nimm(d, b.APP_NEUSTART, zeit=b.T0 + 3 * 3600)
    assert a.wieder_oeffnen(d, b.T0 + 3 * 3600) == [hid]
    assert hid not in d["antworten"] and hinweise(d, b.T0 + 3 * 3600)[hid]["wieder"]
    d["antworten"][hid] = {"status": "ignoriert", "zeit": "x"}
    a.beantwortet(d, hid, b.T0 + 3 * 3600)
    nimm(d, b.APP_NEUSTART, 50, zeit=b.T0 + 9 * 3600)
    assert a.wieder_oeffnen(d, b.T0 + 9 * 3600) == [] and not hinweise(d, b.T0 + 9 * 3600)[hid]["wieder"]


def test_rang_warnung_vor_pruefen_vor_info() -> None:
    d = a.leer()
    nimm(d, b.VERALTET)
    nimm(d, b.UNTERSPANNUNG)
    nimm(d, b.APP_NEUSTART, zeit=b.T0 + 5)
    nimm(d, b.BLOCKIERT, zeit=b.T0 + 9)
    arten = [h["art"] for h in a.hinweise_bilden(d, b.T0 + 60, UTC, "2026.12.3")]
    assert arten == ["warnung", "pruefen", "pruefen", "info"]
    assert [h["id"] for h in a.hinweise_bilden(d, b.T0 + 60, UTC, "")][1] == "blockiert:beispiel"


def test_log_flut() -> None:
    d = a.leer()
    nimm(d, b.VERBINDUNG, 7)
    nimm(d, b.WARNUNG, 3)
    nimm(d, b.BLUETOOTH, 100)
    nimm(d, b.APP_INFO, 4)
    nimm(d, b.SUP_INFO, 2)
    nimm(d, b.WARNUNG, 5, zeit=b.T0 - 3 * TAG)
    flut = a.log_flut(d, b.T0 + 60, UTC)
    assert flut["heute"] == {"tag": a.tag(b.T0, UTC), "warnungen": 3, "fehler": 7, "sonstiges": 106}
    assert flut["woche"] == {"warnungen": 8, "fehler": 7, "sonstiges": 106}
    namen = [q["name"] for q in flut["quellen"]]
    assert namen == ["System: bluetoothd", "auto", "tuya_local", "App: Beispiel", "Supervisor"]
    assert flut["quellen"][1]["heute"] == 3 and flut["quellen"][1]["verlauf"][-4] == 5
    assert len(flut["tage"]) == 14


def test_aufraeumen() -> None:
    d = a.leer()
    nimm(d, b.VERBINDUNG, 20, zeit=b.T0 - 40 * TAG)
    nimm(d, b.ANMELDUNG_AUSSEN, zeit=b.T0 - 40 * TAG)
    nimm(d, b.WARNUNG, 2, zeit=b.T0 - 35 * TAG)
    nimm(d, b.WARNUNG, 2)
    d["antworten"]["weg"] = {"status": "erledigt", "zeit": "2020-01-01T00:00:00", "gesehen": "2020-01-01"}
    a.aufraeumen(d, b.T0, UTC, a.tag(b.T0, UTC))
    assert list(d["funde"]) == ["warnungen:auto"] and d["funde"]["warnungen:auto"]["tage"] == {a.tag(b.T0, UTC): 2}
    assert not d["ips"] and list(d["flut"]) == [a.tag(b.T0, UTC)] and not d["antworten"]


def test_viele_funde_werden_gekuerzt() -> None:
    d = a.leer()
    for i in range(a.FUNDE_MAX + 30):
        nimm(d, um(b.FEHLER, name=f"custom_components.x{i}.api", zeit=b.T0 + i))
    assert len(d["funde"]) <= a.FUNDE_MAX
    assert "fehler:x429" in d["funde"]


def test_ergaenzen_haelt_aufbau() -> None:
    assert a.ergaenzen(None) == a.leer()
    assert a.ergaenzen({"funde": [], "antworten": {"x": {}}})["funde"] == {}
    assert a.ergaenzen({"antworten": {"x": {}}})["antworten"] == {"x": {}}


def test_antworten_anwenden() -> None:
    d = a.leer()
    nimm(d, b.UNTERSPANNUNG)
    nimm(d, b.OOM)
    liste = a.hinweise_bilden(d, b.T0 + 60, UTC)
    d["antworten"]["unterspannung"] = hw.antwort_neu("erledigt", None, "2027-01-15", "2027-01-15T10:00:00")
    assert hw.anwenden(liste, d["antworten"], "2027-01-15") == 1
    nach = {h["id"]: h["antwort"] for h in liste}
    assert nach["unterspannung"]["zu"] and nach["speicher_voll"]["offen"]
