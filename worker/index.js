// The Ride — Cloudflare Worker + Durable Object backend for Live Vote mode.
//
// The Durable Object holds only:
//   - the current slot (the step id on screen, e.g. "q3") and phase
//   - vote tallies per step, by option id
//   - the voting countdown and a random round id
//   - THE ROOM'S DECISION at each voted step (the one source of truth): made here at lock time from the same frozen
//     tally the bars are drawn from, { stepId, round, session, options, tally, total, top, winner, source, pick,
//     lockedAt }. The projector, the phones, the reveal, the effects, the ledger and the routes all read it.
//     Precedence: the presenter's explicit pick in this step → the most votes → a tie or no votes waits (winner null)
//   - the voting session per step ({ id, options }): reopening voting starts a new session (the decision comes off)
//   - the room's choice at each question so far (option ids), so phones can show the trip dashboard
//   - anonymous random voter ids, to allow one vote per phone per step (a changed vote replaces the old one; wiped
//     on reset)
// No names, no IP addresses, no personal data.

// The beat on screen (public/js/route.js → phaseOf): idle = lobby, open / closed = voting, and the story beats
// phones show a status line for (cold open, arrive, listen, reveal, handover, ride, …).
const PHASES = ["idle", "cold", "title", "crew", "crewClose", "ignite", "fired", "rules", "ride", "arrive", "detour", "listen", "look", "open", "closed", "reveal", "takeaway", "card", "dash", "night", "gather", "ledger", "routes", "handover", "lead", "closing", "signoff"];
const SLOT_RE = /^[A-Za-z0-9_-]{1,24}$/; // slots are step ids
const ID_RE = /^[A-Za-z0-9_-]{1,24}$/;
const MAX_CHOICES = 12;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
      "access-control-allow-methods": "GET,POST,OPTIONS",
    },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return json({ ok: true });
    if (url.pathname === "/v" || url.pathname === "/v/") return env.ASSETS.fetch(new URL("/vote", url));
    if (url.pathname.startsWith("/api/")) return env.GAME.get(env.GAME.idFromName("main")).fetch(request);
    return env.ASSETS.fetch(request);
  },
};

// ------------------------------------------------------------------ validation
/** One option id ("B"). */
const validAnswer = (a) => typeof a === "string" && ID_RE.test(a);

function addToTally(t, a) {
  t.n += 1;
  t.counts[a] = (t.counts[a] || 0) + 1;
}
function moveInTally(t, from, to) {
  t.counts[from] = Math.max(0, (t.counts[from] || 0) - 1);
  t.counts[to] = (t.counts[to] || 0) + 1;
}
const cloneTally = (t) => ({ n: t?.n || 0, counts: { ...(t?.counts || {}) } });
/** The options sharing the most votes, in the step's own option order (empty when nobody voted). */
function topOf(tally, options) {
  const max = Math.max(0, ...options.map((id) => tally.counts[id] || 0));
  return max ? options.filter((id) => (tally.counts[id] || 0) === max) : [];
}
/** Precedence, exactly: 1. the presenter's explicit pick in this step; 2. the most votes; 3. a tie at the top waits
 *  for the presenter; 4. no votes waits for the presenter. Never a default, never the first or last option. */
function decide(d) {
  const top = topOf(d.tally, d.options);
  const waiting = d.tally.n === 0 ? "no-votes" : top.length > 1 ? "tie-presenter" : null;
  if (d.pick) return { ...d, top, winner: d.pick, source: waiting || "presenter" };
  if (waiting) return { ...d, top, winner: null, source: waiting };
  return { ...d, top, winner: top[0], source: "votes" };
}
const validOptions = (o) => (Array.isArray(o) ? o.filter((x) => typeof x === "string" && ID_RE.test(x)).slice(0, MAX_CHOICES) : []);
/** A decision the projector made in Host mode while the server was away (adopted when it comes back). */
function cleanDecision(d, slot, round) {
  if (!d || typeof d !== "object") return null;
  const options = validOptions(d.options);
  if (!options.length || typeof d.winner !== "string" || !options.includes(d.winner)) return null;
  const tally = { n: 0, counts: {} };
  for (const id of options) {
    const c = Math.max(0, Math.min(100000, Number(d.tally?.counts?.[id]) | 0));
    if (c) (tally.counts[id] = c), (tally.n += c);
  }
  return decide({ stepId: slot, round, session: String(d.session || "host").slice(0, 24), options, tally, total: Math.max(tally.n, Number(d.total) | 0), pick: d.winner, lockedAt: Number(d.lockedAt) || Date.now(), offline: true });
}
/** The room's choices so far, { q1: "B", … }: step ids to option ids, nothing else. */
function cleanChoices(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return {};
  return Object.fromEntries(Object.entries(c).filter(([k, v]) => SLOT_RE.test(k) && typeof v === "string" && ID_RE.test(v)).slice(0, MAX_CHOICES));
}
/** The voting countdown as the projector has it right now. */
function countdown(v, slot, max) {
  const left = Math.max(0, Math.min(900000, Number(v.remainingMs) || 0));
  const duration = Math.max(1, Math.min(900, Number(v.duration) || max));
  return { slot, duration, left, paused: !!v.paused, locked: !!v.locked, endsAt: v.paused || v.locked ? null : Date.now() + left };
}

const emptyTally = () => ({ n: 0, counts: {} });
const newRound = () => Math.random().toString(36).slice(2, 8);
const freshState = () => ({ slot: "lobby", phase: "idle", round: newRound(), tallies: {}, choices: {}, ctx: null, sessions: {}, decisions: {} });
const SEEN_MS = 12000; // a phone polling /api/state (no WebSocket) counts as on board for this long

// ------------------------------------------------------------------ Durable Object
export class Game {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.state = null;
    this.broadcastTimer = null;
    this.voterTimer = null;
    this.lastVoterSend = 0;
    this.seen = new Map(); // voter id → last poll (phones without a WebSocket), in memory only
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get("state");
      this.state = saved && saved.slot !== undefined ? { ...freshState(), ...saved } : freshState();
      for (const k of ["pick", "tie"]) delete this.state[k]; // relayed from the projector before; now decided here
    });
  }

  /** A countdown for the step on screen (the projector is the clock; it sends its state with each step). */
  view(v) {
    if (!v || v.slot !== this.state.slot) return null;
    const remainingMs = v.locked ? 0 : v.paused || !v.endsAt ? v.left : Math.max(0, v.endsAt - Date.now());
    return { duration: v.duration, remainingMs, paused: !!v.paused, locked: !!v.locked, running: !!v.endsAt && !v.paused && !v.locked };
  }
  voteView() {
    return this.view(this.state.vote);
  }

  /** Phones on board right now: every phone with an open WebSocket, plus phones polling without one (each counted
   *  once, by its anonymous id), and never fewer than the votes on the step on screen. */
  riders() {
    const ids = new Set();
    let anon = 0;
    for (const ws of this.ctx.getWebSockets("voter")) {
      const v = (() => { try { return ws.deserializeAttachment()?.voter; } catch { return null; } })();
      if (v) ids.add(v);
      else anon++;
    }
    const now = Date.now();
    for (const [v, at] of this.seen) {
      if (now - at > SEEN_MS) this.seen.delete(v);
      else ids.add(v);
    }
    return Math.max(ids.size + anon, (this.state.tallies[this.state.slot] || emptyTally()).n);
  }

  publicState(forPresenter) {
    const s = this.state;
    const tally = s.tallies[s.slot] || emptyTally();
    // The decision this screen is about (the question's, on its reveal, takeaway and handover too)
    const d = s.decisions[s.ctx || s.slot] || null;
    const choices = { ...(s.choices || {}) };
    for (const k of Object.keys(choices)) if (s.decisions[k]?.winner) choices[k] = s.decisions[k].winner; // the server's record wins
    const out = {
      slot: s.slot,
      phase: s.phase,
      round: s.round,
      n: tally.n,
      riders: this.riders(), // phones on board right now (the lobby's "riders joined")
      vote: this.voteView(),
      session: s.sessions[s.slot]?.id || null,
      pick: ["reveal", "takeaway", "handover"].includes(s.phase) ? d?.winner || null : null,
      tie: s.phase === "closed" && !!d && !d.winner && d.source === "tie-presenter",
      decision: d,
      choices,
    };
    if (forPresenter) out.decisions = s.decisions;
    // Phones get the room's live result too, so after voting they see it fill as the big screen does
    if (forPresenter || ["open", "closed", "reveal"].includes(s.phase)) out.tally = tally;
    return out;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    // The presenter's feed (live tallies at every beat) needs the presenter key when the server has one
    const wantsPresenter = url.searchParams.get("role") === "presenter";
    if (wantsPresenter && !this.keyOk(url.searchParams.get("key"))) return json({ error: "presenter key required" }, 403);
    if (path === "/api/ws") {
      if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") return json({ error: "expected websocket" }, 426);
      const role = wantsPresenter ? "presenter" : "voter";
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [role]);
      const voter = url.searchParams.get("voter");
      if (role === "voter" && this.validVoter(voter)) {
        pair[1].serializeAttachment({ voter });
        this.seen.delete(voter);
      }
      pair[1].send(JSON.stringify({ type: "state", state: this.publicState(role === "presenter") }));
      if (role === "voter") this.scheduleBroadcast(false); // the presenter's "riders joined" count
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (path === "/api/state" && request.method === "GET") {
      const voter = url.searchParams.get("voter");
      if (!wantsPresenter && this.validVoter(voter)) {
        const known = this.seen.has(voter);
        this.seen.set(voter, Date.now());
        if (!known) this.scheduleBroadcast(false); // the presenter's "on board" count
      }
      return json(this.publicState(wantsPresenter));
    }
    if (request.method === "POST" && ["/api/vote", "/api/admin"].includes(path)) {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "bad json" }, 400);
      }
      if (path === "/api/vote") return json(...(await this.vote(body)));
      return json(...(await this.admin(body)));
    }
    return json({ error: "not found" }, 404);
  }

  /** PRESENTER_KEY (optional): when the server has one, only the projector opened at /?key=… may run the ride. */
  keyOk(given) {
    const key = String(this.env.PRESENTER_KEY || "");
    if (!key) return true;
    const g = String(given ?? "");
    let diff = g.length ^ key.length;
    for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ g.charCodeAt(i % (g.length || 1));
    return diff === 0;
  }

  validVoter(v) {
    return typeof v === "string" && v.length >= 8 && v.length <= 64 && /^[A-Za-z0-9_-]+$/.test(v);
  }


  /** One vote per phone per step and session round. A changed vote replaces the old one (counted once). Votes are
   *  accepted only while the server's phase is "open" for that step and it isn't locked; anything else gets 409 and
   *  the phone is told whether an earlier answer of its own counted. */
  async vote(body) {
    const { voter, slot, answer, round } = body || {};
    const s = this.state;
    if (!this.validVoter(voter)) return [{ error: "bad voter" }, 400];
    if (!validAnswer(answer)) return [{ error: "bad answer" }, 400];
    if (typeof slot !== "string" || !SLOT_RE.test(slot)) return [{ error: "bad slot" }, 400];
    const key = `v:${s.round}:${slot}:${voter}`;
    const previous = await this.ctx.storage.get(key);
    const open = slot === s.slot && s.phase === "open" && !s.decisions[slot] && (round === undefined || round === s.round);
    if (!open) {
      // Same answer resent (a retry after the lock): it counted, say so. Anything else is refused, the same way every time.
      if (previous && previous === answer && (round === undefined || round === s.round)) return [{ ok: true, duplicate: true, answer: previous, state: this.publicState(false) }, 200];
      return [{ ok: false, reason: round !== undefined && round !== s.round ? "stale" : "closed", counted: previous || null, state: this.publicState(false) }, 409];
    }
    const options = s.sessions[slot]?.options || [];
    if (options.length && !options.includes(answer)) return [{ error: "bad answer" }, 400];
    if (previous === answer) return [{ ok: true, duplicate: true, answer, state: this.publicState(false) }, 200];
    const t = (s.tallies[slot] = s.tallies[slot] || emptyTally());
    if (previous) moveInTally(t, previous, answer);
    else addToTally(t, answer);
    this.ctx.storage.put(key, answer);
    this.ctx.storage.put("state", s);
    this.sendTo("presenter", this.publicState(true)); // the projector's bars move at once (a new or a changed vote)
    this.scheduleBroadcast(false);
    return [{ ok: true, answer, changed: !!previous, state: this.publicState(false) }, 200];
  }

  /** Lock a step: freeze its tally and decide (once per voting session). */
  lock(slot) {
    const s = this.state;
    const sess = s.sessions[slot];
    if (!sess || s.decisions[slot]) return;
    const tally = cloneTally(s.tallies[slot]);
    s.decisions[slot] = decide({ stepId: slot, round: s.round, session: sess.id, options: sess.options, tally, total: Math.max(this.riders(), tally.n), pick: null, lockedAt: Date.now() });
  }

  async admin(body) {
    // Control (next, voting, reset) only from the presenter: the presenter key when the server has one, and the PIN
    // when it has one. With neither configured, nobody can run the ride.
    if (!this.keyOk(body?.key)) return [{ error: "presenter key required" }, 403];
    const pin = String(this.env.ADMIN_PIN || "");
    if (!pin && !this.env.PRESENTER_KEY) return [{ error: "ADMIN_PIN is not configured on the server" }, 500];
    if (pin && (!body || String(body.pin) !== pin)) return [{ error: "wrong PIN" }, 401];
    const s = this.state;
    switch (body.action) {
      case "check":
        return [{ ok: true, state: this.publicState(true) }, 200];
      case "reset": {
        const round = s.round;
        await this.ctx.storage.deleteAll();
        this.state = freshState();
        if (this.state.round === round) this.state.round = newRound();
        await this.ctx.storage.put("state", this.state);
        this.scheduleBroadcast(true);
        return [{ ok: true, state: this.publicState(true) }, 200];
      }
      case "set": {
        // Ignore stale updates: a slow request the projector already gave up on must not undo a newer one.
        const seq = Number(body.seq) || 0;
        if (seq && seq < (s.lastSeq || 0)) return [{ ok: true, ignored: true, state: this.publicState(true) }, 200];
        if (seq) s.lastSeq = seq;
        const slot = String(body.slot ?? "");
        if (!SLOT_RE.test(slot)) return [{ error: "bad slot" }, 400];
        if (!PHASES.includes(body.phase)) return [{ error: "bad phase" }, 400];
        const ctx = typeof body.ctx === "string" && SLOT_RE.test(body.ctx) ? body.ctx : null;
        const choices = cleanChoices(body.choices);
        let phase = body.phase;
        const before0 = JSON.stringify([s.slot, s.phase, s.ctx, s.choices, s.decisions[ctx || slot]]);
        // Voting opens in a session the projector names (a fresh id each time it opens or reopens voting); a new
        // session takes the step's decision (and any presenter pick) off. A session already locked stays locked.
        if (phase === "open") {
          const id = typeof body.session?.id === "string" && ID_RE.test(body.session.id) ? body.session.id : null;
          const options = validOptions(body.session?.options);
          if (!id || !options.length) return [{ error: "bad session" }, 400];
          if (s.sessions[slot]?.id !== id) {
            s.sessions[slot] = { id, options };
            delete s.decisions[slot];
          } else if (s.decisions[slot]) phase = "closed";
        }
        Object.assign(s, { ctx, choices, slot, phase });
        if (phase === "closed") this.lock(slot); // the lock: the decision is made here, from the frozen tally
        const changed = before0 !== JSON.stringify([s.slot, s.phase, s.ctx, s.choices, s.decisions[ctx || slot]]);
        // The voting countdown, as the projector has it right now
        const before = this.voteView();
        if (body.vote && typeof body.vote === "object") s.vote = countdown(body.vote, slot, 60);
        else if (s.vote?.slot !== slot) s.vote = null;
        const after = this.voteView();
        // Phones hear about a countdown that started, paused, locked or jumped (extended); not about it ticking down
        const timersChanged = !before !== !after || (!!after && (after.paused !== before.paused || after.locked !== before.locked || Math.abs(after.remainingMs - before.remainingMs) > 1500));
        await this.ctx.storage.put("state", s);
        if (changed || timersChanged) this.scheduleBroadcast(true);
        return [{ ok: true, state: this.publicState(true) }, 200];
      }
      case "pick": {
        // The presenter's explicit pick for the step on screen, after its lock (null brings back the vote result)
        const slot = String(body.slot ?? "");
        const d = s.decisions[slot];
        if (slot !== s.slot || !d) return [{ ok: false, reason: "not locked", state: this.publicState(true) }, 409];
        const pick = body.option == null ? null : String(body.option);
        if (pick !== null && !d.options.includes(pick)) return [{ error: "bad option" }, 400];
        s.decisions[slot] = decide({ ...d, pick, lockedAt: Date.now() });
        await this.ctx.storage.put("state", s);
        this.scheduleBroadcast(true);
        return [{ ok: true, state: this.publicState(true) }, 200];
      }
      case "adopt": {
        // Decisions the presenter made in Host mode while this server was away (same round only)
        if (body.round !== s.round || !body.decisions || typeof body.decisions !== "object") return [{ ok: false, reason: "round", state: this.publicState(true) }, 409];
        for (const [slot, d] of Object.entries(body.decisions).slice(0, MAX_CHOICES)) {
          if (!SLOT_RE.test(slot)) continue;
          const clean = cleanDecision(d, slot, s.round);
          if (!clean) continue;
          s.decisions[slot] = clean;
          s.sessions[slot] = { id: clean.session, options: clean.options };
        }
        await this.ctx.storage.put("state", s);
        this.scheduleBroadcast(true);
        return [{ ok: true, state: this.publicState(true) }, 200];
      }
    }
    return [{ error: "unknown action" }, 400];
  }

  // Presenters get tally updates every 250 ms at most. Phones get every slot/phase/timer change at once,
  // and the live tally at most once a second (so after voting they see the room's result fill).
  scheduleBroadcast(includeVoters) {
    if (includeVoters) {
      this.lastVoterSend = Date.now();
      this.sendTo("voter", this.publicState(false));
      this.sendTo("presenter", this.publicState(true));
      return;
    }
    if (!this.broadcastTimer)
      this.broadcastTimer = setTimeout(() => {
        this.broadcastTimer = null;
        this.sendTo("presenter", this.publicState(true));
      }, 250);
    if (!this.voterTimer && this.state.phase === "open")
      this.voterTimer = setTimeout(() => {
        this.voterTimer = null;
        this.lastVoterSend = Date.now();
        this.sendTo("voter", this.publicState(false));
      }, Math.max(0, 1000 - (Date.now() - this.lastVoterSend)));
  }

  sendTo(tag, state) {
    const msg = JSON.stringify({ type: "state", state });
    for (const ws of this.ctx.getWebSockets(tag)) {
      try {
        ws.send(msg);
      } catch {}
    }
  }

  async webSocketMessage(ws, message) {
    if (message === "ping") {
      try {
        ws.send("pong");
      } catch {}
    }
  }
  async webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 ? 1000 : code, "bye");
    } catch {}
    this.scheduleBroadcast(false);
  }
  async webSocketError() {}
}
