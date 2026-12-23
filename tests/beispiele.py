"""Beispielzeilen für die Tests – im Wortlaut wie echte Logzeilen, aber mit erfundenen Adressen und Namen
(Adressen aus den Dokumentationsbereichen 203.0.113.x / 198.51.100.x bzw. 192.168.1.x)."""

from __future__ import annotations

from pebs_logs_auswertung.regeln import Eintrag

T0 = 1_800_000_000.0  # fester Zeitpunkt


def core(name: str, text: str, stufe: str = "WARNING", zeit: float = T0, ausnahme: str = "", pfad: str = "") -> Eintrag:
    return Eintrag(zeit, "core", stufe, name, text, ausnahme, pfad)


BAN = "homeassistant.components.http.ban"
ANMELDUNG_AUSSEN = core(BAN, "Login attempt or request with invalid authentication from host.example.net "
                             "(203.0.113.7). Requested URL: '/api/'. (Mozilla/5.0 (X11; Linux x86_64))")
ANMELDUNG_OHNE_NAMEN = core(BAN, "Login attempt or request with invalid authentication from 198.51.100.9. "
                                 "Requested URL: '/auth/login_flow/abc'. (curl/8.0)")
ANMELDUNG_HEIM = core(BAN, "Login attempt or request with invalid authentication from tablet.fritz.box "
                           "(192.168.1.50). Requested URL: '/api/websocket'. (Home Assistant/2026.1 (Android))")
GESPERRT = core(BAN, "Banned IP 203.0.113.7 for too many login attempts")

BLOCKIERT = core("homeassistant.util.loop",
                 "Detected blocking call to import_module with args ('tzdata.zoneinfo.Europe',) inside the event loop "
                 "by custom integration 'beispiel' at custom_components/beispiel/plan.py, line 96: local = now() "
                 "(offender: /usr/local/lib/python3.14/importlib/resources/_common.py, line 82: return x), please "
                 "create a bug report at https://github.com/beispiel/ha-beispiel/issues")
BLOCKIERT_ALT = core("homeassistant.util.loop",
                     "Detected blocking call to open with args ('/config/x.json',) in "
                     "/config/custom_components/anders/api.py, line 12: f = open(p) inside the event loop; This is "
                     "causing stability issues. Please create a bug report at https://example.org")
LANGSAM_START = core("homeassistant.setup", "Setup of zha is taking over 10 seconds.")
LANGSAM_PLATTFORM = core("homeassistant.components.sensor", "Setup of sensor platform fritz is taking over 10 seconds.")
NICHT_GEPRUEFT = core("homeassistant.loader",
                      "We found a custom integration beispiel which has not been tested by Home Assistant. This "
                      "component might cause stability problems, be sure to disable it if you experience issues")
START_WARTET = core("homeassistant.bootstrap",
                    "Waiting for integrations to complete setup: {('workday', '01ABC'): 1062269.27, "
                    "('zha', '01DEF'): 1062278.01, ('withings', '01GHI'): 1062280.11}")
LANGSAM_ZUSTAND = core("homeassistant.helpers.entity",
                       "Updating state for sensor.pebs_beispiel (<class 'custom_components.beispiel.sensor."
                       "BeispielSensor'>) took 0.975 seconds. Please create a bug report at https://example.org")
LANGSAM_ABFRAGE = core("homeassistant.helpers.entity", "Update of sensor.aussen_temperatur is taking over 10 seconds")
UEBERSPRUNGEN = core("homeassistant.components.automation.esstisch", "Licht Esstisch umschalten: Already running")
ATTRIBUTE = core("homeassistant.components.recorder.db_schema",
                 "State attributes for sensor.grosse_liste exceed maximum size of 16384 bytes. This can cause "
                 "database performance issues; Attributes will not be stored")
ZAEHLER = core("homeassistant.components.sensor.recorder",
               "Entity sensor.zaehler_phase_c from integration shelly has state class total_increasing, but its "
               "state is not strictly increasing. Triggered by state 104.92471 (previous state: 104.92477)")
EINHEIT = core("homeassistant.components.number",
               "Entity number.wallbox_leistung (<class 'custom_components.wallbox.number.Zahl'>) is using native "
               "unit of measurement 'W' which is not a valid unit for the device class ('energy') it is using; "
               "expected one of ['GJ', 'kWh']")
FEHLT = core("homeassistant.helpers.service",
             "Referenced entities weather.alt are missing or not currently available")
AKTION = core("homeassistant.components.websocket_api.http.connection",
              "[544209625456] Error during service call to beispiel.plan_lesen: Could not read schedules", "ERROR")
VERALTET = core("homeassistant.helpers.frame",
                "Detected that custom integration 'sonoff' sets `DeviceInfo['hw_version']`; set the attribute "
                "instead, which is deprecated as device infos are dataclasses at custom_components/sonoff/core/"
                "entity.py, line 101: x. This will stop working in Home Assistant 2027.12.0, please create a bug "
                "report at https://example.org")
VERALTET_KONSTANTE = core("homeassistant.config_entries",
                          "The deprecated constant CONN_CLASS_LOCAL_PUSH was used from wattpilot. It will be removed "
                          "in HA Core 2027.5.0. Please report it to the author of the 'wattpilot' custom integration")
KARTE = core("frontend.js.modern.202611257",
             "Uncaught error from Chrome 161.0.0.0 on Android 10\nTypeError: Cannot read properties of null "
             "(reading 'waste')\nBeispielKarte._chip (/local/community/energie-karte/energie-karte.js:2375:62)",
             "ERROR")
ENTITAET = core("homeassistant.components.sensor",
                "Error adding entity sensor.wallbox_ortszeit for domain sensor with platform wattpilot", "ERROR",
                ausnahme="ValueError: Invalid datetime")
MELDUNG = core("homeassistant.components.mobile_app.notify", "Error sending notification to HandyBeispiel", "ERROR")
VERBINDUNG = core("custom_components.tuya_local.device",
                  "Failed to refresh device state for LED-Leiste. Device reported error 901: Network Error: Unable "
                  "to Connect", "ERROR")
VERBINDUNG_IP = core("custom_components.sunriser.coordinator",
                     "SunRiser at 192.168.1.20: weather read failed 3 consecutive times; retaining previous data: "
                     "Cannot connect to host 192.168.1.20:80 ssl:default [Connect call failed ('192.168.1.20', 80)]")
VERBINDUNG_KERN = core("homeassistant.components.fronius.solar_net",
                       "Error fetching fronius_power_flow_192.168.1.21 data: An error occurred while attempting to "
                       "fetch data: Request to http://192.168.1.21/solar_api/v1/x.fcgi timed out", "ERROR")
BIBLIOTHEK = core("pychromecast.socket_client",
                  "[TV(192.168.1.22):8009] Error reading from socket: [Errno 104] Connection reset by peer", "ERROR")
ZUGANG = core("custom_components.beispiel.api", "Request failed: 401 Unauthorized – token expired", "ERROR")
LIMIT = core("custom_components.beispiel.api", "Got 429 Too Many Requests, backing off")
HINTERGRUND = core("homeassistant", "Error doing job: Task exception was never retrieved (task: None)", "ERROR",
                   ausnahme="AssertionError", pfad="/usr/src/homeassistant/homeassistant/components/dhcp/__init__.py")
FEHLER = core("custom_components.auto.api", "API call failed: return code: 4, message: please try again later",
              "ERROR")
WARNUNG = core("custom_components.auto", "since-charge counters reset without a charge -- ignoring it")
EIGENE = core("custom_components.pebs_logs_auswertung.koordinator", "Timeout beim Lesen des Journals", "ERROR")


def supervisor(name: str, text: str, stufe: str = "WARNING", zeit: float = T0) -> Eintrag:
    return Eintrag(zeit, "supervisor", stufe, name, text)


APP_NEUSTART = supervisor("supervisor.apps.app", "Watchdog found app evcc is failed, restarting...")
APP_CODE = supervisor("supervisor.apps.app", "App evcc exited with non-zero exit code 1", "ERROR")
INGRESS = supervisor("supervisor.api.ingress",
                     "Ingress error: Cannot connect to host 172.30.32.1:7070 ssl:default", "ERROR")
APP_VERALTET = supervisor("supervisor.apps.validate", "App 'Beispiel2MQTT' uses deprecated 'arch' values: ['armv7']")
SUP_SONST = supervisor("supervisor.docker.interface", "Can't pull image for something: 500", "ERROR")
SUP_INFO = supervisor("supervisor.resolution.check", "System checks complete", "INFO")
CORE_WAECHTER = supervisor("supervisor.misc.tasks",
                           "Watchdog missed 3 Home Assistant Core API responses in a row. Restarting Home Assistant "
                           "Core!", "ERROR")


def host(name: str, text: str, zeit: float = T0) -> Eintrag:
    return Eintrag(zeit, "host", "", name, text)


UNTERSPANNUNG = host("kernel", "hwmon hwmon1: Undervoltage detected!")
OOM = host("kernel", "Out of memory: Killed process 4242 (python3) total-vm:1000kB")
EA_FEHLER = host("kernel", "blk_update_request: I/O error, dev sda, sector 123456 op 0x1:(WRITE)")
USB = host("kernel", "usb 1-1.3: USB disconnect, device number 5")
BLUETOOTH = host("bluetoothd", "Path /org/bleak/73/544209623072 reserved for Adv Monitor app :1.52")
DIENST = host("systemd", "beispiel.service: Failed with result 'exit-code'.")


def app(slug: str, text: str, stufe: str = "", zeit: float = T0) -> Eintrag:
    return Eintrag(zeit, f"app:{slug}", stufe, "", text)


SSH = app("a0d7b954_ssh", "Failed password for invalid user admin from 203.0.113.44 port 51234 ssh2")
MQTT = app("core_mosquitto", "1766500000: Client steckdose-7 disconnected, not authorised.")
APP_FEHLER = app("beispiel_app", "[ERROR] Datenbank antwortet nicht", "ERROR")
APP_INFO = app("beispiel_app", "[INFO] alles gut", "INFO")
