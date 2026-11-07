# PokerNow Atlas 1.8.1

A decision HUD for PokerNow with a real local postflop solver, honest player statistics, automatic hand recording, and a hand journal backed up to your Convex development deployment.

Version 1.3 replaced the whole interface: the HUD became a compact card that docks in clear space instead of a sidebar that shrank the table, and the review page became the **Atlas Journal**. Version 1.4 refines that design to be quieter and more exact. It uses one sans typeface with tabular numbers, sentence-case labels and no accent stripes, nested boxes, separator glyphs or logo. Colour appears only where it carries meaning: suits, results, the strategy mix and status. The paper palette and the optional Night theme remain. Recording, storage, the solver and the cloud backend are unchanged, so existing hands, notes, perspectives and queued uploads carry over without a redeploy.

Version 1.4.1 stops the "equity estimate unavailable: Invalid Hold’em input" warnings. These appeared on the Extensions page when Atlas read the table while PokerNow was still flipping the flop, or while the last hand's board was still showing beside new hole cards. The HUD now waits for the table to settle before it asks for an estimate.

Version 1.5 moves Atlas into PokerNow's own interface. Its button sits at the foot of PokerNow's control column (sound, pause, stop) and copies those buttons' size, outline and colour from PokerNow's live styles. The card uses PokerNow's font, dark panels and outlined uppercase buttons by default, and never covers PokerNow's controls. When a flop is too big to solve in the browser, Atlas now says how much memory it would need. Heads-up hands use heads-up default ranges, and strategy shares never round a sliver to 0% or a near-certainty to 100%.

Version 1.4.2 makes the HUD appear on games you create from PokerNow's start page. PokerNow opens these without loading a new page, and Chrome only adds extension scripts on a page load, so before this fix the table stayed blank until you reloaded it. Atlas now runs on every PokerNow page and starts when the address becomes a game. A tab left open while Atlas is reloaded shows **Reload this tab** instead of stale advice and "Extension context invalidated" errors.

Version 1.8.1 grows the card out of the Atlas button at every table size, as at a heads-up table: pressing the button opens the card with their top-right corners together. At a full table it may cover the end of a seat beside the button; it never covers PokerNow's controls, the board, your cards or the betting buttons (the raise panel included), and taller content scrolls inside it. This replaces 1.7.3's bottom-right corner. Pins from earlier versions are cleared once, so the card starts on the button. Settings now shows the version this tab runs and the Mac helper's version. A shove bigger than the other player's stack is now solved as an all-in of that stack; before, the solver refused it ("Invalid all-in amount") and the Simple guide answered instead. The error log writes a first line for each new version, so its copy in `~/Library/Logs/Atlas Helper/atlas.log` appears as soon as the helper answers.

Version 1.8.0 makes catching up automatic, logs every error, and widens what Atlas advises on.
- **Catching up needs no click.** A spot waiting for PokerNow's log is rechecked on its own for as long as it lasts: every 1.5 seconds, then every 3, then every 6. The card no longer shows *Try again*, and the Hands tray no longer has *Sync now*. When the table has already dealt the next card, Atlas closes the street the log has not reached from the table itself (calls, checks and folds in order, then the new board), and keeps those lines only if the pot and every stack match the table. PokerNow's rate limit is respected: a refusal waits for its Retry-After, or 10, 20, 40, then 60 seconds; your-turn fetches stay 1.2 seconds apart, at most five in 15 seconds, and 3 seconds apart for ten minutes after a refusal. A failed solve never leaves a spot without advice. It is logged; the browser solves the turn or river if the Mac helper failed; otherwise the Simple guide answers. A helper solve replaced by a newer spot now ends at once instead of holding the card on *Solving…* until Chrome gave up.
- **Error log.** Every failure goes to Atlas's error log: the background worker, the table, the journal, PokerNow's log and the cloud backup. It never contains cards, and a repeat within ten minutes is counted on the same line. It is in **Settings → Error log**, with export and clear. Helper 1.2.0 also writes it to `~/Library/Logs/Atlas Helper/atlas.log`, readable in Console.app.
- **Ranges start from the charts.** For the models after the flop, each player's range is the chart range for their seat and preflop line: a button open, a big-blind call against a late open, a 3-bet, a limp, and so on. It is then widened or narrowed to how loosely that player has played at this table: their VPIP or PFR against what a chart player shows at this table size, shrunk toward the chart over the first 40 hands, and held between half and double.
- **Multiway model.** Three or more players get the expected chips of each play (check, or bet a third or three quarters of the pot; against a bet, fold, call or raise to three times it) against every opponent's range, by simulation. Facing a bet, the players who must answer fold together only as often as the bet needs to break even, each folding the weakest part of their range; then the hand goes to showdown. When plays are within the simulation's margin, Atlas picks the one that risks fewer chips.
- **Flop and preflop.**
  - With helper 1.2.0, the flop solve has two bet sizes, a third and three quarters of the pot, with all-in raises, and three quarters of the pot on the turn and river inside the tree. On a 12-thread Mac most flops finish in 1 to 20 seconds; the widest single-raised pots on dry boards end near the 0.5% target at 30 seconds and are marked rough. An older helper keeps the one-size flop until `sh helper/install.sh` is run again.
  - At 15 big blinds or fewer, a first-in spot at a table of three or more uses a computed shove-or-fold equilibrium for the number of players behind (`scripts/build-pushfold.mjs`; it reproduces the heads-up chart's 58% shove and 37% call at 10 big blinds), and calling a short shove is priced against that range.
  - Opens are 2 big blinds at 25 or fewer, 2.2 at 40 or fewer, and 2.5 deeper.
  - A raise after your limp, and 4-bets or 5-bets between other players, now have answers.
- **Grids.** The Model tray shows a 13×13 starting-hand grid:
  - on a solve, your strategy for every hand and either range at this decision;
  - preflop, the chart's play for every hand;
  - in the multiway model and the Simple guide, each opponent's range.
- **Fixes.**
  - The header no longer lights up on hover, since it is a drag handle, not a button.
  - A card leaving Atlas's button for clear space is placed at its natural width, which fixes the 1 × 6 px overlap with a board card at 1024×768.
  - Advice already on screen stays there while the same spot is rechecked. A retry set while the log was behind used to flash *Solving…* after the advice had arrived.
  - Your own hand is added at a small weight to a range typed in Settings too, so the solver never refuses with "Your hand is outside the selected range".
  - A wait that lasts more than 30 seconds is logged once per spot.

Version 1.7.3 puts the card in the bottom-right corner of the window, standing right on PokerNow's betting area, so the play sits just above the buttons it refers to. Before, Auto put it wherever the table left the most room, which on a full table was usually over the chat in the bottom-left. The betting area now includes the *Your turn* label and the extra-time button that PokerNow floats above its buttons, and Atlas keeps the largest area they have taken, so the card does not move when your turn starts. Before your first turn at a window size, Atlas estimates that area from where PokerNow anchors it. The card may rise until it would reach the board, your seat, PokerNow's controls, Atlas's button, or another player's stack, cards or bet. When the corner leaves less than about 14em (a 4:3 window, or a seat right above the buttons), the earlier placement applies: on Atlas's button if there is room, otherwise the clearest spot. A card you drag onto the betting buttons now stands on top of them instead of covering them. Pins from earlier versions are cleared once, so the card starts in the corner.

Version 1.7.2 starts advice from whichever comes first, the table or PokerNow's log. The HUD always read cards, bets, the pot and the board straight from the table; the log supplies the history the models need (the order of actions, raise sizes, who opened, stacks at the start of the hand) and the authoritative hand record. Atlas fetches the log at most every 5.5 seconds per table because PokerNow rate-limits it, so on your turn the last action or two were often not in it yet. Now those actions are taken from the table (chips in front of a player, folded cards), kept only if they reproduce every bet and fold exactly, and the play is marked provisional; at the same moment Atlas asks PokerNow for the hand (one request, spaced at least 1.2 seconds), and when the real log arrives the spot is rechecked, reusing the solve when nothing changed. A street the log has not reached yet is still left to the log. The page is told about a hand's log only when it gained entries, so the card no longer redraws for unchanged fetches. Your actual hand is added to your estimated range at a small weight when the estimate left it out, so the solver always has a strategy for it. The card's open and close animations no longer wait on a stalled frame, and focus moves even when frames are paused.

Version 1.7.1 makes the Atlas Helper installable on any friend's Mac. The helper (1.1.0) is one universal binary for Apple silicon and Intel (macOS 11 or later; `helper/build-universal.sh`), signed ad hoc so macOS accepts it. It sizes its limits to the Mac (at most 12 GB and 12 threads, never more than 40% of memory or all but two cores). `helper/install.sh` needs only tools that ship with macOS: it removes the download quarantine, checks the helper runs, works out the extension ID from the folder path, and registers with Chrome, Chrome Beta and Canary, Chromium, Edge, Brave, Vivaldi and Arc. Bet menus follow the helper's power: the river uses the four official sizes everywhere (under a second in the browser), and the turn's four sizes and flop strategies need a helper with about 8 or more threads; otherwise the turn keeps two sizes and the flop gets the Simple guide. Settings shows whether the helper is connected, and says when it is installed but not linked to this copy of Atlas (after moving the folder, run the install again). Windows and Linux use the browser solver only.

Version 1.7 gives advice in every no-limit spot and labels how each one was made:
- **Chart** (preflop): the heads-up 50-big-blind starting chart and, at 15 big blinds or fewer, the heads-up shove-or-fold equilibrium computed from Atlas's own 169×169 all-in equity table (`scripts/build-preflop.mjs`; it reproduces the known 58% shove and 37% call at 10 big blinds). Tables of three or more use opening ranges by seat with 3-bet, 4-bet and 5-bet ranges. Every chart play has an exact size: opens of 2 to 2.5×, 3-bets of 3× in position and 4× out of position, 4-bets of 2.2 to 2.5×, and all-in once a raise would commit 40% of the stack. Facing an all-in, Atlas compares your equity against the shover's likely range with the price. Charts are starting points, not solves for the table.
- **Complex** (solver): heads-up postflop spots the solver can finish. The official bet menu is four sizes, a third, three quarters and one and a quarter of the pot plus all-in, with raises of 2.5× or all-in; the flop keeps one size and the browser fallback the older two-size tree. A size below one big blind becomes the minimum bet, and the opponent's real bets always enter the tree exactly.
- **Simple** (equity): pots of three or more players, a heads-up flop without the Mac helper, trees the solver cannot finish, and preflop spots no chart covers. Atlas computes your equity against each opponent's estimated range and compares it with the price: call when it beats the price, raise when it is far ahead, bet a third or three quarters of the pot when ahead of a value threshold, otherwise check or fold.
A spot still waiting for PokerNow's log is re-checked every 1.5 seconds instead of waiting for the log to change.

Version 1.6 adds the **Atlas Helper**, a small native app for this Mac (`helper/`). Chrome starts it through native messaging whenever Atlas needs a solve, and it runs the same solver core as the browser build on 12 cores within 12 GB, at low priority. With the helper, Atlas recommends on the flop (one bet size, about 25 s on a deep flop) and uses four bet sizes on the turn and river (⅓, ¾ and 1¼ pot plus all-in; 11 to 21 s), and a turn spot that took 19.6 s in the browser solves in about 1 s with the old sizes. Without it, Atlas falls back to the browser solver, turn and river only. The Model tray says where each solve ran. Install with `sh helper/install.sh`, remove with `sh helper/uninstall.sh`; limits live in `~/Library/Application Support/Atlas Helper/config.json`. The journal's Archive dialog also takes a **Username**, so several people can share one cloud archive and each hand records who uploaded it.

Version 1.5.2 recommends from the turn only. Preflop and flop show pot, to call and break-even, and never start a solve, live or in Review. Measured on real hands, turn solves reached 0.5% of the pot in a median 3.4 seconds (9 of 10 within the 18-second limit) and river solves in under 0.1 second; flop trees need gigabytes, far over the browser budget.

Version 1.5.1 makes the card grow out of the Atlas button. Open, the card sits on the button with their top-right corners together, and it grows from the button's square and shrinks back into it. It docks only where it covers no seat, pot, board, your cards or PokerNow's buttons. When a player sits under that spot, it opens in clear space and the button stays visible. The headline's share now never rounds up to 100% or down to 0%: it shows *99.6%* or *>99.9%*, and only a truly pure line shows no number.

## Install or update

1. Open Chrome’s **Extensions → Manage Extensions**, enable **Developer mode**, and choose **Load unpacked**.
2. Select this folder’s `extension` directory:
   `/Users/khoilam/Documents/Codex/2026-10-24/i-wan/outputs/PokerNow Atlas/extension`
3. If Atlas is already loaded, press its **Reload** button instead, then reload any open PokerNow game tabs. Content scripts only attach when a page loads.
4. With the Mac helper, run `sh helper/install.sh` again after an update so the helper matches this version (1.2.0 for Atlas 1.8).

The source folder on this computer already contains the private recording connection. A clean ZIP intentionally excludes credentials. If you install from the extracted ZIP, open the journal’s **Archive** dialog, choose **Connect recording file…**, and select the workspace’s `.secrets/atlas-connection.json`. Chrome’s file picker accepts **Command–Shift–G** to type a path. This is the recording connection, not the Convex deploy key.

## At the table — the HUD

Atlas attaches to PokerNow game pages. Its globe button sits under PokerNow's own sound, pause and stop buttons and matches them. Hovering shows its name the way PokerNow's buttons do. Pressing it opens the card out of the button: the card's top-right corner sits on the button's and it grows from the button's square, at any table size. The **−** in its top-right corner folds it back into the button. While Atlas is minimised the current play (for example *Check 66%*) shows beside the button. The toolbar icon does the same; elsewhere it opens the journal. If PokerNow's control column is not on screen, a small floating pill stands in for the button.

- **Placement.** Atlas never zooms or transforms PokerNow. It measures PokerNow’s board, your seat, the betting buttons, the raise slider, other seats, both control columns and the owner and blinds line. On wide windows the open card sits on the Atlas button, top-right corners together, at every table size; it narrows to no less than 18em if that keeps its edge off the board. At a full table it may cover the end of a seat beside or below the button. It never covers PokerNow's controls, the board, your seat or cards, or the betting area (the buttons, the *Your turn* label, the extra-time button and the raise panel): it ends above them and taller content scrolls inside the card, so it never moves when your turn starts. Trays lengthen it downwards. Where the button's column leaves less than about 200 px, it opens in the nearest clear spot. Wide windows get a compact card. Narrow, portrait and short windows (landscape phones, 200% zoom) get a one-line ticker. In portrait it sits just under PokerNow’s top controls, and the expanded sheet stops above your seat. Drag the card by its header line (or focus it and use the arrow keys) to pin it; a click with a little jitter does not count as a drag. **Settings → Placement → Auto** returns it to the button. A pinned card never covers the betting buttons: dropped on them, it stands on top of them. A pinned card's trays still stay clear of the board, your seat and the buttons. Very large text on a mid-size window also switches to the ticker. **Esc** steps back: tray → card or ticker → minimised to the Atlas button.
- **Decision.** It shows the model play with exact chip sizing (for example *Raise to 75*, or *Bet 200* with *50% pot* beneath), labelled with how it was made: *Chart* preflop, *Complex* for a solve, *Multiway* with three or more players, or *Simple* (equity against the price) where none of those can run. When the strategy mixes, the share of each line sits right after it, with a strategy bar and legend. Shares are whole percentages with a decimal near either end, so they never round up to 100% or down to 0% (*99.6%*, *>99.9%*, *0.3%*, *<0.1%*). Only a truly pure line shows no percentage. The strategy table uses one decimal throughout. Pot, to call and break-even price sit underneath. If the solve did not converge, the card says so.
- **Honest states.** You always see one of: *waiting for your turn*, *solving locally*, *catching up with the hand log* (rechecked on its own, no click needed), a model play, or a plain statement of why there is none, such as an unsupported variant or multiple boards. A solve that fails or runs out of time falls back to the next method down and says why. Atlas never substitutes random-hand equity or a guess for a solution, and never bets for you.
- **Trays** open below the live decision, which stays visible:
  - **Model**: the strategy table with each line's frequency and ΔEV against the highest-EV line (differences inside the solve's own convergence gap read as about 0), whether it converged, and an **Assumptions** section with the estimated ranges and where each came from, the bet tree, the exploitability gap, solve time and memory. A 13×13 grid shows your strategy for every hand, or either range, with your hand outlined. Preflop it shows the chart's play for every hand; the multiway model lists each play's average chips and shows every opponent's range.
  - **Players**: VPIP, PFR and 3-bet on every row. Selecting a player shows the other measures with successes out of chances, net chips and a sample-size warning. **Export player stats (CSV)** includes each value with its successes and chances.
  - **Hands**: recording and backup status, and recent hands at this table. Choosing a hand opens it directly in the journal. Results stay hidden here while the journal's **Hide results** is on.
  - **Settings**: ranges, bet/raise sizes, rake and cap; the Mac helper's status; the error log (export, clear); look (PokerNow, or the journal's Paper, Night or System themes); two- or four-colour suits; text size S–XL; placement; seat tags; recorded-equity options; log import/export; reset of the live stats cache.
- **Table safety.** A tray never covers the betting buttons or your cards when there is room. If your turn starts while a tray would cover the board, your seat or the buttons, the tray folds away. Keys typed into Atlas fields never reach PokerNow’s single-key betting shortcuts.

The solver uses Discounted CFR, not an equity threshold. It solves an abstract heads-up postflop game from the recorded street-start pot, effective stack and exact observed action sizes. Default ranges start from the preflop chart range for each player's seat and line, are widened or narrowed by that player's VPIP or PFR at this table (shrunk over the first 40 hands), and are weighted by prior-street bets and calls. A line the charts do not describe falls back to statistics alone (before any history: a heads-up opener 80% of hands, a caller 65%, a 3-bettor or 4-bettor 24%; a full table 22% and 45%). They are **estimates, not known ranges**, and the charts are starting points, not solves for the table. Your current cards select the output after the range-v-range solve; they do not shape the ranges. A model strategy is an approximate equilibrium **inside its selected ranges and betting tree**, not an unconditional answer for unrestricted poker. The official menu is a third, three quarters and one and a quarter of the pot plus all-in, with 2.5x or all-in raises, and zero rake. Flop trees are far beyond a browser's budget (0.5 to 10 GB for a heads-up flop at 48 big blinds), so the flop solves on the Mac helper with its own smaller menu; turn and river trees are typically 15 to 50 MB and solve in the browser too. See `solver/README.md`.

Player statistics use completed, fully observed supported hands. Recording keeps partial hands too, marked in progress or interrupted.

## After the session — the Atlas Journal

Open **Hands → Open hand journal** in the HUD, the extension’s options page, or the toolbar icon on any non-game tab.

- **Index.** Search by hand number, table or note. Filter by **All / Starred / To review / Lost**, and by table once there is more than one. Each day’s hands are grouped per table, so multi-tabling stays readable. Large libraries load 300 rows at a time. Rows have no fixed height and never overlap. Arrow keys move through the list, **J/K** change hands from anywhere outside a text field, and **/** focuses search.
- **Replay.** The stage shows the street, the pot (or the awarded pot), the board and the current action in words, with your result at the last step. The transport has first/previous/play/next/last controls, a scrubber whose thumb glides between steps (drag it, click it, or use the arrow keys, Home and End on it), and buttons for each street. Orange marks on the track are your captured decisions. Space plays and pauses; at the end, play replays from the start. A seat table shows each player’s position, stack, chips in front, last action and any cards revealed **so far**. The action list shows the amount and the pot after every action.
- **Hide results** (on by default) keeps later actions, the result and future streets hidden until you step to them. The step counter, scrubber scale, decision count and hand details are built so they don't reveal how long the hand runs either. Turning it off reveals everything, including results in the index and the HUD's Hands tray.
- **Header.** **Star** and **Reviewed** toggles, **Export** (this hand as JSON), and newer/older hand.
- **Notebook.**
  - **Notes**: a ruled, borderless page that grows as you type. The placeholder carries review prompts for the hand. Notes save about half a second after you stop typing, and on blur or tab close. A save that is in flight never drops what you type meanwhile, and unsaved text is retried even after you move to another hand.
  - **Model check**: lists each captured decision once, with its pot, step and capture time. **Analyze decision** solves it using only the public log and earlier completed hands available at that moment, never later boards, reveals, results or hands. The result is saved with the hand and synced. **Assumptions** opens the ranges, bet tree and convergence details.
  - **Hand details** (collapsed): game, players, table, source, log and snapshot counts, status, and the recorded random-hand equity at each decision you have reached, labelled as never a recommendation.
- **Archive.** The masthead's Archive button carries a status dot; the status is spelled out beside it only when something needs attention. The dialog shows device and cloud status. Actions: **Back up now**, **Restore from cloud** (newer local notes are kept), **Connect recording file…**, and **Export all hands** (JSON). Theme and suit colours are set here too.
- Saved hands and notes stay available after the game tab closes. Separate recording perspectives stay separate, and private cards from other browser sessions are never combined.

## Recording, storage and backup (unchanged)

Atlas saves action logs, timestamps, player identities and stacks, board cards, pot progression, contributions, results, your visible cards, public reveals and table snapshots. Snapshots keep position, call price, turn state, the random-hand equity estimate and any solver analysis. Older backfilled hands keep their public log; private cards or table states that were never captured remain unavailable.

Each update is written to IndexedDB before cloud upload. Closing a game tab stops new recording for that tab. The background worker can still finish fetching hands it had already observed, up to the close cutoff, and unfinished hands stay interrupted. Failed uploads stay queued and retry; Chrome alarms wake the worker about every 30 seconds. Removing the extension removes its local storage; uploaded hands can be restored from Convex after reconnecting.

## Convex binding and credentials

The deployed backend is bound only to:

| Scope | Value |
| --- | --- |
| Account | Kim Khoi Lam · kimkhoi2202@gmail.com |
| Team / project | `khoilam` / `poker-now-tracker` |
| Deployment | Development · `frugal-mongoose-110` · `dev/kim-khoi-lam` |
| Cloud | `https://frugal-mongoose-110.convex.cloud` |
| HTTP archive | `https://frugal-mongoose-110.convex.site` |

The tables are `vaults`, `games` and `hands`. A recording token authenticates HTTP sync/read requests; Convex stores only its SHA-256 hash. Unauthenticated and invalid-token archive reads return 401, and no public database function exposes the archive. The extension receives a recording token only, never the deploy key, and that token grants read/write access to its archive.

Local ignored credentials live in the workspace’s `.secrets/convex.env` (deployment key) and `.secrets/atlas-connection.json` (recording connection). The unpacked folder’s ignored `extension/.private/connection.json` holds the same recording connection for automatic setup. No credentials are packaged in the ZIP. `.codex/bindings/convex.json` records the non-secret scope. Deployment uses the local wrapper instead of global Convex authentication.

## Calculation and capture limits

The content script reads visible cards and the public table UI. A small MAIN-world bridge exposes only the public hand number from React UI props; it does not copy sockets, authentication or private player state. While a game is tracked, the background worker polls the numbered public hand log about every seven seconds, refetches transitions and backfills earlier hands. Chrome lifecycle throttling, network failures or unavailable PokerNow logs can delay capture; queue and cloud status stay visible.

Recorded equity samples unknown hands uniformly. Revealed cards are fixed, and folded revealed cards leave the deck. Pot math excludes fees, future action and side-pot eligibility. Live odds support standard 52-card Texas Hold’em only. Omaha, short deck, multiple boards and other variants are unsupported, and unrevealed opponent cards cannot be recovered. PokerNow markup or log changes may require adapter updates.

Chrome permissions are `storage`, `unlimitedStorage` (durable history), `alarms` (retry) and `offscreen` (local solver worker). The packaged WASM engine needs the extension-only `wasm-unsafe-eval` CSP directive; no remote code is loaded. Network scope is limited to PokerNow and the named Convex HTTP deployment. Exported hands can include player names, actions, your cards and notes.

## Development and verification

The extension needs no build step. To run the checks:

```sh
npm ci
npm test                      # 74 unit/integration tests (Node)
npm run check                 # syntax checks + Convex TypeScript
npm run test:ui               # 688 layout, interaction and design-rule assertions on the local fixture (Chrome for Testing)
npm run test:extension        # 14 checks: the real unpacked extension in an isolated test profile (Chrome for Testing)
python3 tests/preview/server.py
node scripts/convex.mjs run archive:health
node scripts/verify-cloud.mjs
```

The fixture runs at `http://127.0.0.1:8766/games/atlas-preview` (QA controls switch between flop, turn, river, facing a bet, preflop, not-your-turn, fold, 3-way, full table, Omaha, long names and paused). The journal is at `/extension/review.html`; add `?stress=400` for a simulated 400-hand library. Production UI, recorder, IndexedDB and the real WASM solver run with **simulated Chrome/cloud transport**, which is labelled on screen. A fixture pass is distinct from installed-extension validation and from real Convex write/readback (`scripts/verify-cloud.mjs`). See `Verification.md` and `UI Evidence/README.md`.

| Source | Purpose |
| --- | --- |
| `extension/content.js` | Shadow-DOM HUD: live decision, trays, collision-aware placement, recording messages |
| `extension/hud-style.js` | HUD stylesheet (PokerNow look, and the Paper and Night themes) |
| `extension/ui-core.js` | Shared formatting, cards, icons, honest solver wording, focus-preserving DOM patcher |
| `extension/review.html`, `review.css`, `review.js` | Atlas Journal: index, replay, notebook, archive dialog |
| `extension/adapter.js`, `hand-number.js` | Visible UI capture and the minimal public hand counter |
| `extension/engine.js` | Evaluator, simulations, public-log player metrics |
| `extension/history-core.js` | Lossless log parsing, merge, replay state, seat positions, decision points, prompts |
| `extension/history-db.js`, `recorder.js` | Durable storage, capture/backfill, close cutoff and retry queue |
| `extension/background.js` | Worker, validated messages, journal deep links, lifecycle events |
| `extension/decision-core.js`, `solver-*`, `solver/` | Range model, the table-first log fill, and the local DCFR solver |
| `extension/preflop.js`, `preflop-data.js`, `pushfold-data.js` | Preflop charts, chart ranges by seat and line, shove-or-fold equilibria |
| `extension/multiway.js` | The multiway model (three or more players after the flop) |
| `extension/error-log.js` | Atlas's error log, mirrored to the Mac helper's log folder |
| `convex/` | Schema, internal archive operations and authenticated HTTP actions |
| `scripts/` | Deployment, provisioning, cloud verification, checks, `cdp.mjs`, `ui-check.mjs`, `extension-check.mjs`, `build-preflop.mjs`, `build-pushfold.mjs` |
| `helper/` | The Atlas Helper for macOS: the same solver natively on many cores, and the error log on disk |
| `tests/` | Unit tests and the Chrome preview harness |

The workspace’s `Generation Scripts` folder holds the icon, package and UI-capture scripts.

## Earlier evidence

`Live Demo/` (1.1) and `Decision Demo/` (1.2) are real captures of the installed extension in a controlled PokerNow room, showing the **previous** interface. Their verification JSON files are authenticated Convex readbacks. The workspace copy also keeps the old fixture previews in `Previous UI (1.2)/`.

## Solver source and license

The solver is based on [b-inary/postflop-solver](https://github.com/b-inary/postflop-solver), pinned at `9d1509fe5077d019825f833eed04b16d342dfda1`, by Wataru Inariba, and is AGPL-3.0-or-later. The license, full vendored source, Atlas wrapper and build instructions ship with the extension, including in the ZIP.
