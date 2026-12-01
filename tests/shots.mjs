// Host mode walkthrough, fully offline (tools/serve.mjs), on the real projector page.
//   node tests/shots.mjs [baseUrl]
// One all-shortcuts run (every hidden cost comes due, so every kind of screen appears), walked with the keyboard the
// way a presenter would (→ moves on, Shift + letter is the room's pick by show of hands), at 1920×1080 and 1440×810.
// Checks, on every screen:
// - every screen is reached once, in order (rides and the ignition play by themselves)
// - the stage card fits above the road at full size (data-fit = 1: nothing is scaled down or runs into the riders)
// - no placeholder or developer text on the stage (undefined, NaN, null, {braces}, TODO)
// - the presenter's dock names the next step (never empty or "undefined")
// - no console errors or warnings
// Then: the end screens show this run (the hidden costs, the trip, the room's design).
// Screenshots (1920×1080): tests/screenshots/host-NN-<screen>.png
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";

const ROOT = new URL("../", import.meta.url).pathname;
const OUT = ROOT + "tests/screenshots/";
await mkdir(OUT, { recursive: true });
const C = JSON.parse(await readFile(ROOT + "public/content/en.json", "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (c, msg, detail = "") => {
  console.log(`${c ? "  ✓" : "  ✗"} ${msg}${!c && detail ? `\n      ${detail}` : ""}`);
  if (!c) failures++;
};

// ---------------------------------------------------------------- server
let server = null;
let base = process.argv[2];
if (!base) {
  const port = 4600 + Math.floor(Math.random() * 300);
  server = spawn("node", ["tools/serve.mjs", String(port)], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] });
  base = await new Promise((res, rej) => {
    server.stdout.on("data", (d) => { const m = String(d).match(/http:\/\/localhost:(\d+)/); if (m) res(`http://127.0.0.1:${m[1]}`); });
    setTimeout(() => rej(new Error("serve.mjs did not start")), 8000);
  });
}
console.log(`Host mode at ${base}`);

// The room's picks: every shortcut (all four hidden costs come due), and D for the guess
const PICKS = { guess: "D" };
for (const st of C.stops) for (const s of st.steps) if (s.type === "question") PICKS[s.id] = s.options.find((o) => o.type === "shortcut").id;
const DEV_TEXT = /PLACEHOLDER|undefined|NaN|\bnull\b|TODO|\[object|\{\w+\}/;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || "chrome" });

async function walk(width, height, shots) {
  console.log(`\nWalk at ${width}×${height}`);
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  const logs = [];
  page.on("pageerror", (e) => logs.push(`error: ${e.message}`));
  // A missing file is reported by its address; public/lan.json is optional (only `npm run lan` writes it)
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && !/Failed to load resource/.test(m.text()) && logs.push(`${m.type()}: ${m.text()}`));
  page.on("response", (r) => r.status() >= 400 && !r.url().endsWith("/lan.json") && logs.push(`${r.status()}: ${r.url()}`));
  await page.goto(base + "/?mode=host");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__ride?.state && window.__ride.screens);
  const screens = await page.evaluate(() => window.__ride.screens.map((s) => ({ i: s.i, key: s.key, beat: s.beat, step: s.step, transient: !!s.transient })));
  const at = () => page.evaluate(() => ({ i: window.__ride.state.i, busy: window.__ride.busy() }));
  const seen = [];
  const problems = { fit: [], text: [], dock: [] };
  let n = 0;
  for (let guard = 0; guard < 200; guard++) {
    const { i } = await at();
    const s = screens[i];
    if (!seen.includes(i)) {
      seen.push(i);
      await sleep(s.beat === "night" || s.beat === "design" ? 3300 : 700); // rows that fade in one by one
      const r = await page.evaluate(() => {
        const card = document.querySelector("#main .layer:not(.leaving) .card");
        return { fit: card ? card.dataset.fit : "1", text: document.querySelector("#stage").innerText, label: window.__ride.nextLabel() };
      });
      if (r.fit !== "1") problems.fit.push(`${s.key} (${r.fit})`);
      if (DEV_TEXT.test(r.text)) problems.text.push(`${s.key}: ${r.text.match(DEV_TEXT)[0]}`);
      if (i < screens.length - 1 && (!r.label || /undefined/.test(r.label))) problems.dock.push(`${s.key}: "${r.label}"`);
      if (shots) await page.screenshot({ path: `${OUT}host-${String(++n).padStart(2, "0")}-${s.key}.png` });
    }
    if (i === screens.length - 1) break;
    // Host mode: on a locked vote, the room's pick by show of hands (Shift + letter), then on
    if (s.beat === "locked") {
      await page.keyboard.press(`Shift+${PICKS[s.step]}`);
      await sleep(150);
    }
    await page.keyboard.press("ArrowRight");
    for (let t = 0; t < 60; t++) {
      await sleep(100);
      const now = await at();
      if (now.i !== i && !now.busy) break;
    }
  }
  // Every screen once, in order: the transient ones may pass between two looks, the rest must all be seen
  const inOrder = seen.every((v, k) => k === 0 || v > seen[k - 1]);
  const missing = screens.filter((s) => !s.transient && !seen.includes(s.i)).map((s) => s.key);
  ok(inOrder && !missing.length && seen.at(-1) === screens.length - 1, `every screen reached once, in order (${seen.length} of ${screens.length}, rides included)`, `missing: ${missing.join(", ")}`);
  ok(!problems.fit.length, "every card fits above the road at full size", problems.fit.join(", "));
  ok(!problems.text.length, "no placeholder or developer text on the stage", problems.text.join(" | "));
  ok(!problems.dock.length, "the dock always names the next step", problems.dock.join(" | "));
  const T = await page.evaluate(() => window.__ride.trip());
  ok(T.broken.length === 4 && T.planted.length === 4, `all four hidden costs came due (${T.broken.map((b) => b.id).join(", ")})`);
  ok(!logs.length, "no console errors or warnings", logs.join(" | "));
  await ctx.close();
}

try {
  await walk(1920, 1080, true);
  await walk(1440, 810, false);
} finally {
  await browser.close();
  server?.kill();
}
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll Host walk checks passed");
process.exit(failures ? 1 : 0);
