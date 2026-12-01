// The Ride's Live server, kept up: on the office Wi-Fi (npm run lan) or on a public server (npm start).
//   node tools/lan.mjs            (or: npm run lan)    office Wi-Fi: also keeps the join link pointed at this laptop
//   node tools/lan.mjs --server   (or: npm start)      a server behind a domain / reverse proxy: no lan.json
// - Runs `wrangler dev` on every network interface (0.0.0.0), port 8787 by default (PORT to change it).
// - Passes ADMIN_PIN and PRESENTER_KEY from the environment to the Worker when they are set (else .dev.vars applies).
// - Restarts it as soon as it exits (once the port is free), or when it stops answering /api/state (3 checks, ~8–11 s).
// - npm run lan only: every 10 s, finds this laptop's current Wi-Fi/Ethernet address and writes public/lan.json. The
//   projector reads it and puts that address in the QR code, so the join link stays right when the Wi-Fi hands out
//   a new address. Open the projector at http://localhost:8787/ on this laptop: that address never changes.
//   The file is removed when it stops, so nothing else ever picks it up.
import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { readFileSync, writeFileSync, rmSync, watch } from "node:fs";
import { createConnection } from "node:net";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const SERVER = process.argv.includes("--server");
// Secrets from the environment, handed to the Worker (wrangler dev's --var); unset ones fall back to .dev.vars
const VARS = ["ADMIN_PIN", "PRESENTER_KEY"].filter((k) => process.env[k]).flatMap((k) => ["--var", `${k}:${process.env[k]}`]);
const LAN_FILE = new URL("../public/lan.json", import.meta.url);
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

/** This laptop's address on the local network: Wi-Fi first, then Ethernet; never Docker, VPN or bridges. */
function lanIp() {
  const nets = networkInterfaces();
  const rank = (name) => (/^(wl|wlan|wifi)/i.test(name) ? 0 : /^(en|eth)/i.test(name) ? 1 : 9);
  const found = [];
  for (const [name, list] of Object.entries(nets)) {
    if (/^(docker|br-|veth|virbr|cni|flannel|tun|tap|lo|zt|tailscale|wg)/i.test(name)) continue;
    for (const a of list || []) if (a.family === "IPv4" && !a.internal) found.push({ name, ip: a.address, r: rank(name) });
  }
  found.sort((a, b) => a.r - b.r);
  return found[0]?.ip || null;
}

let current = null;
try { current = JSON.parse(readFileSync(LAN_FILE, "utf8")).ip; } catch {}
function updateLan() {
  const ip = lanIp();
  if (!ip || ip === current) return;
  current = ip;
  writeFileSync(LAN_FILE, JSON.stringify({ ip, port: PORT, url: `http://${ip}:${PORT}` }) + "\n");
  log(`Wi-Fi address is now ${ip} → phones join at http://${ip}:${PORT}/v`);
}

let child = null;
let fails = 0;
let startedAt = 0;
/** Signal the server's whole process group (npx → wrangler → workerd). */
function killTree(c, sig) {
  if (!c?.pid) return;
  try { process.kill(-c.pid, sig); } catch {}
}
let stopping = false;
function start() {
  log(`Starting the Live server on port ${PORT}…`);
  // Its own process group, so a restart stops wrangler and workerd too (killing only npx left them holding the port)
  child = spawn("npx", ["wrangler", "dev", "--ip", "0.0.0.0", "--port", String(PORT), ...VARS], { cwd: root, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, CI: "1" }, detached: true });
  fails = 0;
  startedAt = Date.now();
  const me = child;
  child.on("exit", (code) => {
    killTree(me, "SIGTERM"); // anything left of it (wrangler, workerd) must not keep the port
    setTimeout(() => killTree(me, "SIGKILL"), 2000);
    child = null;
    if (stopping) return;
    log(`The server stopped (code ${code}). Restarting as soon as the port is free.`);
    whenPortFree(start);
  });
}
/** Start again as soon as the old server has let go of the port (checked every 150 ms, at most 4 s): every second
 *  here is a second of phones waiting. */
function whenPortFree(fn, until = Date.now() + 4000) {
  const sock = createConnection({ host: "127.0.0.1", port: PORT });
  sock.once("connect", () => { sock.destroy(); Date.now() > until ? fn() : setTimeout(() => whenPortFree(fn, until), 150); });
  sock.once("error", () => fn());
}
async function health() {
  if (!child || Date.now() - startedAt < 20000) return; // still booting
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/state`, { signal: AbortSignal.timeout(3000) });
    fails = r.ok ? 0 : fails + 1;
  } catch {
    fails++;
  }
  if (fails >= 3) {
    log("The server isn't answering. Restarting it.");
    fails = 0;
    const c = child;
    killTree(c, "SIGTERM");
    setTimeout(() => killTree(c, "SIGKILL"), 1000); // a hung server won't stop by itself; votes are already on disk
  }
}
const removeLan = () => { if (!SERVER) try { rmSync(LAN_FILE, { force: true }); } catch {} };
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stopping = true; removeLan(); killTree(child, "SIGTERM"); setTimeout(() => process.exit(0), 1500); });

if (SERVER) {
  log(`Server mode: listening on 0.0.0.0:${PORT}. Phones join at whatever address serves the projector, + /v.`);
  if (process.env.PRESENTER_KEY) log("PRESENTER_KEY is set: open the projector at /?key=<your key>.");
} else {
  updateLan();
  setInterval(updateLan, 10000);
}
start();
// A hung server is restarted after 3 missed checks, 2 s apart, each waiting at most 3 s: ~8–11 s (was ~15 s)
let checking = false;
setInterval(async () => { if (checking) return; checking = true; try { await health(); } finally { checking = false; } }, 2000);
// A long-running wrangler dev can stop picking up edits to the Worker (it once kept serving a days-old build):
// restart the server whenever worker/index.js changes, so the game always runs the code on disk.
let restartTimer = null;
try {
  watch(fileURLToPath(new URL("../worker/index.js", import.meta.url)), () => {
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      if (!child) return;
      log("worker/index.js changed. Restarting the server.");
      const c = child;
      killTree(c, "SIGTERM");
      setTimeout(() => killTree(c, "SIGKILL"), 5000);
    }, 1000);
  });
} catch {}
