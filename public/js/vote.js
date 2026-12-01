/* The Ride: phones.
 * Always shows the current step and beat (from the server's slot + phase). One answer per phone per step
 * (a random id in localStorage); every vote carries the step id, and nothing from an earlier step survives.
 * During a persona's stop the header pill opens their situation card (a bottom sheet).
 * Real buttons, a polite live region, large tap targets, safe-area padding.
 */
import { buildScreens, phaseOf, stepOf, stopOf, placeOf, isVoteStep, fmt, esc, nightLines, peopleOf, nextPeople } from "./route.js";
import { icon } from "./icons.js";
import { pill, personaIcon, stopPersona, questionOf, clock, warn, teamPill, sheetHTML } from "./ui.js";
import { movesClock, optionOf, effectPhrase, effectWords, clockText, rupeeText, vsIdeal, tripAt } from "./engine.js";

const $ = (s) => document.querySelector(s);
const app = $("#app");
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

let C = null;
let SCREENS = [];
let state = null;
let lastSlot = null;
let renderedKey = "";
let sending = false;
let notice = "";
let ws = null;
let wsOpen = false;
let backoff = 1500;
let lastKm = 0;
let voteEnd = 0;
let sheetOpen = false;
const conn = { ok: false, key: "connecting" };
const P = (k, v) => fmt(C.ui.phone[k], v);

function voterId() {
  let id = store.get("ride.voter");
  if (!id) {
    id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    store.set("ride.voter", id);
  }
  return id;
}
const VOTER = voterId();
function memory() {
  try {
    const r = JSON.parse(store.get("ride.votes"));
    if (r && state && r.round === state.round && r.slot === state.slot) return r;
  } catch {}
  return { round: state?.round, slot: state?.slot, v: undefined };
}
const remember = (patch) => store.set("ride.votes", JSON.stringify({ ...memory(), ...patch }));
const announce = (msg) => {
  const a = $("#announce");
  a.textContent = "";
  setTimeout(() => (a.textContent = msg), 50);
};
function setConn(ok, key) {
  conn.ok = ok;
  conn.key = key;
  if (C) side();
}

/** The screen the projector is on: the first screen with this slot whose beat maps to this phase. */
function currentScreen() {
  if (!state) return null;
  return SCREENS.find((s) => s.slot === state.slot && (phaseOf(s, false) === state.phase || phaseOf(s, true) === state.phase)) || null;
}
/** The trip so far, worked out from the room's choices the projector sends. */
const choiceOf = (id) => state?.choices?.[id] || null;
const tripHere = (s) => tripAt(C, SCREENS, s ? s.i : 0, choiceOf);

/** A waiting cue in the status card: a round badge with an icon, a line, an optional sub-line. */
const card = (ic, big, sub = "", cls = "") =>
  `<div class="v-card ${cls}"><span class="badge">${ic === "!" ? warn() : icon(ic)}</span><div class="txt"><h2 class="headline-lg-m balance">${esc(big)}</h2>${sub ? `<p class="body-md muted">${esc(sub)}</p>` : ""}</div>${cls.includes("waiting") ? `<span class="wait"><i></i></span>` : ""}</div>`;
const qLabel = (step) => (step.type === "question" ? questionOf(C, step.id) : step.type === "guess" && C.stops.find((st) => st.steps.includes(step))?.warmup ? P("warmup") : "");
const qHead = (step) => `<div class="q-head">${qLabel(step) ? `<span class="mono-md caps">${esc(qLabel(step))}</span>` : ""}<h1 class="headline-lg-m balance" id="qh">${esc(step.question)}</h1></div>`;
/** A real countdown: seconds left and a draining bar (updated four times a second). At 0, voting stays open until
 *  the presenter locks it: "Time's up. Locking soon." */
const countdown = () => `<div class="v-count" data-count><span class="mono-md" data-left></span><span class="v-bar"><i data-bar></i></span></div>`;
/** The trip dashboard, as on the lead motorcycle: arrival, fuel, hidden costs. */
function dashHTML(T, paid) {
  const D = C.dashboard;
  return `<div class="v-dash">
    <div class="${T.minutes > 0 ? "late" : "ok"}"><span class="label-sm caps">${esc(D.arrival)}</span><b>${esc(clockText(C, T.minutes))}</b><span class="label-sm">${esc(vsIdeal(C, T.minutes))}</span></div>
    <div><span class="label-sm caps">${esc(D.fuel)}</span><b>${esc(rupeeText(T.rupees))}</b></div>
    <div class="${T.planted.length ? "owed" : ""}"><span class="label-sm caps">${esc(D.hiddenCosts)}</span><b>${paid ? esc(fmt(C.ui.paidN, { n: T.broken.length })) : T.planted.length}</b></div>
  </div>`;
}
/** The rider's card (compact on LISTEN, with its header in the sheet): label/value rows (Q1, Q2), each label on its
 *  own line above its value; the mini spreadsheet (Q3); the team's voices (Q4). */
function situationHTML(stop, compact) {
  const place = placeOf(C, stop);
  if (stop.team)
    return `<section class="v-situ team" data-p="crew">${compact ? "" : `<div class="situ-head"><div><b class="title-lg">${esc(stop.teamName || "")}</b><span class="body-md muted">${esc(place?.name || stop.spot)}</span>${stop.teamLine ? `<span class="body-md muted">${esc(stop.teamLine)}</span>` : ""}</div></div>`}<ul class="v-voices">${stop.voices.map((v) => `<li data-p="${esc(v.persona)}"><span class="badge sm">${icon(personaIcon(C, v.persona))}</span><div><b class="title-md">${esc(C.personas[v.persona].name)}</b><p class="body-md">“${esc(v.line)}”</p></div></li>`).join("")}</ul></section>`;
  const p = C.personas[stop.persona];
  const head = compact ? "" : `<div class="situ-head"><span class="badge">${icon(personaIcon(C, stop.persona))}</span><div><b class="title-lg">${esc(p.name)}</b><span class="body-md muted">${esc(p.role)} · ${esc(stop.tag || stop.spot)}</span></div></div>`;
  if (stop.sheet) return `<section class="v-situ with-sheet" data-p="${esc(stop.persona)}">${head}${sheetHTML(C, stop.sheet, { rows: stop.sheet.mini, columns: stop.sheet.miniColumns, mini: true })}</section>`;
  return `<section class="v-situ ${compact ? "compact" : ""}" data-p="${esc(stop.persona)}">${head}<dl class="v-meta">${(stop.meta || []).map((m) => `<div><dt>${esc(m.label)}</dt><dd>${esc(m.value)}</dd></div>`).join("")}</dl></section>`;
}
/** The beats during which the header pill opens the persona's (or the team's) situation. */
const SHEET_BEATS = ["listen", "vote", "locked", "reveal"];
const sheetStop = (s) => {
  const stop = stopOf(C, s);
  return s && (stop?.meta || stop?.sheet || stop?.voices) && peopleOf(stop).length && SHEET_BEATS.includes(s.beat) ? stop : null;
};

/** The header (place, or the persona's situation button), the clock or connection state, and the km in the footer. */
function chrome(s, stop) {
  const pid = stopPersona(stop);
  $("#shell").dataset.p = pid;
  const place = placeOf(C, stop);
  const sit = sheetStop(s);
  if (sit) {
    const name = sit.team ? P("theTeam") : C.personas[pid].name;
    const lead = sit.team ? `<span class="tdots" aria-hidden="true">${sit.team.map((p) => `<i data-p="${esc(p)}"></i>`).join("")}</span>` : icon(personaIcon(C, pid));
    $("#where").innerHTML = `<button type="button" class="pill persona sit-btn" data-p="${esc(pid)}" data-sheet aria-haspopup="dialog">${lead}<span class="label-lg">${esc(P("seeSituation", { name }))}</span>${icon("chevron_right")}</button>`;
  } else if (stop?.team) {
    $("#where").innerHTML = teamPill(C, stop.team, "label-sm");
  } else {
    const label = stop ? (stop.persona && stop.persona !== "crew" ? C.personas[stop.persona].name : place?.name || stop.spot) : C.title;
    $("#where").innerHTML = pill(C, pid, label, "label-sm");
  }
  if (place) lastKm = place.km;
  $("#km").textContent = P("progress", { km: lastKm.toLocaleString("en-IN"), total: C.places[C.places.length - 1].km.toLocaleString("en-IN") });
  if (!sit && sheetOpen) closeSheet();
  side();
}
/** Right of the header: the vote clock while voting is open; otherwise the connection state. Nothing before the
 *  first answer from the server (the card says "Connecting…" then). */
function side() {
  const el = $("#side");
  const v = state?.vote;
  if (!state) {
    el.className = "v-side";
    el.innerHTML = "";
  } else if (!conn.ok) {
    el.className = "v-side bad";
    el.innerHTML = `${icon("wifi_off")}<span class="label-sm">${esc(P("reconnecting"))}</span>`;
  } else if (state.phase === "open" && v && !v.locked && v.waiting) {
    el.className = "v-side";
    el.innerHTML = `<i class="dot" aria-hidden="true"></i><span class="label-sm">${esc(C.ui.votingOpen)}</span>`;
  } else if (state.phase === "open" && v && !v.locked) {
    const left = v.running ? Math.max(0, voteEnd - Date.now()) : v.remainingMs;
    el.className = "v-side";
    el.innerHTML = `<span class="mono-md${left < 6000 ? " low" : ""}">${clock(left)}</span>`;
  } else {
    el.className = "v-side";
    el.innerHTML = `<i class="dot" aria-hidden="true"></i><span class="label-sm">${esc(P("connected"))}</span>`;
  }
  tickCountdowns();
}
function tickCountdowns() {
  app.querySelectorAll("[data-count]").forEach((box) => {
    const t = state?.vote;
    const left = !t ? 0 : t.locked ? 0 : t.running ? Math.max(0, voteEnd - Date.now()) : t.remainingMs;
    const frac = t?.duration ? left / (t.duration * 1000) : 0;
    const wait = !!t?.waiting && !t.locked; // voting is open; the presenter hasn't started the countdown yet
    box.querySelector("[data-left]").textContent = wait ? P("readQuestion") : left > 0 ? P("seconds", { n: Math.ceil(left / 1000) }) : P("timesUp");
    box.querySelector("[data-bar]").style.transform = `scaleX(${wait ? 1 : Math.max(0, Math.min(1, frac))})`;
    box.classList.toggle("low", !wait && left < 6000);
    box.classList.toggle("waiting", wait);
  });
}

function render(force) {
  if (!C) return;
  const s = currentScreen();
  const ph = state?.phase;
  if (!state) {
    chrome(null, null);
    app.innerHTML = card("explore", P("connecting"), "", "quiet waiting");
    return;
  }
  const mem = memory();
  const key = JSON.stringify([state.slot, ph, state.round, state.pick, state.tie, state.choices, mem.v, sending, notice]);
  if (key === renderedKey && !force) return side();
  renderedKey = key;

  const stop = stopOf(C, s);
  const step = stepOf(C, s);
  chrome(s, stop);
  if (sheetOpen) fillSheet(s);

  if (!s) return (app.innerHTML = card("visibility", P("lookUp")));
  const T = tripHere(s);
  switch (s.beat) {
    case "lobby": return (app.innerHTML = card("check", C.lobby.phone, P("anonymous")));
    case "cold": case "title": case "crew": case "crewClose": case "arrive":
      return (app.innerHTML = card("visibility", P("lookUp")));
    case "bridge": return (app.innerHTML = bridgeHTML(s, stop));
    case "intro": // the character intro, as the projector shows it
      return (app.innerHTML = card(stop.team ? "diversity_3" : personaIcon(C, stopPersona(stop)), stop.team ? stop.teamName : C.personas[stop.persona].name, stop.intro.lines.join(" ")));
    case "ignite": case "fired": return (app.innerHTML = card("bolt", C.ignition.phone));
    case "ride": {
      const dest = placeOf(C, stop)?.name;
      return (app.innerHTML = card(stop.type === "pump" ? "local_gas_station" : "route", dest ? P("riding", { place: dest }) : `${C.ui.onTheRoad}.`, "", "waiting"));
    }
    case "listen":
      if (stop.team) return (app.innerHTML = `${card("record_voice_over", P("listenTeam"))}${situationHTML(stop, true)}`);
      if (stop.persona === "crew") return (app.innerHTML = card("record_voice_over", P("listenTo", { name: C.personas.crew.short }), stop.voice));
      return (app.innerHTML = `${card("record_voice_over", P("listenTo", { name: C.personas[stop.persona].name }))}${situationHTML(stop, true)}`);
    case "look": return (app.innerHTML = card("visibility", P("lookAtScreen")));
    case "dash": {
      const line = T.planted.length ? step.line : step.lineNoBolts;
      return (app.innerHTML = `<p class="mono-md caps v-kicker">${esc(C.dashboard.mission)}</p>${dashHTML(T)}<p class="headline-lg-m balance v-line">${esc(line)}</p>`);
    }
    case "night": {
      const rows = nightLines(step, choiceOf);
      return (app.innerHTML = `<p class="mono-md caps v-kicker">${esc(step.title)}</p><ul class="v-night">${rows.map((r) => `<li data-p="${esc(r.persona)}" data-tone="${esc(r.tone)}"><span class="badge">${icon(personaIcon(C, r.persona))}</span><div><span class="label-sm caps">${esc(r.label)}</span><p class="title-md">${esc(r.text)}</p></div></li>`).join("")}</ul>${step.line ? `<p class="body-md muted v-line">${esc(step.line)}</p>` : ""}`);
    }
    case "design": {
      const rows = (C.build?.steps || []).map((b) => {
        const o = optionOf(stepOf(C, SCREENS.find((x) => x.step === b.step)), choiceOf(b.step));
        return o ? `<li><span class="label-sm caps">${esc(b.label)}</span><p class="title-md">${esc(o.principle || "")}</p></li>` : "";
      }).join("");
      return (app.innerHTML = `<p class="mono-md caps v-kicker">${esc(step.title)}</p><ul class="v-design">${rows}</ul>`);
    }
    case "routes":
      return (app.innerHTML = `<p class="mono-md caps v-kicker">${esc(C.routes.title)}</p>${dashHTML(T, true)}${card("route", P("lookUp"), "", "quiet")}`);
    case "closing":
      return (app.innerHTML = `<div class="v-card"><span class="badge">${icon("flag")}</span><ul class="v-closing">${step.lines.map((l) => `<li class="headline-lg-m">${esc(l)}</li>`).join("")}</ul></div>`);
    case "insight": {
      const I = C.insightOut;
      const label = (id) => C.build?.steps.find((b) => b.step === id)?.label || "";
      return (app.innerHTML = `<p class="mono-md caps v-kicker">${esc(I.label)}</p><h2 class="headline-lg-m balance v-io-head">${esc(I.headline)}</h2><ul class="v-design">${I.rows.map((r) => `<li><span class="label-sm caps">${esc(label(r.step))}</span><p class="title-md">${esc(r.text)}</p></li>`).join("")}</ul>${I.footer ? `<p class="body-md muted v-line">${esc(I.footer)}</p>` : ""}`);
    }
    case "signoff": return (app.innerHTML = `${card("flag", step.signoff)}${insightLink()}`);
    case "rules": return (app.innerHTML = `<div class="v-card"><span class="badge">${icon("route")}</span><div class="txt"><h2 class="headline-lg-m balance">${esc(C.rules.title)}</h2><ul class="v-rules">${C.rules.lines.map((l) => `<li class="body-md">${esc(l)}</li>`).join("")}</ul></div></div>`);
    case "detour": {
      // A hidden cost comes due: why, and what it costs
      const b = C.bolts[s.bolt];
      return (app.innerHTML = `<div class="v-card detour"><span class="badge">${warn()}</span><div class="txt"><span class="mono-md caps">${esc(P("hiddenCost"))}</span><h2 class="headline-lg-m balance">${esc(boltWho(s.bolt))} · ${esc(b.label)}</h2><p class="body-md">${esc(b.message)}</p><p class="title-md v-cost">${esc(effectPhrase(C, { minutes: b.minutes, rupees: b.rupees }))}</p></div></div>`);
    }
    case "reveal": return (app.innerHTML = revealHTML(step, mem));
  }
  if (isVoteStep(step)) return voteScreen(step, ph, mem);
  app.innerHTML = card("visibility", P("lookUp"));
}

/** Who pays a hidden cost: "Meera's shortcut", or (Q4) "The team's shortcut". */
function boltWho(id) {
  const r = (C.bolts[id].riders || [C.bolts[id].persona]).filter((p) => p && p !== "crew");
  return r.length > 1 ? C.ui.teamShortcut : fmt(C.ui.shortcutOf, { name: C.personas[r[0]]?.name || "" });
}
/** The optional Insight Out form (config.insightOut.qrUrl) as a tappable link; nothing when it's empty. */
function insightLink() {
  const io = C.config?.insightOut || {};
  const url = String(io.qrUrl || "").trim();
  return url ? `<a class="v-link label-lg" href="${esc(url)}" target="_blank" rel="noopener">${icon("open_in_new")}${esc(io.label || "Insight Out")}</a>` : "";
}
/** After the reveal: the room's choice in a sentence, whether it saved or cost time, and this phone's pick. */
function revealHTML(step, mem) {
  const pickText = (id) => `${id}. ${step.options.find((x) => x.id === id)?.text || ""}`;
  const yours = mem.v !== undefined ? `<p class="body-md muted v-yours">${esc(P("yourVote", { answer: pickText(mem.v) }))}</p>` : "";
  if (step.type === "guess") {
    const a = step.answer;
    // The warm-up's cost, whatever the room picked: "+1 min, +₹10", and the line that points at the dashboard
    const fx = step.effect ? `<p class="body-md v-warmup"><b>${esc(effectPhrase(C, step.effect))}</b>${step.effectLine ? ` · ${esc(step.effectLine)}` : ""}</p>` : "";
    return `${qHead(step)}${card("check", P("guessAnswer", { answer: a ? pickText(a) : "" }), step.revealLine || step.revealNote || "")}${fx}${yours}`;
  }
  const o = state.pick ? optionOf(step, state.pick) : null;
  if (!o) return `${qHead(step)}${card("visibility", P("lookUp"))}${yours}`;
  return `${qHead(step)}<div class="v-card outcome" data-t="${esc(o.type)}"><span class="badge">${o.bolt ? warn() : icon("check")}</span><div class="txt"><span class="v-chose">${esc(P("roomChoseId", { id: o.id }))}</span><h2 class="headline-lg-m balance">${esc(o.outcome)}</h2><p class="body-md effect">${esc(effectWords(C, o))}</p></div></div>${yours}`;
}
/** Takeaway + Lead, stacked: the takeaway (Q3: the Insight Out line and its link), then what the room's choice set
 *  going and who's next. */
function bridgeHTML(s, stop) {
  const B = stop.bridge;
  const q = [...stop.steps].reverse().find(isVoteStep);
  const choice = (movesClock(q) && state.pick ? B.byChoice?.[state.pick] : "") || B.lead || "";
  const nx = nextPeople(C, s.stop);
  const who = nx ? (nx.team ? teamPill(C, nx.team, "label-sm", nx.name) : pill(C, nx.persona, undefined, "label-sm")) : "";
  return `<section class="v-bridge"><p class="mono-md caps v-kicker">${esc(C.ui.takeaway)}</p><h2 class="headline-lg-m balance">${esc(B.takeaway)}</h2>${B.insight ? `<p class="body-md muted">${esc(B.insight)}</p>` : ""}</section>
    <section class="v-bridge" data-p="${esc(stopPersona(stop))}"><p class="mono-md caps v-kicker">${esc(C.ui.whatsNext)}</p>${choice ? `<p class="title-md v-choice">${esc(choice)}</p>` : ""}${who ? `<div>${who}</div>` : ""}<p class="body-md"><b>${esc(C.ui.next)}</b> ${esc(B.next)}</p></section>`;
}

function voteScreen(step, ph, mem) {
  const open = ph === "open";
  const voted = mem.v !== undefined;
  let body = "";
  if (open && !voted) {
    body = `${countdown()}<div class="v-opts" role="group" aria-labelledby="qh">${step.options.map((o) => `<button type="button" class="v-opt" data-a="${esc(o.id)}" ${sending ? "disabled" : ""}><span class="lead"><span class="key mono-md">${esc(o.id)}</span><span class="title-md v-t">${esc(o.text)}</span></span></button>`).join("")}</div>`;
  } else {
    const picked = step.options.find((o) => o.id === mem.v);
    // Voted: the answer is locked in until the reveal (one vote per phone per step)
    const pickLine = picked ? P("yourVote", { answer: `${picked.id}. ${picked.text}` }) : "";
    if (open) body = `${countdown()}${card("lock", P("youreIn"), pickLine)}`;
    else if (state.tie) body = card("lock", P("tie"), pickLine, "quiet");
    else if (voted) body = card("lock", P("locked"), pickLine);
    else body = card("lock", P("lockedNoVote"), "", "quiet");
  }
  if (notice) body += `<p class="v-alert body-md" role="alert">${esc(notice)}</p>`;
  const stop = stopOf(C, currentScreen());
  const sum = stop?.summary ? `<p class="v-sum body-md">${esc(stop.summary)}</p>` : "";
  app.innerHTML = `${qHead(step)}${sum}${body}`;
  tickCountdowns();
  if (state.phase === "open") app.querySelectorAll("[data-a]").forEach((b) => b.addEventListener("click", () => send(b.dataset.a)));
}

// ------------------------------------------------------------------ the situation sheet
function fillSheet(s) {
  const stop = sheetStop(s);
  if (!stop) return closeSheet();
  const step = stepOf(C, s);
  const q = isVoteStep(step) ? step : stop.steps.find(isVoteStep);
  $("#sheetClose").textContent = state?.phase === "open" ? P("backToVoting") : P("close");
  $("#sheetBody").innerHTML = `${situationHTML(stop, false)}${q && s.beat !== "listen" ? `<section class="v-sheet-q"><span class="mono-md caps">${esc(questionOf(C, q.id) || P("theQuestion"))}</span><p class="headline-lg-m">${esc(q.question)}</p></section>` : ""}`;
}
function openSheet() {
  const s = currentScreen();
  if (!sheetStop(s)) return;
  sheetOpen = true;
  fillSheet(s);
  const el = $("#sheet");
  el.dataset.p = stopPersona(stopOf(C, s));
  el.classList.remove("hidden");
  requestAnimationFrame(() => el.classList.add("on"));
  $("#sheetClose").focus();
}
function closeSheet() {
  if (!sheetOpen) return;
  sheetOpen = false;
  const el = $("#sheet");
  el.classList.remove("on");
  setTimeout(() => !sheetOpen && el.classList.add("hidden"), 250);
  $("[data-sheet]")?.focus();
}
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-sheet]")) openSheet();
  else if (e.target.closest("#sheetClose") || e.target.id === "sheet") closeSheet();
});
document.addEventListener("keydown", (e) => e.key === "Escape" && closeSheet());

// ------------------------------------------------------------------ voting and the connection
async function post(path, body) {
  for (let k = 0; k < 4; k++) {
    try {
      const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, data: await r.json().catch(() => ({})) };
    } catch {
      await new Promise((res) => setTimeout(res, 800 + k * 700 + Math.random() * 400));
    }
  }
  return { status: 0, data: {} };
}
/** One vote per phone per step: the first vote counts and the buttons go away. Every vote carries the step id and the
 *  round; the server answers 200 (counted, or the vote this phone already gave) or 409 (voting closed, an old screen). */
async function send(answer) {
  if (!state || state.phase !== "open" || sending || memory().v !== undefined) return;
  const slot = state.slot;
  const round = state.round;
  sending = true;
  notice = "";
  render(true);
  const { status, data } = await post("/api/vote", { voter: VOTER, slot, round, answer });
  sending = false;
  if (state.slot !== slot || state.round !== round) return render(true);
  if (status === 200 && data.ok) {
    // The vote that counts (this one, or the one this phone already gave for this step)
    remember({ v: data.answer ?? answer });
    announce(P("youreIn"));
    if (navigator.vibrate) navigator.vibrate(40);
  } else if (status === 409) notice = P("missedVote");
  else notice = P("sendFailed");
  if (data.state) applyState(data.state);
  render(true);
}

function applyState(st) {
  if (!st || st.hostOnly) return;
  state = st;
  if (st.vote) voteEnd = Date.now() + (st.vote.remainingMs || 0);
  if (st.slot !== lastSlot) {
    sending = false;
    notice = "";
    renderedKey = "";
    lastSlot = st.slot;
  }
  render();
}
async function poll() {
  try {
    const r = await fetch(`/api/state?voter=${VOTER}`, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    applyState(await r.json());
    if (!wsOpen) setConn(true, "connected");
  } catch {
    if (!wsOpen) setConn(false, "reconnecting");
  }
}
// The socket to the page's own origin (wss:// on https, ws:// on http). A dropped or silently dead socket (a phone
// that slept, a Wi-Fi to mobile-data switch, a proxy timeout) is replaced: polling fills the gap, and the phone lands
// on the current step with its vote (the server keeps one vote per phone per step; this phone remembers its own).
let lastHeard = 0;
let retryTimer = null;
function reconnectSoon(ms) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connect, ms);
}
function dropSocket() {
  if (!ws) return;
  const old = ws;
  ws = null;
  wsOpen = false;
  old.onopen = old.onmessage = old.onclose = old.onerror = null;
  try { old.close(); } catch {}
}
function connect() {
  clearTimeout(retryTimer);
  if (ws && ws.readyState <= 1) return;
  dropSocket();
  let sock;
  try {
    sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws?role=voter&voter=${VOTER}`);
  } catch {
    return reconnectSoon(backoff);
  }
  ws = sock;
  sock.onopen = () => {
    wsOpen = true;
    lastHeard = Date.now();
    backoff = 1500;
    setConn(true, "connected");
  };
  sock.onmessage = (ev) => {
    lastHeard = Date.now();
    if (ev.data === "pong") return;
    try {
      const m = JSON.parse(ev.data);
      if (m.type === "state") applyState(m.state);
    } catch {}
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    wsOpen = false;
    setConn(false, "reconnecting");
    poll();
    reconnectSoon(backoff + Math.random() * 600); // jitter so a full room doesn't reconnect in lock-step
    backoff = Math.min(backoff * 1.5, 2500); // a server back from a restart is reached within ~3 s
  };
}
// Ping every 4 s (keeps proxies from closing an idle socket; the server answers "pong"); nothing heard for 10 s means
// the socket died silently (a phone that slept, a Wi-Fi blip): drop it, poll at once and reconnect
setInterval(() => {
  if (!ws || ws.readyState !== 1) return;
  if (Date.now() - lastHeard > 10000) {
    dropSocket();
    setConn(false, "reconnecting");
    poll();
    return reconnectSoon(200);
  }
  try { ws.send("ping"); } catch {}
}, 4000);
setInterval(() => C && side(), 250);
setInterval(() => !wsOpen && poll(), 2000 + Math.random() * 500); // while the socket is down, the screen still follows
function wake() {
  if (!C) return;
  poll();
  if (!ws || ws.readyState > 1 || Date.now() - lastHeard > 20000) {
    dropSocket();
    connect();
  }
}
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && wake());
// A network change (Wi-Fi to mobile data, back from offline) leaves the old socket dead: start a fresh one
addEventListener("online", () => {
  dropSocket();
  wake();
});
addEventListener("offline", () => setConn(false, "reconnecting"));
addEventListener("pageshow", (e) => e.persisted && wake());

(async function init() {
  try {
    C = await (await fetch("/content/en.json", { cache: "no-store" })).json();
  } catch {
    app.innerHTML = `<div class="v-card warn"><div class="txt"><h2 class="headline-lg-m">We can't reach the ride</h2><p class="body-md">Check your Wi-Fi or mobile data, then reload this page.</p></div></div>`;
    $("#where").innerHTML = `<span class="label-sm">The Ride</span>`;
    return;
  }
  SCREENS = buildScreens(C);
  $("#brand").textContent = P("brand");
  setConn(false, "connecting");
  render();
  await poll();
  connect();
})();
