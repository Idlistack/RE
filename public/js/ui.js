// The Ride: shared components, drawn to the Stitch designs and driven by content/en.json.
// Every function returns HTML; persona colours come from base.css through data-p="<persona id>".
import { icon } from "./icons.js";
import { esc, fmt, LETTERS } from "./route.js";

/** Persona badge objects (en.json) → Material Symbols. */
const BADGE = { compass: "explore", binoculars: "visibility", hands: "diversity_3", padlock: "lock", wrench: "build" };
export const personaIcon = (C, pid) => BADGE[C.personas[pid]?.badge] || "explore";

/** A persona's name with who they are: "Meera · Field researcher" (the bikes' name tags use the name alone). */
export const who = (C, pid) => {
  const p = C.personas[pid];
  return pid !== "crew" && p?.role ? `${p.name} · ${p.role}` : p?.name || "";
};

/** A persona pill: their colour, their object, a label (their name and who they are, by default). */
export function pill(C, pid, label, cls = "label-lg") {
  return `<span class="pill persona" data-p="${esc(pid)}">${icon(personaIcon(C, pid))}<span class="${cls}">${esc(label ?? who(C, pid))}</span></span>`;
}

/** The persona that colours a stop: its own, or the crew's (the pump and the palace have none). */
export const stopPersona = (stop) => stop?.persona || "crew";

/** "Question 2 of 3" for the room's questions (not the guess). */
export function questionOf(C, stepId) {
  const qs = C.stops.flatMap((s) => s.steps).filter((x) => x.type === "question");
  const k = qs.findIndex((x) => x.id === stepId);
  return k < 0 ? "" : fmt(C.ui.questionOf, { n: k + 1, total: qs.length });
}

/** The motorcycle and rider from the Stitch road stage (220×130, facing right, no face).
 *  Wheels carry two spokes so the spin reads while riding. */
export function bike(pid, { beam = false } = {}) {
  const wheel = (cx) => `<g class="wheel" style="transform-origin:${cx}px 96px"><circle cx="${cx}" cy="96" r="24" fill="#161310" stroke="#889391" stroke-width="5"/><circle cx="${cx}" cy="96" r="10" fill="none" stroke="#BDC9C6" stroke-width="2"/><path d="M${cx} 74V118M${cx - 22} 96H${cx + 22}" stroke="#3E4947" stroke-width="2"/></g>`;
  return `<svg class="bike" data-p="${esc(pid)}" viewBox="0 0 220 130" aria-hidden="true" focusable="false">
    ${wheel(52)}${wheel(168)}
    <g class="body">
      <path d="M24 94h48l22-18h40l26 18" fill="none" stroke="#BDC9C6" stroke-width="4" stroke-linecap="round"/>
      <rect x="86" y="70" width="32" height="24" rx="5" fill="#383431" stroke="#889391" stroke-width="2"/>
      <path d="M90 62c12-10 34-10 44 0l-6 12H88z" class="tank"/>
      <path d="M142 52l22 40" stroke="#BDC9C6" stroke-width="5" stroke-linecap="round"/>
      <circle cx="154" cy="54" r="6" fill="#FBBF24"/>
      ${beam ? `<polygon class="beam" points="160,50 218,34 218,74 160,58" fill="#FBBF24"/>` : ""}
      <path d="M84 62l16 14l-4 18" fill="none" stroke="#33302C" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M76 62c2-18 14-26 26-22l12 18l-18 8z" class="jacket"/>
      <path d="M98 44l28 8l14-2" fill="none" class="arm" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="96" cy="24" r="13" class="helmet" stroke-width="2"/>
      <path d="M98 20h11c0 6-4 9-11 9z" fill="#161310"/>
    </g></svg>`;
}

/** A roadside milestone: "870 KM / Adilabad" in the stop's colour. */
export function milestone(pid, top, bottom, ic) {
  return `<div class="milestone" data-p="${esc(pid)}">${ic ? icon(ic) : ""}<span class="mono-md caps">${esc(top)}</span><span class="label-sm">${esc(bottom)}</span></div>`;
}

/** Three small colour dots for a team stop ("Meera · Lakshmi · Arif"). */
export const teamDots = (team) => `<span class="tdots" aria-hidden="true">${team.map((p) => `<i data-p="${esc(p)}"></i>`).join("")}</span>`;
/** A team's pill: the dots and their names. */
export function teamPill(C, team, cls = "label-lg", label) {
  return `<span class="pill persona team-pill" data-p="crew">${teamDots(team)}<span class="${cls}">${esc(label ?? team.map((p) => C.personas[p].name).join(" · "))}</span></span>`;
}

/** The route (bottom HUD): one two-line node per place, evenly spaced with equal connectors: the place name, and under
 *  it its build steps (Red Hat Mono), each with ✓ done or ! shortcut in front (nothing while upcoming). The current
 *  place is one filled pill in its rider's colour; a place is done (brighter) once all its steps are (or it's passed).
 *  buildAt(place): the decided states of its steps (null before Question 1). */
export function route(C, cur, { lobby = false, personaAt = () => "crew", riding = false, buildAt = () => null } = {}) {
  const stepsOf = (p) => (C.build?.steps || []).filter((b) => C.stops.find((st) => st.steps.some((x) => x.id === b.step))?.place === p.id);
  const nodes = C.places.map((p, k) => {
    const st = buildAt(p) || [];
    const steps = stepsOf(p).map((b) => ({ ...b, ...(st.find((x) => x.step === b.step) || { state: "todo" }) }));
    const now = k === cur && !riding && !lobby;
    const done = steps.length ? steps.every((b) => b.state === "done") : !lobby && (k < cur || (riding && k === cur));
    const mark = (b) => (b.state !== "done" ? "" : `<i class="bi ${b.shortcut ? "cut" : "ok"}" aria-hidden="true">${b.shortcut ? "!" : "✓"}</i>`);
    const line = steps.map((b) => `<span class="rs ${b.state === "done" ? "done" : ""}">${mark(b)}${esc(b.label)}</span>`).join(`<span class="rs-dot">·</span>`);
    return `<span class="rnode${now ? " now" : done ? " done" : ""}"${now ? ` data-p="${esc(personaAt(p))}"` : ""}><span class="rn-name">${esc(p.name)}</span><span class="rn-steps">${line}</span></span>`;
  });
  return nodes.join(`<i class="rlink" aria-hidden="true"></i>`);
}

/** A hidden cost: a small amber warning badge with "!". */
export function warn(cls = "") {
  return `<span class="warn-ic ${cls}" aria-hidden="true">!</span>`;
}

/** A small clock face showing `total` minutes after midnight (hands rotate from 12 o'clock; CSS can sweep them). */
export function clockFace(total, cls = "") {
  const ticks = Array.from({ length: 12 }, (_, k) => `<line x1="20" y1="${k % 3 ? 4.5 : 3.5}" x2="20" y2="${k % 3 ? 6.5 : 8}" transform="rotate(${k * 30} 20 20)"/>`).join("");
  return `<svg class="clockface ${cls}" viewBox="0 0 40 40" aria-hidden="true" focusable="false"><circle cx="20" cy="20" r="18" class="face"/><g class="ticks">${ticks}</g><line class="hh" x1="20" y1="20" x2="20" y2="11" style="transform:rotate(${total * 0.5}deg)"/><line class="mh" x1="20" y1="20" x2="20" y2="6" style="transform:rotate(${total * 6}deg)"/><circle cx="20" cy="20" r="2" class="pin"/></svg>`;
}

/** Effect chips: [{ cls: saved | added | rupees | bolt, text }] (bolt = a hidden cost left behind). */
export function chipsHTML(chips, cls = "") {
  if (!chips?.length) return "";
  return `<span class="chips ${cls}">${chips.map((c) => `<span class="fx ${esc(c.cls)}">${c.cls === "bolt" ? warn() : ""}${esc(c.text)}</span>`).join("")}</span>`;
}

/** The DETOUR road sign that swings in beside the road. */
export function detourSign(text) {
  return `<svg viewBox="0 0 132 150" aria-hidden="true" focusable="false"><rect x="62" y="56" width="8" height="94" rx="2" fill="#3a3632"/><rect x="58" y="142" width="16" height="8" rx="2" fill="#2a2622"/>
    <g><rect x="4" y="6" width="124" height="60" rx="8" fill="#f97316" stroke="#1e1b18" stroke-width="4"/><rect x="10" y="12" width="112" height="48" rx="5" fill="none" stroke="#1e1b18" stroke-width="2" opacity=".5"/>
    <text x="66" y="35" text-anchor="middle" font-family="Poppins, sans-serif" font-weight="700" font-size="20" letter-spacing="1.5" fill="#1e1b18">${esc(text)}</text>
    <path d="M34 49h58m0 0l-9-7m9 7l-9 7" stroke="#1e1b18" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;
}

/** One answer with its live result: the share of votes fills the card from the left. */
export function optionCard(C, step, o, k) {
  return `<div class="opt" data-o="${esc(o.id)}"><i class="fill"></i><div class="opt-top"><span class="key">${LETTERS[k]}</span><p class="t">${esc(o.text)}</p><span class="tags"></span><span class="pct"></span></div></div>`;
}

/** A QR code as an SVG (vendor/qrcode.js, bundled). */
export function qr(url) {
  if (!url || typeof qrcode === "undefined") return "";
  try {
    // A long link (the Insight Out form) gets low error correction: fewer, bigger squares, readable from the back
    const q = qrcode(0, url.length > 80 ? "L" : "M");
    q.addData(url);
    q.make();
    return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  } catch {
    return "";
  }
}

/** mm:ss for the timers. */
export const clock = (ms) => {
  const s = Math.max(0, Math.ceil((ms || 0) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** A neutral avatar: a circle in the traveller's colour with their object (no faces). */
export function avatar(C, pid, cls = "") {
  return `<span class="avatar ${cls}" data-p="${esc(pid)}" aria-hidden="true">${icon(personaIcon(C, pid))}</span>`;
}

/** Arif's spreadsheet: invented sample records that make the personal data visible. One cell holds every version of
 *  its value (the original, "removed", the label), stacked; data-mode on the sheet picks which shows, column by
 *  column: full (as recorded) · A (names and phones wiped) · B (labels, key locked) · C (offline frame) ·
 *  D (greyed, checked by hand) · leak (A, the locations pulsing, the two-family village flagged, "Shared").
 *  rows, columns: which to show (the phone's mini version: three rows, three columns). */
export function sheetHTML(C, sh, { rows, columns, mini = false, mode = "full" } = {}) {
  const idx = rows || sh.rows.map((_, k) => k);
  const cols = columns ? sh.columns.filter((c) => columns.includes(c.id)) : sh.columns;
  const smallRows = idx.filter((k) => sh.rows[k].small);
  const head = `<tr class="xs-letters"><th></th>${cols.map((_, k) => `<th>${"ABCDEFG"[k]}</th>`).join("")}<th class="xs-flagc"></th></tr>
    <tr class="xs-head"><th>1</th>${cols.map((c, k) => `<td style="--c:${k}">${esc(c.label)}</td>`).join("")}<td class="xs-flagc"></td></tr>`;
  const body = idx.map((k, r) => {
    const row = sh.rows[k];
    const alt = { name: fmt(sh.family, { n: k + 1 }), location: fmt(sh.area, { n: row.area }) };
    const cells = cols.map((c, ci) => `<td data-c="${esc(c.id)}" style="--c:${ci}"><span class="cv"><span class="sv full">${esc(row[c.id])}</span><span class="sv rm">${esc(sh.removed)}</span>${alt[c.id] ? `<span class="sv lab">${esc(alt[c.id])}</span>` : ""}</span></td>`).join("");
    const flag = row.small ? (smallRows[0] === k ? `<td class="xs-flagc xs-flag" rowspan="${smallRows.length}"><span>${esc(sh.identifiable)}</span></td>` : "") : `<td class="xs-flagc"></td>`;
    return `<tr class="${row.small ? "small" : ""}"><th>${r + 2}</th>${cells}${flag}</tr>`;
  }).join("");
  const notes = Object.entries(sh.modes || {}).map(([m, t]) => `<span class="xs-mode" data-for="${m}">${m === "B" ? icon("lock") : ""}${esc(t)}</span>`).join("");
  return `<div class="xsheet${mini ? " mini" : ""}" data-mode="${esc(mode)}">
    <div class="xs-bar"><span class="xs-file">${icon("table_chart")}${esc(sh.file)}</span><span class="xs-tag">${esc(C.ui.sampleData)}</span>${notes}</div>
    <div class="xs-scroll"><table>${head}${body}</table></div>
    ${mini ? "" : `<span class="xs-stamp">${esc(sh.stamp)}</span>`}
  </div>`;
}

/** Situation chips: short facts on one line (the projector's question card). */
export const factChips = (facts) => `<span class="fchips">${(facts || []).map((f) => `<span class="fchip">${esc(f)}</span>`).join("")}</span>`;
/** A three-voice stop: one chip per persona, their colour, their line. */
export const voiceChips = (C, voices) =>
  `<span class="fchips">${voices.map((v) => `<span class="fchip voice" data-p="${esc(v.persona)}"><b>${esc(C.personas[v.persona].name)}</b>“${esc(v.line)}”</span>`).join("")}</span>`;
