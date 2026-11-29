// The Ride: the route as one ordered list of screens, shared by the projector and the phones.
// Each screen is one beat of the story:
//   RIDE → ARRIVE → (DETOUR, if a hidden cost comes due here) → LISTEN → VOTE → LOCK → REVEAL → TAKEAWAY → HANDOVER.
// Voting opens with the question and stays open until the presenter locks it.
// The presenter's main button always moves to the next screen, so every step is reached in order. A DETOUR screen
// is in the list for every hidden cost that can come due at a stop; the projector passes over it when it isn't owed.
// (In the code a hidden cost is still called a "bolt": planted by a shortcut, it "breaks" later.)
//
// A screen: { i, key, slot, beat, stop, step, enter, transient }
//   slot   the id the server and phones know (votes are scoped to it); several beats can share one slot
//   beat   lobby | cold | title | crew | fact | crewClose | ignite | fired | rules | ride | arrive | detour | listen |
//          look | vote | locked | reveal | takeaway | card | dash | night | gather | ledger | routes |
//          handover | lead | closing | signoff
//   bolt   (detour screens) the hidden cost that comes due here
//   enter  the presenter's button label that moves INTO this screen ("Open voting", "Ride to Nagpur")
//   transient  plays by itself and moves on (the rides and the ignition)

/** A value still waiting for real content: empty, or text starting with "PLACEHOLDER". */
export const isPlaceholder = (v) => v == null || (typeof v === "string" && (!v.trim() || /^\s*PLACEHOLDER\b/i.test(v)));
export const filled = (v) => !isPlaceholder(v);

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
  // The cold open: one scene, the cards face down; each click turns one over (who they are and their story);
  // they all stay side by side, then the last line appears under them
  const cards = C.coldOpen.cards || [];
  add({ key: "cold0", slot: "cold0", beat: "cold", line: -1, enter: C.lobby.button });
  cards.forEach((_, k) => add({ key: `cold${k + 1}`, slot: `cold${k + 1}`, beat: "cold", line: k, enter: k ? "Turn the next card" : "Turn the first card" }));
  if (C.coldOpen.line) add({ key: "coldLine", slot: "coldLine", beat: "cold", line: cards.length, enter: "The last line" });
  add({ key: "title", slot: "title", beat: "title", enter: "Show the title" });
  add({ key: "crew", slot: "crew", beat: "crew", enter: "Who's riding" });
  C.crew.facts.forEach((f, k) => filled(f) && add({ key: `fact${k + 1}`, slot: `fact${k + 1}`, beat: "fact", fact: k, enter: "Next fact" }));
  // Today's ride: the prologue story, one line per click, on the same card (earlier lines stay, dimmed)
  (C.prologue?.lines || []).forEach((_, k) => add({ key: `story${k + 1}`, slot: `story${k + 1}`, beat: "crewClose", line: k, enter: k ? "Next line" : "Today's ride" }));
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
    // The lead-in to the people we ride with next (the handover card's style), right before their situation
    const meet = st.team ? "Meet the team" : persona ? `Meet ${st.persona === "crew" ? persona.short : persona.name}` : "";
    if (st.leadInBefore) add({ key: `lead-${st.id}`, slot: `${st.id}-lead`, beat: "lead", stop: si, enter: meet });
    if (persona || st.team) add({ key: `listen-${st.id}`, slot: st.id, beat: "listen", stop: si, crossfade: !!st.sameCity, enter: st.leadInBefore ? "The situation" : meet });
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
        case "takeaway":
          add({ ...base, key: step.id, beat: "takeaway", enter: "Takeaway" });
          break;
        case "card":
          add({ ...base, key: step.id, beat: "card", enter: step.button || "Show the card" });
          // A last line under the same card (the Insight Out line)
          if (step.insight) add({ ...base, key: `${step.id}-more`, beat: "card", more: true, enter: "Insight Out" });
          break;
        case "dash":
          add({ ...base, key: step.id, beat: "dash", enter: "Show the dashboard" });
          break;
        case "night":
          add({ ...base, key: step.id, beat: "night", enter: "That night" });
          break;
        case "gather":
          add({ ...base, key: step.id, beat: "gather", enter: "Gather the convoy" });
          break;
        case "ledger":
          add({ ...base, key: step.id, beat: "ledger", enter: "Open the trip ledger" });
          break;
        case "routes":
          add({ ...base, key: step.id, beat: "routes", enter: "Compare the routes" });
          break;
        case "closing":
          add({ ...base, key: step.id, beat: "closing", enter: "Close the ride" });
          if (step.more) add({ ...base, key: `${step.id}-more`, beat: "closing", more: true, enter: "Want to go further?" });
          if (step.signoff) add({ ...base, key: `${step.id}-signoff`, beat: "signoff", enter: "Sign off" });
          break;
      }
    }
    if (st.handover || st.leadIns || st.leadIn)
      add({ key: `handover-${st.id}`, slot: `${st.id}-out`, beat: "handover", stop: si, enter: st.team ? "Head for Delhi" : st.persona === "crew" ? "Point the way" : `${persona.name} joins` });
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

/** The story so far at screen i: the parts of the last persona handed over ([{ persona, text }]). */
export function storyAt(C, SCREENS, i) {
  let parts = null;
  for (const s of SCREENS) {
    if (s.i > i) break;
    if (s.beat === "handover") parts = C.stops[s.stop].storySoFar || parts;
  }
  return parts || [];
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
    if (s.beat === "handover") {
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

/** Text still to be filled in, for the presenter's dock (by screen): [{ what, text }]. */
export function placeholdersOf(C, scr) {
  const out = [];
  const check = (what, v) => isPlaceholder(v) && out.push({ what, text: String(v ?? "(empty)") });
  if (!scr) return out;
  if (["crew", "fact", "crewClose"].includes(scr.beat)) C.crew.facts.forEach((f, k) => check(`Fact ${k + 1}`, f));
  const step = stepOf(C, scr);
  if (step?.sites || step?.type === "guess") {
    const sites = step.sites || C.stops[scr.stop].steps.find((x) => x.sites)?.sites || [];
    for (const site of sites) {
      check(`${site.title}: built by`, site.builtBy);
      check(`${site.title}: time taken`, site.took);
      check(`${site.title}: cost`, site.cost);
    }
  }
  if (step && "link" in step) check("Insight Out link (its QR code appears under the Insight Out line once filled)", step.link);
  return out;
}
