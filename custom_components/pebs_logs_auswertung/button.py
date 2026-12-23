"""Knopf: Logs jetzt auswerten."""

from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import DOMAIN
from .koordinator import LogsAuswertung


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback
                            ) -> None:
    async_add_entities([Auswerten(entry.runtime_data)])


class Auswerten(ButtonEntity):
    _attr_has_entity_name = True
    _attr_name = "Jetzt auswerten"
    _attr_icon = "mdi:text-box-search-outline"

    def __init__(self, k: LogsAuswertung) -> None:
        self.k = k
        self._attr_unique_id = f"{DOMAIN}_auswerten"
        self.entity_id = "button.pebs_logs_auswerten"
        self._attr_device_info = k.geraet_info()

    async def async_press(self) -> None:
        await self.k.async_benutzer_lesen()
        await self.k.async_auswerten("Knopf")
