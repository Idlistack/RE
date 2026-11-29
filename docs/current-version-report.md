# The Ride: current version report (v4-choices @ 3aca460)

A read-only audit of what exists today on the projector, the phones and the presenter's controls. Nothing in the code, the content or the settings was changed to produce it. Screenshots are in [`docs/screenshots/`](screenshots/).

**How the screenshots were made.** A separate local Live server (`wrangler dev` on port 8799, its state kept outside the repo) was driven by Playwright/Chromium: the projector at 1920×1080, six simulated phones at 390×844 (device scale 2), and a Host-mode projector. The votes were scripted so every kind of screen turns up: a shortcut at Q2, Q3 (after a tie), Q4 and Q5, so all four detours appear. Projector shots are JPEG (q85); phone shots are PNG. The QR code and short URL in the shots show the address in `public/lan.json` (see §1.2).

---

## 1. Version and setup

### 1.1 Git

| | |
|---|---|
| Branch | `v4-choices` (up to date with `origin/v4-choices`) |
| Last commit | `3aca460` "Fix presenter layout and website foreground", 2026-11-27 23:01 +0530, ajith4Tech |
| Tags | `v3-UI` is the only tag; HEAD is 9 commits after it (`git describe` → `v3-UI-9-g3aca460`). No tag on HEAD. |
| Other branches | `main`, `v2`, `fix/UI`, `backup/v2-before-coauthor-removal`, `backup/v4-choices-before-coauthor-removal` (remote: `origin/main`, `origin/v2`, `origin/v4-choices`) |
| `v4-choices` vs `main` | 20 commits ahead |
| Uncommitted changes | None before this audit. The audit adds only `docs/` (this report and the screenshots), which is untracked. |

### 1.2 How it runs, and the URLs

| Command | What it does |
|---|---|
| `npm run lan` | Office Wi-Fi Live mode: runs `wrangler dev --ip 0.0.0.0 --port 8787`, restarts it if it exits or stops answering `/api/state` (3 failed checks, 15 s apart), and every 10 s writes this laptop's Wi-Fi/Ethernet IP to `public/lan.json`. On this laptop it runs as the user service `the-ride` (it was active during the audit, on port 8787). |
| `npm run dev` | `wrangler dev` (Worker + Durable Object locally). Uses `ADMIN_PIN` from `.dev.vars`. |
| `npm run deploy` | `wrangler deploy` to Cloudflare. The PIN is a secret (`wrangler secret put ADMIN_PIN`). |
| `npm run host` | `tools/serve.mjs`: an offline static server (default port 4321, next free port if busy). `/api/state` returns `{hostOnly:true}`, so the projector stays in Host mode. |
| `npm test` | `tests/shots.mjs`, `run.mjs`, `fallback.mjs`. The README says these were written for the previous flow and have not been updated. |

| View | URL | Notes |
|---|---|---|
| Projector | `/` (`public/index.html`) | Add `?mode=host` to start in Host mode. On the office Wi-Fi it's opened at `http://localhost:8787/`. |
| Phones | `/v` (the Worker serves `/vote` → `public/vote.html`) | The QR code points to `config.publicUrl` + `/v` if that's set. If it isn't, and the projector is on a local address, it uses the `url` in `public/lan.json`; otherwise it uses `location.origin`. |
| Moderator | **No separate page.** The presenter's controls are a dock *on the projector itself* (bottom right). It appears when the mouse moves, and hides itself and the cursor after 3 s (6 s while a toast is showing). The comments in `route.js`/`engine.js` still say "moderator view", and the Worker still has moderator-era actions (`words`, `word`, `addWord`, `timer`) that v4 doesn't use. |

API (`worker/index.js`, one Durable Object `Game` named "main"): `GET /api/state`, `WS /api/ws?role=presenter|voter`, `POST /api/vote`, `POST /api/word`, `POST /api/admin` (PIN; actions `check`, `reset`, `set`, `timer`, `words`, `word`, `addWord`).

### 1.3 Tech stack and styling

- **No framework and no build step.** Plain ES modules in the browser: `public/js/presenter.js` (1,739 lines), `vote.js` (304), `route.js` (screen list), `engine.js` (clock/fuel/bolts), `ui.js` (components as HTML strings), `scenes.js` (backdrop palettes and the verge SVG), `icons.js` (Material Symbols as inline SVG paths), `profanity.js`.
- **Backend:** a Cloudflare Worker plus a Durable Object (`wrangler.toml`, compatibility date 2025-09-01, SQLite class `Game`). It stores no personal data: random voter IDs, tallies per step, a round ID.
- **Styling:** hand-written CSS. `css/base.css` has the design tokens (from a Google Stitch export), `css/presenter.css` (620 lines) and `css/vote.css` (69 lines). Persona colours come through `[data-p="…"]` → `--pc`, `--pc-bright`, `--pc-on`, `--pc-ink`.
- **Fonts (bundled, OFL):** Playfair (display, variable 300–900), Poppins 400/500/600/700 (UI), Red Hat Mono (variable; numbers, labels).
- **Projector stage:** a fixed 1440×810 grid scaled by `--scale = min(innerWidth/1440, innerHeight/810)`. At 1920×1080 the scale is **1.333**, so every CSS px is 1.333 screen px. Sizes below give the CSS value and the 1080p value.
- **Backdrops:** SVG sources in `design/backdrops/`, rendered by `tools/backdrops.mjs` (sharp) to `public/img/scenes/<name>-far.webp` and `-near.webp`. There are 8 scenes at 1920×1080 and 4 road panoramas at 3840×1080.
- **QR codes:** `public/vendor/qrcode.js` (qrcode-generator), drawn as SVG.
- **State:** the projector keeps everything in `localStorage["ride.state.v12"]`, so a reload resumes where it was. Phones keep `ride.voter` (a random 32-hex ID) and `ride.votes`.

### 1.4 Where the content lives, and its schema

All text is in **`public/content/en.json`** (815 lines). Any value that starts with `PLACEHOLDER` (or is empty) is never shown to the audience; the dock lists these values.

| Key | Fields |
|---|---|
| `title` | "The Ride" |
| `config` | `publicUrl` (""), `voteSeconds` 30, `thinkSeconds` 15, `extendSeconds` 15, `rideMs` 3000, `lowTurnout` 0.3, `backdrops` {scene → image base path} |
| `trip` | `idealArrival` "18:00", `baseFuel` 2000, `note` (presenter only) |
| `ui` | Every UI string: labels, `phone.*` strings, `types.*`, `minutes.*`, `long.*` and so on |
| `lobby` | `title`, `line`, `button`, `phone`, `hostLine` |
| `coldOpen` | `cards[]` {`persona`, `place`, `line` (presenter only), `hook`}, `line`, `title`, `from`, `to`, `note`, `lineYou`, `cue` |
| `crew` | `label` (unused), `title`, `line`, `facts[3]`, `closing`, `note` |
| `ignition` | `prompt`, `phone`, `note` |
| `rules` | `title` (with `{time}`), `lines[4]`, `note` |
| `places[]` | `id`, `name`, `km`, `region` (the five route dots) |
| `personas{}` | `name`, `role`, `badge` (compass/binoculars/hands/padlock/wrench), `color`, `bright`, `on`, `title` (e.g. "the researcher"), plus `short` for the crew |
| `bolts{}` | `label`, `persona`, `breaksAt` (stop id), `minutes`, `rupees`, `message` |
| `stops[]` | `id`, `place`, `spot`, `short`, `scene`, `theme` (unused on screen), `persona`, `sign` (the milestone on the pump ride only), `voice`, `sameCity`, `type` ("pump"), `skippable`, `arriveLine`, `arrival`, `gathering[]` {`persona`, `line`}, `chapter`, `handover`, `steps[]` |
| step `look` | `sites[]` {`id`, `title`, `url`, `image`, `page`, `builtBy`, `took`, `cost`, `embed`, `caption`, `icon`, `tone`}, `note` |
| step `guess` / `pulse` | `question`, `options[]` {`id`, `text`}, `note`, `reveal`, `revealSites`, `revealNote` (guess), `resultLine` (pulse) |
| step `question` | `question`, optional `context` (the lead-in line), `options[]` {`id`, `text`, `type` (smart / careful / over-cautious / shortcut), `minutes`, `rupees`, optional `bolt`, `outcome`} |
| step `takeaway` | `text` |
| step `card` | `title`, `text`, `rows[]` {`from`, `to`} (tokens) or `link` (Insight Out), `button`, `note` |
| step `dash` | `title` (unused), `prompt`, `line` and `lineNoBolts` (not rendered on screen; they appear only in `note`), `note` |
| step `ledger` | `title`, `subtitle`, `note` |
| step `routes` | `note` |
| step `closing` | `text`, `signoff`, `note`, `lines[]` |
| `routes` | `title`, `room`, `list[]` {`id`, `name`, `rule` (unused on screen), `line`}, `note` |

`SCRIPT.md` (the scene-by-scene script) is **out of date** compared with en.json: for example the Q1, Q2-D, Q4-A, Q5 wording, the farmers count, the bolt 4 messages and the outcome lines all differ. §3 below is taken from en.json, which is what the screens show.

---

## 2. The full flow, step by step

`route.js → buildScreens()` turns the content into **79 screens**. The dock's main button (or →, Space, Enter, PageDown, a clicker) always moves to the next screen; it skips a detour screen whose bolt isn't loose. "Transient" screens play by themselves (the ignition takes 2.6 s, each ride `rideMs` = 3 s). The "Button" column is the label the presenter sees for moving *into* that screen.

**Phase sent to the phones:** lobby → `idle`; a vote screen → `open` (or `closed` once locked); locked → `closed`; every other screen sends its beat name (`cold`, `listen`, `think`, `reveal` …).

| # | Screen key | Beat | Place / persona | Projector shows | Phones show | Presenter sees / can do | Moves on by (button label) |
|---|---|---|---|---|---|---|---|
| 1 | lobby | lobby | Bengaluru · crew | "Join the ride" card plus a big QR card with the short URL; "Players on board N" chip. Host mode: "The Ride" and a raised-hand card instead of the QR. Lone lead bike, milestone "0 KM Bengaluru" beside it, route with → separators. | "You're on board. Look up." / "Anonymous. No names, no sign-up." | Main button "Begin"; flag "Phones can't reach localhost…" if the QR resolves to localhost. | Begin |
| 2 | cold0 | cold | prologue | Four cards face down: "?" avatar, "???", place name, placeholder bars. | Look up. | Notes: the cold-open note. Flag "Sound is waiting: press any key once." if audio isn't unlocked. | Turn the first card |
| 3–6 | cold1–cold4 | cold | Meera, Lakshmi, Arif, Ravi | Card k flips over (1.2 s, with a thud sound); the others dim for 2.2 s. The back shows the avatar, name, role and hook. All four stay up. The next face-down card pulses. | Look up. | | Turn the next card |
| 7 | coldLine | cold | prologue | The four people in a row (avatar, name, role), "Four people. One road. 2,100 km.", then a larger "Your choices decide how they get there.", then a pill "Help us at every stop". | Look up. | | The last line |
| 8 | title | title | prologue | "THE RIDE" / "Bengaluru → Travancore Palace" | Look up. | | Show the title |
| 9 | crew | crew | prologue | "Tech4Good Community" / the crew line. (The fact tiles are hidden: all 3 facts are placeholders, so the `fact1–3` screens aren't built.) | Look up. | Notes: crew note. Placeholders button marks this screen. | Who's riding |
| 10 | crewClose | crewClose | prologue | The closing line on its own. | Look up. | | Closing line |
| 11 | ignite | ignite | prologue | "Ready to ride?" plus an idling rev meter. | "We're off. Listen to the story." | Notes: ignition note | Start the engine |
| 12 | fired | fired (transient, 2.6 s) | prologue | Same card; the rev meter pulses 3×, the lead bike shakes, the wheels spin, the road pans; synthesised engine rev. | "We're off. Listen to the story." | Main button disabled while it plays | Fire it up |
| 13 | rules | rules | prologue | "Ideal arrival: 6:00 PM." and four rule lines with icons. **From here on the dashboard on the lead bike shows** (clock face, arrival time, fuel bill). | "Ideal arrival: 6:00 PM. Every choice moves the clock." | Notes: rules note | The rules of the road |
| 14 | arrive-bengaluru | arrive | Bengaluru · crew | Place card "Bengaluru" / "Tech4Good workbench". Backdrop: workbench. | Look up. | | Arrive |
| 15 | listen-bengaluru | listen | crew | Crew pill, the voice line in quotes, and the Hakki website card (in the capture, the card is scaled to 0.725 and shows its reverse face). | "Listen to the crew." | | Meet the crew |
| 16 | look | look | crew | Crew pill, voice line, the Hakki card with a screenshot thumbnail. Clicking the card opens it. | "Look at the screen." | Notes: look note and a link to hakki.photos | Show the website |
| 17 | look-open | look | crew | The website in the foreground: a browser frame ("hakki.photos", "Scroll ↓") with the full-page screenshot, scrolled with the wheel or ↓/↑ (320 px a step). | "Look at the screen." | | Open the website |
| 18 | guess-vote | vote | crew | Left: the Hakki card. Right: the question, 4 options with live % bars, and a status row "● Voting open 00:30 · n / N voted". No side QR (the HUD join chip stays). | Question and 4 option buttons; clock in the header. | Pause, +15 s; A–D to set the room's pick | Ask who built them |
| 19 | guess-locked | locked | crew | Status "🔒 Votes locked · n / N voted"; bars frozen. | "Votes locked. Look up." (+ "Your pick: …") | Reopen voting | Lock votes (or the timer runs out) |
| 20 | guess-reveal | reveal | crew | The website card flips (800 ms) to its back; the top option is outlined; "It was built by a finance professional — using AI."; under the site card, "The room guessed **…** NN%". | "What do you think? Talk to the person next to you." | | Reveal who built them |
| 21 | q1-think | think | crew | Pill, question, options hidden (their space kept empty), side panel "Think it over 00:15" with a draining bar. **Opens voting by itself at 0.** | "Question 1 of 5", the question, "Think it over. Options coming." with an animated bar | Pause/resume, +15 s | Show the question |
| 22 | q1-vote | vote | crew | Options appear with live % bars; side panel "● Voting open 00:30", a 144 px (CSS) QR, "n / N voted". The HUD join chip is hidden. Ticks in the last 5 s. **Locks by itself at 0.** | Question + 4 buttons; clock top right (red under 6 s). After voting: "Your answer is in. Look up to see the room." | Pause, +15 s, V = lock now; low-turnout flag | Open voting |
| 23 | q1-locked | locked | crew | Panel "🔒 Votes locked 00:00 · n / N voted". On a tie or no votes: the tied options get dashed amber borders and "Tie: B · C. The presenter picks." | "Votes locked. Look up." (+ your pick) or the same without a pick | Reopen voting; A–D / a click picks; flag on a tie | Lock votes |
| 24 | q1-reveal | reveal | crew | Panel gone, options full width; the chosen one outlined, with a type tag (Smart/Careful/Over-cautious/Shortcut); big effect chips; the outcome line in the persona colour. The dashboard updates 700 ms later (hands sweep, numbers tween 1.2 s, floating chips 3 s); a bolt badge pops onto the persona's bike if one was planted. | "Room chose A: −30 min" / outcome line / "Your pick: …" | Blocked with a toast if there's no room choice (tie, or Host mode with no pick) | Reveal |
| 25 | t1 | takeaway | crew | Pill, kicker "TAKEAWAY", the takeaway text large. | The takeaway text + "Room chose A: −30 min" | | Takeaway |
| 26 | handover-bengaluru | handover | crew | Pill + "“Let's go where the problems are.”" | Look up. | | Point the way |
| 27 | ride-adilabadA | ride (3 s) | → Adilabad | "ON THE ROAD / Adilabad / 0 → 870 km" odometer counting up; the road-1 panorama pans; the milestone slides in; wheels spin. **No sound.** | "On the road to Adilabad." with an animated bar | | Ride to Adilabad |
| 28 | arrive-adilabadA | arrive | Adilabad · Meera | "Adilabad" / "Forest edge". Meera waits by the road (dashed tag, faded). | Look up. | | Arrive |
| 29 | listen-adilabadA | listen | Meera | Pill "Meera – the researcher", voice line in large serif quotes. | "Listen to Meera – the researcher." | | Meet Meera |
| 30–33 | q2-think/vote/locked/reveal | | Meera | As Q1, plus the italic lead-in "AI says three villages are at risk tonight." above "What do I do?" during think/vote/locked (it goes away on reveal). | As Q1. **The phone shows only "What do I do?" (no lead-in).** | | |
| 34 | t2 | takeaway | Meera | | | | Takeaway |
| 35 | handover-adilabadA | handover | Meera | Handover quote. Meera's bike moves into the convoy behind the lead (join animation, 900 ms). | "Meera – the researcher joins the ride." / "Look up." | | Meera joins |
| 36 | detour-bolt1 *(only if Q2 = A)* | detour | Village square | Card: pill "⬢ Loose bolt from Forest edge" (in Meera's colour), "DETOUR", the bolt message, chips "+1 hr 30 min" "+₹800". The convoy jolts, an orange DETOUR road sign swings in, a clunk-and-rattle sound plays, the bolt badge falls off Meera's bike, and the dashboard updates after 900 ms. | "Detour!" / "A loose bolt broke: +1 hr 30 min, +₹800" | | Detour |
| 37 | listen-adilabadB | listen | Lakshmi (same city: no ride, no arrive) | Pill "Lakshmi – the community worker", voice line. Backdrop cross-fades to the village. | "Listen to Lakshmi – the community worker." | | Meet Lakshmi |
| 38–41 | q3-think/vote/locked/reveal | | Lakshmi | As Q1. | As Q1 | | |
| 42 | t3 | takeaway | | | | | Takeaway |
| 43 | handover-adilabadB | handover | Lakshmi | | "Lakshmi – the community worker joins the ride." | | Lakshmi joins |
| 44 | ride-pump | ride (3 s) | → Petrol pump | "ON THE ROAD / Petrol pump" + a fuel icon (no km). HUD "ON THE ROAD TO NAGPUR · 1,050 KM". | "On the road." (the pump has no place) | "Skip the pump" button / S, offered from the screen before the pump ride *unless bolt 2 is loose* | Pull in to refuel |
| 45 | arrive-pump | arrive | Pump | "Petrol pump" / "Let's cool down the bikes." | Look up. | | Arrive |
| 46 | detour-bolt2 *(only if Q3 = B)* | detour | Pump | As the detour above (Lakshmi's colour). | Detour card | | Detour |
| 47 | dash | dash | Pump | Three read-outs: ARRIVAL (clock face, time, "N late/early"), FUEL BILL (₹), LOOSE BOLTS "broken / planted" "broke so far" (only shown if any bolt was planted), and the prompt. | "Look up: the fuel bill." | Notes: the "Look at the fuel bill…" lines to say aloud | Show the fuel bill |
| 48 | ride-nagpur | ride | → Nagpur | Odometer 870 → 1,050 km. | "On the road to Nagpur." | | Ride to Nagpur |
| 49 | arrive-nagpur | arrive | Nagpur · Arif | "Nagpur" / "Zero Mile · The records room" | Look up. | | Arrive |
| 50 | listen-nagpur | listen | Arif | | "Listen to Arif – the data lead." | | Meet Arif |
| 51–54 | q4-* | | Arif | As Q1 | As Q1 | | |
| 55 | tokens | card | Arif | The Q4 card stays (the room's answer outlined); the side panel becomes "Swap names for tokens" with three rows, where the tokens slide in one after another (500 ms apart), plus the explanation text. | Look up. | Notes: token note | Swap names for tokens |
| 56 | t4 | takeaway | Arif | | Takeaway + room choice | | Takeaway |
| 57 | insight | card | crew colour | A full card: "INSIGHT OUT", the title with "Insight Out" in a yellow highlight, and the text. The QR and link appear only once `link` is filled (it's a placeholder now). | "Look up." (plus an "Open the link" button once the link is filled) | Placeholders button marks this screen | Show Insight Out |
| 58 | handover-nagpur | handover | Arif | | "Arif – the data lead joins the ride." | | Arif joins |
| 59 | ride-jhansi | ride | → Jhansi | 1,050 → 1,650 km, road-3 | "On the road to Jhansi." | | Ride to Jhansi |
| 60 | arrive-jhansi | arrive | Jhansi · Ravi | "Jhansi" / "The broken bridge" | Look up. | | Arrive |
| 61 | detour-bolt3 *(only if Q4 = A)* | detour | Jhansi | Detour card (Arif's colour) | Detour card | | Detour |
| 62 | listen-jhansi | listen | Ravi | | "Listen to Ravi – the tech team." | | Meet Ravi |
| 63–66 | q5-* | | Ravi | As Q1 | As Q1 | | |
| 67 | t5 | takeaway | | | | | Takeaway |
| 68 | handover-jhansi | handover | Ravi | | "Ravi – the tech team joins the ride." | | Ravi joins |
| 69 | ride-palace | ride | → Travancore Palace | 1,650 → 2,100 km, road-4 | "On the road to Travancore Palace." | | Ride to Travancore Palace |
| 70 / 71 | detour-bolt4a / 4b *(only if Q5 = A / B)* | detour (on the road) | road-4 backdrop | Detour card (Ravi's colour); it breaks **on the road in, before arriving**. | Detour card | | Detour |
| 72 | arrive-palace | arrive | Palace | "Travancore Palace" / "Full convoy arrived"; the whole convoy rolls in from the left (1.4 s). | Look up. | | Arrive |
| 73 | gather-palace | gather | crew | Four traveller cards in the persona colours: "Meera – the researcher / “I read the data.”" and so on, rising one by one (0.3 s apart). | Look up. | | Gather the convoy |
| 74 | ledger | ledger | crew | "TRIP LEDGER · THIS ROOM'S RUN", the arrival time (large), "N late · Ideal 6:00 PM", FUEL BILL, LOOSE BOLTS "planted → broken", then one row per choice and per detour, with chips. | "Look up: the trip ledger." | Notes: ledger note | Open the trip ledger |
| 75 | routes | routes | crew | "Three routes" + a "This room: 8:15 PM · ₹4,700" key; a line chart (minutes vs ideal) across the 7 stops for Optimal (green), Shortcut (orange), Over-cautious (indigo) and This room (thick white), drawn in over 1.6 s; three route cards. | "Look up: the trip ledger." | Notes: routes note | Compare the routes |
| 76 | habit-vote | vote (pulse) | crew | The habit question, 4 options with live bars, side panel with the QR and clock. | Question + 4 buttons | | Open the pulse |
| 77 | habit-locked | locked | crew | Bars frozen + "The habit this room is taking home." (no option highlighted). | "Votes locked. Look up." | | Lock votes |
| 78 | closing | closing | crew | Four closing lines rising one by one (0.5 s apart); the last one larger, in teal. | The closing `text` (the long sentence) | Notes: full closing script | Close the ride |
| 79 | closing-signoff | signoff | crew | "See you on the next convoy." in teal | "See you on the next convoy." | Main button disabled ("The ride is over") | Sign off |

**Conditional screens:** the four detour screens (36, 46, 61, 70/71) appear only when their bolt is loose (the room chose the shortcut that plants it). The pump (44–47) can be skipped unless bolt 2 is loose. The crew `fact1–3` screens appear only once the facts are filled in. Back (← / PageUp / Backspace) passes over transient and skipped screens.

---

## 3. Story content, verbatim

Exactly as the screens print it. The projector wraps `voice` and `handover` text in “ ”. Persona labels are built as `Name – title` (with an en dash).

### 3.1 Lobby
- Title (Live): **Join the ride**
- Line (Live): **Scan to hop on. You'll help from your phone.**
- Title / line (Host mode): **The Ride** / **Answer with a show of hands at every stop.**
- HUD chip (Live): **Players on board** N · Host: **Host mode**
- Phone: **You're on board. Look up.** / **Anonymous. No names, no sign-up.**

### 3.2 Cold open
Card fronts: `?` avatar, **???**, then the place: **THE FOREST EDGE**, **THE VILLAGE SQUARE**, **THE RECORDS ROOM**, **THE BROKEN BRIDGE** (uppercase in CSS).

| Card | Name | Role | Hook (on screen) | Fuller line (presenter notes only) |
|---|---|---|---|---|
| 1 | Meera | Field researcher | Ten years of data. One question: where will the tiger strike next? | At the edge of a forest, a researcher has ten years of data and one urgent question. |
| 2 | Lakshmi | Community worker | 300 families. One warning. Before dark. | In a village square, a community worker has 300 families to reach before dark. |
| 3 | Arif | Data lead | Records that could save mothers, or expose them. | In a room full of files, a data lead guards records that could save lives, or expose them. |
| 4 | Ravi | One-person tech team | A tool farmers rely on. Nobody can fix it. | By a broken bridge, a tech worker is stuck with a tool nobody can fix. |

Next screen: the four names and roles, then **Four people. One road. 2,100 km.**, then **Your choices decide how they get there.**, then the pill **Help us at every stop**.

Moderator note: *Four cards, face down. Turn one at a time and let each hook land in silence; the fuller lines, to say aloud if you like: At the edge of a forest, a researcher has ten years of data and one urgent question. / In a village square, a community worker has 300 families to reach before dark. / In a room full of files, a data lead guards records that could save lives, or expose them. / By a broken bridge, a tech worker is stuck with a tool nobody can fix. Then the last line under the cards. The engine idles underneath; mute it from Sound if the room is loud.*

### 3.3 Title, who's riding, ignition
- Title: **THE RIDE** / **Bengaluru → Travancore Palace**
- Crew: **Tech4Good Community** / **A community that helps nonprofits and social enterprises build, adopt, and maintain sustainable technology** (no final full stop in the content)
- Facts 1–3: `PLACEHOLDER: first/second/third fact about Tech4Good Community` (not shown)
- Closing line: **But we can't make this ride alone. We'll need you, and the people we meet on the road.**
- Crew note: *About 60 seconds. Say who Tech4Good is in one breath, then the three facts, then the closing line.*
- Ignition: **Ready to ride?** · Phone: **We're off. Listen to the story.** · Note: *Ask the room if they're ready, then fire it up.*

### 3.4 Rules of the road
- **Ideal arrival: 6:00 PM.**
- (clock icon) **Every choice moves the clock.**
- (fuel icon) **Too cautious costs time and fuel now.**
- (nut icon) **Shortcuts save time now, and leave a loose bolt that breaks later.**
- (flag icon, in teal) **The first step rarely costs you. The choices after it do.**
- Phone: **Ideal arrival: 6:00 PM. Every choice moves the clock.**
- Note: *One screen, short. Point at the clock and fuel bill on the lead motorcycle: they stay on screen all the way.*

### 3.5 HUD chapter lines (top left, uppercase)
- Prologue: **PROLOGUE · BENGALURU → TRAVANCORE PALACE · 2,100 KM**
- Stops: **CHAPTER 1 OF 5 · THE WORKBENCH**, **CHAPTER 2 OF 5 · THE FOREST EDGE**, **CHAPTER 2 OF 5 · THE VILLAGE SQUARE**, **CHAPTER 3 OF 5 · THE RECORDS ROOM**, **CHAPTER 4 OF 5 · THE BROKEN BRIDGE**, **CHAPTER 5 OF 5 · THE GATHERING**
- Rides and pump: **ON THE ROAD TO ADILABAD · 870 KM**, **ON THE ROAD TO NAGPUR · 1,050 KM** (the pump ride, the pump and the Nagpur ride), **ON THE ROAD TO JHANSI · 1,650 KM**, **ON THE ROAD TO TRAVANCORE PALACE · 2,100 KM**
- Ride card: **ON THE ROAD** / destination / odometer; arrive cards: place / spot (pump: **Let's cool down the bikes.**; palace: **Full convoy arrived**)
- Milestones: **0 KM Bengaluru**, **870 KM Adilabad**, **870 KM Village square**, **PETROL PUMP** (fuel icon), **1,050 KM Nagpur**, **1,650 KM Jhansi**, **2,100 KM Travancore Palace**

### 3.6 Stop 1: Bengaluru · Tech4Good workbench · The Tech4Good crew
- Voice: **“Before we set off, someone shared a website with us. It made us stop and look twice.”**
- Website card: **Hakki** · caption **Photos → website** · domain **hakki.photos** · foreground bar **hakki.photos** / **Scroll ↓**
- Look note: *Click the website (or press →) to bring it up full screen. Scroll with the mouse wheel or ↓ ↑. Then ask who built it.*
- Back of the card on reveal: **Built by / Took / Cost** are all placeholders, so only the icon, **Photos → website** and **hakki.photos** show.
- **Guess: Who do you think built Hakki?**
  - A. A bird photographer who knows some coding
  - B. A freelance designer using AI
  - C. A small web development team
  - D. A finance professional
  - Reveal: **It was built by a finance professional — using AI.** and **The room guessed** *option* NN%
  - Note: *A quick guess, not a question. Lock it, then reveal who built them.*
- **Q1: If We have an idea and AI to build it. Where do we start?**

| | Option | Type | Chips (from the numbers) | Outcome line (text) | Phone phrase |
|---|---|---|---|---|---|
| A | Build a rough version this weekend | smart | −30 min | Smart · −30 min | −30 min |
| B | Define the one problem it solves | careful | +15 min | Careful · +15 min | +15 min |
| C | Check if a tool already exists | careful | +15 min | Careful · +15 min | +15 min |
| D | Plan every feature first | over-cautious | +1 hr · +₹500 | Over-cautious · +1 hr · +₹500 | +1 hr, +₹500 |

- Takeaway: **AI makes trying things cheap. Knowing which problem you're trying to solve keeps it useful.**
- Handover: **“Let's go where the problems are.”**

### 3.7 Stop 2a: Adilabad · Forest edge · Meera – the researcher
- Voice: **“I have ten years of camera-trap photos and notes on cattle lost to tigers. I want to know where the next attack is likely, before it happens.”**
- Lead-in (projector only): *AI says three villages are at risk tonight.*
- **Q2: What do I do?**

| | Option | Type | Chips | Outcome line | Bolt |
|---|---|---|---|---|---|
| A | Alert all three now | shortcut | −30 min · Bolt planted | Shortcut · −30 min · Bolt 1 | bolt1 |
| B | Ask rangers which villages the data missed | smart | +15 min · +₹150 | Smart · +15 min · +₹150 | |
| C | Cross-check with the forest guards' map | careful | +30 min · +₹200 | Careful · +30 min · +₹200 | |
| D | Wait for an expert to verify | over-cautious | +1 hr · +₹500 | Over-cautious · +1 hr · +₹500 | |

- Takeaway: **AI only sees the data that reached it. Silence in the data can mean missing signal, not safety. Fast pattern-spotting plus people who know the ground is the winning pair.**
- Handover: **“Even if the warning is right, it's useless if it doesn't reach people. Lakshmi knows how.”**
- **Detour, bolt 1** (at the Village square): pill **Loose bolt from Forest edge** · **DETOUR** · **The three villages simply had mobile signal. The real hotspot had no reports.** · **+1 hr 30 min** **+₹800** · ledger label *Alerted all three villages*

### 3.8 Stop 2b: Adilabad · Village square · Lakshmi – the community worker
- Voice: **“When a warning comes, I have to reach 300 families. Half have basic phones, many can't read, and the signal drops after dark.”**
- **Q3: 300 families, before dark. Basic phones, many can't read. How do I warn them?**

| | Option | Type | Chips | Outcome line | Bolt |
|---|---|---|---|---|---|
| A | An automated voice call in the local language | smart | −15 min · +₹150 | Smart · −15 min · +₹150 | |
| B | A text to all 300 numbers | shortcut | −30 min · Bolt planted | Shortcut · −30 min · Bolt 2 | bolt2 |
| C | Through the village heads | careful | +30 min · +₹200 | Careful · +30 min · +₹200 | |
| D | Volunteers door to door | over-cautious | +1 hr 30 min · +₹600 | Over-cautious · +1 hr 30 · +₹600 | |

- Takeaway: **Accessibility is language, literacy, devices and signal. Technology works best when it bends to people's lives.**
- Handover: **“To reach families, I keep names, phone numbers and addresses. Arif deals with that every day.”**
- **Detour, bolt 2** (at the Petrol pump): **Loose bolt from Village square** · **DETOUR** · **Many couldn't read the text, and the rest got it after dark.** · **+1 hr** **+₹700** · ledger *Texted all 300 numbers*

### 3.9 Petrol pump
- Arrive: **Petrol pump** / **Let's cool down the bikes.**
- Read-outs: **ARRIVAL** time / "N late" (or "N early", "On time"); **FUEL BILL** ₹; **LOOSE BOLTS** *broken / planted* **broke so far** (only when a bolt was planted)
- Prompt: **How are we doing? Which choice is costing us the most?**
- Not on screen (content only): title "On the road to Nagpur"; line "Look at the fuel bill. The shortcuts felt free when we took them. This is where they start costing."; lineNoBolts "Look at the fuel bill. No shortcuts so far, so nothing has come loose."
- Note: *A pause to reflect, no vote. Say it: “Look at the fuel bill. The shortcuts felt free when we took them. This is where they start costing.” (or, with no shortcuts: “Look at the fuel bill. No shortcuts so far, so nothing has come loose.”). Then ask which choice is costing the most, and whether any loose bolts were worth it.*
- Phone: **Look up: the fuel bill.**

### 3.10 Stop 3: Nagpur · Zero Mile · The records room · Arif – the data lead
- Voice: **“We have records for 40 clinics. AI could spot which mothers are at risk before it's too late. But every record has a name, a phone number and a diagnosis.”**
- **Q4: AI could find mothers at risk in 12,000 records. What do I let it see?**

| | Option | Type | Chips (numbers) | Outcome line (text) | Bolt |
|---|---|---|---|---|---|
| A | Full records, names and numbers removed | shortcut | −30 min · Bolt planted | Shortcut · −30 min · Bolt 3 | bolt3 |
| B | Only age group and risk factors, coded | careful | +30 min · +₹200 | **Careful · +45 min · +₹200** | |
| C | Full records, on our own offline machine | careful | +30 min · +₹200 | **Careful · +30 min · +₹700** | |
| D | Keep AI out; nurses flag by hand | over-cautious | +1 hr · +₹500 | Over-cautious · +1 hr · +₹500 | |

- Token card: **Swap names for tokens** · Lakshmi → PERSON_001 · Adilabad → LOCATION_001 · ID 1023 → PATIENT_001 · **AI works with the tokens. The key that links them back stays with you. It lowers the risk, it doesn't erase it.** · Note: *Tokenised is not the same as anonymous. Whoever holds the key can link it back.*
- Takeaway: **Removing names isn't enough. Share only what the question needs, and guard what can lead back to a person.**
- Insight Out: **INSIGHT OUT** · **Insight Out by Tech4Good** · **Through Insight Out, we explore AI’s data privacy, security, and infrastructure questions with social-impact orgs.** · link `PLACEHOLDER: Insight Out link` · Note: *Point people to Insight Out if they want to take these questions further.*
- Handover: **“Whatever we set up, someone has to keep it running. Ravi knows what happens when nobody does.”**
- **Detour, bolt 3** (at Jhansi): **Loose bolt from Zero Mile · The records room** · **DETOUR** · **Age, village and pregnancy were enough. One mother was recognised.** · **+1 hr 30 min** **+₹700** · ledger *Shared full records with names removed*

### 3.11 Stop 4: Jhansi · The broken bridge · Ravi – the tech team
- Voice: **“Students built our crop-price app, graduated, and left it broken. Now 500 farmers rely on me to fix what was left behind”** (no full stop in the content)
- **Q5: Say I fix it, where should the app live?**

| | Option | Type | Chips | Outcome line (text) | Bolt |
|---|---|---|---|---|---|
| A | Hand it to a vendor to host and run | shortcut | −30 min · Bolt planted | Shortcut · −30 min · Bolt 4a | bolt4a |
| B | Free hosting; it costs nothing | shortcut | −30 min · Bolt planted | Shortcut · −30 min · Bolt 4b | bolt4b |
| C | Managed hosting, under our own account | smart | +15 min · +₹150 | Smart · +15 min · +₹150 | |
| D | Self-hosted on our own server; full control | careful | +30 min · +₹200 | **Careful · +30 min · +₹1000** | |

- Takeaway: **Building is a moment. Keeping it alive is a habit.**
- Handover: **“Let's ride. Everyone's waiting.”**
- **Detour, bolt 4a** (on the road to the Palace): **Loose bolt from The broken bridge** · **DETOUR** · **The vendor contract ran out—and nobody else had the keys.** · **+45 min** **+₹500** · ledger *Handed hosting to a vendor*
- **Detour, bolt 4b**: same pill · **The free tier hit its limit—and nobody else had the keys.** · **+45 min** **+₹500** · ledger *Used free hosting*

### 3.12 Travancore Palace · The gathering
- Arrive: **Travancore Palace** / **Full convoy arrived**
- Gathering cards: **Meera – the researcher** “I read the data.” · **Lakshmi – the community worker** “I reach the people.” · **Arif – the data lead** “I protect their trust.” · **Ravi – the tech team** “I keep the tech running.”
- **Trip ledger:** **TRIP LEDGER · THIS ROOM'S RUN** · *time* · *"2 hr 15 min late · Ideal 6:00 PM"* · **FUEL BILL** ₹ · **LOOSE BOLTS** *n → n* **planted → broken** · rows: *short stop name* | *letter + option text* | chips; detour rows: **⬢ Detour** | *bolt label* | chips. Note: *Read out the arrival time and the fuel bill, then the bolts.*
- **Three routes:** **Three routes** · key **This room: 8:15 PM · ₹4,700** · chart axis **6:00 PM** and stop labels **Bengaluru, Forest edge, Village, Pump, Nagpur, Jhansi, Palace** · end labels with times and **This room** *time* · cards:
  - **Optimal** · 6:15 PM · ₹2,650 · No loose bolts
  - **Shortcut** · 8:15 PM · ₹4,700 · 4 bolts · **Shortcuts saved 2 hours along the way and cost 4 hours 45 minutes later.**
  - **Over-cautious** · 11:00 PM · ₹4,300 · No loose bolts · **Never at risk, and never on time.**
  - Note: *The room's own route is the bright line.*
- **Habit pulse: Looking at the optimal route, which ONE habit does your team want to bring into its work?**
  - A. Choosing clear, real problems before building
  - B. Checking ground reality and keeping tools accessible
  - C. Protecting people's information and earning trust
  - D. Keeping tools documented, shared and easy to maintain
  - Result line (on lock): **The habit this room is taking home.**
- **Closing (projector):** No single formula. / Move fast where it's simple. Pause where it matters. / Smart tools, human judgement, steady upkeep. / **Nobody gets here alone.**
- Closing (phone): **No single formula: move fast where it's simple, pause where it matters, don't play it too safe.**
- Closing note: *Talk it through, one phrase at a time. The full version: We left Bengaluru and arrived at Travancore Palace. The ride shows there's no single formula. Sometimes moving fast and simple wins. Sometimes a short pause to check the ground, protect someone's information or write a few notes saves hours and rupees later. And playing it too safe costs you too. The best route pairs smart tools with human judgement, care and steady upkeep, and we travel it better together. Nobody gets here alone.*
- **Sign-off:** **See you on the next convoy.**

### 3.13 Items asked for that don't exist in this version
- **"Story so far" lines:** none. No screen recaps earlier stops, except the trip ledger at the end.
- **"That night" panel:** none.
- **Broken bridge:** this is the Jhansi stop (scene `bridge`, spot "The broken bridge"). There's no separate broken-bridge event.
- **Lead-ins:** only Q2 has one (`context`).

### 3.14 Phone strings (`ui.phone`)
Connecting… · Reconnecting… · On board · "We can't reach the ride right now. Check your Wi-Fi or mobile data, then reload this page." (string defined; the actual error card says **We can't reach the ride** / **Check your Wi-Fi or mobile data, then reload this page.**) · Anonymous. No names, no sign-up. · Look up. · Look at the screen. · Listen to {name}. · Think it over. Options coming. · Your answer is in. Look up to see the room. · Votes locked. Look up. · Voting closed before your answer arrived. · That didn't go through. Check your connection and tap again. · What do you think? Talk to the person next to you. · {name} joins the ride. · On the road to {place}. · Open the link · The Ride · Tech4Good · {km} / {total} km · Your pick: {answer} · Room chose {id}: {effects} · Detour! · A loose bolt broke: {effects} · Ideal arrival: {time}. Every choice moves the clock. · Look up: the trip ledger. · Look up: the fuel bill. · Question {n} of {total} · (pick-three strings: Pick {n}. / {k} of {n} picked / Send my three / Sending… — not used by any v4 step)

### 3.15 Presenter-only strings (dock)
Toasts and flags: "Tie between B and C. Pick the room's answer: click it or press its letter." · "Pick the room's answer first: click it or press its letter." · "Low turnout. Ask the room to join." · "Phones can't reach localhost. Open the projector from this computer's Wi-Fi address instead." · "Sound is waiting: press any key once." · "Click the room's answer on the screen (or A–D)." · "Tie: B · C. Click the room's answer (or press its letter)." · "No votes yet. Click the room's answer (or press its letter)." · "Lost the live server for 5 seconds. Switched to Host mode; answers so far are kept." · "The live server is back. Press Return to Live." · "Back to Live. Phones rejoin on the current step." · "Live voting on: {url}" · "Host mode: enter the room's answers by hand." · "Can't reach the live server. Staying in Host mode." · "Ride reset. Ready in the lobby." · "Sound on/off" · PIN dialog "Go live / Enter the presenter PIN. / That PIN didn't match. Try again." · confirm "Reset the ride? This clears every answer on the server and returns to the lobby."

---

## 4. Game rules as implemented

### 4.1 Clock, fuel and bolts (`engine.js`)
- **Start:** the arrival clock reads **6:00 PM** (`trip.idealArrival` "18:00"), the fuel bill **₹2,000** (`trip.baseFuel`), and there are no bolts. The dashboard appears from the rules screen on.
- **Per option:** at each question's **reveal**, the room's option adds its `minutes` (which can be negative) and its `rupees`. If it has a `bolt`, that bolt becomes **loose** (planted).
- **Hidden costs (bolts):** a loose bolt breaks on the **detour screen** of the stop named in its `breaksAt` (bolt 1 at the village square, bolt 2 at the pump, bolt 3 at Jhansi, bolt 4a/4b on the road into the palace) and adds its own minutes and rupees there.
- **How costs show:** while voting, options show no cost or type. At the reveal, the chosen option gets a type tag, big chips (green "−30 min" for time saved, amber "+15 min" for time added, orange-red "+₹150" for rupees, orange-red "⬢ Bolt planted"), and the outcome line. An orange nut badge then wobbles on the bike of the persona whose stop planted it, until it breaks (it falls off on the detour screen).
- **Nothing is stored.** The trip at screen *i* is recomputed from the room's choice at every reveal up to *i*, so going back and forth stays consistent.
- **Arrival can be early:** the clock can go below 6:00 PM (5:00 PM after Q1-A and Q2-A). The dashboard time is green when on time or early, amber when late.
- **Running late darkens the scene:** `--late = clamp(minutes/240, 0, 1)` lowers backdrop brightness (×0.96 − late×0.24) and adds a navy multiply layer (opacity late×0.3).

### 4.2 How the room's choice is decided
- **Live:** the option with the most votes. On a **tie, or with no votes**, there is no choice, and the reveal refuses to advance (toast) until the presenter clicks an option or presses A–D. A presenter pick always overrides the votes.
- **Host mode:** the presenter clicks the room's answer (or presses A–D / 1–9; 0 clears it). The reveal is blocked until there's a pick. A vote with no presenter pick counts as 100% for the picked option.
- The **guess** and the **pulse** don't move the clock. The guess highlights the top option at the reveal (the first one on a tie). The pulse has no reveal step and no highlight.

### 4.3 The three routes (worked out from the options, never typed in)
- **Optimal:** at each question, the option with the fewest minutes *including its bolt's later cost*, then the fewest rupees, then no bolt.
- **Shortcut:** the shortcut option where there is one; otherwise smart, then careful.
- **Over-cautious:** the over-cautious option where there is one; otherwise careful, then smart.

Values the engine produces now:

| Route | Picks Q1–Q5 | Arrival | Fuel | Bolts planted / broken | Saved / cost later |
|---|---|---|---|---|---|
| Optimal | A, B, A, B, C | **6:15 PM** (+15 min) | **₹2,650** | 0 / 0 | – |
| Shortcut | A, A, B, A, A | **8:15 PM** (+2 h 15) | **₹4,700** | 4 / 4 | saved 2 hours, cost 4 hours 45 minutes |
| Over-cautious | D, D, D, D, D | **11:00 PM** (+5 h) | **₹4,300** | 0 / 0 | – |

True cost per option (own + bolt): Q2-A +60 min/₹800 · Q3-B +30/₹700 · Q4-A +60/₹700 · Q5-A/B +15/₹500. Q4 B and C have identical numbers (+30, ₹200); Optimal takes B because it's listed first. At Q5, Optimal takes C (+15, ₹150) over A/B (+15, ₹500). Q5 has no over-cautious option, so Over-cautious takes D (careful). Q1 has no shortcut, so Shortcut takes A (smart). The audit run (A, A, B-after-tie, A, B) ended at **8:15 PM, ₹4,700, 4 → 4 bolts**, the same as the Shortcut route, but it isn't flagged as matching, because Q5 B ≠ A (see §8).

### 4.4 Voting
- **Think time:** 15 s (`thinkSeconds`) on questions only. The options are hidden on the projector and the phones say "Think it over. Options coming." When it reaches 0, **voting opens by itself**. The presenter can skip ahead (→), pause (P), or add 15 s (+).
- **Vote time:** 30 s (`voteSeconds`). It starts when the vote screen is entered going forward. The guess and the pulse go straight to voting, with no think time. When it reaches 0, **votes lock by itself**. Ticks play in the last 5 s. P pauses, + adds 15 s, V locks now. On a locked screen, V or "Reopen voting" reopens for 15 s (`extendSeconds`).
- **The projector is the clock.** Each change is sent to the Worker (`set` with `remainingMs`, `duration`, `paused`, `locked`). Phones hear when the countdown starts, pauses, locks or jumps more than 1.5 s, and count down locally.
- **What the room sees while waiting:** the projector shows live % bars per option (the bar fills, the % updates; tallies come in at most every 250 ms), mm:ss and a draining bar for think, mm:ss for voting, "n / N voted" (N = phones connected now), and the QR in the side panel. The phones show the countdown in the header; after voting, "Your answer is in. Look up to see the room." The live tally is sent to phones but not shown.
- **One vote per phone per step:** a random voter ID in localStorage, stored server-side as `v:{round}:{slot}:{voter}`. A repeat vote returns the first answer. A vote that arrives after locking gets 409, and the phone shows "Voting closed before your answer arrived."
- **Low turnout:** if under 30% of connected phones have voted 10 s after opening, the dock shows the flag "Low turnout. Ask the room to join." (presenter only).
- **Live → Host fallback:** if the projector hears nothing from the Worker for 5 s, it switches to Host mode and keeps its place and answers. It goes back to Live by itself if the drop wasn't the presenter's choice; otherwise the dock offers "Return to Live".

---

## 5. Projector UI, in detail

### 5.1 Fixed zones at 1920×1080 (measured)

| Zone | Box (x, y, w, h) at 1080p | CSS | Contents |
|---|---|---|---|
| HUD | 0, 0, 1920, 96 (107 in the lobby) | min-height 72, padding 16/48/8 | Left: chapter line (Red Hat Mono 500 14px → 18.7px, uppercase, letter-spacing 1px, persona bright colour) or, in the lobby, a "Tech4Good" pill. Right: "● On board N" chip (Poppins 600 14px; N in mono) or "● Host mode", plus the join chip (white, 40×40 CSS QR → 53 px, "Join the ride" label-sm, URL mono-md). Background: a gradient from rgba(16,14,11,.5) to transparent. |
| Main (card area) | 0, 96 → 728 (≈632 px tall) | padding 16/48 | One stage card at a time, centred vertically. Full-width cards run x = 64 → 1856 (1792 px). |
| Lane (convoy) | 0, 728, 1920, 197 | 148 CSS | Verge strip (scene-coloured SVG, 120 CSS tall), riders, milestone sign (right, x ≈ 1734), DETOUR sign. |
| Road strip | 0, 925, 1920, 75 | 56 CSS | Asphalt gradient with a dashed yellow centre line (rgba(251,216,140,.55), 22 px dash / 22 px gap). |
| Footer route | 0, 1000, 1920, 80 | min-height 60, bg rgba(22,19,16,.95) | Five place names. Passed: ✓ teal #2DD4BF. Current: a pill in the persona colour with the persona icon (a flag at the palace). Future: grey #BDC9C6. Separators "──" (lobby "→"). Poppins 600 14px → 18.7px. |
| Dock (presenter) | fixed, bottom right, 16 px inset | | See §7. Shown on the same screen the audience sees. |

**The lead bike's dashboard** (from the rules screen on): a pill next to the "Tech4Good" name tag, ≈266×45 px. It holds a clock face (26 CSS px; hands in #1E1B18 with the minute hand in #C2410C), the time (Red Hat Mono 600 14px → 18.7px; green #4ADE80 when on time or early, amber #FBBF24 when late), a divider, a fuel icon (#FBBF24) and ₹ (#E9E1DC). **It has no text labels.** On a change it scales to 1.12 (700 ms) and change chips float above it for 3 s.

**Riders:** 192×~209 px (lead) and 176 px wide (others), 200 CSS px apart, the lead at the front (right). Each has a name tag pill in the persona colour. A waiting persona has a dashed outlined tag, opacity .7, and is raised 10 px. The headlight beam is on the lead bike only.

### 5.2 Shared styles
- **Stage card:** background rgba(30,27,24,.9) (prologue .78, coldcards .72, arrive .78, ride .8, rules .82), border 1px #3E4947, radius 24 CSS (32 px), padding 32 CSS (43 px), backdrop blur 8px, shadow `0 0 0 1px rgb(0 0 0/.2), 0 24px 140px 56px rgb(12 10 8/.42)`. It's laid out on a 12-column grid with a 32 px gap: main column 8 + side panel 4, or full width. If a card is taller than the space, it's scaled down to as little as 0.7 (`fitCard`). Measured: listen-bengaluru 0.725, look 0.792, ledger 0.824.
- **Type scale (CSS → 1080p):** display-lg Playfair 700 56/64 → 75 px; display-md 700 44 → 59; headline-lg Playfair 600 36/44 → 48; headline-md Poppins 600 26/34 → 35; body-lg 18/28 → 24; body-md 15/22 → 20; label-lg Poppins 600 14/20 → 18.7; label-sm 500 12/16 → 16; mono-lg Red Hat Mono 600 24 → 32; mono-md 500 14 → 18.7.
- **Dark palette:** surface #161310; containers #221F1C / #2D2926 / #383431; text #E9E1DC; text variant #BDC9C6; outline #889391; outline variant #3E4947.
- **Personas (base / bright):** crew #0F766E / #2DD4BF; Meera #15803D / #4ADE80; Lakshmi #D97706 / #FBBF24 (dark text #161310 on top); Arif #4338CA / #818CF8; Ravi #C2410C / #FB923C.
- **Effect chips:** Red Hat Mono 600 14/22 (big: 20/30 → 26.7 px), pill radius, 1px border. Saved #4ADE80; added #FBBF24; rupees and bolt #FB8A5A, on a 14% tint over rgba(16,14,11,.9).
- **Type tags:** label-sm on #383431. smart #4ADE80, careful #80D5CB, over-cautious #A5B4FC, shortcut #FB8A5A.
- **Options:** padding 16 CSS, radius 16, background #221F1C, border 1px #3E4947. Letter key mono #889391, text body-md #E9E1DC, % mono-md #BDC9C6, bar 8px tall (#383431 track, #889391 fill). The top option gets a 2px border in the persona bright colour, a bright bar and bold text. Tied options get a 2px dashed #FBBF24 border. The grid is 2 columns, 8 CSS gap.
- **Side panel box:** max-width 320 CSS (427 px), padding 16, radius 24, background #221F1C, border #3E4947. QR box 144 CSS (192 px) on white with radius 16. Meter 8px tall.

### 5.3 Backdrops and layering
Inside `#backdrop`, back to front: **far layer** (blur 1px) → **sun glow** (560 px radial, `mix-blend-mode: screen`, opacity .8) → **near layer** → **haze band** (y 330–580 CSS, screen) → **persona tint** (`--pc` at 12%, soft-light) → **dusk** (#0B1030 multiply, opacity late×0.3) → **vignette** (radial, rgba(10,8,6,.38) at the edge). On the whole stack: `filter: saturate(.8) contrast(.92) brightness(.96 − late×.24)`, transitioned over 1.6 s. Images are drawn at 1600×900 CSS, offset −80/−45 for parallax: the far layer shifts by `--par×−0.015px` and the near by `×−0.05px`, where `--par` is the convoy length. A new scene cross-fades over 900 ms and settles in from the right (12 px far, 40 px near). On rides the panorama pans (near 10 s and far 34 s per 3200 px), the verge scrolls (3 s per 1440 px) and the centre dashes run (0.08 s per 44 px).

| Screen | Scene (time of day) |
|---|---|
| Lobby | workbench (morning) |
| Cold open → rules | prologue (dawn, a few stars) |
| Bengaluru stop | workbench |
| Ride to Adilabad | road-1 panorama (morning) |
| Forest edge | forest (late morning) |
| Village square | village (afternoon) |
| Ride to pump, pump ride/arrive/dash, ride to Nagpur | road-2 for the rides (afternoon); pump scene at the pump (late afternoon) |
| Nagpur | records (golden hour) |
| Ride to Jhansi | road-3 (golden hour into dusk) |
| Jhansi | bridge (dusk) |
| Ride to palace, bolt 4 detours | road-4 (dusk into evening) |
| Palace screens | palace (evening, stars, lamp posts) |

### 5.4 Each screen type

Screenshots are in `screenshots/projector/` (file numbers in brackets).

**Lobby** [01, Host 90]. The left card (x 64–1244, y 297–537): "Join the ride" display-lg (75 px) and the line headline-md (35 px). The right QR card is white (x 1425–1856, y 220–613) with a 208 CSS (277 px) QR and the URL in mono-lg. HUD: "Players on board 6" in a large chip (teal count, counting up). The lone lead bike sits at the left with the "0 KM Bengaluru" milestone beside it. The footer route uses → separators and a dot on Bengaluru. No dashboard. *What the audience can tell:* scan to join and the player count. Nothing says what the game is.

**Cold open** [02–06]. A full-width card (y 159–666) holds four cards (min-height 330 CSS → 440 px) in a 4-column grid. Front: gradient #2D2926 → #100E0B, "?" dashed avatar 72 px, "???" in Playfair 30 (letter-spaced 4 px, #889391), the place in label-sm caps, three grey bars. Back: #221F1C with a 1.5px border in the persona bright colour, the persona-coloured avatar with its icon (eye/people/lock/wrench), the name in Playfair 700 30 → 40 px, the role in plain Poppins (the `cc-tag` class has **no style rule**), and the hook in Playfair 600 24/32 → 32 px, colour #FFF8EC. Animation: lift and scale 1.14 (1.5 s), flip rotateY (1.2 s, overshoot), glow (2 s), hook blur-in (0.9 s after 0.7 s); the other cards dim to 35% for 2.2 s; the next card pulses (2.2 s). Sound: flip. *The audience can tell:* who the four people are and their hooks.

**Cold line** [07]. A centred card (x 267–1654): four avatars (72 CSS), names and roles rise 180 ms apart; "Four people. One road. 2,100 km." in Playfair 700 40 → 53 px (at 0.9 s); "Your choices decide how they get there." in Playfair 800 52 → 69 px with a glow (at 1.9 s); a cue pill (at 2.9 s).

**Prologue cards** [08–12]. One centred card (max 1040 CSS → 1387 px). Title display-lg, line headline-md (or Playfair 36 → 48 px when there's no title). Ignite has a rev meter (360×12 CSS) that idles; "fired" pulses it 3× and the bike shakes. Sound on fired: a 2.6 s synthesised engine rev.

**Rules** [13]. A card at x 293–1626, y 195–630. Title display-md (59 px); four lines in Poppins 500 26 → 35 px, each with a 32 CSS icon in #FBBF24 (the nut in #FB8A5A); the last line is 600 weight in teal #2DD4BF. The lines rise 380 ms apart. The dashboard appears on the lead bike from here on.

**Arrive** [14, 31, 51, 55, 67, 79]. A centred card 1013×229 px: the place in display-lg, the spot in headline-md muted. On the palace arrival the convoy rolls in from the left (1.4 s).

**Listen / viewpoint** [15, 32, 41, 56, 69]. A centred card (max 1040 CSS): the persona pill (label-lg in the persona colour) and the voice in Playfair 600 30/40 → 40 px. The persona's bike waits at the back of the convoy with a dashed tag. At Bengaluru the card also contains the website and is scaled to 0.725.

**Persona card:** there is no separate persona card. The persona shows as the **pill** at the top left of every stop card ("Meera – the researcher"), the name tag on their bike, and the route pill and chapter colour.

**Question: think** [23, 33, 42, 57, 70]. A full-width card (y 173–650). Pill → (italic lead-in, Q2 only; body-lg #BDC9C6) → question headline-lg (48 px) → options hidden (`visibility:hidden`, space kept, so a large empty area shows) → side panel "Think it over" (teal) with the clock in mono-lg (32 px) and a draining bar.

**Question: mid-vote** [19, 24, 34, 43, 58, 71, 83]. Options appear in a 2×2 grid (x 108–1230, ~192 px tall). Each shows the letter, the text (20 px) and a % (18.7 px), with a bar that grows (width transition 450 ms). Side panel: "● Voting open" (pulsing dot) + the clock (32 px), the QR (192 px), "n / N voted" (mono 18.7 px). The HUD join chip is hidden. For the guess, the status row sits above the question on the right, with no QR panel.

**Locked** [21, 26, 36, 45 tie, 46, 60, 73, 85]. The panel shrinks to "🔒 Votes locked 00:00" and "n / N voted"; no option is highlighted. Tie [45]: the tied options get dashed amber borders and "Tie: B · C. The presenter picks." in amber in the panel. After a presenter pick [46]: the picked option gets the top highlight. Sound: lock (two falling tones).

**Reveal / outcome** [22, 27, 37, 47, 61, 74]. The side panel is removed, and the options re-flow to full width (x 108–1812). The chosen option gets the persona-bright border, a bold label and a type tag. Below: big effect chips (rising in 120 ms apart), then the outcome line in Poppins 600 22/30 → 29 px **in the persona's bright colour** (whatever the option type). The lead-in line is removed. About 0.7 s later the dashboard ticks (hands sweep, numbers tween 1.2 s, float chips 3 s, bump), and on a shortcut a bolt badge pops onto the persona's bike (boltin 700 ms after 700 ms, then wobbles forever). Sound: reveal (two rising tones), plus a tick when the minutes change. Guess reveal [22]: the site card flips (800 ms), the reveal note shows in body-md, and "The room guessed …" in label-sm/body-md sits under the site card.

**Takeaway** [28, 38, 48, 63, 75]. A centred card (max 1040): pill, "TAKEAWAY" kicker (mono caps, persona bright), text in Playfair 700 36/46 → 48 px.

**Handover** [29, 39, 49, 65, 76]. The same card style with the quote in Playfair 700 36 → 48 px. The waiting bike joins the convoy (900 ms hop).

**Detour** [40, 52, 68, 78]. A centred card (x 320–1600) with an orange border (#F97316 at 55%): a pill in the bolt-persona's colour, "⬢ Loose bolt from {spot}"; "DETOUR" in display-md (59 px), #FB923C, uppercase, letter-spacing 3px; the message in Playfair 600 28/38 → 37 px; big chips. On the road: the convoy jolts (600 ms), an orange DETOUR sign (132×150 CSS) swings in after 250 ms (1.6 s), the bolt badge falls (1.2 s, after 1.1 s), and the dashboard updates after 900 ms. Sound: clunk and rattle.

**Petrol pump** [50, 51, 53]. The ride card shows "Petrol pump" with a fuel icon instead of km; the arrive card has "Let's cool down the bikes."; the dash card (x 293–1626, y 207–618) has three read-outs 1:1:1 (or 1:1:1.3 without bolts), each on #221F1C with radius 24. ARRIVAL has a 72 CSS clock face, the time in display-md (green #4ADE80 if on time, amber if late) and "1 hr late" in mono. FUEL BILL has a 56 CSS fuel icon (#FBBF24) and the amount in display-md (#E9E1DC). LOOSE BOLTS has a 52 CSS nut (#FB8A5A, wobbling if any are still loose) and "2 / 2" in display-md **in green #4ADE80**, with "broke so far" under it. The prompt is in Playfair 600 34/44 → 45 px. The footer route still highlights Adilabad.

**Info cards** [62 tokens, 64 Insight]. Tokens: the side panel becomes an info card (max 384 CSS, border in the persona bright colour at 60%), with three mono rows; "→ TOKEN" slides in 500 ms apart. Insight: a full card (x 173–1746) with the "INSIGHT OUT" kicker, the title in display-lg where "Insight Out" sits in an **unstyled `<mark>`** (browser-default yellow background, black text), and the text in Poppins 500 28/40 → 37 px. No QR (the link is a placeholder).

**Ride between stops** [30, 50, 54, 66, 77]. A centred card (max 640 CSS → 853 px): "ON THE ROAD" (mono caps, teal), the destination in display-md, and the odometer in mono 32 CSS → 43 px amber, easing from the previous km to the destination's over 2.7 s. The milestone slides in from the right over 3 s (partly off screen at mid-ride). Wheels spin, bodies bob, the beam brightens, the panorama and verge pan. **No sound plays on rides.**

**Broken bridge:** this is the Jhansi stop (bridge backdrop at dusk). There's no special screen.

**"That night":** doesn't exist.

**Gathering** [80]. A full-width card holding four traveller cards (2px border in the persona colour), each with the name and title in label-lg in the persona bright colour, and the line in Playfair 26 → 35 px. They rise 0.3 s apart.

**Ledger** [81]. Top-aligned card, scaled 0.824 (x 222–1699, y 171–771). Head: "TRIP LEDGER · THIS ROOM'S RUN" (mono caps teal), the time in display-md, "2 hr 15 min late · Ideal 6:00 PM" (mono, amber if late, green otherwise), FUEL BILL and LOOSE BOLTS "4 → 4 / planted → broken" in headline-lg. Rows (gap 6 CSS) on a grid of 150 px | 1fr | auto, each with a 3px left border in the persona bright colour. Detour rows have an orange tint and "⬢ Detour" in #FB923C. At this scale the row text is ≈16.5 px on screen. The bottom of the card meets the riders' name tags.

**Routes** [82]. A full-width card (y 107–633). A row with "Three routes" (Playfair 28 CSS → 37 px) and the key "This room: …" (white). An SVG chart 1240×200 viewBox: the ideal is a dashed line at 6:00 PM, plus one tick per stop. Lines: Optimal #4ADE80, Shortcut #FB8A5A, Over-cautious #818CF8 (3px), This room #FFF8EC (6px with a glow), drawn in over 1.6 s, 0.25/0.5/0.8 s apart. End labels are in mono 14 and nudged apart. Route cards in 3 columns: the name in the route colour, the time in Playfair 26 → 35 px, "₹ · N bolts" in mono, and the line text at 13/18 CSS → 17 px. A card is outlined white with a "This room" tag only if the room's picks exactly match that route.

**Habit pulse** [83–85]. The same layout as a question vote (side panel with QR and clock). On lock: bars and % plus "The habit this room is taking home." in grey body-md. No option is highlighted and no habit is named.

**Closing / sign-off** [86, 87]. A centred card: four lines in Playfair 600 32/42 → 43 px, the last one teal 38/48 → 51 px, rising 0.5 s apart. Sign-off: one display-lg line in teal.

**Host mode** [90–92]. The HUD shows "● Host mode" (amber dot) and no join chip. The vote panel shows a raised hand (56 CSS) and "Show of hands" with the clock and meter. The locked panel shows "The presenter picks." The dock flags "Click the room's answer on the screen (or A–D)." After a pick, that option gets the top highlight and a full bar.

### 5.5 How the audience can tell…

| Question | Where it shows on the projector |
|---|---|
| Which stop they're at | HUD chapter line (top left, 18.7 px, persona colour), footer route pill, milestone sign at the right of the road, arrive card, backdrop. Adilabad's two stops both say "CHAPTER 2 OF 5"; the milestone changes to "870 KM Village square". |
| Who the persona is | Persona pill at the top left of the card ("Meera – the researcher"), the name tag on their bike, and the colour (route pill, chapter line, tint). Voice lines appear only on the listen screen. |
| What they're being asked | The question in headline-lg (48 px). On Q2 the lead-in sits above it in italic. There is no "Question n of 5" on the projector. |
| How long they have | Think: "Think it over 00:15" with a draining bar. Vote: "Voting open 00:30" (no bar in Live; a meter in Host mode). Ticks in the last 5 s. The locked panel shows "00:00". |
| What the room chose | At the reveal only: the outlined option with its type tag and the outcome line. At the locked step: bars only (or tie borders). |
| What it cost | At the reveal: chips + outcome line + the dashboard change on the lead bike (unlabelled clock and ₹; float chips for 3 s) + a bolt badge on a bike. Later: the detour card, the pump read-outs, the ledger, the routes. |

---

## 6. Phone UI, in detail

Screenshots are in `screenshots/phone/` (390×844 viewport, @2x).

### 6.1 Layout and styles (all states)
- **Shell:** light background #FFF8F4, max width 448 px, padding 24 / 16 (plus safe areas), a flex column of header / main (centred vertically) / footer, 24 px gap.
- **Header** (min 44 px, bottom border #BDC9C6): left, a persona pill (label-sm 12 px; the persona colour with its icon). It reads "The Ride" before the stops, the place name ("Bengaluru", "Petrol pump", "Travancore Palace") on crew screens, arrive and ride, and "Meera – the researcher" during a persona's stop. Right: a green dot and "On board" (label-sm 12 px), **or the vote clock** in mono-md 14 px (red #BA1A1A under 6 s), or an orange "Reconnecting…" badge with a wifi-off icon.
- **Footer** (top border): "The Ride · Tech4Good" (label-sm 12 px) and "870 / 2,100 km" (mono 14 px). The km number has no label.
- **Status card** (`v-card`), used for every waiting cue: background #FAF2ED, border #BDC9C6, radius 24, padding 24, centred. A 56 px round badge in the persona colour with a 26 px icon (pop animation 450 ms), the line in Playfair 600 24/30, an optional sub-line in Poppins 15/22 #3E4947, and on waiting states an indeterminate bar (6 px, 40% width, sliding 1.6 s).
- **Question head:** "QUESTION 2 OF 5" (mono 14 caps, persona ink colour; questions only, not the guess or the pulse) plus the question in Playfair 600 24/30.
- **Option buttons:** full width, **min-height 64 px**, padding 24, radius 16, white, 2px border #BDC9C6; text Poppins 600 16/24; chevron 24 px; 16 px gap. Pressed: scale .99 and a border in the persona colour. Disabled while sending (opacity .6).
- Main content enters with an 8 px rise (300 ms). A polite live region announces "Your answer is in…". There's a 40 ms vibration on a successful vote.

### 6.2 States

| State | What's shown | File |
|---|---|---|
| Join / connecting | Before any state arrives: a grey badge (compass), "Connecting…", an indeterminate bar. If the server can't be reached, the header also shows "Reconnecting…", so "Connecting…" and "Reconnecting…" appear at once. | 31 |
| Lobby (joined) | ✓ badge, "You're on board. Look up." / "Anonymous. No names, no sign-up." | 01 |
| Waiting (cold open, title, crew, arrive, gather, card, handover by the crew) | 👁 "Look up." | 03 |
| Ignition | ⚡ "We're off. Listen to the story." | 04 |
| Rules | Route icon, "Ideal arrival: 6:00 PM. Every choice moves the clock." | 05 |
| Listen | 🗣 "Listen to the crew." / "Listen to Meera – the researcher." | 06, 10 |
| Look (website) | 👁 "Look at the screen." | 07 |
| Think | "QUESTION n OF 5", the question, a grey hourglass, "Think it over. Options coming." and an **indeterminate** bar (not a countdown). | 11 |
| Vote | Question head and 4 option buttons; clock top right (e.g. 00:30). | 08, 12, 27 |
| Voted | ✓ "Your answer is in. Look up to see the room." / "Your pick: Alert all three now"; the clock keeps running in the header. | 13 |
| Locked (voted) | 🔒 "Votes locked. Look up." / "Your pick: …" | 14, 28 |
| Locked (didn't vote) | Grey 🔒 "Votes locked. Look up." (no explanation that their vote was missed) | 15 |
| Vote still open, not answered | Options (from another phone at Q3) | 15b |
| Reveal (question) | Question head; a card with ✓ (or ⚡ in orange-red if a bolt was planted): "Room chose A: −30 min, bolt planted" / outcome line "Shortcut · −30 min · Bolt 1"; below, "Your pick: …" (only if this phone voted). | 16, 16a |
| Reveal (guess) | Question head; 👁 "What do you think? Talk to the person next to you." **The answer isn't shown.** | 09 |
| Takeaway | 📖 the takeaway text / "Room chose A: −30 min, bolt planted" | 17 |
| Handover | Persona icon, "Meera – the researcher joins the ride." / "Look up." | 18 |
| Detour | A peach card (#FFF1E6, border #F97316), ⚡ in #C2410C, "Detour!" / "A loose bolt broke: +1 hr 30 min, +₹800". **The bolt's message (why) isn't shown.** | 19 |
| Ride | Route icon (fuel icon to the pump), "On the road to Adilabad." (to the pump: "On the road."), indeterminate bar | 20 |
| Petrol pump | Fuel icon, "Look up: the fuel bill." (no numbers) | 21 |
| Info cards | 👁 "Look up." (plus an "Open the link" button once the Insight link is filled) | 22, 23 |
| Ledger / routes | Route icon, "Look up: the trip ledger." (the same text on both) | 25, 26 |
| Habit pulse | As a vote. Locked: "Votes locked. Look up." / your pick. **The result isn't shown.** | 27, 28 |
| Final | Closing: 🏁 the long closing sentence. Sign-off: 🏁 "See you on the next convoy." | 29, 30 |
| Reconnecting (mid-session) | The header badge "Reconnecting…" replaces the clock or "On board". The last screen stays. The phone polls every 4–5.5 s and reconnects the socket with backoff (1.5 s → 6 s). *(Not captured: Playwright's offline mode didn't close the WebSocket.)* | – |
| Send failed / missed | A red alert under the options: "That didn't go through. Check your connection and tap again." or "Voting closed before your answer arrived." | – |
| Error (content didn't load) | A pink card with a red border: "We can't reach the ride" / "Check your Wi-Fi or mobile data, then reload this page." The header pill and footer text are empty. | 32 |

### 6.3 What the phone does and doesn't carry
- **Persona:** only as the header pill ("Meera – the researcher") and the listen card. **There's no persona card, no voice line and no situation text on the phone while voting.** Q2's lead-in ("AI says three villages are at risk tonight.") isn't sent to phones, so voters see only "What do I do?".
- **Story so far:** none. The phone never shows the arrival time, the fuel bill or the bolts (apart from the rules line and the detour cost).
- **Time left:** only the small 14 px mm:ss in the header (red under 6 s), with no bar. During think there's no countdown, just an indeterminate bar.
- **Whether the vote counted:** yes. "Your answer is in…" plus "Your pick: …" and a vibration. The live room tally reaches the phone but isn't displayed.
- **What happens next:** "Look up." cues, "Options coming." on think, and "Look up to see the room." after voting. The phone doesn't say whether there's a reveal or how long it is until the next question.
- **Tap targets:** the option buttons are at least 64 px tall and full width (358 px); the "Open the link" button is 56 px.

---

## 7. Moderator UI, in detail

The moderator UI is **the dock on the projector**. There's no separate page. Screenshots: `screenshots/moderator/` 01 (dock during think), 02 (tie flag), 03 (Notes open), 04 (Placeholders open), 05 (Host mode, locked, no pick), 06 (reveal blocked toast).

**When it shows:** on any mouse movement over the projector window. It hides itself and the cursor (`cursor:none`) after 3 s, unless a panel is open, the pointer is over it, or a toast is less than 6 s old. Toasts force it visible for 6 s. **The audience sees it whenever it's up.**

**Look:** fixed bottom right, 16 px inset, max width 1100 px. A bar with radius 9999, background rgba(16,14,11,.92), border #3E4947 and a shadow. Buttons are min 40 px tall, Poppins 500 14px (this element isn't scaled with the stage, so it's 14 px on screen), with 20 px icons.

**Controls, left to right:**
1. **Back** (←)
2. **Main button** (teal #0F766E, white, bold): names the next action, e.g. "Begin", "Turn the first card", "Show the question", "Open voting", "Lock votes", "Reveal", "Meera joins", "Ride to Nagpur", "Pull in to refuel", "Detour", "Open the trip ledger", "Sign off". It's disabled during the ignition and rides, and at the end ("The ride is over").
3. *Think or open vote:* **Pause/Resume** and **+15 s**. *Locked or closed vote:* **Reopen voting**.
4. **Skip the pump** (only between the screen before the pump ride and the end of the pump, and not when bolt 2 is loose).
5. **Mode:** "● Live · N" (green dot, N phones) or "● Host mode" (amber). Click to switch. When the server comes back after a drop the presenter chose, this becomes **"⚡ Return to Live"** (amber).
6. **Sound** toggle (volume icon).
7. **Notes** (book icon) opens a panel above the bar with the step's `core` (unused in v4), its `note`, "**Reveal:** …" (the guess's `revealNote` while voting/locked), and links to the Stop 1 sites; otherwise "No notes for this screen."
8. **Placeholders** (amber, count = **7**): "Placeholders (hidden from the audience)", listing each placeholder with "screen N", highlighting the current screen's, and "Edit public/content/en.json, then reload."
9. **Reset** (circular arrow), with a browser confirm. In Live it also resets the server (new round).

**Above the bar:** toasts (6 s) and amber flags. The flags are: low turnout, localhost QR, sound waiting, "Click the room's answer on the screen (or A–D).", "Tie: B · C. Click the room's answer (or press its letter).", "No votes yet. Click the room's answer (or press its letter)."

**Keyboard (projector window):**

| Key | Action |
|---|---|
| → · Space · Enter · PageDown | Main button (clickers) |
| ← · PageUp · Backspace | Back |
| V | Lock now (open vote) / reopen for 15 s (locked) |
| P | Pause/resume the think or vote timer |
| + or = | Add 15 s |
| A–D, 1–9 | Set or toggle the room's pick (vote/locked screens only) |
| 0 | Clear the pick |
| S | Skip the pump |
| M | Sound on/off |
| L | Live ↔ Host |
| F | Fullscreen |
| ↓ / ↑ | Scroll the website (on the website foreground only) |
| Mouse | Click the Hakki card on the look screen to open it; click an option on a vote/locked screen to pick it. |

**Host mode entry and fallback:**
- Start in Host mode with `/?mode=host` (or a `file://` page, or `npm run host`, whose `/api/state` returns `hostOnly`).
- Switch by hand with the dock's mode button or **L**. That's remembered as the presenter's choice, so it won't switch back by itself.
- **Automatic:** no message from the Worker for 5 s (while the tab is visible) → Host mode, with the toast "Lost the live server for 5 seconds…". Every 3 s it checks `/api/state`. If the drop was automatic, it goes back to Live by itself ("Back to Live. Phones rejoin on the current step."); otherwise it shows "The live server is back. Press Return to Live."
- **Going Live** needs the PIN. A modal ("Go live / Enter the presenter PIN.", password field, Cancel / Go live) appears once and the PIN is then kept in localStorage. Up to 5 tries, with "That PIN didn't match. Try again."
- Presenter's view per step: what the projector shows plus the dock. The dock gives no preview of the next screen beyond the main button's label, and no tally details beyond the stage.

---

## 8. Possible points of confusion (factual)

### 8.1 Labels, jargon, abbreviations
1. **The dashboard on the lead bike has no labels.** It shows a clock face, a time and "₹2,000" next to a fuel icon. The words "Arrival" and "Fuel bill" appear only on the pump and ledger screens.
2. **"Bolt planted", "Loose bolt", "Bolt 1 / Bolt 2 / Bolt 3 / Bolt 4a / Bolt 4b"** appear in the outcome lines on the projector and phones. The rules line explains "a loose bolt that breaks later" once, at the start.
3. **The type words "Smart", "Careful", "Over-cautious", "Shortcut"** appear as a tag on the chosen option only at the reveal. The rules mention "too cautious" and "shortcuts" but not "smart" or "careful".
4. **"Detour"** is used for a broken bolt's cost; the card heading and the road sign both say DETOUR.
5. **The HUD chapter count** ("CHAPTER 2 OF 5") counts places, not stops. The Forest edge and the Village square are both "2 OF 5", and the pump has no chapter ("ON THE ROAD TO NAGPUR").
6. **Phone footer "870 / 2,100 km"** has no label.
7. **"n / N voted":** N is the number of phones *connected now* (including idle tabs), not the number of people in the room.
8. **Q1's question text** reads "If We have an idea and AI to build it. Where do we start?" (capital "We", sentence fragment).
9. **The persona label format** "Meera – the researcher" wraps on the phone listen card as "Listen to Meera / – the researcher."

### 8.2 Size, overflow, contrast
10. At 1080p, option text is 20 px, percentages 18.7 px, "n / N voted" 18.7 px, the HUD chapter line 18.7 px, the dashboard 18.7 px, type tags 16 px, route-card lines 17 px and chart labels 17 px.
11. **Cards scaled down by `fitCard`:** listen-bengaluru (0.725), look (0.792), ledger (0.824). All text inside shrinks with them (ledger rows ≈16.5 px). The ledger card's bottom edge meets the riders' name tags.
12. **The HUD join QR** is 53 px on screen (it's the only QR on screens without a vote panel).
13. **The guess reveal note** ("It was built by a finance professional — using AI.") is body-md grey (20 px), and "The room guessed …" uses label-sm (16 px) for its label.
14. **Grey text on dark:** muted text #BDC9C6 on cards of rgba(30,27,24,.9); the pulse result line, the reveal note and the voted counts use it.
15. **The Insight Out title** shows "Insight Out" in a bright browser-default yellow highlight with black text (an unstyled `<mark class="ins-highlight">`), unlike any other element.
16. **The ride milestone** is partly off the right edge of the screen while it slides in.

### 8.3 Moments where it isn't obvious what to do
17. **Think:** the projector shows the question with a large empty area where the options will be; phones show an indeterminate bar rather than the 15 s countdown. Voting then **opens by itself** at 0.
18. **Locked:** the projector shows "00:00" and the bars, with no winner marked until the presenter presses Reveal. Phones say "Votes locked. Look up."
19. **Ties:** the projector shows "Tie: B · C. The presenter picks." Phones show nothing about the tie. The reveal waits for a click.
20. **The habit pulse** locks with "The habit this room is taking home." but **no option is highlighted or named**, and there's no reveal step. Phones show only "Votes locked. Look up."
21. **The guess reveal on phones** says "What do you think? Talk to the person next to you." and doesn't give the answer.
22. **Many phone screens just say "Look up."** (cold open, crew, arrive, handover by the crew, tokens, Insight, gather).
23. **The dock appears on the projector** on any mouse movement and with every toast (6 s), so the audience sees presenter controls and messages ("Tie between B and C…", "Live voting on: …").

### 8.4 Numbers and icons without explanation
24. **The arrival time goes earlier than 6:00 PM** after smart/shortcut answers (5:00 PM in the audit run), shown in green with no "early" text on the dashboard.
25. **The outcome lines and the chips disagree** on three options. Q4-B says "+45 min" but adds 30 min. Q4-C says "+₹700" but adds ₹200. Q5-D says "+₹1000" but adds ₹200. Elsewhere the outcome line repeats the chips ("Smart · −30 min" under the "−30 min" chip). Q3-D's line says "+1 hr 30" and its chip "+1 hr 30 min".
26. **The outcome line uses the persona's bright colour whatever the type,** so Meera's shortcut "Shortcut · −30 min · Bolt 1" appears in the same green as a "time saved" chip, and the chosen option's border is green too.
27. **The pump's "LOOSE BOLTS 2 / 2 broke so far"** number is green (#4ADE80).
28. **The bolt badge** (an orange nut on a persona's bike) has no label (only a `title` tooltip).
29. **Routes:** "Optimal" arrives 6:15 PM, 15 min after the "ideal" 6:00 PM. The chart has a "Pump" column where no choice is made. When the room's route matches a route's times but not its exact picks (as in the audit run: same as Shortcut except Q5 B instead of A), the white "This room" line is drawn over the orange Shortcut line and hides it, two end labels say 8:15 PM, and no route card is marked "This room".
30. **The ledger's "4 → 4 planted → broken"** uses an arrow notation.
31. **The cold-open roles** were meant to be highlighted (README and commit `ebbf5f0`), but the `cc-tag` class has no CSS rule, so roles render as plain text.

### 8.5 Screens that change too fast or by themselves
32. **Rides** last 3 s; the odometer counts up over 2.7 s.
33. **The ignition** "Fire it up" moves on to the rules after 2.6 s.
34. **Think → vote** and **vote → locked** advance by themselves when their timers end.
35. **The reveal** stacks several moves in about 2 s: chips (500 ms each, 120 ms apart), the dashboard after 0.7 s (1.2 s tween), float chips for 3 s, the bolt pop at 0.7 s.
36. **On reveal** the side panel disappears and the options jump from a 1122 px grid to a 1704 px one, and the Q2 lead-in disappears.
37. **The cold-line text** arrives over about 3.6 s (0.9 / 1.9 / 2.9 s delays).
38. **Rides are silent.** Only "Fire it up" plays the engine; code comments say every movement revs.

### 8.6 Projector vs phones
| Shown on the projector but not on phones | Shown on phones but not on the projector |
|---|---|
| Persona voice lines, Q2 lead-in, website, live % bars, "n / N voted", type tags, effect chips (phones get a text phrase), dashboard, bolt badges, detour message (why), token card, Insight text, gathering lines, ledger, routes, habit result line, guess answer, tie notice | "QUESTION n OF 5", "Your pick: …", connection state, the long closing sentence (the projector shows four short lines instead) |

### 8.7 Known bugs and inconsistencies
- **Outcome text vs numbers:** Q4-B, Q4-C, Q5-D (see 8.4 #25).
- **Unstyled classes:** `.cc-tag` (cold-open roles), `.ins-highlight` (Insight Out title, browser-default yellow).
- **Pulse result** isn't highlighted on lock (`AFTER` doesn't include `locked`).
- **listen-bengaluru:** in the capture the website card showed its reverse face (icon / "Photos → website" / hakki.photos) instead of the screenshot, and the card was scaled to 0.725. The look screen shows the screenshot normally.
- **Route match:** "This room" is only flagged when every pick equals a route's pick; identical results with different picks hide the route line underneath.
- **Content not rendered:** pump `title`, `line`, `lineNoBolts`; stop `theme`; `crew.label`; `routes.list[].rule`; `trip.note`; the cold-open cards' `line` (notes only). The `core` notes field isn't set on any step.
- **Leftovers from earlier versions:** pick-three and badges formats (`pickn`, `badges`), word-cloud and timer API in the Worker, `cc-final` CSS, phone strings for pick-three.
- **Docs drift:** `SCRIPT.md` doesn't match en.json (Q1, Q2-D, Q4/Q5 wording, bolt 4 messages, farmers count, outcome lines). `tests/` targets the previous flow (per the README).
- **Text details:** the Jhansi voice has no final full stop and says "500 farmers"; the crew line has no final full stop; the bolt 4 messages use unspaced em dashes ("ran out—and").
- **Phone connecting state** shows "Connecting…" in the card and "Reconnecting…" in the header at the same time; the error state shows no header or footer text.

### 8.8 Unfilled placeholders (7, as counted by the dock)
1–3. `crew.facts[0..2]`: "PLACEHOLDER: first/second/third fact about Tech4Good Community" (the fact screens are skipped).
4–6. `stops[bengaluru].steps[look].sites[hakki]`: `builtBy`, `took`, `cost` (so the back of the website card shows no facts).
7. `stops[nagpur].steps[insight].link`: "PLACEHOLDER: Insight Out link" (no QR, and no phone link button).
Also empty: `config.publicUrl` (the QR falls back to `lan.json` or the page origin).
