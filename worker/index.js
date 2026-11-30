// The Ride — Cloudflare Worker + Durable Object backend for Live Vote mode.
//
// The Durable Object holds only:
//   - the current slot (the step id on screen, e.g. "q3") and phase
//   - vote tallies per step, by option id
//   - the voting countdown and a random round id
//   - the room's choice on the question on screen (an option id), whether the vote ended in a tie, and the room's
//     choice at each question so far (option ids), so phones can show the outcome and the trip dashboard
//   - anonymous random voter ids, to allow one vote per phone per step (wiped on reset)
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
const freshState = () => ({ slot: "lobby", phase: "idle", round: newRound(), tallies: {}, choices: {}, tie: false });

// ------------------------------------------------------------------ Durable Object
export class Game {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.state = null;
    this.broadcastTimer = null;
    this.voterTimer = null;
    this.lastVoterSend = 0;
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get("state");
      this.state = saved && saved.slot !== undefined ? { ...freshState(), ...saved } : freshState();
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

  publicState(forPresenter) {
    const s = this.state;
    const tally = s.tallies[s.slot] || emptyTally();
    const out = {
      slot: s.slot,
      phase: s.phase,
      round: s.round,
      n: tally.n,
      riders: this.ctx.getWebSockets("voter").length, // phones connected right now (the lobby's "riders joined")
      vote: this.voteView(),
      pick: s.pick || null,
      tie: !!s.tie,
      choices: s.choices || {},
    };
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
      pair[1].send(JSON.stringify({ type: "state", state: this.publicState(role === "presenter") }));
      if (role === "voter") this.scheduleBroadcast(false); // the presenter's "riders joined" count
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (path === "/api/state" && request.method === "GET") return json(this.publicState(wantsPresenter));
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


  async vote(body) {
    const { voter, slot, answer } = body || {};
    const s = this.state;
    if (!this.validVoter(voter)) return [{ error: "bad voter" }, 400];
    if (!validAnswer(answer)) return [{ error: "bad answer" }, 400];
    if (slot !== s.slot || s.phase !== "open") return [{ ok: false, reason: "closed", state: this.publicState(false) }, 409];
    const key = `v:${s.round}:${s.slot}:${voter}`;
    const previous = await this.ctx.storage.get(key);
    if (previous) return [{ ok: true, duplicate: true, answer: previous, state: this.publicState(false) }, 200];
    addToTally((s.tallies[s.slot] = s.tallies[s.slot] || emptyTally()), answer);
    this.ctx.storage.put(key, answer);
    this.ctx.storage.put("state", s);
    this.scheduleBroadcast(false);
    return [{ ok: true, answer, state: this.publicState(false) }, 200];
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
        const pick = typeof body.pick === "string" && ID_RE.test(body.pick) ? body.pick : null;
        const tie = body.tie === true;
        const choices = cleanChoices(body.choices);
        const changed = s.slot !== slot || s.phase !== body.phase || (s.pick || null) !== pick || !!s.tie !== tie || JSON.stringify(s.choices || {}) !== JSON.stringify(choices);
        Object.assign(s, { pick, tie, choices, slot, phase: body.phase });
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
