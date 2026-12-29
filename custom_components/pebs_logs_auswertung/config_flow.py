"""Einrichtung und Optionen: welche Journale gelesen werden und wie oft."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback
from homeassistant.helpers import selector

from .const import CONF_APPS, CONF_CLAUDE, CONF_ENTLASTEN, CONF_INTERVALL, CONF_SYSTEM, DOMAIN, NAME, STANDARD


def _schema(werte: dict[str, Any]) -> vol.Schema:
    return vol.Schema({
        vol.Optional(CONF_SYSTEM, default=bool(werte[CONF_SYSTEM])): selector.BooleanSelector(),
        vol.Optional(CONF_APPS, default=bool(werte[CONF_APPS])): selector.BooleanSelector(),
        vol.Optional(CONF_INTERVALL, default=int(werte[CONF_INTERVALL])): selector.NumberSelector(
            selector.NumberSelectorConfig(min=5, max=240, step=5, mode=selector.NumberSelectorMode.BOX,
                                          unit_of_measurement="min")),
        vol.Optional(CONF_CLAUDE, default=bool(werte[CONF_CLAUDE])): selector.BooleanSelector(),
        vol.Optional(CONF_ENTLASTEN, default=bool(werte[CONF_ENTLASTEN])): selector.BooleanSelector(),
    })


def _bereinigen(eingabe: dict[str, Any]) -> dict[str, Any]:
    return {CONF_SYSTEM: bool(eingabe.get(CONF_SYSTEM, STANDARD[CONF_SYSTEM])),
            CONF_APPS: bool(eingabe.get(CONF_APPS, STANDARD[CONF_APPS])),
            CONF_INTERVALL: min(240, max(5, int(eingabe.get(CONF_INTERVALL) or STANDARD[CONF_INTERVALL]))),
            CONF_CLAUDE: bool(eingabe.get(CONF_CLAUDE, STANDARD[CONF_CLAUDE])),
            CONF_ENTLASTEN: bool(eingabe.get(CONF_ENTLASTEN, STANDARD[CONF_ENTLASTEN]))}


class LogsConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        if user_input is not None:
            return self.async_create_entry(title=NAME, data={}, options=_bereinigen(user_input))
        return self.async_show_form(step_id="user", data_schema=_schema(STANDARD))

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return LogsOptionsFlow()


class LogsOptionsFlow(OptionsFlow):
    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(data=_bereinigen(user_input))
        return self.async_show_form(step_id="init",
                                    data_schema=_schema({**STANDARD, **(self.config_entry.options or {})}))
