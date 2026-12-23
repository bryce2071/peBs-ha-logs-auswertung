"""Regeln: Aus einer Logzeile wird ein Treffer – oder nur ein Zähler für die Log-Flut.

Reine Logik ohne Home Assistant (testbar mit ``python -m pytest tests``).

- ``Eintrag``: eine Zeile aus dem Log von Home Assistant (Quelle ``core``), dem Supervisor (``supervisor``), dem
  Betriebssystem (``host``) oder einer App (``app:<slug>``).
- ``REGELN``: der Reihe nach geprüft, die erste passende gewinnt. Jede Regel gehört zu einem Bereich, hat eine
  Erklärung in einfachen Worten und Schritte „Was tun“.
- ``einordnen`` liefert die Treffer einer Zeile und den Namen, unter dem sie in der Log-Flut zählt.

Neue Regeln immer mit fester Kennung (``id``, nur ASCII) anlegen; die Kennung eines Fundes ist ``<id>:<Schlüssel>``.
"""

from __future__ import annotations

import hashlib
import ipaddress
import re
from collections.abc import Callable
from dataclasses import dataclass, field

BEREICHE: dict[str, tuple[str, str]] = {
    "sicherheit": ("Sicherheit", "mdi:shield-lock-outline"),
    "tempo": ("Bremsen & Blockaden", "mdi:speedometer-slow"),
    "verbindung": ("Verbindungen", "mdi:lan-disconnect"),
    "automation": ("Automationen & Vorlagen", "mdi:robot-confused-outline"),
    "integration": ("Integrationen", "mdi:puzzle-remove-outline"),
    "datenbank": ("Datenbank & Statistik", "mdi:database-alert-outline"),
    "system": ("System & Hardware", "mdi:server-network-outline"),
    "update": ("Vor dem nächsten Update", "mdi:update"),
    "karten": ("Dashboards & Karten", "mdi:view-dashboard-outline"),
}
STUFEN = ("info", "pruefen", "warnung")
SCHWER = ("ERROR", "CRITICAL", "FATAL")

EIGEN = "custom_components.pebs_logs_auswertung"


@dataclass(frozen=True)
class Eintrag:
    zeit: float
    quelle: str
    stufe: str
    name: str
    text: str
    ausnahme: str = ""
    pfad: str = ""


@dataclass
class Umfeld:
    """Was die Regeln über das System wissen dürfen (ohne Home Assistant zu brauchen)."""

    logger: dict[str, str] = field(default_factory=dict)  # Anfang eines Logger-Namens → Integration
    entitaet: Callable[[str], str | None] | None = None  # Entität → Integration
    apps: dict[str, str] = field(default_factory=dict)  # slug → Name der App


@dataclass(frozen=True)
class Regel:
    id: str
    bereich: str
    titel: str  # {s} = Schlüssel (Integration, Gerät, Adresse …)
    muster: re.Pattern[str]
    text: str
    tun: tuple[str, ...] = ()
    quellen: tuple[str, ...] = ("core",)
    logger: re.Pattern[str] | None = None
    schluessel: str = "integration"  # integration | gruppe:<name> | fest | app
    stufe: str = "pruefen"
    schwelle: int = 1  # so oft im Fenster → Hinweis
    fenster: int = 1  # Tage
    warn_ab: int = 0  # so oft im Fenster → Warnung (0 = nie)
    wieder_ab: int = 1  # so oft nach „erledigt“ → der Hinweis kommt wieder
    icon: str = "mdi:alert-circle-outline"
    sammeln: tuple[str, ...] = ()  # benannte Gruppen, deren Werte am Fund gesammelt werden
    zahl: str = ""  # benannte Gruppe mit einer Zahl (z. B. Sekunden) – der größte Wert wird gemerkt
    nur_schwer: bool = False  # nur Zeilen mit Stufe ERROR/CRITICAL
    rauschen: bool = False  # zählt nur in der Log-Flut


@dataclass
class Treffer:
    regel: Regel
    schluessel: str
    integration: str
    werte: dict[str, str] = field(default_factory=dict)
    zahl: float | None = None
    bis: str = ""


def _r(muster: str, flags: int = 0) -> re.Pattern[str]:
    return re.compile(muster, flags)


I = re.IGNORECASE

IP_MUSTER = r"(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4}){2,7}"

# ---------------------------------------------------------------- die Regeln (Reihenfolge = Rang)

REGELN: tuple[Regel, ...] = (
    # ---- Sicherheit
    Regel(
        "anmeldung", "sicherheit", "Abgewiesene Zugriffe",
        _r(r"Login attempt or request with invalid authentication from (?P<host>\S+?)(?: \((?P<ip>[^)]+)\))?\. "
           r"Requested URL: '(?P<url>[^']*)'\.?(?: \((?P<agent>.*)\))?"),
        "", logger=_r(r"^homeassistant\.components\.http\.ban$"), schluessel="fest", stufe="info",
        icon="mdi:shield-alert-outline", sammeln=("url", "agent"),
    ),
    Regel(
        "ip_gesperrt", "sicherheit", "Adresse gesperrt: {s}",
        _r(r"Banned IP (?P<ip>\S+) for too many login attempts"),
        "Home Assistant hat diese Adresse nach zu vielen falschen Anmeldungen gesperrt. Die Sperre steht in der "
        "Datei ip_bans.yaml und bleibt, bis der Eintrag dort gelöscht wird.",
        ("War es ein eigenes Gerät (Adresse beginnt z. B. mit 192.168.), dort die Anmeldung erneuern und den "
         "Eintrag aus ip_bans.yaml löschen, dann Home Assistant neu starten.",
         "War es eine fremde Adresse, ist nichts zu tun: Die Sperre hat gewirkt."),
        schluessel="gruppe:ip", icon="mdi:shield-check-outline",
    ),
    Regel(
        "ssh_anmeldung", "sicherheit", "SSH: abgewiesene Anmeldung",
        _r(r"(?:Failed password|Invalid user|authentication failure|maximum authentication attempts exceeded|"
           r"Connection closed by (?:authenticating|invalid) user)\b.*?(?:from |rhost=)(?P<ip>" + IP_MUSTER + ")", I),
        "", quellen=("app", "host"), schluessel="fest", stufe="info", icon="mdi:console-network-outline",
    ),
    Regel(
        "mqtt_anmeldung", "sicherheit", "MQTT: Gerät meldet sich mit falschen Zugangsdaten ({s})",
        _r(r"(?:Client (?P<client>\S+) (?:disconnected|closed its connection)?,? ?not authori[sz]ed|"
           r"Connection Refused: (?:not authori[sz]ed|bad user ?name or password)|"
           r"(?:Client|client) (?P<client2>\S+) .*bad user ?name or password)", I),
        "Ein Gerät versucht, sich am MQTT-Broker anzumelden, und wird abgewiesen. Fast immer ist es ein eigenes "
        "Gerät mit altem oder falschem Passwort; es versucht es meist endlos weiter.",
        ("Am Gerät Benutzername und Passwort für MQTT prüfen.",
         "Ist das Gerät unbekannt, im Router nachsehen, was unter dieser Adresse läuft."),
        quellen=("app",), schluessel="gruppe:client", schwelle=5, warn_ab=500, icon="mdi:lan-pending",
    ),
    Regel(
        "supervisor_zugriff", "sicherheit", "Supervisor hat einen Zugriff abgelehnt",
        _r(r"Invalid token for access|no role for|Reject special|blocked from|not allowed to access|"
           r"access denied", I),
        "Eine App oder ein Zugriff von außen wollte etwas vom Supervisor, wofür die Berechtigung fehlt.",
        ("In den Beispielen steht, wer es war. Bei einer eigenen App ist es meist ein Fehler der App – beobachten.",
         "Bei einer unbekannten Quelle: prüfen, welche Apps installiert sind."),
        quellen=("supervisor",), logger=_r(r"^supervisor\.api"), schluessel="fest", schwelle=3, fenster=7,
        icon="mdi:shield-key-outline",
    ),
    # ---- Bremsen & Blockaden
    Regel(
        "blockiert", "tempo", "{s} hält Home Assistant kurz an",
        _r(r"Detected blocking call to (?P<aufruf>\S+)(?: with args .*?)?(?: in (?P<datei>\S+), line \d+:.*?)? "
           r"inside the event loop(?: by (?:custom )?integration '(?P<i>\w+)')?", re.S),
        "Die Integration erledigt etwas Langsames (Datei lesen, Netzwerk) an einer Stelle, an der Home Assistant "
        "währenddessen stillsteht. Solange das läuft, reagieren Schalter, Automationen und Dashboards verzögert.",
        ("Im Marketplace nachsehen, ob es eine neuere Version der Integration gibt.",
         "Sonst den Fehler beim Autor melden – die Adresse steht in der Logmeldung.",
         "Home Assistant meldet jede Stelle nur einmal je Start; wie oft es wirklich passiert, zeigt die Zahl nicht."),
        icon="mdi:timer-sand-paused", sammeln=("aufruf",),
    ),
    Regel(
        "langsam_start", "tempo", "{s} verzögert den Start",
        _r(r"Setup of (?P<i>\w+)(?: platform (?P<plattform>\w+))? is taking over (?P<sek>\d+) seconds"),
        "Die Integration braucht beim Start von Home Assistant ungewöhnlich lange. Meist wartet sie auf ein Gerät "
        "oder einen Dienst, der nicht antwortet.",
        ("Prüfen, ob das Gerät bzw. der Dienst erreichbar ist.",
         "Unter „Tempo“ steht, wie lange jede Integration beim letzten Start gebraucht hat."),
        zahl="sek", fenster=7, icon="mdi:rocket-launch-outline", sammeln=("plattform",),
    ),
    Regel(
        "start_wartet", "tempo", "{s} verzögert den Start",
        _r(r"Waiting for integrations to complete setup: (?P<liste>.*)", re.S),
        "", schluessel="fest",
    ),
    Regel(
        "start_blockiert", "tempo", "Der Start von Home Assistant wurde nicht sauber fertig",
        _r(r"Something is blocking Home Assistant from wrapping up the start up phase|"
           r"Setup timed out for (?:stage|bootstrap)"),
        "Beim Start hat etwas so lange gebraucht, dass Home Assistant nicht mehr gewartet und ohne es "
        "weitergemacht hat. Einzelne Integrationen können dadurch erst später oder gar nicht bereit sein.",
        ("Unter „Tempo“ nachsehen, welche Integration am längsten gebraucht hat.",
         "Tritt es nach jedem Neustart auf, die langsamste Integration prüfen oder vorübergehend deaktivieren."),
        schluessel="fest", stufe="warnung", fenster=7, icon="mdi:rocket-launch-outline",
    ),
    Regel(
        "langsam_abfrage", "tempo", "{s} braucht zu lange für eine Abfrage",
        _r(r"Update of (?P<entity>[\w.]+) is taking over (?P<sek>\d+) seconds|"
           r"Updating (?P<i>\w+) (?P<domain>\w+) took longer than the scheduled update interval"),
        "Eine Abfrage dauert länger als vorgesehen. Die Werte kommen verspätet, und andere Abfragen derselben "
        "Integration stauen sich.",
        ("Prüfen, ob das Gerät erreichbar ist und stabiles WLAN hat.",
         "Gibt es in der Integration ein Abfrage-Intervall, etwas größer wählen."),
        zahl="sek", schwelle=3, fenster=7, warn_ab=50, icon="mdi:timer-alert-outline", sammeln=("entity",),
    ),
    Regel(
        "langsam_zustand", "tempo", "{s} rechnet Zustände langsam aus",
        _r(r"Updating state for (?P<entity>[\w.]+) \(<class '(?P<klasse>[\w.]+)'>\) took (?P<sek>[\d.]+) seconds"),
        "Das Ausrechnen eines Zustands hat ungewöhnlich lange gedauert (normal sind wenige Millisekunden). In "
        "dieser Zeit steht Home Assistant kurz still.",
        ("Gibt es eine neuere Version der Integration, sie installieren.",
         "Sonst beim Autor melden – die Adresse steht in der Logmeldung."),
        zahl="sek", fenster=7, icon="mdi:timer-alert-outline", sammeln=("entity",),
    ),
    Regel(
        "rueckstau", "datenbank", "Die Datenbank kommt nicht hinterher",
        _r(r"The recorder backlog queue reached the maximum size"),
        "Home Assistant konnte Zustände nicht schnell genug in die Datenbank schreiben und hat die Aufzeichnung "
        "gestoppt, um nicht den ganzen Arbeitsspeicher zu füllen. Bis zum Neustart fehlen Verlaufsdaten.",
        ("Home Assistant neu starten, damit wieder aufgezeichnet wird.",
         "Prüfen, ob die Datenbank erreichbar ist (bei MariaDB: läuft die App?) und der Datenträger in Ordnung ist.",
         "Unter „Log-Flut“ nachsehen, ob eine Integration ungewöhnlich viel schreibt."),
        schluessel="fest", stufe="warnung", fenster=7, icon="mdi:database-alert",
    ),
    # ---- Datenbank & Statistik
    Regel(
        "attribute_gross", "datenbank", "Zu große Attribute: {s}",
        _r(r"State attributes for (?P<entity>[\w.]+) exceed maximum size of (?P<grenze>\d+) bytes"),
        "Die Attribute dieser Entität sind größer als 16 kB. Home Assistant speichert sie deshalb nicht in der "
        "Datenbank – im Verlauf fehlen sie. Jeder Versuch kostet trotzdem Zeit.",
        ("Gehört die Entität zu einer eigenen Vorlage oder einem Skript: lange Listen kürzen oder auslagern.",
         "Sonst die Entität vom Aufzeichnen ausnehmen (recorder: exclude) oder beim Autor melden."),
        schluessel="gruppe:entity", fenster=7, icon="mdi:database-arrow-up-outline",
    ),
    Regel(
        "ereignis_gross", "datenbank", "Zu große Ereignisdaten: {s}",
        _r(r"Event data for (?P<ereignis>\S+) exceed maximum size of (?P<grenze>\d+) bytes"),
        "Die Daten dieses Ereignisses sind zu groß für die Datenbank und werden nicht gespeichert.",
        ("Beim Autor der Integration melden, die das Ereignis sendet.",),
        schluessel="gruppe:ereignis", stufe="info", fenster=7, icon="mdi:database-arrow-up-outline",
    ),
    Regel(
        "zaehler_ruecklauf", "datenbank", "{s}: Zähler läuft rückwärts",
        _r(r"Entity (?P<entity>[\w.]+) from integration (?P<i>\w+) has state class total_increasing, "
           r"but its state is not strictly increasing"),
        "Ein Zähler, der nur steigen dürfte, hat einen kleineren Wert gemeldet. Home Assistant wertet das als "
        "Zurücksetzen des Zählers – in der Energie-Statistik können dadurch Sprünge entstehen.",
        ("Passiert es selten und um winzige Beträge, ist es Messrauschen des Geräts – dann „ignoriert“ wählen.",
         "Bei großen Sprüngen im Energie-Dashboard den Wert unter Werkzeuge → Statistik korrigieren."),
        stufe="info", schwelle=3, fenster=7, wieder_ab=20, icon="mdi:counter", sammeln=("entity",),
    ),
    Regel(
        "statistik", "datenbank", "{s}: Einheit oder Klasse passt nicht",
        _r(r"Entity (?P<entity>[\w.]+) \(<class '(?P<klasse>[\w.]+)'>\) is using native unit of measurement "
           r"'(?P<einheit>[^']*)' which is not a valid unit for the device class \('(?P<geraeteklasse>\w+)'\)|"
           r"The unit of (?P<entity2>[\w.]+) is changing|"
           r"(?P<entity3>[\w.]+) has state class \w+,? (?:which|thus)? ?.*?impossible considering device class|"
           r"Entity (?P<entity4>[\w.]+) .*? has (?:an )?(?:unknown|invalid) (?:state class|device class|unit)"),
        "Die Entität gibt eine Einheit oder Klasse an, die nicht zusammenpasst (z. B. Leistung in W als Energie). "
        "Statistik und Energie-Dashboard können damit falsch rechnen.",
        ("Bei eigenen Vorlagen-Sensoren Einheit und Geräteklasse angleichen.",
         "Bei fremden Integrationen beim Autor melden; die Werte selbst stimmen meist trotzdem."),
        stufe="info", fenster=7, wieder_ab=50, icon="mdi:ruler", sammeln=("entity", "einheit"),
    ),
    Regel(
        "sitzung", "system", "Home Assistant wurde nicht sauber beendet",
        _r(r"Ended unfinished session"),
        "Beim letzten Mal ist Home Assistant nicht normal heruntergefahren – etwa durch Stromausfall, Absturz oder "
        "weil es beim Beenden zu lange gebraucht hat. Die letzten Sekunden des Verlaufs können fehlen.",
        ("War es ein bewusster Neustart oder ein Stromausfall, ist nichts zu tun.",
         "Kommt es öfter ohne Anlass vor, unter „System & Hardware“ nach Abstürzen und Speicherproblemen sehen."),
        schluessel="fest", stufe="info", fenster=7, warn_ab=3, wieder_ab=2, icon="mdi:power-plug-off-outline",
    ),
    Regel(
        "db_fehler", "datenbank", "Fehler in der Datenbank",
        _r(r"database is locked|MySQL server has gone away|Lost connection to (?:MySQL|server|MariaDB)|"
           r"database disk image is malformed|Error (?:saving|executing) (?:events|query)|Deadlock found|"
           r"Can't connect to (?:MySQL|MariaDB)|Unrecoverable sqlite3 database corruption|"
           r"Error in database connectivity", I),
        "Home Assistant konnte nicht zuverlässig in die Datenbank schreiben oder daraus lesen. Verlauf und "
        "Statistik können Lücken haben; im schlimmsten Fall ist die Datenbank beschädigt.",
        ("Bei MariaDB: prüfen, ob die App läuft und genug Speicherplatz frei ist.",
         "Bleibt der Fehler nach einem Neustart, ein aktuelles Backup bereithalten und den Datenträger prüfen."),
        schluessel="fest", stufe="warnung", fenster=7, icon="mdi:database-remove-outline",
    ),
    # ---- Automationen & Vorlagen
    Regel(
        "uebersprungen", "automation", "Läuft noch – neuer Start übersprungen: {s}",
        _r(r"^(?P<name>.+): Already running$"),
        "Die Automation bzw. das Skript wurde ausgelöst, während der vorige Lauf noch nicht fertig war. Im Modus "
        "„Einzeln“ wird der neue Start dann verworfen.",
        ("Ist das gewollt (z. B. Entprellen), „ignoriert“ wählen – oder in der Automation unter Modus "
         "„Überschreitung nicht protokollieren“ einstellen.",
         "Sollen alle Auslöser zählen, den Modus auf „Neustart“ oder „Warteschlange“ stellen.",
         "Bei „Trigger Update Coordinator“ ist es ein Vorlagen-Sensor mit Auslöser, dessen Aktionen länger "
         "dauern als der Abstand der Auslöser."),
        schluessel="gruppe:name", stufe="info", schwelle=5, warn_ab=300, wieder_ab=50, icon="mdi:debug-step-over",
    ),
    Regel(
        "automation_fehler", "automation", "Automation bricht mit Fehler ab: {s}",
        _r(r"Error while executing automation (?P<entity>[\w.]+): (?P<grund>.*)", re.S),
        "Die Automation wurde ausgelöst, ist aber mit einem Fehler abgebrochen. Was nach der fehlerhaften Stelle "
        "kommt, wurde nicht ausgeführt.",
        ("Automation öffnen → oben rechts „Traces“: Dort steht, an welchem Schritt es scheitert.",
         "Häufige Ursachen: umbenannte oder gelöschte Entität, Gerät nicht erreichbar, Tippfehler in einer Vorlage."),
        schluessel="gruppe:entity", fenster=7, warn_ab=20, icon="mdi:robot-dead-outline", sammeln=("grund",),
    ),
    Regel(
        "skript_fehler", "automation", "Skript oder Aktion bricht mit Fehler ab: {s}",
        _r(r"^(?P<name>.+?): Error executing script\. (?P<grund>.*)", re.S),
        "Ein Schritt in einem Skript oder einer Automation ist fehlgeschlagen. Der Lauf wurde an dieser Stelle "
        "abgebrochen.",
        ("In den Traces der Automation bzw. des Skripts nachsehen, welcher Schritt scheitert.",
         "Soll der Lauf trotz Fehler weitergehen, am Schritt „Bei Fehler fortsetzen“ einschalten."),
        schluessel="gruppe:name", fenster=7, warn_ab=20, icon="mdi:script-text-outline", sammeln=("grund",),
    ),
    Regel(
        "fehlt", "automation", "Aktion verweist auf etwas, das fehlt: {s}",
        _r(r"Referenced (?P<was>entities|devices|areas|floors|labels) (?P<liste>.+?) are missing or not currently "
           r"available"),
        "Eine Automation, ein Skript oder ein Dashboard-Knopf ruft eine Aktion für etwas auf, das es nicht (mehr) "
        "gibt oder das gerade nicht verfügbar ist. Die Aktion läuft dann ins Leere.",
        ("Oben in der Suche von Home Assistant den Namen eingeben: Wo wird er noch verwendet?",
         "Umbenannte Entität dort eintragen oder den alten Verweis löschen."),
        schluessel="gruppe:liste", schwelle=2, fenster=7, icon="mdi:link-variant-off",
    ),
    Regel(
        "vorlage", "automation", "Fehler in einer Vorlage: {s}",
        _r(r"Error rendering.*? template(?: for (?P<entity>[\w.]+))?|^Template variable (?:error|warning): "
           r"(?P<grund>.*)|TemplateError\b|UndefinedError: |Error evaluating (?:condition|template)|"
           r"Error parsing value", re.S),
        "Eine Vorlage (Template) konnte nicht ausgerechnet werden – meist, weil eine Entität noch keinen Wert hat "
        "oder ein Name nicht mehr stimmt. Der Sensor zeigt dann „nicht verfügbar“ oder die Bedingung gilt als "
        "nicht erfüllt.",
        ("Die Vorlage unter Werkzeuge → Vorlage testen.",
         "Fehlende Werte abfangen, z. B. mit | float(0) oder einer Verfügbarkeits-Bedingung."),
        schluessel="gruppe:entity", schwelle=2, fenster=7, warn_ab=100, icon="mdi:code-braces", sammeln=("grund",),
    ),
    Regel(
        "aktion_fehler", "automation", "Aktion schlägt fehl: {s}",
        _r(r"Error during (?:service|action) call to (?P<dienst>[\w.]+)(?: with target .*?)?: (?P<grund>.*)", re.S),
        "Eine Aktion, die aus einem Dashboard oder der App aufgerufen wurde, ist fehlgeschlagen.",
        ("In den Beispielen steht der Grund. Oft ist das Gerät gerade nicht erreichbar.",),
        schluessel="gruppe:dienst", schwelle=2, fenster=7, icon="mdi:gesture-tap-button", sammeln=("grund",),
    ),
    Regel(
        "ungueltig", "automation", "Ungültige Konfiguration: {s}",
        _r(r"Invalid config for (?:\[|')?(?P<i>[\w.]+)|(?:extra keys not allowed|required key not provided) @ data"),
        "Ein Teil der Konfiguration ist fehlerhaft und wurde beim Laden übersprungen. Was dort eingerichtet ist "
        "(Automation, Sensor, Integration), läuft nicht.",
        ("Unter Werkzeuge → YAML → „Konfiguration prüfen“ zeigt Home Assistant Datei und Zeile.",),
        stufe="warnung", fenster=7, icon="mdi:file-alert-outline",
    ),
    # ---- Vor dem nächsten Update
    Regel(
        "veraltet", "update", "{s} nutzt etwas, das Home Assistant abschaltet",
        _r(r"will stop working in Home Assistant (?P<v>\d{4}\.\d+)|will be removed in (?:HA Core|Home Assistant"
           r"(?: Core)?) (?P<v2>\d{4}\.\d+)|deprecated\b", I),
        "Die Integration verwendet eine Schnittstelle von Home Assistant, die abgekündigt ist. Heute läuft sie "
        "noch; ab der genannten Version funktioniert sie nicht mehr oder nur noch teilweise.",
        ("Vor dem Update auf diese Version prüfen, ob es eine neuere Fassung der Integration gibt.",
         "Gibt es keine, beim Autor nachfragen – oder mit dem Update von Home Assistant warten.",
         "Bei eigenen (peBs-)Integrationen: Claude bitten, die Stelle anzupassen."),
        fenster=30, wieder_ab=100000, stufe="info", icon="mdi:calendar-alert-outline",
    ),
    Regel(
        "app_veraltet", "update", "App {s} nutzt veraltete Angaben",
        _r(r"App '(?P<app>[^']+)' uses (?:deprecated|legacy) (?P<was>.*)"),
        "Die App beschreibt sich mit Angaben, die der Supervisor künftig nicht mehr annimmt. Sie läuft weiter, bis "
        "der Supervisor das abschaltet; dann lässt sie sich womöglich nicht mehr aktualisieren.",
        ("Prüfen, ob es ein Update der App gibt.", "Sonst beim Autor der App melden."),
        quellen=("supervisor",), schluessel="gruppe:app", stufe="info", fenster=30, wieder_ab=100000,
        icon="mdi:package-variant-closed-remove", sammeln=("was",),
    ),
    # ---- Dashboards & Karten
    Regel(
        "karte_fehler", "karten", "Fehler in einer Karte: {s}",
        _r(r"(?:Uncaught error from (?P<browser>[^\n]+)\n)?(?P<fehler>[^\n]*)", re.S),
        "Im Browser oder in der App ist beim Anzeigen eines Dashboards ein Fehler aufgetreten. Die Karte bleibt "
        "dann leer, zeigt einen roten Kasten oder reagiert nicht.",
        ("Im Marketplace nachsehen, ob es eine neuere Version der Karte gibt.",
         "Nach einem Update den Frontend-Cache leeren.",
         "Bleibt es, beim Autor der Karte melden – mit der Fehlerzeile aus den Beispielen."),
        logger=_r(r"^frontend\."), schluessel="gruppe:karte", schwelle=3, fenster=7, warn_ab=200,
        icon="mdi:view-dashboard-remove-outline", sammeln=("browser", "fehler"),
    ),
    # ---- Integrationen
    Regel(
        "einrichtung", "integration", "{s} konnte nicht geladen werden",
        _r(r"Error (?:setting up|migrating) entry (?P<titel>.+?) for (?P<i>\w+)|"
           r"Setup failed for (?:custom integration )?'(?P<i2>\w+)'|"
           r"Unable to (?:set up dependencies of|prepare setup for platform) '(?P<i3>[\w.]+)'|"
           r"Config entry '(?P<titel2>.+?)' for (?P<i4>\w+) integration (?:not ready yet|could not authenticate)|"
           r"Error while setting up (?P<i5>\w+) platform for (?P<domain>\w+)|"
           r"Integration '(?P<i6>\w+)' not found"),
        "Die Integration (oder einer ihrer Einträge) ist beim Start nicht geladen worden. Ihre Geräte und "
        "Entitäten sind bis dahin „nicht verfügbar“. Bei „not ready yet“ versucht Home Assistant es von selbst "
        "weiter.",
        ("Unter Einstellungen → Geräte & Dienste steht am Eintrag der Grund.",
         "Gerät bzw. Dienst prüfen, dann am Eintrag „Neu laden“."),
        stufe="warnung", fenster=7, wieder_ab=3, icon="mdi:puzzle-remove",
    ),
    Regel(
        "entitaet_fehler", "integration", "{s}: Entität konnte nicht angelegt werden",
        _r(r"Error adding entity (?P<entity>[\w.]+) for domain (?P<domain>\w+) with platform (?P<i>\w+)"),
        "Eine Entität dieser Integration ist beim Laden fehlgeschlagen und fehlt deshalb in Home Assistant.",
        ("Gibt es eine neuere Version der Integration, sie installieren.",
         "Sonst beim Autor melden – der genaue Fehler steht in den Beispielen."),
        fenster=7, wieder_ab=3, icon="mdi:shape-plus-outline", sammeln=("entity",),
    ),
    Regel(
        "ohne_kennung", "integration", "{s}: Entitäten ohne feste Kennung",
        _r(r"Platform (?P<i>\w+) does not generate unique IDs"),
        "Zwei Entitäten haben dieselbe Kennung; die zweite wird nicht angelegt.",
        ("Doppelte Einträge der Integration entfernen oder beim Autor melden.",),
        stufe="info", fenster=7, icon="mdi:identifier",
    ),
    Regel(
        "benachrichtigung", "verbindung", "Meldung kam nicht an: {s}",
        _r(r"Error sending notification to (?P<ziel>.+?)(?:: |$)"),
        "Eine Meldung an dieses Handy oder Tablet konnte nicht zugestellt werden.",
        ("Auf dem Gerät prüfen, ob die Home-Assistant-App angemeldet ist und Benachrichtigungen erlaubt sind.",
         "Wurde das Gerät ersetzt, den alten Eintrag unter Geräte & Dienste → Mobile App löschen."),
        schluessel="gruppe:ziel", schwelle=3, fenster=7, icon="mdi:message-alert-outline",
    ),
    # ---- System & Hardware (Supervisor)
    Regel(
        "app_absturz", "system", "App {s} ist abgestürzt oder wurde neu gestartet",
        _r(r"Watchdog found app (?P<app>.+?) is (?P<zustand>\w+), restarting|"
           r"App (?P<app2>.+?) exited with non-zero exit code (?P<code>\d+)|"
           r"Watchdog (?:restart of|cannot restart|gave up on) app (?P<app3>[^,!:]+?)(?: failed!|,|:| until|$)|"
           r"Watchdog found a problem with (?P<app4>\S+) application|"
           r"(?P<app5>\S+) watchdog reanimation failed"),
        "Die App hat sich unerwartet beendet; der Supervisor hat sie wieder gestartet (oder es versucht). Nach "
        "einem Neustart von Hand ist eine einzelne Meldung normal.",
        ("Einstellungen → Apps → die App → Protokoll: Dort steht, warum sie sich beendet hat.",
         "Kommt es mehrmals am Tag vor, Konfiguration und Speicherbedarf der App prüfen."),
        quellen=("supervisor",), schluessel="gruppe:app", fenster=7, warn_ab=6, wieder_ab=2,
        icon="mdi:restart-alert", sammeln=("code",),
    ),
    Regel(
        "core_absturz", "system", "Home Assistant hat nicht geantwortet oder wurde vom Wächter neu gestartet",
        _r(r"Watchdog missed .*Home Assistant Core|Home Assistant watchdog reanimation failed|"
           r"Watchdog cannot reanimate Home Assistant Core|Safe mode restart failed|"
           r"Home Assistant (?:Core )?has crashed|Home Assistant Core did not respond", I),
        "Der Supervisor hat Home Assistant mehrfach nicht erreicht. Bleibt die Antwort aus, startet er es neu – "
        "Automationen stehen so lange still.",
        ("Unter „Bremsen & Blockaden“ nachsehen, ob eine Integration Home Assistant anhält.",
         "Arbeitsspeicher prüfen (Einstellungen → System → Hardware).",
         "Passiert es während eines Backups oder Updates, ist eine einzelne Meldung unbedenklich."),
        quellen=("supervisor",), schluessel="fest", stufe="warnung", fenster=7, icon="mdi:heart-broken-outline",
    ),
    Regel(
        "system_zustand", "system", "Der Supervisor meldet einen kritischen Systemzustand",
        _r(r"unsupported environment|unhealthy state|more-info: https://www\.home-assistant\.io/more-info/"
           r"(?:unsupported|unhealthy)/(?P<grund>\w+)", I),
        "Der Supervisor stuft das System als „nicht unterstützt“ oder „nicht gesund“ ein. Updates und Backups "
        "können dann gesperrt sein.",
        ("Einstellungen → System → Reparaturen: Dort steht der Grund mit Anleitung.",),
        quellen=("supervisor",), schluessel="fest", stufe="warnung", fenster=7, icon="mdi:hospital-box-outline",
        sammeln=("grund",),
    ),
    Regel(
        "core_rauschen", "integration", "",
        _r(r"We found a custom integration \w+ which has not been tested by Home Assistant"),
        "", quellen=("core",), rauschen=True,
    ),
    Regel(
        "supervisor_rauschen", "system", "",
        _r(r"Can't read translations from|Ingress error: Cannot connect to host"),
        "", quellen=("supervisor",), rauschen=True,
    ),
    # ---- System & Hardware (Betriebssystem)
    Regel(
        "unterspannung", "system", "Unterspannung – das Netzteil ist zu schwach",
        _r(r"under-?voltage detected|undervoltage", I),
        "Die Versorgungsspannung ist eingebrochen. Das führt zu Abstürzen, Fehlern am Datenträger und "
        "USB-Geräten, die sich abmelden.",
        ("Ein kräftigeres Original-Netzteil und ein kurzes, dickes Kabel verwenden.",
         "USB-Geräte mit eigenem Strombedarf über einen Hub mit Netzteil anschließen."),
        quellen=("host",), schluessel="fest", stufe="warnung", fenster=7, icon="mdi:flash-alert",
    ),
    Regel(
        "speicher_voll", "system", "Arbeitsspeicher war voll – ein Programm wurde beendet",
        _r(r"out of memory: killed process \d+ \((?P<prozess>[^)]+)\)|invoked oom-killer|oom-kill:|"
           r"Memory cgroup out of memory", I),
        "Dem System ist der Arbeitsspeicher ausgegangen; es hat ein Programm zwangsweise beendet, um weiterlaufen "
        "zu können. Das kann Home Assistant selbst oder eine App getroffen haben.",
        ("Einstellungen → System → Hardware: Wer braucht wie viel Speicher?",
         "Speicherhungrige Apps (z. B. Code-Editor) nur bei Bedarf laufen lassen.",
         "Reicht es dauerhaft nicht, hilft mehr Arbeitsspeicher."),
        quellen=("host",), schluessel="fest", stufe="warnung", fenster=7, icon="mdi:memory", sammeln=("prozess",),
    ),
    Regel(
        "platz", "system", "Der Speicherplatz ist voll",
        _r(r"no space left on device", I),
        "Auf dem Datenträger ist kein Platz mehr. Home Assistant kann dann nichts mehr speichern – Datenbank, "
        "Backups und Updates schlagen fehl.",
        ("Einstellungen → System → Speicher: Was belegt den Platz?",
         "Alte Backups löschen und die Aufbewahrung der Datenbank verkürzen."),
        quellen=("host", "supervisor", "app", "core"), schluessel="fest", stufe="warnung", fenster=7,
        icon="mdi:harddisk-remove",
    ),
    Regel(
        "datentraeger", "system", "Fehler am Datenträger",
        _r(r"I/O error|EXT4-fs error|Buffer I/O error|blk_update_request|critical medium error|"
           r"Read-only file system|mmc\d+: .*?(?:timeout|error)|nvme\d*\w*: .*?(?:timeout|I/O|error)|"
           r"ata\d+(?:\.\d+)?: .*?(?:error|failed)", I),
        "Das Betriebssystem meldet Lese- oder Schreibfehler. Das ist ein Warnzeichen für einen Datenträger, der "
        "ausfällt, ein loses Kabel oder zu wenig Strom.",
        ("Sofort ein Backup anlegen und außerhalb des Geräts sichern.",
         "Kabel und Netzteil prüfen; bei wiederholten Fehlern den Datenträger tauschen."),
        quellen=("host",), schluessel="fest", stufe="warnung", fenster=7, icon="mdi:harddisk",
    ),
    Regel(
        "usb", "system", "USB-Gerät hat sich abgemeldet",
        _r(r"USB disconnect, device number|device descriptor read/\d+, error|device not accepting address|"
           r"cdc_acm .*?(?:failed|disconnect)", I),
        "Ein USB-Gerät (z. B. Funk-Stick für Zigbee oder Thread, Datenträger) hat die Verbindung verloren. Die "
        "zugehörige Integration ist so lange ohne Verbindung.",
        ("Stecker und Kabel prüfen; Funk-Sticks an einem kurzen Verlängerungskabel betreiben.",
         "Tritt es zusammen mit „Unterspannung“ auf, liegt es am Netzteil."),
        quellen=("host",), schluessel="fest", schwelle=2, fenster=7, icon="mdi:usb-port",
    ),
    Regel(
        "temperatur", "system", "Das Gerät wird zu heiß",
        _r(r"thermal.*?(?:throttl|critical)|cpu clock throttled|temperature above threshold|over-?temperature", I),
        "Der Prozessor wurde wegen Hitze gedrosselt. Home Assistant wird dadurch langsamer.",
        ("Für Luft am Gehäuse sorgen, Kühlkörper oder Lüfter nachrüsten.",),
        quellen=("host",), schluessel="fest", stufe="warnung", fenster=7, icon="mdi:thermometer-alert",
    ),
    Regel(
        "netz", "system", "Die Netzwerkverbindung des Geräts war unterbrochen",
        _r(r"\b(?:end|eth|enp|wlan|wlp)\w*: (?:Link is Down|NIC Link is Down|carrier lost)|"
           r"device \((?:end|eth|enp|wlan)\w*\): carrier: link connected|Link is Down", I),
        "Die Netzwerkschnittstelle von Home Assistant hat die Verbindung verloren. In dieser Zeit sind alle "
        "Geräte im Netz und das Internet nicht erreichbar.",
        ("Netzwerkkabel und den Anschluss an Router oder Switch prüfen.",),
        quellen=("host",), schluessel="fest", schwelle=2, fenster=7, icon="mdi:ethernet-off",
    ),
    Regel(
        "kernel_absturz", "system", "Ein Programm oder der Systemkern ist abgestürzt",
        _r(r"segfault at|core dumped|kernel BUG|BUG: |soft lockup|Oops:|Kernel panic|Unable to handle kernel", I),
        "Das Betriebssystem meldet einen Absturz. Einzelne Abstürze eines Programms sind meist folgenlos, "
        "wiederholte deuten auf defekten Speicher, Hitze oder Unterspannung.",
        ("In den Beispielen steht, welches Programm es war.",
         "Bei Wiederholung: Netzteil und Temperatur prüfen, das Betriebssystem aktualisieren."),
        quellen=("host",), schluessel="fest", stufe="warnung", fenster=7, icon="mdi:skull-outline",
    ),
    Regel(
        "dienst_fehler", "system", "Systemdienst ist fehlgeschlagen: {s}",
        _r(r"^(?P<dienst>[\w@.\\-]+\.service): (?:Failed with result|Main process exited, code=(?:killed|dumped))|"
           r"^Failed to start (?P<dienst2>.+?)\.?$"),
        "Ein Dienst des Betriebssystems ist ausgefallen oder ließ sich nicht starten.",
        ("Tritt es einmalig bei einem Neustart auf, ist es meist folgenlos.",
         "Bei Wiederholung das Betriebssystem aktualisieren."),
        quellen=("host",), logger=_r(r"^systemd"), schluessel="gruppe:dienst", schwelle=2, fenster=7,
        icon="mdi:cog-off-outline",
    ),
    Regel(
        "docker_fehler", "system", "Docker meldet Fehler",
        _r(r"level=(?:error|fatal)"),
        "Der Container-Dienst, unter dem Home Assistant und alle Apps laufen, meldet Fehler.",
        ("Einzelne Meldungen beim Neustart einer App sind normal.",
         "Bei vielen Meldungen den Speicherplatz prüfen und das Gerät neu starten."),
        quellen=("host",), logger=_r(r"^(?:dockerd|containerd)"), schluessel="fest", schwelle=10, warn_ab=200,
        wieder_ab=20, icon="mdi:docker",
    ),
    # ---- Zugang, Limit, Verbindung (für alle Integrationen)
    Regel(
        "zugang", "verbindung", "{s}: Anmeldung beim Dienst klappt nicht",
        _r(r"\b401\b|\b403\b|unauthori[sz]ed|authenticat\w* (?:failed|error|failure)|"
           r"auth(?:entication|orization)? ?(?:failed|revoked|expired|error|required)|"
           r"invalid (?:auth|credentials|token|api.?key|password|access)|token (?:has |is )?(?:expired|revoked|"
           r"invalid)|re-?auth|login failed|could not authenticate|REGISTRATION_ERROR", I),
        "Der Dienst oder das Gerät hat die Anmeldung von Home Assistant abgelehnt – Passwort geändert, Zugang "
        "abgelaufen oder Konto gesperrt. Bis das behoben ist, kommen keine neuen Daten.",
        ("Einstellungen → Geräte & Dienste: Steht am Eintrag „Erneut anmelden“, das zuerst.",
         "Sonst am Eintrag „Neu konfigurieren“ und die Zugangsdaten neu eingeben."),
        schwelle=2, fenster=7, warn_ab=30, wieder_ab=3, icon="mdi:key-alert-outline",
    ),
    Regel(
        "limit", "verbindung", "{s}: Der Dienst bremst – zu viele Abfragen",
        _r(r"\b429\b|rate.?limit|too many requests|quota (?:exceeded|reached)|throttl", I),
        "Der Dienst lässt nur eine bestimmte Zahl an Abfragen zu, und Home Assistant hat sie überschritten. Bis "
        "die Sperre abläuft, kommen keine neuen Daten.",
        ("In der Integration ein längeres Abfrage-Intervall wählen.",
         "Prüfen, ob dasselbe Konto noch woanders abgefragt wird (zweite Installation, andere App)."),
        schwelle=3, fenster=7, warn_ab=100, wieder_ab=10, icon="mdi:car-brake-alert",
    ),
    Regel(
        "verbindung", "verbindung", "{s} ist oft nicht erreichbar",
        _r(r"timed? ?out|timeout|cannot connect|can't connect|could not connect|unable to connect|"
           r"failed to connect|connection (?:refused|reset|aborted|closed|failed|lost|error)|"
           r"connect call failed|unreachable|not reachable|nicht erreichbar|network error|no route to host|"
           r"\bEOF\b|keepalive|reconnect|disconnected|server disconnected|name resolution|"
           r"host is down|Error fetching .*? data|Error requesting .*? data|no response|"
           r"failed to (?:refresh|fetch|update|retrieve|subscribe|request)|is (?:offline|unavailable)|"
           r"websocket closed|socket error|Error reading from socket", I),
        "Das Gerät oder der Dienst hat oft nicht geantwortet. Jede fehlgeschlagene Abfrage kostet Wartezeit, und "
        "die Entitäten springen auf „nicht verfügbar“. Automationen, die darauf warten, laufen dann nicht.",
        ("Ist das Gerät an und im Netz? Bei WLAN-Geräten den Empfang prüfen.",
         "Wird das Gerät gar nicht mehr gebraucht (z. B. saisonal), die Integration deaktivieren – dann hört das "
         "ständige Nachfragen auf.",
         "Einzelne Aussetzer bei Cloud-Diensten sind normal; dann „ignoriert“ wählen."),
        schwelle=10, warn_ab=150, wieder_ab=50, icon="mdi:lan-disconnect", sammeln=("adresse",),
    ),
    # ---- Auffangregeln
    Regel(
        "hintergrund", "integration", "{s}: unbehandelter Fehler im Hintergrund",
        _r(r"Error doing job: (?P<was>[^(\n]*)|Unhandled exception|Unexpected exception|Traceback \(most recent"),
        "Im Hintergrund ist ein Fehler aufgetreten, den niemand abgefangen hat. Was die Integration gerade tun "
        "wollte, ist nicht passiert.",
        ("Kommt es einmalig vor, ist es meist folgenlos.",
         "Bei Wiederholung die Integration aktualisieren oder beim Autor melden."),
        schwelle=2, fenster=7, warn_ab=50, wieder_ab=5, icon="mdi:bug-outline", sammeln=("was",),
    ),
    Regel(
        "supervisor_meldung", "system", "Meldungen des Supervisors: {s}",
        _r(r".", re.S),
        "Der Supervisor (er verwaltet Apps, Updates und Backups) hat wiederholt Warnungen oder Fehler gemeldet.",
        ("In den Beispielen steht, worum es geht.",
         "Volles Protokoll: Einstellungen → System → Protokolle → oben „Supervisor“ wählen."),
        quellen=("supervisor",), schluessel="logger", schwelle=5, warn_ab=100, wieder_ab=20,
        icon="mdi:home-assistant",
    ),
    Regel(
        "app_fehler", "system", "App {s} schreibt viele Fehler ins Protokoll",
        _r(r".", re.S),
        "Die App meldet in ihrem eigenen Protokoll wiederholt Fehler.",
        ("Einstellungen → Apps → die App → Protokoll ansehen.",
         "Ob es stört, hängt von der App ab: Läuft sie wie gewünscht, „ignoriert“ wählen."),
        quellen=("app",), schluessel="app", nur_schwer=True, schwelle=20, warn_ab=500, wieder_ab=100,
        icon="mdi:package-variant-closed-remove",
    ),
    Regel(
        "fehler", "integration", "{s} meldet wiederholt Fehler",
        _r(r".", re.S),
        "Die Integration hat mehrfach Fehler ins Protokoll geschrieben, die zu keiner der anderen Auswertungen "
        "passen.",
        ("In den Beispielen steht, worum es geht.",
         "Gibt es eine neuere Version der Integration, sie installieren; sonst beim Autor melden."),
        nur_schwer=True, schwelle=5, warn_ab=100, wieder_ab=20, icon="mdi:alert-octagon-outline",
    ),
    Regel(
        "warnungen", "integration", "{s} schreibt viele Warnungen",
        _r(r".", re.S),
        "Die Integration schreibt sehr viele Warnungen. Das muss kein Fehler sein, füllt aber das Protokoll und "
        "verdeckt wichtige Meldungen.",
        ("In den Beispielen steht, worum es geht.",
         "Stören die Meldungen nur, lässt sich die Protokollstufe der Integration auf „Fehler“ stellen "
         "(Geräte & Dienste → Integration → ⋮)."),
        stufe="info", schwelle=40, warn_ab=2000, wieder_ab=200, icon="mdi:alert-outline",
    ),
)

NACH_ID: dict[str, Regel] = {r.id: r for r in REGELN}

# Zusätzliche Regeln, deren Funde nicht aus einer einzelnen Zeile entstehen
ABGELEITET: tuple[Regel, ...] = (
    Regel(
        "zugriff_aussen", "sicherheit", "Abgewiesene Zugriffe von außen",
        _r(r"$^"),
        "Fremde Rechner im Internet haben versucht, ohne gültige Anmeldung auf Home Assistant zuzugreifen, und "
        "wurden abgewiesen. Einzelne Versuche stammen fast immer von automatischen Suchprogrammen, die jede "
        "erreichbare Adresse abklopfen.",
        ("Unter „Sicherheit“ stehen die Adressen und was sie aufrufen wollten.",
         "Für alle Benutzer die Zwei-Faktor-Anmeldung einschalten (Profil → Sicherheit).",
         "Einzelne Versuche sind normal – dann „nichts zu tun“ wählen. Gehäufte Versuche einer Adresse meldet "
         "die Auswertung gesondert."),
        schluessel="fest", stufe="info", fenster=7, wieder_ab=10, icon="mdi:shield-alert-outline",
    ),
    Regel(
        "zugriff_gehaeuft", "sicherheit", "Viele Anmeldeversuche von {s}",
        _r(r"$^"),
        "Von dieser Adresse kamen an einem Tag mehrere abgewiesene Anmeldungen. Das ist kein zufälliger "
        "Treffer eines Suchprogramms mehr, sondern gezieltes Probieren – oder ein eigenes Gerät mit alter "
        "Anmeldung.",
        ("Prüfen, ob die Adresse zu einem eigenen Gerät oder Dienst gehört.",
         "Sonst die automatische Sperre einschalten: in configuration.yaml unter http: "
         "login_attempts_threshold: 5 – danach sperrt Home Assistant eine Adresse nach 5 Fehlversuchen.",
         "Sichere Passwörter und Zwei-Faktor-Anmeldung für alle Benutzer."),
        schluessel="gruppe:ip", stufe="warnung", fenster=7, wieder_ab=5, icon="mdi:shield-alert",
    ),
    Regel(
        "zugriff_heim", "sicherheit", "Ein Gerät im Heimnetz wird abgewiesen: {s}",
        _r(r"$^"),
        "Ein Gerät aus dem eigenen Netz meldet sich mit einer ungültigen Anmeldung. Meist ist es ein Tablet, "
        "Handy oder Dienst, dessen Anmeldung abgelaufen ist oder das einen gelöschten Zugangsschlüssel benutzt.",
        ("Im Router nachsehen, welches Gerät diese Adresse hat.",
         "Dort neu anmelden bzw. den Zugangsschlüssel (Token) erneuern."),
        schluessel="gruppe:ip", schwelle=3, fenster=7, warn_ab=200, wieder_ab=5, icon="mdi:tablet-dashboard",
    ),
    Regel(
        "start_langsam", "tempo", "{s} braucht beim Start lange",
        _r(r"$^"),
        "Beim letzten Start von Home Assistant hat diese Integration besonders lange gebraucht. Bis sie fertig "
        "ist, fehlen ihre Geräte – und der Start insgesamt dauert länger.",
        ("Prüfen, ob das Gerät bzw. der Dienst der Integration erreichbar ist.",
         "Unter „Tempo“ steht der Vergleich mit den anderen Integrationen und den letzten Starts."),
        stufe="info", fenster=14, wieder_ab=100000, icon="mdi:rocket-launch-outline",
    ),
)
NACH_ID.update({r.id: r for r in ABGELEITET})

# ---------------------------------------------------------------- Hilfen

_SICHER = re.compile(r"[a-z0-9._@-]{1,48}")


def kennung(schluessel: str) -> str:
    """Schlüssel als Teil einer Kennung (nur ASCII): kurz und lesbar, sonst eine Prüfsumme."""
    s = str(schluessel or "").strip().lower()
    if not s:
        return ""
    if _SICHER.fullmatch(s):
        return s
    return "x" + hashlib.sha1(s.encode("utf-8")).hexdigest()[:12]  # noqa: S324 – Kennung, keine Sicherheit


def fund_id(regel: Regel | str, schluessel: str = "") -> str:
    rid = regel if isinstance(regel, str) else regel.id
    k = kennung(schluessel)
    return f"{rid}:{k}" if k else rid


_HEIMNETZE = tuple(ipaddress.ip_network(n) for n in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "169.254.0.0/16", "100.64.0.0/10",
    "fc00::/7", "fe80::/10", "::1/128"))


def ip_art(adresse: str) -> str:
    """heim (eigenes Netz, auch Apps auf demselben Gerät und VPN-Adressen), aussen (Internet) oder unklar."""
    try:
        ip = ipaddress.ip_address(str(adresse).strip().strip("[]"))
    except ValueError:
        return "unklar"
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return "heim" if any(ip.version == netz.version and ip in netz for netz in _HEIMNETZE) else "aussen"


_AUS_KLASSE = re.compile(r"^(?:custom_components|homeassistant\.components)\.(\w+)")
_AUS_PFAD = re.compile(r"(?:custom_components|homeassistant/components|/components)/(\w+)/")
_ADRESSE = re.compile(r"(?<![\d.])((?:\d{1,3}\.){3}\d{1,3})(?![\d.])")
_VERALTET_WER = (
    re.compile(r"custom integration '(\w+)'"),
    re.compile(r"author of the '(\w+)' custom integration"),
    re.compile(r"was used from (\w+)"),
    re.compile(r"\bintegration '(\w+)'"),
    re.compile(r"custom_components[./](\w+)"),
)
_VERALTET_BIS = re.compile(r"(?:stop working in Home Assistant|removed in (?:HA Core|Home Assistant(?: Core)?)) "
                           r"(\d{4}\.\d{1,2})", re.I)
_KARTE = (
    re.compile(r"/(?:local|hacsfiles)/(?:community/)?([\w.-]+)/[\w.-]+\.js"),
    re.compile(r"/local/([\w.-]+)\.js"),
    re.compile(r"/([\w-]+?)(?:_dateien|_static|_frontend)?/[\w.-]+\.js"),
)
_WARTET = re.compile(r"\('(\w+)',")


def integration_von(e: Eintrag, umfeld: Umfeld) -> str:
    """Zu welcher Integration (bzw. welchem Programm) eine Zeile gehört."""
    if e.quelle.startswith("app:"):
        slug = e.quelle[4:]
        return umfeld.apps.get(slug) or slug
    if e.quelle == "supervisor":
        return "Supervisor"
    if e.quelle == "host":
        return e.name or "System"
    name = e.name or ""
    if m := _AUS_KLASSE.match(name):
        return m.group(1)
    if name.startswith("frontend."):
        return "frontend"
    if name == "homeassistant" or name.startswith("homeassistant."):
        if m := _AUS_PFAD.search(e.pfad or ""):
            return m.group(1)
        return "core"
    for anfang, integration in umfeld.logger.items():
        if name == anfang or name.startswith(anfang + "."):
            return integration
    if m := _AUS_PFAD.search(e.pfad or ""):
        return m.group(1)
    return name.split(".", 1)[0] or "core"


def _aus_entitaet(entity: str, umfeld: Umfeld) -> str:
    if umfeld.entitaet:
        try:
            if gefunden := umfeld.entitaet(entity):
                return gefunden
        except Exception:  # noqa: BLE001 – die Auskunft darf die Auswertung nicht stören
            pass
    return entity


def _kurz(text: str, laenge: int = 90) -> str:
    t = " ".join(str(text or "").split())
    return t if len(t) <= laenge else t[: laenge - 1] + "…"


def _passt_quelle(regel: Regel, quelle: str) -> bool:
    art = quelle.split(":", 1)[0]
    return art in regel.quellen


def flut_name(e: Eintrag, umfeld: Umfeld) -> str:
    """Unter welchem Namen die Zeile in der Log-Flut zählt."""
    i = integration_von(e, umfeld)
    if e.quelle == "host":
        return f"System: {i}"
    if e.quelle.startswith("app:"):
        return f"App: {i}"
    return i


def einordnen(e: Eintrag, umfeld: Umfeld | None = None) -> list[Treffer]:
    """Treffer einer Zeile (meist einer, bei „Waiting for integrations“ einer je Integration; leer = nur Flut)."""
    umfeld = umfeld or Umfeld()
    if e.name.startswith(EIGEN):
        return []
    text = e.text or ""
    voll = f"{text}\n{e.ausnahme}" if e.ausnahme else text
    schwer = e.stufe in SCHWER
    for regel in REGELN:
        if not _passt_quelle(regel, e.quelle):
            continue
        if regel.logger and not regel.logger.search(e.name or ""):
            continue
        if regel.nur_schwer and not schwer:
            continue
        # Auffangregeln für Home Assistant und den Supervisor nur ab Warnung
        if regel.id in ("fehler", "warnungen", "supervisor_meldung") and e.stufe not in ("WARNING", *SCHWER):
            continue
        # Die Verbindungs-, Zugangs- und Limit-Regeln gelten nur für Home Assistant und Apps mit erkannter Stufe
        if regel.id in ("zugang", "limit", "verbindung", "hintergrund") and e.stufe not in ("WARNING", *SCHWER):
            continue
        m = regel.muster.search(voll if regel.id in ("verbindung", "zugang", "limit", "hintergrund") else text)
        if not m:
            continue
        if regel.rauschen:
            return []
        g = {k: v for k, v in m.groupdict().items() if v}
        return _treffer(regel, e, g, umfeld, voll)
    return []


def _treffer(regel: Regel, e: Eintrag, g: dict[str, str], umfeld: Umfeld, voll: str) -> list[Treffer]:
    integration = integration_von(e, umfeld)
    # Integration aus dem Text, wenn die Zeile von einem Helfer des Kerns stammt
    for name in ("i", "i2", "i3", "i4", "i5", "i6"):
        if g.get(name):
            integration = g[name].split(".", 1)[0]
            break
    else:
        if g.get("klasse") and (m := _AUS_KLASSE.match(g["klasse"])):
            integration = m.group(1)
        elif g.get("datei") and (m := _AUS_PFAD.search("/" + g["datei"])):
            integration = m.group(1)
    for alt, neu in (("entity2", "entity"), ("entity3", "entity"), ("entity4", "entity"), ("app2", "app"),
                     ("app3", "app"), ("app4", "app"), ("app5", "app"), ("client2", "client"),
                     ("dienst2", "dienst"), ("titel2", "titel"), ("v2", "v")):
        if g.get(alt) and not g.get(neu):
            g[neu] = g[alt]

    if regel.id == "start_wartet":
        # Beim Start warten oft Dutzende Integrationen aufeinander – das allein ist kein Befund. Gezählt wird nur für
        # die Log-Flut; wer wirklich lange braucht, zeigen die gemessenen Startzeiten (Reiter „Tempo“).
        return []

    if regel.id in ("anmeldung", "ssh_anmeldung"):
        ip = g.get("ip") or g.get("host") or ""
        werte = {"ip": ip, "host": g.get("host", "") if g.get("ip") else "", "url": _kurz(g.get("url", ""), 120),
                 "agent": _kurz(g.get("agent", ""), 160), "dienst": "SSH" if regel.id == "ssh_anmeldung" else "Web"}
        return [Treffer(regel, ip, integration, {k: v for k, v in werte.items() if v})]

    bis = ""
    if regel.id == "veraltet":
        for muster in _VERALTET_WER:
            if m := muster.search(voll):
                integration = m.group(1)
                break
        if m := _VERALTET_BIS.search(voll):
            bis = m.group(1)
    if regel.id == "karte_fehler":
        for muster in _KARTE:
            if m := muster.search(voll):
                g["karte"] = m.group(1)
                break
        else:
            g["karte"] = "Home Assistant"
    if regel.id in ("langsam_abfrage",) and g.get("entity") and not g.get("i"):
        integration = _aus_entitaet(g["entity"], umfeld)
    if regel.id == "verbindung" and (m := _ADRESSE.search(voll)) and ip_art(m.group(1)) == "heim":
        g["adresse"] = m.group(1)
    if regel.id == "langsam_start" and g.get("plattform"):
        integration = g["plattform"]  # „Setup of sensor platform fritz“ → fritz, nicht „sensor“
    if regel.id == "aktion_fehler" and g.get("dienst"):
        integration = g["dienst"].split(".", 1)[0]

    if regel.schluessel == "fest":
        schluessel = ""
    elif regel.schluessel == "app":
        schluessel = integration
    elif regel.schluessel == "logger":
        schluessel = (e.name or "supervisor").removeprefix("supervisor.")
    elif regel.schluessel.startswith("gruppe:"):
        schluessel = _kurz(g.get(regel.schluessel[7:], "") or integration, 80)
    else:
        schluessel = integration
    if regel.schluessel == "gruppe:app" and e.quelle == "supervisor":
        schluessel = schluessel.strip().strip("'\"")

    zahl = None
    if regel.zahl and g.get(regel.zahl):
        try:
            zahl = float(g[regel.zahl])
        except ValueError:
            zahl = None
    werte = {k: _kurz(g[k], 160) for k in regel.sammeln if g.get(k)}
    return [Treffer(regel, schluessel, integration, werte, zahl, bis)]


def monate_bis(ha_version: str, bis: str) -> int | None:
    """Monate von der laufenden Version bis zur Version, ab der etwas nicht mehr geht (z. B. 2026.12 → 2027.5 = 5)."""
    def teile(v: str) -> tuple[int, int] | None:
        m = re.match(r"(\d{4})\.(\d{1,2})", str(v or ""))
        return (int(m.group(1)), int(m.group(2))) if m else None

    a, b = teile(ha_version), teile(bis)
    if not a or not b:
        return None
    return (b[0] - a[0]) * 12 + (b[1] - a[1])
