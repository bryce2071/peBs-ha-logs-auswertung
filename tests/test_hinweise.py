"""Hinweise abhaken: Zustände wie „Zu tun“ im peBs Assistenten."""

from __future__ import annotations

import pytest
from pebs_logs_auswertung import hinweise as hw

HEUTE = "2027-01-15"
ZEIT = "2027-01-15T10:00:00+01:00"


def test_antwort_neu_und_stand() -> None:
    assert hw.antwort_neu("offen", None, HEUTE, ZEIT) is None
    a = hw.antwort_neu("nichts_zu_tun", None, HEUTE, ZEIT)
    assert a == {"status": "hat_sich_erledigt", "zeit": ZEIT, "von": "hand"}
    assert hw.stand(a, HEUTE) == {"status": "hat_sich_erledigt", "offen": False, "zu": True, "zeit": ZEIT, "von": "hand"}
    assert hw.stand(None, HEUTE) == {"status": "offen", "offen": True, "zu": False}


def test_spaeter() -> None:
    a = hw.antwort_neu("spaeter", "2027-01-20", HEUTE, ZEIT)
    assert a["status"] == "offen" and a["spaeter"] == "2027-01-20"
    assert hw.stand(a, HEUTE)["status"] == "spaeter" and not hw.stand(a, HEUTE)["offen"]
    wieder = hw.stand(a, "2027-01-20")
    assert wieder["status"] == "offen" and wieder["offen"] and wieder["wieder"] == "2027-01-20"
    for falsch in (HEUTE, "2027-01-01", "", "morgen", "2030-01-01"):
        with pytest.raises(ValueError):
            hw.antwort_neu("spaeter", falsch, HEUTE, ZEIT)
    with pytest.raises(ValueError):
        hw.antwort_neu("quatsch", None, HEUTE, ZEIT)


def test_verbund_status() -> None:
    assert hw.verbund_status(None, HEUTE) == "offen"
    assert hw.verbund_status({"status": "erledigt"}, HEUTE) == "erledigt"
    assert hw.verbund_status({"status": "abgelehnt"}, HEUTE) == "ignoriert"
    assert hw.verbund_status({"status": "offen", "spaeter": "2027-02-01"}, HEUTE) == "spaeter"
    assert hw.verbund_status({"status": "zu_klaeren"}, HEUTE) == "offen"


def test_aufraeumen() -> None:
    antworten = {"alt": {"status": "erledigt", "gesehen": "2026-01-01"}, "neu": {"status": "erledigt", "gesehen": HEUTE}}
    assert hw.aufraeumen(antworten, HEUTE) == 1 and list(antworten) == ["neu"]


def test_schluessel_wie_in_der_karte() -> None:
    # Wert aus PebsWeitergeben.schluessel({quelle: "peBs Logs-Auswertung", id: "hinweis:sitzung"}) der Karte
    s = hw.wg_schluessel("peBs Logs-Auswertung", "hinweis:sitzung")
    assert s.startswith("w") and s == hw.wg_schluessel("peBs Logs-Auswertung", "hinweis:sitzung")
    assert s != hw.wg_schluessel("peBs Logs-Auswertung", "hinweis:usb")
    assert hw.zentrale_id("sitzung").startswith("lg") and len(hw.zentrale_id("sitzung")) == 16
