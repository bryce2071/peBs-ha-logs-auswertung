"""Neustart auslösen (ab 1.6.0): warten, bis nichts mehr dagegen spricht, Updates installieren, einmal neu starten.

Läuft nur, wenn ihn jemand ausgelöst hat (Karte oder Dienst ``neustart`` mit ``ausfuehren``). Schlägt ein Update fehl,
wird nicht neu gestartet. Regeln und Texte ohne Home Assistant: ``updates.py``.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import TYPE_CHECKING, Any

from homeassistant.components.update import UpdateEntityFeature
from homeassistant.core import Context, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er

from . import updates, zentrale
from .const import LOGGER_NAME

if TYPE_CHECKING:
    from .koordinator import LogsAuswertung

_LOGGER = logging.getLogger(LOGGER_NAME + ".ablauf")

NACHSEHEN_S = 5  # so oft wird beim Warten nachgesehen
INSTALLIEREN_MAX_S = 45 * 60  # länger dauert auch ein Update mit Backup nicht
NEUSTART_MAX_S = 10 * 60  # danach hätte Home Assistant längst herunterfahren müssen
SUCHE_ZEIT_S = 120  # je Quelle
SUCHE_ALT_S = 600  # jünger: nicht noch einmal suchen
GLEICHZEITIG = 4


def _kurz(err: BaseException) -> str:
    return (str(err) or type(err).__name__)[:400]


class Ablauf:
    def __init__(self, k: LogsAuswertung) -> None:
        self.k = k
        self.hass: HomeAssistant = k.hass
        self._aufgabe: asyncio.Task[None] | None = None
        self._stopp = asyncio.Event()
        self._sperre = asyncio.Lock()
        self.suche: dict[str, Any] = {"zeit": None, "laeuft": False, "hinweis": ""}

    @property
    def z(self) -> dict[str, Any]:
        return self.k.daten["zentrale"]

    @property
    def verwaist(self) -> bool:
        """Ein Auftrag steht noch in den Daten, aber niemand arbeitet daran."""
        return updates.aktiv(self.z) and (self._aufgabe is None or self._aufgabe.done())

    # ------------------------------------------------------------ Offene Updates

    @callback
    def _entitaeten(self) -> dict[str, str]:
        """Alle Update-Entitäten mit ihrer Art (leer: hat mit dem Neustart nichts zu tun)."""
        reg = er.async_get(self.hass)
        aus: dict[str, str] = {}
        for entity_id in self.hass.states.async_entity_ids("update"):
            e = reg.async_get(entity_id)
            aus[entity_id] = updates.art_von(e.platform, str(e.unique_id)) if e else ""
        return aus

    @callback
    def offen(self) -> tuple[list[dict[str, Any]], list[str]]:
        """(Updates für den Neustart, Namen der übrigen offenen Updates)."""
        liste, andere = [], []
        for entity_id, art in self._entitaeten().items():
            st = self.hass.states.get(entity_id)
            if st is None or st.state != "on":
                continue
            a = st.attributes
            name = str(a.get("title") or a.get("friendly_name") or entity_id)
            if art in updates.ARTEN:
                liste.append(updates.eintrag(entity_id, name, art, a.get("installed_version"), a.get("latest_version")))
            else:
                andere.append(name)
        return updates.sortieren(liste), sorted(andere, key=str.casefold)

    @callback
    def versionen(self) -> dict[str, str]:
        return {s.entity_id: str(s.attributes.get("installed_version") or "") for s in self.hass.states.async_all("update")}

    async def suchen(self, immer: bool = False) -> None:
        """Supervisor und Marketplace nach neuen Versionen fragen (sonst sehen sie nur alle paar Stunden nach)."""
        async with self._sperre:
            if not immer and self.suche["zeit"] and time.time() - self.suche["zeit"] < SUCHE_ALT_S:
                return
            self.suche["laeuft"] = True
            self.k.zentrale_zeigen_neu()
            fehlt: list[str] = []
            try:
                for name, arbeit in (("Home Assistant und Apps", self._supervisor_suchen),
                                     ("Marketplace", self._marketplace_suchen)):
                    try:
                        async with asyncio.timeout(SUCHE_ZEIT_S):
                            n = await arbeit()
                        if n:
                            fehlt.append(f"{name}: {n} nicht erreicht")
                    except TimeoutError:
                        fehlt.append(f"{name}: keine Antwort in {SUCHE_ZEIT_S // 60} Minuten")
                    except Exception as err:  # noqa: BLE001 – dann gilt, was Home Assistant schon weiß
                        _LOGGER.debug("Suche nach Updates (%s): %s", name, err)
                        fehlt.append(f"{name}: {_kurz(err)[:120]}")
                self.suche["zeit"] = time.time()
            finally:
                self.suche.update(laeuft=False, hinweis=("Nicht alles geprüft – " + "; ".join(fehlt) + ".") if fehlt else "")
                self.k.zentrale_zeigen_neu()

    async def _supervisor_suchen(self) -> int:
        je_art: dict[str, str] = {}
        for entity_id, art in self._entitaeten().items():
            if art in ("kern", "app"):
                je_art.setdefault(art, entity_id)  # ein Aufruf je Art lädt alle dieser Art neu
        for entity_id in je_art.values():
            await self.hass.services.async_call("homeassistant", "update_entity", {"entity_id": entity_id}, blocking=True)
        return 0

    async def _marketplace_suchen(self) -> int:
        """Der Marketplace sieht eigene Repositories nur alle 48 Stunden nach. Einen Dienst dafür gibt es nicht –
        deshalb über sein Objekt; ändert sich das, steht der Grund als Hinweis in der Karte."""
        eintraege = self.hass.config_entries.async_loaded_entries("marketplace")
        if not eintraege:
            return 0
        m = eintraege[0].runtime_data
        await m.async_get_all_category_repositories()
        zugleich = asyncio.Semaphore(GLEICHZEITIG)

        async def einer(repo: Any) -> bool:
            async with zugleich:
                try:
                    await repo.update_repository(ignore_issues=True)
                except Exception as err:  # noqa: BLE001 – ein Repository weniger, die übrigen zählen
                    _LOGGER.debug("Repository nicht gelesen: %s", err)
                    return False
                return True

        eigene = [r for r in m.repositories.list_installed if not m.repositories.is_default(r.data.id)]
        ok = await asyncio.gather(*(einer(r) for r in eigene))
        for c in m.coordinators.values():
            c.async_update_listeners()
        return ok.count(False)

    # ------------------------------------------------------------ Auslösen und abbrechen

    async def starten(self, ids: list[str], empfohlene: bool, trotzdem: bool, context: Context) -> dict[str, Any]:
        if updates.aktiv(self.z):
            return {"ok": False, "grund": "laeuft", "text": "Der Neustart ist schon ausgelöst."}
        if empfohlene:
            await self.suchen()
            if updates.aktiv(self.z):
                return {"ok": False, "grund": "laeuft", "text": "Der Neustart ist schon ausgelöst."}
        punkte = updates.auswaehlen(self.offen()[0], ids, empfohlene)
        updates.auftrag_neu(self.z, punkte, trotzdem, time.time())
        self._stopp.clear()
        dagegen = self._dagegen(trotzdem)
        # gleich hier eintragen: der Aufruf kann enden, bevor die Aufgabe das erste Mal läuft
        self.z["auftrag"]["text"] = " ".join(h["text"] for h in dagegen)
        await self.k.zentrale_geaendert()
        self._aufgabe = self.hass.async_create_background_task(self._lauf(trotzdem, context), "pebs_logs neustart")
        n = len(punkte)
        text = f"{n} Update{'s werden' if n > 1 else ' wird'} installiert, danach startet Home Assistant neu." if n else \
            "Home Assistant startet neu – das dauert etwa 4 Minuten."
        if dagegen:
            text = f"Der Neustart wartet, höchstens {updates.WARTEN_MAX_S // 60} Minuten: " + " ".join(
                h["text"] for h in dagegen)
        return {"ok": True, "wartet": bool(dagegen), "text": text}

    async def abbrechen(self) -> dict[str, Any]:
        a = self.z.get("auftrag") or {}
        if not updates.aktiv(self.z):
            self.z["auftrag"] = {}  # Meldung eines beendeten Auftrags wegtippen
            return {"ok": True, "text": "" if a else "Es ist kein Neustart ausgelöst."}
        if a["phase"] in ("neustart", "letztes"):
            return {"ok": False, "text": "Zu spät – Home Assistant startet schon neu."}
        self._stopp.set()
        if a["phase"] == "updates":
            a["text"] = "Wird abgebrochen, sobald das laufende Update fertig ist."
            return {"ok": True, "text": a["text"]}
        return {"ok": True, "text": "Neustart abgebrochen."}

    async def beenden(self) -> None:
        """Die Integration wird entladen. Fährt Home Assistant herunter, bleibt der Auftrag für danach stehen."""
        if self._aufgabe is not None and not self._aufgabe.done():
            self._aufgabe.cancel()
            await asyncio.gather(self._aufgabe, return_exceptions=True)
        if updates.aktiv(self.z) and not self.hass.is_stopping:
            self._ohne_neustart("unterbrochen", "Die Integration wurde neu geladen. Bitte noch einmal auslösen.")

    # ------------------------------------------------------------ Ablauf

    @callback
    def _dagegen(self, trotzdem: bool) -> list[dict[str, Any]]:
        return [h for h in self.k.hindernisse() if h["fest"] or not trotzdem]

    @callback
    def _ohne_neustart(self, phase: str, text: str) -> None:
        # Schon Installiertes wirkt erst nach einem Neustart: als Wunsch eintragen, damit die orange Zahl erinnert
        for was in updates.ohne_neustart(self.z, phase, text):
            zentrale.wuenschen(self.z, updates.WUNSCH_CHAT, was, time.time())

    async def _ende(self, phase: str, text: str) -> None:
        self._ohne_neustart(phase, text)
        await self.k.zentrale_geaendert()

    async def _warten(self, trotzdem: bool) -> bool:
        a, bis = self.z["auftrag"], time.time() + updates.WARTEN_MAX_S
        while True:
            if self._stopp.is_set():
                await self._ende("abgebrochen", "Abgebrochen – Home Assistant wurde nicht neu gestartet.")
                return False
            dagegen = self._dagegen(trotzdem)
            if not dagegen:
                return True
            text = " ".join(h["text"] for h in dagegen)
            if time.time() > bis:
                await self._ende("abgelaufen", f"Nicht neu gestartet – nach {updates.WARTEN_MAX_S // 60} Minuten Warten "
                                               f"sprach noch etwas dagegen: {text}")
                return False
            if a["phase"] != "wartet" or a["text"] != text:
                a.update(phase="wartet", text=text)
                self.k.zentrale_zeigen_neu()
            try:
                async with asyncio.timeout(NACHSEHEN_S):
                    await self._stopp.wait()
            except TimeoutError:
                pass

    async def _aufrufen(self, domain: str, dienst: str, daten: dict[str, Any], context: Context, zeit: float) -> None:
        """Dienst in einer eigenen Aufgabe: Wird dieser Ablauf beendet, reißt eine Installation nicht mittendrin ab."""
        aufgabe = self.hass.async_create_background_task(
            self.hass.services.async_call(domain, dienst, daten, blocking=True, context=context), f"pebs_logs {dienst}")
        fertig, _ = await asyncio.wait({aufgabe}, timeout=zeit)
        if not fertig:
            aufgabe.add_done_callback(lambda t: t.cancelled() or t.exception())
            raise TimeoutError(f"nach {round(zeit / 60)} Minuten nicht fertig")
        aufgabe.result()

    async def _installieren(self, u: dict[str, Any], context: Context) -> None:
        st = self.hass.states.get(u["id"])
        if st is None or st.state != "on":
            return  # inzwischen schon installiert
        kann = int(st.attributes.get("supported_features") or 0)
        daten: dict[str, Any] = {"entity_id": u["id"]}
        if kann & UpdateEntityFeature.SPECIFIC_VERSION:
            daten["version"] = u["auf"]  # genau das, was in der Liste stand
        if u["art"] in updates.STARTET_SELBST and kann & UpdateEntityFeature.BACKUP:
            daten["backup"] = True
        await self._aufrufen("update", "install", daten, context, INSTALLIEREN_MAX_S)

    async def _lauf(self, trotzdem: bool, context: Context) -> None:
        a = self.z["auftrag"]
        try:
            if not await self._warten(trotzdem):
                return
            for u in a["updates"]:
                if self._stopp.is_set():
                    await self._ende("abgebrochen", "Abgebrochen – Home Assistant wurde nicht neu gestartet.")
                    return
                letztes = u["art"] in updates.STARTET_SELBST
                if letztes and not await self._warten(trotzdem):
                    return
                u["stand"] = "laeuft"
                a.update(phase="letztes" if letztes else "updates", text="")
                await self.k.zentrale_geaendert()
                try:
                    await self._installieren(u, context)
                except Exception as err:  # noqa: BLE001 – der Grund gehört in die Karte
                    u.update(stand="fehler", fehler=_kurz(err))
                    await self._ende("fehler", f"Nicht neu gestartet – das Update von {u['name']} ist fehlgeschlagen: "
                                               f"{_kurz(err)}")
                    return
                if letztes:
                    break  # startet Home Assistant bzw. das Gerät selbst neu
                u["stand"] = "fertig"
                await self.k.zentrale_geaendert()
            else:
                if a["updates"] and not await self._warten(trotzdem):
                    return
                a.update(phase="neustart", text="")
                await self.k.zentrale_geaendert()
                try:
                    await self._aufrufen("homeassistant", "restart", {}, context, NEUSTART_MAX_S)
                except Exception as err:  # noqa: BLE001 – z. B. Fehler in der Konfiguration
                    await self._ende("fehler", f"Nicht neu gestartet: {_kurz(err)}")
                    return
            await asyncio.sleep(NEUSTART_MAX_S)
            await self._ende("fehler", "Home Assistant wurde nicht heruntergefahren. Bitte im Log nachsehen.")
        except Exception as err:  # noqa: BLE001 – nie hängen bleiben
            _LOGGER.warning("Neustart-Ablauf abgebrochen: %s", err)
            await self._ende("fehler", f"Nicht neu gestartet: {_kurz(err)}")
