// The Ride: the route as one ordered list of screens, shared by the projector and the phones.
// Each screen is one beat of the story:
//   RIDE → ARRIVE → (DETOUR, if a hidden cost comes due here) → LISTEN → VOTE → LOCK → REVEAL → BRIDGE.
// BRIDGE is one card: the takeaway on the left, what the room's choice set going and who's next on the right.
// Voting opens with the question and stays open until the presenter locks it.
// The presenter's main button always moves to the next screen, so every step is reached in order. A DETOUR screen
// is in the list for every hidden cost that can come due at a stop; the projector passes over it when it isn't owed.
// (In the code a hidden cost is still called a "bolt": planted by a shortcut, it "breaks" later.)
//
// A screen: { i, key, slot, beat, stop, step, enter, transient }
//   slot   the id the server and phones know (votes are scoped to it); several beats can share one slot
//   beat   lobby | cold | title | crew | crewClose | ignite | fired | rules | ride | arrive | detour | listen |
//          intro | look | vote | locked | reveal | bridge | dash | night | design | routes | insight | closing | signoff
//   bolt   (detour screens) the hidden cost that comes due here
//   enter  the presenter's button label that moves INTO this screen ("Open voting", "Ride to Nagpur")
//   transient  plays by itself and moves on (the rides and the ignition)

/** A value that is set: not missing, not an empty string. */
export const filled = (v) => v != null && !(typeof v === "string" && !v.trim());

export function fmt(str, vars = {}) {
  return String(str ?? "").replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : ""));
}
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const LETTERS = "ABCDEFGHI";
export const km = (n) => `${Number(n).toLocaleString("en-IN")} km`;

/** Steps people vote on: the guess (no effect on the trip) and the questions (they move the clock). */
export const isVoteStep = (st) => !!st && ["guess", "question"].includes(st.type);
/** The hidden costs ("bolts") that come due at a stop (in the order they're listed). */
export const boltsAt = (C, stopId) => Object.keys(C.bolts || {}).filter((id) => C.bolts[id].breaksAt === stopId);
export const placeOf = (C, stop) => C.places.find((p) => p.id === stop?.place) || null;
export const placeIndex = (C, stop) => C.places.findIndex((p) => p.id === stop?.place);
/** The server phase for a screen (the Worker accepts these; phones read them). */
export function phaseOf(scr, closed) {
  if (scr.beat === "lobby") return "idle";
  if (scr.beat === "vote") return closed ? "closed" : "open";
  if (scr.beat === "locked") return "closed";
  return scr.beat;
}

export function buildScreens(C) {
  const out = [];
  const add = (o) => out.push({ stop: -1, step: null, ...o, i: out.length });
  add({ key: "lobby", slot: "lobby", beat: "lobby" });
  // Tech4Good Community first, then today's ride, then the cold open and the title
  add({ key: "crew", slot: "crew", beat: "crew", enter: C.lobby.button });
  // Today's ride: one composed card in four reveals (the headline, the problem, the idea, the mission)
  if (C.prologue) ["Today's ride", "The problem", "The idea", "The mission"].forEach((enter, k) => add({ key: `story${k + 1}`, slot: `story${k + 1}`, beat: "crewClose", line: k, enter }));
  // The cold open: one scene, the cards face down; each click turns one over (who they are and their story);
  // they all stay side by side, then the last line appears under them
  const cards = C.coldOpen.cards || [];
  add({ key: "cold0", slot: "cold0", beat: "cold", line: -1, enter: "The cold open" });
  cards.forEach((_, k) => add({ key: `cold${k + 1}`, slot: `cold${k + 1}`, beat: "cold", line: k, enter: k ? "Turn the next card" : "Turn the first card" }));
  if (C.coldOpen.line) add({ key: "coldLine", slot: "coldLine", beat: "cold", line: cards.length, enter: "The last line" });
  add({ key: "title", slot: "title", beat: "title", enter: "Show the title" });
  add({ key: "ignite", slot: "ignite", beat: "ignite", enter: "Start the engine" });
  add({ key: "fired", slot: "fired", beat: "fired", enter: "Fire it up", transient: true });
  if (C.rules) add({ key: "rules", slot: "rules", beat: "rules", enter: "The rules of the road" });

  C.stops.forEach((st, si) => {
    const persona = st.persona ? C.personas[st.persona] : null;
    const place = placeOf(C, st);
    if (si > 0 && !st.sameCity)
      add({ key: `ride-${st.id}`, slot: `ride-${st.id}`, beat: "ride", stop: si, transient: true, enter: st.type === "pump" ? "Pull in to refuel" : `Ride to ${place?.name || st.spot}` });
    if (!st.sameCity) add({ key: `arrive-${st.id}`, slot: st.id, beat: "arrive", stop: si, enter: "Arrive" });
    // A hidden cost comes due on arrival, before anything else at the stop
    boltsAt(C, st.id).forEach((b) => add({ key: `detour-${b}`, slot: `detour-${b}`, beat: "detour", stop: si, bolt: b, enter: "Hidden cost", optional: true }));
    const meet = st.team ? "Meet the team" : persona ? `Meet ${st.persona === "crew" ? persona.short : persona.name}` : "";
    // The character intro: one short centred card before the persona's (or the team's) situation
    if (st.intro) add({ key: `intro-${st.id}`, slot: `${st.id}-intro`, beat: "intro", stop: si, enter: meet });
    if (persona || st.team) add({ key: `listen-${st.id}`, slot: st.id, beat: "listen", stop: si, crossfade: !!st.sameCity && !st.intro, enter: st.intro ? "The situation" : meet });
    for (const step of st.steps) {
      const base = { slot: step.id, stop: si, step: step.id };
      switch (step.type) {
        case "look":
          add({ ...base, key: step.id, beat: "look", enter: "Show the website" });
          // The website comes to the foreground, full screen and scrollable
          add({ ...base, key: `${step.id}-open`, beat: "look", focus: true, enter: "Open the website" });
          break;
        case "guess":
          add({ ...base, key: `${step.id}-vote`, beat: "vote", enter: "Ask who built it" });
          add({ ...base, key: `${step.id}-locked`, beat: "locked", enter: "Lock votes" });
          add({ ...base, key: `${step.id}-reveal`, beat: "reveal", enter: "Reveal who built it" });
          break;
        case "question":
          add({ ...base, key: `${step.id}-vote`, beat: "vote", enter: "Show the question" });
          add({ ...base, key: `${step.id}-locked`, beat: "locked", enter: "Lock votes" });
          add({ ...base, key: `${step.id}-reveal`, beat: "reveal", enter: "Reveal" });
          break;
        case "dash":
          add({ ...base, key: step.id, beat: "dash", enter: "Show the dashboard" });
          break;
        case "night":
          add({ ...base, key: step.id, beat: "night", enter: "That night" });
          break;
        case "design":
          add({ ...base, key: step.id, beat: "design", enter: "The room's design" });
          break;
        case "routes":
          add({ ...base, key: step.id, beat: "routes", enter: "Compare the routes" });
          break;
        case "closing":
          add({ ...base, key: step.id, beat: "closing", enter: "Close the ride" });
          // Insight Out: the questions behind the four stops, just before the sign-off (and its QR)
          if (C.insightOut) add({ ...base, key: "insight", slot: "insight", beat: "insight", enter: "Insight Out" });
          if (step.signoff) add({ ...base, key: `${step.id}-signoff`, beat: "signoff", enter: "Sign off" });
          break;
      }
    }
    // Takeaway + Lead: one card after the stop's question (the rider joins the convoy here)
    if (st.bridge) add({ key: `bridge-${st.id}`, slot: `${st.id}-out`, beat: "bridge", stop: si, enter: "Takeaway" });
  });
  return out;
}

/** The personas a stop is about: its own, or its team (a three-voice stop). */
export const peopleOf = (stop) => (stop?.team ? stop.team : stop?.persona && stop.persona !== "crew" ? [stop.persona] : []);

/** "Stop 2 of 6": stops with a chapter name count; the pump is on the road. */
export function stopNumber(C, stop) {
  const list = C.stops.filter((x) => x.chapter);
  return { n: list.indexOf(stop) + 1, total: list.length };
}

/** That night: for each row, the one line that matches the room's choices (choiceOf(stepId) → option id). */
export function nightLines(step, choiceOf) {
  return (step?.rows || []).map((r) => {
    const hit = r.cases.find((c) => !c.when || c.when.some((alt) => Object.entries(alt).every(([q, ids]) => ids.includes(choiceOf(q)))));
    return { ...r, text: hit?.text || "", tone: hit?.tone || "" };
  });
}

/** The presenter's main button on screen i: names what happens next. skip(t): screens passed over. */
export function nextLabel(SCREENS, i, skip = () => false) {
  let t = i + 1;
  while (t < SCREENS.length && skip(t)) t++;
  const nx = SCREENS[t];
  return nx ? nx.enter : "The ride is over";
}

/** Who has joined the convoy by screen i (in order). The crew leads and is never a follower. */
export function convoyAt(C, SCREENS, i) {
  const out = [];
  for (const s of SCREENS) {
    if (s.i > i) break;
    if (s.beat === "bridge") {
      const p = C.stops[s.stop].persona;
      if (p && p !== "crew" && !out.includes(p)) out.push(p);
    }
  }
  return out;
}

/** The route line at screen i: index of the current dot (-1 before the ignition) and whether we're riding. */
export function routeAt(C, SCREENS, i) {
  const s = SCREENS[i];
  if (!s) return -1;
  if (s.i < SCREENS.findIndex((x) => x.beat === "fired")) return -1;
  let cur = 0;
  for (const x of SCREENS) {
    if (x.i > i) break;
    if (x.beat === "arrive" || x.beat === "listen" || x.beat === "detour") {
      const k = placeIndex(C, C.stops[x.stop]);
      if (k >= 0) cur = k;
    }
  }
  return cur;
}

export const stepOf = (C, scr) => (scr && scr.stop >= 0 && scr.step ? C.stops[scr.stop].steps.find((x) => x.id === scr.step) : null);
export const stopOf = (C, scr) => (scr && scr.stop >= 0 ? C.stops[scr.stop] : null);

/** Index of the first screen after the petrol pump (the ride to Nagpur), for "Skip the refuel stop". */
export function pumpSkip(C, SCREENS, i) {
  const pi = C.stops.findIndex((st) => st.skippable);
  if (pi < 0) return null;
  const firstPump = SCREENS.findIndex((x) => x.stop === pi);
  const after = SCREENS.findIndex((x) => x.stop > pi);
  if (firstPump < 0 || after < 0) return null;
  // Offer the skip from the screen just before the pump ride until the pump is done
  return i >= firstPump - 1 && i < after - 1 ? after : null;
}

/** The persona (or team) we meet next after a stop: the next stop with a persona or a team. */
export function nextPeople(C, si) {
  const st = C.stops.slice(si + 1).find((x) => x.team || (x.persona && x.persona !== "crew"));
  return st ? (st.team ? { team: st.team, name: st.teamName } : { persona: st.persona }) : null;
}

/** The build tracker at screen i: one entry per build step (C.build.steps → its question), each
 *  { label, step, state: "done" | "now" | "todo", shortcut }. Hidden (null) before the first question's stop. */
export function buildAt(C, SCREENS, i, choiceOf, typeOf) {
  const B = C.build;
  if (!B?.steps?.length) return null;
  const first = SCREENS.findIndex((s) => s.beat === "listen" && C.stops[s.stop]?.steps.some((x) => x.id === B.steps[0].step));
  if (first < 0 || i < first) return null;
  const revealed = (id) => SCREENS.some((s) => s.i <= i && s.beat === "reveal" && s.step === id) && !!choiceOf(id);
  let now = false;
  return B.steps.map((b) => {
    const done = revealed(b.step);
    const state = done ? "done" : now ? "todo" : ((now = true), "now");
    return { label: b.label, step: b.step, state, shortcut: done && typeOf(b.step, choiceOf(b.step)) === "shortcut" };
  });
}
