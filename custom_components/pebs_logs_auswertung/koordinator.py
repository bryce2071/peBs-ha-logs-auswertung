"""Ablauf: mitschreiben, Journale holen, auswerten, speichern und der Karte Bescheid geben."""

from __future__ import annotations

import asyncio
import copy
import logging
import time
from datetime import timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import (
    EVENT_CALL_SERVICE,
    EVENT_HOMEASSISTANT_STARTED,
    EVENT_HOMEASSISTANT_STOP,
    __version__ as HA_VERSION,
)
from homeassistant.core import CALLBACK_TYPE, Context, Event, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_call_later, async_track_time_interval
from homeassistant.helpers.storage import Store
from homeassistant.loader import async_get_loaded_integration
from homeassistant.util import dt as dt_util

from . import auswertung, hinweise, neustarts, quellen, stillstand, updates, zeilen, zentrale
from . import lernen as ln
from .ablauf import Ablauf
from .const import (
    ABRUF_ZEIT_LANG_S,
    CLAUDE_FRAGE,
    CONF_APPS,
    CONF_CLAUDE,
    CONF_ENTLASTEN,
    CONF_INTERVALL,
    CONF_SYSTEM,
    CORE_EINMAL,
    DOMAIN,
    LEEREN_S,
    LOGGER_NAME,
    NACHKONTROLLE_S,
    NAME,
    NEUSTARTS_EINMAL,
    NEUSTARTS_VERSUCHE,
    PUFFER,
    REPO,
    SIGNAL_NEU,
    SPEICHER_VERSION,
    SPEICHERN_S,
    STANDARD,
    START_WARTEN_S,
    VERBUND_ZENTRALE,
    VERSION,
    ZEILEN_APP,
    ZEILEN_CORE,
    ZEILEN_CORE_EINMAL,
    ZEILEN_SUPERVISOR,
    ZEILEN_SUPERVISOR_EINMAL,
    ZEILEN_SYSTEM,
)
from .regeln import BEREICHE, Eintrag, Umfeld
from .sammler import Sammler, aus_journal, aus_systemlog

_LOGGER = logging.getLogger(LOGGER_NAME + ".koordinator")

# Hinweise aus dem Zustand des Systems (nicht aus einer Logzeile)
SPERRE_AUS = {
    "id": "sperre_aus", "regel": "sperre_aus", "bereich": "sicherheit", "icon": "mdi:shield-off-outline",
    "titel": "Keine automatische Sperre nach falschen Anmeldungen",
    "text": "Home Assistant kann eine Adresse nach mehreren falschen Anmeldungen von selbst sperren. Das ist bei dir "
            "nicht eingeschaltet: Jemand kann von derselben Adresse beliebig oft probieren.",
    "tun": ["In der configuration.yaml unter „http:“ die Zeilen „ip_ban_enabled: true“ und "
            "„login_attempts_threshold: 5“ eintragen und Home Assistant neu starten.",
            "Gesperrte Adressen stehen danach in der Datei ip_bans.yaml im Konfigurationsordner – wer sich selbst "
            "aussperrt, löscht dort seine Zeile und startet neu.",
            "Wichtig bei einem vorgeschalteten Dienst (Reverse-Proxy): Nur einschalten, wenn Home Assistant die echte "
            "Adresse des Besuchers sieht – sonst wird der Proxy gesperrt und damit alle."],
}
MFA_FEHLT = {
    "id": "mfa_fehlt", "regel": "mfa_fehlt", "bereich": "sicherheit", "icon": "mdi:two-factor-authentication",
    "titel": "Administrator ohne zweiten Faktor",
    "text": "Mindestens ein Benutzer mit Administratorrechten meldet sich nur mit Passwort an. Mit einem zweiten "
            "Faktor (Code aus einer App) reicht ein erratenes oder abgegriffenes Passwort nicht mehr aus.",
    "tun": ["Als dieser Benutzer anmelden, unten links auf den eigenen Namen tippen, Reiter „Sicherheit“.",
            "Unter „Multi-Faktor-Authentifizierung“ die Authenticator-App einrichten und den Code bestätigen."],
}


class LogsAuswertung:
    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self.opt: dict[str, Any] = {**STANDARD, **(entry.options or {})}
        self.speicher: Store[dict[str, Any]] = Store(hass, SPEICHER_VERSION, f"{DOMAIN}.{entry.entry_id}")
        self.daten: dict[str, Any] = auswertung.leer()
        self.ergebnis: dict[str, Any] = {}
        self.status: dict[str, Any] = {"zustand": "startet", "letzter_lauf": None, "quellen": {}}
        self.aenderung = 0
        self.sammler = Sammler(PUFFER)
        self.umfeld = Umfeld()
        self.apps: dict[str, dict[str, Any]] = {}
        self._abmelden: list[CALLBACK_TYPE] = []
        self.lernen = ln.Lernen(hass, DOMAIN, NAME, lambda: self.daten, lambda hid, wert: self.async_hinweis_antwort(hid, wert),
                                lambda: self._antworten_uebernehmen(), stufen={"art": {"pruefen": "info"}})
        self._holt = False
        self._start_ab: CALLBACK_TYPE | None = None
        self._beginn = time.time()
        self._proben: dict[str, list[str]] = {}
        self.namen: dict[str, str] = {}  # Kennung → Name der geladenen Integrationen
        self._lauf: dict[str, Any] | None = None  # der gerade erlebte Start, bis er in der Liste steht
        self._ausloeser: str | None = None
        self._frisch_gestartet: float | None = None  # Home Assistant ist gerade neu gestartet (nicht nur neu geladen)
        self._neustarts_karte: list[dict[str, Any]] = []
        self.waechter = stillstand.Waechter()  # ab 1.5.0
        self._puls_ab: asyncio.TimerHandle | None = None
        self._stand_neu = False
        self.ablauf = Ablauf(self)  # Neustart auslösen, davor Updates (ab 1.6.0)

    # ------------------------------------------------------------ Grundlagen

    def geraet_info(self) -> DeviceInfo:
        return DeviceInfo(identifiers={(DOMAIN, self.entry.entry_id)}, name=NAME, manufacturer="peBs",
                          model="Logs nach Angriffen, Bremsen und Fehlern durchsuchen", sw_version=VERSION,
                          entry_type=DeviceEntryType.SERVICE, configuration_url=REPO)

    @property
    def tz(self) -> Any:
        return dt_util.get_default_time_zone()

    def heute(self) -> str:
        return dt_util.now().date().isoformat()

    def _zeit(self) -> str:
        return dt_util.now().isoformat(timespec="seconds")

    def _entitaet(self, entity_id: str) -> str | None:
        e = er.async_get(self.hass).async_get(entity_id)
        return e.platform if e else None

    @callback
    def _umfeld_bilden(self) -> None:
        """Logger-Namen der Bibliotheken → Integration (aus den Manifesten der geladenen Integrationen)."""
        logger: dict[str, str] = {}
        for domain in {c.split(".")[0] for c in self.hass.config.components}:
            try:
                geladen = async_get_loaded_integration(self.hass, domain)
                self.namen[domain] = geladen.name or domain
                for name in geladen.loggers or []:
                    logger.setdefault(str(name), domain)
            except Exception:  # noqa: BLE001 – nicht jede Komponente ist eine Integration mit Manifest
                continue
        self.umfeld = Umfeld(logger=logger, entitaet=self._entitaet,
                             apps={slug: a["name"] for slug, a in self.apps.items()})

    # ------------------------------------------------------------ Start und Ende

    async def async_start(self) -> None:
        self.daten = auswertung.ergaenzen(await self.speicher.async_load())
        self._abmelden.append(self.lernen.start())
        zentrale.ergaenzen(self.daten["zentrale"])
        merker = self.hass.data.setdefault(DOMAIN, {})
        jetzt = time.time()
        self._umfeld_bilden()
        self._beginn = jetzt
        # Beim allerersten Lauf mit Supervisor wird stattdessen einmal das Journal von Home Assistant nachgelesen
        erstlauf = quellen.vorhanden(self.hass) and not self.daten["marken"].get(CORE_EINMAL)
        if not merker.get("uebernommen") and not erstlauf:
            # einmal je Lauf von Home Assistant: was vor dem Mitschreiben schon im Protokoll stand
            merker["uebernommen"] = True
            alt = self.hass.data.get("system_log")
            try:
                eintraege = alt.records.to_list() if alt is not None else []
            except Exception:  # noqa: BLE001
                eintraege = []
            for e, n in aus_systemlog(eintraege, jetzt):
                auswertung.aufnehmen(self.daten, e, self.umfeld, self.tz, n)
        logging.root.addHandler(self.sammler)
        self._abmelden.append(lambda: logging.root.removeHandler(self.sammler))
        self._abmelden.append(async_track_time_interval(self.hass, self._takt, timedelta(seconds=LEEREN_S)))
        minuten = max(5, int(self.opt.get(CONF_INTERVALL) or STANDARD[CONF_INTERVALL]))
        self._abmelden.append(async_track_time_interval(self.hass, self._journale_takt, timedelta(minutes=minuten)))
        self._abmelden.append(self.hass.bus.async_listen(EVENT_CALL_SERVICE, self._neustart_gewuenscht,
                                                         event_filter=self._ist_neustart))
        self._abmelden.append(self.hass.bus.async_listen(EVENT_HOMEASSISTANT_STOP, self._beendet))
        self.waechter.an()
        self._entlasten_planen()
        self._puls()
        self._neustarts_zeigen()
        if self.hass.is_running:
            self._abmelden.append(async_call_later(self.hass, 5, self._nach_start))
        else:
            self._start_ab = self.hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, self._gestartet)
        self.status["zustand"] = "bereit"
        self._ergebnis_bilden()

    @callback
    def _puls(self) -> None:
        self.waechter.puls(start=not self.hass.is_running)
        if (e := self.waechter.entlasten_wenn_moeglich()) is not None:
            self.hass.data[DOMAIN]["entlastet"] = True
            self.daten["stillstand"]["entlastet"] = e
        self._puls_ab = self.hass.loop.call_later(stillstand.PULS_S, self._puls)

    @callback
    def _entlasten_planen(self) -> None:
        """Einmal je Lauf von Home Assistant den Speicher entlasten (ab 1.7.0). Neu laden ändert daran nichts, die
        Einstellung ausschalten nimmt es sofort zurück."""
        merker = self.hass.data[DOMAIN]
        an = bool(self.opt.get(CONF_ENTLASTEN))
        if merker.get("entlastet") and an:
            return
        self.daten["stillstand"].pop("entlastet", None)  # stammt aus dem Lauf davor oder ist jetzt ausgeschaltet
        if merker.pop("entlastet", None):
            stillstand.entlasten_aufheben()
        if not an:
            return
        if self.hass.is_running:  # sonst zählt die Zeit ab dem fertigen Start (_gestartet)
            self._entlasten_zeitgeber()

    @callback
    def _entlasten_zeitgeber(self) -> None:
        self._abmelden.append(async_call_later(self.hass, stillstand.ENTLASTEN_NACH_S,
                                               callback(lambda _jetzt: self.waechter.entlasten_vormerken())))

    @callback
    def _gestartet(self, _event: Event) -> None:
        self._start_ab = None
        self._lauf = {"fertig": time.time()}
        self._frisch_gestartet = time.time()
        if self.opt.get(CONF_ENTLASTEN) and not self.hass.data[DOMAIN].get("entlastet"):
            self._entlasten_zeitgeber()
        self._abmelden.append(async_call_later(self.hass, START_WARTEN_S, self._nach_start))

    # ------------------------------------------------------------ Neustarts

    @staticmethod
    @callback
    def _ist_neustart(daten: Any) -> bool:
        return daten.get("domain") == "homeassistant" and daten.get("service") in ("restart", "stop")

    @callback
    def _neustart_gewuenscht(self, event: Event) -> None:
        self._ausloeser = event.context.user_id or ""

    @callback
    def _beendet(self, _event: Event) -> None:
        """Home Assistant fährt herunter: Zeitpunkt merken (gespeichert wird mit dem letzten Schreiben)."""
        self.daten["stopp"] = {"zeit": time.time(), "wer": self._ausloeser}
        self.daten["zentrale"]["geladen"] = {e.entry_id: e.title or e.domain for e in
                                             self.hass.config_entries.async_entries() if e.state.value == "loaded"}
        self.speicher.async_delay_save(lambda: self.daten, 0)

    async def _lauf_ergaenzen(self) -> None:
        """Zum gerade erlebten Start: Beginn, wer ihn ausgelöst hat und welche Versionen seitdem neu sind."""
        neue = await quellen.versionen(self.hass)
        alte = self.daten["versionen"]
        self.daten["versionen"] = neue
        lauf = self._lauf
        if lauf is None:
            return
        stopp, self.daten["stopp"] = self.daten["stopp"], {}
        hoch, geraet = await self.hass.async_add_executor_job(quellen.geraet_start)
        if hoch is None or hoch > lauf["fertig"]:
            self._lauf = None
            return
        beginn = stopp.get("zeit")
        if beginn is not None and not 0 <= hoch - beginn <= neustarts.BEGINN_MAX_S:
            beginn = None
        lauf.update(hoch=hoch, beginn=beginn)
        if alte:
            lauf["neu"] = [{"name": name, "von": (alte.get(k) or ["", ""])[1], "auf": v}
                           for k, (name, v) in sorted(neue.items()) if v and (alte.get(k) or ["", ""])[1] != v]
        if geraet is not None and hoch - geraet < neustarts.BEGINN_MAX_S:
            lauf["art"] = "system"
        elif alte and (alte.get("") or ["", ""])[1] != HA_VERSION:
            lauf["art"] = "update"
        else:
            lauf["art"] = "unerwartet" if beginn is None else "neustart"
        if beginn is not None and stopp.get("wer"):
            benutzer = await self.hass.auth.async_get_user(stopp["wer"])
            if benutzer is not None:
                lauf["wer"] = "eine App" if benutzer.system_generated else (benutzer.name or "")

    async def _neustarts_lesen(self, supervisor: list[zeilen.Zeile] | None) -> None:
        """Neue Neustarts eintragen und die langsamen untersuchen. Liest nur, was noch fehlt."""
        merker = self.daten["marken"].get(NEUSTARTS_EINMAL) or {}
        erstmals = supervisor is not None and not merker.get("ok") and merker.get("versuche", 0) < NEUSTARTS_VERSUCHE
        if erstmals:
            merker = {"versuche": merker.get("versuche", 0) + 1}
            text = await quellen.journal(self.hass, "/supervisor/logs", ZEILEN_SUPERVISOR_EINMAL, False,
                                         ABRUF_ZEIT_LANG_S)
            if text is not None:
                supervisor = await self.hass.async_add_executor_job(zeilen.lesen, text, "supervisor")
                merker["ok"] = True
            self.daten["marken"][NEUSTARTS_EINMAL] = merker
        for lauf in neustarts.aus_supervisor(supervisor or []):
            neustarts.aufnehmen(self.daten, lauf)
        if self._lauf is not None and "hoch" in self._lauf:
            neustarts.aufnehmen(self.daten, self._lauf)
            self._lauf = None
        neustarts.ladezeiten(self.daten)
        liste = self.daten["neustarts"]
        offen = [x for x in liste if "analyse" not in x and neustarts.langsam(x, neustarts.normal(liste, x))]
        if offen:
            core: list[zeilen.Zeile] = []
            if quellen.vorhanden(self.hass):
                text = await quellen.journal(self.hass, "/core/logs", ZEILEN_CORE_EINMAL if erstmals else ZEILEN_CORE,
                                             False, ABRUF_ZEIT_LANG_S)
                if text is None:
                    self._neustarts_zeigen()
                    return  # beim nächsten Lesen noch einmal
                core = await self.hass.async_add_executor_job(zeilen.lesen, text, "supervisor")
            for x in offen:
                x["analyse"] = neustarts.analysieren(liste, x, core, self.tz, self.namen, self.umfeld.logger)
        self._neustarts_zeigen()

    @callback
    def _neustarts_zeigen(self) -> None:
        self._neustarts_karte = neustarts.fuer_karte(self.daten, self.tz, self.namen)

    async def _nach_start(self, _jetzt: Any = None) -> None:
        merker = self.hass.data.setdefault(DOMAIN, {})
        if not merker.get("startzeiten"):
            merker["startzeiten"] = True
            try:
                from homeassistant.setup import async_get_setup_timings  # noqa: PLC0415

                auswertung.startzeiten(self.daten, dict(async_get_setup_timings(self.hass)), time.time(), self.tz)
            except Exception as err:  # noqa: BLE001
                _LOGGER.debug("Startzeiten nicht gelesen: %s", err)
        try:
            await self._lauf_ergaenzen()
        except Exception as err:  # noqa: BLE001 – ohne diese Angaben bleibt der Neustart aus dem Journal
            _LOGGER.debug("Angaben zum Neustart nicht gelesen: %s", err)
        if not self._frisch_gestartet and self.ablauf.verwaist:
            # nicht beim Start von Home Assistant geladen: von dem Auftrag weiß niemand mehr, wie weit er kam
            updates.ohne_neustart(self.daten["zentrale"], "unterbrochen", "Unterbrochen. Bitte noch einmal auslösen.")
        if frisch := self._frisch_gestartet:
            self._frisch_gestartet = None
            punkte = updates.abschliessen(self.daten["zentrale"], self.ablauf.versionen())
            zentrale.nach_start(self.daten["zentrale"], frisch, time.time(), self._eintraege())["updates"] = punkte
            self._abmelden.append(async_call_later(self.hass, NACHKONTROLLE_S, self._nachkontrolle))
        elif (rest := zentrale.kontrolle_offen(self.daten["zentrale"], time.time(), NACHKONTROLLE_S)) is not None:
            # ab 1.5.0: neu geladen, bevor die zweite Kontrolle lief (z. B. Einstellungen gespeichert)
            self._abmelden.append(async_call_later(self.hass, rest, self._nachkontrolle))
        await self.async_auswerten("Start")

    async def async_stop(self) -> None:
        await self.ablauf.beenden()
        for ab in self._abmelden:
            try:
                ab()
            except Exception:  # noqa: BLE001 – ein schon abgelaufener Zeitgeber ist kein Fehler
                pass
        self._abmelden.clear()
        self.waechter.aus()
        if self._puls_ab is not None:
            self._puls_ab.cancel()
            self._puls_ab = None
        if self._start_ab is not None:
            self._start_ab()
            self._start_ab = None
        self._leeren()
        await self.speicher.async_save(self.daten)

    # ------------------------------------------------------------ Neustart-Zentrale (ab 1.4.0)

    @callback
    def _eintraege(self) -> dict[str, str]:
        """Zustand aller eingerichteten Integrationen, ohne ausgeschaltete: Kennung → loaded, setup_retry …"""
        return {e.entry_id: str(e.state.value) for e in self.hass.config_entries.async_entries()
                if e.disabled_by is None}

    @callback
    def _backup_laeuft(self) -> bool:
        for e in er.async_get(self.hass).entities.values():
            if e.platform == "backup" and e.unique_id == "backup_manager_state":
                st = self.hass.states.get(e.entity_id)
                return st is not None and st.state not in ("idle", "unknown", "unavailable")
        return False

    @callback
    def _updates_laufen(self) -> list[str]:
        return [str(s.attributes.get("title") or s.name) for s in self.hass.states.async_all("update")
                if s.attributes.get("in_progress") not in (None, False)]

    @callback
    def hindernisse(self) -> list[dict[str, Any]]:
        return zentrale.hindernisse(self.daten["zentrale"], time.time(), self._backup_laeuft(), self._updates_laufen())

    @callback
    def _zentrale_zeigen(self) -> dict[str, Any]:
        """Für Karte und Dienst: Wünsche, wer noch arbeitet, was dagegen spricht und wie der letzte Neustart lief."""
        z = self.daten["zentrale"]
        zentrale.aufraeumen(z, time.time())

        def zeit(x: float | None) -> str:
            return auswertung.iso(x, self.tz)

        letzter, auftrag = z["letzter"], z["auftrag"]
        offen, andere = self.ablauf.offen()
        suche = self.ablauf.suche
        return {
            "updates": {"liste": offen, "andere": andere, "suche": {**suche, "zeit": zeit(suche["zeit"])}},
            "auftrag": {**copy.deepcopy(auftrag), "zeit": zeit(auftrag["zeit"]), "aktiv": updates.aktiv(z)} if auftrag else {},
            "wuensche": [{**w, "zeit": zeit(w["zeit"])} for w in z["wuensche"]],
            "arbeit": [{**a, "bis": zeit(a["bis"])} for a in z["arbeit"]],
            "hindernisse": self.hindernisse(), "claude": bool(self.opt.get(CONF_CLAUDE)),
            "letzter": {**letzter, "hoch": zeit(letzter["hoch"]), "geprueft": zeit(letzter["geprueft"]),
                        "erledigt": [{**w, "zeit": zeit(w["zeit"])} for w in letzter["erledigt"]]} if letzter else {},
        }

    @callback
    def zentrale_zeigen_neu(self) -> None:
        self.ergebnis["zentrale"] = self._zentrale_zeigen()
        self.aenderung += 1
        async_dispatcher_send(self.hass, SIGNAL_NEU)

    async def zentrale_geaendert(self) -> None:
        await self.speicher.async_save(self.daten)
        self.zentrale_zeigen_neu()

    async def async_neustart(self, d: dict[str, Any], context: Context) -> dict[str, Any]:
        """Dienst ``neustart``: Wünsche der Chats sammeln, einmal für alle neu starten, danach nachsehen."""
        z = self.daten["zentrale"]
        jetzt = time.time()
        aktion, chat = d.get("aktion") or "stand", d.get("chat") or ""
        if aktion == "stand":
            return {"ok": True, **self._zentrale_zeigen()}
        if aktion == "ausfuehren":
            r = await self.ablauf.starten(d.get("updates") or [], bool(d.get("empfohlene_updates")),
                                          bool(d.get("trotzdem")), context)
            return {**r, **self._zentrale_zeigen()}
        if aktion == "suchen":
            await self.ablauf.suchen(immer=True)
            return {"ok": True, "text": self.ablauf.suche["hinweis"], **self._zentrale_zeigen()}
        if aktion == "abbrechen":
            r = await self.ablauf.abbrechen()
            await self.zentrale_geaendert()
            return {**r, **self._zentrale_zeigen()}
        if aktion == "wunsch":
            r = zentrale.wuenschen(z, chat, d.get("was"), jetzt)
        elif aktion == "arbeite":
            r = zentrale.arbeiten(z, chat, d.get("was"), d.get("minuten"), jetzt)
            if r["ok"] and updates.aktiv(z):
                r["text"] = ("Achtung: Der Nutzer hat den Neustart schon ausgelöst. Er wartet höchstens "
                             f"{updates.WARTEN_MAX_S // 60} Minuten – bitte schnell fertig werden und „fertig“ melden."
                             if z["auftrag"]["phase"] == "wartet" and not z["auftrag"]["trotzdem"] else
                             "Achtung: Der Neustart läuft schon – jetzt nichts installieren, erst danach.")
        elif aktion == "zurueckziehen":
            r = {"ok": True, "text": "Aus der Liste genommen." if zentrale.zurueckziehen(z, chat)
                 else "Dazu stand kein Wunsch in der Liste."}
        else:
            r = {"ok": True, "text": "Danke – von hier aus spricht nichts mehr gegen einen Neustart."
                 if zentrale.fertig(z, chat) else "Dazu war nichts gemeldet."}
        if r["ok"]:
            await self.zentrale_geaendert()
        return {**r, **self._zentrale_zeigen()}

    async def _nachkontrolle(self, _jetzt: Any = None) -> None:
        """Zehn Minuten nach dem Start: Ist alles wieder da? Auffälliges auf Wunsch von Claude ansehen lassen."""
        z = self.daten["zentrale"]
        letzter = z["letzter"]
        if not letzter:
            return
        letzter.update(geprueft=time.time(), endgueltig=True,
                       nicht_da=zentrale.nicht_da(z["geladen"], self._eintraege()))
        try:
            await self._claude_fragen(letzter)
        except Exception as err:  # noqa: BLE001 – die Frage ist nur ein Zusatz
            _LOGGER.debug("Frage zum Neustart nicht gestellt: %s", err)
        await self.zentrale_geaendert()

    async def _claude_fragen(self, letzter: dict[str, Any]) -> None:
        if not self.opt.get(CONF_CLAUDE) or not self.hass.services.has_service(*CLAUDE_FRAGE):
            return
        z, jetzt = self.daten["zentrale"], time.time()
        # der Neustart, der gerade war (die Liste ist neueste zuerst)
        lauf = next(iter(self._neustarts_karte), None)
        if lauf is None or abs(dt_util.parse_datetime(lauf["fertig"]).timestamp() - letzter["hoch"]) > 300:
            return
        warnungen = [h["titel"] for h in self.ergebnis.get("hinweise", []) if h["art"] == "warnung"
                     and h["antwort"]["offen"] and h.get("erst") and h["erst"] >= lauf["zeit"]]
        punkte = zentrale.auffaelliges(lauf, letzter["nicht_da"], warnungen)
        kennzeichen = zentrale.spur(punkte)
        if not punkte or not zentrale.fragen_erlaubt(z, kennzeichen, jetzt):
            return
        r = await self.hass.services.async_call(*CLAUDE_FRAGE, {
            "herkunft": NAME, "schluessel": hinweise.wg_schluessel(NAME, f"neustart:{lauf['fertig']}"),
            "titel": f"Neustart am {lauf['zeit'][8:10]}.{lauf['zeit'][5:7]}. um {lauf['zeit'][11:16]} Uhr",
            "kontext": zentrale.frage_kontext(lauf, punkte, letzter["erledigt"]), "text": zentrale.FRAGE,
            "wann": "sofort", "pfad": "/dashboard-sonstiges/logs", "reiter": "neustarts",
        }, blocking=True, return_response=True)
        if isinstance(r, dict) and r.get("ok"):
            z["gefragt"].append({"zeit": jetzt, "spur": kennzeichen})
            letzter["gefragt"] = punkte

    # ------------------------------------------------------------ Auswerten

    @callback
    def _leeren(self) -> int:
        eintraege = self.sammler.leeren()
        for e in eintraege:
            auswertung.aufnehmen(self.daten, e, self.umfeld, self.tz)
        self._stand_neu = stillstand.buchen(self.daten, self.waechter, self.tz)
        return len(eintraege)

    @callback
    def _takt(self, _jetzt: Any = None) -> None:
        neu = self._leeren()
        vorher = self.ergebnis.get("pruefsumme")
        self._ergebnis_bilden()
        if neu or self._stand_neu:
            self.speicher.async_delay_save(lambda: self.daten, SPEICHERN_S)
        if self.ergebnis.get("pruefsumme") != vorher:
            self.aenderung += 1
            async_dispatcher_send(self.hass, SIGNAL_NEU)

    async def _journale_takt(self, _jetzt: Any = None) -> None:
        await self.async_auswerten("Zeitplan")

    async def async_auswerten(self, anlass: str = "Dienst") -> dict[str, Any]:
        """Journale holen, alles auswerten, speichern. Antwort {ok, text, offen}."""
        if self._holt:
            return {"ok": False, "text": "Die Auswertung läuft gerade schon."}
        self._holt = True
        self.status["zustand"] = "holt"
        async_dispatcher_send(self.hass, SIGNAL_NEU)
        try:
            self._leeren()
            await self._journale()
            self._umfeld_bilden()
            auswertung.aufraeumen(self.daten, time.time(), self.tz, self.heute())
            stillstand.aufraeumen(self.daten, time.time(), self.tz)
        except Exception as err:  # noqa: BLE001 – die Auswertung darf Home Assistant nie stören
            _LOGGER.debug("Auswertung (%s) abgebrochen: %s", anlass, err)
            self.status["fehler"] = str(err)[:200]
        else:
            self.status.pop("fehler", None)
        finally:
            self._holt = False
        self.status["zustand"] = "bereit"
        self.status["letzter_lauf"] = self._zeit()
        self._ergebnis_bilden()
        self.aenderung += 1
        await self.speicher.async_save(self.daten)
        async_dispatcher_send(self.hass, SIGNAL_NEU)
        offen = self.ergebnis.get("offen", 0)
        return {"ok": True, "offen": offen,
                "text": f"Ausgewertet – {offen} offene{'r' if offen == 1 else ''} Hinweis{'' if offen == 1 else 'e'}."}

    async def _journale(self) -> None:
        stand: dict[str, Any] = {}
        self.status["quellen"] = stand
        stand["core"] = {"name": "Home Assistant", "art": "mitgeschrieben", "ok": True, "gesamt": self.sammler.gesamt}
        if not quellen.vorhanden(self.hass):
            stand["hinweis"] = "Ohne Supervisor gibt es nur das Protokoll von Home Assistant selbst."
            await self._neustarts_lesen(None)
            return
        await self._core_einmal()
        self.apps = await quellen.apps(self.hass) or self.apps
        self._umfeld_bilden()
        liste: list[tuple[str, str, str, str, int, bool]] = []
        if self.opt.get(CONF_SYSTEM):
            liste.append(("host", "System", "/host/logs", "host", ZEILEN_SYSTEM, True))
        liste.append(("supervisor", "Supervisor", "/supervisor/logs", "supervisor", ZEILEN_SUPERVISOR, False))
        if self.opt.get(CONF_APPS):
            for slug, a in sorted(self.apps.items()):
                if a.get("laeuft"):
                    liste.append((f"app:{slug}", f"App: {a['name']}", f"/addons/{slug}/logs", "app", ZEILEN_APP, False))
        marken = self.daten["marken"]
        supervisor: list[zeilen.Zeile] = []
        for kennung, name, pfad, art, anzahl, ausfuehrlich in liste:
            text = await quellen.journal(self.hass, pfad, anzahl, ausfuehrlich)
            if text is None:
                stand[kennung] = {"name": name, "art": "Journal", "ok": False}
                continue
            alle = zeilen.lesen(text, art)
            if kennung == "supervisor":
                supervisor = alle
            frisch, marken[kennung] = zeilen.neue(alle, marken.get(kennung))
            for z in frisch:
                auswertung.aufnehmen(self.daten, Eintrag(z.zeit, kennung, z.stufe, z.name, z.text), self.umfeld, self.tz)
            roh = [x for x in text.splitlines() if x.strip()]
            stand[kennung] = {"name": name, "art": "Journal", "ok": True, "zeilen": len(roh), "gelesen": len(alle),
                              "neu": len(frisch)}
            self._proben[kennung] = [auswertung.saeubern(x, 200) for x in roh[-2:]]
        for alt in [k for k in marken if k not in (CORE_EINMAL, NEUSTARTS_EINMAL) and k not in {x[0] for x in liste}]:
            marken.pop(alt)
        await self._neustarts_lesen(supervisor)

    async def _core_einmal(self) -> None:
        """Nur beim allerersten Lauf: was Home Assistant vor dem Einrichten schon als Warnung oder Fehler ins Journal
        geschrieben hat (z. B. abgewiesene Anmeldungen von gestern) – danach wird laufend mitgeschrieben."""
        marken = self.daten["marken"]
        if marken.get(CORE_EINMAL):
            return
        text = await quellen.journal(self.hass, "/core/logs", ZEILEN_CORE, False)
        if text is None:
            return
        n = 0
        for z in zeilen.lesen(text, "supervisor"):
            if z.zeit < self._beginn and z.stufe in ("WARNING", "ERROR", "CRITICAL") and z.name:
                auswertung.aufnehmen(self.daten, aus_journal(z.zeit, z.stufe, z.name, z.text), self.umfeld, self.tz)
                n += 1
        self._proben["core"] = [auswertung.saeubern(x, 200) for x in text.splitlines()[:2]]
        marken[CORE_EINMAL] = {"zeit": self._beginn, "n": n}
        self.status["quellen"]["core"]["nachgelesen"] = n

    # ------------------------------------------------------------ Ergebnis für Karte und Sensoren

    def _sicherheit(self) -> dict[str, Any]:
        aus: dict[str, Any] = {"sperre": {"an": False, "schwelle": 0, "gesperrt": []}, "benutzer": []}
        try:
            from homeassistant.components.http.ban import KEY_BAN_MANAGER, KEY_LOGIN_THRESHOLD  # noqa: PLC0415

            app = self.hass.http.app
            schwelle = int(app.get(KEY_LOGIN_THRESHOLD) or 0)
            aus["sperre"] = {"an": schwelle >= 1, "schwelle": max(0, schwelle), "gesperrt": []}
            verwalter = app.get(KEY_BAN_MANAGER)
            if verwalter is not None:
                aus["sperre"]["gesperrt"] = sorted(str(ip) for ip in verwalter.ip_bans_lookup)[:50]
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Sperrliste nicht gelesen: %s", err)
            aus["sperre"]["unbekannt"] = True
        aus["extern"] = bool(self.hass.config.external_url) or "cloud" in self.hass.config.components
        return aus

    async def _benutzer(self) -> list[dict[str, Any]]:
        aus = []
        for b in await self.hass.auth.async_get_users():
            if b.system_generated or not b.is_active:
                continue
            try:
                mfa = bool(await self.hass.auth.async_get_enabled_mfa(b))
            except Exception:  # noqa: BLE001
                mfa = False
            aus.append({"name": b.name or "?", "admin": bool(b.is_admin), "inhaber": bool(b.is_owner), "mfa": mfa,
                        "nur_heimnetz": bool(b.local_only)})
        return sorted(aus, key=lambda x: (not x["inhaber"], not x["admin"], x["name"].lower()))

    @callback
    def _ergebnis_bilden(self) -> None:
        jetzt = time.time()
        heute = self.heute()
        auswertung.wieder_oeffnen(self.daten, jetzt)
        liste = auswertung.hinweise_bilden(self.daten, jetzt, self.tz, HA_VERSION)
        zugriffe = auswertung.zugriffe(self.daten, jetzt, self.tz)
        sicherheit = {**self._sicherheit(), "zugriffe": zugriffe, "benutzer": self.ergebnis.get("sicherheit", {})
                      .get("benutzer", [])}
        if not sicherheit["sperre"]["an"] and not sicherheit["sperre"].get("unbekannt"):
            aussen = zugriffe["aussen_woche"]
            liste.append(self._zustand_hinweis(SPERRE_AUS, "pruefen" if aussen else "info", (
                f" In den letzten 7 Tagen gab es {aussen} abgewiesene Zugriffe von außen." if aussen else "")))
        ohne = [b["name"] for b in sicherheit["benutzer"] if b["admin"] and not b["mfa"] and not b["nur_heimnetz"]]
        if ohne:
            liste.append(self._zustand_hinweis(MFA_FEHLT, "pruefen" if sicherheit["extern"] else "info",
                                               " Betrifft: " + ", ".join(ohne) + "."))
        liste.sort(key=lambda h: auswertung.STUFE_RANG.get(h["art"], 3))
        offen = hinweise.anwenden(liste, self.daten["antworten"], heute)
        self.lernen.anwenden(liste)
        liste.sort(key=lambda h: auswertung.STUFE_RANG.get(h["art"], 3))  # Gelerntes kann „Prüfen“ zur Info machen
        flut = auswertung.log_flut(self.daten, jetzt, self.tz)
        je_bereich: dict[str, int] = {}
        for h in liste:
            if h["antwort"]["offen"]:
                je_bereich[h["bereich"]] = je_bereich.get(h["bereich"], 0) + 1
        arten = {a: sum(1 for h in liste if h["antwort"]["offen"] and h["art"] == a) for a in ("warnung", "pruefen",
                                                                                            "info")}
        self.ergebnis = {
            "version": VERSION, "ha_version": HA_VERSION, "stand": self._zeit(), "hinweise": liste, "offen": offen,
            "arten": arten, "bereiche": [{"id": k, "name": n, "icon": i, "offen": je_bereich.get(k, 0)}
                                         for k, (n, i) in BEREICHE.items()],
            "sicherheit": sicherheit, "starts": auswertung.starts(self.daten, self.tz), "flut": flut,
            "stillstand": stillstand.zeigen(self.daten, jetzt, self.tz, self.namen),
            "neustarts": self._neustarts_karte, "zentrale": self._zentrale_zeigen(),
            "status": dict(self.status), "einstellungen": dict(self.opt),
        }
        # ändert sich nur, wenn sich für die Karte etwas Sichtbares geändert hat
        self.ergebnis["pruefsumme"] = hash((offen, tuple((h["id"], h["art"], h["anzahl"], h["antwort"]["status"])
                                                        for h in liste), zugriffe["woche"],
                                            flut["heute"]["warnungen"], flut["heute"]["fehler"],
                                            tuple(h["art"] for h in self.ergebnis["zentrale"]["hindernisse"]),
                                            tuple((u["id"], u["auf"]) for u in
                                                  self.ergebnis["zentrale"]["updates"]["liste"]),
                                            self.ergebnis["stillstand"]["woche"]))

    def _zustand_hinweis(self, vorlage: dict[str, Any], art: str, zusatz: str) -> dict[str, Any]:
        name, _icon = BEREICHE[vorlage["bereich"]]
        return {**vorlage, "text": vorlage["text"] + zusatz, "tun": list(vorlage["tun"]), "bereich_name": name,
                "art": art, "integration": "", "schluessel": "", "anzahl": 0, "heute": 0, "woche": 0, "erst": "",
                "zuletzt": "", "verlauf": [], "beispiele": [], "werte": {}, "bis": "", "wieder": "", "zustand": True}

    async def async_benutzer_lesen(self) -> None:
        self.ergebnis.setdefault("sicherheit", {})["benutzer"] = await self._benutzer()
        self._ergebnis_bilden()

    def einzeln(self, hinweis: str | None = None, neustart: str | None = None) -> dict[str, Any]:
        """Dienst ``daten``: alles – oder nur ein Hinweis bzw. Neustart mit allen Einzelheiten (ab 1.4.0)."""
        if hinweis:
            h = self._finden(hinweis)
            return {"ok": h is not None, "hinweis": h or {}}
        if neustart:
            i = next((i for i, n in enumerate(self._neustarts_karte) if n["fertig"] == neustart), None)
            if i is None:
                return {"ok": False, "neustart": {}}
            return {"ok": True, "neustart": self._neustarts_karte[i], "davor": self._neustarts_karte[i + 1:i + 4],
                    "zentrale": self._zentrale_zeigen()["letzter"] if i == 0 else {}}
        return self.ergebnis

    def diagnose(self) -> dict[str, Any]:
        """Für die Fehlersuche: was gelesen wurde – ohne Inhalte der Hinweise."""
        return {"version": VERSION, "status": dict(self.status), "funde": len(self.daten["funde"]),
                "adressen": len(self.daten["ips"]), "antworten": len(self.daten["antworten"]),
                "mitgeschrieben": self.sammler.gesamt, "in_der_schlange": len(self.sammler.schlange),
                "logger_bekannt": len(self.umfeld.logger), "apps": {k: v["laeuft"] for k, v in self.apps.items()},
                "marken": dict(self.daten["marken"]), "letzte_zeilen": dict(self._proben)}

    # ------------------------------------------------------------ Hinweise abhaken

    def _finden(self, hid: str) -> dict[str, Any] | None:
        return next((h for h in self.ergebnis.get("hinweise", []) if h["id"] == hid), None)

    async def _antworten_uebernehmen(self) -> None:
        self._ergebnis_bilden()
        self.aenderung += 1
        await self.speicher.async_save(self.daten)
        async_dispatcher_send(self.hass, SIGNAL_NEU)

    def assistent_offen(self, darf: bool = True) -> dict[str, Any]:
        """Für „Zu entscheiden“ im peBs Assistenten (ab 1.13.0): nur die Frage, was eine unklare eigene Antwort bedeutet –
        die Hinweise selbst bleiben in der Karte (Entscheidung des Nutzers)."""
        return {"ok": True, "name": NAME, "gruppen": self.lernen.gruppen([]) if darf else []}

    async def async_assistent_entscheiden(self, gruppe: str, eid: str, aktion: str) -> dict[str, Any]:
        if gruppe != ln.GRUPPE:
            return {"ok": False, "fehler": f"Unbekannter Bereich „{gruppe}“."}
        return await self.lernen.entscheiden(eid, aktion)

    @ln.lernend
    async def async_hinweis_antwort(self, hid: str, status: str, spaeter: str | None = None) -> dict[str, Any]:
        """Dienst ``hinweis_antwort``: Zustand eines Hinweises setzen (wie „Zu tun“ im peBs Assistenten); „offen“
        nimmt die Antwort zurück. Antwort {ok, id, status, spaeter, text, vorher} – vorher für „Rückgängig“."""
        hid = str(hid or "").strip()
        if self._finden(hid) is None:
            return {"ok": False, "fehler": "Diesen Hinweis gibt es nicht mehr – die Karte lädt neu."}
        heute = self.heute()
        alt = copy.deepcopy(self.daten["antworten"].get(hid))
        try:
            neu = hinweise.antwort_neu(status, spaeter, heute, self._zeit())
        except ValueError as err:
            return {"ok": False, "fehler": str(err)}
        if neu is None:
            self.daten["antworten"].pop(hid, None)
        else:
            self.daten["antworten"][hid] = {**neu, "gesehen": heute}
        auswertung.beantwortet(self.daten, hid, time.time())
        await self._antworten_uebernehmen()
        self._verbund_melden_spaeter(hid, alt)
        st = hinweise.stand(self.daten["antworten"].get(hid), heute)
        vor = hinweise.stand(alt, heute)
        text = (f"Zurückgestellt – kommt am {st['spaeter'][8:10]}.{st['spaeter'][5:7]}.{st['spaeter'][:4]} wieder."
                if st["status"] == "spaeter" else
                f"Abgeschlossen: „{hinweise.STATUS_TEXT[st['status']]}“." if st["zu"] else
                f"Zustand: „{hinweise.STATUS_TEXT[st['status']]}“.")
        if st["status"] in hinweise.KOMMT_WIEDER:
            text += " Tritt es wieder auf, kommt der Hinweis zurück."
        return {"ok": True, "id": hid, "status": st["status"], "spaeter": st.get("spaeter", ""), "text": text,
                "vorher": {"status": vor["status"], "spaeter": vor.get("spaeter", "")}}

    async def async_hinweise_antwort(self, eintraege: list[dict[str, Any]] | None = None,
                                     ids: list[str] | None = None, status: str = "",
                                     spaeter: str | None = None) -> dict[str, Any]:
        """Dienst ``hinweise_antwort`` (ab 1.8.0): mehrere Hinweise auf einmal setzen – „Alle als erledigt“ und die
        Auswahl in der Karte. Entweder ids + status (alle gleich) oder eintraege [{id, status, spaeter}] (je Hinweis
        eigener Zustand, so arbeitet „Rückgängig“). Gespeichert und neu gezeichnet wird einmal.
        Antwort {ok, anzahl, text, geaendert [{id, status, spaeter, vorher}], fehlen}."""
        liste = [dict(e) for e in (eintraege or [])]
        liste += [{"id": i, "status": status, "spaeter": spaeter} for i in (ids or [])]
        if not liste:
            return {"ok": False, "fehler": "Keine Hinweise angegeben."}
        heute = self.heute()
        bekannt = {h["id"] for h in self.ergebnis.get("hinweise", [])}
        try:
            geaendert, fehlen = hinweise.mehrere(self.daten["antworten"], liste, bekannt, heute, self._zeit())
        except ValueError as err:
            return {"ok": False, "fehler": str(err)}
        if geaendert:
            jetzt = time.time()
            for g in geaendert:
                auswertung.beantwortet(self.daten, g["id"], jetzt)
                self.lernen.zurueck(g["id"], g["alt"])
            await self._antworten_uebernehmen()
            for g in geaendert:
                self._verbund_melden_spaeter(g["id"], g["alt"])
        for g in geaendert:
            g.pop("alt", None)
        n = len(geaendert)
        arten = {g["status"] for g in geaendert}
        wort = "1 Hinweis" if n == 1 else f"{n} Hinweise"
        if not n:
            text = "Nichts geändert – die Hinweise standen schon so."
        elif len(arten) == 1:
            s = next(iter(arten))
            text = f"{wort}: „{hinweise.STATUS_TEXT[s]}“."
            if s in hinweise.KOMMT_WIEDER:
                text += " Tritt etwas davon wieder auf, kommt der Hinweis zurück."
        else:
            text = f"{wort} zurückgesetzt."
        if fehlen:
            text += f" {len(fehlen)} gibt es nicht mehr."
        return {"ok": True, "anzahl": n, "text": text, "geaendert": geaendert, "fehlen": fehlen}

    async def async_eintrag_erledigt(self, ziel: str, auftrag: str = "", grund: str = "", antwort: str = "",
                                     rueckgaengig: bool = False, ziele: list[str] | None = None) -> dict[str, Any]:
        """Für den peBs Assistenten (Dienst ``eintrag_erledigt``): Claude hakt einen Hinweis ab, weil du in der
        Rückfrage gesagt hast, dass es für dich erledigt ist. rueckgaengig: die damals abgehakten (ziele) wieder
        öffnen – nur, solange sie noch so stehen, wie Claude sie abgehakt hat. Antwort {ok, text, ziele}."""
        if not str(ziel or "").startswith("hinweis:"):
            return {"ok": False, "text": f"Diesen Eintrag gibt es in {NAME} nicht zum Abhaken.", "ziele": []}
        hid = ziel.split(":", 1)[1]
        heute = self.heute()
        antworten = self.daten["antworten"]
        h = self._finden(hid)
        titel = (h or {}).get("titel") or "Hinweis"
        if rueckgaengig:
            ids = [z.split(":", 1)[1] for z in (ziele or [ziel]) if str(z).startswith("hinweis:")]
            offen = [i for i in ids if (antworten.get(i) or {}).get("von") == "claude"
                     and (not auftrag or antworten[i].get("auftrag") == auftrag)]
            if not offen:
                return {"ok": False, "ziele": [], "text": f"„{titel}“ wurde inzwischen von Hand geändert – nichts "
                                                          "zurückgenommen."}
            alt = {i: copy.deepcopy(antworten.get(i)) for i in offen}
            for i in offen:
                antworten.pop(i, None)
            await self._antworten_uebernehmen()
            for i in offen:
                self._verbund_melden_spaeter(i, alt[i])
            return {"ok": True, "ziele": [f"hinweis:{i}" for i in offen],
                    "text": f"Hinweis „{titel}“ steht wieder offen."}
        if h is None:
            return {"ok": False, "ziele": [], "text": "Den Hinweis gibt es nicht mehr – dazu stand länger nichts im "
                                                      "Log."}
        st = hinweise.stand(antworten.get(hid), heute)
        if st["zu"]:
            return {"ok": True, "ziele": [],
                    "text": f"Hinweis „{titel}“ war schon „{hinweise.STATUS_TEXT[st['status']]}“."}
        alt = copy.deepcopy(antworten.get(hid))
        notiz = (f"Von Claude abgehakt – deine Antwort: {grund}" if grund else "Von Claude abgehakt")[:300]
        antworten[hid] = {"status": "erledigt", "zeit": self._zeit(), "von": "claude", "auftrag": str(auftrag)[:40],
                          "notiz": notiz, "gesehen": heute}
        auswertung.beantwortet(self.daten, hid, time.time())
        await self._antworten_uebernehmen()
        self._verbund_melden_spaeter(hid, alt)
        return {"ok": True, "ziele": [ziel], "text": f"Hinweis „{titel}“ als erledigt markiert."}

    def _verbund_melden_spaeter(self, hid: str, alt: dict[str, Any] | None) -> None:
        """Hat sich der Stand für den peBs-Verbund geändert (offen, erledigt, ignoriert, später), im Hintergrund an
        die Zentrale im peBs Assistenten melden – die schließt Fragen und Aufgaben, die aus dem Hinweis entstanden."""
        heute = self.heute()
        jetzt = hinweise.verbund_status(self.daten["antworten"].get(hid), heute)
        if jetzt == hinweise.verbund_status(alt, heute):
            return
        domain, dienst = VERBUND_ZENTRALE
        if not self.hass.services.has_service(domain, dienst):
            return
        titel = (self._finden(hid) or {}).get("titel") or "Hinweis aus den Logs"
        self.hass.async_create_task(self._verbund_melden(hid, jetzt, titel))

    async def _verbund_melden(self, hid: str, stand: str, titel: str) -> None:
        domain, dienst = VERBUND_ZENTRALE
        try:
            await self.hass.services.async_call(domain, dienst, {
                "herkunft": DOMAIN, "id": hinweise.zentrale_id(hid), "status": stand, "titel": titel[:120],
                "schluessel": hinweise.wg_schluessel(NAME, f"hinweis:{hid}"), "bezuege": []}, blocking=True)
        except Exception as err:  # noqa: BLE001 – die Zentrale darf hier nichts kaputt machen
            _LOGGER.debug("peBs-Verbund: Melden an die Zentrale fehlgeschlagen: %s", err)
