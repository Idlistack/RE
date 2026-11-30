# The Ride: Bengaluru to Travancore Palace

A live audience game for a talk by Tech4Good Community. Tech4Good rides 2,100 km from Bengaluru to
Travancore Palace with a conservation team building a tiger early-warning system. At each stop it meets
someone on that team (Meera, field researcher; Lakshmi, community worker; Arif, tech lead); each one joins
the convoy. The room's answers to three questions steer the ride.

| Screen | URL | Who sees it |
|---|---|---|
| Projector | `/` | Everyone. The presenter runs the session from here (dock, keyboard or clicker). |
| Phones | `/v` | Each person in the room: answers only |

**Live is the default.** Phones vote through the Cloudflare Worker. If the Worker is silent for 5 seconds,
the projector switches to **Host mode** by itself (a small "Host mode" badge; the presenter clicks the
room's pick on the screen) and keeps its place. When the Worker answers again, the dock offers
**Return to Live**.

## The route (v6)

The ride is the team building an early-warning system; each question is one build decision: **Data** (Q1) ·
**Delivery** (Q2) · **Privacy** (Q3) · **System** (Q4). A small tracker at the top centre ("Building an
early-warning system", Red Hat Mono) shows them from Question 1 on: the current step highlighted, a done step ✓, or ⚠
when the room took the shortcut, upcoming steps muted; fully ticked on the end screens. Phones show the same in one
line under their header.

Lobby → cold open (3 cards) → title → Who's riding → Ignition → **Rules** → Stop 1 Bengaluru (the Hakki website,
the guess "Who built it?", then its Takeaway + Lead card) → Stop 2 Adilabad · Forest edge (Meera, Question 1) → Stop 3 Adilabad · Village square
(Lakshmi, Question 2) → petrol pump (the dashboard, no question) → Stop 4 Nagpur · The checkpost (Arif, Question 3;
the Insight Out line on its Takeaway + Lead card) → Stop 5 Jhansi · The broken bridge (Meera, Lakshmi & Arif together,
Question 4) → Stop 6 Travancore Palace (That night → Your warning system → Closing → Sign-off).

**Takeaway + Lead** is one two-column card after each reveal (`stop.bridge`): on the left "TAKEAWAY" and the takeaway
(Playfair, the largest text; Q3: the Insight Out line and its optional QR under it); on the right "WHAT'S NEXT", the
line for the room's choice (`byChoice`, from the stored decision) with a bar in the rider's colour, then "Next:" with
the next persona's pill. The left column fades in, then the right; the rider joins the convoy on this card.

**Your warning system** is one screen: on the left the room's plan (arrival, fuel, hidden costs as three big numbers,
then one row per build step with the room's answer and its type, ⚠ for a shortcut); on the right the four routes with
the room's line; under both "Nobody made it by 6:00. The best choices get you closest."

A question is one card in two columns: on the left (about 38%) the rider's card, a quick-reference panel (avatar, name, "Role · Spot",
then label/value rows; Q3: Arif's spreadsheet under its label; Q4: "Conservation team · Jhansi" and the three
voices); on the right "Question n of 4", the question, the status row (timer and bar, or "Votes locked") and the four
answers stacked, each with its live share of the votes. Voting runs a 60 s countdown (`config.voteSeconds`); "+15 s"
is only the dock's manual extend. LISTEN (the card with the place instead of the question) → VOTE (the question and the answers together;
voting opens at once and stays open until the presenter locks it: the 60 s countdown is a guide, and at 0 it reads
"Time's up. Locking soon.") → LOCK (the leading answer marked, or "Tie: the presenter will pick" in the status row) →
REVEAL (all four answers show their type tag and one-line `why`; the room's choice stays highlighted with its time and
fuel chips; the row is kept from the start, so the answers never move; the outcome sentence is in the Notes) →
TAKEAWAY + LEAD. A hidden cost comes due as its own screen (HIDDEN COST, the message, the chips, the DETOUR road sign)
at the stop named in its `breaksAt`; hidden cost 3 brings the leaked spreadsheet back.

**Text on screen is short** (questions, answers, outcomes and takeaways up to 12 words, facts up to 8, hidden costs
up to 15). Everything longer (the personas' intros, the lead-ins, explanations) is in the presenter's **Notes**.

**Arif's spreadsheet** (`stops[].sheet` at the checkpost): invented people, villages, coordinates and "90000 001xx"
phone numbers, marked "Sample data". At the reveal it follows the room's choice, column by column: A wipes names and
phones · B swaps in "Family n" and "Area n", phones removed, "Key kept locked" · C frames it "Our own computer ·
offline" · D greys it out, "Checked by hand". Phones get three rows of it in the situation sheet.

**The engine** (`public/js/engine.js`): the arrival clock starts at 6:00 PM (`trip.idealArrival`), the fuel bill
at ₹2,000 (`trip.baseFuel`). Each option has a `type` (smart / careful / over-cautious / shortcut, hidden from the
audience until the reveal), `minutes`, `rupees`, an optional hidden cost (`bolt`, an id in `bolts`) and an
`outcome` sentence. **The room's choice is decided once, on the server, at the lock**, from the same frozen tally
the bars are drawn from, and stored per step (`{ stepId, round, tally, total, winner, source, lockedAt }`); the
projector, the phones, the reveal, the effects, the Takeaway + Lead line, That night and Your warning system all read that record. In
order: a presenter pick made in that step after its lock (A–D or a click; 0 takes it off; shown as "Presenter's
pick"), else the most votes; a tie or no votes waits for the presenter, and so does the reveal. In Host mode the
presenter's pick is the decision. One vote per phone per step: a changed vote replaces the old one; votes for
another step, an old round or after the lock are refused, and the phone is told whether its earlier answer counted.
Reopening voting keeps the votes and takes the decision off. `npm run test:voting` checks all of it on every step.
The four routes (Best, Careful,
All shortcuts, Too safe) are worked out from the options, never typed in; a route is marked "This room" when it
ends at the same time with the same fuel bill. ("Bolt" is only the code's name for a hidden cost; the screens
never show it.)

**Backdrops** follow one world (`public/js/scenes.js`): one horizon, ground that meets the road, a verge strip
per region, one light per scene (rim and shadow on the riders), time of day from dawn to evening lights, one
grade, darker when the room is running late, far/near layers with parallax.

## Office Wi-Fi (no Cloudflare account needed)

`npm run lan` keeps the Live server up on port 8787 for everyone on the same Wi-Fi: it restarts the server if it
stops or hangs, and writes the laptop's current address to `public/lan.json`, which the projector's QR code follows
(only while `npm run lan` runs, and only for a projector on the same port; the file is removed when it stops).
Open the projector at **http://localhost:8787/** on the laptop; phones scan the QR code. On this laptop it runs as a
user service (`systemctl --user status|restart|stop the-ride`, logs: `journalctl --user -u the-ride -f`).

## 1. Deploy for the session

```bash
npm install
npx wrangler login                    # once, in a browser
npx wrangler secret put ADMIN_PIN     # the presenter PIN (asked once on the projector)
npm run deploy                        # prints https://the-ride.<your-subdomain>.workers.dev
```

Open that `https://…` address on the projector. The QR code and short URL use the address the
projector was opened from (`location.origin` + `/v`). If the projector is opened from a local
address, the dock warns that phones can't reach it.

### On your own server (e.g. behind a domain)

```bash
npm install
PORT=8787 PRESENTER_KEY=some-long-random-string npm start    # listens on 0.0.0.0:$PORT
```

| Env var | Default | What it does |
|---|---|---|
| `PORT` | `8787` | The port the Live server listens on (all interfaces, `0.0.0.0`). |
| `PRESENTER_KEY` | unset | When set, only the projector opened at `https://<domain>/?key=<key>` can run the ride (next, voting, reset); the server rejects control without it. The key is kept in that browser and removed from the address bar. Unset: nothing changes. |
| `ADMIN_PIN` | from `.dev.vars` | The presenter PIN, asked once on the projector. Optional when `PRESENTER_KEY` is set (with both set, both are needed). |

The client uses no fixed host or port: pages, API calls and the WebSocket all go to the origin the page was loaded
from (`wss://` on https, `ws://` on http), and phones join at that origin + `/v`. Phones that drop reconnect by
themselves and land on the current step with their vote kept.

Behind nginx, pass the WebSocket upgrade through (`/api/ws`) and keep idle sockets open:

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 3600s;
}
```

**Offline Host mode only:** `npm run host` (no Worker needed; listens on `0.0.0.0`, `PORT` or 4321), then open the printed address.

## 2. Running the session

Everything runs from the projector. Move the mouse to the **bottom 120 px** of the screen and the dock
appears at the bottom right; move it away and it hides, so the audience sees only the story. Every
presenter-only message (ties, low turnout, server news) shows inside the dock, never over the stage. The
main button names the next action: **Begin**, **Turn the first card**, **Fire it up**, **Meet Meera**,
**Show the question**, **Lock votes**, **Reveal**, **Takeaway**, **Ride to Nagpur**,
**Hidden cost**, **That night**, **Your warning system**. Beside it: Back, the vote timer (pause, add 15 s, reopen), Skip the
pump, Live/Host, sound, **Notes** and reset. In Host mode, click
the room's answer on the screen. A clicker or the keyboard works without the dock.

| Key on the projector | Action |
|---|---|
| **→ / Space / Enter / PageDown** | The dock's main button (clickers work) |
| **← / PageUp** | Back |
| **V** · **P** · **+** | Lock now or reopen voting · pause the vote timer · add 15 seconds |
| **A–D**, **1–9**, **0** | The room's pick by hand, 0 clears |
| **S** · **M** · **L** · **F** | Skip the pump · sound · Host/Live · fullscreen |
| **Q** (or the dock's **QR**) | Show join QR: a full-screen join code on any screen; Q or Esc closes it. Display only: the game, the timer and the phones don't change |

## 3. Editing the content: `public/content/en.json`

Every word on the projector and phones comes from this file: `lobby`, `coldOpen`, `crew`, `prologue` (`lines`: today's
ride, one line per click on the prologue card), `ignition`,
`rules`, `dashboard`, `build` (the tracker: its title and one `{ step, label }` per question), `places` (the five route
dots), `personas`, `bolts` (the hidden costs), `stops` in order and `routes`. A persona stop has `place`, `spot`, `chapter` (the HUD's "Stop n of 6" name), `scene`, `persona`,
`note` (the persona's intro, for the presenter), `meta` (the card's label/value rows, Q1 and Q2), `factsNote` (the
same facts as sentences, in the presenter's notes), `summary` (the phones' one line under
the question), `steps`, and optionally `team` and `voices` (a three-voice stop), `sheet` (the spreadsheet),
`bridge` (the Takeaway + Lead card after the stop: `takeaway`, `byChoice` { A–D } for the room's choice, `next`, and
optionally `insight` / `highlight` and a presenter `note`), and for a team stop `teamName` (the card's header). Each
question option has `text`, `why` (its one-line trade-off at the reveal), `type`, `minutes`, `rupees`, an optional
`bolt` and an `outcome` (the presenter's notes at the reveal). Steps and hidden costs can carry a `note`
too; a hidden cost's `riders` are the riders whose bikes carry its marker (Q4's: all three; never the Tech4Good crew).
`storySoFar` is kept in the file but no longer shown: the header shows only "Stop n of 6 · Place".
Step types: `look`, `guess`, `question`, `dash`, `night` (rows of cases matched against the room's choices),
`system` (Your warning system), `closing`. Votes are stored by step id and option id, never by text, so wording can change freely;
don't rename ids during a session. `SCRIPT.md` follows this file scene by scene.

`config.insightOut.qrUrl` (optional, empty by default): when set, a small QR card ("Insight Out · Fill the form", the
"Join the ride" card's style) appears under the Insight Out line on Question 3's Takeaway + Lead card and beside the
sign-off, and the phones get a tappable link at the same two moments. Empty: nothing shows.

`npm run test:voting` is kept up to date with this flow; the other scripts in `tests/` were written for an earlier one.

## Project layout

```
public/
  index.html  vote.html  favicon.svg
  content/en.json       the route, settings and all text
  js/route.js           the route as one list of steps; shared by every page and the tests
  js/presenter.js       projector: flow, fuel, countdown, sound, Live/Host, the presenter's dock
  js/vote.js            phones
  js/ui.js              shared components: persona pill, bike, route bar, fuel, milestone, answers, QR
  js/icons.js           Material Symbols icons as inline SVG (no icon font, no CDN)
  css/base.css          design tokens from the Stitch export (colours, type, spacing, radii, motion)
  css/  fonts/  img/  vendor/qrcode.js
  img/scenes/           stop backdrops (see "Backdrops" below)
design/stitch/          the Google Stitch export (visual source of truth; reference only)
worker/index.js         Cloudflare Worker + Durable Object (no personal data)
tools/serve.mjs         offline Host-mode server
tools/lan.mjs           Live server supervisor: npm run lan (office Wi-Fi) and npm start (a server)
tests/shots.mjs  tests/run.mjs  tests/fallback.mjs
```

Design: the Google Stitch export in design/stitch/ is the visual source of truth. The projector is a
fixed 16:9 stage on Stitch's 1440×810 grid, scaled to the screen (1920×1080 on a 1080p projector).

Fonts (SIL Open Font License, bundled): Playfair, Poppins, Red Hat Mono. Icons: Material Symbols
(Apache 2.0), inlined as SVG. Riders and bikes are the Stitch SVG. Stop 1 shows one website, Hakki: hakki.photos forbids embedding, so the
game shows a full-page screenshot (img/showcase-hakki-full.jpg) that the presenter scrolls with the wheel or ↓ ↑.

Backdrops: drawn as layered SVG by `tools/backdrops.mjs` (sources in design/backdrops/) and rendered to
WebP in public/img/scenes/ with sharp: `npm run backdrops` (or `npm run backdrops -- forest` for one).
One per place (prologue, workbench, forest, village, pump, records, bridge, palace, at 1920×1080) and one
seamless 3840×1080 road panorama per leg (road-1 … road-4), each rendered as `<name>-far.webp` and
`<name>-near.webp` for parallax.
config.backdrops in en.json maps each to its file. The earlier Stitch images are in public/img/scenes/_old/.