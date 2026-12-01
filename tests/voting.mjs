// Voting audit: every voted step (the Hakki guess, Q1–Q4), Live and Host mode, against a local server.
//   node tests/voting.mjs [port]      starts its own `wrangler dev` (ADMIN_PIN from .dev.vars), fresh storage
// The projector is the real page (Playwright); phones are simulated over HTTP (anonymous voter ids), plus one real
// phone page that must show the same result as the projector. Expected values are worked out here from en.json.
//
// Per step (Live): stray keys before voting / while open do nothing; zero votes waits; each letter wins in turn by
// majority (one vote per phone; a second vote is ignored); presenter pick overrides and 0 brings back the votes; a tie waits;
// late join, resend, a second vote after the lock, wrong step, wrong round, bad letter; a vote race with the lock; reopen and
// +15 s; a second projector tab agrees; the reveal, the phones' result and "On board" / "X / Y voted".
// Full runs (votes only): all-best, all-careful, all-shortcuts, all-too-safe, mixed: every reveal, the clock, fuel,
// hidden costs, each Takeaway + Lead card and the build steps on the route bar, That night and the routes. Host mode: the presenter's pick always applies. Reset.
import { chromium, devices } from "playwright";
import { spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nightLines } from "../public/js/route.js";

const ROOT = new URL("../", import.meta.url).pathname;
const PORT = Number(process.argv[2] || 8795);
const BASE = `http://127.0.0.1:${PORT}`;
const PIN = (await readFile(ROOT + ".dev.vars", "utf8").catch(() => "")).match(/ADMIN_PIN=(\S+)/)?.[1] || "1234";
const C = JSON.parse(await readFile(ROOT + "public/content/en.json", "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const L = ["A", "B", "C", "D"];

// ------------------------------------------------------------------ results table
const results = []; // { step, scenario, pass, detail }
let failures = 0;
function check(step, scenario, pass, detail = "") {
  results.push({ step, scenario, pass: !!pass, detail });
  console.log(`${pass ? "  ✓" : "  ✗"} [${step}] ${scenario}${!pass && detail ? ` — ${detail}` : ""}`);
  if (!pass) failures++;
}
async function until(fn, ms = 6000, every = 60) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    try { v = await fn(); if (v) return v; } catch {}
    await sleep(every);
  }
  return v;
}

// ------------------------------------------------------------------ server
const persist = await mkdtemp(join(tmpdir(), "ride-voting-"));
const server = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--persist-to", persist], { cwd: ROOT, detached: true, stdio: "ignore", env: { ...process.env, CI: "1" } });
const stop = () => { try { process.kill(-server.pid, "SIGKILL"); } catch {} };
process.on("exit", stop);
if (!(await until(async () => (await fetch(`${BASE}/api/state`)).ok, 60000, 500))) throw new Error("wrangler dev did not start");
console.log(`Live server on :${PORT}`);

async function api(path, body) {
  const r = await fetch(BASE + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const admin = (body) => api("/api/admin", { ...body, pin: PIN });
const serverState = async () => (await api("/api/state?role=presenter")).data;
const phoneState = async () => (await api("/api/state")).data;
const voterId = (k) => `phone-${String(k).padStart(4, "0")}-sim`;
const vote = (k, slot, answer, round) => api("/api/vote", { voter: voterId(k), slot, answer, ...(round ? { round } : {}) });

// ------------------------------------------------------------------ projector
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 }, reducedMotion: "reduce" });
await ctx.addInitScript((pin) => { try { localStorage.setItem("ride.pin", pin); } catch {} }, PIN);
const consoleErrors = [];
async function projector(url = "/") {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => consoleErrors.push(String(e)));
  await p.goto(BASE + url);
  await p.waitForFunction(() => window.__ride?.state && window.__ride.screens);
  return p;
}
let P = null;
const S = (p = P) => p.evaluate(() => JSON.parse(JSON.stringify(window.__ride.state)));
const screenKey = (p = P) => p.evaluate(() => window.__ride.screens[window.__ride.state.i].key);
const dec = (id, p = P) => p.evaluate((id) => window.__ride.state.decisions[id] || null, id);
async function press(k, p = P) {
  await p.keyboard.press(k);
  await sleep(80);
}
/** → once; resolves when the screen changed and any ride finished; false when it didn't move. */
async function next(p = P) {
  const i0 = await p.evaluate(() => window.__ride.state.i);
  await p.keyboard.press("ArrowRight");
  const moved = await until(() => p.evaluate((i0) => window.__ride.state.i !== i0 && !window.__ride.busy(), i0), 4000);
  await until(() => p.evaluate(() => !window.__ride.busy()), 6000);
  await sleep(60);
  return !!moved;
}
/** On a question screen whose countdown hasn't started: → starts it (the screen stays). True when it did. */
async function timerWaited(p = P) {
  if (!(await p.evaluate(() => !!window.__ride.state.vote.waiting))) return false;
  await p.keyboard.press("ArrowRight");
  return !!(await until(() => p.evaluate(() => !window.__ride.state.vote.waiting && !!window.__ride.state.vote.endsAt), 3000));
}
/** Lock the votes on the question screen: start the countdown first if it's waiting, then →. */
async function lockNow(p = P) {
  await timerWaited(p);
  return next(p);
}
const visited = [];
async function advanceTo(key, p = P) {
  for (let k = 0; k < 120; k++) {
    if ((await screenKey(p)) === key) return true;
    if (!(await next(p)) && !((await timerWaited(p)) && (await next(p)))) throw new Error(`stuck at ${await screenKey(p)} on the way to ${key}`);
    visited.push(await screenKey(p));
  }
  throw new Error(`never reached ${key}`);
}
/** A fresh ride: server reset, the projector's saved state cleared, the page reloaded (Live or Host). */
async function freshRide(url = "/") {
  if (P) await P.close();
  await admin({ action: "reset" });
  const tmp = await ctx.newPage();
  await tmp.goto(BASE + "/v");
  await tmp.evaluate(() => { try { localStorage.removeItem("ride.state.v13"); } catch {} });
  await tmp.close();
  P = await projector(url);
  if (!url.includes("mode=host")) await P.waitForFunction(() => window.__ride.live.on === true, null, { timeout: 15000 });
  visited.length = 0;
}

// ------------------------------------------------------------------ the content: what to expect
const VOTED = [];
for (const st of C.stops) for (const s of st.steps) if (s.type === "guess" || s.type === "question") VOTED.push({ ...s, stop: st.id });
const QS = VOTED.filter((s) => s.type === "question");
const NAME = (s) => (s.type === "guess" ? "Hakki" : s.id.toUpperCase());
const opt = (s, id) => s.options.find((o) => o.id === id);
/** Independent fold of the trip from the room's choices (q id → option id). */
const WARM = VOTED.filter((s) => s.effect).reduce((a, s) => ({ minutes: a.minutes + (s.effect.minutes || 0), rupees: a.rupees + (s.effect.rupees || 0) }), { minutes: 0, rupees: 0 });
function expectTrip(choices) {
  let minutes = WARM.minutes, rupees = Number(C.trip.baseFuel) + WARM.rupees;
  const planted = [];
  for (const q of QS) {
    const o = opt(q, choices[q.id]);
    minutes += o.minutes || 0;
    rupees += o.rupees || 0;
    if (o.bolt) planted.push(o.bolt);
  }
  for (const b of planted) (minutes += C.bolts[b].minutes || 0), (rupees += C.bolts[b].rupees || 0);
  return { minutes, rupees, planted };
}
function clockOf(delta) {
  const [h0, m0] = C.trip.idealArrival.split(":").map(Number);
  const t = ((((h0 * 60 + m0 + delta) % 1440) + 1440) % 1440);
  const h = Math.floor(t / 60), m = t % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
const fmt0 = (str, vars) => String(str).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
const rupee = (n) => `₹${Math.round(n).toLocaleString("en-IN")}`;
/** The routes' picks, from the option types (optimal: fewest minutes by the end, then rupees, then no hidden cost). */
function routeChoices(route) {
  const out = {};
  for (const q of QS) {
    const by = (t) => q.options.find((o) => o.type === t);
    if (route === "optimal") {
      const cost = (o) => [(o.minutes || 0) + (o.bolt ? C.bolts[o.bolt].minutes : 0), (o.rupees || 0) + (o.bolt ? C.bolts[o.bolt].rupees : 0), o.bolt ? 1 : 0];
      out[q.id] = [...q.options].sort((a, b) => { const x = cost(a), y = cost(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; })[0].id;
    } else out[q.id] = by(route).id;
  }
  return out;
}

// ------------------------------------------------------------------ projector DOM readers
const bars = (p = P) => p.evaluate(() => [...document.querySelectorAll(".layer:not(.leaving) .opt[data-o]")].map((el) => ({ id: el.dataset.o, pct: el.querySelector(".pct")?.textContent || "", lead: el.classList.contains("lead"), chosen: el.classList.contains("chosen"), tie: el.classList.contains("tie"), pick: !!el.querySelector(".tag.pick") })));
const domText = (sel, p = P) => p.evaluate((sel) => [...document.querySelectorAll(`.layer:not(.leaving) ${sel}`)].map((e) => e.textContent.trim()).join(" | "), sel);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
/** The build steps on the route bar: "done" / "now" / "todo", with "!" for a shortcut. */
const trackerNow = (p = P) => p.evaluate(() => [...document.querySelectorAll("#route .rs")].map((el) => (el.classList.contains("done") ? "done" : "todo") + (el.querySelector(".bi.cut") ? "!" : "")).join(" "));
const trackerWant = (k, choices) => QS.map((q, j) => (j <= k ? "done" + (opt(q, choices[q.id]).type === "shortcut" ? "!" : "") : "todo")).join(" ");
/** Votes so that `win` gets 3, the next letter 2, the next 1, the last 0 (phones 0–5). */
const majority = (win) => {
  const k = L.indexOf(win);
  const [a, b, c] = [L[k], L[(k + 1) % 4], L[(k + 2) % 4]];
  return [a, a, a, b, b, c];
};
async function castAll(slot, answers, base = 0) {
  const rs = await Promise.all(answers.map((a, k) => vote(base + k, slot, a)));
  return rs.every((r) => r.status === 200 && r.data.ok);
}
const counts = (answers) => answers.reduce((m, a) => ((m[a] = (m[a] || 0) + 1), m), {});
async function waitDecision(id, pred = (d) => !!d, ms = 6000) {
  return until(async () => { const d = await dec(id); return pred(d) ? d || true : null; }, ms);
}
/** Bars, "X / Y voted", the status line and "On board" all agree with the decision's tally. */
async function barsAgree(step, d) {
  const b = await bars();
  const okBars = b.length === 4 && b.every((x) => x.pct === (d.tally.n ? `${pct(d.tally.counts[x.id] || 0, d.tally.n)}%` : ""));
  const voted = await domText("[data-voted]");
  const okVoted = voted.split(" | ").every((t) => t.startsWith(`${d.tally.n} / `) && parseInt(t.split("/")[1], 10) >= d.tally.n);
  const onBoard = Number(await P.evaluate(() => document.querySelector("#playersN")?.textContent || "0"));
  return { ok: okBars && okVoted && onBoard >= d.tally.n, why: `bars ${JSON.stringify(b.map((x) => x.id + x.pct))} tally ${JSON.stringify(d.tally)} voted "${voted}" onBoard ${onBoard}` };
}

// ------------------------------------------------------------------ the real phone
const phoneCtx = await browser.newContext({ ...devices["iPhone 13"], reducedMotion: "reduce" });
const phone = await phoneCtx.newPage();
phone.on("pageerror", (e) => consoleErrors.push("phone: " + e));
await phone.goto(BASE + "/v");

// ================================================================== 1. Live: every scenario on every voted step
console.log("\n1. Live mode: every scenario, every voted step");
await freshRide();
const P2 = await projector("/"); // a second projector tab, same browser
const FINAL = { guess: "C", q1: "B", q2: "A", q3: "D", q4: "C" }; // the deep run's final answer at each step
let prevStep = null;
for (const step of VOTED) {
  const N = NAME(step), id = step.id;
  const voteKey = `${id}-vote`, lockKey = `${id}-locked`;
  // Get to the screen before the vote, then press stray keys there (not a vote screen): nothing may happen
  const keys = await P.evaluate(() => window.__ride.screens.map((s) => s.key));
  await advanceTo(keys[keys.indexOf(voteKey) - 1]);
  for (const k of ["a", "b", "C", "4"]) await press(k);
  check(N, "A–D before the question screen: no pick", !(await dec(id)));
  if (step.type === "question") {
    const st = await serverState();
    check(N, "situation screen: voting already open on the question, the timer not started", st.slot === id && st.phase === "open" && st.vote?.waiting && !st.vote.running && st.session, JSON.stringify(st.vote));
    check(N, `situation screen: status says "${C.ui.votingOpenRead}", no clock`, (await domText("[data-status]")).includes(C.ui.votingOpenRead) && !(await domText("[data-clock]")));
  }
  // Stale pick: the previous step's decision came from a presenter pick; it must not reach this step
  await next();
  check(N, "voting opens (server phase open, session with A–D)", await until(async () => { const st = await serverState(); return st.slot === id && st.phase === "open" && st.session; }));
  const secs = C.config.voteSeconds;
  const runs2 = async () => until(async () => { const st = await serverState(); return st.vote?.running && st.vote.duration === secs && st.vote.remainingMs > (secs - 5) * 1000 ? st : null; }, 3000);
  if (step.type === "guess") {
    const st = await serverState();
    check(N, `question screen: voting open, the timer not started; "${C.ui.votingOpenRead}"`, st.vote?.waiting && !st.vote.running && (await domText("[data-status]")).includes(C.ui.votingOpenRead), JSON.stringify(st.vote));
    await press("ArrowRight");
    check(N, `→ starts the ${secs / 60}:00 countdown on the same screen (no lock)`, !!(await runs2()) && (await screenKey()) === voteKey && !(await dec(id)));
  } else check(N, `situation → question: the ${secs / 60}:00 countdown starts`, !!(await runs2()));
  await press("c");
  check(N, "A–D while voting is open (Live): no pick", !(await dec(id)) && !(await serverState()).decisions[id]);

  // Zero votes: lock straight away → waits for the presenter
  await next();
  let d = await waitDecision(id);
  check(N, "zero votes: no winner, source no-votes", d && d.winner === null && d.source === "no-votes" && d.tally.n === 0, JSON.stringify(d));
  check(N, "zero votes: the reveal waits", !(await next()) && (await screenKey()) === lockKey);
  check(N, "zero votes: projector says the presenter picks", (await domText(".tie-note")) === C.ui.noVotes, await domText(".tie-note"));
  check(N, "stale pick from the previous step has no effect", prevStep ? d.source !== "presenter" && (await dec(prevStep)).source === "presenter" : true);

  // Reopen: a new session, the decision comes off
  await press("v");
  check(N, "reopen: decision cleared (projector and server)", await until(async () => !(await dec(id)) && !(await serverState()).decisions[id] && (await serverState()).phase === "open"));

  // Each letter wins in turn. One vote per phone per step, and reopening keeps the votes, so every round adds fresh
  // phones: the first round 3/2/1/0, then enough votes for the next letter to take the lead. Expected counts add up.
  const exp = { A: 0, B: 0, C: 0, D: 0 };
  let phoneN = 0;
  const fresh = (answers) => { const base = phoneN; phoneN += answers.length; for (const a of answers) exp[a]++; return castAll(id, answers, base); };
  const expN = () => L.reduce((a, x) => a + exp[x], 0);
  const tallyIs = async () => until(async () => { const t = (await S()).tallies[id]; return t?.n === expN() && L.every((x) => (t.counts[x] || 0) === exp[x]); });
  const lead = (W) => Array(Math.max(...L.filter((x) => x !== W).map((x) => exp[x])) - exp[W] + 1).fill(W);
  let dPhone = 0;
  for (const W of L) {
    if (W === "D") dPhone = phoneN;
    const okCast = await fresh(W === "A" ? majority("A") : lead(W));
    check(N, `${W} takes the lead: votes in, tally ${JSON.stringify(exp)}`, okCast && (await tallyIs()), JSON.stringify((await S()).tallies[id]));
    if (W === "A") {
      // A second vote from the same phone is ignored: 200, it keeps its first vote, nothing moves
      const again = await vote(0, id, "D");
      await sleep(200);
      check(N, "a second vote from the same phone is ignored (200, first vote kept, tally unchanged)", again.status === 200 && again.data.ignored === true && again.data.answer === "A" && (await tallyIs()), JSON.stringify(again.data));
    }
    await next(); // lock
    d = await waitDecision(id);
    const sv = (await serverState()).decisions[id];
    check(N, `${W} leads: decision`, d?.winner === W && d.source === "votes" && JSON.stringify(d) === JSON.stringify(sv), JSON.stringify(d));
    const ag = await barsAgree(step, d);
    check(N, `${W} leads: bars, "X / Y voted", On board agree with the tally`, ag.ok, ag.why);
    const b = await bars();
    check(N, `${W} leads: only ${W} marked, status names it`, b.filter((x) => x.lead).map((x) => x.id).join() === W && (await domText("[data-status]")).includes(`${C.ui.leading}: ${W}`));
    const d2 = await until(async () => { const x = await dec(id, P2); return x?.winner === W ? x : null; }, 4000);
    check(N, `${W} leads: the second projector tab agrees`, d2 && JSON.stringify(d2) === JSON.stringify(d));
    if (W !== "D") {
      await press("v");
      await until(async () => (await serverState()).phase === "open" && !(await dec(id)));
    }
  }
  // Clicker safety: plain letters (and B alone) don't touch a clear winner
  await press("c");
  await press("b");
  await sleep(300);
  check(N, "plain C and B on a clear winner (D): no change", (await dec(id))?.winner === "D" && (await dec(id)).source === "votes");
  // Shift + letter overrides; 0 brings back the vote winner (D)
  await press("Shift+B");
  d = await waitDecision(id, (x) => x?.winner === "B");
  const tagB = (await bars()).find((x) => x.id === "B");
  check(N, "presenter pick B overrides D (source presenter, tagged)", d && d.source === "presenter" && tagB?.pick && (await domText("[data-status]")).includes(`${C.ui.presenterPick}: B`), JSON.stringify(d));
  await press("0");
  d = await waitDecision(id, (x) => x?.winner === "D" && x.source === "votes");
  check(N, "0 brings back the vote winner (D, source votes, no tag)", d && !(await bars()).some((x) => x.pick));

  // Late join, resend, a different answer after the lock, wrong step (locked now)
  const st0 = await serverState();
  const late = await vote(199, id, "A");
  const resend = await vote(dPhone, id, "D"); // this phone voted D
  const otherAfter = await vote(dPhone, id, "A");
  const wrongStep = await vote(198, prevStep || "q9", "A");
  check(N, "late joiner can't vote on a locked step (409, nothing counted)", late.status === 409 && late.data.counted === null);
  check(N, "resend of the same answer after the lock: told it counted", resend.status === 200 && resend.data.answer === "D");
  check(N, "a different answer after the lock: ignored, its first vote (D) stands", otherAfter.status === 200 && otherAfter.data.ignored === true && otherAfter.data.answer === "D");
  check(N, "vote for another step rejected", wrongStep.status === 409 && wrongStep.data.counted === null);
  check(N, "tally unchanged by all of these", JSON.stringify((await serverState()).decisions[id].tally) === JSON.stringify(st0.decisions[id].tally));

  // Tie: the runner-up catches the leader → waits; the presenter picks; the phones hear "tie"
  await press("v");
  await until(async () => (await serverState()).phase === "open");
  const wrongRound = await vote(197, id, "A", "zzzzzz");
  const badLetter = await vote(196, id, "E");
  check(N, "vote with an old round rejected (stale)", wrongRound.status === 409 && wrongRound.data.reason === "stale");
  check(N, "an answer that isn't an option rejected", badLetter.status === 400);
  const second = L.filter((x) => x !== "D").sort((a, b) => exp[b] - exp[a])[0];
  await fresh(Array(exp.D - exp[second]).fill(second));
  await tallyIs();
  const tied = L.filter((x) => exp[x] === exp.D);
  await next();
  d = await waitDecision(id);
  check(N, `tie ${tied.join("/")}: no auto-pick (source tie-presenter)`, d && d.winner === null && d.source === "tie-presenter" && d.top.join() === tied.join(), JSON.stringify(d));
  check(N, "tie: projector says so, tied answers marked", (await domText(".tie-note")) === C.ui.tie && (await bars()).filter((x) => x.tie).map((x) => x.id).join() === tied.join());
  check(N, "tie: phones told it's a tie", (await phoneState()).tie === true);
  check(N, "tie: the reveal waits", !(await next()));
  await press("b");
  await sleep(300);
  check(N, "tie: B alone doesn't pick", !(await dec(id))?.winner);
  const breaker = tied.find((x) => x !== "B");
  await press(breaker.toLowerCase());
  d = await waitDecision(id, (x) => x?.winner === breaker);
  check(N, `tie broken by a plain letter (${breaker}, source tie-presenter)`, d && d.source === "tie-presenter");

  // Reopen + 15 s + a vote race with the lock: every 200 is in the decision, every 409 is not
  await press("v");
  await until(async () => (await serverState()).phase === "open");
  const W = FINAL[id];
  await fresh([...lead(W), W, W]);
  const base = expN();
  const v0 = await P.evaluate(() => window.__ride.state.vote.duration);
  await press("=");
  const v1 = await P.evaluate(() => window.__ride.state.vote.duration);
  check(N, "+15 s extends the open vote; tally unchanged", v1 >= v0 && (await tallyIs()));
  const racers = Array.from({ length: 24 }, (_, k) => 200 + k);
  const raceP = Promise.all(racers.map((k, j) => sleep(j * 4).then(() => vote(k, id, W))));
  await sleep(20);
  await press("ArrowRight"); // lock mid-race
  const race = await raceP;
  d = await waitDecision(id);
  await sleep(300);
  const accepted = race.filter((r) => r.status === 200).length;
  const refused = race.filter((r) => r.status === 409 && r.data.counted === null).length;
  const sv = (await serverState()).decisions[id];
  check(N, `last-second votes: ${accepted} counted, ${refused} refused, decision tally = ${base} + counted`, accepted + refused === racers.length && sv.tally.n === base + accepted && JSON.stringify(sv.tally) === JSON.stringify(d.tally), JSON.stringify(sv.tally));
  check(N, `final decision ${W} by votes`, d.winner === W && d.source === "votes");
  const agF = await barsAgree(step, d);
  check(N, "final: bars and counts agree with the tally", agF.ok, agF.why);

  // The reveal: projector, server and the real phone show the same result
  await next();
  check(N, "reveal reached", (await screenKey()) === `${id}-reveal`);
  const chosen = (await bars()).filter((x) => x.chosen).map((x) => x.id).join();
  if (step.type === "guess") {
    check(N, "reveal: the answer marked; 'The room guessed' = the room's decision", chosen === step.answer && (await domText("[data-guessed]")).includes(`${W}.`), await domText("[data-guessed]"));
  } else {
    const o = opt(step, W);
    check(N, "reveal: projector marks the winner, outcome line matches", chosen === W && (await domText(".outcome-line")) === o.outcome);
    check(N, "reveal: phones get the server's winner", (await phoneState()).pick === W);
    const ph = await until(async () => { const t = await phone.evaluate(() => document.querySelector(".v-chose")?.textContent || ""); return t.includes(` ${W}`) ? t : null; });
    check(N, "reveal: the phone's result screen matches the projector", !!ph, ph);
  }
  // Leave a presenter pick on this step's record (stale-pick check for the next step): reopen, pick, reveal again
  if (step.type === "question") {
    // the presenter re-confirms the room's answer as a pick: the next step must still go by its own votes
    await press("ArrowLeft");
    await press(`Shift+${W}`);
    await waitDecision(id, (x) => x?.source === "presenter");
    await next();
    prevStep = id;
  } else prevStep = null;
}
// The end screens follow the stored decisions
const deepChoices = Object.fromEntries(QS.map((q) => [q.id, FINAL[q.id]]));
async function endScreens(label, choices, p = P) {
  const exp = expectTrip(choices);
  const planted = exp.planted;
  const night = C.stops.flatMap((s) => s.steps).find((s) => s.type === "night");
  if (night) {
    await advanceTo(night.id, p);
    const want = nightLines(night, (q) => choices[q]).map((r) => r.text).join(" | ");
    check(label, "That night rows match the choices", (await domText(".night-rows .n-text", p)) === want);
  }
  const design = C.stops.flatMap((s) => s.steps).find((s) => s.type === "design");
  await advanceTo(design.id, p);
  const dRows = await domText(".ds-rows li", p);
  const dWant = C.build.steps.map((b) => b.label + opt(QS.find((q) => q.id === b.step), choices[b.step]).principle).join(" | ");
  check(label, "the system you designed: four rows = the room's meanings", dRows === dWant, dRows);
  const routesStep = C.stops.flatMap((s) => s.steps).find((s) => s.type === "routes");
  await advanceTo(routesStep.id, p);
  // Each hidden cost: planted only by its step's shortcut, due on the DETOUR screen at the stop in its breaksAt
  const detours = visited.filter((k) => k.startsWith("detour-")).map((k) => k.slice(7));
  const keys = await p.evaluate(() => window.__ride.screens.map((s) => s.key));
  const atRightStop = detours.every((b) => keys.indexOf(`detour-${b}`) > keys.indexOf(`arrive-${C.bolts[b].breaksAt}`) || keys.indexOf(`detour-${b}`) > keys.indexOf(`ride-${C.bolts[b].breaksAt}`));
  check(label, `hidden costs planted ${planted.join(",") || "none"} came due at their stops`, JSON.stringify(detours) === JSON.stringify(planted) && atRightStop, JSON.stringify(detours));
  const key = await domText(".room-key", p);
  check(label, `routes: the room ${clockOf(exp.minutes)} · ${rupee(exp.rupees)} · ${planted.length} hidden costs`, key.includes(`${clockOf(exp.minutes)} · ${rupee(exp.rupees)} · `) && key.endsWith(String(planted.length)), key);
  check(label, "build steps fully ticked on the end screen", (await trackerNow(p)) === trackerWant(QS.length - 1, choices), await trackerNow(p));
  const same = C.routes.list.filter((r) => { const t = expectTrip(routeChoices(r.id)); return t.minutes === exp.minutes && t.rupees === exp.rupees; }).map((r) => r.id).join();
  const shown = await p.evaluate(() => [...document.querySelectorAll(".layer:not(.leaving) .sy-key li.is-room")].map((e) => [...e.classList].find((c) => c !== "is-room")).join());
  check(label, `routes: "This room" on ${same || "none"}`, shown === same, shown);
  const T = await p.evaluate(() => window.__ride.trip());
  check(label, "trip folded from the stored decisions", T.minutes === exp.minutes && T.rupees === exp.rupees);
}
await endScreens("Live deep run", deepChoices);
await P2.close();

// ================================================================== 2. Full runs, votes only
console.log("\n2. Full runs, driven by votes only");
const RUNS = [
  ["all-best", routeChoices("optimal")],
  ["all-careful", routeChoices("careful")],
  ["all-shortcuts", routeChoices("shortcut")],
  ["all-too-safe", routeChoices("over-cautious")],
  ["mixed", { q1: "A", q2: "C", q3: "B", q4: "A" }],
  ["mixed-2", { q1: "A", q2: "A", q3: "B", q4: "A" }],
  ["mixed-3", { q1: "C", q2: "A", q3: "B", q4: "D" }],
];
for (const [name, choices] of RUNS) {
  await freshRide();
  let ok = true, why = "";
  let minutes = 0, rupees = Number(C.trip.baseFuel);
  for (const step of VOTED) {
    const W = step.type === "guess" ? "B" : choices[step.id];
    await advanceTo(`${step.id}-vote`);
    const early = await castAll(step.id, majority(W));
    await until(async () => (await S()).tallies[step.id]?.n === 6);
    if (step.type === "guess") check(name, "Hakki: votes count before the timer starts", early && (await S()).vote.waiting);
    await lockNow();
    const d = await waitDecision(step.id);
    if (d?.winner !== W || d.source !== "votes") (ok = false), (why += `${step.id}:${JSON.stringify(d)} `);
    await next();
    if (step.effect) (minutes += step.effect.minutes || 0), (rupees += step.effect.rupees || 0);
    if (step.type === "question") {
      const o = opt(step, W);
      minutes += o.minutes || 0;
      rupees += o.rupees || 0;
      const chipText = await domText(".outcome .chip");
      const T = await P.evaluate(() => window.__ride.trip());
      const due = T.broken.reduce((a, b) => a + b.minutes, 0), dueR = T.broken.reduce((a, b) => a + b.rupees, 0);
      const okStep = (await screenKey()) === `${step.id}-reveal` && (await domText(".outcome-line")) === o.outcome && T.minutes - due === minutes && T.rupees - dueR === rupees && T.planted.some((x) => x.id === o.bolt) === !!o.bolt;
      const dt = await until(async () => { const t = await P.evaluate(() => document.querySelector(".dt")?.textContent || ""); return t === clockOf(T.minutes) ? t : null; }, 3000);
      check(name, `${step.id.toUpperCase()} → ${W}: reveal, effect (${chipText}), clock ${clockOf(T.minutes)}, fuel, hidden cost`, okStep && !!dt, `T=${JSON.stringify({ m: T.minutes, r: T.rupees })} want ${minutes}/${rupees}`);
    }
    // Takeaway + Lead: the line for the room's choice (from the stored decision) and the build tracker
    const st = C.stops.find((x) => x.id === step.stop);
    if (st.bridge) {
      await advanceTo(`bridge-${st.id}`);
      const k = QS.findIndex((q) => q.id === step.id);
      const line = await domText(".br-choice");
      const want = (step.type === "question" ? st.bridge.byChoice?.[W] : "") || st.bridge.lead || "";
      const tk = await trackerNow();
      const tkWant = trackerWant(k, choices);
      check(name, `${st.id} Takeaway + Lead: takeaway, the line for ${step.type === "question" ? W : "the guess"}, Next; steps ${tkWant}`, (await domText(".br-text")) === st.bridge.takeaway && line === want && (await domText(".br-next p")).endsWith(st.bridge.next) && tk === tkWant, `"${line}" tracker "${tk}"`);
    }
  }
  check(name, "every step decided by its majority (source votes)", ok, why);
  await endScreens(name, choices);
}

// ================================================================== 3. Host mode: the presenter's pick always applies
console.log("\n3. Host mode");
await freshRide("/?mode=host");
const HOST = { guess: "A", q1: "D", q2: "B", q3: "C", q4: "B" };
for (const step of VOTED) {
  const N = NAME(step) + " (Host)";
  await advanceTo(`${step.id}-vote`);
  await next(); // lock without a pick
  check(N, "locked without a pick: the reveal waits", !(await next()) && !(await dec(step.id)));
  await press(`Shift+${HOST[step.id]}`);
  const d = await dec(step.id);
  check(N, `the presenter's pick (${HOST[step.id]}) is the decision`, d?.winner === HOST[step.id] && d.source === "presenter");
  await next();
  const chosen = (await bars()).filter((x) => x.chosen).map((x) => x.id).join();
  check(N, "reveal shows it", chosen === (step.type === "guess" ? step.answer : HOST[step.id]));
}
await endScreens("Host run", Object.fromEntries(QS.map((q) => [q.id, HOST[q.id]])));

// Host → Live: a pick made while the server was away reaches the server (same round)
console.log("\n4. Host fallback, then back to Live");
await freshRide();
await advanceTo("guess-vote");
await castAll("guess", majority("D"));
await until(async () => (await S()).tallies.guess?.n === 6);
await lockNow();
await waitDecision("guess");
await advanceTo("listen-adilabadA");
const sess0 = await P.evaluate(() => window.__ride.state.vote.id);
check("Q1 (phone)", "situation screen: voting open, the timer not started", (await S()).vote.waiting && (await serverState()).vote?.waiting);
// The real phone (on the situation screen: voting is already open) taps B: one vote, locked in, no buttons left
await phone.waitForSelector('[data-a="B"]', { timeout: 8000 });
await phone.click('[data-a="B"]');
await until(async () => (await S()).tallies.q1?.counts.B === 1);
const lockedIn = async () => phone.evaluate(() => !document.querySelector("[data-a]") && !document.querySelector("[data-change]") && (document.querySelector("#app")?.textContent || "").includes("Your vote: B."));
check("Q1 (phone)", "the real phone votes B: 'Your vote: B', no vote buttons, no change button", !!(await until(lockedIn, 3000)));
// A second vote from the same phone is ignored, and the phone keeps showing its first vote
const realId = await phone.evaluate(() => localStorage.getItem("ride.voter"));
const again = await api("/api/vote", { voter: realId, slot: "q1", answer: "A" });
await sleep(300);
check("Q1 (phone)", "a second vote from the real phone is ignored (first vote B kept, tally unchanged)", again.status === 200 && again.data.ignored && again.data.answer === "B" && (await S()).tallies.q1.n === 1 && (await S()).tallies.q1.counts.B === 1 && (await lockedIn()), JSON.stringify(again.data));
await phone.reload();
check("Q1 (phone)", "after a reload the phone shows its vote, no vote buttons", !!(await until(lockedIn, 8000)));
const qa = await vote(500, "q1", "A");
const moved = await until(async () => { const t = (await S()).tallies.q1; return t?.n === 2 && t.counts.A === 1 ? t : null; }, 2000);
check("Q1 (phone)", "a new vote reaches the projector's tally at once", qa.data.ok && !!moved, JSON.stringify((await S()).tallies.q1));
await castAll("q1", majority("A"));
await until(async () => (await S()).tallies.q1?.n === 8);
await next(); // to the question screen: same session, same votes, no lock
const st1 = await S();
const redrawn = await until(async () => { const t = (await S()).tallies.q1; const b = await bars(); return b.length === 4 && b.every((x) => x.pct === `${pct(t.counts[x.id] || 0, t.n)}%`) ? b : null; }, 3000);
check("Q1 (phone)", "question screen: the bars show the same tally (A 4, B 3, C 1)", !!redrawn && st1.tallies.q1.counts.A === 4 && st1.tallies.q1.counts.B === 3 && st1.tallies.q1.counts.C === 1, JSON.stringify(st1.tallies.q1));
check("Q1 (phone)", "situation → question: same session and votes, still open, the countdown now running", st1.vote.id === sess0 && !st1.vote.waiting && !!st1.vote.endsAt && st1.tallies.q1?.n === 8 && !st1.closed.q1 && (await serverState()).phase === "open");
await press("l"); // the presenter switches to Host mode (as when the server is lost)
await until(() => P.evaluate(() => !window.__ride.live.on), 4000);
await next(); // lock in Host mode: no server decision, the presenter picks
await press("c");
const hd = await dec("q1");
check("Q1 (fallback)", "Host mode during a Live run: the presenter's pick decides (C over a vote lead of A)", hd?.winner === "C" && hd.source === "presenter" && hd.offline);
await press("l"); // back to Live
await until(() => P.evaluate(() => window.__ride.live.on), 12000);
const sd = await until(async () => (await serverState()).decisions.q1, 5000);
check("Q1 (fallback)", "back to Live: the server adopts the pick; phones see it", sd?.winner === "C" && (await dec("q1")).winner === "C");

// ================================================================== 4b. The timer waits for the presenter; the warm-up's cost
console.log("\n4b. Timer start (Hakki, Q1) and the warm-up's cost");
await freshRide();
const SECS = C.config.voteSeconds;
const warm = VOTED.find((s) => s.type === "guess");
async function timerFlow(N, id, voteKey) {
  check(N, "voting open before the timer starts (server open, timer waiting)", !!(await until(async () => { const st = await serverState(); return st.slot === id && st.phase === "open" && st.vote?.waiting && !st.vote.running; })));
  const early = await vote(700, id, "B");
  check(N, "a phone votes before the timer starts: counted", early.status === 200 && early.data.ok && !!(await until(async () => (await S()).tallies[id]?.n === 1)));
  await sleep(1200);
  check(N, "the timer doesn't run on its own", (await S()).vote.waiting && (await S()).vote.left === SECS * 1000);
  if ((await screenKey()) !== voteKey) await next(); // Q1: situation → question (and the timer starts)
  else await press("ArrowRight"); // Hakki: same screen, the timer starts
  const st = await until(async () => { const x = await serverState(); return x.vote?.running ? x : null; }, 3000);
  check(N, `Next starts ${SECS / 60}:00 (projector and server), on the question screen, voting still open`, (await screenKey()) === voteKey && st?.vote.duration === SECS && st.vote.remainingMs > (SECS - 5) * 1000 && st.phase === "open" && !(await S()).closed[id]);
  const ph = await until(async () => { const t = await phone.evaluate(() => document.querySelector("#side")?.textContent || ""); return /^0?[12]:\d\d$/.test(t.trim()) ? t : null; }, 4000);
  check(N, "the phone shows the countdown", !!ph, ph);
  await P.evaluate(() => { window.__ride.state.vote.endsAt = Date.now() + 600; });
  const locked = await until(async () => (await screenKey()) === `${id}-locked` && (await serverState()).phase === "closed", 6000);
  check(N, "at 0 the votes lock by themselves", !!locked);
}
await advanceTo("guess-vote");
check("Hakki", `projector: header "${fmt0(C.ui.warmupChapter, { name: "Bengaluru" })}", label "${C.ui.warmupQuestion}"`, (await P.evaluate(() => document.querySelector("#hud .chapter, .chapter")?.textContent.trim() || "")).toLowerCase() === fmt0(C.ui.warmupChapter, { name: "Bengaluru" }).toLowerCase() && (await domText("[data-qn]")) === C.ui.warmupQuestion, await domText("[data-qn]"));
const phWarm = await until(async () => { const t = await phone.evaluate(() => document.querySelector(".q-head .caps")?.textContent || ""); return t === C.ui.phone.warmup ? t : null; }, 5000);
check("Hakki", `phone: "${C.ui.phone.warmup}" on the question`, !!phWarm);
await timerFlow("Hakki timer", "guess", "guess-vote");
await waitDecision("guess");
await next(); // the reveal
const fxChips = await domText(".outcome.warmup .fx");
check("Hakki", `reveal: chips ${fxChips} and the line`, fxChips === "+1 min | +₹10" && (await domText(".outcome.warmup .outcome-line")) === warm.effectLine, fxChips);
const T0 = await P.evaluate(() => window.__ride.trip());
const dt0 = await until(async () => { const t = await P.evaluate(() => document.querySelector(".dt")?.textContent || ""); return t === clockOf(WARM.minutes) ? t : null; }, 3000);
check("Hakki", `dashboard: ${clockOf(WARM.minutes)} · ${rupee(C.trip.baseFuel + WARM.rupees)}`, !!dt0 && T0.minutes === WARM.minutes && T0.rupees === C.trip.baseFuel + WARM.rupees && T0.broken.length === 0 && T0.planted.length === 0, JSON.stringify(T0));
await advanceTo("listen-adilabadA");
await timerFlow("Q1 timer", "q1", "q1-vote");

// ================================================================== 5. Reset clears everything
console.log("\n5. Reset");
const before = await serverState();
await P.mouse.move(720, 800);
await sleep(300);
P.once("dialog", (d) => d.accept());
await P.evaluate(() => document.querySelector('[data-cmd="reset"]')?.click());
await until(async () => (await serverState()).round !== before.round, 5000);
const after = await serverState();
const Sx = await S();
check("Reset", "server: new round, no tallies, decisions, sessions or choices", after.round !== before.round && after.n === 0 && !Object.keys(after.decisions).length && !Object.keys(after.choices).length && after.slot === "lobby");
check("Reset", "projector: no tallies, decisions, locks; back in the lobby", Sx.i === 0 && !Object.keys(Sx.decisions).length && !Object.keys(Sx.tallies).length && !Object.keys(Sx.closed).length);
const old = await api("/api/vote", { voter: voterId(0), slot: "q1", answer: "A", round: before.round });
check("Reset", "a phone still on the old round is refused", old.status === 409);
const phoneMem = await until(async () => (await phone.evaluate(() => document.querySelector(".v-card h2")?.textContent || "")) === C.lobby.phone, 5000);
check("Reset", "the phone is back in the lobby", !!phoneMem);

check("All", "no page errors", consoleErrors.length === 0, consoleErrors.join(" / "));

// ------------------------------------------------------------------ summary
console.log("\nPass/fail per step and scenario:");
const byStep = {};
for (const r of results) (byStep[r.step] = byStep[r.step] || []).push(r);
for (const [st, rs] of Object.entries(byStep)) console.log(`  ${st.padEnd(18)} ${rs.filter((r) => r.pass).length}/${rs.length} pass${rs.some((r) => !r.pass) ? "  FAIL: " + rs.filter((r) => !r.pass).map((r) => r.scenario).join("; ") : ""}`);
console.log(`\n${results.length - failures}/${results.length} checks passed`);
await browser.close();
stop();
process.exit(failures ? 1 : 0);
