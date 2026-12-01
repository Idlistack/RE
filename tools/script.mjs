// Writes SCRIPT.md (the scene-by-scene script) from public/content/en.json, so the two never drift apart.
// Usage: node tools/script.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { routes, clockText, rupeeText, effectPhrase } from "../public/js/engine.js";
import { buildScreens } from "../public/js/route.js";

const C = JSON.parse(readFileSync(new URL("../public/content/en.json", import.meta.url), "utf8"));
const out = [];
const w = (s = "") => out.push(s);
const note = (n) => n && w(`_Presenter note (not on screen): ${n}_`);
const persona = (id) => C.personas[id];
const typeName = (t) => C.ui.types[t];

w("# The Ride: the full script");
w();
w("Generated from `public/content/en.json` by `node tools/script.mjs`, in screen order. Text marked _(not on screen)_ is for the presenter only.");
w();
w(`**Voting:** it opens when the question appears (the situation screen for Q1–Q4, the question screen for the warm-up); phones can vote, the status reads “${C.ui.votingOpenRead}” and no timer runs. The presenter's next press (→) starts the ${C.config.voteSeconds / 60}:00 countdown on the projector and phones (from a situation screen it also shows the question screen). The votes lock at 0 or when the presenter locks; the reveal always locks first. +15 s extends an open timer; V reopens a locked vote. Host mode: the timer starts with the question, as before.`);
w();
w("**Presenter keys:** Q = show join QR (a full-screen QR on any screen; Q or Esc closes it, nothing in the game changes). The dock's **QR** button does the same.");
w();
w(`**Build steps** (on the route bar, under their place): ${C.build.steps.map((b) => `${b.label} (${b.step.toUpperCase()}, ${C.places.find((p) => p.id === C.stops.find((st) => st.steps.some((x) => x.id === b.step)).place).name})`).join(" · ")}. The current step is highlighted; a done step shows ✓, or ⚠ if the room took the shortcut; upcoming steps are muted.`);
w();
w(`**Dashboard** (on the lead motorcycle from the rules on): ${C.dashboard.arrival} · ${C.dashboard.fuel} · ${C.dashboard.hiddenCosts}. ${C.dashboard.mission}. Start: ${clockText(C, 0)} · ${rupeeText(C.trip.baseFuel)} · ${C.dashboard.hiddenCosts}: 0.`);
w();
w("## Lobby");
w();
w(`- **Title:** ${C.lobby.title}`);
w(`- **Line:** ${C.lobby.line}`);
w(`- **Host mode line:** ${C.lobby.hostLine}`);
w(`- **Phones:** ${C.lobby.phone}`);
w();
w("## Who's riding");
w();
w(`**${C.crew.title}**: ${C.crew.line}`);
w();
note(C.crew.note);
w();
w("Today's ride (one composed card, four clicks; nothing dims):");
w(`1. ${C.prologue.label.toUpperCase()} · **${C.prologue.headline}**`);
w(`2. ${C.prologue.problem.label.toUpperCase()} (left panel): ${C.prologue.problem.text}`);
w(`3. ${C.prologue.idea.label.toUpperCase()} (right panel): ${C.prologue.idea.text}`);
w(`4. Mission strip: ${C.prologue.mission} ${C.prologue.steps.join(" · ")} (the same steps glow on the route bar)`);
note(C.prologue?.note);
w();
w("## Cold open");
w();
w(`${C.coldOpen.cards.length} cards face down (a blank avatar, “???” and the place). Each click turns one over: the person, their role (highlighted) and their hook.`);
w();
C.coldOpen.cards.forEach((c, k) => w(`${k + 1}. **${c.place}** → **${persona(c.persona).name}**, ${persona(c.persona).role}: **“${c.hook}”**`));
w();
w(`Next screen: **${C.coldOpen.line}**`);
note(C.coldOpen.note);
w();
w("## Title");
w();
w(`**${C.coldOpen.title}** / ${C.coldOpen.from} → ${C.coldOpen.to}`);
w();
w("## Ignition");
w();
w(`**${C.ignition.prompt}** · Phones: ${C.ignition.phone}`);
note(C.ignition.note);
w();
w("## Rules of the road");
w();
w(`**${C.rules.title}**`);
C.rules.lines.forEach((l) => w(`- ${l}`));
note(C.rules.note);

let stopN = 0;
const stops = C.stops.filter((s) => s.chapter).length;
for (const st of C.stops) {
  const place = C.places.find((p) => p.id === st.place);
  w();
  if (st.type === "pump") w(`## Petrol pump · On the road to Nagpur (no question)`);
  else if (st.warmup) (++stopN, w(`## ${C.ui.warmupChapter.replace("{name}", st.chapter)} (header: ${C.ui.warmupChapter.replace("{name}", st.chapter).toUpperCase()})`));
  else w(`## Stop ${++stopN} of ${stops} · ${place?.name}${st.chapter && st.chapter !== place?.name ? ` · ${st.chapter}` : ""}${st.team ? ` · ${st.team.map((p) => persona(p).name).join(", ").replace(/, ([^,]*)$/, " & $1")}` : st.persona && st.persona !== "crew" ? ` · ${persona(st.persona).name}, ${persona(st.persona).role}` : ""}`);
  w();
  for (const [id, b] of Object.entries(C.bolts)) if (b.breaksAt === st.id) {
    const riders = (b.riders || [b.persona]).filter((p) => p !== "crew");
    w(`**Hidden cost** from ${C.stops.find((x) => x.steps.some((q) => q.options?.some((o) => o.bolt === id)))?.spot} (only if that shortcut was taken; marker on ${riders.length > 1 ? "the team: " : ""}${riders.map((p) => persona(p).name).join(", ")}): ${effectPhrase(C, b)} · “${b.message}”${b.sheet ? " · the spreadsheet returns: names and phones removed, Location pulsing, the two-family village “Still identifiable”, a “Shared” stamp" : ""}`);
    note(b.note);
    w();
  }
  if (st.intro) w(`**Character intro** (its own screen before the situation; the rider waits by the road): ${st.team ? st.teamName : `${persona(st.persona).name} · ${persona(st.persona).role}`} · ${st.intro.lines.map((l) => `“${l}”`).join(" / ")}\n`);
  if (st.teamName) w(`Card heading: **${st.teamName}** · ${place?.name || st.spot}${st.teamLine ? ` · under it: ${st.teamLine}` : ""}\n`);
  if (st.voices) {
    w("Voices (the team card):");
    st.voices.forEach((v) => w(`- ${persona(v.persona).name}: “${v.line}”`));
    w();
  }
  if (st.voice) w(`Crew line on screen: “${st.voice}”\n`);
  note(st.note);
  if (st.meta) {
    w(`Card (label · value; phones: “${st.summary || ""}” under the question):`);
    st.meta.forEach((m) => w(`- ${m.label.toUpperCase()} · ${m.value}`));
    w();
  }
  if (st.factsNote) note(`The facts, to say aloud: ${st.factsNote.join(". ").replace(/\.\./g, ".")}.`);

  if (st.sheet) {
    w(`Spreadsheet (invented sample data, on the listen and vote screens; phones: rows ${st.sheet.mini.map((k) => k + 1).join(", ")} in the situation sheet):`);
    w();
    w(`| ${st.sheet.columns.map((c) => c.label).join(" | ")} |`);
    w(`|${st.sheet.columns.map(() => "---").join("|")}|`);
    st.sheet.rows.forEach((r) => w(`| ${st.sheet.columns.map((c) => r[c.id]).join(" | ")} |`));
    w(`\nAt the reveal: A wipes Name and Phone · B labels (${st.sheet.family.replace("{n}", "1")}…, phone removed, ${st.sheet.area.replace("{n}", "1")}…) and “${st.sheet.modes.B}” · C “${st.sheet.modes.C}” · D greyed, “${st.sheet.modes.D}”.\n`);
  }
  for (const step of st.steps) {
    if (step.type === "look") {
      for (const s of step.sites) w(`Website: **${s.title}** (${s.caption}, ${s.url}).`);
      note(step.note);
      w();
    }
    if (step.type === "guess") {
      w(`**${st.warmup ? `${C.ui.warmupQuestion} (phones: “${C.ui.phone.warmup}”)` : "Guess"}: ${step.question}**`);
      step.options.forEach((o) => w(`- ${o.id}. ${o.text}${o.id === step.answer ? " ← the answer" : ""}`));
      w(`\nReveal: **${step.revealNote}**`);
      if (step.effect) w(`\nWhatever the room picks: ${effectPhrase(C, step.effect)} (chips under the answer) · “${step.effectLine}” The dashboard moves to ${clockText(C, step.effect.minutes || 0)} · ${rupeeText(C.trip.baseFuel + (step.effect.rupees || 0))}. No hidden cost.`);
      note(step.note);
      w();
    }
    if (step.type === "question") {
      const qs = C.stops.flatMap((s) => s.steps).filter((x) => x.type === "question");
      w(`**Question ${qs.indexOf(step) + 1} of ${qs.length}: ${step.question}**`);
      w();
      w("| | Option | Type | Effect | Outcome |");
      w("|---|---|---|---|---|");
      step.options.forEach((o) => w(`| ${o.id} | ${o.text} | ${typeName(o.type)} | ${effectPhrase(C, o)} | ${o.outcome} |`));
      w();
      note(step.note);
      w();
    }
    if (step.type === "dash") {
      w(`The dashboard, large (arrival, fuel, hidden costs), with the line on screen:`);
      w(`- With hidden costs: **${step.line}**`);
      w(`- Without: **${step.lineNoBolts}**`);
      note(step.note);
      w();
    }
    if (step.type === "night") {
      w(`**${step.title}** (only the one line per row that matches the room's choices):`);
      for (const r of step.rows) w(`- ${r.label}: ${r.cases.map((c) => `${c.when ? c.when.map((alt) => Object.entries(alt).map(([q, ids]) => `${q.toUpperCase()} = ${ids.join(" or ")}`).join(" and ")).join(" or ") : "otherwise"} → “${c.text}”`).join(" · ")}`);
      if (step.line) w(`\nLine: **${step.line}**`);
      note(step.note);
      w();
    }
    if (step.type === "design") {
      w(`**${step.title}** (one card; the four rows fade in, one per build step, the room's choice as a plain meaning):`);
      w();
      w(`| Step | ${["A", "B", "C", "D"].join(" | ")} |`);
      w("|---|---|---|---|---|");
      for (const b of C.build.steps) w(`| ${b.label} | ${C.stops.flatMap((x) => x.steps).find((x) => x.id === b.step).options.map((o) => o.principle).join(" | ")} |`);
      note(step.note);
      w();
    }
    if (step.type === "routes") {
      w(`**${C.routes.title}** (worked out by the engine), with the room's own line and its arrival, fuel and hidden costs:`);
      w();
      w("| Route | Picks | Arrival | Fuel | Hidden costs |");
      w("|---|---|---|---|---|");
      for (const r of routes(C, buildScreens(C))) w(`| ${r.name} | ${Object.values(r.picks).join(", ")} | ${clockText(C, r.trip.minutes)} | ${rupeeText(r.trip.rupees)} | ${r.trip.planted.length} |`);
      if (C.routes.foot) w(`\nUnder the routes: **${C.routes.foot}**`);
      w(`\nA route that ends at the same time with the same fuel bill as the room is marked “= ${C.routes.room}” in the key.`);
      note(step.note);
      w();
    }
    if (step.type === "closing") {
      w("Closing:");
      step.lines.forEach((l) => w(`- **${l}**`));
      if (C.insightOut) {
        const I = C.insightOut;
        w(`\n**Insight Out** (its own screen before the sign-off; the rows fade in, no QR): ${I.label.toUpperCase()} · **${I.headline}**`);
        I.rows.forEach((r) => w(`- ${C.build.steps.find((b) => b.step === r.step).label.toUpperCase()} · ${r.text}`));
        w(`\nUnder them: ${I.footer}`);
        note(I.note);
      }
      w(`\nSign-off (one scene): ${step.signoffLabel.toUpperCase()} · **${step.signoff}** · ${step.signoffLine}${C.config.insightOut?.qrUrl ? ` · on the right the “${C.config.insightOut.label}” QR, the only code on this screen (phones: the headline, then a tappable link)` : ""}`);
      note(step.note);
    }
  }
  if (st.bridge) {
    const B = st.bridge;
    const nx = C.stops.slice(C.stops.indexOf(st) + 1).find((x) => x.team || (x.persona && x.persona !== "crew"));
    w(`**Takeaway + Lead** (one card, two columns; the left fades in, then the right${st.persona && st.persona !== "crew" ? `; ${persona(st.persona).name} joins the convoy here` : ""}):`);
    w(`- TAKEAWAY: **${B.takeaway}**${B.insight ? ` · under it: ${B.insight}` : ""}`);
    if (B.lead) w(`- LEAD: “${B.lead}”`);
    if (B.byChoice) w(`- LEAD, the room's choice decides the line: ${Object.entries(B.byChoice).map(([k, v]) => `${k}: “${v}”`).join(" · ")}`);
    w(`- ${C.ui.next} ${B.next}${nx ? ` (pill: ${nx.team ? nx.teamName : persona(nx.persona).name})` : ""}`);
    note(B.note);
    w();
  }
}
writeFileSync(new URL("../SCRIPT.md", import.meta.url), out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n");
console.log("SCRIPT.md written");
