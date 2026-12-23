"""Regeln: Jede Beispielzeile landet bei der richtigen Regel, mit dem richtigen Schlüssel."""

from __future__ import annotations

import beispiele as b
import pytest
from pebs_logs_auswertung import regeln as r

UMFELD = r.Umfeld(logger={"pychromecast": "cast"}, apps={"a0d7b954_ssh": "SSH & Terminal", "beispiel_app": "Beispiel"},
                  entitaet=lambda e: {"sensor.aussen_temperatur": "wetterstation"}.get(e))


def eins(e: r.Eintrag) -> r.Treffer:
    treffer = r.einordnen(e, UMFELD)
    assert len(treffer) == 1, treffer
    return treffer[0]


@pytest.mark.parametrize(("zeile", "regel", "schluessel"), [
    (b.GESPERRT, "ip_gesperrt", "203.0.113.7"),
    (b.BLOCKIERT, "blockiert", "beispiel"),
    (b.BLOCKIERT_ALT, "blockiert", "anders"),
    (b.LANGSAM_START, "langsam_start", "zha"),
    (b.LANGSAM_ZUSTAND, "langsam_zustand", "beispiel"),
    (b.LANGSAM_ABFRAGE, "langsam_abfrage", "wetterstation"),
    (b.UEBERSPRUNGEN, "uebersprungen", "Licht Esstisch umschalten"),
    (b.ATTRIBUTE, "attribute_gross", "sensor.grosse_liste"),
    (b.ZAEHLER, "zaehler_ruecklauf", "shelly"),
    (b.EINHEIT, "statistik", "wallbox"),
    (b.FEHLT, "fehlt", "weather.alt"),
    (b.AKTION, "aktion_fehler", "beispiel.plan_lesen"),
    (b.VERALTET, "veraltet", "sonoff"),
    (b.VERALTET_KONSTANTE, "veraltet", "wattpilot"),
    (b.KARTE, "karte_fehler", "energie-karte"),
    (b.ENTITAET, "entitaet_fehler", "wattpilot"),
    (b.MELDUNG, "benachrichtigung", "HandyBeispiel"),
    (b.VERBINDUNG, "verbindung", "tuya_local"),
    (b.VERBINDUNG_IP, "verbindung", "sunriser"),
    (b.VERBINDUNG_KERN, "verbindung", "fronius"),
    (b.BIBLIOTHEK, "verbindung", "cast"),
    (b.ZUGANG, "zugang", "beispiel"),
    (b.LIMIT, "limit", "beispiel"),
    (b.HINTERGRUND, "hintergrund", "dhcp"),
    (b.FEHLER, "fehler", "auto"),
    (b.WARNUNG, "warnungen", "auto"),
    (b.APP_NEUSTART, "app_absturz", "evcc"),
    (b.APP_CODE, "app_absturz", "evcc"),
    (b.APP_VERALTET, "app_veraltet", "Beispiel2MQTT"),
    (b.SUP_SONST, "supervisor_meldung", "docker.interface"),
    (b.CORE_WAECHTER, "core_absturz", ""),
    (b.UNTERSPANNUNG, "unterspannung", ""),
    (b.OOM, "speicher_voll", ""),
    (b.EA_FEHLER, "datentraeger", ""),
    (b.USB, "usb", ""),
    (b.DIENST, "dienst_fehler", "beispiel.service"),
    (b.MQTT, "mqtt_anmeldung", "steckdose-7"),
    (b.APP_FEHLER, "app_fehler", "Beispiel"),
])
def test_zuordnung(zeile: r.Eintrag, regel: str, schluessel: str) -> None:
    t = eins(zeile)
    assert t.regel.id == regel
    assert t.schluessel == schluessel


def test_anmeldung_liest_adresse_ziel_und_programm() -> None:
    t = eins(b.ANMELDUNG_AUSSEN)
    assert t.regel.id == "anmeldung"
    assert t.werte == {"ip": "203.0.113.7", "host": "host.example.net", "url": "/api/",
                       "agent": "Mozilla/5.0 (X11; Linux x86_64)", "dienst": "Web"}
    ohne = eins(b.ANMELDUNG_OHNE_NAMEN)
    assert ohne.werte["ip"] == "198.51.100.9" and "host" not in ohne.werte
    assert eins(b.SSH).werte == {"ip": "203.0.113.44", "dienst": "SSH"}


def test_warten_beim_start_gibt_einen_treffer_je_integration() -> None:
    treffer = r.einordnen(b.START_WARTET, UMFELD)
    assert [t.schluessel for t in treffer] == ["withings", "workday", "zha"]
    assert {t.regel.id for t in treffer} == {"langsam_start"}


def test_nur_flut_ohne_fund() -> None:
    for zeile in (b.INGRESS, b.SUP_INFO, b.BLUETOOTH, b.APP_INFO, b.EIGENE):
        assert r.einordnen(zeile, UMFELD) == []


def test_zahl_und_frist() -> None:
    assert eins(b.LANGSAM_ZUSTAND).zahl == pytest.approx(0.975)
    assert eins(b.VERALTET).bis == "2027.12"
    assert eins(b.VERALTET_KONSTANTE).bis == "2027.5"
    assert eins(b.VERBINDUNG_IP).werte == {"adresse": "192.168.1.20"}


def test_ip_art() -> None:
    assert r.ip_art("192.168.1.5") == "heim"
    assert r.ip_art("fd00::1") == "heim"
    assert r.ip_art("172.30.32.2") == "heim"  # Apps auf demselben Gerät
    assert r.ip_art("100.101.102.103") == "heim"  # VPN-Adresse
    assert r.ip_art("203.0.113.7") == "aussen"
    assert r.ip_art("2001:db8::1") == "aussen"
    assert r.ip_art("::ffff:192.168.1.5") == "heim"
    assert r.ip_art("kein.name") == "unklar"


def test_kennung_ist_ascii_und_eindeutig() -> None:
    assert r.fund_id("verbindung", "tuya_local") == "verbindung:tuya_local"
    assert r.fund_id("sitzung", "") == "sitzung"
    lang = r.fund_id("uebersprungen", "Licht Wohnzimmer – Schalter 2 umschalten")
    assert lang.isascii() and lang != r.fund_id("uebersprungen", "Licht Wohnzimmer – Schalter 3 umschalten")


def test_monate_bis() -> None:
    assert r.monate_bis("2026.12.3", "2027.5") == 5
    assert r.monate_bis("2026.12.3", "2026.12") == 0
    assert r.monate_bis("", "2027.5") is None


def test_alle_regeln_haben_text_und_bereich() -> None:
    for regel in (*r.REGELN, *r.ABGELEITET):
        assert regel.id.isascii()
        if regel.rauschen or regel.id in ("anmeldung", "ssh_anmeldung", "start_wartet"):
            continue
        assert regel.bereich in r.BEREICHE, regel.id
        assert regel.text and regel.tun, regel.id
        assert regel.stufe in r.STUFEN
    assert len(r.NACH_ID) == len(r.REGELN) + len(r.ABGELEITET)
