/* peBs Logs-Auswertung – Karte
 * Wird von der Integration ausgeliefert und auf allen Dashboards geladen: type: custom:pebs-logs-auswertung-karte
 * Daten kommen über den Websocket-Befehl pebs_logs_auswertung/daten (nur Administratoren – Logs enthalten Adressen
 * und Namen), Änderungen über die Dienste der Integration. Diagramme: eigenes SVG mit Tooltip und Tabellenansicht.
 * Optionen: tab (Start-Reiter: hinweise, sicherheit, tempo, neustarts, flut), titel.
 */
const VERSION = "1.14.2";
const DOMAIN = "pebs_logs_auswertung";
const HERKUNFT = "peBs Logs-Auswertung";
const STATUS_SENSOR = "sensor.pebs_logs_status";

const FARBEN = {
  hell: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dunkel: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};
const STATUS = { gut: "#0aac23", warnung: "#fbb315", ernst: "#f18a59", kritisch: "#dc3c3d" };
const TABS = [
  ["hinweise", "Hinweise", "mdi:clipboard-alert-outline"], ["sicherheit", "Sicherheit", "mdi:shield-lock-outline"],
  ["tempo", "Tempo", "mdi:speedometer-slow"], ["neustarts", "Neustarts", "mdi:restart"], ["flut", "Log-Flut", "mdi:waves-arrow-up"],
];
const ART_NAME = { warnung: "Warnung", pruefen: "zu prüfen", info: "zur Info" };
const WERT_NAME = { entity: "Betroffen", adresse: "Adresse", aufruf: "Aufruf", browser: "Browser", fehler: "Fehler", code: "Fehlercode", einheit: "Einheit", grund: "Grund", plattform: "Plattform", prozess: "Prozess", url: "Ziel", agent: "Programm", was: "Was" };

const fmtZahl = (x, n = 1) => (x === null || x === undefined || Number.isNaN(Number(x)) ? "–" : new Intl.NumberFormat("de-DE", { maximumFractionDigits: n }).format(x));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Was du früher zur selben Sache geantwortet hast (lernen.py)
const wissenHtml = (x) => (x?.wissen?.satz ? `<p class="pebs-wissen"><ha-icon icon="mdi:school-outline"></ha-icon><span>${esc(x.wissen.satz)}</span></p>` : "");
const datum = (iso) => {
  if (!iso) return "–";
  const s = String(iso).slice(0, 10);
  return s.length === 10 ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : s;
};
const zeitpunkt = (iso) => (iso ? `${String(iso).slice(8, 10)}.${String(iso).slice(5, 7)}. ${String(iso).slice(11, 16)}` : "–");
const tagKurz = (iso) => `${String(iso).slice(8, 10)}.${String(iso).slice(5, 7)}.`;
const mz = (n, eins, viele) => `${fmtZahl(n, 0)} ${Number(n) === 1 ? eins : viele}`;
const sek = (x) => `${fmtZahl(x, 1)} s`;
const minuten = (s) => (s === null || s === undefined ? "–" : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`);
// Neustarts: Art → [Name, Symbol]
const NEUSTART_ART = {
  neustart: ["Neustart", "mdi:restart"], update: ["Update von Home Assistant", "mdi:package-up"],
  system: ["Ganzes Gerät gestartet", "mdi:power"], unerwartet: ["Unerwartet – ohne Herunterfahren", "mdi:flash-alert-outline"],
  abgebrochen: ["Start abgebrochen", "mdi:close-octagon-outline"],
};
const NEUSTARTS_SEITE = 20;
// Hinweise abhaken – dieselben Zustände wie „Zu tun“ im peBs Assistenten (gleiche Schlüssel und Texte).
// Abgeschlossen sind erledigt und die drei ohne Tun (nichts zu tun, nein – mache ich nicht, ignoriert); „später“ stellt
// einen Hinweis bis zu einem Tag zurück.
const AUFGABE_STATUS = [["offen", "offen"], ["zu_pruefen", "zu prüfen"], ["zu_klaeren", "zu klären"], ["wartet", "wartet auf Antwort"], ["erledigt", "erledigt"], ["hat_sich_erledigt", "nichts zu tun"], ["abgelehnt", "nein – mache ich nicht"], ["ignoriert", "ignoriert"], ["falsch", "stimmt nicht"]];
const STATUS_NAME = { ...Object.fromEntries(AUFGABE_STATUS), spaeter: "später" };
const STATUS_ABSCHLUSS = ["erledigt", "hat_sich_erledigt", "abgelehnt", "ignoriert", "falsch"];
const STATUS_OHNE_TUN = { hat_sich_erledigt: "mdi:minus-circle-outline", abgelehnt: "mdi:close-circle-outline", ignoriert: "mdi:cancel", falsch: "mdi:alert-remove-outline" };
const tagIso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const tagPlus = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return tagIso(d); };
const monatPlus = (n) => {
  const d = new Date(); d.setHours(12, 0, 0, 0);
  const t = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(t, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return tagIso(d);
};
const tagText = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
const SPAETER_WAHL = [["Morgen", () => tagPlus(1)], ["In 3 Tagen", () => tagPlus(3)], ["In 1 Woche", () => tagPlus(7)], ["In 2 Wochen", () => tagPlus(14)], ["In 1 Monat", () => monatPlus(1)]];
// Auswahl an jedem Hinweis: was noch zu tun ist (mit „später …“), darunter die Abschlüsse – wie im Assistenten
const EIGENE_ANTWORTEN = new Set();
const stEsc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// eigene Antworten (ab 1.12): Wert „eigen:<Text>“, gesammelt aus den Hinweisen, die eine tragen
const statusWahl = (st, spaeter = "", eigen = "") => {
  if (eigen) EIGENE_ANTWORTEN.add(String(eigen));
  const eigene = [...EIGENE_ANTWORTEN].sort((a, b) => a.localeCompare(b, "de")).map((t) => [`eigen:${t}`, t]);
  const wahl = eigen ? `eigen:${eigen}` : st;
  return [
    ["noch zu tun", [...AUFGABE_STATUS.filter(([k]) => !STATUS_ABSCHLUSS.includes(k)), ["spaeter", st === "spaeter" && spaeter ? `später – ab ${tagText(spaeter)}` : "später …"]]],
    ["abschließen", AUFGABE_STATUS.filter(([k]) => STATUS_ABSCHLUSS.includes(k))],
    ...(eigene.length ? [["eigene Antworten", eigene]] : []),
  ].map(([titel, liste]) => `<optgroup label="${titel}">${liste.map(([k, n]) => `<option value="${stEsc(k)}" ${k === wahl ? "selected" : ""}>${stEsc(n)}</option>`).join("")}</optgroup>`).join("");
};

// ------------------------------------------------------------------ Position halten (gleich in allen peBs-Karten)
// Was man antippt, bleibt beim Neuzeichnen der Karte genau an seiner Stelle auf dem Bildschirm – auch wenn sie kurz
// nachlädt (solange hält die Karte ihre Höhe). Verschwindet es (z. B. ein erledigter Eintrag), rückt das Nächste an
// seine Stelle. Zeichnet die Karte ohne Tippen neu (neue Daten), bleibt stehen, was oben im Bild ist. Rollt man selbst
// (Wischen, Mausrad, Tasten), tippt man außerhalb der Karte oder ändert sich die Größe des Bildes (Tastatur auf dem
// Handy), hält der Baustein nichts mehr fest; Elemente in einem Fenster über der Seite hält er nie. Von selbst rollt
// eine Karte nie mehr ganz nach oben: PebsPosition.zeigen(el) bringt Aufgeklapptes nur so weit ins Bild, dass sein
// Anfang zu sehen ist ({ ganz: true }: das ganze Element, wenn es passt); nur Sprünge aus einer anderen Karte dürfen
// mit { oben: true } an den oberen Rand. Erkannt werden Elemente am Merkmal (data-…, id, name, for, href; sonst Tag und
// Klassen) und ihrer Nummer darunter – so übersteht der Halt das Neuzeichnen (innerHTML).
// „Weitere zeigen“ (Attribut data-pebs-weiter am Knopf, bei Umschaltern nur im zugeklappten Zustand): gehalten wird,
// was über dem Knopf steht, nicht der Knopf oder das Nächste – neue Zeilen wachsen nach unten, die Ansicht bleibt stehen.
// Einbinden: PebsPosition.anbinden(this.shadowRoot) direkt nach attachShadow; mehrfaches Anbinden schadet nicht.
class PebsPosition {
  static anbinden(wurzel) {
    if (!wurzel || typeof MutationObserver === "undefined" || typeof wurzel.addEventListener !== "function") return null;
    let p = PebsPosition.gebunden.get(wurzel);
    if (!p) {
      try {
        p = new PebsPosition(wurzel);
      } catch (_e) {
        return null; // Tests ohne echtes DOM: ohne Halt
      }
      PebsPosition.gebunden.set(wurzel, p);
    }
    return p;
  }

  // Element ins Bild bringen, ohne zu springen: nur wenn sein Anfang nicht zu sehen ist, und nur so weit wie nötig.
  static zeigen(el, { oben = false, ganz = false, glatt = true } = {}) {
    if (!el?.isConnected || typeof el.getBoundingClientRect !== "function") return;
    for (const w of [el.shadowRoot, el.getRootNode?.()]) {
      const p = w && PebsPosition.gebunden.get(w);
      if (!p) continue;
      p.loslassen(); // die Karte will selbst dorthin – nichts mehr festhalten …
      p.frei = Date.now() + 1200; // … auch nicht beim gleich folgenden Neuzeichnen
    }
    const r = el.getBoundingClientRect();
    if (!r.height && !r.width) return;
    const kopf = PebsPosition.kopf(el);
    const hoehe = window.innerHeight || document.documentElement.clientHeight || 0;
    let dy = 0;
    if (oben || r.top < kopf) dy = r.top - kopf - 8;
    else {
      // so viel vom Anfang soll zu sehen sein: ein Drittel des Bildes – mit ganz das ganze Element, wenn es passt
      const passt = ganz && r.height <= hoehe - kopf - 16;
      const anfang = passt ? r.height : Math.min(r.height, Math.max(80, (hoehe - kopf) * 0.33));
      if (r.top + anfang > hoehe) dy = Math.min(r.top + anfang - hoehe + 8, r.top - kopf - 8);
    }
    if (Math.abs(dy) >= 1) PebsPosition.rollen(el, dy, glatt);
  }

  // Unterkante der Kopfleiste von Home Assistant (Titel und Tabs) – darunter beginnt das Sichtbare
  static kopf(start) {
    let n = start;
    for (let i = 0; i < 40 && n; i += 1) {
      const host = n.getRootNode?.()?.host;
      if (!host) break;
      if (host.localName === "hui-root") {
        const r = host.shadowRoot?.querySelector(".header")?.getBoundingClientRect();
        if (r) return r.height > 0 ? Math.max(0, r.bottom) : 0;
        break;
      }
      n = host;
    }
    try {
      const h = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height"));
      return Number.isFinite(h) && h > 0 ? h : 56;
    } catch (_e) {
      return 56;
    }
  }

  // Der Bereich, in dem die Karte rollt (in Home Assistant meist die ganze Seite)
  static rollbar(start) {
    for (let n = start; n;) {
      n = n.assignedSlot || n.parentElement || n.parentNode?.host || null;
      if (!n || n === document.body || n === document.documentElement) break;
      let oy = "";
      try {
        oy = getComputedStyle(n).overflowY;
      } catch (_e) {
        oy = "";
      }
      if (["auto", "scroll", "overlay"].includes(oy) && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return document.scrollingElement || document.documentElement;
  }

  // Rollen; gibt den Bereich zurück und wie weit er sich (sofort) bewegt hat
  static rollen(start, dy, glatt = false) {
    const s = PebsPosition.rollbar(start);
    const vorher = s.scrollTop;
    let ruhig = false;
    try {
      ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (_e) {
      ruhig = false;
    }
    try {
      s.scrollBy({ top: dy, behavior: glatt && !ruhig ? "smooth" : "instant" });
    } catch (_e) {
      s.scrollTop += dy;
    }
    return { s, bewegt: s.scrollTop - vorher };
  }

  // Merkmal eines Elements, das das Neuzeichnen übersteht (leer: keins)
  static merkmal(el) {
    if (!el || el.nodeType !== 1 || !el.attributes) return "";
    const teile = [];
    for (const a of el.attributes) {
      const stark = (a.name.startsWith("data-") && !a.name.startsWith("data-pebs")) ||
        ["id", "name", "for", "href"].includes(a.name);
      if (stark && a.value.length <= 300) teile.push(`[${a.name}="${window.CSS.escape(a.value)}"]`);
    }
    if (teile.length) return el.localName + teile.join("");
    const klassen = [...(el.classList || [])].filter((k) => !/^(auf|zu|offen|aktiv|an|aus|busy|laeuft|neu|gewaehlt|markiert)$/.test(k));
    return klassen.length ? el.localName + klassen.map((k) => `.${window.CSS.escape(k)}`).join("") : "";
  }

  static global() {
    if (PebsPosition.angemeldet) return;
    PebsPosition.angemeldet = true;
    const nutzer = () => {
      const t = Date.now();
      for (const p of PebsPosition.alle) {
        if (!p.wurzel.host?.isConnected) PebsPosition.alle.delete(p); // kommt beim nächsten Tippen wieder dazu
        p.bewegt = t;
        p.loslassen();
      }
    };
    let startY = null;
    window.addEventListener("wheel", nutzer, { passive: true, capture: true });
    window.addEventListener("touchstart", (ev) => { startY = ev.touches?.[0]?.clientY ?? null; }, { passive: true, capture: true });
    window.addEventListener("touchmove", (ev) => {
      const y = ev.touches?.[0]?.clientY;
      if (startY === null || y === undefined || Math.abs(y - startY) > 10) nutzer(); // kleines Zittern beim Tippen zählt nicht
    }, { passive: true, capture: true });
    window.addEventListener("keydown", (ev) => {
      const t = ev.composedPath?.()[0];
      if (t && (t.isContentEditable || ["input", "textarea", "select"].includes(t.localName))) return;
      if (["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End", " "].includes(ev.key)) nutzer();
    }, true);
    // Ein Tipp außerhalb einer Karte (auch auf die Bildlaufleiste) beendet ihren Halt
    window.addEventListener("pointerdown", (ev) => {
      const pfad = ev.composedPath?.() || [];
      for (const p of PebsPosition.alle) if (!pfad.includes(p.wurzel)) p.loslassen();
    }, { passive: true, capture: true });
    // Tastatur auf dem Handy, Drehen, anderes Fenster: das Bild ändert sich – der Browser rollt dann selbst
    window.addEventListener("resize", nutzer, { passive: true });
    window.visualViewport?.addEventListener("resize", nutzer, { passive: true });
  }

  constructor(wurzel) {
    this.wurzel = wurzel;
    this.halt = null; // nach dem Tippen: { kette, seit, ende, max, hoehe }
    this.oben = null; // ohne Tippen: was oben im Bild ist
    this.bewegt = 0;
    this.gerollt = 0;
    this.min = null;
    this.box = null;
    this.uhr = null;
    this.bild = 0;
    this.frei = 0; // bis dahin hält der Baustein nichts fest (die Karte rollt selbst, zeigen)
    const merken = (ev) => this.tippen(ev);
    wurzel.addEventListener("pointerdown", merken, true);
    wurzel.addEventListener("click", merken, true);
    wurzel.addEventListener("change", merken, true);
    wurzel.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") merken(ev); }, true);
    PebsPosition.global();
    this.zeichnenAbfangen();
    this.beob = new MutationObserver(() => this.neu());
    this.beob.observe(wurzel, { childList: true, subtree: true });
  }

  // Zeichnet die Karte alles neu (wurzel.innerHTML = …), ist die neue ha-card einen Moment lang leer. Der Browser
  // rollte dann ganz nach oben. Deshalb vorher die Höhe festhalten; neu() gibt sie wieder frei.
  zeichnenAbfangen() {
    const art = typeof ShadowRoot === "undefined" ? null : Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "innerHTML")
      || Object.getOwnPropertyDescriptor(window.Element?.prototype || {}, "innerHTML");
    if (!art?.set || !(this.wurzel instanceof ShadowRoot)) return;
    const p = this;
    Object.defineProperty(this.wurzel, "innerHTML", {
      configurable: true,
      get() { return art.get.call(this); },
      set(html) {
        const host = this.host;
        if (!p.min && host?.isConnected && host.style) {
          const h = host.getBoundingClientRect().height;
          if (h && PebsPosition.rollbar(host).scrollTop >= 1) {
            p.min = { alt: host.style.minHeight };
            host.style.minHeight = `${Math.round(h)}px`;
          }
        }
        art.set.call(this, html);
      },
    });
  }

  // Die neue ha-card, solange sie ihren Inhalt noch nicht zeigt (Lit zeichnet erst im nächsten Schritt)
  unfertig() {
    const k = this.wurzel.querySelector("ha-card");
    return k?.shadowRoot && !k.shadowRoot.querySelector("slot") ? k : null;
  }

  tippen(ev) {
    const jetzt = Date.now();
    if (ev.type !== "pointerdown" && this.halt && jetzt - this.halt.seit < 800) return; // schon gemerkt
    const host = this.wurzel.host;
    if (!host?.isConnected) return;
    const pfad = ev.composedPath?.() || [];
    const ziel = pfad.find((n) => n?.nodeType === 1 && n.getRootNode?.() === this.wurzel);
    const kette = [];
    for (let el = ziel; el && kette.length < 8; el = el.parentElement) {
      const k = this.eintrag(el);
      if (k) kette.push(k);
    }
    // Eindeutige Merkmale (data-…, id) zuerst: Klassen allein treffen nach dem Aufklappen leicht die nächste Zeile
    kette.sort((a, b) => b.sel.includes("[") - a.sel.includes("["));
    const oben = this.obenFinden();
    if (oben) kette.push(oben); // zur Not: was oben im Bild ist
    const weiter = pfad.find((n) => n?.nodeType === 1 && n.hasAttribute?.("data-pebs-weiter"));
    const fest = weiter ? this.darueber(weiter) : null;
    if (fest) kette.splice(0, kette.length, fest);
    if (!kette.length) return;
    PebsPosition.alle.add(this);
    this.anschliessen();
    this.mindestEnde();
    this.halt = { kette, seit: jetzt, ende: jetzt + PebsPosition.FENSTER, max: jetzt + PebsPosition.MAX,
      hoehe: host.getBoundingClientRect().height || 0 };
    this.wecker();
  }

  // Was über einem Knopf „Weitere zeigen“ steht (am Knopf hochsteigen, bis davor etwas mit Merkmal kommt)
  darueber(knopf) {
    for (let n = knopf; n && n.getRootNode?.() === this.wurzel; n = n.parentElement) {
      const oben = n.getBoundingClientRect().top;
      for (let v = n.previousElementSibling; v; v = v.previousElementSibling) {
        const k = v.getBoundingClientRect().bottom <= oben + 1 ? this.eintrag(v) : null;
        if (k) return { ...k, danach: null, davor: null };
      }
    }
    return null;
  }

  eintrag(el) {
    const sel = PebsPosition.merkmal(el);
    if (!sel) return null;
    const r = el.getBoundingClientRect();
    if (!r.height && !r.width) return null;
    return { sel, nr: this.nummer(el, sel), top: r.top, danach: this.nachbar(el, "nextElementSibling"),
      davor: this.nachbar(el, "previousElementSibling") };
  }

  nachbar(el, richtung) {
    let n = el[richtung];
    for (let i = 0; n && i < 6; i += 1, n = n[richtung]) {
      const sel = PebsPosition.merkmal(n);
      const r = n.getBoundingClientRect();
      if (sel && (r.height || r.width)) return { sel, nr: this.nummer(n, sel), top: r.top };
    }
    return null;
  }

  nummer(el, sel) {
    try {
      return Math.max(0, [...this.wurzel.querySelectorAll(sel)].indexOf(el));
    } catch (_e) {
      return 0;
    }
  }

  finden(sel, nr) {
    try {
      return this.wurzel.querySelectorAll(sel)[nr] || null;
    } catch (_e) {
      return null;
    }
  }

  // Nach dem Neuzeichnen (MutationObserver – noch vor dem nächsten Bild)
  neu(versuch = 0) {
    const jetzt = Date.now();
    if (this.halt && jetzt > this.halt.ende) this.loslassen(false);
    const host = this.wurzel.host;
    if (!host?.isConnected) {
      this.mindestEnde();
      return;
    }
    const karte = versuch < 5 ? this.unfertig() : null;
    if (karte) { // erst messen, wenn die ha-card fertig ist – noch vor dem nächsten Bild, notfalls im nächsten
      const weiter = () => this.neu(versuch + 1);
      if (versuch < 4) Promise.resolve(karte.updateComplete).then(weiter, weiter);
      else requestAnimationFrame(weiter);
      return;
    }
    PebsPosition.alle.add(this);
    this.anschliessen(); // ab jetzt merkt sich der Baustein beim Rollen, was oben im Bild ist
    if (jetzt < this.frei) {
      // die Karte rollt gerade selbst (zeigen) – nichts festhalten
    } else if (this.halt) {
      this.halt.ende = Math.min(this.halt.max, Math.max(this.halt.ende, jetzt + PebsPosition.NACHLAUF));
      this.mindestHalten(); // erst die Höhe halten, dann messen – sonst rollt der Browser schon nach oben
      if (this.halten(this.halt.kette, true)) this.mindestEnde();
      this.wecker();
    } else if (this.oben && jetzt - this.bewegt > 400 && jetzt - this.gerollt > 200) {
      this.halten([this.oben], false); // nicht, während die Seite noch rollt (Schwung nach dem Wischen)
    }
    if (!this.halt) this.mindestEnde();
    this.oben = this.obenFinden();
  }

  halten(kette, tipp) {
    for (const k of kette) {
      let el = this.finden(k.sel, k.nr);
      let soll = k.top;
      if (!el && k.danach) el = this.finden(k.danach.sel, k.danach.nr); // das Nächste rückt an die Stelle
      if (!el && k.davor) {
        el = this.finden(k.davor.sel, k.davor.nr);
        soll = k.davor.top;
      }
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) continue;
      const dy = r.top - soll;
      if (Math.abs(dy) < 1) return true;
      const { s, bewegt } = PebsPosition.rollen(this.wurzel.host, dy, false);
      if (Math.abs(bewegt) >= 1 && Math.abs(el.getBoundingClientRect().top - r.top) < 0.5) {
        // bleibt beim Rollen stehen (z. B. in einem Fenster über der Seite): zurück, das Nächste versuchen
        try {
          s.scrollBy({ top: -bewegt, behavior: "instant" });
        } catch (_e) {
          s.scrollTop -= bewegt;
        }
        continue;
      }
      return true;
    }
    return !tipp;
  }

  // Was oben im Bild ist (nur wenn die Karte oben aus dem Bild ragt)
  obenFinden() {
    const host = this.wurzel.host;
    if (!host?.isConnected || typeof this.wurzel.elementFromPoint !== "function") return null;
    const kopf = PebsPosition.kopf(host);
    const h = host.getBoundingClientRect();
    if (h.top >= kopf || h.bottom <= kopf + 20) return null;
    const x = Math.min(Math.max(h.left + h.width / 2, 1), (window.innerWidth || 1) - 1);
    let el = this.wurzel.elementFromPoint(x, kopf + 12);
    for (; el && el.getRootNode?.() === this.wurzel; el = el.parentElement) {
      const k = this.eintrag(el);
      if (k) return k;
    }
    return null;
  }

  anschliessen() {
    const s = PebsPosition.rollbar(this.wurzel.host);
    if (s === this.box) return;
    const auf = s === document.scrollingElement || s === document.documentElement ? window : s;
    if (this.box) (this.box === document.scrollingElement || this.box === document.documentElement ? window : this.box)
      .removeEventListener("scroll", this.beimRollen);
    this.beimRollen = this.beimRollen || (() => {
      this.gerollt = Date.now();
      if (this.bild) return;
      this.bild = requestAnimationFrame(() => {
        this.bild = 0;
        if (!this.halt) this.oben = this.obenFinden();
      });
    });
    auf.addEventListener("scroll", this.beimRollen, { passive: true });
    this.box = s;
  }

  mindestHalten() {
    const host = this.wurzel.host;
    if (this.min || !host?.style || !this.halt?.hoehe) return;
    this.min = { alt: host.style.minHeight };
    host.style.minHeight = `${Math.round(this.halt.hoehe)}px`;
  }

  mindestEnde() {
    const host = this.wurzel.host;
    if (!this.min) return;
    if (host?.style) host.style.minHeight = this.min.alt;
    this.min = null;
  }

  wecker() {
    clearTimeout(this.uhr);
    const h = this.halt;
    if (!h) return;
    this.uhr = setTimeout(() => {
      if (this.halt === h && Date.now() >= h.ende) this.loslassen();
      else if (this.halt === h) this.wecker();
    }, Math.max(50, h.ende - Date.now() + 20));
  }

  loslassen(freigeben = true) {
    this.halt = null;
    clearTimeout(this.uhr);
    if (freigeben) this.mindestEnde();
  }
}
PebsPosition.gebunden = new WeakMap();
PebsPosition.alle = new Set();
PebsPosition.angemeldet = false;
PebsPosition.FENSTER = 2500; // so lange nach dem Tippen hält der Baustein fest …
PebsPosition.NACHLAUF = 1500; // … und nach jedem Neuzeichnen noch so lange (die Antwort des Diensts kommt später) …
PebsPosition.MAX = 10000; // … höchstens aber so lange

// ------------------------------------------------------------------ Rückmeldung beim Speichern (gleich in allen peBs-Karten)
// Der gedrückte Knopf blinkt „Wird gespeichert …“, danach steht dort „✓ Gespeichert“ oder „✗ Nicht gespeichert“ mit dem
// Grund darunter. Der Zustand hängt am Merkmal des Knopfs (Aktion, Formular, Kennung, Beschriftung) und übersteht so
// das Neuzeichnen der Karte. arbeit() meldet: false = nicht gespeichert, Text = nicht gespeichert mit Grund,
// Fehler werfen = nicht gespeichert mit Fehlertext, null = abgebrochen bzw. Rückfrage (keine Anzeige),
// alles andere = gespeichert.
class PebsSpeichern {
  constructor(wurzel) {
    this.wurzel = wurzel;
    this.stand = null;
    this.geaendert = new Set();
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(PebsSpeichern.STIL);
      wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
    } catch (e) {
      /* ohne eigenen Stil: nur der Text am Knopf wechselt */
    }
    this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
  }

  static merkmal(knopf) {
    const attr = (el) => [...el.attributes]
      .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name))
      .map((a) => `${a.name}=${a.value}`).join(",");
    const teile = [`${knopf.tagName}[${attr(knopf)}]`];
    const form = knopf.closest("form");
    if (form) {
      teile.push(`form[${attr(form)}]`);
      form.querySelectorAll('input[type="hidden"]').forEach((i) => teile.push(`${i.name}=${i.value}`));
    }
    for (let el = knopf.parentElement; el; el = el.parentElement) {
      const d = el.dataset || {};
      if (el !== form && (d.id || d.key || d.uid)) {
        teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
        break;
      }
    }
    teile.push(knopf._pebsSp ? knopf._pebsSp.text : (knopf.textContent || "").trim());
    return teile.join("|");
  }

  // arbeit ausführen und den Stand am Knopf zeigen; texte: {laeuft, ok, fehler} ersetzt die Standardtexte
  async speichern(knopf, arbeit, texte = {}) {
    if (!knopf || !knopf.isConnected) return arbeit();
    const merkmal = PebsSpeichern.merkmal(knopf);
    if (this.stand && this.stand.merkmal === merkmal && this.stand.phase === "laeuft") return undefined; // läuft schon
    this.beenden();
    const s = {
      merkmal, phase: "laeuft", grund: "",
      texte: { laeuft: "Wird gespeichert …", ok: "✓ Gespeichert", fehler: "✗ Nicht gespeichert", ...texte },
    };
    this.stand = s;
    this.anwenden();
    const beginn = Date.now();
    let ergebnis;
    let grund = "";
    try {
      ergebnis = await arbeit();
    } catch (e) {
      ergebnis = false;
      grund = String(e?.message || e || "");
    }
    if (ergebnis === null && !grund) {
      if (this.stand === s) this.beenden();
      return null;
    }
    if (typeof ergebnis === "string") grund = ergebnis;
    const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
    const rest = 450 - (Date.now() - beginn); // „Wird gespeichert …“ kurz sichtbar lassen
    if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
    if (this.stand !== s) return ergebnis;
    s.phase = ok ? "ok" : "fehler";
    s.grund = ok ? "" : grund;
    this.anwenden();
    clearTimeout(this.uhr);
    this.uhr = setTimeout(() => {
      if (this.stand === s) this.beenden();
    }, ok ? 2500 : 6000);
    return ergebnis;
  }

  anwenden() {
    const s = this.stand;
    if (!s || !this.wurzel) return;
    this.beobachter?.disconnect();
    try {
      for (const k of this.wurzel.querySelectorAll("button")) {
        const merk = k._pebsSp ? k._pebsSp.merkmal : PebsSpeichern.merkmal(k);
        if (merk === s.merkmal) this.zeigen(k, s);
      }
    } finally {
      this.beobachter?.observe(this.wurzel, { childList: true, subtree: true });
    }
  }

  zeigen(k, s) {
    if (!k._pebsSp) {
      k._pebsSp = { merkmal: s.merkmal, html: k.innerHTML, text: (k.textContent || "").trim(), phase: "" };
      this.geaendert.add(k);
    }
    if (k._pebsSp.phase === s.phase) return;
    k._pebsSp.phase = s.phase;
    k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
    k.classList.add(`pebs-sp-${s.phase}`);
    k.textContent = s.texte[s.phase];
    if (s.phase === "laeuft") k.setAttribute("aria-busy", "true");
    else k.removeAttribute("aria-busy");
    // Liegt der Knopf nach dem Neuzeichnen in einem zugeklappten Bereich, steht der Stand an dessen Überschrift
    let zu = null;
    for (let el = k.parentElement; el && el !== this.wurzel; el = el.parentElement) {
      if (el.tagName === "DETAILS" && !el.open) zu = el;
    }
    const ueberschrift = zu && zu.querySelector(":scope > summary");
    k._pebsSpMarke?.remove();
    k._pebsSpMarke = null;
    if (ueberschrift) {
      const m = document.createElement("span");
      m.className = `pebs-sp-marke pebs-sp-${s.phase}`;
      m.textContent = s.texte[s.phase];
      ueberschrift.appendChild(m);
      k._pebsSpMarke = m;
    }
    k._pebsSpGrund?.remove();
    if (s.phase === "fehler" && s.grund) {
      const g = document.createElement("span");
      g.className = "pebs-sp-grund";
      g.setAttribute("role", "alert");
      g.textContent = s.grund;
      if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
      else k.insertAdjacentElement("afterend", g);
      k._pebsSpGrund = g;
    }
  }

  beenden() {
    clearTimeout(this.uhr);
    this.stand = null;
    this.beobachter?.disconnect();
    for (const k of this.geaendert) {
      k._pebsSpGrund?.remove();
      k._pebsSpMarke?.remove();
      if (k.isConnected && k._pebsSp) {
        k.innerHTML = k._pebsSp.html;
        k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
        k.removeAttribute("aria-busy");
      }
      delete k._pebsSp;
      delete k._pebsSpGrund;
      delete k._pebsSpMarke;
    }
    this.geaendert.clear();
  }
}
PebsSpeichern.STIL = `
  .pebs-sp-laeuft { pointer-events:none; cursor:progress; animation:pebs-sp-blinken .9s ease-in-out infinite; }
  .pebs-sp-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
  .pebs-sp-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important; }
  .pebs-sp-marke { display:inline-block; margin-left:8px; padding:1px 8px; border-radius:10px; font-size:.78rem; font-weight:600; vertical-align:middle; }
  .pebs-sp-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
  @keyframes pebs-sp-blinken { 50% { opacity:.35; } }
  @media (prefers-reduced-motion: reduce) { .pebs-sp-laeuft { animation:none; opacity:.6; } }
`;

// ------------------------------------------------------------------ Animierter Aktualisieren-Knopf (gleich in allen peBs-Karten)
// Knöpfe, die Daten neu holen, tragen data-pebs-ak. Gedrückt dreht sich das ⟳, ein Lichtstreifen läuft über den Knopf und
// dort steht „Wird aktualisiert …“; danach steht kurz „Aktualisiert“ mit ✓ (grün) oder „Nicht aktualisiert“ (rot, Grund
// darunter). Läuft eine Aktualisierung im Hintergrund (Zeitplan, anderes Gerät), setzt die Karte data-pebs-ak="laeuft" –
// dann dreht sich der Knopf ebenso (ohne ✓ am Ende). Der Zustand hängt am Merkmal des Knopfs (Aktion,
// Kennung, Beschriftung) und übersteht das Neuzeichnen der Karte; die Drehung läuft dabei ohne Sprung weiter. Eigene
// Texte: data-pebs-ak-text="Wird eingelesen …|Eingelesen|Nicht eingelesen" am Knopf oder optionen beim Drücken.
// Einbinden: PebsAktualisieren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
// Drücken: PebsAktualisieren.anbinden(wurzel).aktualisieren(knopf, arbeit, optionen). arbeit() meldet: false = nicht
// aktualisiert, Text = nicht aktualisiert mit Grund, Fehler werfen = nicht aktualisiert mit Fehlertext, null = abgebrochen
// (keine Anzeige), alles andere = aktualisiert. optionen: { laeuft, ok, fehler } ersetzt die Texte; warten (ms, Standard
// 15 s): so lange weiterdrehen, wie die Karte den Knopf danach noch als laufend zeigt.
class PebsAktualisieren {
  static anbinden(wurzel) {
    if (!wurzel) return null;
    let a = PebsAktualisieren.gebunden.get(wurzel);
    if (!a) {
      a = new PebsAktualisieren(wurzel);
      PebsAktualisieren.gebunden.set(wurzel, a);
    }
    return a;
  }

  constructor(wurzel) {
    this.wurzel = wurzel;
    this.staende = new Map(); // Merkmal → { phase, beginn, texte, grund }
    this.extern = new Map(); // Merkmal → Beginn einer Aktualisierung, die die Karte als laufend zeigt
    this.geaendert = new Set();
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(PebsAktualisieren.STIL);
      wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
    } catch (e) {
      /* ohne eigenen Stil: nur Symbol und Text wechseln */
    }
    this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
    this.anwenden();
  }

  static merkmal(knopf) {
    if (knopf._pebsAk) return knopf._pebsAk.merkmal;
    const attr = (el) => [...el.attributes]
      .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name) && !a.name.startsWith("data-pebs-"))
      .map((a) => `${a.name}=${a.value}`).join(",");
    const teile = [`${knopf.tagName}[${attr(knopf)}]`];
    for (let el = knopf.parentElement; el; el = el.parentElement) {
      const d = el.dataset || {};
      if (d.id || d.key || d.uid) {
        teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
        break;
      }
    }
    teile.push((knopf.textContent || "").trim());
    return teile.join("|");
  }

  static texte(knopf, s) {
    const [laeuft, ok, fehler] = String(knopf.getAttribute("data-pebs-ak-text") || "").split("|");
    const eigen = Object.fromEntries(Object.entries({ laeuft, ok, fehler }).filter(([, t]) => t));
    return { ...PebsAktualisieren.TEXTE, ...eigen, ...(s ? s.texte : {}) };
  }

  // Zeigt die Karte den Knopf (nach dem Neuzeichnen) als laufend?
  laeuftExtern(merkmal) {
    if (typeof this.wurzel.querySelectorAll !== "function") return false;
    return [...this.wurzel.querySelectorAll('[data-pebs-ak="laeuft"]')].some((k) => PebsAktualisieren.merkmal(k) === merkmal);
  }

  // arbeit ausführen und den Stand am Knopf zeigen
  async aktualisieren(knopf, arbeit, optionen = {}) {
    if (!knopf || !knopf.isConnected) return arbeit();
    if (!knopf.hasAttribute("data-pebs-ak")) knopf.setAttribute("data-pebs-ak", "");
    const merkmal = PebsAktualisieren.merkmal(knopf);
    const alt = this.staende.get(merkmal);
    if (alt && alt.phase === "laeuft") return undefined; // läuft schon
    clearTimeout(alt?.uhr);
    const { warten = 15000, ...texte } = optionen || {};
    const s = { merkmal, phase: "laeuft", beginn: this.extern.get(merkmal) ?? Date.now(), grund: "", texte };
    this.staende.set(merkmal, s);
    this.anwenden();
    const start = Date.now();
    let ergebnis;
    let grund = "";
    try {
      ergebnis = await arbeit();
    } catch (e) {
      ergebnis = false;
      grund = String(e?.message || e || "");
    }
    if (ergebnis === null && !grund) {
      if (this.staende.get(merkmal) === s) this.loesen(merkmal);
      return null;
    }
    if (typeof ergebnis === "string") grund = ergebnis;
    const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
    const rest = 1000 - (Date.now() - start); // mindestens eine Umdrehung – man sieht, dass der Druck ankam
    if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
    // Zeigt die Karte noch „läuft“ (Arbeit im Hintergrund), weiterdrehen, bis sie fertig meldet
    const bis = Date.now() + warten;
    while (ok && this.staende.get(merkmal) === s && Date.now() < bis && this.laeuftExtern(merkmal)) {
      await new Promise((fertig) => setTimeout(fertig, 250));
    }
    if (this.staende.get(merkmal) !== s) return ergebnis;
    this.extern.delete(merkmal); // das ✓ kommt von hier, nicht noch einmal vom Ende im Hintergrund
    s.phase = ok ? "ok" : "fehler";
    s.grund = ok ? "" : grund;
    this.anwenden();
    s.uhr = setTimeout(() => {
      if (this.staende.get(merkmal) === s) this.loesen(merkmal);
    }, ok ? 2200 : 6000);
    return ergebnis;
  }

  loesen(merkmal) {
    clearTimeout(this.staende.get(merkmal)?.uhr);
    this.staende.delete(merkmal);
    this.anwenden();
  }

  anwenden() {
    if (!this.wurzel || typeof this.wurzel.querySelectorAll !== "function") return;
    this.beobachter?.disconnect();
    try {
      const jetzt = Date.now();
      const knoepfe = [...this.wurzel.querySelectorAll("[data-pebs-ak]")];
      const gesehen = new Map(); // Merkmal → läuft laut Karte
      for (const k of knoepfe) {
        const m = PebsAktualisieren.merkmal(k);
        gesehen.set(m, gesehen.get(m) || k.getAttribute("data-pebs-ak") === "laeuft");
      }
      // Lauf im Hintergrund zu Ende (oder Knopf nicht mehr zu sehen): einfach wieder normal – das ✓ gibt es nur nach dem Drücken
      for (const m of this.extern.keys()) {
        if (!gesehen.get(m)) this.extern.delete(m);
      }
      for (const [m, laeuft] of gesehen) {
        if (laeuft && !this.extern.has(m)) this.extern.set(m, this.staende.get(m)?.beginn ?? jetzt);
      }
      for (const k of this.geaendert) {
        if (!k.isConnected) {
          k._pebsAkGrund?.remove();
          this.geaendert.delete(k);
        }
      }
      for (const k of knoepfe) {
        const m = PebsAktualisieren.merkmal(k);
        const s = this.staende.get(m);
        const phase = s ? s.phase : this.extern.has(m) ? "laeuft" : "";
        this.zeigen(k, phase, s, s?.beginn ?? this.extern.get(m) ?? jetzt);
      }
    } finally {
      this.beobachter?.observe(this.wurzel, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-pebs-ak"] });
    }
  }

  zeigen(k, phase, s, beginn) {
    if (!phase) {
      if (k._pebsAk) this.zuruecksetzen(k);
      return;
    }
    const grund = phase === "fehler" && s ? s.grund : "";
    if (!k._pebsAk) {
      k._pebsAk = {
        merkmal: PebsAktualisieren.merkmal(k), html: k.innerHTML, phase: "", grund: "",
        titel: k.getAttribute("title"), aria: k.getAttribute("aria-label"),
      };
      this.geaendert.add(k);
    }
    if (k._pebsAk.phase === phase && k._pebsAk.grund === grund) return;
    if (phase === "laeuft" && k._pebsAk.phase !== "laeuft") {
      k.style.setProperty("--pebs-ak-phase", `-${(Date.now() - beginn) % 1000}ms`); // Drehung ohne Sprung fortsetzen
    }
    k._pebsAk.phase = phase;
    k._pebsAk.grund = grund;
    const texte = PebsAktualisieren.texte(k, s);
    const vorlage = document.createElement("template");
    vorlage.innerHTML = k._pebsAk.html;
    const inhalt = vorlage.content;
    const symbol = { laeuft: "mdi:refresh", ok: "mdi:check", fehler: "mdi:alert-circle-outline" }[phase];
    let ikon = inhalt.querySelector("ha-icon");
    if (!ikon) {
      ikon = document.createElement("ha-icon");
      const anderes = inhalt.querySelector("ha-svg-icon, svg");
      if (anderes) anderes.replaceWith(ikon);
      else inhalt.prepend(ikon);
    }
    ikon.setAttribute("icon", symbol);
    ikon.classList.add("pebs-ak-ikon");
    // Beschriftung: der erste Text außerhalb des Symbols bekommt den neuen Text (Leerzeichen davor und danach bleiben),
    // weitere Texte werden leer
    let beschriftet = false;
    const gang = document.createTreeWalker(inhalt, NodeFilter.SHOW_TEXT);
    for (let t = gang.nextNode(); t; t = gang.nextNode()) {
      if (ikon.contains(t) || !t.nodeValue.trim()) continue;
      const [, vor, , nach] = t.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
      t.nodeValue = beschriftet ? "" : vor + texte[phase] + nach;
      beschriftet = true;
    }
    k.replaceChildren(inhalt);
    k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler");
    k.classList.add(`pebs-ak-${phase}`);
    k.classList.toggle("pebs-ak-rund", !beschriftet);
    if (phase === "laeuft") k.setAttribute("aria-busy", "true");
    else k.removeAttribute("aria-busy");
    const titel = grund ? `${texte[phase]}: ${grund}` : texte[phase];
    k.setAttribute("title", titel);
    if (!beschriftet) k.setAttribute("aria-label", titel);
    k._pebsAkGrund?.remove();
    k._pebsAkGrund = null;
    if (grund && beschriftet) {
      const g = document.createElement("span");
      g.className = "pebs-ak-grund";
      g.setAttribute("role", "alert");
      g.textContent = grund;
      if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
      else k.insertAdjacentElement("afterend", g);
      k._pebsAkGrund = g;
    }
  }

  zuruecksetzen(k) {
    const a = k._pebsAk;
    k._pebsAkGrund?.remove();
    k.innerHTML = a.html;
    k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler", "pebs-ak-rund");
    k.removeAttribute("aria-busy");
    k.style.removeProperty("--pebs-ak-phase");
    if (a.titel === null) k.removeAttribute("title");
    else k.setAttribute("title", a.titel);
    if (a.aria === null) k.removeAttribute("aria-label");
    else k.setAttribute("aria-label", a.aria);
    delete k._pebsAk;
    delete k._pebsAkGrund;
    this.geaendert.delete(k);
  }
}
PebsAktualisieren.gebunden = new WeakMap();
PebsAktualisieren.TEXTE = { laeuft: "Wird aktualisiert …", ok: "Aktualisiert", fehler: "Nicht aktualisiert" };
PebsAktualisieren.STIL = `
  [data-pebs-ak] { transition:transform .12s ease, background-color .25s ease, border-color .25s ease, color .25s ease; }
  [data-pebs-ak]:active { transform:scale(.94); }
  [data-pebs-ak] ha-icon { display:inline-flex; transition:transform .45s ease; }
  @media (hover: hover) {
    [data-pebs-ak]:not(.pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler, :disabled):hover ha-icon { transform:rotate(180deg); }
  }
  .pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler { position:relative; overflow:hidden; opacity:1 !important; }
  .pebs-ak-laeuft { pointer-events:none; cursor:progress; }
  .pebs-ak-laeuft .pebs-ak-ikon { animation:pebs-ak-drehen 1s linear infinite; animation-delay:var(--pebs-ak-phase, 0ms); }
  .pebs-ak-laeuft:not(.pebs-ak-rund)::after {
    content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none;
    background:linear-gradient(105deg, transparent 30%, rgba(255,255,255,.5) 50%, transparent 70%) no-repeat;
    background:linear-gradient(105deg, transparent 30%, color-mix(in srgb, currentColor 40%, transparent) 50%, transparent 70%) no-repeat;
    background-size:250% 100%; animation:pebs-ak-streifen 1.4s ease-in-out infinite;
  }
  .pebs-ak-laeuft.pebs-ak-rund { color:var(--primary-color, #03a9f4) !important; animation:pebs-ak-puls 1.2s ease-out infinite; }
  .pebs-ak-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
  .pebs-ak-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important;
    animation:pebs-ak-wackeln .45s ease-in-out; }
  .pebs-ak-ok .pebs-ak-ikon { animation:pebs-ak-hupf .5s cubic-bezier(.3, 1.6, .5, 1) both; }
  .pebs-ak-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
  @keyframes pebs-ak-drehen { to { transform:rotate(360deg); } }
  @keyframes pebs-ak-streifen { from { background-position:130% 0; } to { background-position:-30% 0; } }
  @keyframes pebs-ak-puls {
    from { box-shadow:0 0 0 0 rgba(3, 169, 244, .45); box-shadow:0 0 0 0 color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent); }
    to { box-shadow:0 0 0 10px rgba(3, 169, 244, 0); box-shadow:0 0 0 10px color-mix(in srgb, var(--primary-color, #03a9f4) 0%, transparent); }
  }
  @keyframes pebs-ak-hupf { from { transform:scale(.2) rotate(-120deg); opacity:0; } to { transform:none; opacity:1; } }
  @keyframes pebs-ak-wackeln { 20%, 60% { transform:translateX(-3px); } 40%, 80% { transform:translateX(3px); } }
  @media (prefers-reduced-motion: reduce) {
    .pebs-ak-laeuft .pebs-ak-ikon { animation-duration:2.5s; }
    .pebs-ak-laeuft::after, .pebs-ak-laeuft.pebs-ak-rund, .pebs-ak-ok .pebs-ak-ikon, .pebs-ak-fehler { animation:none; }
  }
`;

// ------------------------------------------------------------------ Zeile „Zuletzt aktualisiert“ (gleich in allen peBs-Karten)
// Steht neben jedem Aktualisieren-Knopf: immer mit Datum und Uhrzeit, z. B. „Zuletzt aktualisiert: 27.12.2026, 17:13 Uhr“.
// zeit: ISO-Text, Millisekunden oder leer (dann „noch nie“). Reiner Text ohne HTML.
const pebsStand = (zeit) => {
  const d = new Date(typeof zeit === "string" ? zeit.trim().replace(/^(\d{4}-\d{2}-\d{2}) (?=\d)/, "$1T") : zeit || NaN);
  if (Number.isNaN(d.getTime())) return "Zuletzt aktualisiert: noch nie";
  const z = (n) => String(n).padStart(2, "0");
  return `Zuletzt aktualisiert: ${z(d.getDate())}.${z(d.getMonth() + 1)}.${d.getFullYear()}, ${z(d.getHours())}:${z(d.getMinutes())} Uhr`;
};
// ------------------------------------------------------------------ Ende „Animierter Aktualisieren-Knopf“

// ─── Auswahl als helles Feld mit Liste (gemeinsamer Baustein „PebsAuswahl“, Fassung 2 vom 1.1.2027) ───────────────────────────
// Wunsch des Nutzers (1.1.2027): Auswahlfelder sollen überall aussehen wie „Gerätekategorie“ in peBs Geräteverwaltung –
// helles Feld mit dem jetzigen Wert und Pfeil, antippen klappt darunter die Liste auf (ab 9 Einträgen mit Suchfeld).
// Gleich in allen peBs-Karten; Änderungen in allen Karten mitziehen.
// Einbinden: PebsAuswahl.anbinden(shadowRoot, "select.st-wahl") – das <select> bleibt im HTML der Karte (und in den
// Tests) unverändert; der Baustein blendet es aus, setzt beim Antippen einer Zeile seinen Wert und löst „change“ aus,
// die Karte merkt also nichts. Nach dem Neuzeichnen der Karte wird eine offene Liste wieder geöffnet.
// Fassung 2: (a) auch für <input list="…"> (Feld mit Vorschlägen): die Vorschläge stehen als Liste da, ein neuer Text
// wird über das Suchfeld angelegt („… neu anlegen“), der Baustein setzt den Wert und löst „input“ und „change“ aus
// (data-pebs-aw-neu="aus": nur Vorhandenes). (b) <select data-pebs-aw-neu>: Neues über das Suchfeld – der Baustein hängt
// eine <option> mit dem Text an und wählt sie; der Wert des Attributs nennt eine Option, die dann nicht gezeigt wird
// (z. B. „Neuer Grund …“). (c) Felder ohne st-wahl füllen die Zeile (pebs-aw-feld); data-pebs-aw-schmal: nur so breit
// wie der Text.
class PebsAuswahl {
  static anbinden(wurzel, auswahl = "select[data-pebs-auswahl]") {
    if (!wurzel || typeof wurzel.querySelectorAll !== "function" || typeof document === "undefined") return null;
    if (!wurzel.__pebsAuswahl) wurzel.__pebsAuswahl = new PebsAuswahl(wurzel, auswahl);
    return wurzel.__pebsAuswahl;
  }

  constructor(wurzel, auswahl) {
    this.wurzel = wurzel;
    this.auswahl = auswahl;
    this.offen = null; // { key, text, rollen }
    this.geplant = false;
    const an = (art, f) => { if (typeof wurzel.addEventListener === "function") wurzel.addEventListener(art, f, true); };
    an("click", (e) => this.klick(e));
    an("input", (e) => this.tippen(e));
    an("keydown", (e) => this.taste(e));
    if (typeof MutationObserver === "function") new MutationObserver(() => this.planen()).observe(wurzel, { childList: true, subtree: true });
    this.planen();
  }

  planen() {
    if (this.geplant) return;
    this.geplant = true;
    Promise.resolve().then(() => { this.geplant = false; try { this.pruefen(); } catch (e) { /* die Karte bleibt bedienbar */ } });
  }

  stil() {
    const w = this.wurzel;
    if (w.querySelector && w.querySelector("style[data-pebs-auswahl]")) return;
    const s = document.createElement("style");
    s.setAttribute("data-pebs-auswahl", "");
    s.textContent = PebsAuswahl.CSS;
    w.appendChild(s);
  }

  schluessel(sel, nr) {
    const teile = [...sel.attributes].filter((a) => a.name.startsWith("data-") && !["data-vorher", "data-spaeter", "data-pebs-aw", "data-pebs-x"].includes(a.name)).map((a) => `${a.name}=${a.value}`);
    return `${teile.join("|") || sel.name || sel.className.replace(/\s*pebs-aw-quelle/, "").replace(/\bst-(?!wahl)\S+/g, "").trim()}#${nr}`;
  }

  istFeld(sel) { return sel.tagName === "INPUT"; }

  // Einträge der Quelle: [{ gruppe }] und [{ wert, text, an, aus }]
  eintraege(sel) {
    if (this.istFeld(sel)) {
      const id = sel.getAttribute("list");
      const dl = id ? [...this.wurzel.querySelectorAll("datalist")].find((d) => d.id === id) : null;
      const werte = dl ? [...dl.querySelectorAll("option")].map((o) => o.value).filter(Boolean) : [];
      if (sel.value && !werte.some((w) => w.toLowerCase() === sel.value.toLowerCase())) werte.push(sel.value);
      const leer = sel.value && !sel.required ? [{ wert: "", text: (sel.getAttribute("placeholder") || "").trim() || "– kein Eintrag –", an: false }] : [];
      return [...leer, ...[...new Set(werte)].map((w) => ({ wert: w, text: w, an: w === sel.value }))];
    }
    const weg = sel.hasAttribute("data-pebs-aw-neu") ? sel.getAttribute("data-pebs-aw-neu") : null;
    const aus = [];
    const eine = (o) => { if (!o.hidden && !(weg && o.value === weg)) aus.push({ wert: o.value, text: o.textContent, an: o.selected, aus: o.disabled }); };
    for (const kind of sel.children) {
      if (kind.tagName === "OPTGROUP") { aus.push({ gruppe: kind.label }); [...kind.children].forEach(eine); } else if (kind.tagName === "OPTION") eine(kind);
    }
    return aus;
  }

  neuErlaubt(sel) { return this.istFeld(sel) ? sel.getAttribute("data-pebs-aw-neu") !== "aus" && !sel.readOnly : sel.hasAttribute("data-pebs-aw-neu"); }

  text(sel) {
    if (this.istFeld(sel)) return sel.value;
    const o = sel.options && sel.options[sel.selectedIndex];
    return o ? o.textContent : "";
  }

  pruefen() {
    const w = this.wurzel;
    const alle = [...w.querySelectorAll(this.auswahl)];
    if (!alle.length) { this.offen = null; return; }
    this.stil();
    const zahl = new Map();
    for (const sel of alle) {
      const roh = this.schluessel(sel, 0);
      const nr = zahl.get(roh) || 0;
      zahl.set(roh, nr + 1);
      const key = this.schluessel(sel, nr);
      let k = sel.nextElementSibling;
      if (!k || !k.classList || !k.classList.contains("pebs-aw-knopf")) {
        k = document.createElement("button");
        k.type = "button";
        k.innerHTML = `<span></span><ha-icon icon="mdi:chevron-down"></ha-icon>`;
        sel.classList.add("pebs-aw-quelle");
        sel.after(k);
      }
      const feld = !sel.classList.contains("st-wahl");
      const klassen = `pebs-aw-knopf ${feld ? (sel.hasAttribute("data-pebs-aw-schmal") ? "pebs-aw-schmal" : "pebs-aw-feld") : ""} ${[...sel.classList].filter((c) => /^st-/.test(c) && c !== "st-wahl").join(" ")}`.replace(/\s+/g, " ").trim();
      if (k.className !== klassen) k.className = klassen;
      if (k.dataset.pebsAw !== key) k.dataset.pebsAw = key;
      if (sel.dataset.pebsAw !== key) sel.dataset.pebsAw = key;
      const t = this.text(sel);
      const zeigen = t || (this.istFeld(sel) ? (sel.getAttribute("placeholder") || "").trim() || "Auswählen …" : "");
      if (k.firstElementChild.textContent !== zeigen) k.firstElementChild.textContent = zeigen;
      if (k.firstElementChild.classList.contains("pebs-aw-leer") !== !t) k.firstElementChild.classList.toggle("pebs-aw-leer", !t);
      const titel = sel.getAttribute("aria-label") || sel.title || "Auswahl";
      if (k.title !== (sel.title || "")) k.title = sel.title || "";
      if (k.getAttribute("aria-label") !== `${titel}: ${t}`) k.setAttribute("aria-label", `${titel}: ${t}`);
      if (k.disabled !== !!sel.disabled) k.disabled = !!sel.disabled;
      const auf = !!this.offen && this.offen.key === key;
      if (k.getAttribute("aria-expanded") !== String(auf)) {
        k.setAttribute("aria-expanded", String(auf));
        k.lastElementChild.setAttribute("icon", `mdi:chevron-${auf ? "up" : "down"}`);
      }
      const box = k.nextElementSibling && k.nextElementSibling.classList && k.nextElementSibling.classList.contains("pebs-aw-box") ? k.nextElementSibling : null;
      if (auf && !box) this.kasten(sel, k);
      if (!auf && box) box.remove();
    }
    if (this.offen && !alle.some((s) => s.dataset.pebsAw === this.offen.key)) this.offen = null;
  }

  zeilen(sel, text) {
    const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const klein = String(text || "").trim().toLowerCase();
    const alle = this.eintraege(sel);
    let html = "";
    let kopf = "";
    for (const o of alle) {
      if (o.gruppe !== undefined) { kopf = `<div class="pebs-aw-gruppe">${esc(o.gruppe)}</div>`; continue; }
      if (klein && !o.text.toLowerCase().includes(klein)) continue;
      html += `${kopf}<button type="button" class="pebs-aw-zeile${o.an ? " an" : ""}" data-wert="${esc(o.wert)}"${o.aus ? " disabled" : ""}>${esc(o.text)}</button>`;
      kopf = "";
    }
    const neu = String(text || "").trim().replace(/\s+/g, " ");
    if (neu && this.neuErlaubt(sel) && !alle.some((o) => o.gruppe === undefined && o.wert !== "" && o.text.trim().toLowerCase() === klein)) html += `<button type="button" class="pebs-aw-zeile pebs-aw-neu" data-wert="${esc(neu)}" data-neu="1">„${esc(neu)}“ neu anlegen</button>`;
    if (!html && this.istFeld(sel) && !klein) return `<div class="pebs-aw-gruppe">noch nichts vorhanden – oben eintippen</div>`;
    return html || `<div class="pebs-aw-gruppe">nichts gefunden</div>`;
  }

  kasten(sel, k) {
    const o = this.offen;
    const box = document.createElement("div");
    box.className = "pebs-aw-box";
    box.dataset.pebsAwBox = o.key;
    const neu = this.neuErlaubt(sel);
    const viele = neu || this.eintraege(sel).length > 8;
    box.innerHTML = `${viele ? `<input type="search" class="pebs-aw-suche" maxlength="${Number(sel.getAttribute("maxlength")) || 80}" placeholder="${neu ? "Suchen oder neu …" : "Suchen …"}" aria-label="${neu ? "In der Liste suchen oder neu eingeben" : "In der Liste suchen"}" autocomplete="off">` : ""}<div class="pebs-aw-liste"></div>`;
    const liste = box.lastElementChild;
    if (viele) box.firstElementChild.value = o.text || "";
    liste.innerHTML = this.zeilen(sel, o.text);
    k.after(box);
    if (o.rollen) liste.scrollTop = o.rollen;
    liste.addEventListener("scroll", () => { if (this.offen) this.offen.rollen = liste.scrollTop; }, { passive: true });
    if (o.fokus && viele) { try { box.firstElementChild.focus({ preventScroll: true }); } catch (e) { /* ohne Fokus weiter */ } }
  }

  quelle(el) {
    const key = el && el.dataset && (el.dataset.pebsAw || (el.closest(".pebs-aw-box") || {}).dataset?.pebsAwBox);
    return key ? [...this.wurzel.querySelectorAll(this.auswahl)].find((s) => s.dataset.pebsAw === key) : null;
  }

  ziel(e) {
    const weg = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
    for (const el of weg) {
      if (el === this.wurzel) break;
      if (el && el.classList && (el.classList.contains("pebs-aw-knopf") || el.classList.contains("pebs-aw-zeile") || el.classList.contains("pebs-aw-box"))) return el;
    }
    return null;
  }

  klick(e) {
    const el = this.ziel(e);
    if (!el) return;
    e.stopPropagation();
    if (el.classList.contains("pebs-aw-box")) return; // Suchfeld und Zwischenraum: nichts weiter
    e.preventDefault();
    if (el.classList.contains("pebs-aw-knopf")) {
      if (el.disabled) return;
      const key = el.dataset.pebsAw;
      this.offen = this.offen && this.offen.key === key ? null : { key, text: "", rollen: 0 };
      this.pruefen();
      const box = this.offen && el.nextElementSibling;
      if (box && typeof PebsPosition !== "undefined" && typeof PebsPosition.zeigen === "function") { try { PebsPosition.zeigen(box, { ganz: true }); } catch (x) { /* bleibt, wo es ist */ } }
      return;
    }
    const sel = this.quelle(el);
    if (!sel || el.disabled) return;
    this.waehlen(sel, el.dataset.wert);
  }

  waehlen(sel, wert) {
    const anders = sel.value !== wert;
    this.offen = null;
    if (!this.istFeld(sel) && ![...sel.options].some((o) => o.value === wert)) { // neu angelegt
      const o = document.createElement("option");
      o.value = wert;
      o.textContent = wert;
      o.setAttribute("data-pebs-aw-eigen", ""); // die Karte erkennt daran: eben neu angelegt
      sel.appendChild(o);
    }
    sel.value = wert;
    this.pruefen();
    if (anders && this.istFeld(sel)) sel.dispatchEvent(new Event("input", { bubbles: true }));
    if (anders) sel.dispatchEvent(new Event("change", { bubbles: true }));
    this.planen();
  }

  tippen(e) {
    const feld = e.target && e.target.classList && e.target.classList.contains("pebs-aw-suche") ? e.target : (typeof e.composedPath === "function" ? e.composedPath()[0] : null);
    if (!feld || !feld.classList || !feld.classList.contains("pebs-aw-suche") || !this.offen) return;
    e.stopPropagation();
    const sel = this.quelle(feld);
    if (!sel) return;
    this.offen.text = feld.value;
    this.offen.fokus = true;
    this.offen.rollen = 0;
    feld.nextElementSibling.innerHTML = this.zeilen(sel, feld.value);
  }

  taste(e) {
    const feld = typeof e.composedPath === "function" ? e.composedPath()[0] : e.target;
    if (!feld || !feld.classList || !feld.classList.contains("pebs-aw-suche") || !this.offen) return;
    if (e.key === "Escape") { e.stopPropagation(); this.offen = null; this.pruefen(); return; }
    if (e.key !== "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    const z = feld.nextElementSibling.querySelectorAll("button.pebs-aw-zeile:not([disabled])");
    const sel = this.quelle(feld);
    if (z.length === 1 && sel) this.waehlen(sel, z[0].dataset.wert);
  }
}
PebsAuswahl.CSS = `
  select.pebs-aw-quelle, input.pebs-aw-quelle { display:none !important; }
  button.pebs-aw-knopf.pebs-aw-feld { display:flex; width:100%; justify-content:space-between; min-height:36px; font-size:inherit; }
  button.pebs-aw-knopf.pebs-aw-schmal { font-size:inherit; min-height:36px; }
  button.pebs-aw-knopf > span.pebs-aw-leer { color:var(--secondary-text-color, #727272); }
  button.pebs-aw-zeile.pebs-aw-neu { color:var(--primary-color, #257de0); font-weight:600; }
  button.pebs-aw-knopf { display:inline-flex; align-items:center; gap:6px; max-width:100%; min-height:30px; box-sizing:border-box; margin:0; font:inherit; font-size:.86rem; line-height:1.2; font-weight:400; text-align:left; padding:5px 8px 5px 10px; border-radius:10px; border:1px solid var(--divider-color, rgba(127,127,127,.35)); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); cursor:pointer; }
  button.pebs-aw-knopf > span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  button.pebs-aw-knopf ha-icon { --mdc-icon-size:18px; flex:none; color:var(--secondary-text-color, #727272); }
  button.pebs-aw-knopf[disabled] { opacity:.55; cursor:default; }
  button.pebs-aw-knopf:focus-visible, button.pebs-aw-zeile:focus-visible { outline:2px solid var(--primary-color, #257de0); outline-offset:1px; }
  button.pebs-aw-knopf.st-zu_pruefen > span { color: color-mix(in srgb, var(--warning-color, #ffa600) 70%, var(--primary-text-color, #212121)); font-weight:600; }
  button.pebs-aw-knopf.st-zu_klaeren > span { color: color-mix(in srgb, #e65100 75%, var(--primary-text-color, #212121)); font-weight:600; }
  button.pebs-aw-knopf.st-wartet > span, button.pebs-aw-knopf.st-spaeter > span { color: var(--primary-color, #257de0); font-weight:600; }
  button.pebs-aw-knopf.st-erledigt > span { color: var(--success-color, #43a047); }
  .pebs-aw-box { flex:1 1 100%; width:100%; box-sizing:border-box; border:1px solid var(--divider-color, rgba(127,127,127,.35)); border-radius:12px; padding:8px 10px; margin:6px 0; background:var(--secondary-background-color, rgba(127,127,127,.04)); color:var(--primary-text-color, #212121); font-size:.86rem; font-weight:400; font-style:normal; text-align:left; white-space:normal; cursor:default; }
  input.pebs-aw-suche { display:block; width:100%; box-sizing:border-box; font:inherit; font-size:.88rem; padding:7px 9px; margin:0 0 6px; border-radius:10px; border:1px solid var(--divider-color, rgba(127,127,127,.35)); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
  .pebs-aw-liste { max-height:min(70vh, 560px); overflow-y:auto; overscroll-behavior:contain; }
  button.pebs-aw-zeile { display:block; width:100%; box-sizing:border-box; margin:0; text-align:left; font:inherit; color:inherit; background:none; border:0; border-top:1px solid var(--divider-color, rgba(127,127,127,.35)); border-radius:0; padding:9px 8px; cursor:pointer; overflow-wrap:anywhere; }
  button.pebs-aw-zeile:first-child, .pebs-aw-gruppe + button.pebs-aw-zeile { border-top:0; }
  button.pebs-aw-zeile.an { background:rgba(37,125,224,.12); }
  button.pebs-aw-zeile:hover { background:rgba(127,127,127,.12); }
  button.pebs-aw-zeile[disabled] { opacity:.5; cursor:default; }
  .pebs-aw-gruppe { font-size:.72rem; letter-spacing:.04em; text-transform:uppercase; color:var(--secondary-text-color, #727272); padding:8px 8px 3px; }
`;

// ------------------------------------------------------------------ Reiterleiste halten (gleich in allen peBs-Karten damit)
// Passt die Reiterleiste nicht ganz ins Bild, rollt sie waagerecht. Zeichnet die Karte alles neu, ist die Leiste ein neues
// Element und stünde wieder am Anfang – der gerade angetippte Reiter wäre nicht mehr zu sehen. Der Baustein merkt sich, wie
// weit sie gerollt ist, und setzt das vor dem nächsten Bild wieder ein. Nach einem Wechsel des Reiters (auch durch einen
// Sprung) rollt er nur so weit, dass der gewählte ganz zu sehen ist.
// Einbinden: PebsReiter.anbinden(this.shadowRoot) direkt nach attachShadow; mehrfaches Anbinden schadet nicht.
const PebsReiter = {
  gebunden: new WeakSet(),

  anbinden(wurzel, auswahl = ".tabs") {
    if (!wurzel || PebsReiter.gebunden.has(wurzel) || typeof MutationObserver === "undefined" || typeof wurzel.addEventListener !== "function") return;
    PebsReiter.gebunden.add(wurzel);
    let leiste = null; // die Leiste, die gerade im Bild ist
    let links = 0; // wie weit sie gerollt ist
    let reiter = ""; // der gewählte Reiter
    let bild = 0;
    const halten = (nochmal = true) => {
      const l = wurzel.querySelector(auswahl);
      if (!l) return;
      const an = l.querySelector('.an, .aktiv, [aria-selected="true"]');
      const name = an ? an.dataset.tab || an.dataset.wert || an.dataset.aktion || an.textContent : "";
      if (l === leiste && name === reiter) return;
      if (!l.clientWidth) { // ha-card zeigt ihren Inhalt erst im nächsten Schritt
        if (nochmal && !bild) bild = requestAnimationFrame(() => { bild = 0; halten(false); });
        return;
      }
      if (l !== leiste) { leiste = l; l.scrollLeft = links; }
      if (name !== reiter) {
        reiter = name;
        const r = l.getBoundingClientRect(), a = an?.getBoundingClientRect();
        if (a && a.left < r.left + 12) l.scrollLeft -= r.left + 12 - a.left;
        else if (a && a.right > r.right - 12) l.scrollLeft += a.right - r.right + 12;
      }
      links = l.scrollLeft;
    };
    try {
      wurzel.addEventListener("scroll", (ev) => { if (ev.target === leiste) links = leiste.scrollLeft; }, { passive: true, capture: true });
      new MutationObserver(() => halten()).observe(wurzel, { childList: true, subtree: true });
    } catch (_e) { /* Tests ohne echtes DOM: ohne Halt */ }
  },
};
// ------------------------------------------------------------------ Ende „Reiterleiste halten“

// ------------------------------------------------------------------ ✕ zum Leeren (gleich in allen peBs-Karten)
// Jedes Eingabe- und Suchfeld (Text, Zahl, Suche, E-Mail, Telefon, Passwort, mehrzeilig) zeigt rechts ein ✕, sobald etwas
// drinsteht: in Suchfeldern immer, in den anderen Feldern, solange man darin schreibt (am Rechner auch beim Darüberfahren).
// Ein Tipp aufs ✕ leert das Feld und meldet das der Karte wie getippt: „input“ sofort, „change“ beim Verlassen des Felds –
// oder sofort, wenn das Feld nicht ausgewählt war. Ein Suchfeld, das nicht ausgewählt war, wird dabei nicht ausgewählt
// (am Handy geht keine Tastatur auf). Strg+Z direkt danach holt den Text zurück. Am Aufbau der Karte ändert sich nichts:
// Das ✕ ist ein Hintergrundbild im Feld, ein Tipp in seinen Bereich wird abgefangen. Ohne ✕ bleiben Datum und Uhrzeit,
// schreibgeschützte Felder und Felder mit data-pebs-x="aus" (z. B. mit eigenem Knopf zum Leeren).
// Einbinden: PebsLeeren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
class PebsLeeren {
  static anbinden(wurzel) {
    if (!wurzel) return null;
    let l = PebsLeeren.gebunden.get(wurzel);
    if (!l) {
      l = new PebsLeeren(wurzel);
      PebsLeeren.gebunden.set(wurzel, l);
    }
    return l;
  }

  constructor(wurzel) {
    this.wurzel = wurzel;
    this.treffer = null;
    this.ueber = null;
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(PebsLeeren.stil());
      wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
    } catch (e) {
      return; // ältere Browser oder Tests ohne echtes DOM: ohne ✕
    }
    if (typeof wurzel.addEventListener !== "function") return;
    this.markieren(wurzel);
    if (typeof MutationObserver !== "undefined") {
      new MutationObserver((liste) => {
        for (const m of liste) for (const n of m.addedNodes) if (n.nodeType === 1) this.markieren(n);
      }).observe(wurzel, { childList: true, subtree: true });
    }
    const an = (art, f) => wurzel.addEventListener(art, f, true);
    an("pointerdown", (e) => this.runter(e));
    an("mousedown", (e) => {
      // Ohne frisches pointerdown hier prüfen: Am Handy schluckt der Griff zum Vergrößern niedriger Textfelder (unten rechts,
      // für Finger größer) die Berührung, nur mousedown und click kommen an (seit 28.12.2026).
      const t = this.treffer;
      if (!t || t.el !== e.target || Date.now() - t.zeit > 2500) this.runter(e);
      if (this.treffer && this.treffer.el === e.target) e.preventDefault(); // Fokus und Einfügemarke bleiben, wo sie sind
    });
    an("click", (e) => this.klick(e));
    an("pointerover", (e) => {
      if (e.pointerType === "mouse") this.breite(e.target);
    });
    an("pointermove", (e) => this.zeiger(e));
    an("pointerout", (e) => {
      if (e.target === this.ueber) this.zeiger(null);
    });
    an("focusin", (e) => this.breite(e.target));
    an("focusout", (e) => this.verlassen(e.target));
    an("input", (e) => {
      if (e.isTrusted && e.target) delete e.target._pebsLeerAlt; // danach selbst getippt: Strg+Z wie gewohnt
      if (e.target && e.target.localName === "textarea") this.breite(e.target); // Rollbalken kann dazukommen
    });
    an("change", (e) => {
      if (e.target) delete e.target._pebsLeerOffen;
    });
    an("keydown", (e) => this.taste(e));
  }

  static feld(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.localName === "textarea") return true;
    return el.localName === "input" && PebsLeeren.TYPEN.includes(el.type);
  }

  static suche(el) {
    if (el.type === "search" || el.getAttribute("role") === "searchbox") return true;
    const d = el.dataset ? Object.values(el.dataset) : [];
    const text = [el.name, el.getAttribute("class"), el.getAttribute("aria-label"), el.getAttribute("placeholder"), ...d].join(" ");
    return /such|search|filter/i.test(text);
  }

  // Felder kennzeichnen; ohne Platzhalter bekommen sie einen leeren, damit :placeholder-shown „leer“ anzeigt
  markieren(knoten) {
    const liste = PebsLeeren.feld(knoten) ? [knoten] : knoten.querySelectorAll ? knoten.querySelectorAll("input, textarea") : [];
    for (const el of liste) {
      if (!PebsLeeren.feld(el) || el.hasAttribute("data-pebs-x")) continue;
      const suche = PebsLeeren.suche(el);
      el.setAttribute("data-pebs-x", suche ? "suche" : "");
      if (!(el.getAttribute("placeholder") || "").trim()) el.setAttribute("placeholder", " ");
      if (suche && el.isConnected) this.breite(el);
    }
  }

  aktiv(el) {
    const a = el && el.getAttribute("data-pebs-x");
    return a !== null && a !== undefined && a !== "aus";
  }

  // Schmale Felder bekommen ein kleineres ✕; in mehrzeiligen Feldern rückt es links neben den Rollbalken
  breite(el) {
    if (!PebsLeeren.feld(el) || !this.aktiv(el)) return;
    if (el.localName === "textarea") {
      const st = getComputedStyle(el);
      const rb = el.offsetWidth - el.clientWidth - (parseFloat(st.borderLeftWidth) || 0) - (parseFloat(st.borderRightWidth) || 0);
      const neu = rb > 0 ? `${rb}px` : "";
      if (el.style.getPropertyValue("--pebs-x-rb") !== neu) {
        if (neu) el.style.setProperty("--pebs-x-rb", neu);
        else el.style.removeProperty("--pebs-x-rb");
      }
      return;
    }
    const w = el.offsetWidth;
    if (w) el.toggleAttribute("data-pebs-x-eng", w < 110);
  }

  leer(el) {
    try {
      return el.matches(":placeholder-shown");
    } catch (e) {
      return !el.value;
    }
  }

  // Ist das ✕ gerade zu sehen?
  sichtbar(el, e) {
    if (!this.aktiv(el) || el.readOnly || el.disabled || this.leer(el)) return false;
    if (el.getAttribute("data-pebs-x") === "suche" || this.wurzel.activeElement === el) return true;
    if (!e || e.pointerType !== "mouse") return false;
    try {
      return matchMedia("(any-hover: hover)").matches;
    } catch (x) {
      return true;
    }
  }

  // Liegt der Zeiger auf dem ✕? Rechts im Feld, bei mehrzeiligen Feldern oben rechts
  imX(el, e) {
    const r = el.getBoundingClientRect();
    if (!r.width) return false;
    const st = getComputedStyle(el);
    const rechts = el.localName === "textarea" // mehrzeilig: links vom Rollbalken
      ? r.left + (parseFloat(st.borderLeftWidth) || 0) + el.clientWidth
      : r.right - (parseFloat(st.borderRightWidth) || 0);
    const breite = el.hasAttribute("data-pebs-x-eng") ? 26 : 34;
    if (e.clientX < rechts - breite || e.clientX > rechts + 1) return false;
    if (el.localName === "textarea") return e.clientY <= r.top + (parseFloat(st.borderTopWidth) || 0) + 34;
    return true;
  }

  runter(e) {
    this.treffer = null;
    const el = e.target;
    if (e.button || !PebsLeeren.feld(el) || !this.sichtbar(el, e) || !this.imX(el, e)) return;
    this.treffer = { el, fokus: this.wurzel.activeElement === el, zeit: Date.now() };
  }

  klick(e) {
    const t = this.treffer;
    this.treffer = null;
    if (!t || t.el !== e.target || e.button || Date.now() - t.zeit > 2500 || !this.imX(t.el, e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.leeren(t.el, t.fokus);
  }

  leeren(el, fokus) {
    el._pebsLeerAlt = el.value;
    el.value = "";
    this.melden(el, fokus);
    if (fokus && !el.isConnected) this.wiederfinden(el); // die Karte hat das Feld neu gezeichnet: dort weiterschreiben
  }

  // input sofort; change beim Verlassen des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt ist
  melden(el, fokus) {
    let ereignis;
    try {
      ereignis = new InputEvent("input", { bubbles: true, composed: true, inputType: "deleteContentBackward" });
    } catch (x) {
      ereignis = new Event("input", { bubbles: true, composed: true });
    }
    el.dispatchEvent(ereignis);
    if (fokus && el.isConnected && this.wurzel.activeElement === el) el._pebsLeerOffen = true;
    else el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  verlassen(el) {
    if (!el || !el._pebsLeerOffen) return;
    delete el._pebsLeerOffen;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  wiederfinden(alt) {
    const merkmal = (el) => [el.localName, el.type, el.name, el.getAttribute("class"),
      ...[...el.attributes].filter((a) => a.name.startsWith("data-") && !a.name.startsWith("data-pebs-x")).map((a) => `${a.name}=${a.value}`)].join("|");
    const m = merkmal(alt);
    const gleich = [...this.wurzel.querySelectorAll("input, textarea")].filter((el) => merkmal(el) === m);
    if (gleich.length === 1) {
      try {
        gleich[0].focus({ preventScroll: true });
      } catch (x) {
        /* nichts */
      }
    }
  }

  // Strg+Z gleich nach dem Leeren holt den Text zurück
  taste(e) {
    const el = e.target;
    if (!el || el._pebsLeerAlt === undefined || el.value !== "") return;
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== "z") return;
    e.preventDefault();
    const alt = el._pebsLeerAlt;
    delete el._pebsLeerAlt;
    el.value = alt;
    const offen = el._pebsLeerOffen;
    delete el._pebsLeerOffen;
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    if (!offen) el.dispatchEvent(new Event("change", { bubbles: true })); // war das Leeren schon gemeldet, auch das Zurückholen
  }

  // Maus über dem ✕: Hand als Zeiger, ✕ dunkler
  zeiger(e) {
    const el = e && e.pointerType === "mouse" && PebsLeeren.feld(e.target) && this.sichtbar(e.target, e) && this.imX(e.target, e)
      ? e.target : null;
    if (el === this.ueber) return;
    if (this.ueber) this.ueber.removeAttribute("data-pebs-x-ueber");
    this.ueber = el;
    if (el) el.setAttribute("data-pebs-x-ueber", "");
  }

  static stil() {
    const bild = (deckung) => `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='12' r='10' fill='#7a7a7a' fill-opacity='${deckung}'/>`
      + "<path d='M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6' stroke='#fff' stroke-width='2.2' stroke-linecap='round'/></svg>")}")`;
    const v = '[data-pebs-x]:not([data-pebs-x="aus"]):not(:placeholder-shown):read-write';
    const zu = (z) => [`${v}:is(:focus, [data-pebs-x="suche"])${z}`];
    const ueber = (z) => [`${v}:hover${z}`];
    const regel = (sel, inhalt) => `${sel.join(", ")} { ${inhalt} }`;
    const an = `padding-right:30px !important; background-image:${bild(0.6)} !important; background-repeat:no-repeat !important;
      background-size:18px 18px !important; background-position:right 7px center !important; background-origin:padding-box !important;`;
    const eng = "padding-right:24px !important; background-size:15px 15px !important; background-position:right 5px center !important;";
    const oben = "background-position:right calc(7px + var(--pebs-x-rb, 0px)) top 7px !important;";
    const ohneDreher = "-webkit-appearance:none; appearance:none; margin:0;";
    return `
      ${regel(zu(""), an)}
      ${regel(zu("[data-pebs-x-eng]"), eng)}
      ${regel(zu("").map((s) => `textarea${s}`), oben)}
      ${regel(zu("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
      @media (any-hover: hover) {
        ${regel(ueber(""), an)}
        ${regel(ueber("[data-pebs-x-eng]"), eng)}
        ${regel(ueber("").map((s) => `textarea${s}`), oben)}
        ${regel(ueber("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
        ${v}[data-pebs-x-ueber] { cursor:pointer !important; background-image:${bild(0.9)} !important; }
      }
      textarea[data-pebs-x]:not([data-pebs-x="aus"]):read-write { padding-right:30px !important; }
      input[type="search"][data-pebs-x]:not([data-pebs-x="aus"])::-webkit-search-cancel-button { -webkit-appearance:none; appearance:none; display:none; }
    `;
  }
}
PebsLeeren.TYPEN = ["text", "search", "number", "email", "url", "tel", "password"];
PebsLeeren.gebunden = new WeakMap();
// ------------------------------------------------------------------ Ende „✕ zum Leeren“

// ------------------------------------------------------------------ Markieren und kopieren (gleich in allen peBs-Karten)
// Home Assistant sperrt im Dashboard das Markieren (hui-root: user-select:none). Der Baustein macht Texte und Zahlen der
// Karte wieder markierbar (am Handy lange drücken, am Rechner ziehen oder doppelklicken); Knöpfe, Reiter und Schalter
// bleiben ausgenommen. Solange etwas markiert oder ein Zettel offen ist, hält halten() das Neuzeichnen an und holt es
// danach nach. Der Klick am Ende einer Markierung löst nichts aus. In Diagrammen öffnet ein Tipp auf einen Teil mit
// data-tip (HTML) oder SVG-<title> einen Zettel mit den Werten: Er bleibt stehen, bis woanders getippt wird, lässt sich
// markieren und kopiert mit „Kopieren“ alles. zeigen(html|{text}, ereignis, element[, behaelter]) öffnet ihn auch für eigene Tooltips.
// Optionen: nurIn = nur diese Teile markierbar, tips = eigene Tooltips der Karte (bei offenem Zettel ausgeblendet),
// aktionen = weitere Teile, die selbst etwas tun (dort kein Zettel), titel = auch der Hinweistext (title) von HTML-Teilen.
class PebsMarkieren {
  constructor(wurzel, optionen = {}) {
    this.wurzel = wurzel;
    this.opt = optionen;
    this.wartet = new Map(); // aufgeschobenes Neuzeichnen, je Aufruf nur das letzte
    this.zettelEl = null;
    this.tippsBlatt = null;
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(PebsMarkieren.stil(optionen));
      const neu = [blatt];
      if (optionen.tips) {
        this.tippsBlatt = new CSSStyleSheet();
        this.tippsBlatt.replaceSync(`${optionen.tips} { visibility:hidden !important; }`);
        this.tippsBlatt.disabled = true;
        neu.push(this.tippsBlatt);
      }
      wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), ...neu];
    } catch (e) {
      /* ältere Browser: ohne eigenen Stil */
    }
    if (!wurzel || typeof wurzel.addEventListener !== "function") return; // ohne echtes DOM (Tests)
    wurzel.addEventListener("pointerdown", (e) => this._runter(e), true);
    wurzel.addEventListener("click", (e) => this._klickVorher(e), true);
    wurzel.addEventListener("click", (e) => this._klickNachher(e));
    PebsMarkieren.global();
  }

  static stil(o) {
    return `${o.nurIn || ":host"} { -webkit-user-select:text; user-select:text; -webkit-touch-callout:default; }
    ${PebsMarkieren.NICHT_MARKIERBAR} { -webkit-user-select:none; user-select:none; }
    input, textarea, [contenteditable]:not([contenteditable="false"]) { -webkit-user-select:text; user-select:text; }
    .pebs-mk-zettel { position:absolute; z-index:30; box-sizing:border-box; min-width:130px; max-width:min(300px, calc(100% - 8px));
      padding:8px 10px 6px; border-radius:10px; border:1px solid var(--divider-color, #ddd); text-align:left; white-space:normal;
      background:var(--card-background-color, var(--ha-card-background, #fff)); color:var(--primary-text-color, #212121);
      box-shadow:0 4px 14px rgba(0,0,0,.22); font-size:.82rem; line-height:1.4; font-weight:normal; letter-spacing:normal;
      -webkit-user-select:text; user-select:text; pointer-events:auto; cursor:auto; }
    .pebs-mk-inhalt { overflow-wrap:anywhere; }
    .pebs-mk-inhalt.pebs-mk-text { white-space:pre-line; }
    .pebs-mk-leiste { display:flex; justify-content:flex-end; gap:6px; margin-top:6px; }
    .pebs-mk-zettel button { all:unset; display:inline-flex; align-items:center; box-sizing:border-box; padding:3px 10px; min-height:26px;
      border-radius:13px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.78rem; line-height:1.2;
      color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
    .pebs-mk-zettel button:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
    .pebs-mk-zettel button.pebs-mk-zu { color:var(--secondary-text-color, #727272); }`;
  }

  // Markierter Text in dieser Karte?
  markiert() {
    let s = null;
    try {
      s = this.wurzel.getSelection ? this.wurzel.getSelection() : document.getSelection();
    } catch (e) {
      s = null;
    }
    if (!s || s.isCollapsed || !s.rangeCount || !String(s).trim()) return false;
    const drin = (n) => !!n && (n === this.wurzel.host || this.wurzel.contains(n));
    if (drin(s.anchorNode) || drin(s.focusNode)) return true;
    try {
      const r = s.getComposedRanges ? s.getComposedRanges({ shadowRoots: [this.wurzel] })[0] : null;
      return !!r && (drin(r.startContainer) || drin(r.endContainer));
    } catch (e) {
      return false;
    }
  }

  belegt() {
    if (this.zettelEl && !this.zettelEl.isConnected) this.zettelZu(false);
    return !!this.zettelEl || this.markiert();
  }

  // Am Anfang des Neuzeichnens: if (this._mk.halten(() => this._render())) return; – später kommt jeder Aufruf einmal dran
  halten(weiter) {
    if (!this.belegt()) return false;
    const k = String(weiter);
    this.wartet.delete(k);
    this.wartet.set(k, weiter);
    PebsMarkieren.wartende.add(this);
    return true;
  }

  nachholen() {
    if (PebsMarkieren.unten || this.belegt()) return;
    PebsMarkieren.wartende.delete(this);
    const alle = [...this.wartet.values()];
    this.wartet.clear();
    alle.forEach((f) => {
      try {
        f();
      } catch (e) {
        console.error(e);
      }
    });
  }

  // Knopf antippen beendet die Markierung, damit er wirkt; in Text tippen erledigt der Browser selbst
  _runter(e) {
    if (e.button || !this.markiert()) return;
    let weg = !!this.opt.nurIn;
    for (const el of e.composedPath()) {
      if (el === this.wurzel) break;
      if (!el || el.nodeType !== 1) continue;
      if (el.matches(PebsMarkieren.STEUERUNG)) {
        weg = true;
        break;
      }
      const st = getComputedStyle(el);
      const us = st.userSelect || st.webkitUserSelect;
      if (us && us !== "auto") {
        weg = us === "none";
        break;
      }
    }
    if (weg) {
      try {
        document.getSelection().removeAllRanges();
      } catch (e2) {
        /* nichts */
      }
    }
  }

  // Ende einer Markierung (ziehen, doppelt oder dreifach klicken): nicht auf- und zuklappen oder auswählen
  _klickVorher(e) {
    if (e.button || !this.markiert()) return;
    let zusammenfassung = false;
    for (const el of e.composedPath()) {
      if (el === this.wurzel) break;
      if (!el || el.nodeType !== 1) continue;
      if (el.matches(PebsMarkieren.STEUERUNG)) return;
      if (el.localName === "summary") zusammenfassung = true;
    }
    e.stopImmediatePropagation();
    e.stopPropagation();
    if (zusammenfassung) e.preventDefault();
  }

  _klickNachher(e) {
    if (e.button || this.markiert()) return;
    let quelle = null;
    for (const el of e.composedPath()) {
      if (el === this.wurzel) break;
      if (!el || el.nodeType !== 1) continue;
      if (el.classList.contains("pebs-mk-zettel") || el.matches(PebsMarkieren.AKTION)) return;
      if (this.opt.aktionen && el.matches(this.opt.aktionen)) return;
      if (!quelle) quelle = PebsMarkieren.quelle(el, this.opt.titel);
    }
    if (!quelle) return;
    // erst nach den Klick-Handlern der Karte: zeichnet sie dabei neu, war es eine Aktion – dann kein Zettel
    const pfad = e.composedPath();
    const ort = { clientX: e.clientX, clientY: e.clientY, composedPath: () => pfad };
    setTimeout(() => {
      if (quelle.el.isConnected && !this.markiert()) {
        this.zeigen(quelle.html != null ? quelle.html : { text: quelle.text }, ort, quelle.el);
      }
    }, 0);
  }

  static quelle(el, mitTitel) {
    const tip = el.getAttribute("data-tip");
    if (tip && tip.trim()) return { el, html: tip };
    if (typeof SVGElement !== "undefined" && el instanceof SVGElement) {
      const t = [...el.children].find((k) => k.localName === "title");
      const text = t ? t.textContent.trim() : "";
      if (text) return { el, text };
    }
    const titel = mitTitel ? (el.getAttribute("title") || "").trim() : "";
    return titel ? { el, text: titel } : null;
  }

  // Zettel mit den Werten (html: Text mit HTML der Karte, sonst { text }); behaelter: wohin (auch die Wurzel selbst)
  zeigen(inhaltWert, ereignis, el, behaelter) {
    this.zettelZu(false);
    const pfad = ereignis && ereignis.composedPath ? ereignis.composedPath() : [];
    // Kind ohne eigenes Schatten-DOM (dort würde der Zettel nicht gezeigt), sonst die Wurzel selbst
    const ohne = (x) => x && x.nodeType === 1 && !x.shadowRoot && !/^(style|link|script|template)$/.test(x.localName);
    behaelter = behaelter
      || pfad.find((x) => x && x.localName === "ha-card" && this.wurzel.contains(x))
      || (el && el.closest && el.closest("ha-card"))
      || this.wurzel.querySelector("ha-card")
      || [...this.wurzel.children].find(ohne)
      || this.wurzel;
    const mass = behaelter.host || behaelter; // an der Wurzel selbst: an der Karte messen
    const z = document.createElement("div");
    z.className = "pebs-mk-zettel";
    z.setAttribute("role", "dialog");
    z.setAttribute("aria-label", "Werte");
    z.innerHTML = '<div class="pebs-mk-inhalt"></div><div class="pebs-mk-leiste">'
      + '<button type="button" class="pebs-mk-kopieren">Kopieren</button>'
      + '<button type="button" class="pebs-mk-zu" title="Schließen" aria-label="Schließen">✕</button></div>';
    const inhalt = z.firstElementChild;
    if (typeof inhaltWert === "string") inhalt.innerHTML = inhaltWert;
    else {
      inhalt.textContent = (inhaltWert && inhaltWert.text) || "";
      inhalt.classList.add("pebs-mk-text");
    }
    z.querySelector(".pebs-mk-kopieren").addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const k = ev.currentTarget;
      const ok = await PebsMarkieren.kopieren(inhalt.innerText.trim());
      k.textContent = ok ? "✓ Kopiert" : "✗ Nicht kopiert";
      clearTimeout(k._uhr);
      k._uhr = setTimeout(() => { k.textContent = "Kopieren"; }, 1800);
    });
    z.querySelector(".pebs-mk-zu").addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.zettelZu();
    });
    if (getComputedStyle(mass).position === "static") mass.style.position = "relative";
    behaelter.appendChild(z);
    this.zettelEl = z;
    PebsMarkieren.offen.add(this);
    if (this.tippsBlatt) this.tippsBlatt.disabled = false;
    this._legen(z, mass, ereignis, el);
  }

  _legen(z, b, e, el) {
    const er = el && el.getBoundingClientRect ? el.getBoundingClientRect() : b.getBoundingClientRect();
    const x = e && e.clientX ? e.clientX : er.left + er.width / 2;
    const y = e && e.clientY ? e.clientY : er.top + er.height / 2;
    const br = b.getBoundingClientRect();
    const ox = br.left + b.clientLeft;
    const oy = br.top + b.clientTop;
    const zb = z.offsetWidth;
    const zh = z.offsetHeight;
    const bb = b.clientWidth;
    const bh = b.clientHeight;
    const links = Math.max(4, Math.min(x - ox - zb / 2, bb - zb - 4));
    let oben = y - oy + 16;
    if (oben + zh > bh - 4 && y - oy - zh - 16 >= 4) oben = y - oy - zh - 16;
    const st = getComputedStyle(b);
    const schneidet = st.overflowX !== "visible" || st.overflowY !== "visible";
    if (schneidet && (oben + zh > bh - 2 || oben < 2 || zb > bb - 8)) {
      // Karte zu klein und schneidet ab: über allem am Bildschirm festmachen
      z.style.position = "fixed";
      const fl = Math.max(4, Math.min(x - zb / 2, window.innerWidth - zb - 4));
      const fo = y + 16 + zh > window.innerHeight - 4 ? Math.max(4, y - zh - 16) : y + 16;
      z.style.left = `${fl}px`;
      z.style.top = `${fo}px`;
      const ist = z.getBoundingClientRect(); // ein Vorfahr mit transform verschiebt „fixed“ – ausgleichen
      z.style.left = `${2 * fl - ist.left}px`;
      z.style.top = `${2 * fo - ist.top}px`;
      return;
    }
    z.style.left = `${links}px`;
    z.style.top = `${oben}px`;
  }

  zettelZu(nachholen = true) {
    if (this.zettelEl) this.zettelEl.remove();
    this.zettelEl = null;
    PebsMarkieren.offen.delete(this);
    if (this.tippsBlatt) this.tippsBlatt.disabled = true;
    if (nachholen) PebsMarkieren.spaeter();
  }

  static async kopieren(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {
      /* weiter mit dem alten Weg */
    }
    const feld = document.createElement("textarea");
    feld.value = text;
    feld.setAttribute("readonly", "");
    feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
    document.body.appendChild(feld);
    feld.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    feld.remove();
    return ok;
  }

  static spaeter(ms = 150) {
    clearTimeout(PebsMarkieren.uhr);
    PebsMarkieren.uhr = setTimeout(() => [...PebsMarkieren.wartende].forEach((m) => m.nachholen()), ms);
  }

  static global() {
    if (PebsMarkieren.bereit || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    PebsMarkieren.bereit = true;
    document.addEventListener("selectionchange", () => PebsMarkieren.spaeter());
    window.addEventListener("pointerdown", (e) => {
      PebsMarkieren.unten = true;
      const pfad = e.composedPath();
      [...PebsMarkieren.offen].forEach((m) => {
        if (!pfad.includes(m.zettelEl)) m.zettelZu();
      });
      // Tipp außerhalb einer wartenden Karte beendet deren Markierung – wo nichts markierbar ist, hebt der Browser
      // sie sonst nicht auf und die Karte bliebe angehalten
      if (!e.button) {
        [...PebsMarkieren.wartende].forEach((m) => {
          if (!pfad.includes(m.wurzel.host) && m.markiert()) {
            try {
              document.getSelection().removeAllRanges();
            } catch (e2) {
              /* nichts */
            }
          }
        });
      }
    }, true);
    const hoch = () => {
      PebsMarkieren.unten = false;
      PebsMarkieren.spaeter(300);
    };
    window.addEventListener("pointerup", hoch, true);
    window.addEventListener("pointercancel", hoch, true);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") [...PebsMarkieren.offen].forEach((m) => m.zettelZu());
    }, true);
  }
}
PebsMarkieren.wartende = new Set();
PebsMarkieren.offen = new Set();
PebsMarkieren.unten = false;
PebsMarkieren.LEER = { halten: () => false, zeigen() {}, zettelZu() {}, markiert: () => false };
PebsMarkieren.STEUERUNG = "button, a[href], input, select, textarea, label, option, [role=tab], [role=link], [role=menuitem], "
  + "[role=option], [role=checkbox], [role=switch], [role=slider], [contenteditable]:not([contenteditable=false]), ha-icon-button, "
  + "ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-select, ha-textfield, ha-slider, ha-formfield";
PebsMarkieren.AKTION = `${PebsMarkieren.STEUERUNG}, summary, [role=button], [data-aktion], [data-action], [data-a], [data-tab], [data-pick], [onclick]`;
PebsMarkieren.NICHT_MARKIERBAR = "button, label, select, option, [role=tab], [role=switch], [role=checkbox], [draggable=true], "
  + "ha-icon, ha-svg-icon, ha-state-icon, ha-icon-button, ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-slider, ha-select";
// ------------------------------------------------------------------ Ende „Markieren und kopieren“

// ------------------------------------------------------------------ Weitergeben (gleich in allen peBs-Karten)
// Unter jeder Einschätzung und jedem Eintrag – Befunden, Hinweisen, Empfehlungen, Fristen, Buchungen, Antworten von
// Claude … – stehen vier Knöpfe: „Kopieren“ legt Titel und Text in die Zwischenablage (auch ohne HTTPS). „Teilen“ schickt
// sie an eine App: in der Android-App von Home Assistant über die Android-Auswahl „Teilen mit …“ (ein intent:-Link, den
// die App an Android weiterreicht), im Browser mit HTTPS über die Teilen-Funktion des Systems, sonst wird kopiert.
// „Als Aufgabe“ öffnet das Formular „Neue Aufgabe“ von peBs Familienaufgaben vorausgefüllt über der Seite (ohne
// Familienaufgaben fehlt der Knopf). „Claude fragen“ schickt eine Frage samt Text des Eintrags an den peBs Assistenten
// (Dienst frage); dieselbe Claude-Aufgabe, die dort die Dokumente auswertet, beantwortet sie. Frage, Stand und Antwort
// stehen danach unter dem Eintrag (Websocket pebs_assistent/fragen) – die Antwort wieder mit Kopieren, Teilen, Als
// Aufgabe. Unter der letzten Antwort steht „Antworten“: Das Feld öffnet sich genau dort, die Antwort geht mit
// antwort_auf als weitere Frage zum selben Eintrag (Assistent ab 1.68.0). Mit erledigen = { domain, ziel, was } – nur
// bei Einträgen, die sich abhaken lassen, z. B. offenen Hinweisen – darf Claude den Eintrag abhaken, wenn die Frage
// sagt, dass er erledigt ist: Der Assistent ruft dann <domain>.eintrag_erledigt auf (ziel, auftrag, grund, antwort →
// ok, text, ziele); das Ergebnis steht unter der Antwort, mit „Rückgängig“ (Dienst auftrag, aktion erledigt_zurueck).
// Angelegte Aufgaben merkt sich peBs Familienaufgaben (ab 1.13.0, Feld „verweis“ = Schlüssel des Eintrags,
// Dienst verweise): Unter dem Eintrag steht dann auf jedem Gerät „Als Aufgabe angelegt: …“ mit Link, erledigte mit
// „erledigt“, gelöschte nicht mehr (bei älteren Fassungen nur auf dem Gerät, das sie angelegt hat).
// Karte: PebsWeitergeben.knoepfe(this, { id, titel, text, quelle, tags, aufgabe, notiz, kopieren, betreff, frist,
// geplant, fragen, dom }[, { klasse, kompakt }]) gibt die Leiste als HTML zurück – id = fester Schlüssel des Eintrags
// (sonst der Titel), quelle = Name der Integration, aufgabe = Titel der Aufgabe (sonst titel), notiz = Notiz der Aufgabe
// (sonst Titel, Text und Herkunft), kopieren = nur dieser Text beim Kopieren, frist bzw. geplant = Frist bzw. Termin der
// Aufgabe (JJJJ-MM-TT; vergangene Daten bleiben leer), fragen: false = ohne „Claude fragen“ (z. B. wo die Karte eigene
// Rückfragen hat), dom: true bzw. ein CSS-Selektor = den Text erst beim Tippen aus dem umgebenden Bereich lesen (was
// dort zu sehen ist, ohne Knöpfe und Eingabefelder) – für Abschnitte, deren Text sich schwer zusammensetzen lässt.
// Klicks und Eingaben fängt der Baustein selbst an this.shadowRoot ab, in der Erfassungsphase – so klappt ein
// umgebender Klick-Bereich nichts auf oder zu. PebsWeitergeben.text(...teile) setzt Zeilen ohne leere Teile zusammen.
class PebsWeitergeben {
  static knoepfe(karte, e, opt = {}) {
    if (!karte || !e || !(e.titel || e.text)) return "";
    const k = PebsWeitergeben.schluessel(e);
    PebsWeitergeben.ablegen(karte, k, e);
    PebsWeitergeben.binden(karte);
    if (!PebsWeitergeben.karten) PebsWeitergeben.karten = new Set();
    PebsWeitergeben.karten.add(karte);
    PebsWeitergeben.verweiseLaden(karte);
    const esc = PebsWeitergeben.esc;
    const knopf = (art, icon, text, hinweis) => `<button type="button" class="pebs-wg-knopf" data-pebs-wg="${art}" data-pebs-wg-k="${k}" title="${esc(hinweis)}"><ha-icon icon="${icon}"></ha-icon><span>${text}</span></button>`;
    const fragen = PebsWeitergeben.fragenDa(karte, e);
    if (fragen) PebsWeitergeben.fragenLaden(karte, e.quelle);
    const klassen = ["pebs-wg", opt.klasse || "", opt.kompakt ? "pebs-wg-kompakt" : ""].filter(Boolean).join(" ");
    return `<div class="${esc(klassen)}" data-pebs-wg-leiste="${k}">`
      + knopf("kopieren", "mdi:content-copy", "Kopieren", "Text in die Zwischenablage kopieren")
      + knopf("teilen", "mdi:share-variant", "Teilen", "An eine App senden, z. B. WhatsApp oder E-Mail")
      + (PebsWeitergeben.aufgabenDa(karte) ? knopf("aufgabe", "mdi:clipboard-plus-outline", "Als Aufgabe", "Als Aufgabe in peBs Familienaufgaben anlegen – das Formular öffnet sich vorausgefüllt") : "")
      + (fragen ? knopf("fragen", "mdi:chat-question-outline", "Claude fragen", "Frage zu diesem Eintrag an Claude – die Antwort erscheint hier") : "")
      + `<div class="pebs-wg-unten" data-pebs-wg-unten="${k}">${PebsWeitergeben.untenHtml(karte, k, e)}</div></div>`;
  }

  // Zeilen zusammensetzen: leere Teile fallen weg, Listen werden aufgelöst
  static text(...teile) {
    return teile.flat(3).map((t) => (t === null || t === undefined || t === false ? "" : String(t).trim())).filter(Boolean).join("\n");
  }

  static schluessel(e) {
    const s = `${e.quelle || ""}|${e.id || e.titel || e.text || ""}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `w${h.toString(36)}`;
  }

  static ablegen(karte, k, e) {
    if (!karte.__pebsWg) karte.__pebsWg = new Map();
    const m = karte.__pebsWg;
    m.delete(k);
    m.set(k, e);
    if (m.size > 800) [...m.keys()].slice(0, 400).forEach((alt) => m.delete(alt));
  }

  static binden(karte) {
    const w = karte.shadowRoot;
    if (!w || typeof w.addEventListener !== "function") return;
    if (!w.__pebsWgBlatt) {
      try {
        w.__pebsWgBlatt = new CSSStyleSheet();
        w.__pebsWgBlatt.replaceSync(PebsWeitergeben.STIL);
      } catch (x) {
        w.__pebsWgBlatt = "ohne"; // ältere Browser: ohne eigenen Stil
      }
    }
    // Setzt eine Karte ihre Stile später neu, den eigenen wieder dazunehmen
    if (w.__pebsWgBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsWgBlatt)) {
      try {
        w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsWgBlatt];
      } catch (x) {
        /* ohne eigenen Stil */
      }
    }
    if (w.__pebsWgAn) return;
    w.__pebsWgAn = true;
    w.addEventListener("click", (ev) => {
      const el = ev.target && ev.target.closest ? ev.target.closest("[data-pebs-wg]") : null;
      if (el) {
        ev.preventDefault();
        ev.stopPropagation();
        PebsWeitergeben.klick(karte, el);
      } else if (ev.target && ev.target.closest && ev.target.closest(".pebs-wg-form")) {
        ev.stopPropagation(); // Tipp ins Frage-Feld: nichts auf- oder zuklappen
      }
    }, true);
    // Eingaben im Frage-Feld merken (übersteht das Neuzeichnen der Karte) und nicht an die Karte weitergeben
    const eingabe = (ev) => {
      const el = ev.target;
      if (!el || !el.dataset || !el.dataset.pebsWgFeld) return;
      ev.stopPropagation();
      const f = karte.__pebsWgFrage;
      if (f) f[el.dataset.pebsWgFeld] = el.value;
      PebsWeitergeben.schreibmarke(karte, el);
    };
    w.addEventListener("input", eingabe, true);
    w.addEventListener("change", eingabe, true);
    w.addEventListener("keydown", (ev) => {
      if (ev.target && ev.target.dataset && ev.target.dataset.pebsWgFeld) ev.stopPropagation();
    }, true);
    ["focusin", "keyup", "pointerup"].forEach((art) => w.addEventListener(art, (ev) => PebsWeitergeben.schreibmarke(karte, ev.target), true));
    // Verlässt man das Frage-Feld selbst (es ist danach noch da), bleibt es beim Neuzeichnen unausgewählt
    w.addEventListener("focusout", (ev) => {
      const el = ev.target;
      if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
      setTimeout(() => {
        const f = karte.__pebsWgFrage;
        if (f && el.isConnected && w.activeElement !== el) f.tippt = 0;
      }, 0);
    }, true);
    // Zeichnet die Karte neu, während im Frage-Feld getippt wird: Feld wieder auswählen, Schreibmarke an dieselbe Stelle
    if (!w.__pebsWgBeobachter && typeof MutationObserver === "function") {
      w.__pebsWgBeobachter = new MutationObserver(() => {
        const f = karte.__pebsWgFrage;
        if (!f || !f.tippt || Date.now() - f.tippt > 300000) return;
        const feld = w.querySelector(`[data-pebs-wg-unten="${f.k}"] textarea`);
        if (!feld || w.activeElement === feld || (w.activeElement && w.activeElement !== feld)) return;
        const pos = Math.min(typeof f.pos === "number" ? f.pos : feld.value.length, feld.value.length);
        try {
          feld.focus({ preventScroll: true }); // löst „focusin“ aus und würde die Stelle überschreiben – daher vorher gemerkt
          feld.setSelectionRange(pos, pos);
          f.pos = pos;
        } catch (x) {
          /* Feld nicht auswählbar */
        }
      });
      w.__pebsWgBeobachter.observe(w, { childList: true, subtree: true });
    }
  }

  // Merkt, dass im Frage-Feld getippt wird, und wo die Schreibmarke steht
  static schreibmarke(karte, el) {
    if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
    const f = karte.__pebsWgFrage;
    if (!f) return;
    f.tippt = Date.now();
    if (typeof el.selectionStart === "number") f.pos = el.selectionStart;
  }

  static async klick(karte, el) {
    const art = el.dataset.pebsWg;
    if (art === "oeffnen") {
      PebsWeitergeben.navigieren(el.getAttribute("href"));
      return;
    }
    if (el.disabled) return;
    const k = el.dataset.pebsWgK;
    const e = karte.__pebsWg && karte.__pebsWg.get(k);
    if (art === "frage-weg") {
      await PebsWeitergeben.frageWeg(karte, el);
      return;
    }
    if (art === "erledigt-zurueck") {
      await PebsWeitergeben.erledigtZurueck(karte, el);
      return;
    }
    if (!e) return;
    if (e.dom) {
      e.text = PebsWeitergeben.bereichText(el, e);
      if (e.text.startsWith(`${e.titel}\n`)) e.text = e.text.slice(e.titel.length + 1);
    }
    if (art === "kopieren") {
      const ok = await PebsWeitergeben.kopieren(PebsWeitergeben.kopierText(e));
      PebsWeitergeben.meldung(karte, el, ok ? "Kopiert" : "Kopieren ging nicht", ok);
    } else if (art === "teilen") {
      await PebsWeitergeben.teilen(karte, el, e);
    } else if (art === "aufgabe") {
      await PebsWeitergeben.alsAufgabe(karte, el, e, k);
    } else if (art === "fragen") {
      PebsWeitergeben.fragenFormular(karte, k);
    } else if (art === "antworten") {
      PebsWeitergeben.fragenFormular(karte, k, el.dataset.pebsWgQ || "");
    } else if (art === "fragen-zu") {
      karte.__pebsWgFrage = null;
      PebsWeitergeben.aktualisieren(karte, k);
    } else if (art === "senden") {
      await PebsWeitergeben.fragenSenden(karte, el, e, k);
    }
  }

  // Sichtbarer Text des Bereichs um die Leiste (ohne Knöpfe, Felder, Symbole und Erklärungen)
  static bereichText(el, e) {
    const leiste = el && el.closest ? el.closest("[data-pebs-wg-leiste]") : null;
    if (!leiste) return e.text || "";
    const wurzel = (typeof e.dom === "string" && leiste.closest(e.dom)) || leiste.parentElement;
    return PebsWeitergeben.domText(wurzel);
  }

  static domText(wurzel) {
    if (!wurzel) return "";
    const BLOCK = /^(DIV|P|LI|TR|H[1-6]|SECTION|TABLE|THEAD|TBODY|UL|OL|DL|DT|DD|DETAILS|SUMMARY|FIGURE|ARTICLE|HEADER|FOOTER|BLOCKQUOTE|PRE|HA-CARD)$/;
    const WEG = /^(BUTTON|SELECT|OPTION|INPUT|TEXTAREA|SCRIPT|STYLE|SVG|HA-ICON|DATALIST|TEMPLATE|CANVAS|IMG)$/;
    // Anzeigeart laut Stil: Ausgeblendetes fällt weg; Kästchen in der Zeile (Chips, Marken) bekommen Abstand
    const anzeige = (n) => {
      try {
        return typeof getComputedStyle === "function" && n.isConnected ? getComputedStyle(n).display || "" : "";
      } catch (_) {
        return "";
      }
    };
    let aus = "";
    const gehe = (n) => {
      if (n.nodeType === 3) {
        aus += n.nodeValue.replace(/\s+/g, " ");
        return;
      }
      if (n.nodeType !== 1) return;
      const t = String(n.tagName).toUpperCase();
      const kl = n.classList;
      if (WEG.test(t) || (kl && (kl.contains("pebs-wg") || kl.contains("pebs-hilfe") || kl.contains("pebs-mk-zettel")))) return;
      if (t === "BR") {
        aus += "\n";
        return;
      }
      const d = n === wurzel ? "" : anzeige(n);
      if (d === "none") return;
      const block = BLOCK.test(t);
      const kaestchen = !block && d !== "" && d !== "inline" && d !== "contents" && !/^table-/.test(d);
      if (block) aus += "\n";
      else if (kaestchen) aus += " ";
      if (t === "DETAILS" && !n.open) {
        const kopf = [...n.children].find((c) => String(c.tagName).toUpperCase() === "SUMMARY");
        if (kopf) gehe(kopf);
        aus += "\n";
        return;
      }
      n.childNodes.forEach(gehe);
      if (t === "TH") aus += ": ";
      else if (t === "TD") aus += "  ";
      if (block) aus += "\n";
      else if (kaestchen) aus += " ";
    };
    gehe(wurzel);
    return aus.split("\n").map((z) => z.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
  }

  static kopierText(e) {
    if (e.kopieren !== undefined && e.kopieren !== null) return String(e.kopieren);
    return [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean).join("\n\n");
  }

  static teilText(e) {
    const teile = [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean);
    if (e.quelle) teile.push(`– aus ${e.quelle} (Home Assistant)`);
    return teile.join("\n\n");
  }

  static kuerzen(t, n) {
    const x = String(t || "").trim();
    return x.length <= n ? x : `${x.slice(0, n - 1).trimEnd()}…`;
  }

  // Zwischenablage – ohne HTTPS (lokale Adresse, VPN) gibt es navigator.clipboard nicht, dann über ein Textfeld
  static async kopieren(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (x) {
      /* weiter mit dem alten Weg */
    }
    const feld = document.createElement("textarea");
    feld.value = text;
    feld.setAttribute("readonly", "");
    feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
    document.body.appendChild(feld);
    feld.select();
    try {
      feld.setSelectionRange(0, text.length);
    } catch (x) {
      /* nicht überall nötig */
    }
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (x) {
      ok = false;
    }
    feld.remove();
    return ok;
  }

  // Android-App von Home Assistant (WebView mit der Schnittstelle „externalApp“)
  static androidApp() {
    const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
    return !!window.externalApp || (/Android/i.test(ua) && /Home ?Assistant\//i.test(ua));
  }

  // Die WebView der Android-App kennt navigator.share nicht – dort öffnet ein intent:-Link die Auswahl „Teilen mit …“
  static async teilen(karte, el, e) {
    const titel = e.betreff || e.titel || "";
    const text = PebsWeitergeben.teilText(e);
    if (PebsWeitergeben.androidApp()) {
      const k = encodeURIComponent;
      window.location.href = `intent:#Intent;action=android.intent.action.SEND;type=text/plain;S.android.intent.extra.SUBJECT=${k(titel)};S.android.intent.extra.TEXT=${k(text)};end`;
      return;
    }
    if (navigator.share) {
      try {
        await navigator.share({ title: titel, text });
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return; // Auswahl geschlossen
      }
    }
    const ok = await PebsWeitergeben.kopieren(text);
    PebsWeitergeben.meldung(karte, el, ok ? "Kopiert – in der App einfügen" : "Teilen geht hier nicht", ok);
  }

  static aufgabenDa(karte) {
    const h = karte && karte._hass;
    return !!((h && h.services && h.services.familienaufgaben)
      || (typeof customElements !== "undefined" && customElements.get(PebsWeitergeben.FA_KARTE)));
  }

  // Sprunglink zur Aufgabe auf der Seite mit der Karte von peBs Familienaufgaben (Option „Link“ der Integration)
  static faLink(hass, id) {
    const st = (hass && hass.states) || {};
    let s = st["sensor.familienaufgaben"];
    if (!s) {
      const n = Object.keys(st).find((x) => x.startsWith("sensor.familienaufgaben") && "in_planung" in ((st[x] && st[x].attributes) || {}));
      s = n ? st[n] : null;
    }
    const basis = (s && s.attributes && s.attributes.link) || "/familienaufgaben";
    return `${basis}${basis.includes("?") ? "&" : "?"}aufgabe=${encodeURIComponent(id)}`;
  }

  // Formular von peBs Familienaufgaben vorausgefüllt über dieser Seite (ab Familienaufgaben 1.10.0); ältere Fassungen
  // legen nach Rückfrage direkt an. Abbrechen, Schließen oder die Zurück-Taste legen nichts an.
  static async alsAufgabe(karte, el, e, k) {
    const hass = karte._hass;
    const vorlage = {
      titel: PebsWeitergeben.kuerzen(String(e.aufgabe || e.titel || e.text || "").replace(/\s+/g, " "), 120),
      notiz: PebsWeitergeben.kuerzen(e.notiz || PebsWeitergeben.teilText(e), 5000),
      tags: Array.isArray(e.tags) ? e.tags : e.tags ? [e.tags] : [],
      quelle: e.quelle || "",
      verweis: k,
    };
    const tag = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) ? String(x) : "");
    if (tag(e.frist)) vorlage.frist = tag(e.frist);
    if (tag(e.geplant)) vorlage.geplant = tag(e.geplant);
    const K = typeof customElements !== "undefined" ? customElements.get(PebsWeitergeben.FA_KARTE) : null;
    let r = null;
    el.disabled = true;
    try {
      if (K && typeof K.neueAufgabe === "function") {
        r = await K.neueAufgabe(hass, vorlage); // null = abgebrochen
      } else if (hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.speichern) {
        // eslint-disable-next-line no-alert
        if (!confirm(`Aufgabe „${vorlage.titel}“ in peBs Familienaufgaben anlegen?`)) return;
        const aufgabe = { titel: vorlage.titel, notiz: vorlage.notiz, tags: vorlage.tags, verweis: k };
        if (vorlage.frist && vorlage.frist >= PebsWeitergeben.heute()) aufgabe.frist = vorlage.frist;
        if (vorlage.geplant && vorlage.geplant >= PebsWeitergeben.heute()) aufgabe.geplant = vorlage.geplant;
        const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "speichern", service_data: { aufgabe }, return_response: true });
        const a = (w && w.response) || {};
        if (!a.ok || !a.aufgabe) throw new Error(a.fehler || "Speichern ging nicht.");
        r = { id: a.aufgabe.id, titel: a.aufgabe.titel };
        PebsWeitergeben.meldung(karte, el, "Aufgabe angelegt", true);
      } else {
        PebsWeitergeben.meldung(karte, el, "peBs Familienaufgaben fehlt", false);
      }
    } catch (err) {
      PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
    } finally {
      el.disabled = false;
    }
    if (r && r.id) {
      const mitVerweis = !!(hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.verweise);
      PebsWeitergeben.merken(k, { id: r.id, titel: r.titel || vorlage.titel, link: r.link || PebsWeitergeben.faLink(hass, r.id), verweis: mitVerweis });
      PebsWeitergeben.aktualisieren(karte, k);
      PebsWeitergeben.verweiseLaden(karte, true);
    }
  }

  static heute() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  // Angelegte Aufgaben aus peBs Familienaufgaben (ab 1.13.0): Verweis → { id, titel, status, link } – für alle Karten
  // der Seite zusammen, höchstens einmal je Minute (sofort = nach dem Anlegen); ohne den Dienst bleibt es beim Gerät
  static async verweiseLaden(karte, sofort = false) {
    const hass = karte && karte._hass;
    if (!hass || !hass.services || !hass.services.familienaufgaben || !hass.services.familienaufgaben.verweise) return;
    if (typeof hass.callWS !== "function") return;
    const s = PebsWeitergeben.server || (PebsWeitergeben.server = { zeit: 0, laeuft: null, liste: null });
    if (s.laeuft) {
      if (!sofort) return;
      await s.laeuft;
    }
    if (!sofort && Date.now() - s.zeit < 60000) return;
    const start = Date.now();
    s.zeit = start;
    s.laeuft = (async () => {
      try {
        const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "verweise", service_data: {}, return_response: true });
        const v = w && w.response && w.response.verweise;
        if (v && typeof v === "object") {
          s.liste = v;
          s.stand = start;
        }
      } catch (x) {
        /* ohne Liste: nur, was dieses Gerät sich gemerkt hat */
      }
    })();
    await s.laeuft;
    s.laeuft = null;
    for (const kk of [...(PebsWeitergeben.karten || [])]) {
      if (!kk.isConnected) PebsWeitergeben.karten.delete(kk);
      else if (kk.shadowRoot && typeof kk.shadowRoot.querySelectorAll === "function") {
        kk.shadowRoot.querySelectorAll("[data-pebs-wg-unten]").forEach((u) => PebsWeitergeben.angelegtZeigen(kk, u.dataset.pebsWgUnten));
      }
    }
  }

  // Aufgabe zu einem Eintrag: aus peBs Familienaufgaben (jedes Gerät), sonst was sich dieses Gerät gemerkt hat
  static angelegt(k) {
    const liste = PebsWeitergeben.server && PebsWeitergeben.server.liste;
    const a = liste && liste[k];
    if (a && a.id) return { id: a.id, titel: a.titel, link: a.link, erledigt: a.status === "erledigt" };
    const g = PebsWeitergeben.gemerkt()[k] || null;
    // mit Verweis angelegt, laut der Liste (geholt nach dem Anlegen) aber nicht mehr da: inzwischen gelöscht
    if (g && (g.verweis || g.server) && liste && (PebsWeitergeben.server.stand || 0) > (g.zeit || 0)) return null;
    return g;
  }

  static angelegtHtml(k) {
    const a = PebsWeitergeben.angelegt(k);
    if (!a || !a.link) return "";
    const esc = PebsWeitergeben.esc;
    return `<span class="pebs-wg-angelegt"><ha-icon icon="mdi:clipboard-check-outline"></ha-icon><span>Als Aufgabe angelegt: <a href="${esc(a.link)}" data-pebs-wg="oeffnen" title="In peBs Familienaufgaben öffnen">${esc(a.titel || "öffnen")}</a>${a.erledigt ? " · erledigt" : ""}</span></span>`;
  }

  // Nur den Hinweis „Als Aufgabe angelegt“ unter einer Leiste erneuern (das Frage-Feld bleibt, wie es ist)
  static angelegtZeigen(karte, k) {
    const w = karte.shadowRoot;
    if (!w || typeof w.querySelectorAll !== "function") return;
    const neu = PebsWeitergeben.angelegtHtml(k);
    w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
      const alt = u.querySelector(".pebs-wg-angelegt");
      if ((alt ? alt.outerHTML : "") === neu) return;
      if (alt) alt.remove();
      if (neu) u.insertAdjacentHTML("afterbegin", neu);
    });
  }

  // Angelegte Aufgaben je Eintrag auf diesem Gerät (Browser bzw. App) – peBs Familienaufgaben gleicht den Speicher ab,
  // daher nach 20 Sekunden neu lesen
  static gemerkt() {
    if (!PebsWeitergeben.liste || Date.now() - (PebsWeitergeben.listeZeit || 0) > 20000) {
      PebsWeitergeben.listeZeit = Date.now();
      let d = {};
      try {
        d = JSON.parse(window.localStorage.getItem(PebsWeitergeben.SPEICHER) || "{}") || {};
      } catch (x) {
        d = {};
      }
      PebsWeitergeben.liste = d && typeof d === "object" ? d : {};
    }
    return PebsWeitergeben.liste;
  }

  static merken(k, a) {
    PebsWeitergeben.liste = null; // andere Karten haben vielleicht inzwischen etwas gemerkt
    const d = PebsWeitergeben.gemerkt();
    d[k] = { ...a, zeit: Date.now() };
    const alle = Object.entries(d);
    if (alle.length > 300) alle.sort((x, y) => (x[1].zeit || 0) - (y[1].zeit || 0)).slice(0, alle.length - 300).forEach(([n]) => delete d[n]);
    try {
      window.localStorage.setItem(PebsWeitergeben.SPEICHER, JSON.stringify(d));
    } catch (x) {
      /* ohne Speicher nur bis zum Neuladen */
    }
  }

  // Unter den Knöpfen: angelegte Aufgabe, Hinweis nach dem Senden, Frage-Feld, Fragen mit Antworten
  static untenHtml(karte, k, e) {
    const esc = PebsWeitergeben.esc;
    let html = PebsWeitergeben.angelegtHtml(k);
    if (!e || e.fragen === false) return html;
    const h = PebsWeitergeben.hinweise.get(k);
    if (h && Date.now() - h.zeit < 120000) html += `<div class="pebs-wg-klein">${esc(h.text)}</div>`;
    const f = karte.__pebsWgFrage;
    if (f && f.k === k && !f.auf) html += PebsWeitergeben.formularHtml(f, k, e); // „Antworten“: unter der Antwort
    return html + PebsWeitergeben.fragenHtml(karte, k, e);
  }

  // Nach einer Änderung nur die Teile unter den Knöpfen neu zeichnen (die Karte selbst bleibt, wie sie ist)
  static aktualisieren(karte, k) {
    const w = karte.shadowRoot;
    if (!w || typeof w.querySelectorAll !== "function") return;
    const e = karte.__pebsWg && karte.__pebsWg.get(k);
    w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
      u.innerHTML = PebsWeitergeben.untenHtml(karte, k, e);
    });
  }

  // ---- Claude fragen (über den peBs Assistenten)

  static fragenDa(karte, e) {
    if (!e || e.fragen === false || !e.quelle) return false;
    const h = karte && karte._hass;
    if (!(h && h.services && h.services.pebs_assistent && h.services.pebs_assistent.frage)) return false;
    const c = PebsWeitergeben.fragenCache.get(e.quelle);
    return !(c && c.darf === false);
  }

  static fragenLaden(karte, herkunft, jetzt = false) {
    const hass = karte && karte._hass;
    if (!hass || typeof hass.callWS !== "function") return Promise.resolve();
    let c = PebsWeitergeben.fragenCache.get(herkunft);
    if (!c) {
      c = { zeit: 0, liste: [], darf: true, laedt: null, karten: new Set() };
      PebsWeitergeben.fragenCache.set(herkunft, c);
    }
    c.karten.add(karte);
    if (c.laedt) return c.laedt;
    if (!jetzt && Date.now() - c.zeit < 120000) return Promise.resolve();
    c.laedt = hass.callWS({ type: "pebs_assistent/fragen", herkunft }).then((r) => {
      c.liste = (r && r.fragen) || [];
      c.sofort = !!(r && r.sofort);
      c.naechster = (r && r.naechster_lauf) || "";
      c.darf = true;
    }).catch((err) => {
      if (err && (err.code === "unauthorized" || /unauthori/i.test(String(err.message || err.code || "")))) c.darf = false;
    }).finally(() => {
      c.zeit = Date.now();
      c.laedt = null;
      [...c.karten].forEach((kt) => {
        if (kt.isConnected === false) {
          c.karten.delete(kt);
          return;
        }
        (kt.__pebsWg ? [...kt.__pebsWg.entries()] : []).forEach(([k, e]) => {
          if (e.quelle === herkunft) PebsWeitergeben.aktualisieren(kt, k);
        });
      });
      // Offene Fragen: in einer Minute wieder nachsehen
      clearTimeout(c.uhr);
      if (c.karten.size && c.liste.some((f) => (f.auftraege || []).some((x) => PebsWeitergeben.OFFEN.includes(x.status)))) {
        c.uhr = setTimeout(() => {
          const kt = [...c.karten].find((x) => x.isConnected !== false);
          if (kt) PebsWeitergeben.fragenLaden(kt, herkunft, true);
        }, 60000);
      }
    });
    return c.laedt;
  }

  // auf = Kennung der Antwort von Claude, auf die man antwortet („Antworten“) – das Feld steht dann unter ihr
  static fragenFormular(karte, k, auf = "") {
    const alt = karte.__pebsWgFrage;
    karte.__pebsWgFrage = alt && alt.k === k && (alt.auf || "") === auf ? null : { k, text: "", wann: "sofort", auf };
    if (alt && alt.k !== k) PebsWeitergeben.aktualisieren(karte, alt.k);
    PebsWeitergeben.aktualisieren(karte, k);
    if (karte.__pebsWgFrage) {
      const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
      if (feld) feld.focus();
    }
  }

  static formularHtml(f, k, e) {
    const esc = PebsWeitergeben.esc;
    const c = PebsWeitergeben.fragenCache.get(e.quelle) || {};
    const optionen = [["sofort", c.sofort === false ? "Sofort (ohne Token: beim nächsten Lauf)" : "Sofort"], ["stunden:1", "In 1 Stunde"],
      ["stunden:3", "In 3 Stunden"], ["morgen", "Morgen früh"], ["lauf", "Mit dem nächsten Lauf"]];
    const platz = f.auf ? "Deine Antwort – z. B. „Passt so, ist für mich in Ordnung“"
      : "Frage an Claude zu diesem Eintrag – z. B. „Was ist das?“ oder „Was soll ich tun?“";
    const abhaken = e.erledigen ? " Schreibst du, dass die Sache für dich erledigt oder in Ordnung ist, hakt Claude den Eintrag selbst ab – mit „Rückgängig“ darunter." : "";
    return `<div class="pebs-wg-form${f.auf ? " pebs-wg-antwort" : ""}"><textarea data-pebs-wg-feld="text" rows="2" placeholder="${esc(platz)}">${esc(f.text || "")}</textarea>`
      + `<div class="pebs-wg-zeile"><select data-pebs-wg-feld="wann">${optionen.map(([w, t]) => `<option value="${w}"${w === f.wann ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`
      + `<button type="button" class="pebs-wg-knopf" data-pebs-wg="senden" data-pebs-wg-k="${k}"><ha-icon icon="mdi:send"></ha-icon><span>Senden</span></button>`
      + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="fragen-zu" data-pebs-wg-k="${k}"><span>Abbrechen</span></button></div>`
      + `<div class="pebs-wg-klein">${f.auf ? "Claude sieht dazu seine Antwort darüber und den Text dieses Eintrags." : "Claude bekommt dazu den Text dieses Eintrags (wie bei „Kopieren“) und kann in peBs Kontoauszüge und Paperless nachsehen – nur lesend."}${abhaken} Beantwortet wird über die Claude-Aufgabe des peBs Assistenten.</div></div>`;
  }

  static async fragenSenden(karte, el, e, k) {
    const f = karte.__pebsWgFrage || {};
    const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
    const text = String((feld && feld.value) || f.text || "").trim();
    if (!text) {
      PebsWeitergeben.meldung(karte, el, "Bitte eine Frage eingeben", false);
      return;
    }
    const [wann, stunden] = String(f.wann || "sofort").split(":");
    if (e.dom) e.text = PebsWeitergeben.bereichText(el, e);
    el.disabled = true;
    try {
      const r = await karte._hass.callWS({
        type: "call_service", domain: "pebs_assistent", service: "frage", return_response: true,
        service_data: {
          herkunft: e.quelle, schluessel: k, titel: PebsWeitergeben.kuerzen(e.titel || "", 160),
          kontext: PebsWeitergeben.kuerzen([e.titel, e.text].filter(Boolean).join("\n\n"), 4000), text, wann,
          ...(stunden ? { stunden: Number(stunden) } : {}), pfad: `${window.location.pathname}${window.location.search}`.slice(0, 300),
          ...(f.auf ? { antwort_auf: f.auf } : {}), ...(e.erledigen ? { erledigen: e.erledigen } : {}),
          ...(PebsWeitergeben.reiterVon(karte) ? { reiter: PebsWeitergeben.reiterVon(karte) } : {}),
        },
      });
      const a = (r && r.response) || {};
      if (!a.ok) throw new Error(a.fehler || "Senden ging nicht.");
      karte.__pebsWgFrage = null;
      PebsWeitergeben.hinweise.set(k, { text: a.hinweis || "Gesendet.", zeit: Date.now() });
      PebsWeitergeben.aktualisieren(karte, k);
      await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
    } catch (err) {
      PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
    } finally {
      el.disabled = false;
    }
  }

  // ---- Fragen an Claude zählen (orange Zahl am Eintrag, am Bereich und am Reiter)

  static reiterVon(karte) {
    try {
      const r = karte && typeof karte.pebsReiter === "function" ? karte.pebsReiter() : "";
      const t = String(r || "").trim();
      return /^[^\s<>"'`\\/?#&]{1,40}$/.test(t) ? t : "";
    } catch (x) {
      return "";
    }
  }

  static claudeWerte(karte) {
    const h = karte && karte._hass;
    const st = h && h.states && h.states[PebsWeitergeben.CLAUDE_SENSOR];
    return (st && st.attributes) || {};
  }

  static claudeOffen(karte, ...eintraege) {
    const s = PebsWeitergeben.claudeWerte(karte).claude_schluessel;
    if (!s || typeof s !== "object") return 0;
    return eintraege.flat(4).filter(Boolean).reduce((n, e) => {
      const k = typeof e === "string" ? e : PebsWeitergeben.schluessel(e);
      return n + (Number(s[k]) || 0);
    }, 0);
  }

  static claudeAnzahl(karte, quelle, ...ids) {
    return PebsWeitergeben.claudeOffen(karte, ids.flat(4).filter((id) => id !== undefined && id !== null && id !== "").map((id) => ({ id: String(id), quelle })));
  }

  static claudeJeReiter(karte, quelle, reiter = [], rest = reiter[0]) {
    const r = PebsWeitergeben.claudeWerte(karte).claude_reiter;
    const q = r && typeof r === "object" && r[quelle] && typeof r[quelle] === "object" ? r[quelle] : {};
    const aus = {};
    reiter.forEach((x) => { aus[x] = 0; });
    Object.entries(q).forEach(([x, n]) => {
      const ziel = Object.prototype.hasOwnProperty.call(aus, x) ? x : rest;
      if (ziel !== undefined) aus[ziel] = (aus[ziel] || 0) + (Number(n) || 0);
    });
    return aus;
  }

  static claudeReiter(karte, quelle, reiter) {
    const r = PebsWeitergeben.claudeWerte(karte).claude_reiter;
    const q = r && typeof r === "object" ? r[quelle] : null;
    if (!q || typeof q !== "object") return 0;
    if (reiter === undefined || reiter === null) return Object.values(q).reduce((n, x) => n + (Number(x) || 0), 0);
    return Number(q[String(reiter)]) || 0;
  }

  static claudeZahl(karte, n, opt = {}) {
    const z = Number(n) || 0;
    if (z <= 0) return "";
    if (karte) PebsWeitergeben.binden(karte);
    const titel = opt.titel || `${z === 1 ? "1 Frage" : `${z} Fragen`} an Claude – offen oder die Antwort noch nicht gesehen`;
    return `<span class="pebs-claude-zahl" title="${PebsWeitergeben.esc(titel)}"><ha-icon icon="mdi:chat-question-outline"></ha-icon>${z > 99 ? "99+" : z}</span>`;
  }

  static claudeNeu(karte, hass) {
    const st = hass && hass.states && hass.states[PebsWeitergeben.CLAUDE_SENSOR];
    if (!karte || karte.__pebsClaudeObj === st) return false;
    karte.__pebsClaudeObj = st;
    const a = (st && st.attributes) || {};
    const stand = JSON.stringify([a.claude_schluessel || null, a.claude_reiter || null]);
    const erst = karte.__pebsClaudeStand === undefined;
    if (karte.__pebsClaudeStand === stand) return false;
    karte.__pebsClaudeStand = stand;
    return !erst;
  }

  static zeitText(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const heute = new Date();
    const uhr = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    if (d.toDateString() === heute.toDateString()) return `heute ${uhr}`;
    const morgen = new Date(heute.getTime() + 86400000);
    if (d.toDateString() === morgen.toDateString()) return `morgen ${uhr}`;
    return `${d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })} ${uhr}`;
  }

  static fragenHtml(karte, k, e) {
    const c = PebsWeitergeben.fragenCache.get(e.quelle);
    const f = c && (c.liste || []).find((x) => x.schluessel === k);
    if (!f || !(f.auftraege || []).length) return "";
    const esc = PebsWeitergeben.esc;
    const zt = PebsWeitergeben.zeitText;
    const lauf = `beim nächsten Lauf${c.naechster ? ` (${zt(c.naechster)})` : ""}`;
    const liste = f.auftraege.slice(-5);
    const offenesFeld = karte.__pebsWgFrage && karte.__pebsWgFrage.k === k ? karte.__pebsWgFrage : null;
    return liste.map((x, i) => {
      const stand = {
        geplant: `geplant für ${zt(x.faellig)}`,
        faellig: x.wann === "lauf" || !c.sofort ? `kommt ${lauf} dran` : "Claude wird gestartet …",
        laeuft: `Claude arbeitet daran${x.gestartet ? ` (seit ${zt(x.gestartet)})` : ""}`,
        beantwortet: `beantwortet ${zt(x.beantwortet)}`,
        abgebrochen: "abgebrochen",
        fehler: x.fehler || "nicht beantwortet",
      }[x.status] || x.status;
      const neu = x.status === "beantwortet" && (!x.gelesen || PebsWeitergeben.neuGezeigt.has(x.id));
      if (x.status === "beantwortet" && !x.gelesen && !PebsWeitergeben.neuGezeigt.has(x.id)) {
        PebsWeitergeben.neuGezeigt.add(x.id);
        karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", service_data: { aktion: "gelesen", auftrag: x.id } }).catch(() => {});
      }
      const offen = PebsWeitergeben.OFFEN.includes(x.status);
      let html = `<div class="pebs-wg-auftrag${neu ? " pebs-wg-neu" : ""}"><div class="pebs-wg-q"><ha-icon icon="mdi:account-question-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.text)}</div><div class="pebs-wg-klein">${esc(stand)}${neu ? " · <b>neu</b>" : ""}</div></div></div>`;
      if (x.antwort) {
        const quellen = (x.quellen || []).map((q) => q.titel || (q.paperless_id ? `Paperless #${q.paperless_id}` : "")).filter(Boolean);
        const wg = PebsWeitergeben.knoepfe(karte, {
          id: `antwort:${x.id}`, titel: `Antwort von Claude: ${e.titel || ""}`, fragen: false, quelle: e.quelle, tags: e.tags,
          aufgabe: `${e.titel || ""}: ${String(x.text || "").split("\n")[0]}`, kopieren: x.antwort,
          text: [`Frage (${zt(x.erstellt)}):\n${x.text}`, `Antwort von Claude (${zt(x.beantwortet)}):\n${x.antwort}`, x.erledigt && x.erledigt.ok && !x.erledigt.zurueck ? `Von Claude abgehakt: ${x.erledigt.text}` : "", quellen.length ? `Quellen:\n${quellen.map((q) => `• ${q}`).join("\n")}` : "", `Zum Eintrag:\n${e.text || ""}`].filter(Boolean).join("\n\n"),
        }, { kompakt: true });
        html += `<div class="pebs-wg-a"><ha-icon icon="mdi:robot-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.antwort)}</div>${quellen.length ? `<div class="pebs-wg-klein">Quellen: ${esc(quellen.join(" · "))}</div>` : ""}${PebsWeitergeben.erledigtHtml(k, x)}${wg}</div></div>`;
      }
      // „Antworten“ nur unter der letzten Antwort – das Feld öffnet sich direkt darunter
      const antworten = i === liste.length - 1 && x.status === "beantwortet" ? `<button type="button" class="pebs-wg-knopf" data-pebs-wg="antworten" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Claude auf diese Antwort antworten – direkt hier"><ha-icon icon="mdi:reply-outline"></ha-icon><span>Antworten</span></button>` : "";
      html += `<div class="pebs-wg-zeile">${antworten}<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="frage-weg" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" data-pebs-wg-aktion="${offen ? "abbrechen" : "entfernen"}"><span>${offen ? "Abbrechen" : "Entfernen"}</span></button></div>`;
      if (offenesFeld && offenesFeld.auf === x.id) html += PebsWeitergeben.formularHtml(offenesFeld, k, e);
      return `${html}</div>`;
    }).join("");
  }

  static async frageWeg(karte, el) {
    const k = el.dataset.pebsWgK;
    const e = karte.__pebsWg && karte.__pebsWg.get(k);
    el.disabled = true;
    try {
      await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: el.dataset.pebsWgAktion, auftrag: el.dataset.pebsWgQ } });
    } catch (err) {
      PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
    }
    if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
  }

  // Ab Assistent 1.68.0: Claude hat den Eintrag abgehakt (bzw. es ging nicht, bzw. es ist zurückgenommen)
  static erledigtHtml(k, x) {
    const r = x && x.erledigt;
    if (!r || !r.text) return "";
    const esc = PebsWeitergeben.esc;
    const zt = PebsWeitergeben.zeitText;
    if (r.zurueck) return `<div class="pebs-wg-erl pebs-wg-erl-zurueck"><ha-icon icon="mdi:undo-variant"></ha-icon><span>${esc(r.zurueck_text || "Abhaken zurückgenommen")} · ${esc(zt(r.zurueck))}</span></div>`;
    if (!r.ok) return `<div class="pebs-wg-erl pebs-wg-erl-fehler"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>Nicht abgehakt: ${esc(r.text)}</span></div>`;
    return `<div class="pebs-wg-erl"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(String(r.text).replace(/\.\s*$/, ""))} – von Claude${r.zeit ? `, ${esc(zt(r.zeit))}` : ""}</span>`
      + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="erledigt-zurueck" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Den Eintrag wieder öffnen"><ha-icon icon="mdi:undo-variant"></ha-icon><span>Rückgängig</span></button></div>`;
  }

  static async erledigtZurueck(karte, el) {
    const k = el.dataset.pebsWgK;
    const e = karte.__pebsWg && karte.__pebsWg.get(k);
    el.disabled = true;
    try {
      const r = await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: "erledigt_zurueck", auftrag: el.dataset.pebsWgQ } });
      const a = (r && r.response) || {};
      if (!a.ok) throw new Error(a.fehler || "Zurücknehmen ging nicht.");
      PebsWeitergeben.hinweise.set(k, { text: a.text || "Zurückgenommen.", zeit: Date.now() });
    } catch (err) {
      PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
    } finally {
      el.disabled = false;
    }
    if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
  }

  // Kurze Rückmeldung am Knopf (ist er inzwischen neu gezeichnet, am neuen)
  static meldung(karte, el, text, ok = true) {
    const w = karte.shadowRoot;
    if (el && !el.isConnected && w && typeof w.querySelector === "function") {
      el = w.querySelector(`[data-pebs-wg="${el.dataset.pebsWg}"][data-pebs-wg-k="${el.dataset.pebsWgK}"]`) || el;
    }
    if (!el || !el.isConnected) return;
    if (el.__pebsWgVorher === undefined) el.__pebsWgVorher = el.innerHTML;
    el.innerHTML = `<ha-icon icon="${ok ? "mdi:check" : "mdi:alert-circle-outline"}"></ha-icon><span>${PebsWeitergeben.esc(text)}</span>`;
    el.classList.toggle("pebs-wg-ok", !!ok);
    el.classList.toggle("pebs-wg-fehler", !ok);
    clearTimeout(el.__pebsWgUhr);
    el.__pebsWgUhr = setTimeout(() => {
      el.innerHTML = el.__pebsWgVorher;
      el.__pebsWgVorher = undefined;
      el.classList.remove("pebs-wg-ok", "pebs-wg-fehler");
    }, 2500);
  }

  static navigieren(pfad) {
    if (!pfad) return;
    if (/^https?:/i.test(pfad)) {
      window.open(pfad, "_blank", "noopener");
      return;
    }
    window.history.pushState(null, "", pfad);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  static esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
}
PebsWeitergeben.FA_KARTE = "familienaufgaben-karte";
PebsWeitergeben.SPEICHER = "pebs-weitergeben-aufgaben";
PebsWeitergeben.OFFEN = ["geplant", "faellig", "laeuft"];
PebsWeitergeben.liste = null;
PebsWeitergeben.fragenCache = new Map(); // Herkunft → { zeit, liste, darf, sofort, naechster, laedt, karten, uhr }
PebsWeitergeben.hinweise = new Map(); // Schlüssel → Hinweis nach dem Senden
PebsWeitergeben.neuGezeigt = new Set(); // Antworten, die beim Zeigen neu waren (bleiben bis zum Neuladen markiert)
PebsWeitergeben.CLAUDE_SENSOR = "sensor.pebs_assistent_in_arbeit"; // Zahlen der Fragen an Claude (Assistent ab 1.97.0)
PebsWeitergeben.STIL = `.pebs-claude-zahl { display:inline-flex; align-items:center; justify-content:center; gap:2px; box-sizing:border-box;
    min-width:20px; height:20px; padding:0 6px 0 4px; margin-inline-start:6px; border-radius:10px; font-size:12px; font-weight:600; line-height:1;
    letter-spacing:0; vertical-align:middle; flex:none; white-space:nowrap; background:var(--accent-color, #ff9800); color:var(--text-accent-color, #fff); }
  .pebs-claude-zahl ha-icon { --mdc-icon-size:13px; width:13px; height:13px; display:inline-flex; flex:none; margin:0; color:inherit; }
  .pebs-wg { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:8px 0 2px; }
  .pebs-wg .pebs-wg-knopf.pebs-wg-knopf { all:unset; box-sizing:border-box; display:inline-flex; align-items:center; gap:5px; min-height:30px;
    padding:4px 12px; margin:0; border-radius:16px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.85rem; line-height:1.2;
    white-space:nowrap; color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
  .pebs-wg .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:inherit; }
  .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .08); }
  .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
  .pebs-wg .pebs-wg-knopf.pebs-wg-knopf[disabled] { opacity:.55; cursor:progress; }
  .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-ok { color:var(--success-color, #43a047); border-color:currentColor; }
  .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-fehler { color:var(--error-color, #db4437); border-color:currentColor; white-space:normal; }
  .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-leise { color:var(--secondary-text-color, #727272); }
  .pebs-wg.pebs-wg-kompakt { margin:6px 0 0; gap:4px; }
  .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf { min-height:26px; padding:2px 9px; font-size:.78rem; }
  .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:16px; width:16px; height:16px; }
  .pebs-wg .pebs-wg-unten { flex-basis:100%; min-width:0; display:flex; flex-direction:column; gap:6px; }
  .pebs-wg .pebs-wg-unten:empty { display:none; }
  .pebs-wg .pebs-wg-angelegt { display:flex; align-items:center; gap:6px; font-size:.82rem; color:var(--secondary-text-color, #727272); }
  .pebs-wg .pebs-wg-angelegt ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
  .pebs-wg .pebs-wg-angelegt a { color:var(--primary-color, #03a9f4); cursor:pointer; text-decoration:none; }
  .pebs-wg .pebs-wg-klein { font-size:.78rem; line-height:1.35; color:var(--secondary-text-color, #727272); }
  .pebs-wg .pebs-wg-form { display:flex; flex-direction:column; gap:6px; padding:8px; border:1px solid var(--divider-color, #ddd); border-radius:10px; }
  .pebs-wg .pebs-wg-form textarea { box-sizing:border-box; width:100%; min-height:54px; resize:vertical; margin:0; font:inherit; font-size:.9rem;
    padding:6px 8px; border-radius:8px; border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
  .pebs-wg .pebs-wg-form select { box-sizing:border-box; max-width:100%; margin:0; font:inherit; font-size:.85rem; padding:4px 6px; border-radius:8px;
    border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
  .pebs-wg .pebs-wg-zeile { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
  .pebs-wg .pebs-wg-auftrag { border:1px solid var(--divider-color, #ddd); border-radius:10px; padding:6px 10px; font-size:.88rem; line-height:1.4; }
  .pebs-wg .pebs-wg-auftrag.pebs-wg-neu { border-color:var(--success-color, #43a047); }
  .pebs-wg .pebs-wg-q, .pebs-wg .pebs-wg-a { display:flex; align-items:flex-start; gap:8px; }
  .pebs-wg .pebs-wg-q > div, .pebs-wg .pebs-wg-a > div { min-width:0; flex:1; }
  .pebs-wg .pebs-wg-a { margin-top:6px; padding-top:6px; border-top:1px dashed var(--divider-color, #ddd); }
  .pebs-wg .pebs-wg-q > ha-icon, .pebs-wg .pebs-wg-a > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:1px 0 0; color:var(--secondary-text-color, #727272); }
  .pebs-wg .pebs-wg-a > ha-icon { color:var(--primary-color, #03a9f4); }
  .pebs-wg .pebs-wg-text { white-space:pre-line; overflow-wrap:anywhere; }
  .pebs-wg .pebs-wg-auftrag .pebs-wg-zeile { margin-top:4px; }
  .pebs-wg .pebs-wg-auftrag .pebs-wg-form.pebs-wg-antwort { margin-top:6px; }
  .pebs-wg .pebs-wg-erl { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:6px; padding:4px 8px; border-radius:8px;
    font-size:.85rem; line-height:1.35; background:rgba(67, 160, 71, .1); }
  .pebs-wg .pebs-wg-erl > span { flex:1; min-width:160px; overflow-wrap:anywhere; }
  .pebs-wg .pebs-wg-erl > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
  .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler { background:rgba(219, 68, 55, .08); }
  .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler > ha-icon { color:var(--error-color, #db4437); }
  .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck { background:transparent; padding-left:0; color:var(--secondary-text-color, #727272); }
  .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck > ha-icon { color:inherit; }
  @media print { .pebs-wg { display:none !important; } }`;
// ------------------------------------------------------------------ Ende „Weitergeben“

// ------------------------------------------------------------------ Verbund (gleich in allen peBs-Karten)
// peBs-Verbund: Unter jedem Eintrag (Meldung, Hinweis, Aufgabe, Frage …) steht eingeklappt eine Kurzzeile „Dazu in
// anderen Integrationen: …“ – was die Zentrale im peBs Assistenten (Dienst zusammenhang, ab Assistent 1.69.0) zu
// diesem Eintrag in den anderen peBs-Integrationen findet: dieselbe Sache dort (mit Stand), Buchungen, Bestellungen,
// Dokumente, Mails, Claude-Fragen und Aufgaben. Antippen klappt alles auf, „Öffnen“ springt zum Eintrag. Wurde
// dieselbe Sache woanders erledigt, steht darunter „Erledigt in … am …“. Ohne die Zentrale fehlt die Zeile; findet
// sie nichts, auch.
// Karte: PebsVerbund.html(karte, { herkunft, id, schluessel, bezuege }) gibt die Zeile als HTML zurück – herkunft =
// Domain der Integration, id = Kennung des Eintrags dort, schluessel = Schlüssel aus „Weitergeben“
// (PebsWeitergeben.schluessel, daran hängen Claude-Fragen und Aufgaben), bezuege = Liste „art:wert“ (buchung:…,
// vertrag:…, bestellnr:…, vertragsnr:…, paperless:…, mail:…; Beschreibung in docs/verbund.md im Repo
// peBs-Assistent). Die Kurzzeilen aller gezeigten Einträge holt der Baustein gesammelt mit einem Aufruf kurz nach
// dem Zeichnen (gemerkt PebsVerbund.MERKEN_MS), das Aufgeklappte beim Antippen. Er zeichnet nur seine eigene Zeile
// neu – die Karte muss dafür nichts tun. Klicks fängt er an this.shadowRoot ab (Erfassungsphase).
// Buchungen an Ort und Stelle (ab 02.01.2027, statt Sprung in die Kontoauszüge): PebsVerbund.buchungen(karte, id, filter,
// text) gibt eine Zeile „Buchungen: <text>“ zurück, die beim Antippen die Buchungen aus peBs Kontoauszüge darunter zeigt –
// filter wie im Dienst „buchungen“ (suche, ids, vertraege …). Fehlt peBs Kontoauszüge, fehlt die Zeile.
class PebsVerbund {
  static html(karte, e) {
    if (!karte || !e || !e.herkunft || !e.id || !PebsVerbund.da(karte)) return "";
    const k = PebsVerbund.schluessel(e);
    PebsVerbund.eintraege.set(k, {
      herkunft: String(e.herkunft), id: String(e.id), schluessel: e.schluessel ? String(e.schluessel) : "",
      bezuege: (Array.isArray(e.bezuege) ? e.bezuege : []).map(String).slice(0, 80),
    });
    PebsVerbund.binden(karte);
    PebsVerbund.planen(karte, k);
    return `<div class="pebs-vb" data-pebs-vb="${k}">${PebsVerbund.zeile(k)}</div>`;
  }

  static da(karte) {
    const s = karte && karte._hass && karte._hass.services;
    return !!(s && s.pebs_assistent && s.pebs_assistent.zusammenhang);
  }

  static schluessel(e) {
    const s = `${e.herkunft}|${e.id}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `v${h.toString(36)}`;
  }

  // Kurzzeile (zugeklappt) bzw. alles (aufgeklappt)
  static zeile(k) {
    const esc = PebsVerbund.esc;
    const r = PebsVerbund.cache.get(k);
    if (!r || !r.daten) return "";
    const d = r.daten;
    const erledigt = d.erledigt && d.erledigt.text
      ? `<div class="pebs-vb-erledigt"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(d.erledigt.text)}</span></div>` : "";
    if (!d.anzahl) return erledigt;
    const auf = PebsVerbund.offen.has(k);
    const kopf = `<div class="pebs-vb-kopf" data-pebs-vb-auf="${k}"${PebsKlappen.kopf(auf, true)} role="button" tabindex="0" title="${auf ? "Zuklappen" : "Alles zeigen, was die anderen peBs-Integrationen dazu wissen"}">`
      + `<ha-icon icon="mdi:link-variant"></ha-icon><span><b>Dazu in anderen Integrationen:</b> ${esc(d.kurz || `${d.anzahl} Treffer`)}</span></div>`;
    return kopf + erledigt + (auf ? `<div class="pebs-vb-inhalt">${PebsVerbund.voll(k)}</div>${PebsKlappen.fuss(`data-pebs-vb-auf="${k}"`)}` : "");
  }

  // Zeile „Buchungen“, die sich an Ort und Stelle öffnet
  static buchungen(karte, id, filter, text = "") {
    if (!karte?._hass?.services?.pebs_kontoauszuege?.buchungen || !filter) return "";
    const k = `b${PebsVerbund.schluessel({ herkunft: "buchungen", id: `${id}|${JSON.stringify(filter)}` })}`;
    const alt = PebsVerbund.listen.get(k) || {};
    PebsVerbund.listen.set(k, { ...alt, filter, text, zeigen: alt.zeigen || 25 });
    PebsVerbund.binden(karte);
    return `<div class="pebs-vb pebs-vb-b" data-pebs-vb="${k}">${PebsVerbund.buchZeile(k)}</div>`;
  }

  static buchZeile(k) {
    const esc = PebsVerbund.esc;
    const e = PebsVerbund.listen.get(k);
    if (!e) return "";
    const auf = PebsVerbund.offen.has(k);
    const kopf = `<div class="pebs-vb-kopf" data-pebs-vb-auf="${k}"${PebsKlappen.kopf(auf, true)} role="button" tabindex="0" aria-expanded="${auf}"><ha-icon icon="mdi:bank-outline"></ha-icon><span><b>Buchungen:</b> ${esc(e.text || "aus den Kontoauszügen")}</span></div>`;
    if (!auf) return kopf;
    const r = e.r;
    const eur = (v) => `${Number(v || 0).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
    const tag = (s) => String(s || "").slice(0, 10).split("-").reverse().join(".");
    const liste = (r && r.buchungen) || [];
    const innen = e.fehler ? `<div class="pebs-vb-klein">${esc(e.fehler)}</div>` : !r ? `<div class="pebs-vb-klein">Buchungen werden geladen …</div>`
      : liste.map((b) => {
        const fund = b.zweck_fund || {};
        return `<div class="pebs-vb-buchung"><div class="pebs-vb-btitel"><b>${esc(b.name_eigen || b.gegenpartei || "Buchung")}</b><b class="${b.betrag < 0 ? "minus" : "plus"}">${eur(b.betrag)}</b></div>`
          + `<div class="pebs-vb-klein">${tag(b.datum)} · ${esc(b.konto || "")} · ${esc(b.kategorie || "")}${b.umbuchung ? " · Umbuchung, zählt nicht mit" : ""}</div>`
          + `<div>${b.betrag > 0 ? "Absender" : "Empfänger"}: <b>${esc(b.empfaenger || b.gegenpartei || "nicht angegeben")}</b></div>`
          + (fund.text ? `<div class="pebs-vb-zweck">${esc(fund.text)}</div>` : "")
          + (b.zweck ? `<div class="${fund.text ? "pebs-vb-klein" : "pebs-vb-zweck"}">${esc(b.zweck)}</div>` : fund.text ? "" : `<div class="minus">Kein Verwendungszweck angegeben</div>`)
          + (b.notiz ? `<div class="pebs-vb-klein">Notiz: ${esc(b.notiz)}</div>` : "") + "</div>";
      }).join("") || `<div class="pebs-vb-klein">Keine passende Buchung in den Kontoauszügen gefunden.</div>`;
    const rest = r ? r.anzahl - liste.length : 0;
    return `${kopf}<div class="pebs-vb-inhalt">${innen}${rest > 0 ? `<div><button type="button" class="pebs-vb-mehr" data-pebs-vb-mehr="${k}" data-pebs-weiter>Weitere ${Math.min(50, rest)} von ${rest} zeigen</button></div>` : ""}</div>${PebsKlappen.fuss(`data-pebs-vb-auf="${k}"`)}`;
  }

  static async buchLaden(karte, k) {
    const e = PebsVerbund.listen.get(k);
    if (!e || !karte?._hass) return;
    try {
      const w = await karte._hass.callWS({ type: "call_service", domain: "pebs_kontoauszuege", service: "buchungen", service_data: { sortierung: "datum_ab", ...e.filter, pro_seite: e.zeigen }, return_response: true });
      PebsVerbund.listen.set(k, { ...PebsVerbund.listen.get(k), r: (w && w.response) || { buchungen: [], anzahl: 0 }, fehler: "" });
    } catch (x) {
      PebsVerbund.listen.set(k, { ...PebsVerbund.listen.get(k), fehler: `Buchungen nicht geladen: ${x.message || x}` });
    }
    PebsVerbund.zeichnen(k);
  }

  // Treffer aus den Kontoauszügen: statt „Öffnen“ die Buchung bzw. die Zahlungen des Vertrags gleich dort
  static buchTreffer(t) {
    const q = new URLSearchParams(String(t.link?.pfad || "").split("?")[1] || "");
    const suche = q.get("pebs_suche"), vertrag = q.get("pebs_vertrag");
    const karte = PebsVerbund.karteZuletzt || [...PebsVerbund.karten][0];
    if ((!suche && !vertrag) || !/kontoausz/i.test(t.domain || "") && !vertrag) return "";
    return PebsVerbund.buchungen(karte, `treffer:${suche || vertrag}`, suche ? { suche } : { vertraege: [vertrag] }, suche ? "diese Buchung ganz" : "alle Zahlungen dieses Vertrags");
  }

  static voll(k) {
    const esc = PebsVerbund.esc;
    const r = PebsVerbund.cache.get(k);
    const v = r && r.voll;
    if (!v) return `<div class="pebs-vb-klein">${r && r.vollFehler ? esc(r.vollFehler) : "Wird geladen …"}</div>`;
    const gruppen = v.gruppen || [];
    if (!gruppen.length) return `<div class="pebs-vb-klein">Nichts mehr gefunden.</div>`;
    return gruppen.map((g) => `<div class="pebs-vb-gruppe"><div class="pebs-vb-gname">${g.icon ? `<ha-icon icon="${esc(g.icon)}"></ha-icon>` : ""}${esc(g.name || g.domain || "")}</div>`
      + (g.treffer || []).map((t) => {
        const stand = t.status_text ? `<span class="pebs-vb-stand${t.status && t.status !== "offen" ? " zu" : ""}">${esc(t.status_text)}</span>` : "";
        const buch = PebsVerbund.buchTreffer({ ...t, domain: g.domain || t.domain || "" });
        const link = !buch && t.link && t.link.pfad ? `<a href="#" data-pebs-vb-link="${esc(t.link.pfad)}" title="Dort öffnen">Öffnen</a>` : "";
        return `<div class="pebs-vb-treffer"><div class="pebs-vb-titel">${esc(t.titel || "")}${stand}${link}</div>${t.text ? `<div class="pebs-vb-text">${esc(t.text)}</div>` : ""}${buch}</div>`;
      }).join("") + "</div>").join("");
  }

  // Kurzzeilen gesammelt holen: alle Einträge der Karte ohne frische Antwort mit einem Aufruf
  static planen(karte, k) {
    const r = PebsVerbund.cache.get(k);
    if (r && (r.laedt || Date.now() - r.zeit < PebsVerbund.MERKEN_MS)) return;
    PebsVerbund.wartend.add(k);
    PebsVerbund.karteZuletzt = karte;
    clearTimeout(PebsVerbund.uhr);
    PebsVerbund.uhr = setTimeout(() => PebsVerbund.laden(), 80);
  }

  static async laden() {
    const karte = PebsVerbund.karteZuletzt;
    const hass = karte && karte._hass;
    const keys = [...PebsVerbund.wartend].slice(0, 120);
    PebsVerbund.wartend.clear();
    if (!hass || typeof hass.callWS !== "function" || !keys.length) return;
    const liste = keys.map((k) => ({ ref: k, ...PebsVerbund.eintraege.get(k) })).filter((e) => e.herkunft);
    keys.forEach((k) => PebsVerbund.cache.set(k, { ...(PebsVerbund.cache.get(k) || {}), laedt: true, zeit: Date.now() }));
    let antwort = null;
    try {
      const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: liste }, return_response: true });
      antwort = (w && w.response && w.response.eintraege) || {};
    } catch (x) {
      antwort = {};
    }
    keys.forEach((k) => {
      const alt = PebsVerbund.cache.get(k) || {};
      PebsVerbund.cache.set(k, { ...alt, laedt: false, zeit: Date.now(), daten: antwort[k] || { anzahl: 0 }, voll: alt.voll && antwort[k] ? alt.voll : null });
      PebsVerbund.zeichnen(k);
    });
  }

  static async vollLaden(karte, k) {
    const hass = karte && karte._hass;
    const e = PebsVerbund.eintraege.get(k);
    if (!hass || !e) return;
    try {
      const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: [{ ref: k, ...e }], voll: true }, return_response: true });
      const d = w && w.response && w.response.eintraege && w.response.eintraege[k];
      const alt = PebsVerbund.cache.get(k) || {};
      PebsVerbund.cache.set(k, { ...alt, daten: d || alt.daten, voll: d || { gruppen: [] }, vollFehler: "", zeit: Date.now() });
    } catch (x) {
      const alt = PebsVerbund.cache.get(k) || {};
      PebsVerbund.cache.set(k, { ...alt, vollFehler: `Nicht geladen: ${x.message || x}` });
    }
    PebsVerbund.zeichnen(k);
  }

  // nur die eigene Zeile neu zeichnen – in allen Karten, die sie zeigen
  static zeichnen(k) {
    for (const karte of PebsVerbund.karten) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") continue;
      w.querySelectorAll(`[data-pebs-vb="${k}"]`).forEach((el) => { el.innerHTML = PebsVerbund.listen.has(k) ? PebsVerbund.buchZeile(k) : PebsVerbund.zeile(k); });
    }
  }

  static binden(karte) {
    PebsVerbund.karten.add(karte);
    const w = karte.shadowRoot;
    if (!w || typeof w.addEventListener !== "function") return;
    if (!w.__pebsVbBlatt) {
      try {
        w.__pebsVbBlatt = new CSSStyleSheet();
        w.__pebsVbBlatt.replaceSync(PebsVerbund.STIL);
      } catch (x) {
        w.__pebsVbBlatt = "ohne";
      }
    }
    if (w.__pebsVbBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsVbBlatt)) {
      try {
        w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsVbBlatt];
      } catch (x) {
        /* ohne eigenen Stil */
      }
    }
    if (w.__pebsVbAn) return;
    w.__pebsVbAn = true;
    const handeln = (ev) => {
      const t = ev.target && ev.target.closest ? ev.target : null;
      if (!t) return;
      const link = t.closest("[data-pebs-vb-link]");
      const mehr = t.closest("[data-pebs-vb-mehr]");
      const auf = link || mehr ? null : t.closest("[data-pebs-vb-auf]");
      if (!link && !auf && !mehr) return;
      if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault();
      ev.stopPropagation();
      if (link) {
        PebsVerbund.navigieren(link.dataset.pebsVbLink);
        return;
      }
      if (mehr) {
        const e = PebsVerbund.listen.get(mehr.dataset.pebsVbMehr);
        if (e) e.zeigen += 50;
        PebsVerbund.buchLaden(karte, mehr.dataset.pebsVbMehr);
        return;
      }
      const k = auf.dataset.pebsVbAuf;
      if (PebsVerbund.offen.has(k)) PebsVerbund.offen.delete(k);
      else {
        PebsVerbund.offen.add(k);
        const r = PebsVerbund.cache.get(k);
        if (PebsVerbund.listen.has(k)) PebsVerbund.buchLaden(karte, k);
        else if (!r || !r.voll) PebsVerbund.vollLaden(karte, k);
      }
      PebsVerbund.zeichnen(k);
    };
    w.addEventListener("click", handeln, true);
    w.addEventListener("keydown", handeln, true);
  }

  static navigieren(pfad) {
    if (!pfad) return;
    window.history.pushState(null, "", pfad);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  // nach einer eigenen Antwort (Erledigt, Ignorieren …): Kurzzeilen neu holen
  static vergessen() {
    PebsVerbund.cache.clear();
  }

  static esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
}
PebsVerbund.MERKEN_MS = 120000;
PebsVerbund.eintraege = new Map(); // Schlüssel → { herkunft, id, schluessel, bezuege }
PebsVerbund.cache = new Map(); // Schlüssel → { zeit, laedt, daten, voll, vollFehler }
PebsVerbund.listen = new Map(); // Buchungen an Ort und Stelle: Schlüssel → { filter, text, zeigen, r, fehler }
PebsVerbund.offen = new Set();
PebsVerbund.wartend = new Set();
PebsVerbund.karten = new Set();
PebsVerbund.karteZuletzt = null;
PebsVerbund.uhr = null;
PebsVerbund.STIL = `.pebs-vb { margin:6px 0 0; font-size:.85rem; line-height:1.35; }
  .pebs-vb:empty { display:none; }
  .pebs-vb .pebs-vb-kopf { min-height:34px; box-sizing:border-box; }
  .pebs-vb .pebs-vb-buchung { padding:5px 0; border-bottom:1px solid var(--divider-color, #ddd); overflow-wrap:anywhere; color:var(--primary-text-color, #212121); }
  .pebs-vb .pebs-vb-btitel { display:flex; justify-content:space-between; gap:10px; }
  .pebs-vb .pebs-vb-btitel .minus, .pebs-vb .minus { color:var(--error-color, #db4437); } .pebs-vb .plus { color:var(--success-color, #43a047); }
  .pebs-vb .pebs-vb-zweck { color:var(--info-color, #039be5); font-weight:500; }
  .pebs-vb .pebs-vb-mehr { font:inherit; font-size:.8rem; border:1px solid var(--divider-color, #ddd); border-radius:14px; padding:4px 10px; cursor:pointer;
    background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
  .pebs-vb .pebs-vb-kopf { display:flex; align-items:center; gap:6px; padding:5px 8px; border-radius:8px; cursor:pointer;
    border:1px dashed var(--divider-color, #ddd); color:var(--secondary-text-color, #727272); -webkit-user-select:none; user-select:none; }
  .pebs-vb .pebs-vb-kopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .06); }
  .pebs-vb .pebs-vb-kopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
  .pebs-vb .pebs-vb-kopf b { color:var(--primary-text-color, #212121); font-weight:600; }
  .pebs-vb .pebs-vb-kopf > span { flex:1; min-width:0; overflow-wrap:anywhere; }
  .pebs-vb ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:1px 0 0; }
  .pebs-vb .pebs-vb-kopf > ha-icon:first-child { color:var(--primary-color, #03a9f4); }
  .pebs-vb .pebs-vb-erledigt { display:flex; align-items:center; gap:6px; margin:4px 2px 0; color:var(--success-color, #43a047); font-size:.82rem; }
  .pebs-vb .pebs-vb-inhalt { margin:4px 0 0 10px; padding-left:10px; border-left:2px solid var(--divider-color, #ddd); display:flex; flex-direction:column; gap:8px; }
  .pebs-vb .pebs-vb-gname { display:flex; align-items:center; gap:5px; font-weight:600; font-size:.8rem; color:var(--secondary-text-color, #727272);
    text-transform:none; margin-bottom:2px; }
  .pebs-vb .pebs-vb-treffer { padding:3px 0; }
  .pebs-vb .pebs-vb-titel { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px; color:var(--primary-text-color, #212121); overflow-wrap:anywhere; }
  .pebs-vb .pebs-vb-titel a { color:var(--primary-color, #03a9f4); text-decoration:none; font-size:.8rem; cursor:pointer; }
  .pebs-vb .pebs-vb-text { font-size:.8rem; color:var(--secondary-text-color, #727272); white-space:pre-line; overflow-wrap:anywhere; }
  .pebs-vb .pebs-vb-stand { font-size:.72rem; padding:0 6px; border-radius:8px; border:1px solid var(--warning-color, #ffa600); color:var(--warning-color, #ffa600); }
  .pebs-vb .pebs-vb-stand.zu { border-color:var(--success-color, #43a047); color:var(--success-color, #43a047); }
  .pebs-vb .pebs-vb-klein { font-size:.8rem; color:var(--secondary-text-color, #727272); }
  @media print { .pebs-vb { display:none !important; } }`;
// ------------------------------------------------------------------ Ende „Verbund“

// ------------------------------------------------------------------ Auf- und Zuklappen (gleich in allen peBs-Karten)
// Jeder aufklappbare Bereich (<details>) zeigt rechts in seiner Überschrift einen Doppelpfeil als Markierung: nach unten =
// lässt sich aufklappen, nach oben = ist offen. Die ganze Zeile der Überschrift reagiert auf Tipp und Klick, ein Tipp auf
// eine offene Überschrift klappt den Bereich wieder zu. Ist ein Bereich offen, steht an seinem Ende die Zeile „Zuklappen“
// mit Doppelpfeil nach oben – auch sie reagiert auf ganzer Breite. Danach rollt die Überschrift wieder ins Bild, falls sie
// nach oben hinausgeschoben war. Am Aufbau der Karte ändert sich nichts: Pfeil und Zeile unten sind reine Gestaltung
// (::after), der Tipp auf die Zeile unten wird an der Wurzel abgefangen; die Karte erfährt das Zuklappen wie gewohnt über
// „toggle“. Ausnehmen: <details data-pebs-klapp="aus"> (z. B. Menüs, die nur wie ein Aufklapp-Bereich gebaut sind).
// Bereiche mit eigenem Verfahren (die Karte merkt sich selbst, was offen ist, und zeichnet neu; ab 02.01.2027): In die Zeile
// oben kommt ${PebsKlappen.kopf(offen)} – Doppelpfeil rechts, mit kopf(offen, true) steht davor „aufklappen“ bzw.
// „zuklappen“, mit kopf(offen, false, true) sitzt der Pfeil oben (der aufgeklappte Inhalt steckt in derselben Zeile). Ans
// Ende des offenen Bereichs kommt ${PebsKlappen.fuss(`data-aktion="…"`)} mit genau den data-Angaben der Zeile oben: eine
// Zeile über die ganze Breite, die dasselbe auslöst; danach rollt die Zeile oben wieder ins Bild. Ein kleiner Knopf oder Link,
// der darunter etwas aufklappt, bekommt ${PebsKlappen.kopfKlein(offen)}: kleiner Doppelpfeil hinter dem Text.
// Einbinden: PebsKlappen.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
class PebsKlappen {
  static anbinden(wurzel) {
    if (!wurzel) return null;
    let k = PebsKlappen.gebunden.get(wurzel);
    if (!k) {
      k = new PebsKlappen(wurzel);
      PebsKlappen.gebunden.set(wurzel, k);
    }
    return k;
  }

  constructor(wurzel) {
    this.wurzel = wurzel;
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(PebsKlappen.stil());
      wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
    } catch (e) {
      return; // ältere Browser oder Tests ohne echtes DOM: ohne Pfeil und ohne Zeile unten
    }
    if (typeof wurzel.addEventListener !== "function") return;
    wurzel.addEventListener("click", (e) => this.klick(e));
    wurzel.addEventListener("click", (e) => this.fussKlick(e), true);
    wurzel.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || (e.key !== "Enter" && e.key !== " ") || !e.target?.classList?.contains("pebs-klapp-fuss")) return;
      e.preventDefault();
      e.target.click();
    });
  }

  // Angaben für die Zeile oben eines Bereichs mit eigenem Verfahren
  static kopf(auf, wort = false, innen = false) {
    return ` data-pebs-kopf="${auf ? "auf" : "zu"}"${wort ? " data-pebs-wort" : ""}${innen ? " data-pebs-innen" : ""}`;
  }

  // kleiner Doppelpfeil hinter einem Knopf oder Link, der darunter etwas aufklappt
  static kopfKlein(auf) {
    return ` data-pebs-auf="${auf ? "auf" : "zu"}"`;
  }

  // Zeile „Zuklappen“ unten; angaben = dieselben data-Angaben wie in der Zeile oben
  static fuss(angaben, text = "Zuklappen") {
    return `<div class="pebs-klapp-fuss" role="button" tabindex="0" ${angaben}>${text}</div>`;
  }

  // Tipp auf „Zuklappen“ unten: Die Karte klappt selbst zu (gleiche data-Angaben) – hier rollt nur die Zeile oben ins Bild
  fussKlick(e) {
    const f = e.target?.closest?.(".pebs-klapp-fuss");
    if (!f || typeof requestAnimationFrame !== "function") return;
    const daten = [...f.attributes].filter((a) => a.name.startsWith("data-") && !/^data-pebs-(kopf|auf|wort|innen|weiter)$/.test(a.name));
    if (!daten.length) return;
    const passt = (el) => daten.every((a) => el.getAttribute(a.name) === a.value);
    const wahl = daten.map((a) => `[${a.name}]`).join("");
    const zeigen = (rest) => {
      const kopf = [...this.wurzel.querySelectorAll(`[data-pebs-kopf]${wahl}, [data-pebs-auf]${wahl}`)].find(passt);
      if (kopf && (kopf.getAttribute("data-pebs-kopf") || kopf.getAttribute("data-pebs-auf")) === "zu") {
        if (typeof PebsPosition !== "undefined" && PebsPosition.zeigen) return PebsPosition.zeigen(kopf);
        const r = kopf.getBoundingClientRect();
        const hoehe = window.innerHeight || document.documentElement.clientHeight;
        if (r.top < 64 || r.top > hoehe - 40) kopf.scrollIntoView({ block: "center", behavior: "auto" });
      } else if (rest) setTimeout(() => zeigen(rest - 1), 120);
    };
    requestAnimationFrame(() => requestAnimationFrame(() => zeigen(5)));
  }

  // Ein Klick, der den Bereich selbst trifft (nicht seinen Inhalt), und zwar in der Zeile ganz unten
  klick(e) {
    const d = e.target;
    if (!d || d.localName !== "details" || !d.open || d.getAttribute("data-pebs-klapp") === "aus") return;
    if (!PebsKlappen.inZeileUnten(d, e.clientY)) return;
    e.preventDefault();
    d.open = false;
    const kopf = d.querySelector(":scope > summary") || d;
    const zeigen = () => {
      const r = kopf.getBoundingClientRect();
      const hoehe = window.innerHeight || document.documentElement.clientHeight;
      if (r.top < 64 || r.bottom > hoehe) kopf.scrollIntoView({ block: "center", behavior: "auto" });
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(zeigen);
    else zeigen();
  }

  static inZeileUnten(d, y) {
    const r = d.getBoundingClientRect();
    let hoehe = 40, rand = 0;
    try {
      const zeile = getComputedStyle(d, "::after"), eigen = getComputedStyle(d);
      const px = (v) => parseFloat(v) || 0;
      hoehe = (px(zeile.height) || 20) + px(zeile.paddingTop) + px(zeile.paddingBottom) + px(zeile.borderTopWidth);
      rand = px(eigen.paddingBottom) + px(eigen.borderBottomWidth);
    } catch (e) {
      /* dann mit den üblichen Maßen */
    }
    return y >= r.bottom - rand - hoehe - 1 && y <= r.bottom;
  }

  static pfeil(pfad) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#8a8a8a" d="${pfad}"/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }

  static stil() {
    const K = `details:not([data-pebs-klapp="aus"])`;
    const runter = PebsKlappen.pfeil("M16.59,5.59L18,7L12,13L6,7L7.41,5.59L12,10.17L16.59,5.59M16.59,11.59L18,13L12,19L6,13L7.41,11.59L12,16.17L16.59,11.59Z");
    const hoch = PebsKlappen.pfeil("M7.41,18.41L6,17L12,11L18,17L16.59,18.41L12,13.83L7.41,18.41M7.41,12.41L6,11L12,5L18,11L16.59,12.41L12,7.83L7.41,12.41Z");
    return `
      ${K} > summary { cursor: pointer; list-style: none; position: relative; box-sizing: border-box; padding-right: 30px;
        min-height: 28px; -webkit-tap-highlight-color: transparent; }
      ${K} > summary::-webkit-details-marker { display: none; }
      ${K} > summary::marker { content: ""; }
      ${K} > summary::after { content: ""; position: absolute; right: 4px; top: 50%; width: 22px; height: 22px;
        margin: -11px 0 0; padding: 0; border: 0; transform: none; background: ${runter} center / 22px 22px no-repeat; }
      ${K}[open] > summary::after { background-image: ${hoch}; }
      ${K}[open]::after { content: "Zuklappen"; display: block; box-sizing: content-box; height: 20px; line-height: 20px;
        margin: 8px 0 0; padding: 10px 30px 10px 4px; border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
        color: var(--secondary-text-color, #727272); font-size: 13px; font-weight: 400; text-align: left; cursor: pointer;
        background: ${hoch} right 4px center / 22px 22px no-repeat; -webkit-tap-highlight-color: transparent; }
      [data-pebs-kopf] { position: relative; box-sizing: border-box; cursor: pointer; padding-right: 34px !important;
        -webkit-tap-highlight-color: transparent; }
      [data-pebs-kopf][data-pebs-innen] { padding-right: 0 !important; }
      [data-pebs-kopf]::after { content: ""; position: absolute; right: 6px; top: 50%; width: 22px; height: 22px; margin: -11px 0 0;
        padding: 0; border: 0; transform: none; background: #8a8a8a; pointer-events: none;
        -webkit-mask: ${runter} center / 22px 22px no-repeat; mask: ${runter} center / 22px 22px no-repeat; }
      [data-pebs-kopf="auf"]::after { -webkit-mask-image: ${hoch}; mask-image: ${hoch}; }
      [data-pebs-kopf][data-pebs-innen]::after { top: 10px; margin: 0; }
      [data-pebs-kopf][data-pebs-wort] { padding-right: 112px !important; }
      [data-pebs-kopf][data-pebs-wort]::before { content: "aufklappen"; position: absolute; right: 31px; top: 50%; height: 20px;
        margin: -10px 0 0; line-height: 20px; font-size: 12px; font-weight: 600; color: var(--primary-color, #03a9f4);
        white-space: nowrap; pointer-events: none; }
      [data-pebs-kopf="auf"][data-pebs-wort]::before { content: "zuklappen"; }
      [data-pebs-kopf][data-pebs-wort]::after { background: var(--primary-color, #03a9f4); }
      [data-pebs-auf]::after { content: ""; display: inline-block; flex: none; width: 16px; height: 16px; margin: 0 -2px 0 4px; padding: 0;
        border: 0; vertical-align: -3px; background: currentColor; -webkit-mask: ${runter} center / 16px 16px no-repeat;
        mask: ${runter} center / 16px 16px no-repeat; }
      [data-pebs-auf="auf"]::after { -webkit-mask-image: ${hoch}; mask-image: ${hoch}; }
      :is(.kpi, .kachel)[data-pebs-auf] { position: relative; }
      :is(.kpi, .kachel)[data-pebs-auf]::after { position: absolute; top: 7px; right: 8px; margin: 0; background: #8a8a8a; }
      .pebs-klapp-fuss { display: block; box-sizing: border-box; width: 100%; margin: 8px 0 2px; padding: 8px 34px 8px 10px;
        min-height: 36px; line-height: 20px; border: 0; border-radius: 8px; font-size: 13px; font-weight: 600; text-align: left;
        color: var(--secondary-text-color, #727272); cursor: pointer; user-select: none; -webkit-user-select: none;
        background: ${hoch} right 6px center / 22px 22px no-repeat rgba(127, 127, 127, 0.14);
        -webkit-tap-highlight-color: transparent; }
      @media (max-width: 480px) {
        [data-pebs-kopf][data-pebs-wort] { padding-right: 34px !important; }
        [data-pebs-kopf][data-pebs-wort]::before { display: none; }
      }
    `;
  }
}
PebsKlappen.gebunden = new WeakMap();
// ------------------------------------------------------------------ Ende „Auf- und Zuklappen“

// ------------------------------------------------------------------ An Ort und Stelle aufklappen (gleich in allen peBs-Karten)
// Was früher in einen anderen Reiter oder eine andere Karte sprang, öffnet sich direkt unter der angetippten Stelle (Regel vom
// 02.01.2027: „so wenig wie möglich rumspringen“, springen darf nur der Weg in den Persönlichen Berater). Ein zweiter Tipp oder
// „Zuklappen“ unten schließt wieder. Karte:
// - PebsEinblenden.fuer(this) gibt die Instanz der Karte; im Konstruktor einmal .orte = "…" setzen (Selektoren, hinter deren
//   nächstem Vorfahren des Auslösers der Bereich stehen soll) und .aktionen = (el) => true/false (wer bekommt den Doppelpfeil).
// - Beim Antippen: .umschalten(el, () => html, laden) – html wird bei jedem Zeichnen neu geholt; laden (freiwillig, async) läuft
//   einmal beim Öffnen, danach wird gezeichnet.
// - Nach jedem Zeichnen der Karte, vor dem Anbinden der Klicks: .zeichnen(). Beim Wechsel des Reiters: .leeren().
// Der Auslöser wird an seinen data-Angaben und seiner Nummer unter gleichen wiedererkannt, in Bereichen mit dem äußeren.
class PebsEinblenden {
  static fuer(karte) {
    let e = PebsEinblenden.alle.get(karte);
    if (!e) {
      e = new PebsEinblenden(karte);
      PebsEinblenden.alle.set(karte, e);
    }
    return e;
  }

  constructor(karte) {
    this.karte = karte;
    this.offen = new Map();
    this.nr = 0;
    this.orte = ".knoepfe, .links, .chips, li, .klein, p";
    this.aktionen = null;
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(`.pebs-ein { margin: 6px 0 10px; padding: 8px 10px; border: 2px solid var(--primary-color, #03a9f4); border-radius: 10px;
          background: var(--card-background-color, #fff); color: var(--primary-text-color, #212121); cursor: default; grid-column: 1 / -1; min-width: 0;
          box-sizing: border-box; text-align: left; }
        .pebs-ein .pebs-ein { border-width: 1px; } tr.pebs-ein-zeile > td { padding: 0 !important; }`);
      const w = karte.shadowRoot;
      w.adoptedStyleSheets = [...(w.adoptedStyleSheets || []), blatt];
    } catch (e) {
      /* ohne eigenen Stil (Tests ohne echtes DOM) */
    }
  }

  static daten(el) {
    return [...el.attributes].filter((a) => a.name.startsWith("data-") && !a.name.startsWith("data-pebs")).map((a) => [a.name, a.value]);
  }

  static merkmal(el) {
    return PebsEinblenden.daten(el).map((x) => x.join("=")).join("\n");
  }

  gleiche(innen, merkmal) {
    const w = innen || this.karte.shadowRoot;
    return [...w.querySelectorAll("[data-aktion], [data-a]")].filter((x) => !x.classList.contains("pebs-klapp-fuss") && (x.closest(".pebs-ein") || null) === (innen || null) && PebsEinblenden.merkmal(x) === merkmal);
  }

  neuZeichnen() {
    const k = this.karte;
    const f = k._darstellen || k._render || k._zeichnen;
    if (f) f.call(k);
  }

  zu(nr) {
    const weg = new Set([nr]);
    for (const [k, e] of this.offen) if (weg.has(e.innen)) weg.add(k);
    weg.forEach((k) => this.offen.delete(k));
  }

  leeren() {
    this.offen.clear();
  }

  umschalten(el, inhalt, laden = null) {
    const innen = el.closest(".pebs-ein");
    const in_ = innen ? Number(innen.getAttribute("data-pebs-ein")) : 0;
    if (innen && el.classList.contains("pebs-klapp-fuss")) {
      this.zu(in_);
      this.neuZeichnen();
      return;
    }
    const merkmal = PebsEinblenden.merkmal(el);
    const n = Math.max(0, this.gleiche(innen, merkmal).indexOf(el));
    const da = [...this.offen].find(([, e]) => e.innen === in_ && e.merkmal === merkmal && e.n === n);
    if (da) {
      this.zu(da[0]);
      this.neuZeichnen();
      return;
    }
    this.nr += 1;
    const nr = this.nr;
    this.offen.set(nr, { innen: in_, merkmal, n, inhalt, daten: PebsEinblenden.daten(el) });
    this.neuZeichnen();
    if (typeof PebsPosition !== "undefined") PebsPosition.zeigen(this.karte.shadowRoot.querySelector(`.pebs-ein[data-pebs-ein="${nr}"]`));
    if (laden) Promise.resolve(laden()).then(() => { if (this.offen.has(nr)) this.neuZeichnen(); });
  }

  zeichnen() {
    const w = this.karte.shadowRoot;
    if (!w || typeof w.querySelectorAll !== "function") return;
    w.querySelectorAll(".pebs-ein, tr.pebs-ein-zeile").forEach((x) => x.remove());
    this.marken(w);
    for (const [nr, e] of this.offen) {
      const innen = e.innen ? w.querySelector(`.pebs-ein[data-pebs-ein="${e.innen}"]`) : null;
      if (e.innen && !innen) continue;
      const el = this.gleiche(innen, e.merkmal)[e.n];
      if (!el) continue;
      for (const a of ["data-pebs-kopf", "data-pebs-auf"]) if (el.hasAttribute(a)) el.setAttribute(a, "auf");
      el.setAttribute("aria-expanded", "true");
      let html = "";
      try {
        html = e.inhalt();
      } catch (x) {
        html = `<div>Nicht darstellbar: ${String(x.message || x).replace(/[<&]/g, "")}</div>`;
      }
      const angaben = e.daten.map(([a, v]) => `${a}="${String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}"`).join(" ");
      const kasten = `<div class="pebs-ein" data-pebs-ein="${nr}">${html}${PebsKlappen.fuss(angaben)}</div>`;
      const zeile = el.closest("tr");
      if (zeile) zeile.insertAdjacentHTML("afterend", `<tr class="pebs-ein-zeile"><td colspan="${zeile.children.length}">${kasten}</td></tr>`);
      else (el.hasAttribute("data-pebs-kopf") ? el : el.closest(this.orte) || el).insertAdjacentHTML("afterend", kasten);
      this.marken(w.querySelector(`.pebs-ein[data-pebs-ein="${nr}"]`));
    }
  }

  marken(ort) {
    if (!this.aktionen || !ort) return;
    for (const el of ort.querySelectorAll("[data-aktion], [data-a]")) {
      if (el.classList.contains("pebs-klapp-fuss") || el.hasAttribute("data-pebs-kopf") || el.hasAttribute("data-pebs-auf") || !this.aktionen(el)) continue;
      el.setAttribute("data-pebs-auf", "zu");
      el.setAttribute("aria-expanded", "false");
    }
  }
}
PebsEinblenden.alle = new WeakMap();
// ------------------------------------------------------------------ Ende „An Ort und Stelle aufklappen“

// ------------------------------------------------------------------ Fragezeichen und Zahnrad (gleich in allen peBs-Karten)
// Über der Karte steht rechts außen eine schmale Zeile mit zwei Zeichen: Fragezeichen = Erklärungen (grün umrandet),
// Zahnrad = Einstellungen (blau umrandet). Nur die Zeichen öffnen (nicht die Zeile, kein Pfeil nach unten); der Bereich
// geht direkt darunter auf und schiebt die Karte nach unten. Oben und unten hat er je eine Zeile in der Rahmenfarbe mit
// Pfeil nach oben, die auf ganzer Breite schließt. Die Erklärungen sind nach Abschnitten gegliedert (Balken über die
// ganze Breite): „Zu den Einstellungen“ (nur solange sie offen sind), „Zum Reiter …“ (nur der gerade offene), „Allgemein“.
// Muster: peBs FRITZ!Box-Infos 1.14.0 (Wünsche des Nutzers vom 30.12.2026); Stand des Bausteins: 30.12.2026.
//
// Einbinden (Karten, die alles neu zeichnen – shadowRoot.innerHTML = …):
//   direkt nach dem Zeichnen, vor dem Anbinden der Klicks:
//     PebsLeiste.zeichnen(this, { hilfe: () => [[titel, html], …], einst: () => html, geaendert: bool, neu: () => this._render() });
//   hilfe  – Abschnitte der Erklärungen; leere fallen weg. Fehlt hilfe, gibt es kein Fragezeichen.
//   einst  – eigene Einstellungen der Karte als HTML (wird in den blauen Bereich gesetzt). Fehlt einst, zeigt die Karte
//            das Zahnrad nur, wenn „peBs Menü-Zahlen“ Schalter für sie hat (es fragt dann pebsEinstellungenPlatz() ab).
//   einstHilfe – Erklärung zu den Einstellungen (HTML), steht bei offenen Einstellungen als erster Abschnitt.
//   geaendert – oranger Punkt am Zahnrad (nicht gespeicherte Änderungen).
//   schonen – true: Erklärungen und Einstellungen nur bei Änderung neu setzen, die Einstellungen nie, während darin
//            getippt wird (für Karten, die nur Teile neu zeichnen und ihre Klicks an der Wurzel abfangen).
//   neu    – zeichnet die Karte neu, wenn ein Bereich auf- oder zugeht. Fehlt neu (Karten, die ihr Gerüst nur einmal bauen),
//            zeichnet nur der Baustein seine Zeile und Bereiche neu.
//   In der Karte außerdem: pebsEinstellungenPlatz() { return PebsLeiste.platz(this); }
// Der Baustein hält seine Zeile und die beiden Bereiche in einem eigenen Knoten und setzt ihn nach jedem Zeichnen wieder
// an den Anfang – so überleben die Schalter von „peBs Menü-Zahlen“ das Neuzeichnen. Offen/zu merkt er sich selbst:
// PebsLeiste.offen(karte, "einst" | "hilfe") und PebsLeiste.oeffnen(karte, name, auf = true, zeichnen = true).
class PebsLeiste {
  static stand(karte) {
    return (karte._pl ||= { hilfe: false, einst: false, mz: 0, knoten: null, opt: {}, gebunden: false });
  }

  static offen(karte, name) { return !!PebsLeiste.stand(karte)[name === "hilfe" ? "hilfe" : "einst"]; }

  static oeffnen(karte, name, auf = true, zeichnen = true) {
    const p = PebsLeiste.stand(karte), n = name === "hilfe" ? "hilfe" : "einst";
    if (p[n] === !!auf) return;
    p[n] = !!auf;
    if (!zeichnen) return;
    if (typeof p.opt.neu === "function") p.opt.neu(); else PebsLeiste.zeichnen(karte, p.opt); // ohne „neu“ zeichnet nur der Baustein neu
  }

  // Für „peBs Menü-Zahlen“ (ab 2.14.0): Platz für seine Schalter, solange die Einstellungen offen sind
  static platz(karte) {
    const p = PebsLeiste.stand(karte), neu = !PebsLeiste.mzDa(p);
    p.mz = Date.now();
    if (neu && p.knoten) PebsLeiste.leiste(karte); // jetzt ist bekannt, dass es Schalter gibt: Zahnrad zeigen
    return p.einst && p.knoten ? p.knoten.querySelector("#pl-mz") : null;
  }

  static mzDa(p) { return Date.now() - p.mz < 20000; }

  static esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  static bauen(karte) {
    const p = PebsLeiste.stand(karte);
    if (p.knoten) return p.knoten;
    const k = p.knoten = document.createElement("div");
    k.id = "pl";
    const zu = (name, icon, text) => `<div id="pl-${name}" class="pl pl-${name}" hidden><button type="button" class="pl-zu" data-pl="${name}-zu" title="${text} schließen"><ha-icon icon="${icon}"></ha-icon><span>${text}</span><i class="pl-version"></i><b>▴</b></button><div id="pl-${name}-inhalt" class="pl-inhalt"></div>${name === "einst" ? `<div id="pl-mz" class="pl-inhalt pl-mz"></div>` : ""}<button type="button" class="pl-zu unten" data-pl="${name}-zu" data-unten="1" title="${text} schließen"><b>▴</b>${text} schließen</button></div>`;
    k.innerHTML = `<style>${PebsLeiste.stil()}</style><div id="pl-leiste"></div>${zu("hilfe", "mdi:help-circle-outline", "Erklärungen")}${zu("einst", "mdi:cog-outline", "Einstellungen")}`;
    return k;
  }

  static binden(karte) {
    const p = PebsLeiste.stand(karte), w = karte.shadowRoot;
    if (p.gebunden || !w || typeof w.addEventListener !== "function") return;
    p.gebunden = true;
    w.addEventListener("click", (ev) => {
      const el = (ev.composedPath?.() || []).find((x) => x?.dataset?.pl);
      if (!el || !p.knoten?.contains(el)) return;
      ev.stopPropagation();
      const a = el.dataset.pl;
      if (a === "hilfe") PebsLeiste.oeffnen(karte, "hilfe", !p.hilfe);
      else if (a === "einst") PebsLeiste.oeffnen(karte, "einst", !p.einst);
      else if (a === "hilfe-zu" || a === "einst-zu") {
        PebsLeiste.oeffnen(karte, a.startsWith("hilfe") ? "hilfe" : "einst", false);
        // unten geschlossen: die Zeile mit den Zeichen wieder ins Bild holen (nur so weit wie nötig)
        if (el.dataset.unten) {
          const z = p.knoten.querySelector("#pl-leiste");
          if (typeof PebsPosition !== "undefined" && PebsPosition.zeigen) PebsPosition.zeigen(z);
        }
      }
    }, true);
  }

  static leiste(karte) {
    const p = PebsLeiste.stand(karte), o = p.opt, ziel = p.knoten.querySelector("#pl-leiste");
    const mitHilfe = typeof o.hilfe === "function", mitEinst = typeof o.einst === "function" || PebsLeiste.mzDa(p);
    if (!mitEinst && p.einst) p.einst = false;
    const html = !mitHilfe && !mitEinst ? "" : `<div class="pl-leiste">${mitHilfe ? `<button type="button" class="pl-knopf pl-k-hilfe${p.hilfe ? " an" : ""}" data-pl="hilfe" aria-expanded="${p.hilfe}" aria-label="Erklärungen" title="Erklärungen zu dem, was gerade offen ist"><ha-icon icon="mdi:help-circle-outline"></ha-icon></button>` : ""}${mitEinst ? `<button type="button" class="pl-knopf pl-k-einst${p.einst ? " an" : ""}" data-pl="einst" aria-expanded="${p.einst}" aria-label="Einstellungen" title="Einstellungen${o.geaendert ? " – nicht gespeicherte Änderungen" : ""}"><ha-icon icon="mdi:cog-outline"></ha-icon>${o.geaendert ? `<span class="pl-punkt">•</span>` : ""}</button>` : ""}</div>`;
    if (p.leisteHtml !== html) { ziel.innerHTML = html; p.leisteHtml = html; }
  }

  static zeichnen(karte, opt = {}) {
    const w = karte.shadowRoot;
    if (!w || typeof document === "undefined" || typeof w.insertBefore !== "function") return; // Tests ohne echtes DOM: ohne Zeile
    const p = PebsLeiste.stand(karte);
    p.opt = opt;
    const k = PebsLeiste.bauen(karte);
    PebsLeiste.binden(karte);
    if (w.firstChild !== k) w.insertBefore(k, w.firstChild);
    // Versionsnummer der Karte rechts in der Kopfzeile beider Bereiche (opt.version), statt unten in den Erklärungen
    k.querySelectorAll(".pl-version").forEach((v) => { const nr = opt.version || karte.pebsVersion; const s = nr ? `Version ${nr}` : ""; if (v.textContent !== s) v.textContent = s; });
    PebsLeiste.leiste(karte);
    const teil = (titel, html) => (html ? `<div class="pl-teil"><div class="pl-titel">${titel}</div>${html}</div>` : "");
    const hilfe = k.querySelector("#pl-hilfe"), einst = k.querySelector("#pl-einst");
    // zuerst die Einstellungen: Ihre Erklärung („Zu den Einstellungen“) kann dabei erst entstehen
    einst.hidden = !p.einst;
    const eigen = p.einst && typeof opt.einst === "function" ? opt.einst() || "" : "";
    const ziel = k.querySelector("#pl-einst-inhalt");
    // schonen: Bereich nur bei Änderung neu setzen und nie, während darin getippt wird (Karten, die nur Teile neu zeichnen)
    const aktiv = w.activeElement, tippt = opt.schonen && aktiv && ziel.contains(aktiv) && /^(INPUT|TEXTAREA|SELECT)$/.test(aktiv.tagName);
    if (!(opt.schonen && (tippt || p.einstHtml === eigen))) { ziel.innerHTML = eigen; p.einstHtml = eigen; }
    ziel.hidden = !eigen;
    const hilfeAuf = p.hilfe && typeof opt.hilfe === "function";
    hilfe.hidden = !hilfeAuf;
    const hilfeHtml = hilfeAuf
      ? (p.einst && opt.einstHilfe ? teil("Zu den Einstellungen", typeof opt.einstHilfe === "function" ? opt.einstHilfe() : opt.einstHilfe) : "")
        + (opt.hilfe() || []).filter(Boolean).map(([t, h]) => teil(t, h)).join("")
      : "";
    // schonen: Aufgeklapptes bleibt offen, solange sich der Text nicht ändert
    if (!(opt.schonen && p.hilfeHtml === hilfeHtml)) { k.querySelector("#pl-hilfe-inhalt").innerHTML = hilfeHtml; p.hilfeHtml = hilfeHtml; }
  }

  static stil() {
    const grund = "var(--card-background-color, var(--ha-card-background, #fff))";
    return `
      #pl { display: block; color: var(--primary-text-color); font-size: 14px; }
      .pl-leiste { display: flex; justify-content: flex-end; align-items: center; gap: 2px; min-height: 32px; padding: 0 8px; }
      .pl-knopf { position: relative; flex: none; display: flex; align-items: center; justify-content: center; width: 40px; height: 32px; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--secondary-text-color); cursor: pointer; --mdc-icon-size: 20px; }
      .pl-knopf:hover, .pl-knopf:focus-visible { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); outline: none; }
      .pl-knopf.pl-k-einst.an { color: #1976d2; } .pl-knopf.pl-k-hilfe.an { color: var(--success-color, #43a047); }
      .pl-punkt { position: absolute; top: -2px; right: 4px; font-size: 20px; line-height: 1; color: var(--accent-color, #ff9800); }
      .pl { --pl-farbe: #1976d2; --pl-grund: color-mix(in srgb, var(--primary-text-color) 7%, ${grund}); --pl-kopf: color-mix(in srgb, var(--primary-text-color) 28%, ${grund});
        margin: 0 8px 8px; border: 2px solid var(--pl-farbe); border-radius: 12px; overflow: hidden; background: var(--pl-grund); color: var(--primary-text-color); }
      .pl[hidden], .pl-inhalt[hidden] { display: none; }
      .pl-hilfe { --pl-farbe: var(--success-color, #43a047); --pl-grund: color-mix(in srgb, var(--success-color, #43a047) 9%, ${grund}); --pl-kopf: color-mix(in srgb, var(--success-color, #43a047) 46%, ${grund}); }
      .pl-zu { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 26px; margin: 0; padding: 2px 12px; border: 0; border-radius: 0; background: var(--pl-farbe); font: inherit; font-size: 13px; font-weight: 600; color: #fff; cursor: pointer; text-align: left; --mdc-icon-size: 16px; }
      .pl-zu span { flex: 1; min-width: 0; } .pl-zu .pl-version { flex: none; font-style: normal; font-weight: 400; font-size: 12px; opacity: .9; } .pl-zu b { flex: none; font-size: 13px; padding: 0 6px; }
      .pl-zu.unten { justify-content: center; font-weight: 500; } .pl-zu.unten b { padding: 0 6px 0 0; }
      .pl-inhalt { padding: 6px 12px 8px; } .pl-mz:empty { display: none; } .pl-inhalt:not([hidden]) + .pl-mz { border-top: 1px solid var(--divider-color); }
      .pl-titel { margin: 10px -12px 4px; padding: 6px 12px; background: var(--pl-kopf); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--primary-text-color); }
      .pl-hilfe .pl-inhalt { padding-top: 0; } .pl-hilfe .pl-teil:first-child > .pl-titel { margin-top: 0; }
      .pl-einst #pl-einst-inhalt h3, .pl-einst #pl-einst-inhalt h4 { margin: 14px -12px 8px; padding: 6px 12px; background: var(--pl-kopf); font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
      .pl-einst #pl-einst-inhalt > :first-child > h4:first-child, .pl-einst #pl-einst-inhalt > h4:first-child { margin-top: -6px; }
      /* Einstellungen, die die Karte bisher als eigenen Kasten (.einst) in sich zeigte: ohne dessen Rahmen */
      #pl .pl-einst .einst { border: 0; border-radius: 0; padding: 0; margin: 0; background: none; }
      /* Einstellungen, die die Karte bisher als Fenster (.dialog) zeigte: hier ohne Kasten, Schatten und feste Breite */
      #pl .pl-einst .dialog { position: static; width: auto; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: none; overflow: visible; transform: none; animation: none; }
      /* … oder als Kasten in der Kopfzeile (.panel.settings mit eigener Überschrift .p-title) */
      #pl .pl-einst .panel { max-width: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: none; }
      #pl .pl-einst .panel > .p-title:first-child { display: none; }
      /* Erklärungen als Zeilen – gleich, wie die Karte ihre zugeklappten Erklärungen baut (details.pebs-hilfe, .hilfe, .erkl …) */
      #pl .pl-hilfe details { margin: 0; padding: 0; border: 0; border-radius: 0; background: none; box-shadow: none; }
      #pl .pl-hilfe details + details { border-top: 1px solid color-mix(in srgb, var(--pl-farbe) 18%, transparent); }
      #pl .pl-hilfe details > summary { display: flex; align-items: center; gap: 6px; margin: 0; padding: 8px 0; font-size: 14px; font-weight: 400; color: var(--primary-text-color); cursor: pointer; list-style: none; }
      #pl .pl-hilfe details > summary::-webkit-details-marker { display: none; }
      #pl .pl-hilfe details > summary ha-icon { --mdc-icon-size: 18px; flex: none; color: var(--secondary-text-color); transform: none; }
      #pl .pl-hilfe details > summary .pebs-hilfe-pfeil, #pl .pl-hilfe details > summary .pfeil, #pl .pl-hilfe details > summary ha-icon[icon^="mdi:chevron"] { display: none; }
      #pl .pl-hilfe details > :not(summary) { font-size: 13.5px; line-height: 1.45; color: var(--primary-text-color); }
      #pl .pl-hilfe details ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
      #pl .pl-hilfe details p { margin: 6px 0 0; }
      /* Aufklappbare Zeilen hinterlegt: zugeklappt grau, aufgeklappt oben und unten in der Farbe des Bereichs (hellgrün bzw. hellblau) */
      .pl { --pl-zeile: color-mix(in srgb, var(--primary-text-color) 9%, var(--pl-grund)); --pl-zeile-offen: color-mix(in srgb, var(--pl-farbe) 26%, var(--pl-grund)); }
      #pl .pl details > summary { background-color: var(--pl-zeile); }
      #pl .pl details[open] > summary, #pl .pl details[open]::after { background-color: var(--pl-zeile-offen); }
      #pl .pl details[open]::after { border-top: 0; color: var(--primary-text-color); }
      #pl .pl-hilfe details > summary { margin: 0 -12px; padding: 4px 42px 4px 12px; min-height: 0; }
      #pl .pl-hilfe details > summary::after { right: 12px; }
      #pl .pl-hilfe details[open]::after { margin: 10px -12px 0; padding: 2px 42px 2px 12px; background-position: right 12px center; }
      #pl .pl-einst details[open]::after { padding-top: 2px; padding-bottom: 2px; }
      /* Keine feinen Trennlinien zwischen den Abschnitten der Einstellungen: Die Überschriften-Balken trennen schon */
      #pl .pl-einst #pl-einst-inhalt section { border-top: 0; border-bottom: 0; margin: 0; padding: 0; }
      /* Kein Leerraum vor den Überschriften-Balken: oben direkt unter der Kopfzeile, dazwischen nur 6 px Luft zum Inhalt davor */
      #pl .pl-einst .pl-inhalt { padding-top: 0; }
      #pl .pl-einst #pl-einst-inhalt h3, #pl .pl-einst #pl-einst-inhalt h4 { margin-top: 6px; }
      #pl .pl-einst #pl-einst-inhalt > :first-child > h3:first-child, #pl .pl-einst #pl-einst-inhalt > :first-child > h4:first-child, #pl .pl-einst #pl-einst-inhalt > h3:first-child, #pl .pl-einst #pl-einst-inhalt > h4:first-child { margin-top: 0; }
      #pl .pl-einst #pl-einst-inhalt section > :last-child { margin-bottom: 0; }
      #pl .pl-einst #pl-einst-inhalt hr { display: none; }
      #pl .pl-hilfe details > :not(summary) { margin-top: 8px; }
      @media print { #pl { display: none; } }
    `;
  }
}
// ------------------------------------------------------------------ Ende „Fragezeichen und Zahnrad“

class PebsLogsAuswertungKarte extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    PebsPosition.anbinden(this.shadowRoot);
    this._mk = new PebsMarkieren(this.shadowRoot, { tips: ".tooltip" });
    PebsLeeren.anbinden(this.shadowRoot);
    PebsReiter.anbinden(this.shadowRoot); // Reiterleiste bleibt beim Neuzeichnen, wo sie ist
    PebsAuswahl.anbinden(this.shadowRoot, "select.st-wahl"); // Zustand als helles Feld mit Liste
    PebsAktualisieren.anbinden(this.shadowRoot); // animierter Aktualisieren-Knopf
    PebsKlappen.anbinden(this.shadowRoot);
    PebsEinblenden.fuer(this).aktionen = (el) => el.dataset.aktion === "gehe";
    PebsEinblenden.fuer(this).orte = ".kacheln, .knoepfe, li, .klein";
    this._tab = "hinweise";
    this._bereich = ""; // Reiter Hinweise: nur dieser Bereich
    this._d = null;
    this._fehler = null;
    this._breite = 700;
    this._hBereich = new Set(); // aufgeklappte Bereiche unter den Hinweisen („spaeter“, „erledigt“)
    this._hDetails = new Set(); // Hinweise mit aufgeklappten Beispielen aus dem Log
    this._hSpaeter = null; // { id, tag, vorher } – offenes Formular „Wann soll der Hinweis wiederkommen?“
    this._hZurueck = null; // was „Rückgängig“ in der Meldung zurücksetzt
    this._hWahl = null; // Auswahl mehrerer Hinweise: null = aus, sonst die angehakten Kennungen (ab 1.8.0)
    this._hAlleSicher = false; // Nachfrage „Alle … als erledigt markieren?“ ist offen
    this._hMehrZurueck = null; // [{ id, status, spaeter }] – was „Rückgängig“ nach mehreren zurücksetzt
    this._nAuf = new Set(); // Reiter Neustarts: aufgeklappte Einträge
    this._nNurLangsam = false;
    this._nAnzahl = NEUSTARTS_SEITE;
    this._zHaken = new Map(); // Updates vor dem Neustart: von Hand an- oder abgewählt
    this._aenderung = null;
  }

  static getStubConfig() { return {}; }

  setConfig(config) {
    this._config = config || {};
    if (this._config.tab && TABS.some((t) => t[0] === this._config.tab)) this._tab = this._config.tab;
  }

  getCardSize() { return 12; }

  connectedCallback() {
    if (!this._beobachter) {
      this._beobachter = new ResizeObserver((e) => {
        const b = Math.floor(e[0].contentRect.width);
        if (b > 0 && Math.abs(b - this._breite) > 24) {
          this._breite = b;
          clearTimeout(this._rz);
          this._rz = setTimeout(() => this._render(), 150);
        }
      });
      this._beobachter.observe(this);
    }
    if (this._hass) this._abonnieren();
  }

  disconnectedCallback() {
    if (this._beobachter) { this._beobachter.disconnect(); this._beobachter = null; }
    if (this._abo) { Promise.resolve(this._abo).then((ab) => ab && ab()).catch(() => {}); this._abo = null; }
  }

  // Aktualisieren-Knopf: liest die Integration gerade die Journale (auch nach Zeitplan), dreht er sich
  _akLaeuft(an) {
    const wert = an ? "laeuft" : "";
    this.shadowRoot?.querySelectorAll?.('[data-aktion="aktualisieren"][data-pebs-ak]').forEach((k) => {
      if (k.getAttribute("data-pebs-ak") !== wert) k.setAttribute("data-pebs-ak", wert);
    });
  }

  // Reiter für die Fragen an Claude (Baustein „Weitergeben“ schickt ihn mit)
  pebsReiter() { return this._tab; }

  // ab 1.9.0: Platz für die Schalter von „peBs Menü-Zahlen“ im Einstellungsbereich hinter dem Zahnrad
  pebsEinstellungenPlatz() { return PebsLeiste.platz(this); }
  get pebsVersion() { return VERSION; } // steht rechts in der Kopfzeile des grünen und des blauen Bereichs

  set hass(hass) {
    const erst = !this._hass;
    this._hass = hass;
    if (PebsWeitergeben.claudeNeu(this, hass) && !erst && this._d) this._render();
    this._akLaeuft(hass.states[STATUS_SENSOR]?.state === "holt");
    const dunkel = !!hass.themes?.darkMode;
    if (dunkel !== this._dunkel) { this._dunkel = dunkel; if (this._d) this._render(); }
    if (erst) {
      this._laden();
      this._abonnieren();
    }
  }

  get _farben() { return this._dunkel ? FARBEN.dunkel : FARBEN.hell; }

  async _abonnieren() {
    if (this._abo || !this._hass?.connection?.subscribeMessage) return;
    this._abo = this._hass.connection.subscribeMessage((ev) => {
      // Neue Funde, eine fertige Auswertung oder eine Antwort auf einen Hinweis (auch von einem anderen Gerät)
      if (ev?.zustand === "holt") return;
      if (ev?.aenderung !== this._aenderung) this._ladenBald();
    }, { type: `${DOMAIN}/abonnieren` }).catch(() => null);
  }

  _ladenBald() { clearTimeout(this._lt); this._lt = setTimeout(() => this._laden(), 300); }

  async _laden() {
    if (!this._hass) return;
    if (this._laedt) { this._nochmal = true; return; }
    this._laedt = true;
    try {
      this._d = await this._hass.callWS({ type: `${DOMAIN}/daten` });
      this._aenderung = this._d?.aenderung ?? 0;
      this._fehler = null;
    } catch (err) {
      this._fehler = err?.code === "unauthorized"
        ? "Logs enthalten Adressen und Namen – die Auswertung ist nur für Administratoren sichtbar."
        : (err?.message || String(err));
    }
    this._laedt = false;
    if (this._nochmal) { this._nochmal = false; this._ladenBald(); }
    this._render();
  }

  async _dienst(service, daten) {
    try {
      const r = await this._hass.callWS({ type: "call_service", domain: DOMAIN, service, service_data: daten, return_response: true });
      this._ladenBald();
      return r?.response ?? true;
    } catch (err) {
      this._letzterFehler = `Fehler: ${err?.message || err}`;
      this._meldung(this._letzterFehler);
      return null;
    }
  }

  /* Meldung über dem Inhalt; mit aktion = { aktion, text } ein Knopf darin (z. B. „Rückgängig“) – dann bleibt sie
     länger stehen. Sie übersteht das Neuzeichnen und bleibt beim Rollen unter der Kopfleiste. */
  _meldung(text, aktion = null) {
    this._mInhalt = { text, aktion, bis: Date.now() + (aktion ? 15000 : 7000) };
    clearTimeout(this._mt);
    this._mt = setTimeout(() => { this._mInhalt = null; this._meldungZeigen(); }, aktion ? 15000 : 7000);
    this._meldungZeigen();
  }

  _meldungZeigen() {
    const m = this.shadowRoot.querySelector(".meldung");
    if (!m) return;
    const i = this._mInhalt;
    if (!i || Date.now() > i.bis) { m.hidden = true; m.textContent = ""; return; }
    m.innerHTML = `${esc(i.text)}${i.aktion ? ` <button class="link meldung-knopf" data-aktion="${esc(i.aktion.aktion)}"><ha-icon icon="mdi:undo-variant"></ha-icon>${esc(i.aktion.text)}</button>` : ""}`;
    m.hidden = false;
    m.querySelector("[data-aktion]")?.addEventListener("click", (ev) => { ev.stopPropagation(); this._aktion(ev.currentTarget, ev); });
  }

  // ------------------------------------------------------------------ Rahmen

  _render() {
    if (this._mk.halten(() => this._render())) return;
    const d = this._d;
    let inhalt;
    this._plTeile = []; // ab 1.9.0: Erklärungen des offenen Reiters sammeln – sie stehen hinter dem Fragezeichen
    if (this._fehler) inhalt = `<div class="leer"><ha-icon icon="mdi:shield-lock-outline"></ha-icon><br>${esc(this._fehler)}</div>`;
    else if (!d) inhalt = `<div class="leer">Lade Auswertung …</div>`;
    else inhalt = this[`_tab_${this._tab}`]?.() ?? "";
    const offen = d?.offen || 0;
    const cz = PebsWeitergeben.claudeJeReiter(this, HERKUNFT, TABS.map((t) => t[0])); // Fragen an Claude je Reiter (ältere ohne Reiter beim ersten)
    const tabs = TABS.map(([k, t, i]) => `<button class="tab ${k === this._tab ? "an" : ""}" data-tab="${k}"><ha-icon icon="${i}"></ha-icon><span>${t}</span>${k === "hinweise" && offen ? `<span class="zahl">${offen}</span>` : ""}${k === "neustarts" && d?.zentrale?.wuensche?.length ? `<span class="zahl" title="So viele Chats warten auf einen Neustart">${d.zentrale.wuensche.length}</span>` : ""}${PebsWeitergeben.claudeZahl(this, cz[k])}</button>`).join("");
    const zustand = this._hass?.states[STATUS_SENSOR]?.state || d?.status?.zustand || "–";
    const quellen = Object.values(d?.status?.quellen || {}).filter((q) => q && typeof q === "object");
    const gelesen = quellen.filter((q) => q.ok).length;
    this.shadowRoot.innerHTML = `
      <style>${this._css()}</style>
      <ha-card>
        <div class="kopf">
          <div class="kopf-text"><div class="titel">${esc(this._config?.titel || "Logs-Auswertung")}</div>
            <div class="unter">${zustand === "holt" ? "liest die Journale …" : pebsStand(d?.stand)}${gelesen ? ` · ${mz(gelesen, "Quelle", "Quellen")} gelesen` : ""}</div></div>
          <div class="knoepfe">
            <button class="knopf" data-aktion="aktualisieren" data-pebs-ak${zustand === "holt" ? '="laeuft"' : ""} title="Journale von System, Supervisor und Apps jetzt lesen und neu auswerten"><ha-icon icon="mdi:refresh"></ha-icon><span class="breit">Aktualisieren</span></button>
          </div>
        </div>
        <nav class="tabs">${tabs}</nav>
        <div class="meldung" hidden></div>
        <div class="inhalt">${inhalt}</div>
        <div class="tooltip" hidden></div>
        <div class="fuss">Die Auswertung liest nur. Neu gestartet wird nur, wenn du es auslöst. · v${VERSION}</div>
      </ha-card>`;
    const reiterHilfe = this._plTeile.join("");
    this._plTeile = null;
    PebsLeiste.zeichnen(this, d && !this._fehler ? {
      hilfe: () => [[`Zum Reiter „${esc((TABS.find((x) => x[0] === this._tab) || TABS[0])[1])}“`, reiterHilfe], ["Allgemein", this._hilfeAllgemein()]],
      neu: () => this._render(),
    } : {});
    PebsEinblenden.fuer(this).zeichnen(); // Aufgeklapptes an Ort und Stelle, vor dem Anbinden der Klicks
    this._verdrahten();
    this._meldungZeigen();
  }

  /* Zugeklappte Erklärung; ob offen oder zu, bleibt beim Neuzeichnen erhalten. Leere Punkte (false, "") fallen weg. */
  /* Kleines Fragezeichen am Abschnitt (ab 1.10.0, Wunsch des Nutzers vom 31.12.2026, gleich in allen peBs-Karten mit
     Abschnitts-Erklärungen): Die Erklärung eines einzelnen Abschnitts steht nicht oben hinter dem großen Fragezeichen,
     sondern hinter einem kleinen grünen Fragezeichen rechts in der Überschrift des Abschnitts. Liefert { knopf, text }:
     knopf gehört in die Überschrift, text direkt darunter. Tippen öffnet und schließt ohne Neuzeichnen; was offen ist,
     bleibt beim Neuzeichnen offen (_hkOffen). */
  _hilfeK(key, titel, punkte, nachsatz = "") {
    const liste = (punkte || []).filter(Boolean);
    if (!liste.length && !nachsatz) return { knopf: "", text: "" };
    if (!this._hkOffen) {
      this._hkOffen = new Set();
      (this.shadowRoot || this).addEventListener("click", (ev) => {
        const b = ev.target && ev.target.closest ? ev.target.closest("[data-hk]") : null;
        if (!b) return;
        ev.preventDefault();
        ev.stopPropagation();
        const k = b.dataset.hk, auf = !this._hkOffen.has(k), wurzel = this.shadowRoot || this;
        if (auf) this._hkOffen.add(k); else this._hkOffen.delete(k);
        wurzel.querySelectorAll(".hk-knopf").forEach((x) => {
          if (x.dataset.hk !== k) return;
          x.classList.toggle("an", auf);
          x.setAttribute("aria-expanded", String(auf));
          const i = x.querySelector("ha-icon");
          if (i) i.setAttribute("icon", auf ? "mdi:help-circle" : "mdi:help-circle-outline");
        });
        wurzel.querySelectorAll(".hk-text").forEach((x) => { if (x.dataset.hkText === k) x.hidden = !auf; });
      }, true);
    }
    const auf = this._hkOffen.has(String(key));
    const k = String(key).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const knopf = `<button type="button" class="hk-knopf${auf ? " an" : ""}" data-hk="${k}" aria-expanded="${auf}" aria-label="Erklärung: ${titel}" title="Erklärung: ${titel}"><ha-icon icon="${auf ? "mdi:help-circle" : "mdi:help-circle-outline"}"></ha-icon></button>`;
    const text = `<div class="hk-text" data-hk-text="${k}"${auf ? "" : " hidden"}><div class="hk-inhalt"><ul>${liste.map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div><button type="button" class="hk-zu" data-hk="${k}"><ha-icon icon="mdi:chevron-up"></ha-icon>Zuklappen</button></div>`;
    return { knopf, text };
  }

  _hilfe(key, titel, punkte, nachsatz = "") {
    if (!this._hilfeOffen) {
      this._hilfeOffen = new Set();
      const wurzel = this.shadowRoot || this;
      // Der Klick merkt den neuen Zustand sofort (falls gleich neu gezeichnet wird), „toggle“ gleicht danach ab.
      wurzel.addEventListener("click", (ev) => {
        const el = ev.target.closest?.("summary")?.parentElement;
        if (el?.dataset?.hilfe) { if (el.open) this._hilfeOffen.delete(el.dataset.hilfe); else this._hilfeOffen.add(el.dataset.hilfe); }
      }, true);
      wurzel.addEventListener("toggle", (ev) => {
        const el = ev.target;
        if (el?.dataset?.hilfe) { if (el.open) this._hilfeOffen.add(el.dataset.hilfe); else this._hilfeOffen.delete(el.dataset.hilfe); }
      }, true);
    }
    const html = `<details class="pebs-hilfe" data-hilfe="${key}"${this._hilfeOffen.has(key) ? " open" : ""}><summary><ha-icon icon="mdi:help-circle-outline"></ha-icon><span>${titel}</span><ha-icon class="pebs-hilfe-pfeil" icon="mdi:chevron-down"></ha-icon></summary><div class="pebs-hilfe-text"><ul>${punkte.filter(Boolean).map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div></details>`;
    if (this._plTeile && key !== "allgemein") { this._plTeile.push(html); return ""; } // ab 1.9.0: hinter das Fragezeichen
    return html;
  }

  _hilfeAllgemein() {
    return this._hilfe("allgemein", "Wichtig zu wissen", [
      "<b>Kleines Fragezeichen am Abschnitt (neu in 1.10):</b> Die Erklärung zu einem einzelnen Abschnitt steht jetzt direkt dort – hinter dem kleinen grünen <b>Fragezeichen</b> rechts in seiner Überschrift (bei der „Neustart-Zentrale“ und bei „Stillstände“). Tippen öffnet sie grün umrandet direkt darunter, ein zweiter Tipp oder „Zuklappen“ schließt sie. Das große Fragezeichen über der Karte erklärt weiter die Karte als Ganzes.",
      "<b>Fragezeichen und Zahnrad (neu in 1.9):</b> Alle Erklärungen stehen jetzt hinter dem <b>Fragezeichen</b> rechts über der Karte – immer nur die zu dem, was gerade offen ist, und darunter „Allgemein“. Das <b>Zahnrad</b> daneben öffnet die Einstellungen; bei dieser Karte sind das die Schalter „Im Menü mitzählen“. Nur die beiden Zeichen öffnen. Der Bereich geht direkt darunter auf (Erklärungen grün, Einstellungen blau umrandet) und lässt sich oben und unten über die Zeile mit dem Pfeil schließen.",
      "<b>Auf- und Zuklappen (neu in 1.9):</b> Jede aufklappbare Zeile zeigt rechts einen Doppelpfeil und reagiert auf ganzer Breite. Ist sie offen, steht an ihrem Ende die Zeile „Zuklappen“; ein Tipp auf die offene Überschrift schließt sie ebenfalls. Neu in 1.9.1: Aufklappbare Zeilen sind hinterlegt (zugeklappt grau, offen hellgrün bzw. in den Einstellungen hellblau) und schmaler, in den Einstellungen gibt es keine Trennlinien und Leerräume mehr vor den Überschriften, und die Versionsnummer steht rechts in der Kopfzeile neben dem Pfeil. Neu in 1.14: Auch jeder Neustart hat rechts den Doppelpfeil und unten „Zuklappen“; Kacheln und Verweise zeigen ihren Inhalt gleich darunter, ohne Sprung in einen anderen Reiter.",
      "<b>Claude antworten:</b> Hast du Claude über „Claude fragen“ zu einem Eintrag gefragt, steht unter der letzten Antwort <b>Antworten</b>. Das Feld öffnet sich genau dort; deine Antwort geht als weitere Frage zum selben Eintrag, und Claude sieht dazu seine Antwort davor.",
      "<b>Fragen an Claude als orange Zahl (neu in 1.3):</b> Hast du über „Claude fragen“ etwas gefragt, steht eine orange Zahl mit Sprechblase am Reiter, an dem du gefragt hast, und am Knopf „Claude fragen“ – genauso links im Menü und oben am Tab. Sie zählt vom Absenden, bis du die Antwort gesehen hast. Grau ist sie, wenn „Fragen an Claude“ hinter dem Zahnrad über der Karte nicht mitzählt.",
      "<b>Zuletzt aktualisiert (neu in 1.2):</b> Beim ⟳ steht immer mit Datum und Uhrzeit, wann die Daten zuletzt geholt wurden. Drückst du darauf, dreht es sich, bis es fertig ist – danach steht dort die neue Zeit.",
      "<b>Was hier passiert:</b> Die Integration liest mit, was Home Assistant als Warnung oder Fehler ins Log schreibt, und holt regelmäßig die Journale von System, Supervisor und Apps. Daraus werden Hinweise: abgewiesene Anmeldungen, Bremsen und Blockaden, Verbindungsprobleme, Fehler in Automationen, Datenbank, Hardware und alles, was vor einem Update zu tun ist.",
      "<b>Ein Hinweis je Ursache</b> – nicht je Logzeile. Dieselbe Meldung hundertmal ergibt einen Hinweis mit Zähler, Verlauf der letzten 14 Tage und Beispielen. Steht 14 Tage nichts mehr dazu im Log, verschwindet er von selbst.",
      "<b>Hinweise abhaken:</b> wie „Zu tun“ im peBs Assistenten – links der Kreis (erledigt), darunter die Auswahl mit „zu prüfen“, „zu klären“, „wartet auf Antwort“, „später …“ und den Abschlüssen. <b>„Erledigt“ und „nichts zu tun“</b> gelten für das, was bisher im Log stand: Tritt es danach wieder auf, kommt der Hinweis zurück („wieder da“). <b>„Ignoriert“ und „nein – mache ich nicht“</b> bleiben abgeschlossen, egal wie oft es wieder auftritt.",
      "<b>Umsetzen lassen (neu in 1.4):</b> an jedem offenen Hinweis und an jedem auffälligen Neustart. Der Knopf öffnet einen neuen Chat mit Claude, in dem der Auftrag schon steht – nur noch absenden. Claude holt sich die Einzelheiten selbst, behebt die Ursache und hakt den Hinweis ab. Der Auftrag liegt auch in der Zwischenablage, falls der Text im Chat fehlt.",
      "<b>Beim ersten Einrichten</b> wird einmal nachgelesen, was Home Assistant vorher schon als Warnung oder Fehler ins Journal geschrieben hat – so stehen z. B. abgewiesene Anmeldungen der letzten Stunden gleich da. Danach wird laufend mitgeschrieben.",
      "<b>Nur lesen:</b> Es werden keine Zugangsdaten gebraucht, nichts gesperrt und nichts gelöscht. Neu gestartet wird nur, wenn du es in der Neustart-Zentrale (Reiter „Neustarts“) auslöst. Was zu tun ist, steht als Schritte am Hinweis.",
      "<b>Nur für Administratoren:</b> Logs enthalten Adressen und Namen. Die Sensoren zeigen deshalb nur Zahlen; Beispiele aus dem Log stehen nur in dieser Karte. Passwörter, Schlüssel und lange Zeichenketten werden in Beispielen unkenntlich gemacht.",
      "<b>Keine Handy-Meldungen:</b> Alles steht hier zum Nachlesen. Wer doch eine Meldung möchte, nimmt den Sensor „Offene Hinweise“ in einer eigenen Automation.",
      "<b>Aktualisieren</b> liest die Journale sofort. Einstellen lässt sich unter Einstellungen → Geräte &amp; Dienste → peBs Logs-Auswertung → Konfigurieren, welche Journale gelesen werden und wie oft.",
      "<b>Lernt aus deinen Antworten (neu in 1.13):</b> Jede Antwort mit „stimmt nicht“, mit Notiz oder mit eigenem Text wird gemerkt. Kommt dieselbe Sache wieder, steht an jedem Hinweis im blauen Kasten, was du damals geantwortet hast. Hast du dieselbe Sache zweimal mit „stimmt nicht“ beantwortet, steht sie danach nur noch als Info da; Wichtiges bleibt immer wichtig. Bei „Claude fragen“ geht das mit. Gespeichert bleiben die letzten 300 Antworten; nimmst du eine zurück, ist sie auch hier weg.<br><b>Unklare Antworten:</b> Versteht die Karte eine eigene Antwort nicht, steht der Eintrag auf „zu klären“, und der Persönliche Assistent fragt unter „Zu entscheiden“ einmal, was sie bedeutet. Das gilt danach in allen peBs-Karten.",
      "<b>„Stimmt nicht“ und eigene Antworten (neu in 1.12):</b> In der Auswahl „Zustand“ gibt es unter „abschließen“ jetzt <b>stimmt nicht</b> – für Hinweise, die falsch sind. Der Hinweis ist damit abgeschlossen, ohne dass etwas zu tun war; schreib in die Notiz, was wirklich war. Über das Suchfeld der Liste („Suchen oder neu …“) kannst du auch eine <b>eigene Antwort</b> eintippen, z. B. „ist längst bezahlt“: Die Integration liest daraus den passenden Zustand (erledigt, stimmt nicht, später …); erkennt sie nichts, steht der Hinweis auf „zu klären“ und zeigt deinen Text. Eigene Antworten stehen danach unter „eigene Antworten“ in der Liste, solange ein Hinweis sie trägt. Im Persönlichen Assistenten steht dafür unter „Anders beantworten …“ der Zustand „stimmt nicht“ und das Feld „Eigene Antwort“. Gespeichert bleibt eine Antwort so lange wie der Hinweis selbst.",
      "<b>Zustand als helles Feld mit Liste (neu in 1.11):</b> Der Zustand eines Eintrags ist kein Auswahlfeld des Geräts mehr, sondern ein helles Feld mit dem jetzigen Zustand und einem Pfeil – so wie „Gerätekategorie“ in der Geräteverwaltung und „Stand“ in der Hausanalyse. Antippen klappt direkt darunter die Liste auf: der jetzige Zustand ist blau hinterlegt, oben grenzt ein Suchfeld die Liste ein (die Tastatur geht erst auf, wenn du hineintippst). Eine Zeile antippen speichert sofort wie bisher; noch einmal aufs Feld tippen klappt die Liste ohne Änderung zu.",
      "<b>Markieren und kopieren:</b> Texte und Zahlen lange antippen (Handy, Tablet) oder mit der Maus ziehen bzw. doppelt klicken – dann wie gewohnt kopieren. Solange etwas markiert ist, zeichnet sich die Karte nicht neu, damit die Markierung bleibt; danach holt sie es nach.",
      "<b>Ansicht bleibt stehen:</b> Was du antippst, bleibt an seiner Stelle auf dem Bildschirm – auch wenn die Karte neu zeichnet oder kurz lädt. Aufgeklapptes rollt nur so weit ins Bild, dass sein Anfang zu sehen ist. <b>Neu in 1.14.2:</b> Passt die Leiste mit den Reitern nicht ganz ins Bild, bleibt auch sie, wo du sie hingeschoben hast – vorher sprang sie beim Antippen an den Anfang zurück.",
      "<b>Volle Breite:</b> Die Karte nutzt immer die ganze Breite des Fensters – am Handy, am Tablet und am Rechner.",
      "<b>✕ zum Leeren:</b> Im Textfeld von „Claude fragen“ bzw. „Antworten“ steht oben rechts ein ✕, sobald etwas drinsteht und du darin schreibst (am Rechner auch beim Darüberfahren). Ein Tipp darauf leert das Feld, Strg+Z holt den Text gleich danach zurück.",
    ]);
  }

  _verdrahten() {
    const root = this.shadowRoot;
    root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { this._tab = b.dataset.tab; PebsEinblenden.fuer(this).leeren(); this._render(); }));
    root.querySelectorAll("[data-bereich]").forEach((b) => b.addEventListener("click", () => { this._bereich = b.dataset.bereich === this._bereich ? "" : b.dataset.bereich; this._render(); }));
    root.querySelectorAll("[data-aktion]").forEach((b) => {
      b.addEventListener("click", (ev) => { ev.stopPropagation(); this._aktion(b, ev); });
      if (b.tagName !== "BUTTON" && b.tagName !== "A") b.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); this._aktion(b, ev); } });
    });
    // Zustand eines Hinweises (wie „Zu tun“ im peBs Assistenten) und eigener Tag für „später“
    root.querySelectorAll("select.st-wahl[data-hinweis]").forEach((el) => el.addEventListener("change", () => this._hStatusWahl(el)));
    root.querySelectorAll("select.h-mehr-wahl").forEach((el) => el.addEventListener("change", () => { const s = el.value; el.value = ""; el.blur(); if (s) this._hMehrere(this._hGewaehlt(), s); }));
    root.querySelectorAll('input[name="h-spaeter-datum"]').forEach((el) => ["input", "change"].forEach((art) => el.addEventListener(art, () => { if (this._hSpaeter) this._hSpaeter.tag = el.value; })));
    // Updates vor dem Neustart an- und abwählen (Kern und Betriebssystem starten selbst neu – nur eins davon)
    root.querySelectorAll("input[data-zupdate]").forEach((el) => el.addEventListener("change", () => {
      const liste = this._d.zentrale?.updates?.liste || [];
      const u = liste.find((x) => x.id === el.dataset.zupdate);
      this._zHaken.set(el.dataset.zupdate, el.checked);
      if (el.checked && ["kern", "system"].includes(u?.art)) liste.forEach((x) => { if (x !== u && ["kern", "system"].includes(x.art)) this._zHaken.set(x.id, false); });
      this._render();
    }));
    const tip = root.querySelector(".tooltip");
    const zeigen = (el, x, y) => {
      const karte = root.querySelector("ha-card").getBoundingClientRect();
      tip.innerHTML = el.dataset.tip;
      tip.hidden = false;
      tip.style.left = `${Math.max(4, Math.min(x - karte.left + 14, karte.width - 250))}px`;
      tip.style.top = `${y - karte.top + 14}px`;
    };
    root.querySelectorAll("[data-tip]").forEach((el) => {
      el.addEventListener("pointermove", (ev) => zeigen(el, ev.clientX, ev.clientY));
      el.addEventListener("pointerleave", () => { tip.hidden = true; });
      el.addEventListener("focus", () => { const r = el.getBoundingClientRect(); zeigen(el, r.left + r.width / 2, r.top + r.height / 2); });
      el.addEventListener("blur", () => { tip.hidden = true; });
    });
  }

  async _aktion(el) {
    const a = el.dataset.aktion;
    if (a && a.startsWith("h-")) { await this._hAktion(a, el); return; }
    if (a === "aktualisieren") {
      // Animierter Knopf: ⟳ dreht sich, bis die Journale gelesen sind, danach ✓ bzw. der Grund
      return PebsAktualisieren.anbinden(this.shadowRoot).aktualisieren(el, async () => {
        const r = await this._dienst("auswerten", {});
        if (!r) return this._letzterFehler || false;
        if (r.ok === false) return r.text || false;
        if (r.text) this._meldung(r.text);
        return true;
      });
    }
    if (a === "umsetzen") { // Link öffnet den neuen Chat; der Auftrag liegt zusätzlich in der Zwischenablage
      const ok = await PebsWeitergeben.kopieren(el.dataset.auftrag);
      this._meldung(ok ? "Auftrag kopiert. Im neuen Claude-Chat absenden – fehlt der Text dort, einfach einfügen." : "Der neue Claude-Chat öffnet sich mit dem Auftrag.");
      return undefined;
    }
    if (a === "z-start") { // erst nach neuen Updates sehen (höchstens alle zehn Minuten), dann nachfragen
      const alt = Date.parse(this._d.zentrale?.updates?.suche?.zeit || "") || 0;
      if (Date.now() - alt > 600000) {
        this._zLaeuft = "Suche nach neuen Updates … (bis zu zwei Minuten)";
        this._render();
        await this._dienst("neustart", { aktion: "suchen" });
        await this._laden();
        this._zLaeuft = null;
      }
      this._zSicher = el.dataset.wert;
      this._render();
      return undefined;
    }
    if (a === "z-ja") {
      const mit = this._zSicher === "updates" ? this._zGewaehlt().map((u) => u.id) : [];
      this._zSicher = null;
      this._zLaeuft = "Neustart wird angestoßen …";
      this._render();
      const r = await this._dienst("neustart", { aktion: "ausfuehren", trotzdem: el.dataset.wert === "trotzdem", updates: mit });
      this._zLaeuft = null;
      if (r?.text) this._meldung(r.text);
      this._render();
      return undefined;
    }
    if (a === "z-nein") { this._zSicher = null; this._render(); return undefined; }
    if (a === "z-suchen") {
      return PebsAktualisieren.anbinden(this.shadowRoot).aktualisieren(el, async () => {
        const r = await this._dienst("neustart", { aktion: "suchen" });
        return r ? r.text || true : this._letzterFehler || false;
      });
    }
    if (a === "z-abbrechen") {
      const r = await this._dienst("neustart", { aktion: "abbrechen" });
      if (r?.text) this._meldung(r.text);
      return undefined;
    }
    if (a === "z-weg") {
      const r = await this._dienst("neustart", { aktion: el.dataset.art, chat: el.dataset.chat });
      if (r?.text) this._meldung(r.text);
      return undefined;
    }
    if (a && a.startsWith("n-")) {
      if (a === "n-auf") { const k = el.dataset.id; if (this._nAuf.has(k)) this._nAuf.delete(k); else this._nAuf.add(k); }
      if (a === "n-filter") { this._nNurLangsam = el.dataset.wert === "langsam"; this._nAnzahl = NEUSTARTS_SEITE; }
      if (a === "n-mehr") this._nAnzahl += NEUSTARTS_SEITE;
      if (a === "n-stillstand") this._sAlle = !this._sAlle;
      this._render();
      return undefined;
    }
    if (a === "gehe") PebsEinblenden.fuer(this).umschalten(el, () => this[`_tab_${el.dataset.ziel}`]()); // Kachel: Inhalt gleich darunter statt Sprung in den Reiter
    return undefined;
  }

  // ------------------------------------------------------------------ Bausteine

  _kachel(titel, wert, unter = "", icon = "", ziel = "") {
    return `<div class="kachel${ziel ? " klickbar" : ""}"${ziel ? ` data-aktion="gehe" data-ziel="${ziel}" tabindex="0"` : ""}>${icon ? `<ha-icon icon="${icon}"></ha-icon>` : ""}<div class="k-titel">${esc(titel)}</div><div class="k-wert">${wert}</div><div class="k-unter">${unter}</div></div>`;
  }

  _status(art, text, icon) {
    const f = { gut: STATUS.gut, pruefen: STATUS.ernst, warnung: STATUS.warnung, kritisch: STATUS.kritisch, info: "var(--ink2)" }[art] || "var(--ink2)";
    return `<span class="status" style="--f:${f}"><ha-icon icon="${icon}"></ha-icon>${esc(text)}</span>`;
  }

  _legende(eintraege) {
    return `<div class="legende">${eintraege.map(([name, farbe]) => `<span><i style="background:${farbe}"></i>${esc(name)}</span>`).join("")}</div>`;
  }

  _tabelle(kopf, zeilen, titel = "Tabelle") {
    if (!zeilen.length) return "";
    return `<details class="tabelle"><summary>${esc(titel)}</summary><div class="tab-scroll"><table><thead><tr>${kopf.map((k, i) => `<th class="${i ? "zahl" : ""}">${esc(k)}</th>`).join("")}</tr></thead><tbody>${zeilen.map((z) => `<tr>${z.map((x, i) => `<td class="${i ? "zahl" : ""}">${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>`;
  }

  _karte(titel, inhalt, unter = "") {
    if (!inhalt) return "";
    return `<section class="diagrammkarte"><h4>${esc(titel)}</h4>${unter ? `<div class="klein">${unter}</div>` : ""}${inhalt}</section>`;
  }

  get _w() { return Math.max(260, Math.min(this._breite - 36, 1100)); }

  _achse(max) {
    if (!max || max <= 0) return { max: 1, schritte: [0, 1] };
    const roh = max / 4;
    const p = 10 ** Math.floor(Math.log10(roh));
    const s = (p >= 10 ? [1, 2, 2.5, 5, 10] : [1, 2, 5, 10]).map((x) => x * p).find((x) => x >= roh) || roh;
    const schritt = max <= 4 ? 1 : s;
    const oben = Math.ceil(max / schritt) * schritt;
    const schritte = [];
    for (let v = 0; v <= oben + 1e-9; v += schritt) schritte.push(v);
    return { max: oben, schritte };
  }

  /** Säulen (gestapelt). reihen: [{name, farbe, werte[]}]; fmt formatiert Werte. */
  _saeulen({ labels, reihen, breite = this._w, hoehe = 200, fmt = (v) => fmtZahl(v, 0) }) {
    const W = breite; const links = 44; const rechts = 8; const oben = 18; const unten = 26;
    const H = hoehe; const ih = H - oben - unten; const iw = W - links - rechts;
    const summen = labels.map((_, i) => reihen.reduce((a, r) => a + (r.werte[i] || 0), 0));
    if (!summen.some((x) => x > 0)) return `<div class="leer klein">Keine Werte</div>`;
    const ax = this._achse(Math.max(...summen, 0));
    const band = iw / Math.max(labels.length, 1);
    const bw = Math.max(3, Math.min(24, band * 0.62));
    const y = (v) => oben + ih - (v / ax.max) * ih;
    let s = `<svg class="diagramm" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">`;
    for (const t of ax.schritte) s += `<line x1="${links}" x2="${W - rechts}" y1="${y(t)}" y2="${y(t)}" class="gitter"/><text x="${links - 6}" y="${y(t) + 4}" class="achse" text-anchor="end">${esc(fmt(t))}</text>`;
    s += `<line x1="${links}" x2="${W - rechts}" y1="${y(0)}" y2="${y(0)}" class="basis"/>`;
    const labelSchritt = Math.ceil(labels.length / Math.max(1, Math.floor(iw / 44)));
    let maxI = 0;
    summen.forEach((v, i) => { if (v > summen[maxI]) maxI = i; });
    labels.forEach((lab, i) => {
      const x = links + band * i + (band - bw) / 2;
      let basis = 0;
      const sichtbar = reihen.filter((r) => (r.werte[i] || 0) > 0);
      sichtbar.forEach((r, j) => {
        const v = r.werte[i] || 0;
        const luecke = j > 0 ? 2 : 0;
        const y0 = y(basis) - luecke; const y1 = y(basis + v);
        const h = Math.max(0, y0 - y1);
        const oberstes = j === sichtbar.length - 1;
        if (oberstes && h > 4) {
          const r4 = Math.min(4, bw / 2);
          s += `<path d="M${x},${y0} V${y1 + r4} Q${x},${y1} ${x + r4},${y1} H${x + bw - r4} Q${x + bw},${y1} ${x + bw},${y1 + r4} V${y0} Z" fill="${r.farbe}"/>`;
        } else if (h > 0) {
          s += `<rect x="${x}" y="${y1}" width="${bw}" height="${h}" fill="${r.farbe}"/>`;
        }
        basis += v;
      });
      if (summen[i] > 0 && (i === maxI || i === labels.length - 1)) s += `<text x="${x + bw / 2}" y="${y(summen[i]) - 5}" class="wert" text-anchor="middle">${esc(fmt(summen[i]))}</text>`;
      if (i % labelSchritt === 0) s += `<text x="${x + bw / 2}" y="${H - 8}" class="achse" text-anchor="middle">${esc(lab)}</text>`;
      const zeilen = sichtbar.slice().reverse().map((r) => `<div class="tz"><i style="background:${r.farbe}"></i><b>${esc(fmt(r.werte[i]))}</b> ${esc(r.name)}</div>`).join("");
      const tip = `<div class="tk">${esc(lab)}</div>${zeilen || `<div class="tz">nichts</div>`}${reihen.length > 1 && sichtbar.length > 1 ? `<div class="tz summe"><b>${esc(fmt(summen[i]))}</b> zusammen</div>` : ""}`;
      s += `<rect x="${links + band * i}" y="${oben}" width="${band}" height="${ih}" fill="transparent" tabindex="0" data-tip="${esc(tip)}"/>`;
    });
    return s + "</svg>";
  }

  /** Waagerechte Balken, nach Größe sortiert übergeben. zeilen: [{name, wert, farbe?, tip?}] */
  _balken(zeilen, { breite = this._w, fmt = (v) => fmtZahl(v, 1), nameBreite = 170, max = null } = {}) {
    if (!zeilen.length) return `<div class="leer klein">Keine Werte</div>`;
    const W = breite; const zh = 28; const H = zeilen.length * zh + 6;
    const links = Math.min(nameBreite, W * 0.45); const rechts = 56;
    const m = max || Math.max(...zeilen.map((z) => z.wert), 1);
    const iw = W - links - rechts;
    const zeichen = Math.max(8, Math.floor(links / 6.6));
    let s = `<svg class="diagramm" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">`;
    zeilen.forEach((z, i) => {
      const y = 3 + i * zh; const bh = 16; const b = Math.max(2, (z.wert / m) * iw);
      const name = z.name.length > zeichen ? `${z.name.slice(0, zeichen - 1)}…` : z.name;
      const f = z.farbe || this._farben[0];
      s += `<text x="${links - 8}" y="${y + bh / 2 + 6}" class="achse" text-anchor="end">${esc(name)}</text>`;
      if (b > 4) s += `<path d="M${links},${y + 4} H${links + b - 4} Q${links + b},${y + 4} ${links + b},${y + 8} V${y + bh} Q${links + b},${y + bh + 4} ${links + b - 4},${y + bh + 4} H${links} Z" fill="${f}"/>`;
      else s += `<rect x="${links}" y="${y + 4}" width="${b}" height="${bh}" fill="${f}"/>`;
      s += `<text x="${links + b + 6}" y="${y + bh / 2 + 6}" class="wert">${esc(fmt(z.wert))}</text>`;
      s += `<rect x="0" y="${y}" width="${W}" height="${zh}" fill="transparent" tabindex="0" data-tip="${esc(z.tip || `<div class="tk">${esc(z.name)}</div><div class="tz"><b>${esc(fmt(z.wert))}</b></div>`)}"/>`;
    });
    return s + "</svg>";
  }

  /** Kleiner Verlauf (14 Tage) als Säulchen – mit Text für Vorlesen und Tooltip. */
  _verlauf(werte, farbe) {
    if (!werte || !werte.some((x) => x > 0)) return "";
    const m = Math.max(...werte, 1); const bw = 5; const lu = 2; const H = 22; const W = werte.length * (bw + lu);
    const text = `Letzte ${werte.length} Tage, höchster Tag ${fmtZahl(m, 0)}, heute ${fmtZahl(werte[werte.length - 1], 0)}`;
    return `<svg class="verlauf" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(text)}" tabindex="0" data-tip="${esc(`<div class="tk">${text}</div>`)}">${werte.map((v, i) => {
      const h = v > 0 ? Math.max(2, Math.round((v / m) * (H - 2))) : 1;
      return `<rect x="${i * (bw + lu)}" y="${H - h}" width="${bw}" height="${h}" rx="1" fill="${v > 0 ? farbe : "var(--basis)"}"/>`;
    }).join("")}</svg>`;
  }

  // ------------------------------------------------------------------ Reiter: Hinweise

  _hStand(h) { return h.antwort || { status: "offen", offen: true, zu: false }; }

  _tab_hinweise() {
    const d = this._d;
    const alle = d.hinweise || [];
    const arten = d.arten || {};
    const kacheln = `<div class="kacheln">
      ${this._kachel("Warnungen", fmtZahl(arten.warnung || 0, 0), "bald ansehen", "mdi:alert-outline")}
      ${this._kachel("Zu prüfen", fmtZahl(arten.pruefen || 0, 0), "bei Gelegenheit", "mdi:magnify-scan")}
      ${this._kachel("Zur Info", fmtZahl(arten.info || 0, 0), "gut zu wissen", "mdi:information-outline")}
      ${this._kachel("Abgewiesene Anmeldungen", fmtZahl(d.sicherheit?.zugriffe?.woche || 0, 0), "in 7 Tagen", "mdi:shield-alert-outline", "sicherheit")}
    </div>`;
    const bereiche = (d.bereiche || []).filter((b) => alle.some((h) => h.bereich === b.id));
    const wahl = bereiche.length > 1 ? `<div class="bereich-wahl">${bereiche.map((b) => `<button class="pchip ${b.id === this._bereich ? "an" : ""}" data-bereich="${esc(b.id)}"><ha-icon icon="${esc(b.icon)}"></ha-icon>${esc(b.name)}${b.offen ? ` <span class="zahl">${b.offen}</span>` : ""}</button>`).join("")}</div>` : "";
    const liste = this._bereich ? alle.filter((h) => h.bereich === this._bereich) : alle;
    return `${kacheln}${wahl}${this._hinweiseHtml(liste, alle.length)}
      ${this._hilfe("mehrere", "Erklärung: Mehrere Hinweise auf einmal abhaken (neu in 1.8)", [
        "<b>Alle als erledigt markieren:</b> der Knopf über der Liste hakt alle offenen Hinweise ab, die gerade zu sehen sind – ist oben ein Bereich gewählt, nur dessen Hinweise. Vorher kommt eine Nachfrage mit der Anzahl. Zurückgestellte und schon abgeschlossene bleiben, wie sie sind.",
        "<b>Auswählen:</b> Statt des Kreises steht dann an jedem offenen Hinweis ein Kästchen zum Anhaken. In der Leiste: <b>Alle auswählen</b>, <b>Keins auswählen</b>, <b>Ausgewählte als erledigt markieren</b> oder über „anderer Zustand …“ zum Beispiel „ignoriert“ oder „nichts zu tun“. „Fertig“ beendet die Auswahl, ohne etwas zu ändern. Bei langen Listen steht die Leiste auch unter der Liste.",
        "<b>Rückgängig:</b> Nach dem Abhaken steht oben rund 15 Sekunden „Rückgängig“ – das stellt jeden Hinweis wieder dorthin, wo er vorher war. Danach lassen sie sich einzeln unter „Erledigt“ wieder öffnen.",
        "<b>Kommt zurück:</b> Wie beim einzelnen Abhaken gilt „erledigt“ für das, was bisher im Log stand. Tritt etwas davon wieder auf, steht der Hinweis mit „wieder da“ erneut hier. Soll er wegbleiben, „ignoriert“ wählen.",
      ])}
      ${this._hilfe("hinweise", "Erklärung: So liest du einen Hinweis", [
        "<b>Farbe am Rand:</b> rot = Warnung (bald ansehen), orange = zu prüfen, blau = zur Info. Warnungen stehen oben, darin das Neueste zuerst.",
        "<b>Zähler:</b> „heute“, „7 Tage“ und „zuletzt“ zeigen, ob etwas noch läuft oder schon vorbei ist. Die kleinen Säulen sind die letzten 14 Tage, rechts ist heute.",
        "<b>Was tun:</b> Die Schritte stehen direkt am Hinweis. Nichts davon macht die Integration selbst.",
        "<b>Beispiele aus dem Log:</b> zugeklappt unter dem Hinweis – die letzten Zeilen im Wortlaut (gekürzt, ohne Zugangsdaten) und was dabei genannt wurde, etwa betroffene Entitäten oder Adressen.",
        "<b>Bereiche:</b> Die Knöpfe über der Liste zeigen nur einen Bereich; nochmal tippen zeigt wieder alles.",
        "<b>Kopieren, Teilen, Als Aufgabe, Claude fragen:</b> unter jedem Hinweis, wie in den anderen peBs-Karten.",
      ])}`;
  }

  _hinweiseHtml(liste, gesamt) {
    if (!gesamt) return `<div class="willkommen"><ha-icon icon="mdi:check-decagram-outline"></ha-icon><h3>Noch keine Hinweise</h3><p>Bisher stand nichts Auffälliges im Log. Die Integration schreibt ab jetzt mit – nach dem ersten Tag ist das Bild vollständiger.</p></div>`;
    const offen = liste.filter((h) => this._hStand(h).offen);
    const zurueck = liste.filter((h) => this._hStand(h).status === "spaeter");
    const zu = liste.filter((h) => this._hStand(h).zu);
    this._hOffen = offen.map((h) => h.id); // was „Alle …“ und „Alle auswählen“ meinen: die offenen, die gerade zu sehen sind
    if (!offen.length) { this._hWahl = null; this._hAlleSicher = false; }
    return `<h3 class="h-ueberschrift" data-anker="hinweise">Hinweise${offen.length ? ` <span class="zahl">${offen.length}</span>` : ""}</h3>
      ${this._hLeisteHtml(offen.length, "oben")}
      ${offen.map((h) => this._hinweis(h)).join("") || `<div class="leer klein">Alle Hinweise sind abgehakt 👍</div>`}
      ${this._hWahl && offen.length > 3 ? this._hLeisteHtml(offen.length, "unten") : ""}
      ${this._hBereichHtml("spaeter", "Zurückgestellt", zurueck, "mdi:alarm-snooze")}
      ${this._hBereichHtml("erledigt", "Erledigt", zu, "mdi:check-all")}`;
  }

  _hGewaehlt() { return (this._hOffen || []).filter((id) => this._hWahl?.has(id)); }

  /* Leiste über den offenen Hinweisen (ab 1.8.0): „Alle als erledigt markieren“ (mit Nachfrage) und „Auswählen“. In der
     Auswahl: alle, keins, die ausgewählten als erledigt oder in einen anderen Zustand – bei langen Listen auch unten. */
  _hLeisteHtml(n, wo) {
    if (!n) return "";
    const anker = `data-anker="h-leiste:${wo}"`;
    const bereich = this._bereich ? (this._d.bereiche || []).find((b) => b.id === this._bereich)?.name || "" : "";
    if (!this._hWahl) {
      if (this._hAlleSicher) return `<div class="h-leiste frage" ${anker}><span>${n === 1 ? "Den einen Hinweis" : `Alle ${n} Hinweise`}${bereich ? ` im Bereich „${esc(bereich)}“` : ""} als erledigt markieren?</span><span class="knoepfe"><button class="knopf klein" data-aktion="h-alle-ja"><ha-icon icon="mdi:check-all"></ha-icon>Ja, ${n === 1 ? "erledigt" : "alle erledigt"}</button><button class="knopf klein flach" data-aktion="h-alle-nein">Nein</button></span></div>`;
      return `<div class="h-leiste" ${anker}><button class="knopf klein flach" data-aktion="h-alle" title="Alle offenen Hinweise dieser Liste abhaken – mit Nachfrage"><ha-icon icon="mdi:check-all"></ha-icon>Alle als erledigt markieren</button><button class="knopf klein flach" data-aktion="h-wahl-an" title="Einzelne Hinweise anhaken und zusammen abhaken"><ha-icon icon="mdi:checkbox-multiple-marked-outline"></ha-icon>Auswählen</button></div>`;
    }
    const k = this._hGewaehlt().length;
    const aus = k ? "" : " disabled";
    const andere = AUFGABE_STATUS.filter(([s]) => !["offen", "erledigt"].includes(s)).map(([s, name]) => `<option value="${s}">${esc(name)}</option>`).join("");
    return `<div class="h-leiste wahl" ${anker}><b class="h-anzahl">${k} von ${n} ausgewählt</b>
      <button class="knopf klein flach" data-aktion="h-wahl-alle"${k === n ? " disabled" : ""}><ha-icon icon="mdi:checkbox-multiple-marked"></ha-icon>Alle auswählen</button>
      <button class="knopf klein flach" data-aktion="h-wahl-keins"${aus}><ha-icon icon="mdi:checkbox-multiple-blank-outline"></ha-icon>Keins auswählen</button>
      <button class="knopf klein" data-aktion="h-wahl-erledigt"${aus}><ha-icon icon="mdi:check-all"></ha-icon>${k > 1 ? `${k} ausgewählte` : "Ausgewählten"} als erledigt markieren</button>
      <select class="st-wahl h-mehr-wahl" title="Die ausgewählten Hinweise in einen anderen Zustand setzen"${aus}><option value="">anderer Zustand …</option>${andere}</select>
      <button class="knopf klein flach" data-aktion="h-wahl-aus" title="Auswahl beenden, ohne etwas zu ändern"><ha-icon icon="mdi:close"></ha-icon>Fertig</button></div>`;
  }

  // Zugeklappter Bereich als Balken – offen mit „… zuklappen“ auch am Ende (wie im peBs Assistenten)
  _hBereichHtml(key, titel, liste, icon) {
    if (!liste.length) return "";
    const auf = this._hBereich.has(key);
    const oben = `<button class="aufklapp bereich grau" data-aktion="h-bereich" data-wert="${key}" data-anker="h-bereich:${key}"${PebsKlappen.kopf(auf, true)}><ha-icon icon="${icon}"></ha-icon><span class="ek-text">${titel} <span class="zahl">${liste.length}</span></span></button>`;
    if (!auf) return oben;
    return `${oben}${liste.map((h) => this._hinweis(h)).join("")}${PebsKlappen.fuss(`data-aktion="h-bereich" data-wert="${key}"`, `„${titel}“ zuklappen`)}`;
  }

  _hinweis(h) {
    const art = { info: "info", pruefen: "pruefen", warnung: "warnung" }[h.art] || "info";
    const hid = h.id;
    const s = this._hStand(h);
    const st = s.status || "offen";
    const zu = !!s.zu;
    const ohneTun = zu ? STATUS_OHNE_TUN[st] || "" : "";
    const zustand = st !== "offen" ? `Stand: ${STATUS_NAME[st] || st}${s.spaeter ? ` – kommt am ${datum(s.spaeter)} wieder` : ""}` : "";
    const zaehler = h.zustand ? "" : [h.heute ? `heute ${fmtZahl(h.heute, 0)}` : "", `7 Tage ${fmtZahl(h.woche, 0)}`, `zuletzt ${zeitpunkt(h.zuletzt)}`].filter(Boolean).join(" · ");
    const beispiel = (h.beispiele || [])[0]?.text || "";
    // Offene Hinweise darf Claude abhaken, wenn du in der Rückfrage sagst, dass es für dich erledigt ist
    const erledigen = zu ? null : { domain: DOMAIN, ziel: `hinweis:${hid}`, was: `Hinweis „${h.titel}“` };
    const wg = PebsWeitergeben.knoepfe(this, { id: `hinweis:${hid}`, titel: h.titel, text: PebsWeitergeben.text(h.text, h.wissen?.satz || "", (h.tun || []).length ? `Was tun: ${(h.tun || []).map((t, i) => `${i + 1}. ${t}`).join(" ")}` : "", zaehler ? `Im Log: ${zaehler}` : "", beispiel ? `Beispiel: ${beispiel}` : "", zustand), quelle: HERKUNFT, tags: ["Home Assistant"], erledigen });
    const haken = `<button class="haken ${zu ? "an" : ""} ${ohneTun ? "ohne-tun" : ""}" data-aktion="h-haken" data-id="${esc(hid)}" data-wert="${zu ? "offen" : "erledigt"}" data-vorher="${esc(st)}" data-spaeter="${esc(s.spaeter || "")}" title="${zu ? `wieder öffnen (${esc(STATUS_NAME[st] || st)})` : "erledigt"}"><ha-icon icon="${zu ? ohneTun || "mdi:checkbox-marked-circle" : "mdi:checkbox-blank-circle-outline"}"></ha-icon></button>`;
    const inWahl = !!this._hWahl && this._tab === "hinweise" && !!s.offen;
    const gewaehlt = inWahl && this._hWahl.has(hid);
    const kasten = `<button class="haken wahl ${gewaehlt ? "an" : ""}" data-aktion="h-wahl" data-id="${esc(hid)}" role="checkbox" aria-checked="${gewaehlt}" title="${gewaehlt ? "nicht mehr auswählen" : "auswählen"}"><ha-icon icon="mdi:${gewaehlt ? "checkbox-marked" : "checkbox-blank-outline"}"></ha-icon></button>`;
    const chips = [
      h.wieder && !zu ? `<span class="chip wieder" title="War abgehakt und steht seit ${esc(zeitpunkt(h.wieder))} wieder im Log"><ha-icon icon="mdi:restore-alert"></ha-icon>wieder da</span>` : "",
      s.wieder ? `<span class="chip wieder" title="War bis ${esc(datum(s.wieder))} zurückgestellt"><ha-icon icon="mdi:alarm"></ha-icon>wieder da</span>` : "",
      st === "spaeter" ? `<span class="chip spaeter" title="Zurückgestellt – bis dahin unter „Zurückgestellt“"><ha-icon icon="mdi:alarm-snooze"></ha-icon>kommt ${esc(tagText(s.spaeter))} wieder</span><button class="link klein-link" data-aktion="h-zurueckholen" data-id="${esc(hid)}" data-spaeter="${esc(s.spaeter)}">jetzt zurückholen</button>` : "",
      zu ? `<span class="chip ${st === "erledigt" ? "gut" : ""}"${s.notiz ? ` title="${esc(s.notiz)}"` : ""}>${esc(STATUS_NAME[st] || st)}${s.zeit ? ` ${esc(datum(s.zeit))}` : ""}${s.von === "claude" ? " · von Claude" : ""}</span>` : "",
      `<select class="st-wahl st-${esc(st)}" data-pebs-aw-neu data-hinweis="${esc(hid)}" data-vorher="${esc(st)}" data-spaeter="${esc(s.spaeter || "")}" title="Zustand ändern">${statusWahl(st, s.spaeter, s.eigen)}</select>`,
    ].join("");
    const farbe = { warnung: STATUS.kritisch, pruefen: STATUS.ernst, info: this._farben[0] }[art];
    const kopfzeile = `<div class="h-meta"><span class="bchip"><ha-icon icon="${esc((this._d.bereiche || []).find((b) => b.id === h.bereich)?.icon || "mdi:circle-small")}"></ha-icon>${esc(h.bereich_name || "")}</span>${this._status(art === "warnung" ? "kritisch" : art, ART_NAME[art], art === "warnung" ? "mdi:alert" : art === "pruefen" ? "mdi:magnify-scan" : "mdi:information-outline")}${zaehler ? `<span class="klein">${esc(zaehler)}</span>` : ""}${zu ? "" : this._verlauf(h.verlauf, farbe)}</div>`;
    const tun = (h.tun || []).length && !zu ? `<div class="h-tun"><b>Was tun:</b><ol>${h.tun.map((t) => `<li>${esc(t)}</li>`).join("")}</ol></div>` : "";
    return `<div class="hinweis-box ${art}${zu ? " zu" : ""}${ohneTun ? " ohne-tun" : ""}${st === "spaeter" ? " zurueck" : ""}${gewaehlt ? " gewaehlt" : ""}" data-anker="hinweis:${esc(hid)}">${inWahl ? kasten : haken}
      <div class="h-inhalt"><div class="h-titel"><ha-icon icon="${esc(h.icon || "mdi:information-outline")}"></ha-icon><b>${esc(h.titel)}</b></div>
        ${kopfzeile}
        <p>${esc(h.text)}</p>${wissenHtml(h)}${tun}
        ${this._hDetailsHtml(h, hid)}
        <div class="chips h-chips">${chips}</div>
        ${zu ? "" : `<div class="knoepfe">${this._umsetzen(`den Hinweis „${h.titel}“`, `hinweis: ${hid}`, `Wenn es behoben ist, hak ihn mit ${DOMAIN}.hinweis_antwort ab (id: ${hid}, status: erledigt).`)}</div>`}
        ${this._hSpaeter?.id === hid ? this._hSpaeterHtml(hid) : ""}
        ${wg}${this._verbundHtml(`hinweis:${hid}`)}</div></div>`;
  }

  /* Beispiele unter einem Hinweis: zugeklappt eine Kurzzeile, aufgeklappt die letzten Logzeilen und was genannt wurde. */
  _hDetailsHtml(h, hid) {
    const bsp = h.beispiele || [];
    const werte = Object.entries(h.werte || {}).filter(([, v]) => (v || []).length);
    if (!bsp.length && !werte.length) return "";
    const auf = this._hDetails.has(hid);
    const kurz = [bsp.length ? mz(bsp.length, "Beispiel aus dem Log", "Beispiele aus dem Log") : "", ...werte.map(([k, v]) => `${WERT_NAME[k] || k}: ${v.length}`)].filter(Boolean).join(" · ");
    const inhalt = auf ? `<div class="h-dinhalt">
      ${werte.map(([k, v]) => `<div class="h-teil"><div class="h-teil-kopf">${esc(WERT_NAME[k] || k)}</div><div class="chips">${v.slice().reverse().map((x) => `<span class="chip breit-chip">${esc(x)}</span>`).join("")}</div></div>`).join("")}
      ${bsp.length ? `<div class="h-teil"><div class="h-teil-kopf"><ha-icon icon="mdi:text-box-outline"></ha-icon>Zuletzt im Log</div>${bsp.map((b) => `<div class="h-log"><span class="t-datum">${esc(zeitpunkt(b.zeit))}</span><pre>${esc(b.text)}</pre></div>`).join("")}</div>` : ""}
      ${h.erst ? `<div class="klein">Zum ersten Mal gesehen: ${esc(zeitpunkt(h.erst))} · insgesamt ${fmtZahl(h.anzahl, 0)}-mal in den letzten 30 Tagen.</div>` : ""}</div>` : "";
    return `<div class="h-details${auf ? " auf" : ""}"><div class="h-dkopf" data-aktion="h-details" data-id="${esc(hid)}"${PebsKlappen.kopf(auf, true)} tabindex="0" title="${auf ? "Zuklappen" : "Logzeilen dazu zeigen"}"><ha-icon icon="mdi:text-box-search-outline"></ha-icon><span><b>Details:</b> ${esc(kurz)}</span></div>${inhalt}${auf ? PebsKlappen.fuss(`data-aktion="h-details" data-id="${esc(hid)}"`) : ""}</div>`;
  }

  /* Wann soll der Hinweis wiederkommen? Ein Tipp auf einen Tag stellt ihn zurück, ein eigener Tag mit „Übernehmen“. */
  _hSpaeterHtml(hid) {
    const knopf = ([text, tag]) => { const t = tag(); return `<button class="knopf klein" data-aktion="h-spaeter-setzen" data-id="${esc(hid)}" data-wert="${t}">${text} <small>${esc(tagText(t))}</small></button>`; };
    return `<div class="spaeter-form" data-anker="h-spaeter:${esc(hid)}">
      <div class="klein"><ha-icon icon="mdi:alarm-snooze"></ha-icon>Wann soll der Hinweis wiederkommen? Bis dahin steht er zugeklappt unter „Zurückgestellt“, ab dem Tag wieder oben – mit „wieder da“.</div>
      <div class="knoepfe">${SPAETER_WAHL.map(knopf).join("")}</div>
      <div class="sf-zeile"><input type="date" name="h-spaeter-datum" min="${tagPlus(1)}" max="${tagPlus(730)}" value="${esc(this._hSpaeter?.tag || "")}" aria-label="Eigener Tag">
        <button class="knopf klein" data-aktion="h-spaeter-datum" data-id="${esc(hid)}">Übernehmen</button>
        <button class="knopf klein flach" data-aktion="h-spaeter-abbrechen">Abbrechen</button></div>
    </div>`;
  }

  async _hAntwort(id, status, spaeter = "", zurueck = null) {
    const r = await this._dienst("hinweis_antwort", { id, status, ...(spaeter ? { spaeter } : {}) });
    if (!r) return;
    if (r.ok === false) { this._meldung(r.fehler || "Nicht gespeichert."); return; }
    this._hSpaeter = null;
    const v = zurueck || r.vorher || { status: "offen", spaeter: "" };
    this._hZurueck = { id, status: v.status === "spaeter" && v.spaeter ? "spaeter" : v.status || "offen", spaeter: v.status === "spaeter" ? v.spaeter || "" : "" };
    this._hZurueck.text = this._hZurueck.status === "spaeter" ? `Wieder zurückgestellt – kommt ${tagText(this._hZurueck.spaeter)} wieder.` : `Wieder „${STATUS_NAME[this._hZurueck.status] || this._hZurueck.status}“.`;
    this._meldung(r.text || "Gespeichert.", { aktion: "h-zurueck", text: "Rückgängig" });
  }

  // Mehrere Hinweise auf einmal setzen („Alle als erledigt“, Auswahl) – ein Aufruf, einmal speichern, mit „Rückgängig“
  async _hMehrere(ids, status) {
    if (!ids.length) { this._meldung("Erst Hinweise auswählen."); return; }
    this._hAlleSicher = false;
    const r = await this._dienst("hinweise_antwort", { ids, status });
    if (!r) { this._render(); return; }
    if (r.ok === false) { this._meldung(r.fehler || "Nicht gespeichert."); this._render(); return; }
    this._hWahl = null;
    this._hSpaeter = null;
    const zurueck = (r.geaendert || []).map((g) => ({ id: g.id, status: g.vorher?.status || "offen", ...(g.vorher?.status === "spaeter" && g.vorher.spaeter ? { spaeter: g.vorher.spaeter } : {}) }));
    this._hMehrZurueck = zurueck.length ? zurueck : null;
    this._meldung(r.text || "Gespeichert.", zurueck.length ? { aktion: "h-zurueck-mehr", text: "Rückgängig" } : null);
    this._render();
  }

  async _hStatusWahl(el) {
    const id = el.dataset.hinweis;
    const vorher = el.dataset.vorher || "offen";
    const wahl = el.selectedOptions && el.selectedOptions[0];
      const neu = wahl && wahl.hasAttribute("data-pebs-aw-eigen") ? `eigen:${el.value.trim()}` : el.value; // neu eingetippt = eigene Antwort
    el.blur();
    const zurueck = { status: vorher, spaeter: el.dataset.spaeter || "" };
    if (neu === "spaeter") { // erst den Tag wählen – ein Tipp darauf stellt zurück
      el.value = vorher;
      this._hSpaeter = { id, tag: "", vorher: zurueck };
      this._render();
      PebsPosition.zeigen(this.shadowRoot.querySelector(`[data-anker="h-spaeter:${CSS.escape(id)}"]`), { ganz: true });
      return;
    }
    if (neu === vorher) return;
    await this._hAntwort(id, neu, "", zurueck);
  }

  async _hAktion(a, el) {
    const id = el.dataset.id;
    if (a === "h-haken") { await this._hAntwort(id, el.dataset.wert, "", { status: el.dataset.vorher || "offen", spaeter: el.dataset.spaeter || "" }); return; }
    if (a === "h-zurueckholen") { await this._hAntwort(id, "offen", "", { status: "spaeter", spaeter: el.dataset.spaeter || "" }); return; }
    if (a === "h-spaeter-setzen") { await this._hAntwort(id, "spaeter", el.dataset.wert, this._hSpaeter?.vorher); return; }
    if (a === "h-spaeter-datum") {
      const tag = this.shadowRoot.querySelector('input[name="h-spaeter-datum"]')?.value || this._hSpaeter?.tag || "";
      if (!tag || tag < tagPlus(1)) { this._meldung("Bitte einen Tag ab morgen wählen."); return; }
      await this._hAntwort(id, "spaeter", tag, this._hSpaeter?.vorher);
      return;
    }
    if (a === "h-spaeter-abbrechen") { this._hSpaeter = null; this._render(); return; }
    if (a === "h-zurueck") {
      const z = this._hZurueck;
      if (!z) return;
      this._hZurueck = null;
      const r = await this._dienst("hinweis_antwort", { id: z.id, status: z.status, ...(z.status === "spaeter" ? { spaeter: z.spaeter } : {}) });
      if (r) this._meldung(r.ok === false ? r.fehler || "Nicht zurückgesetzt." : z.text);
      return;
    }
    if (a === "h-alle") { this._hAlleSicher = true; this._render(); return; }
    if (a === "h-alle-nein") { this._hAlleSicher = false; this._render(); return; }
    if (a === "h-alle-ja") { await this._hMehrere(this._hOffen || [], "erledigt"); return; }
    if (a === "h-wahl-an") { this._hWahl = new Set(); this._hAlleSicher = false; this._render(); return; }
    if (a === "h-wahl-aus") { this._hWahl = null; this._render(); return; }
    if (a === "h-wahl-alle") { this._hWahl = new Set(this._hOffen || []); this._render(); return; }
    if (a === "h-wahl-keins") { this._hWahl = new Set(); this._render(); return; }
    if (a === "h-wahl") {
      if (!this._hWahl) return;
      if (this._hWahl.has(id)) this._hWahl.delete(id); else this._hWahl.add(id);
      this._render();
      return;
    }
    if (a === "h-wahl-erledigt") { await this._hMehrere(this._hGewaehlt(), "erledigt"); return; }
    if (a === "h-zurueck-mehr") {
      const z = this._hMehrZurueck;
      if (!z) return;
      this._hMehrZurueck = null;
      const r = await this._dienst("hinweise_antwort", { eintraege: z });
      if (r) this._meldung(r.ok === false ? r.fehler || "Nicht zurückgesetzt." : `${z.length === 1 ? "1 Hinweis steht" : `${z.length} Hinweise stehen`} wieder wie vorher.`);
      return;
    }
    if (a === "h-bereich") {
      const k = el.dataset.wert;
      if (this._hBereich.has(k)) this._hBereich.delete(k); else this._hBereich.add(k);
      this._render();
      PebsPosition.zeigen(this.shadowRoot.querySelector(`[data-anker="h-bereich:${CSS.escape(k)}"]`));
      return;
    }
    if (a === "h-details") {
      if (this._hDetails.has(id)) this._hDetails.delete(id); else this._hDetails.add(id);
      this._render();
    }
  }

  // peBs-Verbund: „Dazu in anderen Integrationen“ – Claude-Fragen und Aufgaben aus „Weitergeben“ (gleicher Schlüssel)
  _verbundHtml(id, bezuege = []) {
    const schluessel = PebsWeitergeben.schluessel({ quelle: HERKUNFT, id });
    return PebsVerbund.html(this, { herkunft: DOMAIN, id, schluessel, bezuege });
  }

  _bereichHinweise(bereich) {
    const liste = (this._d.hinweise || []).filter((h) => h.bereich === bereich && !this._hStand(h).zu);
    if (!liste.length) return `<h3>Hinweise dazu</h3><div class="leer klein">Keine offenen Hinweise in diesem Bereich 👍</div>`;
    return `<h3 class="h-ueberschrift">Hinweise dazu <span class="zahl">${liste.length}</span></h3>${liste.map((h) => this._hinweis(h)).join("")}`;
  }

  // ------------------------------------------------------------------ Reiter: Sicherheit

  _tab_sicherheit() {
    const s = this._d.sicherheit || {};
    const z = s.zugriffe || { adressen: [], verlauf: [] };
    const sperre = s.sperre || {};
    const kacheln = `<div class="kacheln">
      ${this._kachel("Abgewiesen heute", fmtZahl(z.heute || 0, 0), "Anmeldungen und Anfragen", "mdi:shield-alert-outline")}
      ${this._kachel("Von außen", fmtZahl(z.aussen_woche || 0, 0), "in 7 Tagen", "mdi:earth")}
      ${this._kachel("Aus dem Heimnetz", fmtZahl(z.heim_woche || 0, 0), "in 7 Tagen", "mdi:home-outline")}
      ${this._kachel("Gesperrte Adressen", sperre.an ? fmtZahl((sperre.gesperrt || []).length, 0) : "–", sperre.an ? `Sperre nach ${fmtZahl(sperre.schwelle, 0)} Versuchen` : "Sperre ist aus", sperre.an ? "mdi:shield-check-outline" : "mdi:shield-off-outline")}
    </div>`;
    const verlauf = z.verlauf || [];
    const f = this._farben;
    const diagramm = this._karte("Abgewiesene Zugriffe je Tag", verlauf.some((v) => v.aussen || v.heim)
      ? `${this._legende([["von außen", f[1]], ["aus dem Heimnetz", f[0]]])}${this._saeulen({ labels: verlauf.map((v) => tagKurz(v.tag)), reihen: [{ name: "aus dem Heimnetz", farbe: f[0], werte: verlauf.map((v) => v.heim) }, { name: "von außen", farbe: f[1], werte: verlauf.map((v) => v.aussen) }] })}${this._tabelle(["Tag", "von außen", "aus dem Heimnetz"], verlauf.slice().reverse().map((v) => [esc(datum(v.tag)), fmtZahl(v.aussen, 0), fmtZahl(v.heim, 0)]))}`
      : `<div class="leer klein">In den letzten 14 Tagen wurde nichts abgewiesen.</div>`, "letzte 14 Tage");
    const adressen = z.adressen || [];
    const tabelle = adressen.length ? `<div class="tab-scroll"><table class="adressen"><thead><tr><th>Adresse</th><th class="zahl">7 Tage</th><th>zuletzt</th><th>wollte</th></tr></thead><tbody>${adressen.map((a) => `<tr><td><b>${esc(a.ip)}</b>${a.host ? `<br><span class="klein">${esc(a.host)}</span>` : ""}<br>${this._status(a.art === "heim" ? "info" : "pruefen", a.art === "heim" ? "Heimnetz" : a.art === "aussen" ? "von außen" : "unklar", a.art === "heim" ? "mdi:home-outline" : "mdi:earth")}${(sperre.gesperrt || []).includes(a.ip) ? ` ${this._status("gut", "gesperrt", "mdi:lock-outline")}` : ""}</td><td class="zahl">${fmtZahl(a.woche, 0)}<br><span class="klein">gesamt ${fmtZahl(a.anzahl, 0)}</span></td><td>${esc(zeitpunkt(a.zuletzt))}</td><td class="ziel">${(a.dienste || []).filter((x) => x !== "Web").map((x) => `<span class="chip">${esc(x)}</span> `).join("")}${(a.urls || []).slice(-3).map((u) => `<code>${esc(u)}</code>`).join("<br>")}${a.agent ? `<div class="klein agent">${esc(a.agent)}</div>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="leer klein">Keine abgewiesenen Zugriffe in den letzten 30 Tagen.</div>`;
    const benutzer = s.benutzer || [];
    const btab = benutzer.length ? `<div class="tab-scroll"><table><thead><tr><th>Benutzer</th><th>Rechte</th><th>Zweiter Faktor</th><th>Zugriff</th></tr></thead><tbody>${benutzer.map((b) => `<tr><td><b>${esc(b.name)}</b></td><td>${b.inhaber ? "Inhaber" : b.admin ? "Administrator" : "Benutzer"}</td><td>${b.mfa ? this._status("gut", "eingerichtet", "mdi:check") : this._status(b.admin && !b.nur_heimnetz ? "pruefen" : "info", "fehlt", "mdi:close")}</td><td>${b.nur_heimnetz ? "nur im Heimnetz" : "auch von außen"}</td></tr>`).join("")}</tbody></table></div>` : "";
    return `${kacheln}
      <div class="box sperre"><h4>Automatische Sperre</h4><p>${sperre.unbekannt ? "Der Stand der Sperre ließ sich nicht lesen." : sperre.an ? `${this._status("gut", "eingeschaltet", "mdi:shield-check-outline")} Nach ${fmtZahl(sperre.schwelle, 0)} falschen Anmeldungen wird eine Adresse gesperrt.${(sperre.gesperrt || []).length ? ` Gesperrt: ${sperre.gesperrt.map((x) => `<code>${esc(x)}</code>`).join(", ")}` : " Bisher ist keine Adresse gesperrt."}` : `${this._status("pruefen", "ausgeschaltet", "mdi:shield-off-outline")} Eine Adresse kann beliebig oft probieren – wie es eingeschaltet wird, steht im Hinweis dazu.`}</p></div>
      ${diagramm}
      <h3>Adressen mit abgewiesenen Zugriffen</h3>${tabelle}
      ${btab ? `<h3>Benutzer und zweiter Faktor</h3>${btab}` : ""}
      ${this._bereichHinweise("sicherheit")}
      ${this._hilfe("sicherheit", "Erklärung: Was bedeuten abgewiesene Zugriffe?", [
        "<b>Abgewiesen heißt: nicht hereingekommen.</b> Home Assistant schreibt eine Zeile, wenn jemand ohne gültige Anmeldung etwas abruft. Hier steht, von welcher Adresse, wie oft und was abgerufen werden sollte.",
        "<b>Von außen</b> sind meist automatische Suchprogramme, die das ganze Internet nach offenen Türen abklopfen – einzelne Versuche auf Adressen wie <code>/api/</code> sind normal, wenn Home Assistant aus dem Internet erreichbar ist. Auffällig ist eine Adresse, die es am selben Tag oft probiert: Dann gibt es einen eigenen Hinweis mit Warnung.",
        "<b>Aus dem Heimnetz</b> ist es fast immer ein eigenes Gerät mit abgelaufener Anmeldung: ein Tablet an der Wand, eine alte App, ein Skript mit altem Zugangsschlüssel. Die Adresse zeigt, welches Gerät es ist (in der FRITZ!Box unter Heimnetz nachsehen).",
        "<b>Automatische Sperre:</b> Home Assistant kann Adressen nach mehreren falschen Anmeldungen sperren. Das ist ab Werk aus; der Hinweis „Keine automatische Sperre“ beschreibt die zwei Zeilen dafür.",
        "<b>Zweiter Faktor:</b> Für Administratoren, die auch von außen hereinkommen, ist ein Code aus einer App der wirksamste Schutz gegen ein erratenes Passwort.",
        "<b>Auch mitgezählt:</b> falsche Anmeldungen am Terminal (SSH) und Geräte, die der MQTT-Broker abweist – wenn die Journale der Apps gelesen werden.",
        "<b>Nicht erkennbar</b> ist, was vor Home Assistant abgefangen wird (Router, vorgeschalteter Dienst), und was sich mit gültigen Zugangsdaten anmeldet. Angemeldete Geräte stehen im Benutzerprofil unter „Sicherheit“ → Aktualisierungstoken.",
      ])}`;
  }

  // ------------------------------------------------------------------ Reiter: Tempo

  /* Stillstände (ab 1.5.0): Kacheln und Liste, die neuesten oben. */
  _stillstand() {
    const s = this._d.stillstand;
    if (!s) return "";
    const art = { speicher: ["Speicher aufräumen", "mdi:broom"], programm: ["Programm", "mdi:cog-outline"], unklar: ["unklar", "mdi:help-circle-outline"] };
    const sp = s.speicher_heute || {};
    const e = s.entlastet; // ab 1.7.0
    const an = (this._d.einstellungen || {}).speicher_entlasten;
    const zeigen = s.liste.slice(0, this._sAlle ? 60 : 8);
    const zeilen = zeigen.map((f) => {
      const [name, icon] = art[f.ursache] || art.unklar;
      return `<div class="n-punkt"><ha-icon icon="${icon}"></ha-icon><div><b>${esc(zeitpunkt(f.zeit))} Uhr · ${esc(sek(f.dauer))}</b> <span class="chip">${esc(f.ursache === "programm" && f.name ? f.name : name)}</span>${f.start ? ` <span class="chip">beim Start</span>` : ""}${f.stelle ? `<div class="n-text">${esc(f.stelle)}</div>` : ""}</div></div>`;
    }).join("");
    const arten = Object.entries(s.arten || {}).map(([k, v]) => `${(art[k] || art.unklar)[0]}: ${fmtZahl(v.anzahl, 0)}-mal, zusammen ${sek(v.summe)}`).join(" · ");
    const hk = this._hilfeK("stillstand", "Stillstände von Home Assistant", [
        "<b>Was gemessen wird:</b> Zweimal in der Sekunde wird geprüft, ob Home Assistant noch reagiert. Bleibt es länger als eine Sekunde stehen, steht das hier mit Uhrzeit, Dauer und Ursache. So lange reagieren auch Schalter und Automationen nicht.",
        "<b>Speicher aufräumen:</b> Home Assistant räumt seinen Arbeitsspeicher von Zeit zu Zeit auf und hält dabei alles an. Je mehr Daten die Integrationen im Speicher halten, desto länger dauert es.",
        "<b>Speicher entlastet (neu in 1.7):</b> Frühestens zehn Minuten nach dem Start, gleich nach dem nächsten gründlichen Aufräumen, werden alle dauerhaft gebrauchten Daten vom Aufräumen ausgenommen. Danach geht es viel schneller. Die Kachel zeigt, wie lange das Aufräumen davor und seitdem gedauert hat. Es gilt bis zum nächsten Neustart, danach beginnt es von vorn.",
        "<b>Ausschalten:</b> Einstellungen → Geräte & Dienste → peBs Logs-Auswertung → Konfigurieren → „Aufräumen des Arbeitsspeichers entlasten“. Das wirkt sofort. Die Entlastung gilt für ganz Home Assistant und kann etwas mehr Arbeitsspeicher kosten.",
        "<b>Programm:</b> Eine Integration hat zu lange am Stück gerechnet. Genannt werden die Integration und die Stelle, an der sie dabei gesehen wurde.",
        "<b>Unklar:</b> Weder das eine noch das andere wurde gesehen, zum Beispiel wenn das ganze Gerät ausgelastet war.",
        "<b>„beim Start“:</b> Während Home Assistant hochfährt, sind Stillstände normal.",
        "<b>Aufbewahrt</b> werden 30 Tage, höchstens 300 Stillstände. Die Messung selbst kostet praktisch nichts.",
      ]);
    return `<h3 class="hk-kopf">Stillstände${hk.knopf}</h3>${hk.text}<div class="kacheln">
      ${this._kachel("Heute", fmtZahl(s.heute, 0), `7 Tage: ${fmtZahl(s.woche, 0)}`, "mdi:pause-octagon-outline")}
      ${this._kachel("Längster", s.laengster ? esc(sek(s.laengster)) : "–", "in 7 Tagen", "mdi:timer-alert-outline")}
      ${this._kachel("Speicher aufgeräumt", `${fmtZahl(sp.anzahl || 0, 0)}<small>-mal heute</small>`, sp.anzahl ? `längstes Mal ${esc(sek(sp.laengste))}` : "", "mdi:broom")}
      ${an ? this._kachel("Speicher entlastet", e ? esc(zeitpunkt(e.zeit)) : "wartet", e ? `davor ${esc(sek(e.vorher))}, ${e.anzahl ? `seitdem höchstens ${esc(sek(e.laengste))}` : "seitdem kaum messbar"}` : "ab 10 min nach dem Start", "mdi:feather") : ""}
    </div>${this._karte("Die letzten Stillstände", zeilen ? `${zeilen}${s.liste.length > 8 ? `<button class="aufklapp fuss-knopf grau" data-aktion="n-stillstand"${this._sAlle ? "" : " data-pebs-weiter"}><span>${this._sAlle ? "Weniger zeigen" : `Alle ${s.liste.length} zeigen`}</span><ha-icon icon="mdi:chevron-double-${this._sAlle ? "up" : "down"}"></ha-icon></button>` : ""}` : `<div class="leer klein">Noch kein Stillstand über eine Sekunde gemessen 👍</div>`, esc(arten) || "gemessen wird seit Version 1.5")}`;
  }

  _tab_tempo() {
    const starts = this._d.starts || [];
    const letzter = starts[0];
    const f = this._farben;
    const balken = letzter ? this._karte(`Start am ${zeitpunkt(letzter.zeit)}`, `${this._balken((letzter.laengste || []).slice(0, 12).map(([name, s]) => ({ name, wert: s, farbe: s >= 20 ? STATUS.ernst : f[0], tip: `<div class="tk">${esc(name)}</div><div class="tz"><b>${esc(sek(s))}</b> beim Start</div>` })), { fmt: sek, nameBreite: 150 })}${this._tabelle(["Integration", "Sekunden"], (letzter.laengste || []).map(([n, s]) => [esc(n), fmtZahl(s, 1)]))}`, `die langsamsten von ${fmtZahl(letzter.anzahl, 0)} Integrationen · orange ab 20 Sekunden`) : `<div class="leer klein">Die Startzeiten werden beim nächsten Neustart von Home Assistant gemessen.</div>`;
    const verlauf = starts.length > 1 ? this._karte("Die letzten Starts", `${this._saeulen({ labels: starts.slice().reverse().map((s) => tagKurz(s.zeit)), reihen: [{ name: "Summe aller Integrationen", farbe: f[0], werte: starts.slice().reverse().map((s) => s.summe) }], fmt: (v) => `${fmtZahl(v, 0)} s`, hoehe: 180 })}${this._tabelle(["Start", "Summe", "langsamste"], starts.map((s) => [esc(zeitpunkt(s.zeit)), sek(s.summe), esc((s.laengste || [[]])[0][0] || "–")]))}`, "Summe der Einrichtungszeiten – viele laufen gleichzeitig, der Start selbst ist kürzer") : "";
    return `${this._stillstand()}${balken}${verlauf}
      ${this._bereichHinweise("tempo")}
      ${this._hilfe("tempo", "Erklärung: Was bremst Home Assistant?", [
        "<b>Blockierende Aufrufe:</b> Home Assistant arbeitet alles in einer Schleife ab. Liest eine Integration darin eine Datei oder wartet auf das Netz, steht in dieser Zeit alles andere – Schalter reagieren verzögert, Automationen starten später. Home Assistant meldet das als „blocking call“ und nennt die Integration.",
        "<b>Langsame Abfragen:</b> Braucht eine Abfrage länger als ihr eigener Takt oder länger als 10 Sekunden, hängt meist das Gerät oder der Dienst dahinter.",
        "<b>Langsamer Start:</b> Das Diagramm zeigt, welche Integrationen beim letzten Start am längsten gebraucht haben. Über 20 Sekunden gibt es einen Hinweis. Lange Zeiten sind oft Geräte, die nicht erreichbar waren.",
        "<b>Übersprungene Läufe:</b> „Already running“ heißt, eine Automation wurde erneut ausgelöst, während sie noch lief, und der neue Lauf fiel weg. Entweder läuft sie zu lange (Warten, Verzögerung) oder der Modus passt nicht.",
        "<b>Rückstau der Datenbank:</b> Kann der Recorder nicht schnell genug schreiben, gehen Verlaufsdaten verloren – meist bei zu vielen oder zu großen Zuständen oder einem langsamen Datenträger.",
        "<b>Was tun:</b> Bei eigenen Integrationen aus HACS hilft oft ein Update; sonst den Fehler beim Entwickler melden – der Hinweis nennt Datei und Zeile im Beispiel aus dem Log.",
      ])}`;
  }

  // ------------------------------------------------------------------ Reiter: Neustarts

  /* „Umsetzen lassen“ (wie in peBs Update-Überwachung): öffnet einen neuen Claude-Chat mit fertigem Auftrag. Claude holt
     sich die Einzelheiten selbst aus Home Assistant – im Auftrag stehen keine Logzeilen. */
  _umsetzen(was, abruf, ende) {
    const auftrag = `Sieh dir in meinem Home Assistant ${was} aus „peBs Logs-Auswertung“ an, finde die Ursache und behebe sie. Einzelheiten holst du mit dem Dienst ${DOMAIN}.daten (${abruf}). Liegt es an einer meiner peBs-Integrationen, ändere sie, teste, veröffentliche und installiere die neue Version. Starte Home Assistant nicht selbst neu, sondern trag den Neustart mit ${DOMAIN}.neustart (aktion: wunsch, chat, was) in die Neustart-Zentrale ein. ${ende}`;
    return `<a class="knopf klein" data-aktion="umsetzen" data-auftrag="${esc(auftrag)}" href="https://claude.ai/new?q=${encodeURIComponent(auftrag)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none"><ha-icon icon="mdi:auto-fix"></ha-icon>Umsetzen lassen</a>`;
  }

  _zGewaehlt() { return (this._d?.zentrale?.updates?.liste || []).filter((u) => this._zHaken.get(u.id) ?? u.empfohlen); }

  /* Offene Updates mit Haken – was davon vor dem Neustart installiert wird (ab 1.6). */
  _zUpdates(z) {
    const u = z.updates;
    if (!u) return "";
    const an = new Set(this._zGewaehlt().map((x) => x.id));
    const zeilen = (u.liste || []).map((x) => `<label class="z-update"><input type="checkbox" data-zupdate="${esc(x.id)}"${an.has(x.id) ? " checked" : ""}><span class="z-text"><b>${esc(x.name)}</b> <span class="chip">${esc(x.art_name)}</span><span class="klein">${esc(x.von)} → ${esc(x.auf)}${x.hinweis ? ` · ${esc(x.hinweis)}` : ""}</span></span></label>`).join("");
    const suche = u.suche || {};
    return `<div class="z-updates"><b>Offene Updates${(u.liste || []).length ? ` <span class="zahl grau">${u.liste.length}</span>` : ""}</b>
      ${zeilen || `<div class="klein">Keine offenen Updates bekannt.</div>`}
      ${(u.andere || []).length ? `<div class="klein">Außerdem offen, hat mit dem Neustart nichts zu tun: ${u.andere.map(esc).join(", ")}.</div>` : ""}
      ${suche.hinweis ? `<div class="klein" style="color:${STATUS.ernst}">${esc(suche.hinweis)}</div>` : ""}
      <div class="z-knoepfe"><button class="knopf flach klein" data-aktion="z-suchen" data-pebs-ak="${suche.laeuft ? "laeuft" : ""}" data-pebs-ak-text="Suche läuft …|Gesucht|Nicht alles geprüft"><ha-icon icon="mdi:refresh"></ha-icon>Nach Updates suchen</button><span class="klein z-zeit">${esc(pebsStand(suche.zeit))}</span></div></div>`;
  }

  /* Ausgelöster Neustart: worauf er wartet, welches Update gerade läuft – oder warum er nicht stattfand. */
  _zAuftrag(a) {
    const PHASE = { wartet: ["mdi:timer-sand", "Neustart ausgelöst – wartet noch"], updates: ["mdi:package-down", "Updates werden installiert"],
      neustart: ["mdi:restart", "Home Assistant startet neu …"], letztes: ["mdi:package-up", "Letztes Update – danach startet alles neu"],
      abgebrochen: ["mdi:cancel", "Neustart abgebrochen"], abgelaufen: ["mdi:timer-off-outline", "Nicht neu gestartet"],
      fehler: ["mdi:alert-circle-outline", "Da ging etwas schief"], unterbrochen: ["mdi:alert-circle-outline", "Nicht neu gestartet"] };
    const STAND = { offen: ["mdi:circle-outline", "wartet"], laeuft: ["mdi:progress-download", "wird installiert …"], fertig: ["mdi:check-circle-outline", "installiert"], fehler: ["mdi:close-circle-outline", "fehlgeschlagen"] };
    const [icon, titel] = PHASE[a.phase] || PHASE.fehler;
    const zeilen = (a.updates || []).map((u) => { const [i, t] = STAND[u.stand] || STAND.offen; const text = u.stand === "offen" && !a.aktiv ? "nicht installiert" : t;
      return `<div class="z-schritt ${esc(u.stand)}"><ha-icon icon="${i}"></ha-icon><span class="z-text">${esc(u.name)} ${esc(u.auf)} – ${text}</span></div>`; }).join("");
    const knopf = !a.aktiv ? `<button class="knopf flach" data-aktion="z-abbrechen">Gelesen</button>`
      : ["wartet", "updates"].includes(a.phase) ? `<button class="knopf flach" data-aktion="z-abbrechen"><ha-icon icon="mdi:close"></ha-icon>Neustart abbrechen</button>` : "";
    return `<div class="z-auftrag${a.aktiv ? "" : " ernst"}"><div class="z-stand"><ha-icon icon="${icon}"></ha-icon><b>${titel}</b></div>${a.text ? `<div class="klein">${esc(a.text)}</div>` : ""}${zeilen}${knopf ? `<div class="z-knoepfe">${knopf}</div>` : ""}</div>`;
  }

  /* Neustart-Zentrale: Wünsche der Claude-Chats, wer noch arbeitet, ein Knopf für alle und wie der letzte lief. */
  _zentrale() {
    const z = this._d.zentrale;
    if (!z) return "";
    const w = z.wuensche || [];
    const fest = (z.hindernisse || []).filter((h) => h.fest);
    const arbeit = z.arbeit || [];
    const l = z.letzter || {};
    const zeile = (icon, kopf, text, art, chat) => `<div class="z-zeile"><ha-icon icon="${icon}"></ha-icon><div class="z-text"><b>${esc(kopf)}</b><div class="klein">${text}</div></div><button class="link" data-aktion="z-weg" data-art="${art}" data-chat="${esc(chat)}">entfernen</button></div>`;
    const wuensche = w.map((x) => zeile("mdi:restart-alert", x.chat, `${(x.was || []).map(esc).join(", ")} · ${esc(zeitpunkt(x.zeit))}`, "zurueckziehen", x.chat)).join("");
    const arbeiten = arbeit.map((x) => zeile("mdi:progress-wrench", `${x.chat} arbeitet noch`, `${x.was ? `${esc(x.was)} · ` : ""}höchstens bis ${esc(String(x.bis).slice(11, 16))} Uhr`, "fertig", x.chat)).join("");
    const auftrag = z.auftrag?.phase ? z.auftrag : null;
    const gewaehlt = this._zGewaehlt();
    const n = gewaehlt.length;
    const offen = (z.updates?.liste || []).length;
    let knopf;
    if (auftrag?.aktiv) knopf = "";
    else if (this._zLaeuft) knopf = `<div class="z-stand"><ha-icon icon="mdi:progress-clock"></ha-icon>${esc(this._zLaeuft)}</div>`;
    else if (this._zSicher) {
      const mit = this._zSicher === "updates" && n;
      const warten = [...fest.map((h) => h.text), ...arbeit.map((x) => `„${x.chat}“ arbeitet noch.`)];
      const dauer = esc(minuten((this._d.neustarts || [])[0]?.normal?.dauer || 215));
      knopf = `<div class="z-stand">${mit ? `Zuerst ${n === 1 ? "wird 1 Update" : `werden ${n} Updates`} installiert: ${gewaehlt.map((u) => `${esc(u.name)} ${esc(u.auf)}`).join(", ")}. Danach` : `${offen ? `${offen === 1 ? "1 Update bleibt" : `${offen} Updates bleiben`} offen. ` : ""}Dann`} ist Home Assistant etwa ${dauer} Minuten nicht da.${gewaehlt.some((u) => mit && ["kern", "system"].includes(u.art)) ? " Mit Backup und Update von Home Assistant dauert es deutlich länger." : ""}</div>
        ${warten.length ? `<div class="z-stand ernst"><ha-icon icon="mdi:timer-sand"></ha-icon><span>${warten.map(esc).join(" ")} Der Neustart wartet darauf, höchstens 30 Minuten.</span></div>` : ""}
        <div class="z-knoepfe"><button class="knopf" data-aktion="z-ja"><ha-icon icon="mdi:restart"></ha-icon>${warten.length ? "Ja, sobald es geht" : "Ja, neu starten"}</button>${arbeit.length ? `<button class="knopf flach" data-aktion="z-ja" data-wert="trotzdem">Nicht auf die Chats warten</button>` : ""}<button class="knopf flach" data-aktion="z-nein">Nein</button></div>`;
    } else knopf = `<div class="z-knoepfe">${n ? `<button class="knopf" data-aktion="z-start" data-wert="updates"><ha-icon icon="mdi:package-up"></ha-icon>${n === 1 ? "1 Update" : `${n} Updates`} installieren und neu starten</button>` : ""}<button class="knopf ${w.length && !n ? "" : "flach"}" data-aktion="z-start" data-wert="${n ? "nur" : "updates"}"><ha-icon icon="mdi:restart"></ha-icon>${n ? "Nur neu starten" : "Jetzt neu starten"}</button></div>`;
    const updates = auftrag?.aktiv ? "" : this._zUpdates(z);
    const lu = l.updates || [];
    const luText = lu.length ? ` Updates: ${lu.map((u) => `${esc(u.name)} ${esc(u.auf)} ${u.stand === "fertig" ? "installiert" : u.stand === "fehler" ? `<b>fehlgeschlagen</b> (${esc(u.fehler)})` : "nicht installiert"}`).join(", ")}.` : "";
    const fehlt = l.nicht_da || [];
    const ergebnis = l.hoch ? `<div class="z-ergebnis"><ha-icon icon="${fehlt.length ? "mdi:alert-circle-outline" : "mdi:check-circle-outline"}" style="color:${fehlt.length ? STATUS.ernst : STATUS.gut}"></ha-icon><div class="z-text"><b>Letzter Neustart ${esc(zeitpunkt(l.hoch))}</b><div class="klein">${fehlt.length ? `${l.endgueltig ? "Nicht wieder da" : "Noch nicht da"}: ${fehlt.map((x) => esc(x.name)).join(", ")}.` : "Alles wieder da."}${l.endgueltig ? "" : " Endgültig geprüft wird zehn Minuten nach dem Start."}${(l.erledigt || []).length ? ` Erledigt für: ${l.erledigt.map((x) => esc(x.chat)).join(", ")}.` : ""}${luText}${(l.gefragt || []).length ? " Claude sieht sich den Neustart an – die Antwort steht unten am Eintrag." : ""}</div></div></div>` : "";
    const hk = this._hilfeK("zentrale", "So funktioniert die Neustart-Zentrale", [
        "<b>Wozu:</b> Arbeitest du in mehreren Chats gleichzeitig, startet keiner mehr selbst neu. Jeder Chat trägt hier nur ein, wofür er einen Neustart braucht. Du startest einmal für alle.",
        "<b>Updates gleich mitmachen (neu in 1.6):</b> Hier stehen die offenen Updates von Home Assistant, den Apps und dem Marketplace. Was einen Haken hat, wird nacheinander installiert, danach startet Home Assistant einmal neu. Beim Tippen auf den Knopf wird vorher noch einmal nach neuen Updates gesucht, wenn das länger als zehn Minuten her ist.",
        "<b>Ohne Haken</b> sind die große Monatsversion von Home Assistant (z. B. 2027.1), weil sie Integrationen lahmlegen kann, und das Betriebssystem, weil dabei das ganze Gerät neu startet. Du kannst sie selbst anhaken, aber nur eins von beiden auf einmal. Vor einem Update von Home Assistant oder dem Betriebssystem wird ein Backup gemacht.",
        "<b>Nicht dabei</b> sind Firmware von Geräten, die NAS und ihre Container und der Supervisor, der sich normalerweise selbst aktualisiert.",
        "<b>Schlägt ein Update fehl,</b> wird nicht neu gestartet und der Grund steht hier. Was schon installiert ist, bleibt als Wunsch in der Liste, denn es wirkt erst nach einem Neustart.",
        "<b>Warten statt abbrechen (neu in 1.6):</b> Läuft gerade ein Update oder Backup oder meldet ein Chat „arbeitet noch“, wartet der Neustart, höchstens 30 Minuten, und startet dann von selbst. „Neustart abbrechen“ geht, bis Home Assistant wirklich herunterfährt. Auf die Chats musst du nicht warten, auf Update und Backup immer.",
        "<b>„Arbeitet noch“</b> meldet ein Chat, der gerade mitten in einer Installation steckt. Das läuft von selbst ab, falls er sich nicht zurückmeldet.",
        "<b>Fehler in der Konfiguration:</b> Dann startet Home Assistant nicht neu und der Grund steht hier.",
        "<b>Im Chat geht es auch:</b> Schreib „jetzt neu starten“ oder „Updates installieren und neu starten“, dann löst Claude dasselbe mit denselben Prüfungen aus.",
        "<b>Danach</b> wird verglichen, ob alle Integrationen von vorher wieder laufen – nach anderthalb und endgültig nach zehn Minuten.",
        "<b>Kein Neustart ohne dich:</b> Auch nachts nicht, damit Alarme nicht unbemerkt ausfallen. Offene Wünsche bleiben 14 Tage stehen; die orange Zahl erinnert daran.",
        `<b>Claude sieht nach:</b> War ein Neustart langsam oder unerwartet, fehlt etwas oder gibt es eine neue Warnung, geht nach zehn Minuten eine Frage an Claude – höchstens drei am Tag, dieselbe Sache nur einmal in 7 Tagen. Zurzeit ist das <b>${z.claude ? "eingeschaltet" : "ausgeschaltet"}</b> (Einstellungen → Geräte &amp; Dienste → peBs Logs-Auswertung → Konfigurieren).`,
      ]);
    return `<div class="zentrale"><h3><ha-icon icon="mdi:source-merge"></ha-icon>Neustart-Zentrale${w.length ? ` <span class="zahl">${w.length}</span>` : ""}${hk.knopf}</h3>${hk.text}
      ${w.length ? `<div class="klein">${mz(w.length, "Chat wartet", "Chats warten")} auf einen Neustart – einer reicht für alle.</div>` : `<div class="klein">Kein Chat wartet auf einen Neustart.</div>`}
      ${wuensche}${arbeiten}${auftrag ? this._zAuftrag(auftrag) : ""}${updates}${knopf}${ergebnis}</div>`;
  }

  _tab_neustarts() {
    const alle = this._d.neustarts || [];
    const hilfe = this._hilfe("neustarts", "Erklärung: So funktioniert die Neustart-Liste", [
      "<b>Jeder Neustart</b> steht von selbst in der Liste – egal ob von Hand, nach einem Update, durch eine App oder nach einem Absturz. Gespeichert bleiben die letzten 300.",
      "<b>Dauer:</b> vom Beginn des Herunterfahrens, bis Home Assistant alles geladen hat. Der Balken trennt <b>Herunterfahren</b> und <b>Starten</b>. Fehlt das Herunterfahren (Absturz, Stromausfall), zählt nur das Starten.",
      "<b>Normal</b> ist der mittlere Wert der letzten 20 Neustarts davor. <b>Langsam</b> heißt: mindestens 30 Sekunden und 20 % länger als normal.",
      "<b>Analyse:</b> Bei langsamen Neustarts wird das Log aus genau dieser Zeit durchsucht: Worauf wurde gewartet? Welche Integration lud länger als sonst? Wer bekam keine Antwort? <b>„belegt“</b> ist gemessen oder steht so im Log, <b>„Vermutung“</b> ist ein Rückschluss.",
      "<b>Eintrag antippen</b> zeigt beide Zeiten im Vergleich, die langsamsten Integrationen, was seit dem letzten Start neu ist und die passenden Zeilen aus dem Log.",
      "<b>Zeitpunkt:</b> Ein neuer Neustart erscheint etwa zwei Minuten, nachdem Home Assistant wieder läuft. Ältere Neustarts werden beim ersten Mal nachgelesen, so weit das Journal des Supervisors reicht – ohne Ladezeiten und ohne „neu seit dem letzten Start“.",
    ]);
    if (!alle.length) return `${this._zentrale()}<div class="willkommen"><ha-icon icon="mdi:restart"></ha-icon><h3>Noch kein Neustart erfasst</h3><p>Der nächste Neustart steht hier etwa zwei Minuten, nachdem Home Assistant wieder läuft.</p></div>${hilfe}`;
    const letzter = alle[0];
    const heute = tagIso(new Date());
    const woche = tagPlus(-6);
    const langsame = alle.filter((n) => n.langsam);
    const diff = letzter.normal ? letzter.dauer - letzter.normal.dauer : 0;
    const kacheln = `<div class="kacheln">
      ${this._kachel("Letzter Neustart", `${minuten(letzter.dauer)} <small>min</small>`, `${esc(zeitpunkt(letzter.zeit))}${letzter.normal ? ` · ${letzter.langsam ? `${minuten(diff)} länger als normal` : "normal"}` : ""}`, letzter.langsam ? "mdi:timer-alert-outline" : "mdi:timer-check-outline")}
      ${this._kachel("Normal sind", letzter.normal ? `${minuten(letzter.normal.dauer)} <small>min</small>` : "–", letzter.normal ? "mittlerer Wert" : "erst ab 4 Neustarts", "mdi:timer-outline")}
      ${this._kachel("Neustarts heute", fmtZahl(alle.filter((n) => n.zeit.slice(0, 10) === heute).length, 0), `7 Tage: ${fmtZahl(alle.filter((n) => n.zeit.slice(0, 10) >= woche).length, 0)}`, "mdi:restart")}
      ${this._kachel("Langsame", fmtZahl(langsame.length, 0), `von ${fmtZahl(alle.length, 0)} in der Liste`, "mdi:tortoise")}
    </div>`;
    const f = this._farben;
    const bild = alle.slice(0, this._w < 500 ? 20 : 40).reverse();
    const diagramm = alle.length > 1 ? this._karte("Dauer der letzten Neustarts", `${this._legende([["Herunterfahren", f[3]], ["Starten", f[0]]])}${this._saeulen({ labels: bild.map((n) => tagKurz(n.zeit)), reihen: [{ name: "Starten", farbe: f[0], werte: bild.map((n) => n.starten) }, { name: "Herunterfahren", farbe: f[3], werte: bild.map((n) => n.beenden || 0) }], fmt: minuten, hoehe: 180 })}`, "in Minuten · rechts ist der neueste") : "";
    const liste = this._nNurLangsam ? langsame : alle;
    const zeigen = liste.slice(0, this._nAnzahl);
    const max = Math.max(...alle.map((n) => n.dauer), 1);
    let tag = "";
    const zeilen = zeigen.map((n) => {
      const t = n.zeit.slice(0, 10);
      const kopf = t === tag ? "" : `<h4 class="n-tag">${t === heute ? "Heute" : t === tagPlus(-1) ? "Gestern" : ""}${t === heute || t === tagPlus(-1) ? ", " : ""}${esc(tagText(t))}</h4>`;
      tag = t;
      return kopf + this._neustart(n, max);
    }).join("");
    const wahl = `<div class="bereich-wahl"><button class="pchip ${this._nNurLangsam ? "" : "an"}" data-aktion="n-filter" data-wert="alle">Alle <span class="zahl">${alle.length}</span></button><button class="pchip ${this._nNurLangsam ? "an" : ""}" data-aktion="n-filter" data-wert="langsam"><ha-icon icon="mdi:tortoise"></ha-icon>Nur langsame <span class="zahl">${langsame.length}</span></button></div>`;
    return `${this._zentrale()}${kacheln}${diagramm}<h3>Alle Neustarts</h3>${wahl}${zeilen || `<div class="leer klein">Kein Neustart war langsamer als sonst 👍</div>`}
      ${liste.length > zeigen.length ? `<button class="aufklapp fuss-knopf grau" data-aktion="n-mehr" data-pebs-weiter><span>${mz(Math.min(NEUSTARTS_SEITE, liste.length - zeigen.length), "weiteren", "weitere")} zeigen</span><ha-icon icon="mdi:chevron-double-down"></ha-icon></button>` : ""}
      ${hilfe}`;
  }

  /* Ein Neustart: Uhrzeit, Dauer, Balken und – wenn langsam – die vermutete Ursache; aufgeklappt alle Einzelheiten. */
  _neustart(n, max) {
    const f = this._farben;
    const k = n.fertig;
    const auf = this._nAuf.has(k);
    const [artName, artIcon] = NEUSTART_ART[n.art] || NEUSTART_ART.neustart;
    const breit = (s) => `${Math.max(0, (s / max) * 100).toFixed(1)}%`;
    const mehr = n.normal ? n.dauer - n.normal.dauer : 0;
    const stand = n.art === "abgebrochen" ? this._status("kritisch", "abgebrochen", "mdi:close") : n.langsam ? this._status("pruefen", `${minuten(mehr)} länger`, "mdi:tortoise") : n.normal ? this._status("gut", "normal", "mdi:check") : "";
    const neu = n.neu || [];
    const unter = [n.art !== "neustart" ? artName : "", n.wer ? `ausgelöst von ${n.wer}` : "", neu.length ? `neu: ${neu.slice(0, 2).map((x) => `${x.name} ${x.auf}`).join(", ")}${neu.length > 2 ? ` und ${neu.length - 2} weitere` : ""}` : ""].filter(Boolean).join(" · ");
    return `<div class="neustart${n.langsam ? " langsam" : ""}${n.art === "abgebrochen" || n.art === "unerwartet" ? " kritisch" : ""}">
      <div class="n-kopf" data-aktion="n-auf" data-id="${esc(k)}"${PebsKlappen.kopf(auf)} tabindex="0" role="button" aria-expanded="${auf}">
        <ha-icon class="n-art" icon="${artIcon}" title="${esc(artName)}"></ha-icon>
        <div class="n-mitte"><div class="n-zeile"><b>${esc(n.zeit.slice(11, 16))} Uhr</b><span class="n-dauer">${minuten(n.dauer)} min</span>${stand}</div>
          <div class="n-balken"><i style="width:${breit(n.beenden || 0)};background:${f[3]}"></i><i style="width:${breit(n.starten)};background:${f[0]}"></i></div>
          ${n.analyse ? `<div class="n-grund"><ha-icon icon="mdi:lightbulb-on-outline"></ha-icon><span>${esc(n.analyse.kurz)}</span></div>` : ""}
          ${unter ? `<div class="klein">${esc(unter)}</div>` : ""}</div></div>
      ${auf ? `${this._neustartDetails(n)}${PebsKlappen.fuss(`data-aktion="n-auf" data-id="${esc(k)}"`)}` : ""}</div>`;
  }

  _neustartDetails(n) {
    const f = this._farben;
    const phase = (name, icon, farbe, wert, soll) => `<div class="n-phase" style="--f:${farbe}"><ha-icon icon="${icon}"></ha-icon><div><div class="klein">${name}</div><b>${wert === null ? "nicht erfasst" : `${minuten(wert)} min`}</b>${soll ? `<div class="klein">normal ${minuten(soll)}</div>` : ""}</div></div>`;
    const a = n.analyse;
    const punkte = a ? `<div class="h-teil"><div class="h-teil-kopf"><ha-icon icon="mdi:stethoscope"></ha-icon>Warum hat es länger gedauert?</div>${(a.punkte || []).map((p) => `<div class="n-punkt"><ha-icon icon="${esc(p.icon)}"></ha-icon><div><b>${esc(p.titel)}</b> <span class="chip ${p.sicher ? "gut" : ""}">${p.sicher ? "belegt" : "Vermutung"}</span><div class="n-text">${esc(p.text)}</div></div></div>`).join("") || `<div class="n-text">${esc(a.kurz)}</div>`}</div>` : "";
    const laden = n.laden?.length ? `<div class="h-teil"><div class="h-teil-kopf"><ha-icon icon="mdi:puzzle-outline"></ha-icon>Am längsten geladen</div>${this._balken(n.laden.map(([name, s]) => ({ name, wert: s })), { fmt: sek, nameBreite: 150, breite: this._w - 24 })}</div>` : "";
    const neu = n.neu?.length ? `<div class="h-teil"><div class="h-teil-kopf"><ha-icon icon="mdi:package-up"></ha-icon>Neu seit dem Start davor</div><div class="chips">${n.neu.map((x) => `<span class="chip breit-chip">${esc(x.name)} ${x.von ? `${esc(x.von)} → ` : ""}${esc(x.auf)}</span>`).join("")}</div></div>` : "";
    const log = a?.log?.length ? `<details class="tabelle"><summary>Zeilen aus dem Log (${a.log.length})</summary>${a.log.map((z) => `<div class="h-log"><span class="t-datum">${esc(String(z.zeit).slice(11, 19))}</span><pre>${esc(z.text)}</pre></div>`).join("")}</details>` : "";
    const wg = PebsWeitergeben.knoepfe(this, { id: `neustart:${n.fertig}`, titel: `Neustart am ${zeitpunkt(n.zeit)} Uhr`, text: PebsWeitergeben.text(`Dauer ${minuten(n.dauer)} min${n.normal ? ` (normal ${minuten(n.normal.dauer)} min)` : ""}`, a?.kurz || "", neu ? `Neu: ${n.neu.map((x) => `${x.name} ${x.auf}`).join(", ")}` : ""), quelle: HERKUNFT, tags: ["Home Assistant"] });
    const beheben = n.langsam || n.art === "unerwartet" || n.art === "abgebrochen" || (n === this._d.neustarts[0] && this._d.zentrale?.letzter?.nicht_da?.length)
      ? `<div class="knoepfe">${this._umsetzen(`den auffälligen Neustart vom ${zeitpunkt(n.zeit)} Uhr`, `neustart: ${n.fertig}`, "War es nur einmalig oder harmlos, sag das und ändere nichts.")}</div>` : "";
    return `<div class="n-details"><div class="n-phasen">${phase("Herunterfahren", "mdi:power-sleep", f[3], n.beenden, n.beenden === null ? 0 : n.normal?.beenden)}${phase("Starten", "mdi:rocket-launch-outline", f[0], n.starten, n.normal?.starten)}</div>
      ${n.anfang_fehlt && n.beenden === null ? `<div class="klein">Der Beginn stand nicht mehr im Journal – gezählt ist nur das Starten.</div>` : ""}
      ${punkte}${neu}${laden}${log}<div class="klein n-fertig">Fertig um ${esc(n.fertig.slice(11, 19))} Uhr</div>${beheben}${wg}</div>`;
  }

  // ------------------------------------------------------------------ Reiter: Log-Flut

  _tab_flut() {
    const flut = this._d.flut || { tage: [], quellen: [] };
    const f = this._farben;
    const heute = flut.heute || {};
    const woche = flut.woche || {};
    const kacheln = `<div class="kacheln">
      ${this._kachel("Fehler heute", fmtZahl(heute.fehler || 0, 0), `7 Tage: ${fmtZahl(woche.fehler || 0, 0)}`, "mdi:alert-circle-outline")}
      ${this._kachel("Warnungen heute", fmtZahl(heute.warnungen || 0, 0), `7 Tage: ${fmtZahl(woche.warnungen || 0, 0)}`, "mdi:alert-outline")}
      ${this._kachel("Sonstige Zeilen heute", fmtZahl(heute.sonstiges || 0, 0), "nur Journale", "mdi:text-long")}
    </div>`;
    const tage = flut.tage || [];
    const diagramm = this._karte("Warnungen und Fehler je Tag", `${this._legende([["Fehler", STATUS.kritisch], ["Warnungen", STATUS.warnung]])}${this._saeulen({ labels: tage.map((t) => tagKurz(t.tag)), reihen: [{ name: "Warnungen", farbe: STATUS.warnung, werte: tage.map((t) => t.warnungen) }, { name: "Fehler", farbe: STATUS.kritisch, werte: tage.map((t) => t.fehler) }] })}${this._tabelle(["Tag", "Fehler", "Warnungen", "Sonstige"], tage.slice().reverse().map((t) => [esc(datum(t.tag)), fmtZahl(t.fehler, 0), fmtZahl(t.warnungen, 0), fmtZahl(t.sonstiges, 0)]))}`, "letzte 14 Tage, alle Quellen");
    const quellen = flut.quellen || [];
    const laut = quellen.filter((q) => q.warnungen + q.fehler > 0).sort((a, b) => (b.warnungen + b.fehler) - (a.warnungen + a.fehler));
    const balken = this._karte("Wer schreibt die meisten Warnungen und Fehler?", laut.length ? `${this._balken(laut.slice(0, 12).map((q) => ({ name: q.name, wert: q.warnungen + q.fehler, farbe: q.fehler >= q.warnungen ? STATUS.kritisch : STATUS.warnung, tip: `<div class="tk">${esc(q.name)}</div><div class="tz"><b>${fmtZahl(q.fehler, 0)}</b> Fehler</div><div class="tz"><b>${fmtZahl(q.warnungen, 0)}</b> Warnungen</div><div class="tz"><b>${fmtZahl(q.heute, 0)}</b> Zeilen heute</div>` })), { fmt: (v) => fmtZahl(v, 0), nameBreite: 170 })}` : `<div class="leer klein">Keine Warnungen oder Fehler in den letzten 7 Tagen.</div>`, "letzte 7 Tage · rot = überwiegend Fehler, gelb = überwiegend Warnungen");
    const tabelle = quellen.length ? `<h3>Alle Quellen der letzten 7 Tage</h3><div class="tab-scroll"><table><thead><tr><th>Quelle</th><th class="zahl">Fehler</th><th class="zahl">Warnungen</th><th class="zahl">Sonstige</th><th>14 Tage</th></tr></thead><tbody>${quellen.map((q) => `<tr><td><b>${esc(q.name)}</b></td><td class="zahl">${fmtZahl(q.fehler, 0)}</td><td class="zahl">${fmtZahl(q.warnungen, 0)}</td><td class="zahl">${fmtZahl(q.sonstiges, 0)}</td><td>${this._verlauf(q.verlauf, f[0])}</td></tr>`).join("")}</tbody></table></div>` : "";
    const st = this._d.status?.quellen || {};
    const gelesen = Object.entries(st).filter(([, q]) => q && typeof q === "object");
    const qtab = gelesen.length ? `<h3>Gelesene Quellen</h3><div class="tab-scroll"><table><thead><tr><th>Quelle</th><th>Stand</th><th class="zahl">neu beim letzten Lesen</th></tr></thead><tbody>${gelesen.map(([, q]) => `<tr><td><b>${esc(q.name)}</b><br><span class="klein">${esc(q.art || "")}</span></td><td>${q.ok ? this._status("gut", "gelesen", "mdi:check") : this._status("pruefen", "nicht lesbar", "mdi:close")}</td><td class="zahl">${q.art === "mitgeschrieben" ? `${fmtZahl(q.gesamt, 0)} seit dem Start` : q.ok ? `${fmtZahl(q.neu, 0)} von ${fmtZahl(q.gelesen, 0)}` : "–"}</td></tr>`).join("")}</tbody></table></div>${st.hinweis ? `<div class="hinweis">${esc(st.hinweis)}</div>` : ""}` : "";
    return `${kacheln}${diagramm}${balken}${tabelle}${qtab}
      ${this._hilfe("flut", "Erklärung: Warum die Menge zählt", [
        "<b>Viele Zeilen sind selbst ein Problem:</b> Ein Log, in dem eine Integration alle paar Sekunden dieselbe Warnung schreibt, verdeckt die eine wichtige Zeile – und jede Zeile kostet Schreibzugriffe auf dem Datenträger.",
        "<b>Quelle</b> ist die Integration (aus dem Namen des Loggers bzw. der Bibliothek), eine App, der Supervisor oder ein Systemdienst.",
        "<b>Fehler und Warnungen</b> aus Home Assistant werden laufend mitgeschrieben. <b>Sonstige Zeilen</b> gibt es nur für die Journale von System, Supervisor und Apps – dort wird das Ende des Journals gelesen und gezählt, was seit dem letzten Lesen neu ist.",
        "<b>Was tun bei einer lauten Quelle:</b> Erst die Ursache ansehen (der passende Hinweis steht unter „Hinweise“). Ist die Meldung harmlos und nicht abzustellen, lässt sich der Logger in der configuration.yaml unter „logger:“ → „logs:“ leiser stellen, z. B. auf „error“.",
        "<b>Gelesene Quellen:</b> zeigt, welche Journale beim letzten Lesen erreichbar waren und wie viele Zeilen neu waren.",
      ])}`;
  }

  // ------------------------------------------------------------------ Aussehen

  _css() {
    const dunkel = this._dunkel;
    return `
      :host { display: block; --ink: var(--primary-text-color, ${dunkel ? "#efefef" : "#191919"}); --ink2: var(--secondary-text-color, ${dunkel ? "#9c9c9c" : "#666666"});
        --gitter: ${dunkel ? "#303030" : "#e7e7e7"}; --basis: ${dunkel ? "#474747" : "#c2c2c2"}; --flaeche: var(--card-background-color, ${dunkel ? "#191919" : "#ffffff"});
        --rand: ${dunkel ? "rgba(255,255,255,.10)" : "rgba(11,11,11,.10)"}; --akzent: var(--primary-color, #257de0); --leerfeld: ${dunkel ? "#262626" : "#f1f1f1"};
        --wash: ${dunkel ? "rgba(255,255,255,.04)" : "rgba(11,11,11,.025)"}; --gut: ${dunkel ? "#53c556" : "#006c10"}; }
      ha-card { padding: 12px 16px 8px; position: relative; color: var(--ink); }
      .kopf { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
      .titel { font-size: 20px; font-weight: 600; }
      .unter { color: var(--ink2); font-size: 12px; margin: 2px 0 6px; }
      .knoepfe { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
      .knopf { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--akzent); background: var(--akzent); color: var(--text-primary-color, #fff); border-radius: 18px; padding: 5px 12px; font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
      .knopf.flach { background: transparent; color: var(--akzent); border-color: var(--rand); }
      .knopf.klein { font-size: 12px; padding: 3px 9px; }
      .knopf ha-icon { --mdc-icon-size: 18px; }
      .link { border: 0; background: none; color: var(--akzent); cursor: pointer; padding: 0; font: inherit; font-size: inherit; text-align: left; }
      .link ha-icon { --mdc-icon-size: 15px; vertical-align: -2px; }
      a { color: var(--akzent); text-decoration: none; }
      .bereich-wahl { display: flex; gap: 6px; flex-wrap: wrap; margin: 12px 0 2px; }
      .pchip { border: 1px solid var(--rand); background: transparent; color: var(--ink); border-radius: 16px; padding: 4px 10px; font: inherit; font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; }
      .pchip.an { border-color: var(--akzent); background: color-mix(in srgb, var(--akzent) 12%, transparent); font-weight: 600; }
      .pchip ha-icon { --mdc-icon-size: 16px; color: var(--ink2); }
      .tabs { display: flex; gap: 4px; overflow-x: auto; padding: 4px 0 8px; border-bottom: 1px solid var(--rand); scrollbar-width: thin; }
      .tab { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; color: var(--ink2); padding: 6px 10px; border-radius: 16px; cursor: pointer; white-space: nowrap; font: inherit; font-size: 13px; }
      .tab.an { background: color-mix(in srgb, var(--akzent) 14%, transparent); color: var(--akzent); font-weight: 600; }
      .tab ha-icon { --mdc-icon-size: 18px; }
      .inhalt { padding-top: 8px; }
      .meldung { background: color-mix(in srgb, var(--akzent) 14%, var(--card-background-color, var(--ha-card-background, #fff))); padding: 6px 10px; border-radius: 8px; margin-top: 8px; font-size: 13px;
        position: sticky; top: calc(var(--header-height, 56px) + var(--safe-area-inset-top, 0px) + 6px); z-index: 5; box-shadow: 0 2px 8px rgba(0,0,0,.14); }
      .meldung-knopf { font-size: 13px; font-weight: 600; margin-left: 6px; text-decoration: underline; text-underline-offset: 2px; vertical-align: baseline; }
      .meldung-knopf ha-icon { --mdc-icon-size: 15px; vertical-align: -2px; margin-right: 2px; }
      .fuss { color: var(--ink2); font-size: 11px; padding-top: 12px; text-align: center; }
      h3 { font-size: 15px; margin: 18px 0 6px; } h4 { font-size: 13px; margin: 12px 0 4px; }
      .leer { padding: 24px; text-align: center; color: var(--ink2); } .leer.klein { padding: 8px; font-size: 13px; } .leer ha-icon { --mdc-icon-size: 32px; }
      .klein, small { font-size: 12px; color: var(--ink2); }
      .kacheln { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
      .kachel { border: 1px solid var(--rand); border-radius: 12px; padding: 10px; position: relative; min-width: 0; }
      .kachel.klickbar { cursor: pointer; } .kachel.klickbar:hover { background: var(--wash); }
      .kachel ha-icon { position: absolute; right: 8px; top: 8px; color: var(--ink2); --mdc-icon-size: 18px; }
      .k-titel { font-size: 12px; color: var(--ink2); padding-right: 22px; } .k-wert { font-size: 22px; font-weight: 600; margin: 2px 0; font-variant-numeric: tabular-nums; } .k-unter { font-size: 11px; color: var(--ink2); overflow-wrap: anywhere; }
      .box { border: 1px solid var(--rand); border-radius: 12px; padding: 4px 12px 8px; min-width: 0; margin-top: 10px; } .box h4 { margin-top: 8px; } .box p { margin: 4px 0; font-size: 13px; line-height: 1.6; }
      .chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
      .chip { display: inline-flex; align-items: center; gap: 3px; font-size: 11px; border-radius: 10px; padding: 0 7px; border: 1px solid var(--rand); color: var(--ink2); white-space: nowrap; vertical-align: 1px; }
      .chip ha-icon { --mdc-icon-size: 13px; }
      .chip.breit-chip { white-space: normal; overflow-wrap: anywhere; color: var(--ink); }
      .bchip { display: inline-flex; align-items: center; gap: 3px; font-size: 11px; color: var(--ink2); white-space: nowrap; } .bchip ha-icon { --mdc-icon-size: 14px; }
      .status { display: inline-flex; align-items: center; gap: 3px; font-size: 11px; font-weight: 600; color: var(--ink); border: 1px solid var(--f); border-radius: 10px; padding: 0 7px 0 4px; white-space: nowrap; line-height: 1.5; }
      .status ha-icon { --mdc-icon-size: 14px; color: var(--f); }
      .hinweis { font-size: 12px; color: var(--ink2); background: var(--wash); border-radius: 8px; padding: 6px 10px; margin: 8px 0; }
      .hinweis-box { display: flex; gap: 10px; border: 1px solid var(--rand); border-left: 3px solid var(--ink2); border-radius: 10px; padding: 8px 10px; margin: 6px 0; }
      .hinweis-box.pruefen { border-left-color: ${STATUS.ernst}; } .hinweis-box.warnung { border-left-color: ${STATUS.kritisch}; } .hinweis-box.info { border-left-color: var(--akzent); }
      .hinweis-box p { margin: 4px 0; font-size: 13px; line-height: 1.45; }
      h3.h-ueberschrift { display: flex; align-items: center; gap: 8px; }
      .zahl { background: var(--akzent); color: var(--text-primary-color, #fff); border-radius: 10px; font-size: 11px; padding: 0 6px; font-weight: 600; flex: none; }
      .hinweis-box > .haken { flex: none; align-self: flex-start; border: 0; background: none; cursor: pointer; padding: 0; margin-top: 1px; color: var(--ink2); }
      .haken ha-icon { --mdc-icon-size: 24px; } .haken.an { color: ${STATUS.gut}; } .haken.an.ohne-tun { color: var(--ink2); }
      .h-leiste { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 4px 0 8px; font-size: 13px; }
      .h-leiste.frage, .h-leiste.wahl { background: var(--wash); border: 1px solid var(--rand); border-radius: 10px; padding: 8px 10px; }
      .h-leiste .h-anzahl { flex-basis: 100%; }
      .h-leiste .knopf[disabled], .h-leiste select[disabled] { opacity: .45; cursor: default; }
      .haken.wahl.an { color: var(--akzent); }
      .hinweis-box.gewaehlt { background: color-mix(in srgb, var(--akzent) 8%, transparent); box-shadow: inset 0 0 0 1px var(--akzent); }
      .h-inhalt { flex: 1; min-width: 0; }
      .h-titel { display: flex; gap: 6px; align-items: flex-start; } .h-titel ha-icon { --mdc-icon-size: 16px; color: var(--ink2); flex: none; margin-top: 2px; } .h-titel b { overflow-wrap: anywhere; }
      .h-meta { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin: 3px 0 2px; }
      .verlauf { flex: none; vertical-align: middle; } .verlauf:focus { outline: none; }
      .h-tun { font-size: 13px; margin: 4px 0; } .h-tun ol { margin: 2px 0 0; padding-left: 20px; } .h-tun li { margin: 2px 0; line-height: 1.4; }
      .hinweis-box.zu .h-titel b { color: var(--ink2); } .hinweis-box.zu p { color: var(--ink2); }
      .hinweis-box.zu:not(.ohne-tun) .h-titel b { text-decoration: line-through; } .hinweis-box.ohne-tun .h-titel b { font-style: italic; }
      .hinweis-box.zu, .hinweis-box.zurueck { border-left-color: var(--basis); } .hinweis-box.zurueck { border-left-style: dashed; }
      .h-chips { align-items: center; margin: 6px 0 2px; }
      .chip.gut { color: var(--gut); border-color: color-mix(in srgb, ${STATUS.gut} 50%, transparent); }
      .chip.spaeter { color: var(--akzent); border-color: color-mix(in srgb, var(--akzent) 50%, transparent); }
      .chip.wieder { background: var(--akzent); color: var(--text-primary-color, #fff); border-color: var(--akzent); font-weight: 600; }
      .klein-link { font-size: 11px; }
      .pebs-wissen { display: flex; gap: 6px; align-items: flex-start; margin: 6px 0; padding: 5px 8px; border-radius: 8px; font-size: 13px; line-height: 1.4; background: color-mix(in srgb, var(--info-color, #039be5) 10%, transparent); border: 1px solid color-mix(in srgb, var(--info-color, #039be5) 40%, transparent); }
      .pebs-wissen ha-icon { --mdc-icon-size: 18px; flex: none; color: var(--info-color, #039be5); }
      .st-wahl { border: 1px solid var(--rand); border-radius: 10px; background: transparent; color: var(--ink2); font: inherit; font-size: 11px; padding: 0 4px; height: 20px; cursor: pointer; }
      .st-wahl option, .st-wahl optgroup { color: initial; }
      .st-wahl.st-zu_pruefen { color: ${dunkel ? "#f5c542" : "#8a6100"}; border-color: color-mix(in srgb, ${STATUS.warnung} 60%, transparent); font-weight: 600; }
      .st-wahl.st-zu_klaeren { color: ${dunkel ? "#f2a66f" : "#a6501d"}; border-color: color-mix(in srgb, ${STATUS.ernst} 60%, transparent); font-weight: 600; }
      .st-wahl.st-wartet, .st-wahl.st-spaeter { color: var(--akzent); border-color: color-mix(in srgb, var(--akzent) 60%, transparent); font-weight: 600; }
      .st-wahl.st-erledigt { color: var(--gut); }
      .st-wahl.st-hat_sich_erledigt, .st-wahl.st-abgelehnt, .st-wahl.st-ignoriert { color: var(--ink2); font-style: italic; }
      .spaeter-form { display: grid; gap: 6px; margin: 4px 0 8px; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--akzent) 45%, transparent); border-radius: 10px; }
      .spaeter-form > .klein ha-icon { --mdc-icon-size: 16px; margin-right: 4px; vertical-align: -3px; }
      .spaeter-form .knopf small { color: inherit; opacity: .85; font-weight: 400; margin-left: 2px; }
      .sf-zeile { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; } .sf-zeile input { width: auto; min-width: 150px; }
      .h-details { margin: 6px 0 2px; border: 1px solid var(--rand); border-radius: 8px; }
      .h-dkopf { display: flex; gap: 6px; align-items: center; min-height: 34px; box-sizing: border-box; padding: 4px 8px; font-size: 12px; color: var(--akzent); cursor: pointer; }
      .h-dkopf ha-icon { --mdc-icon-size: 16px; flex: none; } .h-dkopf b { font-weight: 600; }
      .h-dinhalt { padding: 2px 10px 8px; border-top: 1px solid var(--rand); }
      .h-teil { margin-top: 8px; font-size: 13px; }
      .h-teil-kopf { display: flex; gap: 5px; align-items: center; font-weight: 600; font-size: 12px; color: var(--ink2); margin-bottom: 2px; }
      .h-teil-kopf ha-icon { --mdc-icon-size: 15px; }
      .h-log { padding: 4px 0; border-bottom: 1px solid var(--rand); }
      .h-log pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; }
      .h-log pre { margin: 2px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink); max-height: 9em; overflow: auto; }
      code { overflow-wrap: anywhere; background: var(--wash); border-radius: 4px; padding: 0 3px; }
      .t-datum { font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ink2); font-size: 12px; }
      .aufklapp { border: 0; font: inherit; cursor: pointer; display: flex; align-items: center; }
      .aufklapp.bereich { width: 100%; box-sizing: border-box; margin: 12px 0 6px; padding: 6px 10px; border-radius: 8px; background: color-mix(in srgb, var(--akzent) ${dunkel ? 17 : 10}%, transparent); color: var(--ink); font-size: 13px; font-weight: 700; gap: 6px; text-align: left; }
      .aufklapp.bereich ha-icon { --mdc-icon-size: 16px; color: var(--akzent); flex: none; }
      .aufklapp.bereich.grau { background: color-mix(in srgb, var(--ink) ${dunkel ? 10 : 6}%, transparent); color: var(--ink2); } .aufklapp.bereich.grau ha-icon { color: var(--ink2); }
      .aufklapp .ek-text { min-width: 0; display: inline-flex; align-items: center; gap: 6px; }
      .aufklapp.fuss-knopf { width: 100%; box-sizing: border-box; justify-content: flex-end; gap: 2px; margin: 8px 0 14px; padding: 6px 10px; border-radius: 8px; background: color-mix(in srgb, var(--ink) ${dunkel ? 10 : 6}%, transparent); color: var(--ink2); font-size: 12px; font-weight: 600; text-align: right; }
      .aufklapp.fuss-knopf ha-icon { --mdc-icon-size: 18px; color: var(--ink2); flex: none; }
      .n-tag { color: var(--ink2); margin: 14px 0 4px; }
      .zentrale { border: 1px solid var(--rand); border-left: 4px solid var(--akzent); border-radius: 10px; padding: 10px 12px; margin: 0 0 14px; }
      .zentrale h3 { margin: 0 0 4px; display: flex; align-items: center; gap: 6px; }
      .z-zeile, .z-ergebnis { display: flex; align-items: flex-start; gap: 8px; padding: 8px 0; border-top: 1px solid var(--rand); margin-top: 6px; }
      .z-zeile > ha-icon, .z-ergebnis > ha-icon { --mdc-icon-size: 20px; flex: none; color: var(--akzent); }
      .z-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
      .z-stand { margin-top: 10px; display: flex; gap: 8px; align-items: center; } .z-stand.ernst ha-icon { color: ${STATUS.ernst}; flex: none; }
      .z-knoepfe { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 4px; } .z-knoepfe .knopf { min-height: 40px; }
      .z-updates .zahl.grau { background: var(--rand); color: var(--ink2); }
      .z-updates, .z-auftrag { padding: 8px 0 0; border-top: 1px solid var(--rand); margin-top: 6px; }
      .z-update { display: flex; align-items: flex-start; gap: 10px; padding: 8px 0; cursor: pointer; } .z-update input { width: 20px; height: 20px; margin: 1px 0 0; flex: none; accent-color: var(--akzent); }
      .z-update .klein { display: block; } .z-zeit { align-self: center; }
      .z-auftrag .z-stand { margin-top: 2px; } .z-auftrag .z-stand ha-icon { flex: none; color: var(--akzent); } .z-auftrag.ernst .z-stand ha-icon { color: ${STATUS.ernst}; }
      .z-schritt { display: flex; align-items: flex-start; gap: 8px; padding: 4px 0; } .z-schritt ha-icon { --mdc-icon-size: 18px; color: var(--ink2); flex: none; }
      .z-schritt.fertig ha-icon { color: ${STATUS.gut}; } .z-schritt.fehler ha-icon { color: ${STATUS.kritisch}; } .z-schritt.laeuft ha-icon { color: var(--akzent); }
      .neustart { border: 1px solid var(--rand); border-left: 3px solid ${STATUS.gut}; border-radius: 10px; margin: 6px 0; }
      .neustart.langsam { border-left-color: ${STATUS.ernst}; background: color-mix(in srgb, ${STATUS.ernst} 7%, transparent); } .neustart.kritisch { border-left-color: ${STATUS.kritisch}; }
      .n-kopf { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; cursor: pointer; }
      .n-art { --mdc-icon-size: 20px; color: var(--ink2); flex: none; }
      .n-mitte { flex: 1; min-width: 0; } .n-zeile { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
      .n-dauer { font-variant-numeric: tabular-nums; font-size: 15px; font-weight: 600; }
      .n-balken { display: flex; gap: 2px; height: 6px; margin: 6px 0 4px; } .n-balken i { display: block; border-radius: 3px; }
      .n-grund { display: flex; gap: 5px; font-size: 13px; line-height: 1.4; margin: 4px 0 2px; } .n-grund ha-icon { --mdc-icon-size: 16px; color: ${STATUS.ernst}; flex: none; margin-top: 1px; } .n-grund span { min-width: 0; overflow-wrap: anywhere; }
      .n-details { border-top: 1px solid var(--rand); padding: 8px 12px 10px; }
      .n-phasen { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .n-phase { display: flex; gap: 8px; align-items: flex-start; border-radius: 10px; padding: 8px; background: color-mix(in srgb, var(--f) 12%, transparent); } .n-phase ha-icon { --mdc-icon-size: 20px; color: var(--f); flex: none; } .n-phase b { font-size: 16px; font-variant-numeric: tabular-nums; }
      .n-punkt { display: flex; gap: 8px; align-items: flex-start; padding: 8px 0; border-bottom: 1px solid var(--rand); } .n-punkt > ha-icon { --mdc-icon-size: 20px; color: ${STATUS.ernst}; flex: none; }
      .n-text { font-size: 13px; line-height: 1.45; color: var(--ink2); margin-top: 2px; overflow-wrap: anywhere; } .n-fertig { margin-top: 8px; }
      .k-wert small { font-size: 13px; }
      .diagramm { display: block; max-width: 100%; overflow: visible; }
      .diagramm text { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
      .diagramm [tabindex]:focus { outline: none; } .diagramm rect[data-tip]:hover, .diagramm rect[data-tip]:focus { fill: var(--wash); }
      .gitter { stroke: var(--gitter); stroke-width: 1; } .basis { stroke: var(--basis); stroke-width: 1; }
      .achse { fill: var(--ink2); font-size: 11px; font-variant-numeric: tabular-nums; } .wert { fill: var(--ink); font-size: 11px; font-variant-numeric: tabular-nums; }
      .diagrammkarte { border: 1px solid var(--rand); border-radius: 12px; padding: 4px 12px 8px; min-width: 0; margin: 10px 0; overflow: hidden; }
      .diagrammkarte h4 { margin: 8px 0 2px; }
      .legende { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; margin: 6px 0; color: var(--ink2); }
      .legende i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
      .tooltip { position: absolute; z-index: 5; max-width: 260px; background: var(--flaeche); color: var(--ink); border: 1px solid var(--rand); border-radius: 8px; padding: 6px 8px; font-size: 12px; box-shadow: 0 2px 8px rgba(0,0,0,.18); pointer-events: none; }
      :is(.tooltip, .pebs-mk-inhalt) .tk { color: var(--ink2); margin-bottom: 2px; } :is(.tooltip, .pebs-mk-inhalt) .tz { display: flex; align-items: center; gap: 5px; } :is(.tooltip, .pebs-mk-inhalt) .tz b { font-variant-numeric: tabular-nums; }
      :is(.tooltip, .pebs-mk-inhalt) i { display: inline-block; width: 10px; height: 3px; border-radius: 2px; } :is(.tooltip, .pebs-mk-inhalt) .summe { border-top: 1px solid var(--rand); margin-top: 2px; padding-top: 2px; }
      details summary { cursor: pointer; color: var(--akzent); font-size: 12px; margin: 4px 0; }
      .tab-scroll { overflow-x: auto; }
      table { border-collapse: collapse; width: 100%; font-size: 12px; } th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--rand); vertical-align: top; }
      th { color: var(--ink2); font-weight: 600; } td.zahl, th.zahl { text-align: right; font-variant-numeric: tabular-nums; background: none; color: inherit; border-radius: 0; font-size: 12px; font-weight: inherit; padding: 4px 6px; }
      th.zahl { color: var(--ink2); font-weight: 600; }
      td.ziel { min-width: 130px; } .agent { overflow-wrap: anywhere; margin-top: 2px; }
      select, input { font: inherit; font-size: 13px; padding: 4px 6px; border: 1px solid var(--rand); border-radius: 6px; background: var(--flaeche); color: var(--ink); box-sizing: border-box; max-width: 100%; }
      .willkommen { text-align: center; padding: 18px 8px; } .willkommen > ha-icon { --mdc-icon-size: 40px; color: var(--akzent); } .willkommen p { max-width: 560px; margin: 8px auto; font-size: 13px; }
      @media (max-width: 520px) { .breit { display: none; } .kacheln { grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); } }
      @media print { .tabs, .knoepfe, details.pebs-hilfe { display: none; } }
      /* Kleines Fragezeichen am Abschnitt (gleich in allen peBs-Karten mit Abschnitts-Erklärungen) */
      .hk-knopf { flex: none; align-self: center; width: 40px; height: 40px; margin: -9px -8px -9px auto; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--success-color, #43a047); cursor: pointer; display: inline-grid; place-items: center; font: inherit; vertical-align: middle; }
      .hk-knopf ha-icon, h2 .hk-knopf ha-icon, h3 .hk-knopf ha-icon, h4 .hk-knopf ha-icon { --mdc-icon-size: 22px; color: var(--success-color, #43a047); }
      .hk-knopf:hover, .hk-knopf:focus-visible { background: color-mix(in srgb, var(--success-color, #43a047) 18%, transparent); outline: none; }
      .hk-kopf { display: flex; align-items: center; gap: 6px; }
      .hk-text { margin: 6px 0 8px; border: 2px solid var(--success-color, #43a047); border-radius: 10px; overflow: hidden; background: color-mix(in srgb, var(--success-color, #43a047) 9%, var(--card-background-color, #fff)); font-weight: 400; text-align: left; }
      .hk-text[hidden] { display: none; }
      .hk-inhalt { padding: 8px 12px; font-size: 13px; line-height: 1.45; color: var(--primary-text-color); }
      .hk-inhalt ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; } .hk-inhalt p { margin: 6px 0 0; } .hk-inhalt b { font-weight: 600; }
      .hk-zu { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 26px; margin: 0; padding: 2px 12px; border: 0; border-radius: 0; background: var(--success-color, #43a047); color: #fff; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; text-align: left; --mdc-icon-size: 16px; }
      .hk-zu ha-icon { color: #fff; --mdc-icon-size: 16px; }
      details.pebs-hilfe { border: 1px dashed var(--divider-color); border-radius: 10px; padding: 6px 10px; margin: 8px 0; }
      details.pebs-hilfe > summary { cursor: pointer; list-style: none; display: flex; gap: 6px; align-items: center; color: var(--akzent); font-size: 13px; font-weight: 500; margin: 0; }
      details.pebs-hilfe > summary::-webkit-details-marker { display: none; }
      details.pebs-hilfe > summary ha-icon { --mdc-icon-size: 18px; flex: none; }
      details.pebs-hilfe .pebs-hilfe-pfeil { margin-left: auto; transition: transform .2s; }
      details.pebs-hilfe[open] .pebs-hilfe-pfeil { transform: rotate(180deg); }
      .pebs-hilfe-text { font-size: 13px; line-height: 1.45; padding-top: 6px; color: var(--primary-text-color); }
      .pebs-hilfe-text ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
      .pebs-hilfe-text p { margin: 6px 0 0; } .pebs-hilfe-text b { font-weight: 600; }
    `;
  }
}

if (!customElements.get("pebs-logs-auswertung-karte")) {
  customElements.define("pebs-logs-auswertung-karte", PebsLogsAuswertungKarte);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: "pebs-logs-auswertung-karte", name: "peBs Logs-Auswertung", description: "Logs nach Angriffsversuchen, Bremsen, Blockaden und Fehlern durchsucht – als Hinweise zum Abhaken, mit Sicherheit, Tempo, Neustarts und Log-Flut", preview: false });
  console.info(`%c peBs Logs-Auswertung %c ${VERSION} `, "background:#257de0;color:#fff;border-radius:3px 0 0 3px", "background:#191919;color:#fff;border-radius:0 3px 3px 0");
}
