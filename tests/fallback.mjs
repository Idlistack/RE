// Kill the Live server mid-vote: the projector must switch to Host mode by itself (within ~5 s), say so in the HUD,
// keep its place, keep going on the keyboard (the room's pick by show of hands, lock, back), and go back to Live by
// itself when the server returns, at the same screen, with the pick made while it was away handed to the server.
// (The browser logs network errors while the server is down; that is expected here and not counted.)
//   node tests/fallback.mjs [port]        (starts and stops its own `wrangler dev`; needs .dev.vars)
// Screenshots: tests/screenshots/fallback-*.png
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("../", import.meta.url).pathname;
await mkdir(ROOT + "tests/screenshots/", { recursive: true });
const PORT = Number(process.argv[2] || 8790);
const BASE = `http://127.0.0.1:${PORT}`;
const PIN = (await readFile(ROOT + ".dev.vars", "utf8").catch(() => "")).match(/ADMIN_PIN=(\S+)/)?.[1] || "1234";
const persist = await mkdtemp(join(tmpdir(), "ride-fallback-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (c, msg, detail = "") => {
  console.log(`${c ? "  ✓" : "  ✗"} ${msg}${!c && detail ? `\n      ${detail}` : ""}`);
  if (!c) failures++;
};

let server = null;
const up = async () => { try { return (await fetch(`${BASE}/api/state`)).ok; } catch { return false; } };
async function startServer() {
  server = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--persist-to", persist], { cwd: ROOT, detached: true, stdio: "ignore", env: { ...process.env, CI: "1" } });
  for (let k = 0; k < 90; k++) {
    if (await up()) return;
    await sleep(1000);
  }
  throw new Error("wrangler dev did not start");
}
function killServer() {
  try { process.kill(-server.pid, "SIGKILL"); } catch {}
}
process.on("exit", killServer);
const serverState = async () => (await fetch(`${BASE}/api/state?role=presenter`)).json();

console.log(`Live server on :${PORT}`);
await startServer();
await fetch(`${BASE}/api/admin`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "reset", pin: PIN }) });
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
await ctx.addInitScript((pin) => { try { localStorage.setItem("ride.pin", pin); } catch {} }, PIN);
const page = await ctx.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(e.message));
const state = () => page.evaluate(() => ({
  live: window.__ride.live.on,
  key: window.__ride.screens[window.__ride.state.i].key,
  host: document.querySelector("#hud .chip.host")?.textContent.trim() || "",
}));
async function press(k) {
  await page.keyboard.press(k);
  await sleep(250);
}
try {
  await page.goto(BASE + "/"); // Live is the default
  await page.waitForFunction(() => window.__ride?.live?.on === true, null, { timeout: 20000 });
  // Lobby → … → Question 1 (voting opens with the situation; the question screen next)
  for (let k = 0; k < 80; k++) {
    const k0 = (await state()).key;
    if (k0 === "q1-vote") break;
    if (k0 === "guess-locked") { // no votes on the guess: the presenter picks (the reveal waits for it)
      await press("Shift+D");
      await page.waitForFunction(() => window.__ride.state.decisions.guess?.winner === "D", null, { timeout: 6000 });
    }
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() => !window.__ride.busy(), null, { timeout: 8000 });
    await sleep(120);
  }
  await press("p"); // hold the countdown
  const before = await state();
  const srv0 = await serverState();
  ok(before.live && before.key === "q1-vote" && srv0.slot === "q1" && srv0.phase === "open", `Live, voting open at ${before.key}`);

  console.log("\nKill the Worker mid-vote");
  killServer();
  const t0 = Date.now();
  await page.waitForFunction(() => window.__ride.live.on === false, null, { timeout: 20000 }).catch(() => {});
  const secs = (Date.now() - t0) / 1000;
  const lost = await state();
  ok(!lost.live && secs <= 7.5, `switched to Host mode by itself after ${secs.toFixed(1)} s`);
  ok(lost.host === "Host mode", `the HUD shows the small “Host mode” chip (“${lost.host}”)`);
  ok(lost.key === before.key, `the game kept its place (${lost.key})`);
  // The game keeps going in Host mode: Shift+B is the room's pick by show of hands, → locks, ← goes back
  await press("Shift+B");
  const pick = await page.evaluate(() => window.__ride.state.decisions.q1);
  await press("ArrowRight");
  const locked = (await state()).key === "q1-locked";
  await press("ArrowLeft");
  ok(pick?.winner === "B" && pick.offline && locked && (await state()).key === "q1-vote", "Host mode keys work while the server is down (pick B, → locks, ← goes back)");
  await page.screenshot({ path: ROOT + "tests/screenshots/fallback-host.png" });

  console.log("\nBring the Worker back");
  await startServer();
  ok(await up(), "the server is back");
  await page.waitForFunction(() => window.__ride.live.on === true, null, { timeout: 20000 }).catch(() => {});
  await sleep(1500);
  const back = await state();
  const srv = await serverState();
  ok(back.live && !back.host, "back to Live by itself (the HUD shows the players again)");
  ok(back.key === before.key, `at the same screen (${back.key})`);
  ok(srv.slot === "q1", `the server follows the projector again (${srv.slot}, ${srv.phase})`);
  ok(srv.decisions?.q1?.winner === "B", "the pick made in Host mode was handed to the server");
  ok(!pageErrors.length, "no script errors on the projector", pageErrors.join("; "));
  await page.screenshot({ path: ROOT + "tests/screenshots/fallback-back-live.png" });
} finally {
  await browser.close();
  killServer();
}
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll fallback checks passed");
process.exit(failures ? 1 : 0);
