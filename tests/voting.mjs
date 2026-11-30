// Voting audit: every voted step (the Hakki guess, Q1–Q4), Live and Host mode, against a local server.
//   node tests/voting.mjs [port]      starts its own `wrangler dev` (ADMIN_PIN from .dev.vars), fresh storage
// The projector is the real page (Playwright); phones are simulated over HTTP (anonymous voter ids), plus one real
// phone page that must show the same result as the projector. Expected values are worked out here from en.json.
//
// Per step (Live): stray keys before voting / while open do nothing; zero votes waits; each letter wins in turn by
// majority 3/2/1/0 (vote changes, counted once); presenter pick overrides and 0 brings back the votes; a tie waits;
// late join, resend, changed-after-lock, wrong step, wrong round, bad letter; a vote race with the lock; reopen and
// +15 s; a second projector tab agrees; the reveal, the phones' result and "On board" / "X / Y voted".
// Full runs (votes only): all-best, all-careful, all-shortcuts, all-too-safe, mixed: every reveal, the clock, fuel,
// hidden costs, the reveal's four whys, each Takeaway + Lead card and the build tracker, That night and "Your warning
// system" (the plan and the routes). Host mode: the presenter's pick always applies. Reset.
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
const visited = [];
async function advanceTo(key, p = P) {
  for (let k = 0; k < 120; k++) {
    if ((await screenKey(p)) === key) return true;
    if (!(await next(p))) throw new Error(`stuck at ${await screenKey(p)} on the way to ${key}`);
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
function expectTrip(choices) {
  let minutes = 0, rupees = Number(C.trip.baseFuel);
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
/** The reveal: every answer's row shows its type tag and its why, on one line; only the room's choice has chips. */
async function whysOk(step, p = P) {
  const rows = await p.evaluate(() => [...document.querySelectorAll(".layer:not(.leaving) .opt[data-o]")].map((el) => ({ id: el.dataset.o, chosen: el.classList.contains("chosen"), tag: el.querySelector(".why .tag")?.textContent || "", why: el.querySelector(".why-t")?.textContent || "", chips: el.querySelectorAll(".why .fx").length, clipped: (() => { const w = el.querySelector(".why-t"); return !w || w.scrollWidth > w.clientWidth + 1; })() })));
  return rows.length === 4 && rows.every((r) => { const o = opt(step, r.id); return r.tag === C.ui.types[o.type] && r.why === o.why && !r.clipped && (r.chosen ? r.chips > 0 : r.chips === 0); });
}
/** The build tracker's steps on screen: "done" / "now" / "todo", with "!" for a shortcut. */
const trackerNow = (p = P) => p.evaluate(() => [...document.querySelectorAll("#hud .tk-steps li:not(.tk-sep)")].map((li) => (li.classList.contains("done") ? "done" : li.classList.contains("now") ? "now" : "todo") + (li.classList.contains("cut") ? "!" : "")).join(" "));
const trackerWant = (k, choices) => QS.map((q, j) => (j <= k ? "done" + (opt(q, choices[q.id]).type === "shortcut" ? "!" : "") : j === k + 1 ? "now" : "todo")).join(" ");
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
    check(N, "situation screen: voting already open on the question, timer running", st.slot === id && st.phase === "open" && st.vote?.running && st.session);
  }
  // Stale pick: the previous step's decision came from a presenter pick; it must not reach this step
  await next();
  check(N, "voting opens (server phase open, session with A–D)", await until(async () => { const st = await serverState(); return st.slot === id && st.phase === "open" && st.session; }));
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

  // Each letter wins in turn by majority 3/2/1/0 (the same six phones change their answers each round)
  for (const W of L) {
    const ans = majority(W);
    const okCast = await castAll(id, ans);
    const want = counts(ans);
    const tallyOk = await until(async () => { const t = (await S()).tallies[id]; return t?.n === 6 && L.every((x) => (t.counts[x] || 0) === (want[x] || 0)); });
    check(N, `${W} wins 3/2/1/0: votes in, changes counted once (n = 6)`, okCast && tallyOk, JSON.stringify((await S()).tallies[id]));
    await next(); // lock
    d = await waitDecision(id);
    const sv = (await serverState()).decisions[id];
    check(N, `${W} wins 3/2/1/0: decision`, d?.winner === W && d.source === "votes" && JSON.stringify(d) === JSON.stringify(sv), JSON.stringify(d));
    const ag = await barsAgree(step, d);
    check(N, `${W} wins: bars, "X / Y voted", On board agree with the tally`, ag.ok, ag.why);
    const b = await bars();
    check(N, `${W} wins: only ${W} marked, status names it`, b.filter((x) => x.lead).map((x) => x.id).join() === W && (await domText("[data-status]")).includes(`${C.ui.leading}: ${W}`));
    const d2 = await until(async () => { const x = await dec(id, P2); return x?.winner === W ? x : null; }, 4000);
    check(N, `${W} wins: the second projector tab agrees`, d2 && JSON.stringify(d2) === JSON.stringify(d));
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

  // Late join, resend, change after lock, wrong step, wrong round, bad letter (locked now)
  const st0 = await serverState();
  const late = await vote(99, id, "A");
  const resend = await vote(0, id, "D"); // phone 0 answered D in the last round
  const changeAfter = await vote(0, id, "A");
  const wrongStep = await vote(98, prevStep || "q9", "A");
  check(N, "late joiner can't vote on a locked step (409, nothing counted)", late.status === 409 && late.data.counted === null);
  check(N, "resend of the same answer after the lock: told it counted", resend.status === 200 && resend.data.answer === "D");
  check(N, "a different answer after the lock: 409, told its earlier answer counted", changeAfter.status === 409 && changeAfter.data.counted === "D");
  check(N, "vote for another step rejected", wrongStep.status === 409 && wrongStep.data.counted === null);
  check(N, "tally unchanged by all of these", JSON.stringify((await serverState()).decisions[id].tally) === JSON.stringify(st0.decisions[id].tally));

  // Tie: 2/2/1/1 → waits; the presenter picks; the phones hear "tie"
  await press("v");
  await until(async () => (await serverState()).phase === "open");
  const wrongRound = await vote(1, id, "A", "zzzzzz");
  const badLetter = await vote(1, id, "E");
  check(N, "vote with an old round rejected (stale)", wrongRound.status === 409 && wrongRound.data.reason === "stale");
  check(N, "an answer that isn't an option rejected", badLetter.status === 400);
  await castAll(id, ["A", "A", "B", "B", "C", "D"]);
  await until(async () => (await S()).tallies[id]?.counts.B === 2 && (await S()).tallies[id]?.counts.D === 1);
  await next();
  d = await waitDecision(id);
  check(N, "tie 2/2/1/1: no auto-pick (source tie-presenter, top A,B)", d && d.winner === null && d.source === "tie-presenter" && d.top.join() === "A,B", JSON.stringify(d));
  check(N, "tie: projector says so, tied answers marked", (await domText(".tie-note")) === C.ui.tie && (await bars()).filter((x) => x.tie).map((x) => x.id).join() === "A,B");
  check(N, "tie: phones told it's a tie", (await phoneState()).tie === true);
  check(N, "tie: the reveal waits", !(await next()));
  await press("b");
  await sleep(300);
  check(N, "tie: B alone doesn't pick", !(await dec(id))?.winner);
  await press("a");
  d = await waitDecision(id, (x) => x?.winner === "A");
  check(N, "tie broken by a plain letter (A, source tie-presenter)", d && d.source === "tie-presenter");

  // Reopen + 15 s + a vote race with the lock: every 200 is in the decision, every 409 is not
  await press("v");
  await until(async () => (await serverState()).phase === "open");
  const W = FINAL[id];
  await castAll(id, majority(W));
  const v0 = await P.evaluate(() => window.__ride.state.vote.duration);
  await press("=");
  const v1 = await P.evaluate(() => window.__ride.state.vote.duration);
  check(N, "+15 s extends the open vote; tally unchanged", v1 >= v0 && (await until(async () => (await S()).tallies[id]?.n === 6)));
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
  check(N, `last-second votes: ${accepted} counted, ${refused} refused, decision tally = 6 + counted`, accepted + refused === racers.length && sv.tally.n === 6 + accepted && JSON.stringify(sv.tally) === JSON.stringify(d.tally), JSON.stringify(sv.tally));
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
    check(N, "reveal: projector marks the winner; all four answers show their type and why", chosen === W && (await whysOk(step)), await domText(".opt .why"));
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
  const system = C.stops.flatMap((s) => s.steps).find((s) => s.type === "system");
  await advanceTo(system.id, p);
  // Each hidden cost: planted only by its step's shortcut, due on the DETOUR screen at the stop in its breaksAt
  const detours = visited.filter((k) => k.startsWith("detour-")).map((k) => k.slice(7));
  const keys = await p.evaluate(() => window.__ride.screens.map((s) => s.key));
  const atRightStop = detours.every((b) => keys.indexOf(`detour-${b}`) > keys.indexOf(`arrive-${C.bolts[b].breaksAt}`) || keys.indexOf(`detour-${b}`) > keys.indexOf(`ride-${C.bolts[b].breaksAt}`));
  check(label, `hidden costs planted ${planted.join(",") || "none"} came due at their stops`, JSON.stringify(detours) === JSON.stringify(planted) && atRightStop, JSON.stringify(detours));
  const nums = await domText(".sy-num b", p);
  check(label, `your warning system: arrival ${clockOf(exp.minutes)}, fuel ${rupee(exp.rupees)}, hidden costs ${planted.length}`, nums === [clockOf(exp.minutes), rupee(exp.rupees), String(planted.length)].join(" | "), nums);
  const rows = await domText(".sy-rows li", p);
  const wantRows = C.build.steps.map((b) => { const q = QS.find((x) => x.id === b.step); const o = opt(q, choices[q.id]); return `${b.label}${C.ui.types[o.type]}${o.type === "shortcut" ? "!" : ""}${o.text}`; }).join(" | ");
  check(label, "your warning system: four rows = the room's answers, type tags, ! on shortcuts", rows === wantRows, rows);
  check(label, "tracker fully ticked on the end screen", (await trackerNow(p)) === trackerWant(QS.length - 1, choices), await trackerNow(p));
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
];
for (const [name, choices] of RUNS) {
  await freshRide();
  let ok = true, why = "";
  let minutes = 0, rupees = Number(C.trip.baseFuel);
  for (const step of VOTED) {
    const W = step.type === "guess" ? "B" : choices[step.id];
    await advanceTo(`${step.id}-vote`);
    await castAll(step.id, majority(W));
    await until(async () => (await S()).tallies[step.id]?.n === 6);
    await next();
    const d = await waitDecision(step.id);
    if (d?.winner !== W || d.source !== "votes") (ok = false), (why += `${step.id}:${JSON.stringify(d)} `);
    await next();
    if (step.type === "question") {
      const o = opt(step, W);
      minutes += o.minutes || 0;
      rupees += o.rupees || 0;
      const chipText = await domText(".opt.chosen .why .fx");
      const T = await P.evaluate(() => window.__ride.trip());
      const due = T.broken.reduce((a, b) => a + b.minutes, 0), dueR = T.broken.reduce((a, b) => a + b.rupees, 0);
      const okStep = (await screenKey()) === `${step.id}-reveal` && (await whysOk(step)) && T.minutes - due === minutes && T.rupees - dueR === rupees && T.planted.some((x) => x.id === o.bolt) === !!o.bolt;
      const dt = await until(async () => { const t = await P.evaluate(() => document.querySelector(".dt")?.textContent || ""); return t === clockOf(T.minutes) ? t : null; }, 3000);
      check(name, `${step.id.toUpperCase()} → ${W}: reveal (four whys), effect (${chipText}), clock ${clockOf(T.minutes)}, fuel, hidden cost`, okStep && !!dt, `T=${JSON.stringify({ m: T.minutes, r: T.rupees })} want ${minutes}/${rupees}`);
    }
    // Takeaway + Lead: the line for the room's choice (from the stored decision) and the build tracker
    const st = C.stops.find((x) => x.id === step.stop);
    if (st.bridge) {
      await advanceTo(`bridge-${st.id}`);
      const k = QS.findIndex((q) => q.id === step.id);
      const line = await domText(".br-choice");
      const want = step.type === "question" ? st.bridge.byChoice?.[W] || "" : "";
      const tk = await trackerNow();
      const tkWant = k < 0 ? "" : trackerWant(k, choices);
      check(name, `${st.id} Takeaway + Lead: takeaway, the line for ${step.type === "question" ? W : "the guess"}, Next; tracker ${tkWant || "hidden"}`, (await domText(".br-text")) === st.bridge.takeaway && line === want && (await domText(".br-next p")).endsWith(st.bridge.next) && tk === tkWant, `"${line}" tracker "${tk}"`);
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
await next();
await waitDecision("guess");
await advanceTo("listen-adilabadA");
const sess0 = await P.evaluate(() => window.__ride.state.vote.id);
// The real phone (on the situation screen: voting is already open): taps B, then "Change my answer" and A: one vote, counted once, as A
await phone.waitForSelector('[data-a="B"]', { timeout: 8000 });
await phone.click('[data-a="B"]');
await until(async () => (await S()).tallies.q1?.counts.B === 1);
await phone.click("[data-change]");
await phone.click('[data-a="A"]');
const changed = await until(async () => { const t = (await S()).tallies.q1; return t?.n === 1 && t.counts.A === 1 && !t.counts.B; });
const qa = await vote(500, "q1", "A");
await until(async () => (await S()).tallies.q1?.counts.A === 2);
const qc = await vote(500, "q1", "C");
const moved = await until(async () => { const t = (await S()).tallies.q1; return t?.n === 2 && t.counts.A === 1 && t.counts.C === 1; }, 2000);
check("Q1 (phone)", "simulated phone A → C: projector tally moves the vote at once", qa.data.ok && qc.data.changed && !!moved, JSON.stringify((await S()).tallies.q1));
check("Q1 (phone)", "the real phone changes its answer: counted once, as the new answer", !!changed, JSON.stringify((await S()).tallies.q1));
await castAll("q1", majority("A"));
await until(async () => (await S()).tallies.q1?.n === 8);
await next(); // to the question screen: same session, same votes, no lock
const st1 = await S();
// Real pages, on the question screen: the phone changes A → C and the projector's bars redraw at once
await phone.click("[data-change]");
await phone.click('[data-a="C"]');
const redrawn = await until(async () => {
  const t = (await S()).tallies.q1;
  if (t?.n !== 8 || t.counts.C !== 3 || t.counts.A !== 3) return null;
  const b = await bars();
  return b.every((x) => x.pct === `${pct(t.counts[x.id] || 0, t.n)}%`) ? b : null;
}, 3000);
check("Q1 (phone)", "real phone A → C on the question screen: projector bars redraw (total unchanged)", !!redrawn, JSON.stringify(await bars()));
check("Q1 (phone)", "situation → question: timer and votes kept, still open", st1.vote.id === sess0 && st1.tallies.q1?.n === 8 && !st1.closed.q1 && (await serverState()).phase === "open");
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
