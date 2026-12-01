/* The Ride: projector — the one screen the presenter runs the whole session from.
 * The route is one ordered list of screens (route.js → buildScreens), one per story beat. The dock's main
 * button (or → / Space / a clicker) moves to the next screen. Rides and the ignition play by themselves.
 * Everything is saved in localStorage, so a reload resumes exactly.
 * Live is the default: the Worker relays votes from phones. If it is silent for 5 s, Host mode takes over.
 */
import { buildScreens, nextLabel, convoyAt, routeAt, stepOf, stopOf, placeOf, phaseOf, pumpSkip, fmt, esc, km, isVoteStep, stopNumber, nightLines, nextPeople, buildAt } from "./route.js";
import { tripAt, routes, movesClock, optionOf, clockText, deltaText, rupeeText, vsIdeal, effectChips, typeLabel, idealMinutes, sameEnd } from "./engine.js";
import { PAL, lightOf, groundOf, vergeSVG } from "./scenes.js";
import { icon } from "./icons.js";
import { pill, personaIcon, stopPersona, bike, milestone, route, optionCard, qr, clock, warn, clockFace, chipsHTML, detourSign, avatar, questionOf, teamPill, teamDots, sheetHTML } from "./ui.js";

const $ = (s) => document.querySelector(s);
const STORE = "ride.state.v13";
const PIN_KEY = "ride.pin";
const PRESENTER_KEY = "ride.key";
// The presenter key (PRESENTER_KEY on the server): the projector is opened once at /?key=…; the key is kept in this
// browser and taken out of the address bar so the room never sees it. Without a key on the server it is ignored.
const presenterKey = (() => {
  const q = new URLSearchParams(location.search);
  let k = q.get("key");
  try {
    if (k) localStorage.setItem(PRESENTER_KEY, k);
    else k = localStorage.getItem(PRESENTER_KEY);
  } catch {}
  if (q.has("key")) {
    q.delete("key");
    const rest = q.toString();
    history.replaceState(null, "", location.pathname + (rest ? `?${rest}` : "") + location.hash);
  }
  return k || "";
})();
const keyQuery = () => (presenterKey ? `&key=${encodeURIComponent(presenterKey)}` : "");
const MUTE_KEY = "ride.muted";
const FIRE_MS = 2600;
const LOST_AFTER_MS = 5000;
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

let C, SCREENS, last, S;
let STEP = {}; // step id → step
let RULES_I = 0; // the trip dashboard shows from the rules screen on
let busy = false;
let prevI = null; // the screen rendered last (to animate only forward, one step at a time)
const live = { on: false, ws: null, wsOpen: false, pollTimer: null, pingTimer: null, reconnectTimer: null, chain: Promise.resolve(), lastOk: 0, lost: false, canReturn: false, riders: 0, lastCmd: 0, hostOnly: false };
const openedAt = {};
let lastToast = { text: "", at: 0 };

// decisions: the room's decision per voted step, { stepId, round, session, options, tally, total, top, winner,
// source: "votes" | "presenter" | "tie-presenter" | "no-votes", pick, lockedAt }. In Live mode they are the server's
// records, made at lock time from the frozen tally (the projector only mirrors them); in Host mode the presenter's
// pick makes one here (offline: true), handed to the server when Live comes back. Everything that needs the room's
// choice (bars, reveal, effects, lead-ins, That night, the ledger, the routes, the phones) reads them; nothing
// recomputes a winner.
const fresh = () => ({ i: 0, closed: {}, tallies: {}, decisions: {}, vote: { slot: null }, round: null });
const U = (k, v) => fmt(C.ui[k], v);
const cfg = (k, d) => C?.config?.[k] ?? d;
const scr = (i = S.i) => SCREENS[i];
const tallyOf = (slot) => S.tallies[slot] || { n: 0, counts: {} };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const isPrivateHost = (h) => /^(localhost|127\.|\[?::1\]?$)/.test(h); // only to warn that phones can't reach this machine's loopback name
// Phones join at the origin this page was loaded from (any host, port or domain). The one exception is the office
// Wi-Fi (npm run lan): it writes public/lan.json with this laptop's current Wi-Fi address, so the projector can stay
// on its loopback address while the QR code carries one phones can reach. lan.json counts only when it names the
// port this page came from, so a stale file never redirects a server on another port or behind a proxy.
let lanUrl = "";
const voteUrl = () => (lanUrl || location.origin) + "/v";
async function loadLan() {
  let url = "";
  try {
    const r = await fetch("lan.json", { cache: "no-store" });
    const j = r.ok ? await r.json() : null;
    if (j?.url && String(j.port) === location.port) url = String(j.url).replace(/\/+$/, "");
  } catch {}
  if (url !== lanUrl) {
    lanUrl = url;
    if (S) {
      cardKey = hudHTML = "";
      render();
    }
  }
}
const shortUrl = () => voteUrl().replace(/^https?:\/\//, "");

function fit() {
  document.documentElement.style.setProperty("--scale", Math.min(innerWidth / 1440, innerHeight / 810));
}
addEventListener("resize", fit);
fit();

// ------------------------------------------------------------------ sound (generated; mute from the dock or M)
const sound = {
  ctx: null,
  idle: null,
  muted: (() => { try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; } })(),
  wake() {
    if (!this.ctx) try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
    if (this.ctx.state === "suspended") this.ctx.resume().then(() => syncSound()).catch(() => {});
  },
  ok() { return !this.muted && this.ctx && this.ctx.state === "running"; },
  tone(freq, dur, at = 0, gain = 0.05) {
    if (!this.ok()) return;
    const t = this.ctx.currentTime + at;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  },
  tick() { this.tone(1046, 0.06, 0, 0.03); },
  lock() { this.tone(523, 0.12, 0, 0.05); this.tone(392, 0.16, 0.09, 0.045); },
  reveal() { this.tone(659, 0.14, 0, 0.05); this.tone(988, 0.26, 0.12, 0.05); },
  /** A card turning: a low thud under a rising shimmer. */
  flip() { this.tone(82, 0.45, 0, 0.1); this.tone(55, 0.6, 0.02, 0.08); this.tone(784, 0.18, 0.28, 0.03); this.tone(1175, 0.4, 0.4, 0.025); },
  /** A clunk and a rattle: the convoy stops for a broken bolt. */
  detour() { this.tone(98, 0.3, 0, 0.09); this.tone(73, 0.35, 0.1, 0.08); [0.35, 0.47, 0.56, 0.62].forEach((at, k) => this.tone(1500 - k * 160, 0.05, at, 0.025)); },
  // ---- The engine: the original "Fire it up" rev (a rising saw pair through an opening low-pass, a burst, then
  // settling), used for every movement, stretched to fit it. Each bike in the convoy plays it, slightly detuned,
  // on the same timeline, so the convoy revs as one.
  stopIdle() {}, // silent at rest
  rev(ms = FIRE_MS, bikes = 1) {
    if (!this.ok()) return;
    const c = this.ctx;
    const t = c.currentTime;
    const k = ms / FIRE_MS; // stretch the original 2.6 s shape
    const n = Math.max(1, bikes);
    const each = 1 / Math.sqrt(n);
    for (let b = 0; b < n; b++) {
      const d = 1 + (b - (n - 1) / 2) * 0.015;
      const o = c.createOscillator();
      const o2 = c.createOscillator();
      o.type = o2.type = "sawtooth";
      const lp = c.createBiquadFilter();
      lp.type = "lowpass";
      const g = c.createGain();
      o.frequency.setValueAtTime(45 * d, t);
      o.frequency.exponentialRampToValueAtTime(190 * d, t + 1.1 * k);
      o.frequency.exponentialRampToValueAtTime(120 * d, t + 2.2 * k);
      o2.frequency.setValueAtTime(68 * d, t);
      o2.frequency.exponentialRampToValueAtTime(280 * d, t + 1.1 * k);
      o2.frequency.exponentialRampToValueAtTime(180 * d, t + 2.2 * k);
      lp.frequency.setValueAtTime(250, t);
      lp.frequency.exponentialRampToValueAtTime(1300, t + 1.1 * k);
      lp.frequency.exponentialRampToValueAtTime(500, t + 2.4 * k);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12 * each, t + 0.25 * k);
      g.gain.setValueAtTime(0.12 * each, t + 1.3 * k);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6 * k);
      o.connect(lp);
      o2.connect(lp);
      lp.connect(g).connect(c.destination);
      o.start(t); o2.start(t);
      o.stop(t + 2.7 * k); o2.stop(t + 2.7 * k);
    }
  },
  // Every movement plays the very same rev as "Fire it up": same length, one voice (the convoy moves as one,
  // so one rev in step with it; copies on top of each other only blur the sound).
  roar() { this.rev(FIRE_MS, 1); },
  ride() { this.rev(FIRE_MS, 1); },
  nudge() { this.rev(FIRE_MS, 1); },
};
addEventListener("keydown", () => sound.wake(), { capture: true });
addEventListener("pointerdown", () => sound.wake(), { capture: true });
/** The engine idles under the cold open and the title card only. */
function syncSound() {
  if (!S) return;
  const b = scr().beat;
  sound.stopIdle(); // the engine is silent at rest; it sounds only when the bikes move (and on Fire it up)
  announce();
}
function toggleMute() {
  sound.muted = !sound.muted;
  try { localStorage.setItem(MUTE_KEY, sound.muted ? "1" : "0"); } catch {}
  if (sound.muted) sound.stopIdle();
  syncSound();
  toast(sound.muted ? "Sound off" : "Sound on");
}

// ------------------------------------------------------------------ the trip: arrival clock, fuel bill, loose bolts (engine.js)
/** The stored decision for a voted step (null before its lock). */
const decisionOf = (step) => (step && S.decisions[step.id]) || null;
/** The room's choice at a voted step: the stored decision's winner. A tie or no votes is no choice yet. */
const roomChoice = (step) => decisionOf(step)?.winner || null;
/** The answers tied at the top of the frozen tally (for the tie note). */
const tiedIds = (step) => decisionOf(step)?.top || [];
/** The presenter's pick made the decision (not the votes alone): tagged on the projector. */
const byPresenter = (step) => !!decisionOf(step)?.winner && decisionOf(step).source !== "votes";
/** The tally the bars show: once locked, the decision's frozen tally (the one the winner came from). */
const barsTally = (step) => decisionOf(step)?.tally || tallyOf(step.id);
const choiceOf = (id) => roomChoice(STEP[id]);
const trip = (i = S.i) => tripAt(C, SCREENS, i, choiceOf);
/** A DETOUR screen is passed over when its bolt isn't loose by then. */
const skipAt = (t) => SCREENS[t]?.beat === "detour" && !trip(t - 1).loose.includes(SCREENS[t].bolt);
const nextFrom = (t) => { while (t <= last && skipAt(t)) t++; return t; };
const stopById = (id) => C.stops.find((x) => x.id === id);
/** Where a bolt was planted (the stop whose option carries it). */
const boltHome = (id) => C.stops.find((st) => st.steps.some((x) => x.options?.some((o) => o.bolt === id)));
const boltChips = (id) => effectChips(C, { minutes: C.bolts[id].minutes, rupees: C.bolts[id].rupees });
function lowTurnout() {
  const s = scr();
  if (!live.on || !live.riders || !["vote", "locked"].includes(s.beat)) return false;
  const fin = S.closed[s.slot] && S.decisions[s.slot];
  if (fin) return (fin.total ? fin.tally.n / fin.total : 1) < cfg("lowTurnout", 0.3);
  const at = openedAt[s.slot];
  return !!at && Date.now() - at > 10000 && tallyOf(s.slot).n / Math.max(live.riders, tallyOf(s.slot).n) < cfg("lowTurnout", 0.3);
}

// ------------------------------------------------------------------ init
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE));
    if (s && Number.isInteger(s.i) && s.i >= 0 && s.i <= last) {
      delete s.manual; // presenter picks from before the decision records: never carried over
      delete s.final;
      return { ...fresh(), ...s };
    }
  } catch {}
  return fresh();
}
const save = () => {
  try { localStorage.setItem(STORE, JSON.stringify(S)); } catch {}
};

async function init() {
  try {
    C = await (await fetch("content/en.json", { cache: "no-store" })).json();
  } catch {
    $("#main").innerHTML = `<div class="layer"><div class="card state-msg"><h1 class="headline-lg">The ride can't start yet</h1><p class="body-lg">The story didn't load. Check the connection to the server, then reload this page.</p></div></div>`;
    return;
  }
  SCREENS = buildScreens(C);
  last = SCREENS.length - 1;
  STEP = Object.fromEntries(C.stops.flatMap((st) => st.steps).map((x) => [x.id, x]));
  RULES_I = Math.max(0, SCREENS.findIndex((x) => x.beat === "rules"));
  try { await Promise.all(["700 56px Playfair", "600 36px Playfair", "400 15px Poppins", "600 14px Poppins", "500 14px 'Red Hat Mono'"].map((f) => document.fonts.load(f))); } catch {}
  S = loadState();
  // A reload in the middle of a ride or the ignition lands where it was heading
  if (scr().transient) S.i = Math.min(last, nextFrom(S.i + 1));
  // A reload on THINK waits for the presenter instead of opening voting at once
  $("#detour").innerHTML = detourSign(C.ui.detourSign);
  await loadLan();
  setInterval(loadLan, 15000);
  render();
  setInterval(tick, 250);
  if (wantLive()) enableLive(true);
  setInterval(watchdog, 1000);
  announce();
}
const wantLive = () => new URLSearchParams(location.search).get("mode") !== "host" && location.protocol.startsWith("http");

// ------------------------------------------------------------------ results
/** The room's answer as a list (none until decided): the guess's "The room guessed". */
const roomTop = (step) => (roomChoice(step) ? [roomChoice(step)] : []);

// ------------------------------------------------------------------ render (Stitch projector: HUD, stage card, road)
const PROLOGUE = ["cold", "title", "crew", "crewClose", "ignite", "fired", "rules"];
let cardKey = "";
let bgKey = "";
let hudHTML = "";

function render() {
  const s = scr();
  // Forward one beat (passing over detours that didn't happen): only then do things animate
  const forward = prevI != null && S.i > prevI && SCREENS.slice(prevI + 1, S.i).every((x) => skipAt(x.i));
  const stop = stopOf(C, s);
  const T = trip();
  const st = $("#stage");
  document.body.dataset.beat = s.beat;
  st.dataset.beat = s.beat;
  st.dataset.p = s.beat === "lobby" || PROLOGUE.includes(s.beat) || s.beat === "ride" ? "crew" : s.beat === "detour" ? C.bolts[s.bolt]?.persona || "crew" : stopPersona(stop);
  st.classList.toggle("live", live.on);
  st.classList.toggle("riding", s.beat === "ride" || s.beat === "fired");
  st.classList.toggle("trip-on", S.i >= RULES_I);
  st.classList.toggle("focus-site", !!s.focus);
  // A team stop: the three in the convoy glow a little
  st.classList.toggle("team-stop", !!stop?.team && s.beat !== "ride");
  // Running late darkens the world a little (up to four hours late)
  st.style.setProperty("--late", S.i >= RULES_I ? Math.max(0, Math.min(1, T.minutes / 240)).toFixed(3) : "0");
  renderBackdrop(s, stop);
  renderHud(s, stop);
  renderCard(s, stop, forward);
  renderRoad(s, stop, forward, T);
  updateResults();
  updateTimers();
  updatePlayers();
  syncSound();
  prevI = S.i;
  announce();
}

/** Cross-fade: the old layer fades out while the new one fades in. */
function swap(box, html) {
  for (const old of [...box.children]) {
    if (old.classList.contains("leaving")) continue;
    old.classList.add("leaving");
    setTimeout(() => old.remove(), 600);
  }
  const el = document.createElement("div");
  el.className = "layer entering";
  el.innerHTML = html;
  box.appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove("entering")));
  return el;
}
const current = () => $("#main").lastElementChild;

// ------------------------------------------------------------------ backdrop: one world (scenes.js)
// Far layer (sky, far hills, haze) and near layer (everything nearer), the sun between them, then one grade for
// every scene: haze on the horizon, a light tint toward the stop's persona, and darker when the room runs late.
// The verge (roadside strip in the scene's own ground colour) bridges the backdrop and the asphalt.
function sceneOf(s, stop) {
  if (s.beat === "lobby") return "workbench";
  if (PROLOGUE.includes(s.beat)) return "prologue"; // Bengaluru's edge at dusk, before the convoy sets off
  if (s.beat === "ride" || s.onRoad) {
    // One panorama per leg, by the next place on the route (the pump sits on the leg to Nagpur)
    const next = C.stops.slice(s.stop).find((x) => placeOf(C, x));
    return `road-${Math.max(1, C.places.indexOf(placeOf(C, next)))}`;
  }
  return stop?.scene || "prologue";
}
/** Backdrop pixels (1920×1080) → stage pixels: drawn at 1600×900, 80 px past each side and 45 px above. */
const bgX = (x) => (x * 5) / 6 - 80;
const bgY = (y) => (y * 5) / 6 - 45;
function renderBackdrop(s, stop) {
  const k = sceneOf(s, stop);
  if (k === bgKey) return;
  bgKey = k;
  const pal = PAL[k] || PAL.prologue;
  const src = cfg("backdrops", {})[k];
  const el = swap($("#backdrop"), `<div class="far-wrap"><div class="far"></div></div><i class="sun${pal.disc ? " disc" : ""}" style="left:${bgX(pal.sun[0])}px;top:${bgY(pal.sun[1])}px"></i><div class="near-wrap"><div class="near"></div></div><i class="haze"></i><i class="tint"></i><i class="dusk"></i>`);
  el.dataset.scene = k;
  el.classList.toggle("pano", k.startsWith("road-"));
  if (src) loadLayers(el, src);
  const v = swap($("#verge"), "");
  v.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(vergeSVG(k))}")`;
  // One light for the scene: the riders take its colour as a rim, and cast their shadows away from it
  const L = lightOf(k);
  const st = $("#stage");
  st.style.setProperty("--light", L.color);
  st.style.setProperty("--lx", L.dir.toFixed(2));
  st.style.setProperty("--ground", groundOf(k));
}

/** A scene's two layers (<name>-far.webp, <name>-near.webp). A single picture (<name>.webp, .jpg or .png,
 *  for a hand-made backdrop) also works: it fills the far layer. */
const BACKDROP_TYPES = ["webp", "jpg", "png"];
function loadLayers(layer, base) {
  const set = (sel, url) => {
    if (!layer.isConnected) return;
    const d = layer.querySelector(sel);
    d.style.backgroundImage = `url("${url}")`;
    d.classList.add("ok");
  };
  const single = (k) => {
    if (k >= BACKDROP_TYPES.length || !layer.isConnected) return;
    const im = new Image();
    im.onload = () => set(".far", im.src);
    im.onerror = () => single(k + 1);
    im.src = `${base}.${BACKDROP_TYPES[k]}`;
  };
  const far = new Image();
  far.onload = () => {
    set(".far", far.src);
    const near = new Image();
    near.onload = () => set(".near", near.src);
    near.src = `${base}-near.webp`;
  };
  far.onerror = () => single(0);
  far.src = `${base}-far.webp`;
}

// ------------------------------------------------------------------ HUD: where we are and the story so far (left); players or Host mode, and the join QR (right)
function chapterText(s, stop) {
  if (PROLOGUE.includes(s.beat)) return U("prologue", { from: C.coldOpen.from, to: C.coldOpen.to, km: km(C.places[C.places.length - 1].km) });
  const place = (st) => placeOf(C, st);
  if (s.beat === "ride" || stop?.type === "pump") {
    const p = place(C.stops.slice(s.stop).find((x) => place(x)));
    return p ? U("towards", { place: p.name, km: km(p.km) }) : U("onTheRoad");
  }
  if (stop?.warmup && stop.chapter) return U("warmupChapter", { name: stop.chapter }); // Bengaluru: the warm-up, every screen
  if (!stop?.chapter || isSiteScreen(s, stop)) return "";
  const { n, total } = stopNumber(C, stop);
  return U("chapter", { n, total, name: stop.chapter });
}
/** Bengaluru's website screens (listen, look, the guess): the HUD stays quiet so the website card has the room. */
const isSiteScreen = (s, stop) => !!stop?.steps.some((x) => x.sites) && ["listen", "look", "vote", "locked", "reveal"].includes(s.beat);
const hostChip = () => `<span class="chip host"><i class="dot"></i><span class="label-lg">${esc(U("hostMode"))}</span></span>`;
const playersChip = () => `<span class="chip"><i class="dot"></i><span class="label-lg muted">${esc(U("onBoard"))}</span><b class="mono-md" id="playersN">0</b></span>`;
function joinChip() {
  return `<span class="chip join"><span class="qr-mini" data-qr="${esc(voteUrl())}"></span><span class="join-t"><b class="label-sm">${esc(C.lobby.title)}</b><span class="mono-md">${esc(shortUrl())}</span></span></span>`;
}

function renderHud(s, stop) {
  const right = s.beat === "lobby" && live.on
    ? `<span class="chip big"><i class="dot"></i><span class="label-lg muted">${esc(U("playersOnBoard"))}</span><b class="mono-lg" id="playersN">0</b></span>`
    : `${live.on ? playersChip() : hostChip()}${live.on && !["lobby", "signoff"].includes(s.beat) ? joinChip() : ""}`; // the sign-off's only code is Insight Out
  const left = s.beat === "lobby" ? `<div class="hud-l row">${pill(C, "crew", U("brand"))}</div>` : `<div class="hud-l"><span class="mono-md caps chapter">${esc(chapterText(s, stop))}</span></div>`;
  const html = `${left}<div class="hud-r">${right}</div>`;
  if (html === hudHTML) return;
  hudHTML = html;
  const h = $("#hud");
  h.className = s.beat === "lobby" ? "lobby" : "";
  h.innerHTML = html;
  h.querySelectorAll("[data-qr]").forEach((q) => (q.innerHTML = qr(q.dataset.qr)));
  setCount($("#playersN"), live.riders, true);
}
/** The build steps (Data · Delivery · Privacy · System) of each place on the route bar, from Question 1 on. */
function buildByPlace() {
  const B = buildAt(C, SCREENS, S.i, choiceOf, (id, o) => optionOf(STEP[id], o)?.type);
  if (!B) return () => null;
  const placeOfStep = (id) => C.stops.find((st) => st.steps.some((x) => x.id === id))?.place;
  return (p) => B.filter((b) => placeOfStep(b.step) === p.id);
}
function updatePlayers() {
  setCount($("#playersN"), live.riders);
}
function setCount(el, n, instant) {
  if (!el) return;
  const target = Math.max(0, n | 0);
  el.dataset.target = target;
  if (instant || el.dataset.shown == null || reduceMotion()) {
    el.dataset.shown = target;
    el.textContent = target;
    return;
  }
  if (el.dataset.ticking) return;
  const step = () => {
    const cur = Number(el.dataset.shown);
    const tgt = Number(el.dataset.target);
    if (cur === tgt || !el.isConnected) return delete el.dataset.ticking;
    const nx = cur + Math.sign(tgt - cur) * Math.max(1, Math.ceil(Math.abs(tgt - cur) / 8));
    el.dataset.shown = nx;
    el.textContent = nx;
    el.dataset.ticking = "1";
    setTimeout(step, 60);
  };
  step();
}

// ------------------------------------------------------------------ the stage card
/** The question a stop screen is about: the one being asked, or the last one answered (its Takeaway + Lead card). */
function ctxOf(s, stop) {
  if (!stop) return null;
  const votes = stop.steps.filter(isVoteStep);
  if (s.beat === "look" || (s.beat === "listen" && stop.steps.some((x) => x.sites))) return null;
  if (s.beat === "listen") return votes[0] || null;
  if (s.beat === "bridge") return votes[votes.length - 1] || null;
  const step = stepOf(C, s);
  if (!step) return null;
  if (isVoteStep(step)) return step;
  const k = stop.steps.indexOf(step);
  return [...stop.steps.slice(0, k)].reverse().find(isVoteStep) || null;
}
/** The beats of a question, all on one card (the persona's situation on the left, the question on the right). */
const QBEATS = ["listen", "vote", "locked", "reveal"];
/** Screens with a card of their own. */
const OWN_CARD = ["arrive", "ride", "detour", "intro", "dash", "night", "design", "routes", "insight", "closing", "signoff", "rules", "bridge"];
function cardKeyOf(s, stop) {
  if (s.beat === "lobby") return `lobby|${live.on}|${voteUrl()}`;
  if (s.beat === "closing") return "closing"; // the closing and "Want to go further?" share one card
  if (s.beat === "bridge") return `${s.key}|${roomChoice(ctxOf(s, stop))}`;
  if (OWN_CARD.includes(s.beat)) return s.key;
  if (s.beat === "cold") return "cold"; // one scene: the cards, then the line under them
  if (s.focus) return s.key;
  if (PROLOGUE.includes(s.beat)) return "prologue";
  return `${stop.id}|${live.on}`;
}

function renderCard(s, stop, forward) {
  const key = cardKeyOf(s, stop);
  const main = $("#main");
  main.dataset.layout = s.beat === "lobby" ? "lobby" : "card";
  if (key !== cardKey) {
    cardKey = key;
    const el = swap(main, cardHTML(s, stop));
    el.querySelectorAll("[data-qr]").forEach((q) => (q.innerHTML = qr(q.dataset.qr)));
    requestAnimationFrame(() => fitCard(el));
    el.querySelectorAll("img").forEach((im) => im.addEventListener("load", () => fitCard(el), { once: true }));
  }
  const root = current();
  if (!root) return;
  root.dataset.beat = s.beat;
  if (s.beat === "cold") patchCold(root, s, forward);
  else if (PROLOGUE.includes(s.beat) && s.beat !== "rules") patchPrologue(root, s);
  else if (stop && !OWN_CARD.includes(s.beat) && !s.focus) patchStop(root, s, stop);
  if (s.beat === "ride" && forward) rideCounter(root, s);
  fitCard(root);
}

/** Cards are never scaled: the content is written to fit at full size. This only records whether a card would
 *  run over (data-fit < 1), so a layout check can find it; anything that doesn't fit gets shorter or split. */
function fitCard(root) {
  const card = root?.querySelector(".card");
  if (!card) return;
  card.style.transform = "";
  const m = getComputedStyle($("#main"));
  const room = $("#main").clientHeight - parseFloat(m.paddingTop) - parseFloat(m.paddingBottom);
  const h = card.offsetHeight;
  card.dataset.fit = h > room ? (room / h).toFixed(3) : "1";
}

function cardHTML(s, stop) {
  if (s.beat === "lobby") return lobbyHTML();
  if (s.beat === "rules") return rulesHTML();
  if (s.focus) return siteFocusHTML(stop);
  if (s.beat === "cold") return coldHTML();
  if (PROLOGUE.includes(s.beat)) return prologueHTML();
  if (s.beat === "ride") return rideHTML(s, stop);
  if (s.beat === "arrive") return arriveHTML(stop);
  if (s.beat === "detour") return detourHTML(s);
  if (s.beat === "dash") return dashHTML(s);
  if (s.beat === "night") return nightHTML(s);
  if (s.beat === "design") return designHTML(s);
  if (s.beat === "routes") return routesHTML();
  if (s.beat === "insight") return insightHTML();
  if (s.beat === "closing" || s.beat === "signoff") return closingHTML(s);
  if (s.beat === "bridge") return bridgeHTML(s, stop);
  if (s.beat === "intro") return introHTML(stop);
  if (stop.steps.some((x) => x.sites)) return sitesCardHTML(s, stop);
  return stopCardHTML(s, stop);
}

// ------------------------------------------------------------------ prologue cards: cold open, title, who's riding, rules
// The cold open, one scene: the cards face down (only the place shows). Each turn lifts a card, spins it over
// with a thud and reveals the person, their role and their hook. They stay side by side; then the last line.
function coldHTML() {
  const CO = C.coldOpen;
  const cards = CO.cards.map((c, k) => {
    const p = C.personas[c.persona];
    return `<article class="cc" data-p="${esc(c.persona)}" data-k="${k}"><div class="cc-in">
      <div class="cc-face cc-front"><span class="avatar cc-av mystery">?</span><span class="cc-name">???</span><span class="label-sm caps cc-role">${esc(c.place)}</span><span class="cc-bars"><i></i><i></i><i></i></span></div>
      <div class="cc-face cc-back">${avatar(C, c.persona, "cc-av")}<span class="cc-name">${esc(p.name)}</span><span class="cc-tag">${esc(p.role)}</span><span class="cc-place label-sm caps">${esc(c.place)}</span><p class="cc-line balance">${esc(c.hook)}</p></div>
    </div></article>`;
  }).join("");
  return `<div class="card coldcards n${CO.cards.length}" data-p="crew"><div class="cc-grid">${cards}</div>${CO.line ? `<h1 class="cc-final balance">${esc(CO.line)}</h1>` : ""}</div>`;
}
function patchCold(root, s, forward) {
  // After the last card: all three dim and the line comes in under them
  root.querySelector(".coldcards")?.classList.toggle("final", s.line >= C.coldOpen.cards.length);
  root.querySelectorAll(".cc").forEach((c) => {
    const on = Number(c.dataset.k) <= s.line;
    if (on && !c.classList.contains("flipped") && forward && !reduceMotion()) {
      c.classList.remove("just");
      void c.offsetWidth;
      c.classList.add("just");
      sound.flip();
      // Spotlight: everything else dims while this one turns
      const box = root.querySelector(".coldcards");
      box.classList.add("focus");
      clearTimeout(box._t);
      box._t = setTimeout(() => box.classList.remove("focus"), 2200);
    }
    c.classList.toggle("flipped", on);
    c.classList.toggle("next", Number(c.dataset.k) === s.line + 1);
  });
}
/** The website in the foreground: a browser frame, the whole page scrollable (mouse wheel, or ↓ ↑). */
function siteFocusHTML(stop) {
  const site = stop.steps.find((x) => x.sites).sites[0];
  const host = site.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return `<div class="card site-focus" data-p="crew">
    <div class="sf-bar"><span class="sf-dots"><i></i><i></i><i></i></span><span class="sf-url mono-md">${icon("lock")} ${esc(host)}</span><span class="label-sm muted">Scroll ↓</span></div>
    <div class="sf-scroll" data-scroll><img src="${esc(site.page || site.image)}" alt="${esc(`The ${site.title} website`)}" /></div>
  </div>`;
}
function scrollSite(dy) {
  const el = current()?.querySelector("[data-scroll]");
  if (!el) return false;
  el.scrollBy({ top: dy, behavior: reduceMotion() ? "auto" : "smooth" });
  return true;
}
function rulesHTML() {
  const R = C.rules;
  const ics = [icon("route", "rule-ic"), clockFace(idealMinutes(C), "rule-ic"), icon("hourglass_top", "rule-ic"), warn("rule-ic")];
  return `<div class="card rules" data-p="crew">
    <h1 class="display-md balance">${esc(R.title)}</h1>
    <ul class="rule-lines">${R.lines.map((l, k) => `<li style="--k:${k}">${ics[k] || ""}<span class="pretty">${esc(l)}</span></li>`).join("")}</ul>
  </div>`;
}
function lobbyHTML() {
  const L = C.lobby;
  const left = `<div class="lobby-l"><h1 class="display-lg balance">${esc(live.on ? L.title : C.title)}</h1><p class="headline-md muted pretty">${esc(live.on ? L.line : L.hostLine)}</p></div>`;
  const right = live.on
    ? `<article class="qr-card"><div class="qr-big" data-qr="${esc(voteUrl())}"></div><span class="mono-lg">${esc(shortUrl())}</span></article>`
    : `<article class="qr-card hands">${icon("front_hand")}</article>`;
  return `<div class="lobby">${left}${right}</div>`;
}
/** Today's ride, one composed card: the label and headline; the problem and the idea side by side; the mission strip
 *  with the four build steps. Every part keeps its room from the start (revealed one per click, nothing dims). */
function storyHTML() {
  const P = C.prologue;
  if (!P) return "";
  return `<div class="pro-story hidden">
    <div class="ps-part" data-k="0"><span class="ps-label">${esc(P.label)}</span><h1 class="ps-head balance">${esc(P.headline)}</h1></div>
    <div class="ps-panels">
      <section class="ps-part" data-k="1"><span class="ps-label">${warn("ps-ic")}${esc(P.problem.label)}</span><p class="ps-text pretty">${esc(P.problem.text)}</p></section>
      <i class="ps-div ps-part" data-k="2" aria-hidden="true"></i>
      <section class="ps-part" data-k="2"><span class="ps-label">${icon("record_voice_over", "ps-ic")}${esc(P.idea.label)}</span><p class="ps-text pretty">${esc(P.idea.text)}</p></section>
    </div>
    <div class="ps-part ps-mission" data-k="3"><p class="ps-text">${esc(P.mission)}</p><span class="ps-chips">${P.steps.map((t) => `<span class="ps-chip">${esc(t)}</span>`).join("")}</span></div>
  </div>`;
}
// The prologue: one quiet card for the title, who's riding and the ignition (patched per beat)
function prologueHTML() {
  return `<div class="card prologue">
    <h1 class="display-lg balance" data-title></h1>
    <p class="headline-md pretty" data-line></p>
    ${storyHTML()}
    <span class="meter rev"><i data-rev></i></span>
  </div>`;
}
function patchPrologue(root, s) {
  const CO = C.coldOpen;
  let title = "", line = "";
  if (s.beat === "title") [title, line] = [CO.title, `${CO.from} → ${CO.to}`];
  if (s.beat === "crew") [title, line] = [C.crew.title, C.crew.line];
  // Today's ride: the story, one line per click; earlier lines stay, dimmed, the newest at full brightness
  const story = s.beat === "crewClose";
  root.querySelector(".card")?.classList.toggle("story", story);
  root.querySelector(".pro-story")?.classList.toggle("hidden", !story);
  root.querySelectorAll(".ps-part").forEach((el) => el.classList.toggle("on", story && Number(el.dataset.k) <= s.line));
  // The mission: the four build steps on the route bar glow for a moment, linking the card to the bar
  if (story && s.line === 3 && prevI === S.i - 1 && !reduceMotion()) {
    const f = $("#foot");
    f.classList.remove("glow");
    void f.offsetWidth;
    f.classList.add("glow");
    clearTimeout(f._g);
    f._g = setTimeout(() => f.classList.remove("glow"), 1600);
  }
  if (s.beat === "ignite" || s.beat === "fired") line = C.ignition.prompt;
  root.querySelector("[data-title]").textContent = title;
  const l = root.querySelector("[data-line]");
  l.textContent = line;
  l.classList.toggle("long", line.length > 140);
}

// ------------------------------------------------------------------ the road between stops: ride, arrive, hidden cost, the pump
function arriveHTML(stop) {
  const p = placeOf(C, stop);
  return `<div class="card arrive" data-p="${stopPersona(stop)}">
    <h1 class="display-lg balance">${esc(p ? p.name : stop.spot)}</h1>
    <p class="headline-md muted">${esc(stop.arrival ? U("fullConvoy") : stop.arriveLine || (p ? stop.spot : ""))}</p>
  </div>`;
}
function rideHTML(s, stop) {
  const dest = placeOf(C, stop);
  const prev = [...C.stops.slice(0, s.stop)].reverse().find((x) => placeOf(C, x));
  const from = placeOf(C, prev)?.km ?? 0;
  return `<div class="card ride">
    <span class="mono-md caps pcb">${esc(U("onTheRoad"))}</span>
    <h1 class="display-md">${esc(dest ? dest.name : stop.spot)}</h1>
    ${dest ? `<span class="mono-lg" data-km data-from="${from}" data-to="${dest.km}">${esc(km(dest.km))}</span>` : `<span class="mono-lg">${icon("local_gas_station", "saffron")}</span>`}
  </div>`;
}
/** The odometer on the ride card counts up to the next stop's km while the bikes ride. */
function rideCounter(root) {
  const el = root.querySelector("[data-km]");
  if (!el || reduceMotion()) return;
  const a = Number(el.dataset.from);
  const b = Number(el.dataset.to);
  const dur = cfg("rideMs", 3000) * 0.9;
  const t0 = performance.now();
  const step = (t) => {
    const f = Math.min(1, (t - t0) / dur);
    el.textContent = km(Math.round(a + (b - a) * (1 - (1 - f) ** 2)));
    if (f < 1 && el.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
/** A hidden cost comes due: where it came from, what happened, and what it costs. */
/** Who pays: the rider (their avatar) or the team (the three dots). */
function detourWho(id) {
  const r = boltRiders(id);
  const mark = r.length > 1 ? teamDots(r) : avatar(C, r[0], "dw-av");
  return `<span class="detour-who" data-p="${esc(r.length > 1 ? "crew" : r[0])}">${mark}${esc(boltWho(id))}</span>`;
}
function detourHTML(s) {
  const b = C.bolts[s.bolt];
  // The leaked spreadsheet comes back with the hidden cost it caused (Location pulsing, "Still identifiable", "Shared")
  const sh = b.sheet ? boltHome(s.bolt)?.sheet : null;
  return `<div class="card detour${sh ? " with-sheet" : ""}" data-p="${esc(b.persona)}">
    <div class="detour-top"><span class="dt-label">${warn("dt-warn")}${esc(C.ui.hiddenCostTitle)}</span>${chipsHTML(boltChips(s.bolt), "big")}</div>
    <h1 class="dt-title balance"><span class="dt-who" data-p="${esc(boltRiders(s.bolt).length > 1 ? "crew" : boltRiders(s.bolt)[0])}">${esc(boltWho(s.bolt))}</span> · ${esc(b.label)}</h1>
    <p class="msg balance">${esc(b.message)}</p>
    ${sh ? `<div class="detour-sheet">${sheetHTML(C, sh, { mode: b.sheet })}</div>` : ""}
  </div>`;
}
/** The petrol pump, a pause: the dashboard large, and the line the presenter says. */
function dashHTML(s) {
  const step = stepOf(C, s);
  const T = trip();
  const D = C.dashboard;
  const line = T.planted.length ? step.line : step.lineNoBolts;
  return `<div class="card dash-card" data-p="lakshmi">
    <span class="mono-md caps pcb kicker">${esc(D.mission)}</span>
    <div class="readouts">
      <div class="readout ${T.minutes > 0 ? "late" : ""}">${clockFace(T.minutes + idealMinutes(C), "big-clock")}<div><span class="r-label">${esc(D.arrival)}</span><b>${esc(clockText(C, T.minutes))}</b><span class="r-sub">${esc(vsIdeal(C, T.minutes))}</span></div></div>
      <div class="readout fuel">${icon("local_gas_station", "big-ic")}<div><span class="r-label">${esc(D.fuel)}</span><b>${esc(rupeeText(T.rupees))}</b></div></div>
      <div class="readout hc ${T.planted.length ? "owed" : ""}">${warn("big-warn")}<div><span class="r-label">${esc(D.hiddenCosts)}</span><b>${T.planted.length}</b>${T.planted.length ? `<span class="r-sub">${esc(fmt(C.ui.paidN, { n: T.broken.length }))}</span>` : ""}</div></div>
    </div>
    <p class="prompt balance">${esc(line)}</p>
  </div>`;
}

// ------------------------------------------------------------------ after a question: Takeaway + Lead, one card
/** The pill of the people we meet next (a persona, or the team's three dots); none after the last stop. */
function nextPill(si) {
  const nx = nextPeople(C, si);
  if (!nx) return "";
  return nx.team ? teamPill(C, nx.team, "label-lg", nx.name) : pill(C, nx.persona);
}
/** Takeaway + Lead: the takeaway on the left (Q3: the Insight Out line and its optional QR under it); on the right
 *  what the room's choice set going (from the stored decision), with a bar in the stop's rider's colour, then
 *  "Next:" with the next persona's pill. The left column fades in, then the right. */
function bridgeHTML(s, stop) {
  const B = stop.bridge;
  const q = ctxOf(s, stop);
  const choice = (q && movesClock(q) ? B.byChoice?.[roomChoice(q)] : "") || B.lead || "";
  const hl = B.highlight ? esc(B.highlight) : "";
  const insight = B.insight ? esc(B.insight).replace(hl || "\u0000", `<mark class="ins-mark">${hl}</mark>`) : "";
  const np = nextPill(s.stop);
  return `<div class="card bridge" data-p="${stopPersona(stop)}">
    <section class="br-col br-take">
      <span class="br-label">${esc(C.ui.takeaway)}</span>
      <h1 class="br-text balance">${esc(B.takeaway)}</h1>
      ${insight ? `<div class="br-io"><p class="br-ins pretty">${insight}</p></div>` : ""}
    </section>
    <i class="br-div" aria-hidden="true"></i>
    <section class="br-col br-lead">
      <span class="br-label">${esc(C.ui.whatsNext)}</span>
      ${choice ? `<p class="br-choice pretty" data-p="${stopPersona(stop)}">${esc(choice)}</p>` : ""}
      <div class="br-next">${np ? `<div class="row">${np}</div>` : ""}<p class="pretty"><b>${esc(C.ui.next)}</b> ${esc(B.next)}</p></div>
    </section>
  </div>`;
}
/** The character intro: one centred card in the lead-in style, the persona's avatar (the team: its three dots), the
 *  name in their colour with the role under it, and one or two short lines. The rider waits by the road. */
function introHTML(stop) {
  const p = stop.team ? null : C.personas[stop.persona];
  const mark = stop.team ? `<span class="in-dots">${teamDots(stop.team)}</span>` : avatar(C, stop.persona, "in-av");
  return `<div class="card solo intro" data-p="${stop.team ? "crew" : esc(stop.persona)}">
    ${mark}
    <div class="in-who"><b>${esc(p ? p.name : stop.teamName)}</b>${p ? `<span>${esc(p.role)}</span>` : ""}</div>
    <div class="in-lines">${stop.intro.lines.map((l, k) => `<p class="lead-in balance" style="--k:${k}">${esc(l)}</p>`).join("")}</div>
  </div>`;
}
/** The optional Insight Out QR (config.insightOut.qrUrl; nothing at all when it's empty), drawn like the
 *  "INSIGHT OUT" and "Join now" on the dark card, centred above a white box that holds only the code. */
const insightUrl = () => String(cfg("insightOut", {})?.qrUrl || "").trim();
function insightQR() {
  const url = insightUrl();
  if (!url) return "";
  const [name, action] = String(cfg("insightOut", {}).label || "Insight Out").split(" · ");
  // The heading on the dark card (the app's label style), the white box holding only the code
  return `<div class="io-wrap"><div class="io-head"><span class="sy-l sy-kicker">${esc(name)}</span>${action ? `<span class="body-lg">${esc(action)}</span>` : ""}</div><div class="io-qr"><div class="io-code" data-qr="${esc(url)}"></div></div></div>`;
}
// ------------------------------------------------------------------ the palace: that night, the routes, the close
function nightHTML(s) {
  const step = stepOf(C, s);
  const rows = nightLines(step, choiceOf);
  return `<div class="card night" data-p="crew">
    <div class="row between"><span class="kicker mono-md caps pcb">${esc(step.title)}</span><span class="room-tag">${esc(C.ui.thisRoom)}</span></div>
    <ul class="night-rows">${rows.map((r, k) => `<li data-p="${esc(r.persona)}" data-tone="${esc(r.tone)}" style="--k:${k}">${avatar(C, r.persona, "n-av")}<span class="n-label">${esc(r.label)}</span><span class="n-text">${esc(r.text)}</span></li>`).join("")}</ul>
    ${step.line ? `<p class="night-line balance">${esc(step.line)}</p>` : ""}
  </div>`;
}
/** The early-warning system you designed: one row per build step, the room's choice as a plain meaning
 *  (option.principle, from the stored decision). The rows fade in one by one. */
function designHTML(s) {
  const step = stepOf(C, s);
  const rows = (C.build?.steps || []).map((b, k) => {
    const o = optionOf(STEP[b.step], choiceOf(b.step));
    return o ? `<li style="--k:${k}"><span class="ds-l">${esc(b.label)}</span><span class="ds-m">${esc(o.principle || "")}</span></li>` : "";
  }).join("");
  return `<div class="card design" data-p="crew"><h1 class="ds-title balance">${esc(step.title)}</h1><ul class="ds-rows">${rows}</ul></div>`;
}
/** Insight Out: the label, the headline, one question per stop (its build step in small mono, as on the route bar),
 *  fading in one by one, and a quiet line under them. The QR comes on the next screen. */
function insightHTML() {
  const I = C.insightOut;
  const label = (id) => C.build?.steps.find((b) => b.step === id)?.label || "";
  return `<div class="card insight" data-p="crew">
    <span class="sy-l sy-kicker">${esc(I.label)}</span>
    <h1 class="in-head balance">${esc(I.headline)}</h1>
    <ul class="io-rows">${I.rows.map((r, k) => `<li style="--k:${k}"><span class="io-l">${esc(label(r.step))}</span><span class="io-t">${esc(r.text)}</span></li>`).join("")}</ul>
    ${I.footer ? `<p class="io-foot">${esc(I.footer)}</p>` : ""}
  </div>`;
}
/** The four routes, worked out from the content, with the room's own line; one line under them. */
function routesHTML() {
  const T = trip();
  return `<div class="card routes-only" data-p="crew">
    <div class="row between"><span class="sy-l sy-kicker">${esc(C.routes.title)}</span><span class="room-key label-lg"><i></i>${esc(C.routes.room)}: ${esc(clockText(C, T.minutes))} · ${esc(rupeeText(T.rupees))} · ${esc(fmt(C.dashboard.hiddenCostsN, { n: T.planted.length }))}</span></div>
    ${routesChart(T)}
    ${C.routes.foot ? `<p class="sy-foot balance">${esc(C.routes.foot)}</p>` : ""}
  </div>`;
}
/** The four routes (worked out from the content) and the room's own, as lines from Bengaluru to the palace, and a
 *  key under them. A route that ends the same way as the room (same arrival time, same fuel bill) is marked in the
 *  key as "This room". */
function routesChart(T) {
  const R = routes(C, SCREENS);
  const room = { id: "room", name: C.routes.room, trip: T };
  const pts = (trip) => C.stops.map((_, si) => trip.atStop[si] ?? 0);
  const all = [...R, room].map((r) => pts(r.trip));
  const lo = Math.min(-60, ...all.flat()), hi = Math.max(120, ...all.flat());
  const W = 1200, H = 250, L = 80, Rr = 96, Tp = 12, B = 30;
  const n = C.stops.length;
  const x = (k) => L + (k * (W - L - Rr)) / (n - 1);
  const y = (m) => Tp + ((hi - m) * (H - Tp - B)) / (hi - lo);
  const line = (r, cls) => `<polyline class="rt ${cls}" points="${pts(r.trip).map((m, k) => `${x(k).toFixed(1)},${y(m).toFixed(1)}`).join(" ")}"/>`;
  const same = new Set(R.filter((r) => sameEnd(r.trip, T)).map((r) => r.id));
  // The places along the bottom, each under its first stop (the start is the 6:00 PM line itself; a place with two
  // stops sits between them)
  const marks = [];
  C.stops.forEach((st, k) => {
    const p = placeOf(C, st);
    if (!p || k === 0) return;
    const ks = C.stops.map((x2, j) => (x2.place === st.place ? j : -1)).filter((j) => j >= 0);
    if (ks[0] !== k) return;
    marks.push(`<text class="axis" x="${((x(ks[0]) + x(ks[ks.length - 1])) / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(st.arrival ? st.short : p.name)}</text>`);
  });
  // End labels can collide: one label per end time, nudged apart
  const byEnd = new Map();
  for (const r of [...R, room]) {
    const k = r.trip.minutes;
    if (!byEnd.has(k)) byEnd.set(k, []);
    byEnd.get(k).push(r);
  }
  const ends = [...byEnd].map(([m, rs]) => ({ rs, yy: y(m), m })).sort((a, b) => a.yy - b.yy);
  for (let k = 1; k < ends.length; k++) if (ends[k].yy - ends[k - 1].yy < 18) ends[k].yy = ends[k - 1].yy + 18;
  const endText = (e) => {
    const r = e.rs.find((x2) => x2.id === "room") || e.rs[0];
    return `<text class="rt-end ${r.id}" x="${x(n - 1) + 10}" y="${(e.yy + 5).toFixed(1)}">${esc(clockText(C, e.m))}</text>`;
  };
  const svg = `<svg class="route-chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">
    <line class="ideal" x1="${L}" x2="${x(n - 1)}" y1="${y(0)}" y2="${y(0)}"/><text class="axis" x="${L - 10}" y="${y(0) + 5}" text-anchor="end">${esc(clockText(C, 0))}</text>
    ${C.stops.map((_, k) => (k ? `<line class="tick" x1="${x(k)}" x2="${x(k)}" y1="${Tp}" y2="${H - B}"/>` : "")).join("")}
    ${marks.join("")}
    ${R.map((r) => line(r, r.id)).join("")}${line(room, "room")}
    <circle class="rt-dot" cx="${x(n - 1)}" cy="${y(T.minutes)}" r="6"/>
    ${ends.map(endText).join("")}
  </svg>`;
  const key = [...R.map((r) => `<li class="${r.id}${same.has(r.id) ? " is-room" : ""}"><i></i>${esc(r.name)}${same.has(r.id) ? ` = ${esc(C.routes.room)}` : ""}</li>`), `<li class="room"><i></i>${esc(C.routes.room)}</li>`].join("");
  return `${svg}<ul class="sy-key">${key}</ul>`;
}
function closingHTML(s) {
  const step = stepOf(C, s);
  // The sign-off, one scene: the label, the headline and the line to Insight Out on the left; the QR on the right
  if (s.beat === "signoff")
    return `<div class="card signoff2${insightUrl() ? " with-qr" : ""}" data-p="crew">
      <section class="so-text">${step.signoffLabel ? `<span class="br-label">${esc(step.signoffLabel)}</span>` : ""}<h1 class="so-head">${esc(step.signoff)}</h1>${step.signoffLine && insightUrl() ? `<i class="so-rule" aria-hidden="true"></i><p class="so-line">${esc(step.signoffLine)}</p>` : ""}</section>
      ${insightUrl() ? `<i class="br-div" aria-hidden="true"></i>${insightQR()}` : ""}
    </div>`;
  return `<div class="card prologue closing" data-p="crew"><ul class="closing-lines">${step.lines.map((l, k) => `<li style="--k:${k}" class="balance">${esc(l)}</li>`).join("")}</ul></div>`;
}

// ------------------------------------------------------------------ a question: the situation on the left, the question on the right
/** The rider's card, a quick-reference panel: the header, then label/value rows (Q1, Q2), the spreadsheet (Q3) or
 *  the team's voices (Q4). Labels and values, never sentences. */
function situationHTML(stop) {
  if (stop.team) return teamHTML(stop);
  const pid = stop.persona;
  if (stop.sheet) return `<aside class="situ sheet-col" data-p="${esc(pid)}">${cardHead(stop)}${sheetHTML(C, stop.sheet)}</aside>`;
  return `<aside class="situ" data-p="${esc(pid)}">
    ${cardHead(stop)}
    <dl class="meta">${(stop.meta || []).map((m) => `<div><dt>${esc(m.label)}</dt><dd>${esc(m.value)}</dd></div>`).join("")}</dl>
  </aside>`;
}
/** The one header every rider card uses: avatar · Name, and one line under it: Role · Spot (the town is on the km
 *  badge). A team: its name and the town, no avatar. */
function cardHead(stop) {
  const place = placeOf(C, stop);
  if (stop.team)
    return `<div class="situ-head"><div class="situ-who"><b>${esc(stop.teamName)}</b><span>${esc(place?.name || stop.spot)}</span>${stop.teamLine ? `<span class="situ-line">${esc(stop.teamLine)}</span>` : ""}</div></div>`;
  const p = C.personas[stop.persona];
  return `<div class="situ-head">${avatar(C, stop.persona, "situ-av")}<div class="situ-who"><b>${esc(p.name)}</b><span>${esc(p.role)} · ${esc(stop.tag || stop.spot)}</span></div></div>`;
}
/** A three-voice stop: the header, then one row per persona (avatar, name, their line). */
function teamHTML(stop) {
  return `<aside class="situ team" data-p="crew">
    ${cardHead(stop)}
    <ul class="team-rows">${stop.voices.map((v, k) => `<li data-p="${esc(v.persona)}" style="--k:${k}">${avatar(C, v.persona, "tm-av")}<div><b>${esc(C.personas[v.persona].name)}</b><p>“${esc(v.line)}”</p></div></li>`).join("")}</ul>
  </aside>`;
}
function stopCardHTML(s, stop) {
  const ctx = ctxOf(s, stop);
  return `<div class="card stop qcard${stop.sheet ? " has-sheet" : ""}" data-p="${stopPersona(stop)}">
    ${situationHTML(stop)}
    <div class="col-q">
      <span class="q-n" data-qn></span>
      <h1 class="q-head balance" data-head></h1>
      <div class="q-status"><span class="status" data-status></span><span class="meter q-meter"><i data-meter></i></span></div>
      ${ctx ? `<div class="opts n${ctx.options.length}">${ctx.options.map((o, k) => optionCard(C, ctx, o, k)).join("")}</div>` : ""}
    </div>
    <div class="after q-after" data-after></div>
  </div>`;
}
/** The question column: number and status, the lead-in line, the question, the timer bar, the answers, the outcome. */
function questionColHTML(ctx) {
  return `<div class="q-top"><span class="q-n" data-qn></span><span class="status" data-status></span></div>
    <p class="story" data-story></p>
    <h1 class="q-head balance" data-head></h1>
    <span class="meter q-meter"><i data-meter></i></span>
    ${ctx ? `<div class="opts n${ctx.options.length}">${ctx.options.map((o, k) => optionCard(C, ctx, o, k)).join("")}</div>` : ""}
    <div class="after" data-after></div>`;
}
/** The voice (the crew's, in quotes) or the persona's intro line on LISTEN; the question's lead-in after it. */
function storyOf(s, stop, ctx) {
  if ((s.beat === "listen" || s.beat === "look") && stop.voice) return { text: `“${stop.voice}”` };
  return null;
}
function patchStop(root, s, stop) {
  const ctx = ctxOf(s, stop);
  const story = root.querySelector("[data-story]");
  if (story) {
    const st = storyOf(s, stop, ctx);
    story.classList.toggle("solo", s.beat === "listen" || s.beat === "look");
    story.classList.toggle("context", !!st?.context);
    story.textContent = st ? st.text : "";
  }
  const qn = root.querySelector("[data-qn]");
  if (qn) qn.textContent = ctx?.type === "question" ? questionOf(C, ctx.id) : ctx?.type === "guess" && stop.warmup ? U("warmupQuestion") : "";
  // A team stop's LISTEN: the voices are in the team card; the right side names the place
  const head = root.querySelector("[data-head]");
  // LISTEN names the place; from VOTE on, the question
  const place = placeOf(C, stop);
  if (head) head.textContent = s.beat === "listen" && ctx?.type === "guess" ? "" : ctx ? ctx.question : "";
  // Arif's spreadsheet follows the room's choice at the reveal (column by column)
  const sheet = root.querySelector(".qcard .xsheet");
  if (sheet) sheet.dataset.mode = s.beat === "reveal" && movesClock(ctx) && roomChoice(ctx) ? roomChoice(ctx) : "full";
  refreshStatus(root, s, ctx);
  const sites = root.querySelector(".sites");
  if (sites) sites.classList.toggle("flipped", ctx?.type === "guess" && s.beat === "reveal");
  const guessed = root.querySelector("[data-guessed]");
  if (guessed) guessed.innerHTML = ctx?.type === "guess" && s.beat === "reveal" ? guessHTML(stop) : "";
}
/** The status line and the line under the answers: both can change while LOCKED (a tie broken by a pick). */
function refreshStatus(root, s, ctx) {
  const stat = root.querySelector("[data-status]");
  if (stat) {
    const html = statusHTML(s, ctx);
    if (stat.dataset.html !== html) stat.innerHTML = stat.dataset.html = html;
  }
  const after = root.querySelector("[data-after]");
  if (after) {
    const html = afterHTML(s, ctx);
    if (after.dataset.html !== html) after.innerHTML = after.dataset.html = html;
  }
}
/** Voting open (or, at 0, Time's up) / Votes locked / The room chose B, with the clock and the count. */
function statusHTML(s, ctx) {
  if (!ctx) return "";
  const voted = live.on ? `<span class="st-voted" data-voted></span>` : "";
  // Voting is open but the presenter hasn't started the countdown: people read the question (and can vote already)
  if (["vote", "listen"].includes(s.beat) && S.vote.slot === ctx.id && S.vote.waiting && !S.closed[ctx.id])
    return `<span class="st-label pcb st-open"><i class="dot pulse"></i>${esc(U("votingOpenRead"))}</span>${voted}`;
  if (s.beat === "vote" && !S.closed[s.slot])
    return live.on
      ? `<span class="st-label pcb st-open"><i class="dot pulse"></i>${esc(U("votingOpen"))}</span><span class="st-label st-up">${esc(U("timesUp"))}</span><span class="st-clock pcb" data-clock></span>${voted}`
      : `<span class="st-label pcb st-open">${icon("front_hand")}${esc(U("showOfHands"))}</span><span class="st-label st-up">${esc(U("timesUp"))}</span><span class="st-clock pcb" data-clock></span>`;
  if (s.beat === "vote" || s.beat === "locked") {
    // The leading answer is named here (the answers themselves never change width)
    const lead = s.beat === "locked" ? roomChoice(ctx) : null;
    const who = byPresenter(ctx) ? C.ui.presenterPick : C.ui.leading;
    // No choice at the lock: a tie or no votes, the presenter picks (in Live mode, once the server has decided)
    const d = decisionOf(ctx);
    const wait = s.beat === "locked" && !lead && (d || !live.on) ? `<span class="st-lead tie-note">${esc(d?.source === "tie-presenter" ? C.ui.tie : C.ui.noVotes)}</span>` : "";
    return `<span class="st-label muted">${icon("lock")}${esc(U("votesLocked"))}</span>${lead ? `<span class="st-lead">${esc(who)}: ${esc(lead)}</span>` : wait}${voted}`;
  }
  return ""; // the reveal: the chosen answer, its outcome and its chips say it all
}
/** Under the answers: the outcome (REVEAL: its type, effect chips, one line), or who built the website (the guess).
 *  A tie note goes in the status row. */
function afterHTML(s, ctx) {
  if (!ctx) return "";
  if (s.beat === "reveal" && movesClock(ctx)) {
    const o = optionOf(ctx, roomChoice(ctx));
    return o ? `<div class="outcome" data-t="${esc(o.type)}">${chipsHTML([{ cls: "type", text: typeLabel(C, o.type) }, ...effectChips(C, o)], "big")}<p class="outcome-line pretty">${esc(o.outcome || "")}</p></div>` : "";
  }
  if (s.beat === "reveal" && ctx.type === "guess") {
    // The warm-up's cost (whatever the room picked): the chips, and the line that points at the dashboard
    const fx = ctx.effect ? `<div class="outcome warmup">${chipsHTML(effectChips(C, ctx.effect), "big")}${ctx.effectLine ? `<p class="outcome-line pretty">${esc(ctx.effectLine)}</p>` : ""}</div>` : "";
    return `<p class="reveal-note balance">${esc(ctx.revealNote || "")}</p>${ctx.revealLine ? `<p class="reveal-line balance">${esc(ctx.revealLine)}</p>` : ""}${fx}`;
  }
  return "";
}

// Stop 1: the website (the bundled screenshot), flipping on the reveal; the guess beside it
function sitesCardHTML(s, stop) {
  const ctx = ctxOf(s, stop);
  const sites = stop.steps.find((x) => x.sites).sites;
  const cards = sites
    .map((site) => {
      const host = site.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
      return `<article class="site" data-p="${esc(site.tone || "crew")}"><div class="site-in">
        <div class="face front"><div class="row between"><span class="title-md">${esc(site.title)}</span>${icon(site.icon || "link", "pcb")}</div>
          <div class="shot"><div class="frame"><img src="${esc(site.image)}" alt="${esc(`The ${site.title} website`)}" /></div><div class="row between"><span class="label-sm">${esc(site.caption || "")}</span><span class="mono-md pcb">${esc(host)}</span></div></div></div>
        <div class="face back"><div class="row between"><span class="title-md">${esc(site.title)}</span>${icon(site.icon || "link", "pcb")}</div>
          <div class="back-in">${icon(site.icon || "link", "big pcb")}<span class="label-sm pcb">${esc(site.caption || "")}</span><span class="mono-md">${esc(host)}</span></div></div>
      </div></article>`;
    })
    .join("");
  const crew = `<div class="row">${pill(C, "crew", C.personas.crew.name)}</div>`;
  if (!ctx)
    return `<div class="card stop sites-look" data-p="crew"><div class="col-main">${crew}<div class="sl-grid"><p class="story" data-story></p><div class="sites big${sites.length === 1 ? " one" : ""}">${cards}</div></div></div></div>`;
  return `<div class="card stop sites-q" data-p="crew">
    <div class="col-main">${crew}<div class="sites${sites.length === 1 ? " one" : ""}">${cards}</div><p class="guessed" data-guessed></p></div>
    <div class="col-q">${questionColHTML(ctx)}</div>
  </div>`;
}
function guessHTML(stop) {
  const guess = stop.steps.find((x) => x.type === "guess");
  const top = guess && roomTop(guess)[0];
  if (!top) return "";
  const t = barsTally(guess);
  return `<span class="muted">${esc(U("roomGuessed"))}</span> <b>${esc(top)}. ${esc(guess.options.find((x) => x.id === top).text)}</b>${t.n ? ` <span class="mono-md pcb">${pct(t.counts[top] || 0, t.n)}%</span>` : ""}`;
}

// ------------------------------------------------------------------ results on the answers
function updateResults() {
  const s = scr();
  const stop = stopOf(C, s);
  const root = current();
  if (!root || !QBEATS.includes(s.beat)) return;
  const step = ctxOf(s, stop);
  if (!step || !isVoteStep(step)) return;
  if (s.beat === "locked" || s.beat === "vote") refreshStatus(root, s, step);
  // Open voting: the live tally. Locked and after: the decision's frozen tally, the same one the winner came from.
  const t = s.beat === "vote" && !S.closed[s.slot] ? tallyOf(step.id) : barsTally(step);
  const d = decisionOf(step);
  const q = movesClock(step);
  const pre = s.beat === "listen";
  const choice = roomChoice(step);
  // LOCKED: the room's choice is marked (or, on a tie, the tied ones); REVEAL: the room's choice (or the guess's answer)
  const lead = s.beat === "locked" ? choice : null;
  const chosen = s.beat === "reveal" ? (q ? choice : step.answer) : null;
  const tie = s.beat === "locked" && !choice ? tiedIds(step) : [];
  const tagPick = byPresenter(step);
  root.querySelectorAll(".opt[data-o]").forEach((el) => {
    const id = el.dataset.o;
    let p = pct(t.counts[id] || 0, t.n);
    let txt = t.n ? `${p}%` : "";
    if (!t.n && d?.winner && !pre) {
      p = d.winner === id ? 100 : 0; // Host mode: the room's pick, entered by hand
      txt = "";
    }
    el.style.setProperty("--p", `${pre ? 0 : p}%`);
    el.querySelector(".pct").textContent = pre ? "" : txt;
    el.classList.toggle("lead", lead === id);
    el.classList.toggle("chosen", chosen === id);
    el.classList.toggle("tie", tie.length > 1 && tie.includes(id));
    el.classList.toggle("picked", s.beat === "vote" && d?.winner === id);
    const o = chosen === id && q ? optionOf(step, id) : null;
    el.dataset.t = o?.type || (chosen === id ? "answer" : "");
    // "Presenter's pick" on the room's choice whenever the presenter's pick decided it (locked and reveal)
    const pickTag = tagPick && choice === id && s.beat !== "listen" ? `<span class="tag pick">${esc(C.ui.presenterPick)}</span>` : "";
    const tags = lead === id ? (tagPick ? pickTag : `<span class="tag lead">${esc(C.ui.leading)}</span>`) : o ? `<span class="tag" data-t="${esc(o.type)}">${esc(typeLabel(C, o.type))}</span>${pickTag}` : chosen === id ? `<span class="tag" data-t="answer">${esc(C.ui.answer)}</span>` : "";
    const box = el.querySelector(".tags");
    if (box.dataset.html !== tags) box.innerHTML = box.dataset.html = tags;
  });
  // "X / Y voted": X from the same tally as the bars; Y never fewer than X (at the lock, the riders then)
  const total = s.beat !== "vote" || S.closed[s.slot] ? Math.max(d?.total || 0, t.n) : Math.max(live.riders, t.n);
  root.querySelectorAll("[data-voted]").forEach((v) => (v.textContent = U("voted", { n: t.n, total })));
  const g = root.querySelector("[data-guessed]");
  if (g && s.beat === "reveal") g.innerHTML = guessHTML(stop);
}

// ------------------------------------------------------------------ the road: convoy, milestone, route and fuel
const SLOT = 184;
const JOIN_BIG = ["guess", "q1"]; // the steps whose vote screen shows the medium join QR
const LEFT = 48;
let roadKey = "";

/** The stop's persona waits by the road from their arrival until they join on the Takeaway + Lead card. */
function waitingAt(s, stop, joined) {
  const pid = stop?.persona;
  if (!pid || pid === "crew" || joined.includes(pid)) return null;
  return ["arrive", "detour", "intro", "listen", "vote", "locked", "reveal"].includes(s.beat) ? pid : null;
}
const D = () => C.dashboard;
function rider(pid) {
  const el = document.createElement("div");
  el.className = "rider";
  el.dataset.p = pid;
  // The lead motorcycle carries the trip dashboard: arrival (a small clock face, the time, early or late), the fuel
  // bill and the hidden costs, each with its label
  const dash = pid === "crew"
    ? `<span class="dash"><span class="dchips"></span>
        <span class="dcell"><span class="dl">${esc(D().arrival)}</span><span class="dv">${clockFace(idealMinutes(C), "dclock")}<b class="dt"></b><span class="dlate"></span></span></span><i class="dsep"></i>
        <span class="dcell"><span class="dl">${esc(D().fuel)}</span><span class="dv">${icon("local_gas_station", "dfuel")}<b class="df"></b></span></span><i class="dsep"></i>
        <span class="dcell"><span class="dl">${esc(D().hiddenCosts)}</span><span class="dv">${warn("dwarn")}<b class="dh"></b></span></span></span>`
    : "";
  el.innerHTML = `<span class="tagrow"><span class="tag label-sm">${icon(personaIcon(C, pid))}<span></span></span>${dash}</span><span class="bikebox"><i class="shadow"></i>${bike(pid, { beam: pid === "crew" })}<span class="bolts"></span></span>`;
  return el;
}

// ------------------------------------------------------------------ the dashboard on the lead motorcycle
let shown = null; // { minutes, rupees } on the dashboard right now
let dashTimer = null;
function setHands(el, total) {
  el.querySelector(".mh")?.style.setProperty("transform", `rotate(${total * 6}deg)`);
  el.querySelector(".hh")?.style.setProperty("transform", `rotate(${total * 0.5}deg)`);
}
function tween(from, to, ms, fn) {
  if (reduceMotion() || from === to) return fn(to);
  const t0 = performance.now();
  const step = (t) => {
    const f = Math.min(1, (t - t0) / ms);
    fn(Math.round(from + (to - from) * (1 - (1 - f) ** 3)));
    if (f < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
/** Move the dashboard to the trip's values; animate (hands sweep, rupees tick, change chips) when asked. */
function updateDash(T, { animate = false, delay = 0 } = {}) {
  const dash = $("#convoy .rider.lead .dash");
  if (!dash) return;
  const now = { minutes: T.minutes, rupees: T.rupees, hidden: T.planted.length };
  if (shown && shown.minutes === now.minutes && shown.rupees === now.rupees && shown.hidden === now.hidden && dash.dataset.ready) return;
  const prev = shown && dash.dataset.ready ? shown : null;
  shown = now;
  clearTimeout(dashTimer);
  const apply = () => {
    dash.dataset.ready = "1";
    const base = idealMinutes(C);
    setHands(dash, base + now.minutes);
    dash.classList.toggle("late", now.minutes > 0);
    dash.classList.toggle("owed", now.hidden > 0);
    const dt = dash.querySelector(".dt"), df = dash.querySelector(".df");
    dash.querySelector(".dlate").textContent = vsIdeal(C, now.minutes);
    dash.querySelector(".dh").textContent = String(now.hidden);
    if (!animate || !prev) {
      dt.textContent = clockText(C, now.minutes);
      df.textContent = rupeeText(now.rupees);
      return;
    }
    tween(prev.minutes, now.minutes, 1200, (m) => (dt.textContent = clockText(C, m)));
    tween(prev.rupees, now.rupees, 1200, (r) => (df.textContent = rupeeText(r)));
    const dm = now.minutes - prev.minutes, dr = now.rupees - prev.rupees;
    const chips = [];
    if (dm) chips.push({ cls: dm < 0 ? "saved" : "added", text: deltaText(C, dm) });
    if (dr) chips.push({ cls: "rupees", text: `${dr > 0 ? "+" : "\u2212"}${rupeeText(Math.abs(dr))}` });
    const box = dash.querySelector(".dchips");
    box.innerHTML = chipsHTML(chips, "float");
    dash.classList.remove("bump");
    void dash.offsetWidth;
    dash.classList.add("bump");
    sound.ok() && dm && sound.tick();
  };
  if (animate && delay && !reduceMotion()) dashTimer = setTimeout(apply, delay);
  else apply();
}

/** Hidden costs as amber "!" badges, labelled, on the bikes of the people whose stop left them. One that comes
 *  due falls off. */
/** The riders a hidden cost belongs to (Q4's: all three). Never the Tech4Good crew. */
const boltRiders = (id) => (C.bolts[id].riders || [C.bolts[id].persona]).filter((p) => p && p !== "crew");
/** "Meera's shortcut" / "The team's shortcut", for the card that names who pays. */
const boltWho = (id) => {
  const r = boltRiders(id);
  return r.length > 1 ? C.ui.teamShortcut : fmt(C.ui.shortcutOf, { name: C.personas[r[0]]?.name || "" });
};
function renderBolts(s, T, forward) {
  const convoy = $("#convoy");
  const want = new Set(T.loose);
  convoy.querySelectorAll(".boltb").forEach((b) => {
    if (want.has(b.dataset.b) || b.classList.contains("falling")) return;
    if (forward && s.beat === "detour" && s.bolt === b.dataset.b && !reduceMotion()) {
      setTimeout(() => {
        b.classList.add("falling");
        setTimeout(() => b.remove(), 1200);
      }, 1100);
    } else b.remove();
  });
  for (const id of T.loose)
    for (const pid of boltRiders(id)) {
      const host = convoy.querySelector(`.rider[data-p="${pid}"]:not(.lead) .bolts`);
      if (!host || host.querySelector(`.boltb[data-b="${id}"]`)) continue;
      host.insertAdjacentHTML("beforeend", `<span class="boltb${forward && s.beat === "reveal" ? " new" : ""}" data-b="${esc(id)}">${warn()}<span class="bl">${esc(C.ui.hiddenCost)}</span></span>`);
    }
}

function renderRoad(s, stop, forward, T) {
  const convoy = $("#convoy");
  const joined = convoyAt(C, SCREENS, S.i);
  const waiting = waitingAt(s, stop, joined);
  const n = joined.length + (waiting ? 1 : 0);
  const leadX = LEFT + n * SLOT;
  const want = ["crew", ...joined, ...(waiting ? [waiting] : [])];
  convoy.querySelectorAll(".rider").forEach((el) => !want.includes(el.dataset.p) && el.remove());
  want.forEach((pid, k) => {
    let el = convoy.querySelector(`.rider[data-p="${pid}"]`);
    const fresh = !el;
    if (fresh) {
      el = rider(pid);
      if (pid === waiting) el.classList.add("waiting");
      convoy.appendChild(el);
    }
    const x = pid === "crew" ? leadX : leadX - k * SLOT;
    el.classList.toggle("lead", pid === "crew");
    if (fresh) {
      el.style.transition = "none";
      el.style.setProperty("--x", `${x}px`);
      void el.offsetWidth;
      el.style.transition = "";
    } else el.style.setProperty("--x", `${x}px`);
    const joining = el.classList.contains("waiting") && pid !== waiting;
    el.classList.toggle("waiting", pid === waiting);
    if (joining && forward && !reduceMotion()) {
      el.classList.remove("joined");
      void el.offsetWidth;
      el.classList.add("joined");
    }
    const name = pid === "crew" ? U("brand") : C.personas[pid].name;
    el.querySelector(".tag > span").textContent = name;
  });
  // The palace: the full convoy rolls in together
  if (s.beat === "arrive" && stop?.arrival && forward && !reduceMotion()) {
    for (const el of convoy.querySelectorAll(".rider")) el.style.transition = "none";
    convoy.classList.remove("roll-in");
    void convoy.offsetWidth;
    convoy.classList.add("roll-in");
    requestAnimationFrame(() => convoy.querySelectorAll(".rider").forEach((el) => (el.style.transition = "")));
  }
  const lead = convoy.querySelector(".rider.lead");
  lead.classList.toggle("rev", s.beat === "fired");
  $("#backdrop").style.setProperty("--par", String(leadX - LEFT));

  // The trip: the dashboard moves with a reveal or a hidden cost (a beat later, so the room sees the cause first)
  const animate = forward && ["reveal", "detour"].includes(s.beat);
  updateDash(T, { animate, delay: s.beat === "detour" ? 900 : 700 });
  renderBolts(s, T, forward);
  // A hidden cost comes due: the convoy stops with a jolt and the DETOUR sign swings in beside the milestone
  const dt = $("#detour");
  dt.classList.toggle("on", s.beat === "detour");
  dt.style.setProperty("--x", `${1440 - 48 - 132}px`); // where the milestone stands (it steps aside for the sign)
  if (s.beat === "detour" && forward && !reduceMotion()) {
    for (const el of [convoy, dt]) {
      el.classList.remove("jolt", "swing");
      void el.offsetWidth;
    }
    convoy.classList.add("jolt");
    dt.classList.add("swing");
    sound.detour();
  }

  // The milestone: the stop's km and name in its colour (sliding in from the horizon on a ride)
  const sign = $("#sign");
  const signKey = s.beat === "lobby" || PROLOGUE.includes(s.beat) ? "start" : stop?.id || "";
  if (sign.dataset.k !== signKey) {
    sign.dataset.k = signKey;
    const p = s.beat === "lobby" || PROLOGUE.includes(s.beat) ? C.places[0] : placeOf(C, stop);
    const pid = signKey === "start" ? "lakshmi" : stopPersona(stop);
    const same = stop && C.stops.filter((x) => x.place === stop.place).indexOf(stop) > 0;
    sign.innerHTML = p ? milestone(pid, km(p.km), same ? stop.spot : p.name) : stop ? milestone("lakshmi", stop.sign || stop.spot, "", "local_gas_station") : "";
  }
  sign.classList.toggle("beside", s.beat === "lobby");
  sign.style.setProperty("--x", `${leadX + 192 + 24}px`);
  if (s.beat === "ride" && forward) {
    sign.classList.remove("arriving");
    void sign.offsetWidth;
    sign.style.animationDuration = `${cfg("rideMs", 3000)}ms`;
    sign.classList.add("arriving");
  } else if (s.beat !== "ride") sign.classList.remove("arriving");

  // Late joiners: a medium QR code by the road while the first two votes are open (the guess and Question 1)
  const jb = $("#joinbig");
  const wantJoin = live.on && s.beat === "vote" && !S.closed[s.slot] && JOIN_BIG.includes(s.step);
  const jk = wantJoin ? voteUrl() : "";
  if (jb.dataset.k !== jk) {
    jb.dataset.k = jk;
    jb.innerHTML = wantJoin ? `<div class="jb-qr" data-qr="${esc(voteUrl())}"></div><span class="jb-t"><b>${esc(C.lobby.title)}</b><span>${esc(shortUrl())}</span></span>` : "";
    jb.querySelectorAll("[data-qr]").forEach((q) => (q.innerHTML = qr(q.dataset.qr)));
  }
  jb.classList.toggle("on", wantJoin);

  // Bottom HUD: route progress (and the lobby's tagline), fuel
  const cur = Math.max(0, routeAt(C, SCREENS, S.i));
  const personaAt = (p) => {
    if (stop && stop.place === p.id) return stopPersona(stop);
    return stopPersona(C.stops.find((x) => x.place === p.id && x.persona)) || "crew";
  };
  const buildOf = buildByPlace();
  const rk = JSON.stringify([s.beat === "lobby", cur, s.beat === "ride", stop?.id, C.places.map(buildOf)]);
  if (rk !== roadKey) {
    roadKey = rk;
    $("#route").innerHTML = `<nav class="stops">${route(C, cur, { lobby: s.beat === "lobby", personaAt, riding: s.beat === "ride", buildAt: buildOf })}</nav>`;
    $("#foot").classList.toggle("lobby", s.beat === "lobby");
  }
}

// ------------------------------------------------------------------ timers: THINK and VOTE clocks (mm:ss and a draining bar)
const voteView = () => {
  const v = S.vote;
  if (!v?.slot) return { slot: null, duration: 0, remainingMs: 0, paused: false, locked: false, running: false, waiting: false };
  const left = v.locked ? 0 : v.paused || !v.endsAt ? v.left : Math.max(0, v.endsAt - Date.now());
  return { slot: v.slot, duration: v.duration, remainingMs: left, paused: !!v.paused, locked: !!v.locked, running: !!v.endsAt && !v.paused && !v.locked, waiting: !!v.waiting && !v.locked };
};
let lastTick = 0;
function showClock(root, ms, frac, paused, up = false) {
  root.querySelector(".card")?.classList.toggle("times-up", up);
  root.querySelectorAll("[data-clock]").forEach((c) => {
    c.textContent = clock(ms);
    c.classList.toggle("paused", !!paused);
  });
  root.querySelectorAll("[data-meter]").forEach((m) => (m.style.transform = `scaleX(${Math.max(0, Math.min(1, frac))})`));
}
/** The voted step whose voting runs on this screen: the question screen, and the situation screen before it. */
function voteStepAt(s) {
  if (s?.beat === "vote") return stepOf(C, s);
  if (s?.beat === "listen") return ctxOf(s, stopOf(C, s));
  return null;
}
function updateTimers() {
  const s = scr();
  const root = current();
  if (!root) return;
  // Voting locks when the countdown ends (or when the presenter locks or moves on to the reveal)
  const vs = voteStepAt(s);
  if (vs && !busy && !modalOpen) {
    const v = voteView();
    if (v.slot === vs.id && v.running && v.remainingMs <= 0 && !S.closed[vs.id]) {
      if (s.beat === "vote") return next();
      lockVotes(vs.id);
      return commit();
    }
  }
  if (s.beat === "vote" || (s.beat === "listen" && vs)) {
    const v = voteView();
    const id = s.beat === "vote" ? s.slot : vs.id;
    const on = v.slot === id && !v.locked && !S.closed[id];
    // Before the presenter starts it: no clock, no bar (voting is open, the room reads the question)
    root.querySelector(".card")?.classList.toggle("vote-waiting", on && v.waiting);
    root.querySelector(".card")?.classList.toggle("vote-on", on);
    showClock(root, on ? v.remainingMs : 0, on && v.duration ? v.remainingMs / (v.duration * 1000) : 0, v.paused, on && !v.waiting && v.remainingMs <= 0);
    if (on && live.on && !openedAt[id]) openedAt[id] = Date.now();
    if (on && v.running) {
      const sec = Math.ceil(v.remainingMs / 1000);
      if (sec <= 5 && sec >= 1 && sec !== lastTick) {
        lastTick = sec;
        sound.tick();
      }
    }
  }
}

const newId = () => Math.random().toString(36).slice(2, 10);
/** Open (or reopen) voting on a step: a new session, and the step's decision (with any presenter pick) comes off.
 *  Votes already in stay (one per phone per step; the first vote counts). wait: voting is open but the countdown
 *  waits for the presenter (startTimer); otherwise it runs at once. */
function startVote(slot, seconds, wait = false) {
  const d = seconds || cfg("voteSeconds", 120);
  S.vote = { slot, id: newId(), duration: d, endsAt: wait ? null : Date.now() + d * 1000, left: d * 1000, paused: false, locked: false, waiting: wait };
  delete S.closed[slot];
  delete S.decisions[slot];
  lastTick = 0;
}
/** The presenter is ready: the countdown starts (voting was already open). */
function startTimer() {
  const v = S.vote;
  S.vote = { ...v, waiting: false, paused: false, endsAt: Date.now() + v.left };
  lastTick = 0;
}
/** Voting is open on the step on screen and its countdown hasn't started yet. */
function timerWaiting(s = scr()) {
  const vs = voteStepAt(s);
  return !!vs && S.vote.slot === vs.id && !!S.vote.waiting && !S.vote.locked && !S.closed[vs.id];
}
/** Lock: voting stops. In Live mode the server makes the decision from its frozen tally (the next sync brings it
 *  back); in Host mode the decision is the presenter's pick (already made, or still to come). */
function lockVotes(slot) {
  S.vote = { ...S.vote, locked: true, endsAt: null, left: 0, paused: false, waiting: false };
  S.closed[slot] = true;
  sound.lock();
}

// ------------------------------------------------------------------ flow
/** Move to screen t, running what entering it means (start a timer, lock votes, play a ride). */
function go(t) {
  if (t < 0 || t > last) return;
  const from = S.i;
  const s = SCREENS[t];
  const fwd = t > from;
  // The reveal needs the room's decision: a tie or no votes (or, in Host mode, no pick yet) waits for the presenter
  if (fwd && s.beat === "reveal" && isVoteStep(stepOf(C, s)) && !roomChoice(stepOf(C, s))) {
    const d = decisionOf(stepOf(C, s));
    if (live.on && !d) return toast("Counting the votes. Try again in a moment.");
    const tie = tiedIds(stepOf(C, s));
    toast(tie.length > 1 ? `Tie between ${tie.join(" and ")}. Pick the room's answer: click it or press its letter.` : "Pick the room's answer first: click it or press its letter.");
    return;
  }
  S.i = t;
  // Voting opens with the question: on the situation screen or the question screen, whichever comes first (moving
  // between them keeps the countdown and the votes). Live: the countdown waits for the presenter's next press; from
  // the situation screen that press shows the question screen and starts it. Host mode: it runs at once.
  const vs = voteStepAt(s);
  if (vs && S.vote.slot !== vs.id && !S.closed[vs.id] && !S.decisions[vs.id]) startVote(vs.id, 0, live.on);
  if (fwd && s.beat === "vote" && SCREENS[from]?.beat === "listen" && timerWaiting(s)) startTimer();
  if (s.beat === "locked" && !S.closed[s.slot]) lockVotes(s.slot);
  if (s.beat === "reveal") sound.reveal();
  if (s.beat === "fired") sound.roar();
  // The engine rev plays once: the kick-start ("Fire it up")
  commit();
  if (s.transient) {
    busy = true;
    const ms = s.beat === "fired" ? FIRE_MS : cfg("rideMs", 3000);
    setTimeout(() => {
      busy = false;
      if (S.i === t) go(nextFrom(t + 1));
    }, reduceMotion() ? 300 : ms);
  }
}
function next() {
  if (busy || modalOpen) return;
  // On the question screen with voting open and the countdown not started: this press starts it (same screen)
  if (scr().beat === "vote" && timerWaiting()) {
    startTimer();
    return commit();
  }
  go(nextFrom(S.i + 1));
}
function back() {
  if (busy || modalOpen || S.i === 0) return;
  let t = S.i - 1;
  while (t > 0 && (SCREENS[t].transient || skipAt(t))) t--;
  go(t);
}
/** Skip the petrol pump, unless a loose bolt is due to break there. */
function canSkip() {
  const t = pumpSkip(C, SCREENS, S.i);
  if (t == null) return null;
  const pump = C.stops.find((x) => x.skippable);
  return trip().loose.some((id) => C.bolts[id].breaksAt === pump?.id) ? null : t;
}
function skip() {
  const t = canSkip();
  if (t != null && !busy) go(t);
}
/** Lock now (on VOTE), or reopen voting with a fresh countdown (on a closed VOTE or on LOCK). */
function toggleVote() {
  const s = scr();
  if (s.beat === "vote" && !S.closed[s.slot]) return busy || modalOpen ? undefined : go(nextFrom(S.i + 1)); // lock
  const vi = s.beat === "locked" ? s.i - 1 : s.beat === "vote" ? s.i : -1;
  if (vi < 0) return;
  startVote(SCREENS[vi].slot);
  S.i = vi;
  commit();
}
function pauseTimer() {
  const s = scr();
  if (s.beat !== "vote" || S.vote.slot !== s.slot || S.vote.locked || S.vote.waiting) return;
  const v = S.vote;
  S.vote = v.paused ? { ...v, paused: false, endsAt: Date.now() + v.left } : { ...v, paused: true, left: Math.max(0, v.endsAt - Date.now()), endsAt: null };
  commit();
}
function extendTimer(sec = cfg("extendSeconds", 15)) {
  const s = scr();
  if (s.beat !== "vote") return;
  if (S.closed[s.slot] || S.vote.slot !== s.slot) return; // "+15 s" only extends an open vote
  const v = S.vote;
  const held = v.paused || v.waiting || !v.endsAt;
  const left = (held ? v.left : Math.max(0, v.endsAt - Date.now())) + sec * 1000;
  S.vote = { ...v, left, endsAt: held ? null : Date.now() + left, duration: Math.max(v.duration, Math.ceil(left / 1000)) };
  commit();
}
/** The presenter's pick for the step on screen, by letter, number or click; index -1 (key 0) takes it off.
 *  Live: only once its votes are locked, and the server records it in the step's decision. Host mode: on the
 *  question (show of hands) or once locked; it makes the decision here. Never before voting opens, never after the
 *  reveal, never for another step. */
// Clicker safety: plain B never picks (a clicker's blank-screen key); in Live mode a plain letter (or a click) picks
// only on a tie or no votes, and Shift + letter overrides a clear vote winner.
function enterPick(index, { force = false, key = false } = {}) {
  const s = scr();
  const step = stepOf(C, s);
  if (!step || !isVoteStep(step) || !["vote", "locked"].includes(s.beat)) return;
  const o = index === -1 ? null : step.options[index];
  if (index !== -1 && !o) return;
  if (key && index === 1 && !force) return toast("B alone never picks. Shift + B picks B.");
  if (live.on) {
    if (!S.closed[s.slot]) return toast("Lock the votes first (→), then pick.");
    const d = decisionOf(step);
    if (o && !force && d && !["tie-presenter", "no-votes"].includes(d.source)) return toast("The votes have a clear winner. Shift + letter overrides it.");
    return sendPick(step.id, o ? o.id : null);
  }
  if (!o) delete S.decisions[step.id];
  else {
    const t = tallyOf(step.id);
    const opts = step.options.map((x) => x.id);
    S.decisions[step.id] = { stepId: step.id, round: S.round, session: S.vote.slot === step.id && S.vote.id ? S.vote.id : "host", options: opts, tally: { n: t.n, counts: { ...t.counts } }, total: t.n, top: [], winner: o.id, source: "presenter", pick: o.id, lockedAt: Date.now(), offline: true };
  }
  commit();
}
function sendPick(stepId, option) {
  live.chain = live.chain.then(async () => {
    if (!live.on) return;
    try {
      const r = await adminCall({ action: "pick", slot: stepId, option });
      if (r.ok) applyServerState(r.data.state);
      else toast("The server didn't take the pick. Lock the votes, then pick again.");
    } catch {
      toast("Couldn't reach the server. Pick again in a moment.");
    }
  });
}

function commit() {
  save();
  render();
  if (live.on) syncServer();
}

let lastAnnounce = 0;
function tick() {
  if (!S) return;
  updateTimers();
  if (joinQrOn) renderJoinQr();
  if (performance.now() - lastAnnounce > 1000) announce();
}

// ------------------------------------------------------------------ toast, modal
/** Messages for the presenter live inside the dock (never over the stage): they show when the dock does. */
const TOAST_MS = 10000;
function toast(msg) {
  lastToast = { text: msg, at: Date.now() };
  renderDock(true);
}
let modalOpen = false;
function modal({ title, text, input, ok, error = "" }) {
  return new Promise((resolve) => {
    modalOpen = true;
    $("#modalBox").innerHTML = `<h3 id="modalTitle">${esc(title)}</h3><p>${esc(text)}</p>${input ? `<input id="modalInput" type="password" maxlength="60" autocomplete="off" aria-labelledby="modalTitle" />` : ""}<div class="err" role="alert">${esc(error)}</div><div class="row"><button type="button" id="modalCancel">Cancel</button><button type="button" class="go" id="modalOk">${esc(ok)}</button></div>`;
    $("#modal").classList.remove("hidden");
    const inp = $("#modalInput");
    (inp || $("#modalOk")).focus();
    const done = (v) => {
      modalOpen = false;
      $("#modal").classList.add("hidden");
      document.removeEventListener("keydown", onKey, true);
      resolve(v);
    };
    const submit = () => done(input ? inp.value.trim() : "");
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); submit(); }
    };
    document.addEventListener("keydown", onKey, true);
    $("#modalCancel").onclick = () => done(null);
    $("#modalOk").onclick = submit;
  });
}

async function resetGame() {
  let pin = "";
  try { pin = localStorage.getItem(PIN_KEY) ?? ""; } catch {}
  if (live.on) {
    try {
      const r = await adminCall({ action: "reset" }, pin);
      if (!r.ok) return toast("The server couldn't reset the ride. Nothing changed.");
      S = fresh();
      S.round = r.data.state.round;
    } catch {
      return toast("Couldn't reach the server. Nothing was reset.");
    }
  } else S = fresh();
  cardKey = bgKey = hudHTML = roadKey = "";
  prevI = null;
  shown = null;
  $("#convoy").innerHTML = "";
  commit();
  toast("Ride reset. Ready in the lobby.");
}

// ------------------------------------------------------------------ commands (the dock and the keyboard)
// ------------------------------------------------------------------ the presenter's dock (on the projector, only near the bottom edge)
// Everything the presenter needs lives here: next/back, timers, Live/Host, sound, notes, reset, and
// every presenter-only message (ties, low turnout, server news). It shows only while the mouse is in the bottom
// 120 px of the screen (or a panel is open), so the audience sees the story, not the controls.
let dockUntil = 0;
let dockPanel = ""; // "notes" | "todo" | ""
let dockHTML = "";
const DOCK_ZONE = 120;
function showDock(ms = 1500) {
  dockUntil = Math.max(dockUntil, Date.now() + ms);
  $("#viewport").classList.add("dock-on");
  renderDock(true);
}
function hideDock() {
  dockUntil = 0;
  if (!dockPanel && !$("#dock").matches(":hover")) $("#viewport").classList.remove("dock-on");
}
function announce() {
  lastAnnounce = performance.now();
  renderDock();
}
/** The presenter's notes for a screen: everything longer than the screen shows (intros, lead-ins, explanations). */
function notesOf(s, stop, step) {
  const out = [];
  const add = (t) => t && !out.includes(t) && out.push(t);
  if (["cold", "title"].includes(s.beat)) add(C.coldOpen.note);
  if (s.beat === "crew") add(C.crew.note);
  if (s.beat === "crewClose") add(C.prologue?.note);
  if (s.beat === "ignite") add(C.ignition.note);
  if (s.beat === "rules") add(C.rules.note);
  if (s.beat === "detour") add(C.bolts[s.bolt]?.note);
  if (stop && ["arrive", "intro", "listen"].includes(s.beat)) add(stop.note);
  if (s.beat === "insight") add(C.insightOut?.note);
  // The facts in full sentences, for the presenter to say aloud (the card shows labels and values)
  if (stop?.factsNote && ["listen", "vote", "locked"].includes(s.beat)) add(stop.factsNote.join(" "));
  add(step?.note);
  if (s.beat === "bridge" && stop) add(stop.bridge?.note);
  return out;
}
function renderDock(force) {
  if (!S || !SCREENS || (!force && !$("#viewport").classList.contains("dock-on"))) return;
  const s = scr();
  const stop = stopOf(C, s);
  const step = stepOf(C, s);
  const v = voteView();
  const voting = step && isVoteStep(step) && ["vote", "locked"].includes(s.beat);
  const b = (cmd, ic, label = "", cls = "", title = label) => `<button type="button" class="d-btn ${cls}" data-cmd="${cmd}" title="${esc(title)}">${icon(ic)}${label ? `<span>${esc(label)}</span>` : ""}</button>`;
  const ctl = [];
  if (s.beat === "vote" && !S.closed[s.slot] && !v.locked && !v.waiting) ctl.push(b("pause", v.paused ? "play_arrow" : "pause", "", "", v.paused ? "Resume" : "Pause"), b("extend", "add", "15 s", "", "Add 15 seconds"));
  else if (voting) ctl.push(b("closeVote", "restart_alt", "Reopen voting"));
  if (canSkip() != null) ctl.push(b("skip", "skip_next", "Skip the pump"));

  const flags = [];
  if (lowTurnout()) flags.push("Low turnout. Ask the room to join.");
  if (live.on && isPrivateHost(new URL(voteUrl()).hostname) && ["lobby", "vote"].includes(s.beat)) flags.push("Phones can't reach localhost. Open the projector from this computer's Wi-Fi address instead.");
  if (!sound.muted && !(sound.ctx && sound.ctx.state === "running") && ["cold", "title", "ignite"].includes(s.beat)) flags.push("Sound is waiting: press any key once.");
  if (voting && !live.on) flags.push("Click the room's answer on the screen (or A–D).");
  if (s.beat === "locked" && live.on && decisionOf(step) && !roomChoice(step)) flags.push(tiedIds(step).length > 1 ? `Tie: ${tiedIds(step).join(" · ")}. Click the room's answer (or press its letter).` : "No votes. Click the room's answer (or press its letter).");
  if (s.beat === "locked" && byPresenter(step) && decisionOf(step).source === "presenter") flags.push("Presenter's pick. Press 0 to go back to the votes.");
  if (s.beat === "reveal" && step?.type === "guess" && step.answer) flags.push(`The answer is ${step.answer}.`);
  const toastOn = lastToast.text && Date.now() - lastToast.at < TOAST_MS;

  const note = notesOf(s, stop, step).join("\n\n");
  const panel =
    dockPanel === "notes"
      ? `<div class="d-panel">${note ? note.split("\n\n").map((n) => `<p class="muted">${esc(n)}</p>`).join("") : ""}${step?.revealNote && ["vote", "locked"].includes(s.beat) ? `<p class="muted"><b>Reveal:</b> ${esc(step.revealNote)}</p>` : ""}${stop?.steps.some((x) => x.sites) ? `<p>${stop.steps.find((x) => x.sites).sites.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${icon("open_in_new")} ${esc(x.title)}</a>`).join(" ")}</p>` : ""}${!note ? `<p class="muted">No notes for this screen.</p>` : ""}</div>`
      : "";
  const msgs = `${toastOn ? `<p class="d-toast">${esc(lastToast.text)}</p>` : ""}${flags.map((f) => `<p class="d-flag">${esc(f)}</p>`).join("")}`;
  const html = `<div class="d-box">${panel}${msgs ? `<div class="d-msgs">${msgs}</div>` : ""}
    <div class="d-bar">
      ${b("back", "arrow_back", "", "", "Back")}
      <button type="button" class="d-btn go" data-cmd="next" ${busy || nextFrom(S.i + 1) > last ? "disabled" : ""}>${icon("arrow_forward")}<span>${esc(s.beat === "vote" && timerWaiting(s) ? `Start the ${mss(v.remainingMs)} timer` : nextLabel(SCREENS, S.i, skipAt))}</span></button>
      ${ctl.length ? `<i class="d-sep"></i>${ctl.join("")}` : ""}
      <i class="d-sep"></i>
      ${live.canReturn && !live.on ? b("returnLive", "bolt", "Return to Live", "warn") : `<button type="button" class="d-btn" data-cmd="mode" title="${live.on ? "Switch to Host mode" : "Go live"}"><i class="d-dot ${live.on ? "on" : ""}"></i><span>${live.on ? `Live · ${live.riders}` : U("hostMode")}</span></button>`}
      ${b("mute", sound.muted ? "volume_off" : "volume_up", "", "", sound.muted ? "Sound on" : "Sound off")}
      ${b("joinQr", "qr_code_2", "QR", joinQrOn ? "on" : "", "Show the join QR (Q)")}
      <button type="button" class="d-btn ${dockPanel === "notes" ? "on" : ""}" data-panel="notes" title="Notes">${icon("menu_book")}</button>
      ${b("reset", "restart_alt", "", "", "Reset the ride")}
    </div></div>`;
  if (html === dockHTML) return;
  dockHTML = html;
  $("#dock").innerHTML = html;
}
$("#dock").addEventListener("click", (e) => {
  const pb = e.target.closest("[data-panel]");
  if (pb) {
    dockPanel = dockPanel === pb.dataset.panel ? "" : pb.dataset.panel;
    return renderDock(true);
  }
  const cb = e.target.closest("[data-cmd]");
  if (!cb || cb.disabled) return;
  if (cb.dataset.cmd === "reset" && !confirm(live.on ? "Reset the ride? This clears every answer on the server and returns to the lobby." : "Reset the ride? This clears the room's answers and returns to the lobby.")) return;
  runCommand({ cmd: cb.dataset.cmd });
  showDock();
});
// The cursor shows for a few seconds after any movement (to click an answer in Host mode); the dock only near the bottom
let cursorUntil = 0;
addEventListener("mousemove", (e) => {
  cursorUntil = Date.now() + 3000;
  $("#viewport").classList.add("cursor-on");
  if (e.clientY >= innerHeight - DOCK_ZONE) showDock();
  else hideDock();
});
setInterval(() => {
  const vp = $("#viewport");
  if (Date.now() > cursorUntil && !vp.classList.contains("dock-on")) vp.classList.remove("cursor-on");
  if (vp.classList.contains("dock-on") && Date.now() > dockUntil && !dockPanel && !$("#dock").matches(":hover")) vp.classList.remove("dock-on");
}, 500);
/** Host mode (or overriding Live): click an answer on the stage to mark it as the room's pick. */
$("#main").addEventListener("click", (e) => {
  if (scr().beat === "look" && !scr().focus && e.target.closest(".site")) return next();
  const o = e.target.closest(".opt[data-o]");
  const s = scr();
  const step = stepOf(C, s);
  if (!o || !step || !isVoteStep(step) || !["vote", "locked"].includes(s.beat)) return;
  enterPick(step.options.findIndex((x) => x.id === o.dataset.o));
});

function runCommand(c) {
  if (!c || !S || modalOpen) return;
  switch (c.cmd) {
    case "next": return next();
    case "back": return back();
    case "skip": return skip();
    case "closeVote": return toggleVote();
    case "pause": return pauseTimer();
    case "extend": return extendTimer(Number(c.arg) || cfg("extendSeconds", 15));
    case "key": return typeof c.key === "string" && handleKey(c.key, !!c.shift);
    case "pick": return enterPick(Number(c.arg));
    case "mute": return toggleMute();
    case "joinQr": return toggleJoinQr();
    case "mode":
      live.manual = live.on; // the presenter chose Host mode: don't switch back by itself
      return live.on ? fallbackToHost("Host mode: enter the room's answers by hand.") : enableLive(false);
    case "returnLive": live.manual = false; return enableLive(false);
    case "reset": return resetGame();
  }
}

// ------------------------------------------------------------------ Live mode
async function fetchT(url, opts = {}, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal, cache: "no-store" }); } finally { clearTimeout(t); }
}
async function adminCall(body, pin) {
  let p = pin;
  if (p == null) try { p = localStorage.getItem(PIN_KEY); } catch {}
  const r = await fetchT("/api/admin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, pin: p, key: presenterKey }) });
  let data = null;
  try { data = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, data };
}
async function serverUp(ms) {
  const r = await fetchT("/api/state", {}, ms);
  if (!r.ok) return false;
  const st = await r.json().catch(() => null);
  if (st?.hostOnly) live.hostOnly = true;
  return !!st && !st.hostOnly;
}
async function enableLive(silent) {
  if (!location.protocol.startsWith("http")) return toast("Live voting needs the game served from the Cloudflare Worker.");
  let up = false;
  try { up = await serverUp(4000); } catch {}
  if (!up) return fallbackToHost(silent || live.hostOnly ? null : "Can't reach the live server. Staying in Host mode.");
  let pin = null;
  try { pin = localStorage.getItem(PIN_KEY); } catch {}
  let error = "";
  for (let k = 0; k < 6; k++) {
    // The first try goes without asking: the server may need only the presenter key (or the PIN is saved)
    if (pin === null && k > 0) {
      pin = await modal({ title: "Go live", text: "Enter the presenter PIN.", input: true, ok: "Go live", error });
      if (pin === null) return fallbackToHost(null);
    }
    let r;
    try { r = await adminCall({ action: "check" }, pin ?? ""); } catch { return fallbackToHost("Can't reach the live server. Staying in Host mode."); }
    if (r.status === 403) return fallbackToHost(presenterKey ? "The server didn't accept this projector's key. Open the projector at /?key=… with the right key." : "This server takes control only from the presenter's link: open the projector at /?key=….");
    if (r.status === 401) {
      if (pin) error = "That PIN didn't match. Try again.";
      pin = null;
      try { localStorage.removeItem(PIN_KEY); } catch {}
      continue;
    }
    if (!r.ok) return fallbackToHost("The live server isn't ready. Staying in Host mode.");
    try { localStorage.setItem(PIN_KEY, pin ?? ""); } catch {}
    // A different round (the server was reset, or this projector has never been live with it): nothing from before
    // carries over (tallies, locks, decisions, picks, the countdown)
    if (S.round !== r.data.state.round) wipeRound(r.data.state.round);
    else adoptOffline();
    const wasLost = live.lost;
    Object.assign(live, { on: true, lost: false, canReturn: false, lastOk: Date.now() });
    cardKey = hudHTML = "";
    connectWS();
    startPolling();
    commit(); // the game carries on where it is
    if (!silent || wasLost) toast(wasLost ? "Back to Live. Phones rejoin on the current step." : `Live voting on: ${shortUrl()}`);
    return;
  }
}
function fallbackToHost(msg) {
  const was = live.on;
  live.on = false;
  live.wsOpen = false;
  if (was) live.lost = true;
  clearInterval(live.pollTimer);
  clearInterval(live.pingTimer);
  clearTimeout(live.reconnectTimer);
  if (live.ws) {
    live.ws.onclose = null;
    try { live.ws.close(); } catch {}
    live.ws = null;
  }
  cardKey = hudHTML = "";
  save();
  render();
  if (msg) toast(msg);
}
let lastHealth = 0;
let healthBusy = false;
function watchdog() {
  const now = Date.now();
  if (live.on && document.visibilityState === "visible" && now - live.lastOk > LOST_AFTER_MS) return fallbackToHost("Lost the live server for 5 seconds. Switched to Host mode; answers so far are kept.");
  // While the server is away, look for it every second (one check at a time), so Live comes back quickly
  if (!live.on && !live.hostOnly && S && wantLive() && !healthBusy && now - lastHealth > (live.lost ? 1000 : 3000)) {
    lastHealth = now;
    healthBusy = true;
    serverUp(2000)
      .then((ok) => {
        if (ok && live.lost && !live.manual) return enableLive(true); // it dropped by itself: go back to Live by itself
        if (ok !== live.canReturn) {
          live.canReturn = ok;
          if (ok && live.lost) toast("The live server is back. Press Return to Live.");
          announce();
        }
      })
      .catch(() => {
        if (live.canReturn) {
          live.canReturn = false;
          announce();
        }
      })
      .finally(() => (healthBusy = false));
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (live.on) {
    live.lastOk = Date.now();
    if (!live.ws || live.ws.readyState > 1) connectWS();
  } else lastHealth = 0; // check the server straight away
});
function connectWS() {
  if (!live.on) return;
  try {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws?role=presenter${keyQuery()}`);
    live.ws = ws;
    ws.onopen = () => {
      live.wsOpen = true;
      live.lastOk = Date.now();
      clearInterval(live.pingTimer);
      live.pingTimer = setInterval(() => ws.readyState === 1 && ws.send("ping"), 2000);
    };
    ws.onmessage = (ev) => {
      live.lastOk = Date.now();
      if (ev.data === "pong") return;
      try {
        const m = JSON.parse(ev.data);
        if (m.type === "state") applyServerState(m.state);
      } catch {}
    };
    ws.onclose = () => {
      live.wsOpen = false;
      clearInterval(live.pingTimer);
      if (live.on) live.reconnectTimer = setTimeout(connectWS, 1500);
    };
  } catch {
    live.reconnectTimer = setTimeout(connectWS, 3000);
  }
}
function startPolling() {
  clearInterval(live.pollTimer);
  live.pollTimer = setInterval(async () => {
    if (!live.on || live.wsOpen) return;
    try {
      const r = await fetchT(`/api/state?role=presenter${keyQuery()}`, {}, 2500);
      if (!r.ok) return;
      live.lastOk = Date.now();
      applyServerState(await r.json());
    } catch {}
  }, 1000);
}
function wipeRound(round) {
  Object.assign(S, { round, closed: {}, tallies: {}, decisions: {}, vote: { slot: null } });
}
/** Decisions made in Host mode while the server was away go to the server (same round only). */
function adoptOffline() {
  const off = Object.fromEntries(Object.entries(S.decisions).filter(([, d]) => d.offline && d.winner));
  if (!Object.keys(off).length) return;
  live.chain = live.chain.then(async () => {
    try {
      const r = await adminCall({ action: "adopt", round: S.round, decisions: off });
      if (r.ok) applyServerState(r.data.state);
    } catch {}
  });
}
function applyServerState(st) {
  if (!st || !live.on) return;
  if (st.round !== S.round) wipeRound(st.round);
  // The live tally for the step on screen (the bars while voting is open)
  const here = voteStepAt(scr())?.id || scr().slot;
  if (st.tally && st.slot === here && !S.closed[st.slot]) S.tallies[st.slot] = st.tally;
  // The decisions are the server's records: mirrored as they are (Host-mode ones not yet adopted stay until they are)
  if (st.decisions) {
    const keep = Object.fromEntries(Object.entries(S.decisions).filter(([k, d]) => d.offline && !st.decisions[k]));
    S.decisions = { ...keep, ...st.decisions };
    if (st.slot === here && S.decisions[st.slot]) S.tallies[st.slot] = S.decisions[st.slot].tally;
  }
  if (typeof st.riders === "number") live.riders = st.riders;
  save();
  updateResults();
  updatePlayers();
}
function desired() {
  const s = scr();
  const ctx = ctxOf(s, stopOf(C, s));
  // The server tells phones the room's choice and a tie from its own decision for ctx (the voted step this screen is
  // about). choices: the room's choice at each question revealed up to here (the server's records), for the phones'
  // dashboard. session: the voting session while it's open, with the step's option ids (no other answer counts).
  const choices = Object.fromEntries(trip().choices.map((c) => [c.step, c.option]));
  const vs = voteStepAt(s);
  // The situation screen with voting open: the server and phones are on the question (its slot, phase open)
  if (s.beat === "listen" && vs && S.vote.slot === vs.id && !S.closed[vs.id]) {
    if (!S.vote.id) S.vote.id = newId();
    return { slot: vs.id, phase: "open", ctx: vs.id, session: { id: S.vote.id, options: vs.options.map((o) => o.id) }, choices };
  }
  const phase = phaseOf(s, !!S.closed[s.slot] || (s.beat === "vote" && S.vote.slot !== s.slot));
  const step = stepOf(C, s);
  if (phase === "open" && !S.vote.id) S.vote.id = newId(); // a countdown saved before sessions had ids
  const session = phase === "open" && isVoteStep(step) ? { id: S.vote.id, options: step.options.map((o) => o.id) } : null;
  return { slot: s.slot, phase, ctx: isVoteStep(ctx) ? ctx.id : null, session, choices };
}
let seqN = 0;
function syncServer() {
  const want = { ...desired(), seq: Date.now() * 1000 + (seqN++ % 1000) };
  const s = scr();
  const v = voteView();
  const vote = v.slot === want.slot && (s.beat === "vote" || s.beat === "listen") ? { remainingMs: v.remainingMs, duration: v.duration, paused: v.paused, waiting: v.waiting, locked: v.locked || !!S.closed[s.slot] } : null;
  live.chain = live.chain.then(async () => {
    if (!live.on) return;
    try {
      const r = await adminCall({ action: "set", slot: want.slot, phase: want.phase, seq: want.seq, vote, ctx: want.ctx, session: want.session, choices: want.choices });
      if (r.status === 401 || r.status === 403) return fallbackToHost(r.status === 403 ? "The server didn't accept this projector's key. Staying in Host mode." : "The server didn't accept the PIN. Staying in Host mode.");
      if (!r.ok) throw new Error(r.status);
      live.lastOk = Date.now();
      applyServerState(r.data.state);
    } catch {
      setTimeout(() => live.on && syncServer(), 1500);
    }
  });
}

// ------------------------------------------------------------------ the big join QR (Q or the dock's QR button)
// Display only: it sits over the stage and never touches the game (the screen, the timers, the votes) or the server.
let joinQrOn = false;
let joinQrKey = "";
const mss = (ms) => {
  const t = Math.max(0, Math.ceil((ms || 0) / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};
function renderJoinQr() {
  const el = $("#joinqr");
  const url = voteUrl();
  if (joinQrKey !== url) {
    joinQrKey = url;
    el.innerHTML = `<div class="jq-in"><div class="jq-card" data-qr="${esc(url)}"></div>
      <p class="jq-url">${esc(shortUrl())}</p>
      <p class="jq-line"><span>${esc(U("scanToRide") || "Scan to join the ride")}</span><span class="jq-n" data-jq-n></span></p>
      <p class="jq-vote" data-jq-vote></p></div>`;
    el.querySelectorAll("[data-qr]").forEach((q) => (q.innerHTML = qr(q.dataset.qr)));
  }
  const n = el.querySelector("[data-jq-n]");
  const nText = live.on ? `${U("onBoard")} ${Math.max(0, live.riders | 0)}` : "";
  if (n.textContent !== nText) n.textContent = nText;
  // Voting stays open behind the overlay; its clock keeps running and shows here
  const s = scr();
  const v = voteView();
  const open = s.beat === "vote" && !S.closed[s.slot] && v.slot === s.slot && !v.locked;
  const vText = open ? (v.waiting ? `${U("votingOpen")} · timer not started` : `${U("votingOpen")} · ${mss(v.remainingMs)}${v.paused ? " · paused" : ""}`) : "";
  const vote = el.querySelector("[data-jq-vote]");
  if (vote.textContent !== vText) vote.textContent = vText;
}
function toggleJoinQr(on = !joinQrOn) {
  joinQrOn = on;
  if (on) renderJoinQr();
  $("#joinqr").classList.toggle("hidden", !on);
  $("#joinqr").setAttribute("aria-hidden", String(!on));
  dockHTML = "";
  renderDock();
}

// ------------------------------------------------------------------ keyboard (and clickers)
function handleKey(k, shift = false) {
  if (scr().focus && (k === "ArrowDown" || k === "ArrowUp")) return scrollSite(k === "ArrowDown" ? 320 : -320), true;
  if (["ArrowRight", " ", "PageDown", "Enter"].includes(k)) return next(), true;
  if (["ArrowLeft", "PageUp", "Backspace"].includes(k)) return back(), true;
  if (k === "v" || k === "V") return toggleVote(), true;
  if (k === "p" || k === "P") return pauseTimer(), true;
  if (k === "+" || k === "=") return extendTimer(), true;
  if (k === "m" || k === "M") return toggleMute(), true;
  if (k === "s" || k === "S") return skip(), true;
  if (k === "l" || k === "L") return runCommand({ cmd: "mode" }), true;
  if (/^[1-9]$/.test(k)) return enterPick(Number(k) - 1), true;
  if (k === "0") return enterPick(-1), true;
  if (/^[a-dA-D]$/.test(k)) return enterPick(k.toUpperCase().charCodeAt(0) - 65, { force: shift, key: true }), true;
  return false;
}
addEventListener("keydown", (e) => {
  if (modalOpen || e.ctrlKey || e.metaKey || e.altKey || !S) return;
  const k = e.key;
  if (k === "q" || k === "Q") return e.preventDefault(), toggleJoinQr();
  if (k === "Escape" && joinQrOn) return e.preventDefault(), toggleJoinQr(false);
  if (k === "f" || k === "F") return e.preventDefault(), document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.().catch(() => {});
  if (handleKey(k, e.shiftKey)) e.preventDefault();
});

window.__ride = { get state() { return S; }, get screens() { return SCREENS; }, get live() { return live; }, nextLabel: () => nextLabel(SCREENS, S.i), trip: () => trip(), busy: () => busy };
init();
