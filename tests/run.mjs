// Live run, end to end: the real projector page, 150 simulated riders on WebSockets, two real phones.
//   node tests/run.mjs [port]           starts its own `wrangler dev` (ADMIN_PIN from .dev.vars), fresh storage
// Checks:
// - API: a wrong PIN is refused; bad votes (voter, answer, slot) get 400; a vote with nothing open gets 409
// - lobby: the join QR code and short URL use the game's own address; "Players on board" counts every phone
// - 150 riders answer by HTTP with the step id; every vote reaches the projector's bars and "X / Y voted"
// - 30 more join late and land on the current step; 20 drop and reconnect and land on the current step
// - per step: a vote for an earlier step is refused; tallies start empty on every step
// - a real phone goes offline, shows "Reconnecting…", and comes back on the current step
// - the countdown locks the votes by itself when it runs out (Question 4)
// - two real phones (iPhone 13, iPhone SE) on every screen: no horizontal scroll, no placeholder text, answer
//   buttons at least 48 px tall; they vote on every step and their votes count once
// - the whole ride runs to the sign-off; the reveals follow the room's votes; no console errors
// Screenshots: tests/screenshots/live-phone-*.png
import { chromium, devices } from "playwright";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("../", import.meta.url).pathname;
const OUT = ROOT + "tests/screenshots/";
await mkdir(OUT, { recursive: true });
const PORT = Number(process.argv[2] || 8796);
const BASE = `http://127.0.0.1:${PORT}`;
const PIN = (await readFile(ROOT + ".dev.vars", "utf8").catch(() => "")).match(/ADMIN_PIN=(\S+)/)?.[1] || "1234";
const C = JSON.parse(await readFile(ROOT + "public/content/en.json", "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (c, msg, detail = "") => {
  console.log(`${c ? "  ✓" : "  ✗"} ${msg}${!c && detail ? `\n      ${detail}` : ""}`);
  if (!c) failures++;
};
async function until(fn, ms = 8000, every = 100) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    try { v = await fn(); if (v) return v; } catch {}
    await sleep(every);
  }
  return v;
}

// ---------------------------------------------------------------- server
const persist = await mkdtemp(join(tmpdir(), "ride-live-"));
const server = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--persist-to", persist], { cwd: ROOT, detached: true, stdio: "ignore", env: { ...process.env, CI: "1" } });
const stopServer = () => { try { process.kill(-server.pid, "SIGKILL"); } catch {} };
process.on("exit", stopServer);
if (!(await until(async () => (await fetch(`${BASE}/api/state`)).ok, 90000, 500))) throw new Error("wrangler dev did not start");
console.log(`Live server on :${PORT}`);
async function api(path, body) {
  const r = await fetch(BASE + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const vote = (voter, slot, answer) => api("/api/vote", { voter, slot, answer });

// ---------------------------------------------------------------- simulated riders (WebSockets, like the phones)
const riders = new Map(); // id → { ws, slot }
function connect(id) {
  return new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/ws?role=voter&voter=${id}`);
    const r = { ws, slot: null };
    riders.set(id, r);
    ws.onmessage = (ev) => { try { const m = JSON.parse(ev.data); if (m.type === "state") r.slot = m.state.slot; } catch {} };
    ws.onopen = () => res(r);
    ws.onerror = () => res(r);
  });
}
const riderId = (k) => `rider-${String(k).padStart(4, "0")}-sim`;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || "chrome" });
const logs = [];
const watch = (p, who) => {
  p.on("pageerror", (e) => logs.push(`${who}: ${e.message}`));
  p.on("console", (m) => m.type() === "error" && !/net::|Failed to load resource|WebSocket/.test(m.text()) && logs.push(`${who}: ${m.text()}`));
};
try {
  // ---------------------------------------------------------------- API
  console.log("\nAPI");
  ok((await api("/api/admin", { action: "check", pin: "wrong-pin" })).status === 401, "a wrong PIN is refused (401)");
  ok((await api("/api/admin", { action: "reset", pin: PIN })).status === 200, "reset with the PIN");
  const bad = await Promise.all([vote("x", "q1", "A"), vote(riderId(1), "q1", "A A"), vote(riderId(1), "../q1", "A")]);
  ok(bad.every((r) => r.status === 400), "bad voter id, bad answer and bad slot are refused (400)");
  ok((await vote(riderId(1), "q1", "A")).status === 409, "a vote while nothing is open is refused (409)");

  // ---------------------------------------------------------------- projector and phones
  const pctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
  await pctx.addInitScript((pin) => { try { localStorage.setItem("ride.pin", pin); } catch {} }, PIN);
  const P = await pctx.newPage();
  watch(P, "projector");
  await P.goto(BASE + "/");
  await P.waitForFunction(() => window.__ride?.live?.on === true, null, { timeout: 20000 });
  const phones = [];
  for (const [name, dev] of [["iphone13", devices["iPhone 13"]], ["iphoneSE", devices["iPhone SE"]]]) {
    const ctx = await browser.newContext({ ...dev, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    watch(page, name);
    await page.goto(BASE + "/v");
    phones.push({ name, ctx, page });
  }
  console.log("\nLobby");
  const shortUrl = `127.0.0.1:${PORT}/v`;
  const lobbyQr = () => P.evaluate(() => { const c = document.querySelector("#main .layer:not(.leaving) .qr-card"); return { url: c?.querySelector(".mono-lg")?.textContent.trim(), qr: c?.querySelector(".qr-big")?.dataset.qr, svg: !!c?.querySelector(".qr-big svg") }; });
  const lq = await until(async () => { const x = await lobbyQr(); return x.url === shortUrl && x.qr === `${BASE}/v` && x.svg ? x : null; });
  ok(!!lq, `the join QR code and short URL use the game's address (${shortUrl})`, JSON.stringify(await lobbyQr()));
  await Promise.all(Array.from({ length: 150 }, (_, k) => connect(riderId(k))));
  const onBoard = () => P.evaluate(() => Number(document.querySelector("#playersN")?.textContent || 0));
  ok(await until(async () => (await onBoard()) === 152, 12000), "Players on board counts every phone (150 riders + 2 real phones)", `shows ${await onBoard()}`);

  // ---------------------------------------------------------------- the ride
  const screens = await P.evaluate(() => window.__ride.screens.map((s) => ({ i: s.i, key: s.key, beat: s.beat, step: s.step, slot: s.slot })));
  const voted = Object.fromEntries(C.stops.flatMap((st) => st.steps).filter((s) => ["guess", "question"].includes(s.type)).map((s) => [s.id, s]));
  const WIN = { guess: "D", q1: "B", q2: "A", q3: "B", q4: "C" }; // the room's majority at each voted step
  const at = () => P.evaluate(() => ({ i: window.__ride.state.i, busy: window.__ride.busy() }));
  async function next() {
    const { i } = await at();
    await P.keyboard.press("ArrowRight");
    return until(async () => { const n = await at(); return n.i !== i && !n.busy; }, 8000);
  }
  const tallyOf = (id) => P.evaluate((id) => window.__ride.state.tallies[id] || { n: 0, counts: {} }, id);
  const phoneIssues = [];
  const shot = new Set();
  let late = 0, prevStep = null, voters = 150;
  async function checkPhones(s) {
    for (const ph of phones) {
      await ph.page.waitForTimeout(150);
      const r = await ph.page.evaluate(() => ({
        hscroll: document.documentElement.scrollWidth > innerWidth + 1,
        text: document.body.innerText,
        small: [...document.querySelectorAll("[data-a]")].filter((b) => b.getBoundingClientRect().height < 48).length,
      }));
      if (r.hscroll) phoneIssues.push(`${ph.name} ${s.key}: horizontal scroll`);
      if (/undefined|NaN|\bnull\b|\{\w+\}/.test(r.text)) phoneIssues.push(`${ph.name} ${s.key}: developer text`);
      if (r.small) phoneIssues.push(`${ph.name} ${s.key}: ${r.small} answer buttons under 48 px`);
      if (!shot.has(`${ph.name}-${s.beat}-${s.step || ""}`)) {
        shot.add(`${ph.name}-${s.beat}-${s.step || ""}`);
        await ph.page.screenshot({ path: `${OUT}live-phone-${ph.name}-${String(s.i).padStart(2, "0")}-${s.key}.png` });
      }
    }
  }
  console.log("\nThe ride");
  for (let guard = 0; guard < 200; guard++) {
    const { i } = await at();
    const s = screens[i];
    if (s.beat === "vote") {
      const id = s.step, step = voted[id];
      // Tallies start empty on every step; a vote for the step before is refused
      ok((await tallyOf(id)).n === 0, `${id}: the tally starts empty`);
      if (prevStep) ok((await vote(riderId(900), prevStep, "A")).status === 409, `${id}: a new vote for the earlier step (${prevStep}) is refused`);
      // 150 riders (and, on Q1, 30 late joiners) vote; the majority picks WIN[id]
      const ids = [...riders.keys()];
      const answers = ids.map((_, k) => (k % 10 < 5 ? WIN[id] : step.options[(k % 4)].id));
      const rs = await Promise.all(ids.map((v, k) => vote(v, id, answers[k])));
      // The two real phones vote too (the first answer button), once
      for (const ph of phones) {
        const b = await ph.page.waitForSelector("[data-a]", { timeout: 8000 }).catch(() => null);
        if (b) await b.click();
      }
      const want = ids.length + 2;
      const t = await until(async () => { const x = await tallyOf(id); return x.n === want ? x : null; }, 10000);
      ok(rs.every((r) => r.status === 200) && !!t, `${id}: all ${want} votes reach the projector (${ids.length} riders + 2 phones)`, JSON.stringify(await tallyOf(id)));
      const votedText = await P.textContent("#main .layer:not(.leaving) [data-voted]");
      ok(votedText?.startsWith(`${want} / `), `${id}: "X / Y voted" says ${votedText}`);
      if (id === "q1") {
        // Late joiners land on the current step; dropped riders reconnect onto it; votes stay counted
        await Promise.all(Array.from({ length: 30 }, (_, k) => connect(riderId(500 + k))));
        late = 30;
        const lateOk = await until(() => [...riders].filter(([k]) => k.includes("-05")).every(([, r]) => r.slot === "q1"), 6000);
        ok(lateOk, "30 late joiners land on the current step (q1)");
        const drop = [...riders.keys()].slice(0, 20);
        for (const k of drop) { riders.get(k).ws.close(); riders.delete(k); }
        await sleep(500);
        await Promise.all(drop.map((k) => connect(k)));
        ok(await until(() => drop.every((k) => riders.get(k).slot === "q1"), 6000), "20 riders drop and reconnect onto the current step");
        ok((await tallyOf(id)).n === want, "their votes are still counted once");
        // A real phone goes offline, says so, and comes back on the current step
        const ph = phones[1];
        await ph.ctx.setOffline(true);
        const lost = await until(async () => (await ph.page.textContent("#side"))?.includes(C.ui.phone.reconnecting), 30000, 300);
        await ph.ctx.setOffline(false);
        const back = await until(async () => (await ph.page.textContent("#side"))?.includes(C.ui.phone.connected) || (await ph.page.$("[data-count]")), 30000, 300);
        ok(lost && back && (await ph.page.textContent("#qh"))?.trim() === step.question, "a real phone goes offline (“Reconnecting…”) and comes back on the current step");
        voters = 150 + late;
      }
      if (id === "q4") {
        // The countdown runs out: the votes lock by themselves
        await P.evaluate(() => { window.__ride.state.vote.endsAt = Date.now() + 600; });
        const locked = await until(async () => screens[(await at()).i].beat === "locked", 6000);
        ok(!!locked && (await api("/api/state")).data.phase === "closed", "q4: the countdown locks the votes by itself at 0");
      } else {
        // The countdown waits for the presenter on the warm-up's question screen: → starts it, then → locks
        if (await P.evaluate(() => !!window.__ride.state.vote.waiting)) {
          await P.keyboard.press("ArrowRight");
          ok(!!(await until(() => P.evaluate(() => !!window.__ride.state.vote.endsAt), 3000)), `${id}: → starts the countdown on the same screen`);
        }
        await next(); // lock
      }
      const d = await until(() => P.evaluate((id) => window.__ride.state.decisions[id]?.winner, id), 6000);
      ok(d === WIN[id], `${id}: the room's choice is the majority (${d})`);
      prevStep = id;
    }
    await checkPhones(s);
    if (i === screens.length - 1) break;
    if (s.beat !== "vote") { // a vote screen has already moved on to its lock
      if (!(await next())) { ok(false, `stuck at ${s.key}`); break; }
    }
  }
  const last = await at();
  ok(last.i === screens.length - 1, `the ride runs to the sign-off (${screens[last.i].key})`);
  const srv = (await api("/api/state")).data;
  ok(srv.slot === screens.at(-1).slot, `the server follows the projector to the end (${srv.slot})`);
  ok(!phoneIssues.length, "phones: no horizontal scroll, no developer text, answer buttons ≥ 48 px on every screen", phoneIssues.join(" | "));
  ok(!logs.length, "no console errors on the projector or the phones", logs.join(" | "));
} finally {
  for (const r of riders.values()) try { r.ws.close(); } catch {}
  await browser.close();
  stopServer();
}
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll Live run checks passed");
process.exit(failures ? 1 : 0);
