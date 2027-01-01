"""Konstanten von peBs Logs-Auswertung."""

from __future__ import annotations

DOMAIN = "pebs_logs_auswertung"
NAME = "peBs Logs-Auswertung"
VERSION = "1.13.0"
REPO = "https://github.com/bryce2071/peBs-ha-logs-auswertung"

# Karte (wird von der Integration ausgeliefert und auf allen Dashboards geladen)
STATIC_URL = "/pebs_logs_auswertung_dateien"
KARTE_DATEI = "pebs-logs-auswertung-karte.js"
KARTE_URL = f"{STATIC_URL}/{KARTE_DATEI}?v={VERSION}"
WS_DATEN = f"{DOMAIN}/daten"
WS_ABO = f"{DOMAIN}/abonnieren"

SIGNAL_NEU = f"{DOMAIN}_neu"
SPEICHER_VERSION = 1
LOGGER_NAME = f"custom_components.{DOMAIN}"
VERBUND_ZENTRALE = ("pebs_assistent", "verbund_status")
CLAUDE_FRAGE = ("pebs_assistent", "frage")

# Abläufe
LEEREN_S = 60  # so oft werden die mitgeschriebenen Meldungen ausgewertet
SPEICHERN_S = 300
START_WARTEN_S = 90  # nach dem Start von Home Assistant, bevor die Journale gelesen werden
PUFFER = 5000  # so viele Meldungen werden zwischen zwei Auswertungen höchstens gehalten
ZEILEN_SYSTEM = 2000
ZEILEN_SUPERVISOR = 800
ZEILEN_APP = 400
ZEILEN_CORE = 4000
CORE_EINMAL = "core_einmal"  # Merker: das Journal von Home Assistant wurde einmal nachgelesen
ABRUF_ZEIT_S = 30
# Neustarts: beim ersten Mal weit zurücklesen, danach reicht das Ende der Journale
NEUSTARTS_EINMAL = "neustarts_einmal"
NEUSTARTS_VERSUCHE = 3
ZEILEN_SUPERVISOR_EINMAL = 10000
ZEILEN_CORE_EINMAL = 20000
ABRUF_ZEIT_LANG_S = 120
# Neustart-Zentrale: so lange nach dem Start wird endgültig geprüft, ob alles wieder da ist
NACHKONTROLLE_S = 600

# Einstellungen
CONF_SYSTEM = "system_logs"
CONF_APPS = "app_logs"
CONF_INTERVALL = "intervall_minuten"
CONF_CLAUDE = "claude_neustart"  # auffällige Neustarts von Claude ansehen lassen (peBs Assistent)
CONF_ENTLASTEN = "speicher_entlasten"  # dauerhafte Daten vom Aufräumen des Speichers ausnehmen (ab 1.7.0)
STANDARD = {CONF_SYSTEM: True, CONF_APPS: True, CONF_INTERVALL: 15, CONF_CLAUDE: False, CONF_ENTLASTEN: True}

# Dienste
DIENST_AUSWERTEN = "auswerten"
DIENST_DATEN = "daten"
DIENST_DIAGNOSE = "diagnose"
DIENST_HINWEIS_ANTWORT = "hinweis_antwort"
DIENST_HINWEISE_ANTWORT = "hinweise_antwort"
DIENST_EINTRAG_ERLEDIGT = "eintrag_erledigt"
DIENST_ASSISTENT_OFFEN = "assistent_offen"  # für „Zu entscheiden“ im peBs Assistenten (lernen.py)
DIENST_ASSISTENT_ENTSCHEIDEN = "assistent_entscheiden"
DIENST_NEUSTART = "neustart"
