"""Sensoren: Status, offene Hinweise, abgewiesene Anmeldungen und Warnungen/Fehler von heute.

Die Sensoren zeigen nur Zahlen – Adressen, Namen und Logzeilen stehen ausschließlich in der Karte (nur für
Administratoren).
"""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import DOMAIN, SIGNAL_NEU
from .koordinator import LogsAuswertung


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback
                            ) -> None:
    k: LogsAuswertung = entry.runtime_data
    async_add_entities([Status(k), OffeneHinweise(k), Anmeldungen(k), WarnungenFehler(k), NeustartWuensche(k)])


class _Basis(SensorEntity):
    _attr_has_entity_name = True
    _attr_should_poll = False
    kennung = ""

    def __init__(self, k: LogsAuswertung) -> None:
        self.k = k
        self._attr_unique_id = f"{DOMAIN}_{self.kennung}"
        self.entity_id = f"sensor.pebs_logs_{self.kennung}"
        self._attr_device_info = k.geraet_info()

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_NEU, self._neu))

    @callback
    def _neu(self) -> None:
        self.async_write_ha_state()


class Status(_Basis):
    kennung = "status"
    _attr_name = "Status"
    _attr_icon = "mdi:text-box-search-outline"
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    @property
    def native_value(self) -> str:
        return str(self.k.status.get("zustand") or "bereit")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        quellen = self.k.status.get("quellen") or {}
        return {"letzter_lauf": self.k.status.get("letzter_lauf"),
                "quellen": sum(1 for q in quellen.values() if isinstance(q, dict) and q.get("ok")),
                "nicht_lesbar": sorted(q["name"] for q in quellen.values() if isinstance(q, dict) and not q.get("ok"))}


class OffeneHinweise(_Basis):
    kennung = "offene_hinweise"
    _attr_name = "Offene Hinweise"
    _attr_icon = "mdi:clipboard-alert-outline"
    _attr_state_class = SensorStateClass.MEASUREMENT

    @property
    def native_value(self) -> int:
        return int(self.k.ergebnis.get("offen") or 0)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        arten = self.k.ergebnis.get("arten") or {}
        return {"warnungen": arten.get("warnung", 0), "zu_pruefen": arten.get("pruefen", 0),
                "zur_info": arten.get("info", 0),
                "bereiche": {b["name"]: b["offen"] for b in self.k.ergebnis.get("bereiche") or [] if b["offen"]}}


class Anmeldungen(_Basis):
    kennung = "abgewiesene_anmeldungen"
    _attr_name = "Abgewiesene Anmeldungen heute"
    _attr_icon = "mdi:shield-alert-outline"
    _attr_state_class = SensorStateClass.MEASUREMENT

    @property
    def native_value(self) -> int:
        return int(((self.k.ergebnis.get("sicherheit") or {}).get("zugriffe") or {}).get("heute") or 0)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        z = (self.k.ergebnis.get("sicherheit") or {}).get("zugriffe") or {}
        return {"letzte_7_tage": z.get("woche", 0), "von_aussen_7_tage": z.get("aussen_woche", 0),
                "aus_dem_heimnetz_7_tage": z.get("heim_woche", 0)}


class WarnungenFehler(_Basis):
    kennung = "warnungen_fehler"
    _attr_name = "Warnungen und Fehler heute"
    _attr_icon = "mdi:alert-circle-outline"
    _attr_state_class = SensorStateClass.MEASUREMENT

    @property
    def native_value(self) -> int:
        h = (self.k.ergebnis.get("flut") or {}).get("heute") or {}
        return int(h.get("warnungen", 0)) + int(h.get("fehler", 0))

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        flut = self.k.ergebnis.get("flut") or {}
        h = flut.get("heute") or {}
        erste = (flut.get("quellen") or [{}])[0]
        return {"warnungen": h.get("warnungen", 0), "fehler": h.get("fehler", 0),
                "groesste_quelle_7_tage": erste.get("name")}


class NeustartWuensche(_Basis):
    """Ab 1.4.0: wie viele Chats auf einen Neustart warten (Neustart-Zentrale)."""

    kennung = "neustart_wuensche"
    _attr_name = "Neustart gewünscht"
    _attr_icon = "mdi:restart-alert"
    _attr_state_class = SensorStateClass.MEASUREMENT

    @property
    def native_value(self) -> int:
        return len((self.k.ergebnis.get("zentrale") or {}).get("wuensche") or [])

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        z = self.k.ergebnis.get("zentrale") or {}
        return {"arbeiten_noch": len(z.get("arbeit") or []),
                "hindernisse": [h["art"] for h in z.get("hindernisse") or []]}
