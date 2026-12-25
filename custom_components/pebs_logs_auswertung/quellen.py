"""Journale holen: System, Supervisor und Apps – über den Zugang, den Home Assistant zum Supervisor ohnehin hat.

Es werden keine eigenen Zugangsdaten gebraucht und nichts verändert; gelesen wird jeweils nur das Ende des Journals.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any

from homeassistant.const import __version__ as HA_VERSION
from homeassistant.core import HomeAssistant
from homeassistant.helpers.hassio import is_hassio
from homeassistant.loader import async_get_custom_components

from .const import ABRUF_ZEIT_S, LOGGER_NAME

_LOGGER = logging.getLogger(LOGGER_NAME + ".quellen")


def vorhanden(hass: HomeAssistant) -> bool:
    return is_hassio(hass) and "hassio" in hass.config.components


def _client(hass: HomeAssistant) -> Any:
    from homeassistant.components.hassio.handler import get_supervisor_passthrough_client  # noqa: PLC0415

    return get_supervisor_passthrough_client(hass)


async def journal(hass: HomeAssistant, pfad: str, zeilen: int, ausfuehrlich: bool,
                  zeit_s: int = ABRUF_ZEIT_S) -> str | None:
    """Das Ende eines Journals als Text; None, wenn es nicht zu holen war."""
    try:
        text = await _client(hass).send_command(
            pfad, method="get", return_text=True, timeout=zeit_s,
            params={"lines": str(zeilen), "format": "verbose" if ausfuehrlich else "timestamp", "no_colors": ""})
    except Exception as err:  # noqa: BLE001 – ein fehlendes Journal ist kein Grund für eine Fehlermeldung
        _LOGGER.debug("Journal %s nicht gelesen: %s", pfad, err)
        return None
    return text if isinstance(text, str) else None


def geraet_start() -> tuple[float | None, float | None]:
    """(Start dieses Programms, Start des ganzen Geräts) als Unix-Zeit – nur unter Linux, sonst (None, None)."""
    try:
        boot = next(float(z.split()[1]) for z in Path("/proc/stat").read_text().splitlines() if z.startswith("btime"))
        # hinter dem Programmnamen in Klammern; Feld 22 = Start in Takten seit dem Gerätestart
        ticks = float(Path("/proc/self/stat").read_text().rpartition(")")[2].split()[19])
        return boot + ticks / os.sysconf("SC_CLK_TCK"), boot
    except (OSError, ValueError, IndexError, StopIteration):
        return None, None


async def versionen(hass: HomeAssistant) -> dict[str, list[str]]:
    """Versionen von Home Assistant und allen eigenen Integrationen: Kennung → [Name, Version]."""
    aus = {"": ["Home Assistant", HA_VERSION]}
    for domain, i in (await async_get_custom_components(hass)).items():
        aus[domain] = [str(i.name or domain), str(i.version or "")]
    return aus


async def apps(hass: HomeAssistant) -> dict[str, dict[str, Any]]:
    """Installierte Apps: Kennung → {name, laeuft}."""
    try:
        antwort = await _client(hass).send_command("/addons", method="get", timeout=ABRUF_ZEIT_S)
    except Exception as err:  # noqa: BLE001
        _LOGGER.debug("Liste der Apps nicht gelesen: %s", err)
        return {}
    daten = antwort.get("data", antwort) if isinstance(antwort, dict) else {}
    aus: dict[str, dict[str, Any]] = {}
    for a in (daten.get("addons") or daten.get("apps") or []) if isinstance(daten, dict) else []:
        if isinstance(a, dict) and a.get("slug"):
            aus[str(a["slug"])] = {"name": str(a.get("name") or a["slug"]), "laeuft": a.get("state") == "started"}
    return aus
