"""peBs Logs-Auswertung – die Logs von Home Assistant nach Angriffsversuchen, Bremsen, Blockaden und Fehlern
durchsuchen und als Hinweise zum Abhaken zeigen.

Gelesen wird das Protokoll von Home Assistant (mitgeschrieben, sobald etwas als Warnung oder Fehler ins Log geht) und –
mit Supervisor – die Journale von System, Supervisor und Apps. Es werden keine eigenen Zugangsdaten gebraucht und
nichts im System verändert – außer dem Neustart, den du über die Neustart-Zentrale auslöst. Die Karte ``custom:pebs-logs-auswertung-karte`` wird automatisch auf allen Dashboards
geladen. Logs können Adressen und Namen enthalten: Karte und Dienste sind nur für Administratoren.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import voluptuous as vol
from homeassistant.components import frontend, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse, callback
from homeassistant.exceptions import ServiceValidationError, Unauthorized
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.typing import ConfigType

from . import stillstand
from .const import (
    DIENST_AUSWERTEN,
    DIENST_DATEN,
    DIENST_DIAGNOSE,
    DIENST_ASSISTENT_ENTSCHEIDEN,
    DIENST_ASSISTENT_OFFEN,
    DIENST_EINTRAG_ERLEDIGT,
    DIENST_HINWEIS_ANTWORT,
    DIENST_HINWEISE_ANTWORT,
    DIENST_NEUSTART,
    DOMAIN,
    KARTE_URL,
    NAME,
    SIGNAL_NEU,
    SPEICHER_VERSION,
    STATIC_URL,
    WS_ABO,
    WS_DATEN,
)
from .hinweise import ALIAS as HINWEIS_ALIAS
from .hinweise import MEHRERE_MAX as HINWEISE_MAX
from .hinweise import STATUS as HINWEIS_STATUS
from .koordinator import LogsAuswertung

PLATFORMS = [Platform.SENSOR, Platform.BUTTON]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type LogsConfigEntry = ConfigEntry[LogsAuswertung]


def _datum(wert: Any) -> str:
    return cv.date(wert).isoformat()


SCHEMA_HINWEIS_ANTWORT = vol.Schema({
    vol.Required("id"): vol.All(cv.string, vol.Length(min=1, max=160)),
    vol.Required("status"): vol.Any(vol.In([*HINWEIS_STATUS, "spaeter", *HINWEIS_ALIAS]), vol.Match(r"^eigen:\S.{0,79}$")),
    vol.Optional("spaeter"): vol.Any(None, "", _datum),
})
_HINWEIS_ID = vol.All(cv.string, vol.Length(min=1, max=160))
_HINWEIS_STATUS = vol.Any(vol.In([*HINWEIS_STATUS, "spaeter", *HINWEIS_ALIAS]), vol.Match(r"^eigen:\S.{0,79}$"))
# Mehrere Hinweise auf einmal: ids + status (alle gleich) oder eintraege (je Hinweis eigener Zustand, für „Rückgängig“)
SCHEMA_HINWEISE_ANTWORT = vol.Schema({
    vol.Optional("ids", default=list): vol.All(cv.ensure_list, vol.Length(max=HINWEISE_MAX), [_HINWEIS_ID]),
    vol.Optional("status", default="erledigt"): _HINWEIS_STATUS,
    vol.Optional("spaeter"): vol.Any(None, "", _datum),
    vol.Optional("eintraege", default=list): vol.All(cv.ensure_list, vol.Length(max=HINWEISE_MAX), [vol.Schema({
        vol.Required("id"): _HINWEIS_ID,
        vol.Required("status"): _HINWEIS_STATUS,
        vol.Optional("spaeter"): vol.Any(None, "", _datum),
    })]),
})
# Der peBs Assistent hakt einen Hinweis ab, den Claude laut Rückfrage abhaken soll
SCHEMA_EINTRAG_ERLEDIGT = vol.Schema({
    vol.Required("ziel"): vol.All(cv.string, vol.Length(min=1, max=160)),
    vol.Optional("auftrag", default=""): vol.All(cv.string, vol.Length(max=40)),
    vol.Optional("grund", default=""): vol.All(cv.string, vol.Length(max=500)),
    vol.Optional("antwort", default=""): vol.All(cv.string, vol.Length(max=1000)),
    vol.Optional("rueckgaengig", default=False): cv.boolean,
    vol.Optional("ziele", default=list): vol.All(cv.ensure_list, vol.Length(max=20),
                                                 [vol.All(cv.string, vol.Length(max=160))]),
}, extra=vol.REMOVE_EXTRA)
# ohne Angabe die ganze Auswertung, sonst nur dieser Hinweis bzw. Neustart (für „Umsetzen lassen“)
SCHEMA_DATEN = vol.Schema({
    vol.Optional("hinweis"): vol.All(cv.string, vol.Length(max=160)),
    vol.Optional("neustart"): vol.All(cv.string, vol.Length(max=40)),
})
# Neustart-Zentrale: Claude-Chats tragen Wünsche ein, neu gestartet wird einmal für alle
SCHEMA_NEUSTART = vol.Schema({
    vol.Optional("aktion", default="stand"): vol.In(["stand", "wunsch", "zurueckziehen", "arbeite", "fertig",
                                                     "ausfuehren", "suchen", "abbrechen"]),
    vol.Optional("chat", default=""): vol.All(cv.string, vol.Length(max=200)),
    vol.Optional("was", default=""): vol.All(cv.string, vol.Length(max=1000)),
    vol.Optional("minuten"): vol.All(vol.Coerce(int), vol.Range(min=1, max=120)),
    vol.Optional("trotzdem", default=False): cv.boolean,
    vol.Optional("updates", default=list): vol.All(cv.entity_ids, vol.Length(max=300)),
    vol.Optional("empfohlene_updates", default=False): cv.boolean,
})


def _geladen(hass: HomeAssistant) -> LogsAuswertung | None:
    for eintrag in hass.config_entries.async_entries(DOMAIN):
        if eintrag.state is ConfigEntryState.LOADED:
            return eintrag.runtime_data
    return None


SCHEMA_ASSISTENT_OFFEN = vol.Schema({vol.Optional("mit_verworfen", default=False): cv.boolean})
SCHEMA_ASSISTENT_ENTSCHEIDEN = vol.Schema({
    vol.Required("gruppe"): vol.All(cv.string, vol.Length(max=40)),
    vol.Required("id"): vol.All(cv.string, vol.Length(max=160)),
    vol.Required("aktion"): vol.All(cv.string, vol.Length(max=40)),
    vol.Optional("werte"): vol.Any(None, dict), vol.Optional("trotzdem"): cv.boolean})


async def _erlaubt(hass: HomeAssistant, call: ServiceCall) -> LogsAuswertung:
    """Logs enthalten Adressen und Namen: Benutzer ohne Administratorrechte dürfen die Dienste nicht nutzen."""
    k = _geladen(hass)
    if k is None:
        raise ServiceValidationError(f"{NAME} ist nicht eingerichtet oder noch nicht geladen.")
    if call.context.user_id:
        benutzer = await hass.auth.async_get_user(call.context.user_id)
        if benutzer is None or not benutzer.is_admin:
            raise Unauthorized(context=call.context)
    return k


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Dienste und Websocket-Befehle einmalig anmelden (sie greifen auf den geladenen Eintrag zu)."""

    async def _auswerten(call: ServiceCall) -> ServiceResponse:
        k = await _erlaubt(hass, call)
        await k.async_benutzer_lesen()
        return await k.async_auswerten("Dienst")

    async def _daten(call: ServiceCall) -> ServiceResponse:
        return (await _erlaubt(hass, call)).einzeln(call.data.get("hinweis"), call.data.get("neustart"))

    async def _diagnose(call: ServiceCall) -> ServiceResponse:
        return (await _erlaubt(hass, call)).diagnose()

    async def _hinweis_antwort(call: ServiceCall) -> ServiceResponse:
        d = call.data
        return await (await _erlaubt(hass, call)).async_hinweis_antwort(d["id"], d["status"], d.get("spaeter") or None)

    async def _hinweise_antwort(call: ServiceCall) -> ServiceResponse:
        d = call.data
        return await (await _erlaubt(hass, call)).async_hinweise_antwort(d["eintraege"], d["ids"], d["status"],
                                                                         d.get("spaeter") or None)

    async def _eintrag_erledigt(call: ServiceCall) -> ServiceResponse:
        d = call.data
        return await (await _erlaubt(hass, call)).async_eintrag_erledigt(d["ziel"], d["auftrag"], d["grund"],
                                                                         d["antwort"], d["rueckgaengig"], d["ziele"])

    async def _neustart(call: ServiceCall) -> ServiceResponse:
        return await (await _erlaubt(hass, call)).async_neustart(dict(call.data), call.context)

    async def _assistent_offen(call: ServiceCall) -> ServiceResponse:
        try:
            return (await _erlaubt(hass, call)).assistent_offen()
        except Unauthorized:  # „Zu entscheiden“ sieht die ganze Familie – ohne Administratorrechte ist hier nichts dabei
            return {"ok": True, "name": NAME, "gruppen": []}

    async def _assistent_entscheiden(call: ServiceCall) -> ServiceResponse:
        d = call.data
        return await (await _erlaubt(hass, call)).async_assistent_entscheiden(d["gruppe"], d["id"], d["aktion"])

    optional, nur = SupportsResponse.OPTIONAL, SupportsResponse.ONLY
    hass.services.async_register(DOMAIN, DIENST_ASSISTENT_OFFEN, _assistent_offen, schema=SCHEMA_ASSISTENT_OFFEN,
                                 supports_response=nur)
    hass.services.async_register(DOMAIN, DIENST_ASSISTENT_ENTSCHEIDEN, _assistent_entscheiden,
                                 schema=SCHEMA_ASSISTENT_ENTSCHEIDEN, supports_response=optional)
    hass.services.async_register(DOMAIN, DIENST_AUSWERTEN, _auswerten, supports_response=optional)
    hass.services.async_register(DOMAIN, DIENST_DATEN, _daten, schema=SCHEMA_DATEN, supports_response=nur)
    hass.services.async_register(DOMAIN, DIENST_DIAGNOSE, _diagnose, supports_response=nur)
    hass.services.async_register(DOMAIN, DIENST_HINWEIS_ANTWORT, _hinweis_antwort, schema=SCHEMA_HINWEIS_ANTWORT,
                                 supports_response=optional)
    hass.services.async_register(DOMAIN, DIENST_HINWEISE_ANTWORT, _hinweise_antwort, schema=SCHEMA_HINWEISE_ANTWORT,
                                 supports_response=optional)
    hass.services.async_register(DOMAIN, DIENST_EINTRAG_ERLEDIGT, _eintrag_erledigt, schema=SCHEMA_EINTRAG_ERLEDIGT,
                                 supports_response=optional)
    hass.services.async_register(DOMAIN, DIENST_NEUSTART, _neustart, schema=SCHEMA_NEUSTART, supports_response=optional)
    websocket_api.async_register_command(hass, ws_daten)
    websocket_api.async_register_command(hass, ws_abonnieren)
    return True


# ---------------------------------------------------------------- Websocket (für die Karte)

@websocket_api.websocket_command({vol.Required("type"): WS_DATEN})
@websocket_api.async_response
async def ws_daten(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    k = _geladen(hass)
    if k is None:
        connection.send_error(msg["id"], "nicht_geladen", f"{NAME} ist nicht eingerichtet oder noch nicht geladen.")
        return
    if not connection.user.is_admin:
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED,
                              "Logs enthalten Adressen und Namen – nur für Administratoren.")
        return
    connection.send_result(msg["id"], {**k.ergebnis, "aenderung": k.aenderung})


@websocket_api.websocket_command({vol.Required("type"): WS_ABO})
@callback
def ws_abonnieren(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Meldet der Karte jede neue Auswertung (die Karte holt dann die Daten neu)."""

    @callback
    def neu() -> None:
        k = _geladen(hass)
        status = (k.status if k else {}) or {}
        connection.send_message(websocket_api.event_message(
            msg["id"], {"zustand": status.get("zustand"), "letzter_lauf": status.get("letzter_lauf"),
                        "aenderung": k.aenderung if k else 0}))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_NEU, neu)
    connection.send_result(msg["id"])


# ---------------------------------------------------------------- Eintrag

async def async_setup_entry(hass: HomeAssistant, entry: LogsConfigEntry) -> bool:
    k = LogsAuswertung(hass, entry)
    await k.async_start()
    await k.async_benutzer_lesen()
    entry.runtime_data = k
    await _karte_anmelden(hass)
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_optionen_geaendert))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: LogsConfigEntry) -> bool:
    ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok:
        await entry.runtime_data.async_stop()
        _karte_abmelden(hass)
    return ok


async def async_remove_entry(hass: HomeAssistant, entry: LogsConfigEntry) -> None:
    """Beim Entfernen die gespeicherte Auswertung löschen und die Entlastung des Speichers zurücknehmen."""
    if hass.data.get(DOMAIN, {}).pop("entlastet", None):
        stillstand.entlasten_aufheben()
    from homeassistant.helpers.storage import Store  # noqa: PLC0415

    await Store(hass, SPEICHER_VERSION, f"{DOMAIN}.{entry.entry_id}").async_remove()


async def _optionen_geaendert(hass: HomeAssistant, entry: LogsConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def _karte_anmelden(hass: HomeAssistant) -> None:
    """Karte ausliefern und auf allen Dashboards laden (keine Dashboard-Ressource nötig)."""
    merker = hass.data.setdefault(DOMAIN, {})
    if not merker.get("statisch"):
        await hass.http.async_register_static_paths(
            [StaticPathConfig(STATIC_URL, str(Path(__file__).parent / "frontend"), True)]
        )
        merker["statisch"] = True
    frontend.add_extra_js_url(hass, KARTE_URL)
    merker["karte"] = True


def _karte_abmelden(hass: HomeAssistant) -> None:
    merker = hass.data.setdefault(DOMAIN, {})
    if merker.pop("karte", False):
        frontend.remove_extra_js_url(hass, KARTE_URL)
