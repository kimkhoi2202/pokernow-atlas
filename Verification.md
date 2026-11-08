# Atlas 1.11.0: hands recorded from the table, unusual sizes answered at once, and every core — November 7, 2026

The user replied to the 1.10.0 notes: *"What if that from now on, we stop waiting for PokerNow and just record everything ourselves?"*; on PokerNow's log having the last word, *"That sounds good to me."*; *"people sometimes make weird bets, but rn it should match that bet with the closest one, right?"*; and *"Also increase the capacity of the helper for me. I'd say 5 times as what it is right now so that it can utilize more of my Mac's resources."* They also sent chrome://extensions → Errors: *An unknown error occurred when fetching the script.* (context *Unknown*, stack *:0 (anonymous function)*).

## What the evidence showed

- **What still waited for PokerNow in 1.10.0.** Three things: a hand the table's record could not follow (opened part way, a straddle); the journal and the card's review between turns, which read only PokerNow's log; and the recorder, which still fetched the current hand's log about every 5.5 seconds during every hand.
- **Unusual sizes.** 1.10.0 did not read a bet as its closest size. A bet the solved street did not have meant a new solve with that exact bet: on the flop as long as the first solve, on the helper check's turn 16 to 18 s (at `nice 15`, with the Mac under other load).
- **Capacity.** The helper used 16 of the Mac's 18 cores and allowed itself 12 GB; the largest flop since November 1 used 3.75 GB, so memory never limited a solve. 12 to 16 threads gave 15% and 19% (1.10.0). A run of 18 against 16 threads tonight is not reported: the Mac's load average was 25 to 50 from other work (pnpm, grep, file indexing, another browser), and the two runs differed by less than that noise.
- **The error.** Nothing in `atlas.log` or `helper.log` since 3:55 PM, and no *Atlas 1.10.0 started*: no PokerNow tab has been open since the update, and both logs are written only while one is. The message is the one Chrome showed in 1.9.1's reproduction of two Reloads 40 ms apart, where the background still started. Not reproduced in the user's Chrome 157; `scripts/reload-check.mjs` passes on 1.11.0.

## What changed

- **The table's record is saved with the hand** (`content.js`, `background.js`, `recorder.js`, `history-core.js`).
  - The content script sends the record with each observed frame, and whether the tab stayed visible all hand (`verified`). The recorder saves it on the hand as `tableEntries`, never in `rawEntries`, so PokerNow's log stays exactly as PokerNow wrote it, locally and in the cloud backup (which merges `rawEntries` by union and keeps other fields from the newer upload).
  - `derive()` reads `rawEntries` when the hand has any and `tableEntries` until then (`source`: `pokernow` or `table`). A hand read from the record stays *In progress* with no result (`net` and `endStack` are null) until the log arrives; the journal says so at the hand's end. Merging keeps the longer record.
  - Each line of the record carries when the table showed it (`table-log.js`, PokerNow's own timing format), so a past decision read from the record sees nothing after it (`solver-service.js`).
- **PokerNow's log once per hand** (`recorder.js`). While a hand is followed from the table in a visible tab (`tableHand`), polls leave that hand alone; it is fetched once it is over, like any finished hand. A hand without a record, or played in a hidden tab, is fetched during the hand as before, and your turn still asks for it at once when the record does not cover it. When the log arrives, `check()` compares it with the record (`agrees()`); a real difference is logged once per hand as a warning, and the log is kept.
- **Answers at once for unusual sizes** (helper 1.4.0; `solver/src/core.rs`, `helper/src/main.rs`, `solver-service.js`, `content.js`, `ui-core.js`).
  - `Spot::path_near` follows a line through the solved tree, reading a bet, raise or all-in the tree lacks as the one it has with the closest amount at that point, within a factor of 1.6. A request with `nearest: true` is answered from the kept street that way, with `near: [{step, real, tree}]`; it never starts a solve, and during a solve it is refused at once instead of stopping it.
  - On your turn after the flop, the card first asks for that answer (`quick`), shows it with *Their bet of 37 is read here as 33, the closest size Atlas had already solved. Solving the exact size now.*, then asks for the exact answer, which replaces it. If the exact answer cannot be had this time, the quick one stays.
- **Capacity** (`helper/src/main.rs`). `config.json` may give the helper every core (it was held to all but two). Defaults are unchanged for other Macs. On this Mac `config.json` was set to 18 threads and 38 GB (60% of 64 GB). Settings shows the helper as current only from 1.4.0.

## Validation

- `npm test`: 106 tests pass (101 before). New in `tests/table-record.test.cjs`: a hand reads the record (with when each line was shown, no result, no `rawEntries`) until PokerNow's log arrives, which then takes over unchanged, and a shorter record never replaces a longer one; with a hand followed in a visible tab, a poll asks PokerNow for nothing, the hand's log is fetched once the next hand is dealt and agrees, and a hidden tab's hand is fetched during it; a log that differs is kept and logged once; a past decision read from the record sees nothing after it. New in `tests/helper-session.test.cjs`: with helper 1.4.0 the quick request asks for `nearest`, its answer says which bet was read as which, nothing solved means no quick answer, and nothing is asked preflop or of helper 1.3.0.
- `npm run test:helper`: 15 of 15 pass on the host build and on the universal binary (3 new): their bet of 37 answered at once (1 to 2 ms) from the solved turn as 33; an answer at once refused in 5 to 18 ms during a solve, which then finishes; a new connection answers nothing at once and starts no solve. `cargo test`: 2 of 2.
- `scripts/ui-check.mjs`: 721 of 721 pass; with PokerNow refusing the hand's log, advice came from the table in 1.1 s. A first full run, while other work held the Mac's load average at 25 to 50, timed out once waiting for the fixture journal's list (*Journal 24px default font*, the same setup timeout as in 1.9.1); that scenario alone passed 26 of 26, and the full rerun passed every check.
- `scripts/extension-check.mjs`: 14 of 14 pass (the journal lists 8 recorded hands). `scripts/reload-check.mjs`: 9 of 9 pass. `npm run check` passes. The browser solver was rebuilt from the changed core.
- Not tested: the live PokerNow site, the user's Chrome 157, and the speed of 18 threads against 16 (the only run was under other load). The answer at once is checked on a turn spot; on a live flop it needs the street solved first (solved ahead, or an earlier decision on it).

# Atlas 1.10.0: advice from the table, flops solved ahead and kept, and lines outside the solved strategy — November 7, 2026

The user asked: *"the extension takes a long time to load the PokerNow logs. I think that PokerNow logs are behind. Do you think the extension can just see the hole card, board, and action live itself, and then reconcile with the PokerNow source of truth later? Because it's too slow for a live game. It also takes a while to solve the flop. Should we increase the helper's capability?"* They were still on 1.9.0 (every line in `atlas.log` since November 6 is tagged *Atlas 1.9.0*; there is no *Atlas 1.9.1 started*).

## What the evidence showed

- **PokerNow's refusals.** `atlas.log` has seven *too many requests* refusals between 1:09:59 and 1:11:28 AM (10, 10, 10, 20, then 10 s three times), and six more between 3:39 and 3:49 PM. Each one stopped every request for PokerNow's log for its wait. A hand's log could not be read during those waits, so a turn that needed it showed *Catching up with the hand log* for 10 to 20 seconds.
- **What waited for the log.** Since 1.7.2 Atlas filled the last action or two from the table (`fill()`), but only when PokerNow's log already had the hand and was at most one street behind. A new hand whose log had not been fetched, a log two streets behind, or any refusal left the decision waiting. On your turn Atlas also asked PokerNow for the hand at once, up to five times in 15 seconds, on top of the regular fetch about every 5.5 seconds.
- **Flop solve times.** The helper log's 134 flop solves since November 1 took 0.1 to 31 seconds at 26 MB to 3.75 GB (median 14.4 s, 81 of them 10 s or more); 26 of the 134 since November 1 stopped at the 30-second limit before reaching the 0.5% target. Starting the helper is not the cost: a ping answers in 7 to 9 ms (1.9.1).
- **Where a flop solve's time goes.** Recorded convergence curves (the gap after every iteration) on seven synthetic spots (five flops, two turns) built with Atlas's own ranges and menus, on this Mac (M5 Pro, 18 cores, 64 GB) at `nice 15` while the user was not playing. Measuring the gap costs 0.92 to 1.00 iterations. The old helper measured it every half second, which was every 2nd iteration on a 2.9 GB flop (208 ms per iteration) and every 4th on a 1.3 GB one. postflop-solver restarts its averaged strategy at iterations 16, 64, 256 and 1024 (its discounted CFR), and the gap jumps there: on a turn spot from 0.63% at 256 to 4.9% at 257, back under 0.5% at 314.
- **More of the Mac.** The helper used 12 of this Mac's 18 cores (6 *Super* and 12 *Performance* cores) because of a cap of 12. With identical iterations and measurements, a 2.9 GB single-raised flop took 35.8 s on 16 threads against 42.2 s on 12 (171 against 201 ms per iteration), and a 2.0 GB limped flop 45.2 s against 55.6 s (19% less). Compressed (16-bit) storage was slower on the 2.9 GB flop, 45.0 s, and needed 200 iterations instead of 190, so the helper keeps the uncompressed layout whenever it fits.
- **This afternoon's session** (3:13 to 3:55 PM, still 1.9.0): six more refusals between 3:39 and 3:49 PM; *Unexpected terminal node [river]* at 3:49 PM, the closed-street bug fixed in 1.9.1; and a live *Your hand has zero reach on this line [flop, bets 33%, 75%]* at 3:54:10 PM, on the second decision of a flop the helper had solved 8 s earlier (78 iterations, 3.2 s, 521 MB).
- **A new warning.** `atlas.log` at 3:28:55 PM: *helper: Your hand has zero reach on this line. Edit the ranges/tree. (×2) [river, …, journal]*, like 8:24:32 AM on a turn, and live on the flop at 3:54:10 PM. A replay on small river spots reproduced it: the line had a step the solved strategy never takes (a tiny bet the strategy never makes, then a shove the other range never makes), so nothing reached the decision.
- **Disclosure.** The first curve run started at about 3:54:35 PM at macOS background priority (`taskpolicy -b`) while the user was still at the table, and overlapped their last flop solve (3:55:10 to 3:55:20 PM; 92 iterations, 9.6 s, converged at 1.2 GB, in line with their earlier flops of that size). On this M5 Pro, background priority still shares the second tier of cores with the helper. It was stopped at 4:06 PM; every later benchmark and check ran after the user's last ping (3:55:34 PM), at `nice 15`, behind a check that waited while PokerNow pinged the helper.
- **A latent solver bug.** Re-solving such a spot in the browser stopped with *RuntimeError: float unrepresentable in integer range*. A debug copy of the solver showed the cause: a slice of regrets near 7.6e-38, whose 16-bit encoder (32767 divided by that) overflowed to infinity, which then reached `to_int_unchecked`. WebAssembly traps there; natively the value is silently garbage.

## What changed

- **The table's record of the hand** (`extension/table-log.js`, new).
  - `start()` begins a record from a fresh deal only: the cards out, only the two blinds in front (as posted, when PokerNow shows them), nobody folded with cards showing, and the first player to act marked as acting. Folded seats without cards are seats not in the hand. Antes are written when everyone posted the same amount. A straddle, a missed blind, a hand joined part way or an unknown button gives no record.
  - `advance()` reads each new frame: chips that went in are a bet, raise or call (an all-in for less too); a player whose chips and stack did not move checked if someone after them acted since, or the turn moved past them (PokerNow's `decision-current`, now read for every seat: `adapter.js` gives `acting`, `dealerSeat`, `smallBlind`, and each seat's `hasCards` and `away`). A frame with a stack moved but not its chips, or the reverse, waits. A new card closes the street (calls, checks, folds, an uncalled bet returned), kept only if every stack and the pot agree; with chips still showing it waits for the next frame, with none it ends the record. Two streets at once are only accepted when nobody can bet any more.
  - The record is written as PokerNow log lines (`entries()`); the content script follows the hand on every tick and sends the record with each solve. It is never stored; the archive keeps PokerNow's log.
  - `agrees()` compares PokerNow's log, as far as it goes, with the record: the button, the players in seat order with their stacks, then every blind, bet, call, check, fold and card. `solver-service.js` (`liveEntries`) uses the record while they agree, then `fill()` as before. A real difference is logged once per hand as a warning, and the log is used; a log simply further along than the record (the table drawn late) is used without a warning.
  - With the record covering your turn there is no urgent request to PokerNow. A hand the record does not cover is handled exactly as in 1.9.1.
  - So that a PokerNow page that differs from the fixture shows up: a record that stops part way logs *Atlas stopped following hand #N from the table (why)* at *info*, and three hands in a row seen from the deal, with you dealt in, that got no record log *Atlas could not follow the last 3 hands from the table (why)* once per tab (`why()` names the check that stopped it). Neither contains cards.
- **Helper 1.3.0** (`helper/src/main.rs`).
  - A connection may stay open: requests carry an `id`; answers carry it back. The street last solved is kept; a request for the same spot (board, ranges, pot, stacks, menus, your seat and cards, holds) whose line is in its tree is answered from it at once (`Spot::path_for`, `Spot::answer`). A request for another spot frees the kept street first. While a solve runs, requests for the same spot wait for it and are answered from it; a request for another spot replaces it, and the waiting requests are told *Waiting for the solver: another spot took the Mac helper*. Pings and log writes are answered during a solve.
  - `presolve` solves a street before your turn (the line may end with the other player to act) and keeps it.
  - The gap is measured by `next_check()`: after 8 iterations, then where the measures since the last reset (16, 64, 256, 1024…) predict the target, at most 60% further on and at least 3 iterations later; just before a reset when the gap may be under the target by then, otherwise about a sixth of the reset's iteration count after it. The old helper measured every half second and once before the first iteration.
  - Requests without an `id` (Atlas 1.9 and earlier) are answered as before, one per connection.
  - Up to 16 threads (all but two cores) instead of 12. `install.sh` writes 16 on this Mac and raises a `config.json` thread count an earlier install chose (at most 12 then); a count set by hand is kept.
- **The extension and helper 1.3.0** (`solver-service.js`). Live solves share one connection per hand (`ask()`); it closes a minute after the last answer. Background work (the journal, the card's review) keeps one connection per solve and waits while a live solve or a street solved ahead is pending; a live request cancels background work. `presolveAtlasDecision()` sends the street as it stands when the content script sees a new heads-up street with you in it and the other player to act, once per street, never over a live solve, with the same tree options as the solve (`treeOptions()`). Older helpers are used as before. Settings says *Update available* for a helper before 1.3.0.
- **Lines outside the solved strategy** (`solver/src/core.rs`, `solver/src/lib.rs`, `solver-worker.js`, `solver-service.js`, `ui-core.js`). On a zero-reach answer the solver also returns `locks`: walking the line, the first step no hand of its player takes (for the other player, no hand your cards leave possible) is held for all of that player's hands; otherwise a step of yours your hand alone would not take is held for your hand. `Spot::allocate` applies holds with postflop-solver's `lock_current_strategy`. Holds only move later in the line; `runHeld()` tries at most three times. The strategy's method line says what was assumed (`U.held`), on the card and in the journal. A line that still has no reach gets the Simple guide (*This line leaves the solved strategy…*), logged as *info*.
- **Vendored postflop-solver** (`src/utility.rs`): `encode_signed_slice` and `encode_unsigned_slice` store a slice whose encoder overflows (scale below about 1e-34) as zeros with scale 0. Documented in `solver/README.md` and `extension/solver/NOTICE.md`. The browser solver was rebuilt (`scripts/build-solver.py`, wasm-bindgen 0.2.105).
- **Smaller changes.** The Model tray's note on a provisional strategy and the *How Atlas advises* note describe the table record. The fixture (`tests/preview`) gained hand 14, whose log PokerNow refuses (429) three times, and passes the record and presolve requests to the emulated background.

## Validation

- `npm test`: 101 tests pass (86 before). New in `tests/table-log.test.cjs`: a heads-up hand followed from the deal reads as PokerNow logs it and gives the solver the same input; checks read from the turn passing a player, several steps to one frame; a half-updated frame waits and a contradicting street ends the record; a new card before the bets are swept waits; only a fresh deal starts a record, and `why()` names each refusal; the log decides where it differs (a step, the seats or stacks) and the record only runs ahead of it; an all-in bigger than the other stack is returned as PokerNow returns it; 600 random hands (2 to 6 players, raises, all-ins, several steps to a frame, half-updated frames, tables marking only your turn), where at every one of your turns the record equals the log and heads-up spots give the solver the same input; and the background giving chart advice from the record with no request to PokerNow, settling when the log agrees, and waiting (one warning) when the log says otherwise. New in `tests/helper-session.test.cjs`: live spots share one connection matched by id; older helpers get one request per connection without ids; a past decision waits for a live solve and for a street being solved ahead; a zero-reach line is solved again with the named step held and says so; the next street is solved ahead only with helper 1.3.0 and never over a live solve; the browser solver names the step to hold and answers once held (this test trapped before the encoder fix).
- Stress (scratch script): 10,000 random hands, 28,242 of your turns and 7,376 heads-up solver spots, with no difference from PokerNow's log.
- `npm run test:helper` (new, `scripts/helper-check.mjs`): 12 of 12 pass, on the host build and on the universal binary, with a scratch HOME. Among them: a turn solved ahead (320 iterations), the check after it answered from the kept tree in 27 ms with the same answer as a fresh solve, a bet not in the tree solved again, a newer spot replacing a running solve, a shove outside the strategy held and answered (call with the set), one-shot requests as Atlas 1.9 sends them, and a helper log without cards. `cargo test`: 2 of 2 (limits, gap schedule).
- Gap schedule, replayed on the seven recorded curves: never worse than the old schedule; 28%, 28%, 17%, 15% and 8% less on the five flops, 2% on a turn; within 6% of measuring exactly when the target is met.
- `scripts/ui-check.mjs`: 721 of 721 pass. New: with PokerNow refusing the hand's log (429, three times), the card gives the chart play from the table's record, without *Catching up* (1.8 s from the deal to advice in this run).
- `scripts/extension-check.mjs`: 14 of 14 pass. `scripts/reload-check.mjs`: 9 of 9 pass. A first full run had one real-extension failure: the journal listed 3 hands instead of the 8 of 1.9.1. A shorter pause before asking for a solve (0.3 s instead of 0.5 s), tried in this version, let your turn's request for the current hand cut in ahead of the backfill of earlier hands every time in this test's quick run of hands. The pause is back at 0.5 s, and the final run passed every check.
- `npm run check`: syntax and Convex TypeScript checks pass.
- Not tested: the live PokerNow site. The table's record follows the fixture's copy of PokerNow's markup; the turn marker on other players' seats, seats sitting out at the deal and the moment bets are swept are not verified on the live page, so the error log now says when a hand cannot be followed and why. Not tested in the user's Chrome 157 (Chrome for Testing 151 here).

# Atlas 1.9.1: safe reloads, one gate for PokerNow's log, a closed street left alone, and Atlas's whole decision between turns — November 6, 2026

After pressing Reload for 1.9.0 (10:59 PM), the user's Extensions page showed two errors: *Uncaught NetworkError: Failed to execute 'importScripts' on 'WorkerGlobalScope': The script at 'chrome-extension://fnkdaaghpmdohldlkaffhidokanjkdka/error-log.js' failed to load* (context `background.js`, line 1) and *An unknown error occurred when fetching the script.* They also asked whether the Mac helper should always run, whether the new errors were fixed, and for "the bot's decision on that hand as well" when stepping back.

## What the evidence showed

- **Where Chrome loads Atlas from.** The ID `fnkdaaghpmdohldlkaffhidokanjkdka` is the SHA-256 of this project's `extension` folder path, so the user's Chrome runs these files directly. The user's Chrome profile was not read (the sandbox blocks it, and nothing needed it).
- **Not a file-permission problem.** `error-log.js` was unchanged since 5:37 PM and readable. The macOS log had no file-access denial for Chrome between 10:57 and 11:01 PM.
- **A background did start afterwards.** The helper log shows pings every minute from 11:00 PM on. Two lines in `atlas.log` at 11:16 PM are tagged *Atlas 1.9.0*. But the line *Atlas 1.9.0 started* was missing.
- **Reproductions** (isolated Chrome for Testing 151 profile; the user runs Chrome 157):
  - 1.8.0 installed, files replaced with 1.9.0 in place, then Reload: 1.9.0 runs, with no errors.
  - A worker restarted without Reload keeps its installed scripts, so edits in the folder never mix versions before a Reload.
  - `error-log.js` unreadable during Reload: exactly the user's two errors, plus *Service worker registration failed. Status code: 15*. No background runs until the next Reload.
  - Reload pressed twice, 15 to 300 ms apart: the background runs 1.9.0 but has no *started* line, because the version was marked as announced before the line was saved. At 40 ms Chrome also reported *An unknown error occurred when fetching the script.* This matches the user's `atlas.log`.
  - Most likely cause: two reloads close together (Reload twice, or Reload then the Extensions page's Update). It is not proven in the user's Chrome.
- **PokerNow refusals.** Two 429s at 11:16:30 and 11:16:31 PM, the second doubling the wait to 20 s. A refusal set the wait, but the same poll went on to the next table and to a closed tab's hands without checking it. A regular poll also sent up to five requests back to back.
- **A new warning at 11:39 PM.** `atlas.log` gained *helper: Unexpected terminal node [river, …]* and *solver: Unexpected terminal node [river, in the browser after the helper failed]*. The helper log shows the same river decision solved at 11:39:12 PM, then a second river solve one second later that failed. A replay through `fill()`, `prepare()` and the WASM core reproduced it exactly. The other player checked, the user checked behind, and the table still showed the user's turn for a moment. `fill()` kept walking the acting order past the closed street and added *Vil checks*, which made the line check, check, check. The solver met the end of the hand before the line's last action. A fuzz of 4,142 random river decisions, including stale turns after a street closed, gave on 1.9.0:
  - 127 *Unexpected terminal node*, all this pattern;
  - 131 solver trees built for a street that was already over (they fail later as *Not a decision node*);
  - none of either with the fix.
- **The Mac helper's start-up.** Run the way Chrome runs it (`atlas-helper-launch`, a new process per message, logs redirected to a scratch folder): a ping answers in 7 to 9 ms. Building the tree and allocating memory took under 0.1 s, even for a 2 GB flop. Tonight's deep flops took 8 to 31 s at 1.3 to 3 GB (two hit the 30 s limit unconverged), against 1.7 to 2.7 s at 8 PM. The time is in the solve, not the start.
- **Disclosure.** That timing run (11:19:46 to 11:21:18 PM, three 30 s solves) overlapped the user's live flop solves at 11:20:29 and 11:21:09 PM. Both stopped at the 30 s limit unconverged. The first was already as large as the slow solves before it. Later heavy checks ran at macOS background priority (`taskpolicy -b`) or at `nice 15`, below the helper's `nice 10`.

## What changed

- **Reloading.**
  - `background.js` catches a failed `importScripts` (a `NetworkError` only; other errors still fail as before). It records the failure and reloads Atlas a second later, at most three times in ten minutes. A start that could not load registers no listeners, so the table gets *Receiving end does not exist*. The card shows that as *Atlas’s background is not running. Press Reload on Atlas in chrome://extensions, then reload this tab.*
  - The next good start logs a warning: *Atlas's background could not read error-log.js while starting; it reloaded itself*. After four failures it adds *three times, then waited for Reload*.
  - The version's first line is recorded and saved at once (`AtlasLog.flush`) before `atlas:errors-started` is set.
  - The card says *Reload this tab to reconnect* only when a Reload has cut the tab off.
- **PokerNow's log.** `recorder.js` sends every log request through `request()`:
  - at least 0.6 s after the previous one;
  - none while a refusal's wait lasts, so a refusal ends the poll, including other tables and closed tabs;
  - a regular poll stops before its next request when your turn asks for the current hand (`urgentWanted`);
  - your turn's poll fetches only the current hand, and closed tabs are left to the regular polls.
  - The wait is injectable, so tests run on a fake clock.
- **A closed street.** `fill()` adds nothing to a street the log has already closed, meaning everyone still in has answered the last bet, or all checked. `prepare()` ends the line at two checks in a row with *Waiting for a new decision*, which the card shows as *Catching up with the hand log*.
- **Between turns.** The card's review uses the live card's markup (`strategyHTML`): the play and size, the mix bar and each play's frequency when Atlas mixes, and the method line. Before, it showed only the top play.

## Validation

- `npm test`: 86 tests pass. New: a river the log has closed while the table still shows your turn (no added line, no solve), `AtlasLog.flush`, a refusal ending the poll (one request, one 429, a 10 s wait), requests 0.6 s apart, a catch-up poll giving way to your turn, your turn's poll fetching only the current hand, and the *background is not running* wording. The four new recorder tests fail on the 1.9.0 recorder, and the closed-street test fails on 1.9.0's `decision-core.js`.
- `scripts/reload-check.mjs` (new, isolated profile): 9 of 9 pass. On the 1.9.0 extension, 8 of 9 fail: the *started* line is lost after a double Reload, and no background runs after an unreadable file.
- `scripts/ui-check.mjs`: 720 of 720 pass. New: the review block equals the live block for the same spot (play, sizes, mix, method), and an earlier decision worked out between turns shows its method line.
- `scripts/extension-check.mjs`: 14 of 14 pass.
- Under load (the user playing, so checks ran at background priority or `nice 15`), two earlier full runs each timed out once in a fixture journal's setup. That setup seeds and uploads the test archive inside the page, which the real journal never does. Alone, each scenario passed (24 of 24 for the stress library), and the final full run passed every check.
- Not tested: the user's own Chrome 157. The reload behaviour was reproduced in Chrome for Testing 151.

# Atlas 1.9.0: your decisions between turns, and a simpler journal — November 6, 2026

The user asked for two things. First: "even if I folded, it should still show the action that I should have taken so that I know whether what I did is right or not", and arrows to "go back and forth … to see the previous actions (pre-flop, flop, turn, river, etc.) and previous hand … live in a match because sometimes, I just make decisions before the bot would have time to calculate everything." Second, through the emil-design process, a simpler and sleeker journal: "this hand history bar doesn't separate out the game, making it super confusing", and "I couldn't see the board … Can the bot even see the board?"

## What the journal showed

- **Games were not separated.** The index grouped hands by day and table, under a 13-px caption. But every game was titled *PokerNow table*: the recorder reads `.owner-table-name`, which PokerNow does not have, and falls back to that string. Two games on the same day therefore looked like one list, with hand numbers starting over partway down.
- **The board looked missing.** In the user's hand #14 (an all-in preflop with a full run-out), the replay opened at step 1. There, the stage showed five filled grey placeholders, which look like blank cards. The board appeared only after stepping to the flop, and in the action list below the fold. The recorder and the solver always had the board: each street's cards come from PokerNow's log ("Flop: [K♦, 9♣, 4♥]") and from the table.

## What changed

- **Card: your decisions between turns.**
  - When your turn ends, or you fold, the card keeps the decision you just made: where it was, Atlas's play and what you did, in one sentence shared with the journal (`U.youVsAtlas`).
  - **←** and **→** step through up to 60 decisions from the last 25 hands at the table. They are not active on your turn, while you type, or on Atlas's own arrow controls.
  - A decision made before Atlas had advice is worked out between turns (`atlas:decision-review`). It runs as a background job, which the helper refuses while a live solve runs ("your current spot comes first"); the card asks again after four seconds.
  - Right after a turn, the review stays hidden until the list has been reloaded (`reviewFresh`), so the card never shows the decision before the one just made.
- **Live spots first, one past decision at a time.**
  - The browser solver ran one solve at a time, in order of arrival. Stepping back through six decisions queued up to six background solves. The decision on screen waited behind the ones skipped past, and a live spot on your next turn would have waited behind all of them.
  - `solver-service.js` now keeps two queues (`browserTurn`): live jobs run before queued background jobs (journal and card reviews), and a running job finishes first.
  - The card asks for one past decision at a time, 0.5 seconds after you stop on it (`checkReviewSoon`), and then for whichever decision is on screen.
- **Card fix: answers that landed on a stale list.** Found by the capture: *A decision made before Atlas had advice is worked out between turns* failed in 2 of 3 runs, even with a 120-second wait. A timing trace showed the solve answering after 18.9 seconds while the card stayed on *Working this spot out…*. The card reloads its decision list on log updates, which replaces every object. The answer was written to the old object, and the reloaded list had none until the next reload. Answers are now matched by decision id, and a reload carries over answers already received. Afterwards: 5 of 5 runs passed, worked out in about 18 seconds.
- **Card fix.** The sentence's tone classes are now prefixed (`v-same`, `v-mix`, `v-differs`). A bare `mix` picked up the strategy bar's style (0.4em tall, overflow hidden), so the line for a play that was part of Atlas's mix could not be read. The journal had the same clash during the build and uses the same prefix.
- **Journal: games.**
  - Hands are grouped into sittings: one table, with a new game after a gap of more than three hours.
  - A game is named by its start time (*Game at 7:46 PM*), or by its real name when one was read. Its heading gives the day, the hand count and, with results showing, the total.
  - Games are `h2 > button[aria-expanded]` disclosures. The game you are on starts open. While searching or filtering, every game with a match opens, and its heading still closes it. → and ← open and close a game from the keyboard. J/K walk through closed games and open them.
  - The table filter is gone.
- **Journal: the board.**
  - With results showing, rows show the final board, and a hand opens at its last step, with the whole board and the result.
  - Undealt streets are dashed outlines instead of filled grey cards.
  - With Hide results on, rows show no board and no result, and a hand opens at step 1, as before.
- **Journal: your decisions.**
  - *Model check* became **Your decisions**, above Notes.
  - The hand's decisions are worked out automatically, one at a time, starting with the one on screen. A spot waiting for the solver is asked again after four seconds, as often as it takes. A failure is retried once after eight seconds. An unsupported spot is final.
  - Each row says *Matches Atlas*, *In Atlas’s mix* or *Differs from Atlas* (from `U.verdictOf`) once the replay has passed your action. Choosing a decision takes the replay to that moment.
  - *Solve again* sits under Assumptions.
  - Decision items now carry their replay step and your action's step (`reviewItems`: `point`, `step`, `did.step`). This keeps what you did hidden with results hidden until the replay passes it.
- **Journal: removed.**
  - The *Reviewed* toggle and the *To review* filter. Stored `reviewed` flags are kept and not shown.
  - The masthead theme button. The theme stays in Archive → Display.
  - First and last buttons, and the step counter. Home and End still work, and *End of hand* jumps to the end.
  - The long note prompts. The placeholder is one line.
  - *Try again* after a failed load: the journal retries on its own, 2 seconds doubling to 30.
  - Export moved into Hand details.
- **Polish.**
  - Buttons press to `scale(.96)`. Hover fills fade in over 150 ms, and transitions are off for the two frames of a theme change.
  - The street buttons have 40-px hit areas, and replay buttons are 40 px (44 px for play).
  - Short text uses `text-wrap: pretty`, and long game names stop at two lines, with the full name in a tooltip.

## Design review (emil-design: foundations + typography → polish → review)

| Before | After | Why |
| --- | --- | --- |
| Games grouped under a 13-px caption, all titled *PokerNow table* | A game per sitting, named by start time, with day, count and total; disclosure headings | Hierarchy: the game is the unit a player remembers. A name that repeats separates nothing. |
| Five filled grey placeholders at preflop; the board only after stepping | Board in each row; the hand opens at its end when results show; dashed slots for undealt streets | A filled card shape reads as a card that failed to load. An outline reads as "not dealt yet". |
| *Analyze decision* button per decision | Worked out automatically, one at a time | The user asked for recovery and work to happen without clicks. |
| Star, Reviewed, Export, newer, older | Star, newer, older; Export in Hand details | One clear action. Rarely used actions recede. |
| Five transport buttons, scrubber, step counter | Previous, play, next, scrubber, streets and *End of hand* | Hierarchy is subtraction. The street buttons already jump. |
| Three paragraphs of placeholder prompts in Notes, above the model | One-line placeholder; Your decisions first | The model's verdict is the page's main content. |
| Bare `mix` tone class on the review sentence | `v-mix` | It collided with the strategy bar, which hid the sentence. |
| Game headings inert while searching | They close and open while searching too | Inert controls that look interactive are a correctness bug. |

Review verdict after fixes: **ship it**. Remaining nits, not changed in this release:
- The scrubber thumb and fill still animate `left` and `width`, as before.
- The theme can flash Paper for a frame on first load, because extension pages cannot run inline scripts.

## Validation

- `npm test`: 80 tests pass. New tests cover the shared sentence, each decision's replay step, and live-first browser solving (a live job runs after the running background job and before queued ones; a failure reaches its caller and the queue continues).
- `scripts/ui-check.mjs`: 718 checks pass, 0 fail. New scenario: *1.9: your decisions, reviewed between turns* (2000×977, 11 checks). Updated: the not-your-turn check allows a past decision only inside its labelled review. Journal checks now cover games (three tables become three games with their hand counts; only the newest starts open; headings open and close, also while searching), boards and results hidden in rows with results hidden, opening at the end with the whole board, automatic decisions with what you did, and the night theme from Archive → Display.
- `scripts/extension-check.mjs`: 14 checks pass, 0 fail. The journal now works out unsolved decisions itself, which could hide a failure to save the live answer. So the check now requires the saved river analysis to have been solved before the journal was opened.
- Before release, the user's on-disk logs showed:
  - Their Chrome still ran Atlas 1.8.0. Every line was tagged 1.8.0, including the 7:45 PM "Invalid all-in amount" warning that 1.8.1 fixed.
  - The helper solved flops in 1.7 to 2.7 seconds, converged.
  - One PokerNow rate-limit refusal at 8:31 PM was retried automatically.
- Not tested: the installed copy in the user's own Chrome. The extension-check profile loads a sanitized copy; `chrome-extension://` pages in the user's profile are not automated.

# Atlas 1.8.1: the card grows out of the Atlas button at every table size — November 6, 2026

After 1.8.0, the user asked why the card was not at the bottom right of a full-table window. They then reversed 1.7.3's corner: "It doesn't matter if there are more people at the table, Atlas should be expanding from the icon for me like the normal UI that we've been having for the heads up games." They also asked whether a loaded Atlas updates inside a live game, how to tell that the Mac helper runs, and that the error log really be written.

## What the screenshot showed

At 7:31 PM the card stood at x 1542–1847 in a 2000-px-wide window, its right edge on PokerNow's betting area (21 px inside the game area). Auto in 1.8.0 would have put it at x 1686–1992. So the card was pinned by an earlier drag, and it stood on the betting area, which was empty because the user had folded. The tab was on 1.8.0: it asked the helper for a turn and a river solve at 7:36 and 7:37 PM, which a copy cut off by the extension's Reload cannot do.

## What changed

- **Placement.**
  - Auto docks on the Atlas button at every wide size: the card's top-right corner on the button's, growing out of it.
  - Only zones of weight 9 or more limit the dock: the board, your seat, the betting area including the raise panel, and the control columns. Seats no longer do, so beside a full table the card may cover the end of a seat near the button.
  - The card ends above the betting area and scrolls inside, so it never moves when your turn starts.
  - It narrows to no less than 18em only to clear the board.
  - Trays lengthen it downwards.
  - It falls back to clear space only when the column leaves under 200 px.
  - 1.7.3's corner placement (`corner()`, `placeCorner()`) is removed.
- **Pins.** Pins from earlier versions are cleared once (`uiVersion` 7). The chosen look and the open or minimised state are kept.
- **Settings.** Settings shows the Atlas version the tab runs and the Mac helper's version. It also says the helper is started by Chrome for each solve and does not stay open.
- **Error log.** It writes one info line per new version ("Atlas 1.8.1 started; failures are logged here"). Its copy at `~/Library/Logs/Atlas Helper/atlas.log` therefore appears as soon as a PokerNow tab pings the helper, instead of waiting for the first failure. The Settings count shows errors and warnings only.
- **All-in fix.** An all-in larger than the shorter stack is now passed to the solver as an all-in of that stack. The user's live log at 7:45 PM showed a river refused twice with "Invalid all-in amount: 30000 (expected: 28500)": a 300-chip shove against 285 behind. The Simple guide answered both times, as 1.8.0's fallback intends.
- **Test table.** Its simulated Chrome reports the manifest version.

## Validation

- `npm test`: 74 tests pass, including the all-in regression against the real WASM solver. `npm run check` passes.
- `scripts/ui-check.mjs`: 688 checks pass, 0 fail.
  - Every wide size expects the card on the Atlas button (top-right corners within a pixel, the button hidden under it), with its trays.
  - The *full table (2000×977)* scenario checks:
    - the card docked whatever seats sit beside it;
    - no betting button, board card, hero card or control covered;
    - no move when the turn starts;
    - players and settings trays;
    - the version row in Settings;
    - text size L;
    - a drop onto the buttons standing on top of them;
    - Auto returning to the button;
    - a 1.8.0 pin cleared once.
  - The docking scenario checks the 1024×768 and 1440×900 full tables on the button.
- `scripts/extension-check.mjs`: 14 checks pass, including the real extension's card growing out of the Atlas button.

## Not validated in this session

- **The user's own Chrome.** The user needs to press Reload, then reload the PokerNow tab.
- **Seats covered at the user's full table.** At their window the docked card covers the right end of the seat beside the button (name and stack) and the top of the seat below it. The user accepted that.

# Atlas 1.8.0: automatic catch-up, an error log, chart ranges, a multiway model and grids — November 6, 2026

At the table the user asked for four things:
- Remove the header's hover fill, since it looked like a button.
- Make catching up with PokerNow's log automatic, with no *Try again*.
- Log every error in the background and check for new ones.
- Implement every open item from the status answer: a multiway model, seat-aware ranges, more flop sizes, deeper preflop, a range grid, out-of-date text and the testing limits. A Windows helper was dropped, since the user and their friends all use Macs.

## What changed

- **Header.** `div.ctx:hover` no longer gets the hover fill. The grab cursor stays, and the keyboard focus ring is unchanged.
- **Catching up.**
  - *Retrying.* The card never shows *Try again*. A spot waiting for the log is rechecked for as long as it lasts: every 1.5 s for 30 s, then every 3 s, then every 6 s. Retryable failures are retried after 2, 4, 8 and 16 s. The Hands tray lost *Sync now*, and its PokerNow log status says when the next automatic retry is.
  - *Closing a street from the table.* When the table has dealt the next street, `fill()` closes the street the log has not. Everyone still in owes a call, check or fold in acting order. Then comes the new board line. The lines are kept only if every bet, fold and stack, and the pot, match the table.
  - *Rate limits.* The recorder backs off by Retry-After, or 10, 20, 40, then 60 s on repeated 429s; other failures wait 5, 10, then 15 s. Before, any 429 meant a flat 60 s with nothing fetched, which is exactly when a card stuck on "Catching up". Urgent fetches are 1.2 s apart, at most five in 15 s, and 3 s apart for ten minutes after a 429.
  - *Solver failures.* They no longer end in an error card. The failure is logged, the browser solves the turn or river if the helper failed, and otherwise the Simple guide answers.
  - *Replaced helper solves.* A helper solve replaced by a newer spot used to leave its request unsettled, because Chrome does not report our own disconnect. That held the card on *Solving…* until Chrome gave up. It now settles at once, and a guard timer catches a helper that hangs.
  - *Browser solves.* They queue instead of failing with "Another solve is running".
- **Error log** (`extension/error-log.js`). The background worker, the table, the journal, the recorder (PokerNow log and cloud), the solver and the helper all record failures:
  - Storage: 400 lines in `chrome.storage.local`, separate from hands, notes and the upload queue. A repeat within ten minutes is counted on one line.
  - Privacy: cards are stripped from every message.
  - Viewing: Settings shows the last day, with export (JSON) and clear.
  - On disk: helper 1.2.0 takes `{type:'log'}` and appends to `~/Library/Logs/Atlas Helper/atlas.log`, rolling over at 1 MB.
  - Long waits: a wait of more than 30 s on one spot is logged once.
  - Failed solves: the log says whether a range typed in Settings was involved.
- **Your hand in your range.** It is added at a small weight to typed ranges too. In the live log (below), a turn at 5:11 PM still failed with "Your hand is outside the selected range" on 1.7.3. 1.7.2 already handles that for Atlas's own estimate, so a typed range is the remaining way in. A typed group that already covers the hand keeps its weight, because the solver parses groups last to first.
- **Chart ranges** (`preflop.js` `lineRange`, `decision-core.js` `estimatedRange`).
  - *Starting range.* Each player's range starts from the chart for their seat and preflop line:
    - opens by seat, including raises over limpers;
    - calls and 3-bets against early and late opens;
    - squeezes;
    - calls of 3-bets and 4-bets;
    - cold 4-bets and 5-bets;
    - limps and big-blind checks;
    - every heads-up line.
  - *Adjustment.* The width is scaled by the player's VPIP or PFR against a chart player's at that table size (`EXPECTED`). The ratio is shrunk over a 40-hand prior and held between 0.5 and 2. Widening adds the strongest hands that would not have taken a stronger line; narrowing drops the weakest.
  - *Fallback.* Lines the charts do not describe keep the statistics-only estimate.
  - *Effect.* On a 6-handed button open with a big-blind call, the flop ranges went from 22% (button) and 45% (big blind) to 41% and 36%.
- **Multiway model** (`extension/multiway.js`), for three or more players after the flop. It values every play by simulation (5,000 deals) against every opponent's range.
  - *Plays:* check, or bet a third or three quarters of the pot. Against a bet: fold, call, or raise to three times it.
  - *Folds:* the players who must answer fold together as often as the bet's risk over the pot after it, α, each folding α^(1/k) of their range, weakest first. Strength is equity against a random hand over the cards to come, or the made hand on the river.
  - *After that:* showdown. Later betting, opponents' raises and side pots are left out.
  - *Ties:* plays within two standard errors of the top value go to the one risking fewer chips. This removed a near-even bluff raise with ace high facing a bet and a call. Each spot takes about 20 to 40 ms.
- **Flop menu** (helper 1.2.0). Two sizes on the flop (a third and three quarters of the pot, all-in raises), and three quarters with all-in on the turn and river inside the tree.
  - New fields `turnSizes`/`riverSizes` in the solver input.
  - Helpers before 1.2.0 ignore those fields, and two sizes on every street do not finish live (below). The extension therefore keeps the one-size flop for them.
- **Preflop.**
  - *Shove-or-fold.* `scripts/build-pushfold.mjs` computes shove-or-fold equilibria at 4 to 15 big blinds for 3 to 9 players. It uses fictitious play over the equity table, one caller (no overcalls), equal stacks and no antes. A seat's range depends only on the number of players behind, so one table serves 3 to 10 players; the script checks that for every table size.
  - *Facing a short shove.* A short shove is priced against that seat's equilibrium range.
  - *Opens:* 2, 2.2 and 2.5 big blinds by depth.
  - *New lines:* a raise after your limp is priced against the raiser's range, and 4-bets and 5-bets between other players are covered.
- **Grids.**
  - *Solver output.* The solver core gained `grid()`: every hand's strategy at the decision and both ranges there (the share of each class's live combos reached), by class. The WASM build and the helper return it.
  - *Model tray.* It draws a 13×13 grid:
    - on a solve, your strategy, your range or their range;
    - preflop, the chart (every chart answer carries one);
    - for the multiway model and the Simple guide, each opponent's range.
  - Your hand is outlined.
- **Out-of-date text.** The Model tray's text before a decision, the reason mappings for "from the flop" and "from the turn", the README and `solver/README.md` now describe 1.8.
- **Placement.** A card leaving Atlas's button was placed at its narrowed dock width (271 px at 1024×768) and landed at 280 px. That caused the 1 × 6 px overlap with the first board card on a full table. It is now placed at its natural width, and `place()` measures layout size, which the unfold animation does not shrink. Separately, a previous spot is no longer kept when it touches a protected zone and the best spot does not.
- **Rechecks.** A recheck no longer hides advice. A retry timer set while a spot waited for the log could fire after the advice had arrived, and start a redundant solve that showed *Solving…* (and hid the grid) for a second or two. It now rechecks only a spot still without advice. A play already on screen also stays while the same spot is rechecked. This was found as an intermittent UI-check failure: 1 in 3 runs before the fix, 0 in 6 after.
- **Test table.** It renders PokerNow's raise panel (its own classes and stylesheet, 40 × 4.7 rem) and loads the new files.

## Measurements

Flop menus on this Mac's helper (12 threads, limits sized by the helper itself; test solves ran with a scratch home folder, so the user's helper log was untouched). Ranges are the charts' widest common lines: button open 41% against a big-blind call 36%, and cutoff call of a 3-bet against the button's 3-bet.

| Spot | One size (1.7.3) | Two flop sizes, ¾ later (1.8) | Two sizes every street |
| --- | --- | --- | --- |
| BTN vs BB, K♥7♦2♣ | 28.4 s, 0.49%, 1.1 GB | 30.3 s, 0.61% (rough), 1.8 GB | 32.1 s, 9.7%, 5.6 GB |
| BTN vs BB, J♥T♠9♥ | 10.1 s, 0.48% | 15.2 s, 0.49% | 30.6 s, 4.2% |
| BTN vs BB, 8♣8♦3♠ | 13.7 s, 0.46% | 19.4 s, 0.50% | 31.2 s, 7.2% |
| 3-bet pot, A♠5♠4♠ | 1.0 s, 0.24% | 1.1 s, 0.29% | 3.3 s, 0.42% |

Gaps are % of the pot, with a 0.5% target. With a 1% target the K-7-2 spot still took 26.7 s, so the target stays at 0.5%.

- **Shove-or-fold.** The build's heads-up check gives 58.1% shove and 37.3% call at 10 big blinds, matching `preflop-data.js`. At 10 big blinds, by players behind:

  | Players behind | 8 | 7 | 6 | 5 | 4 | 3 | 2 (button) | 1 (small blind) |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Shoves | 8.7% | 10.0% | 12.5% | 14.8% | 19.4% | 25.1% | 32.6% | 58.1% |

  The big blind calls a button shove with 24.0%.
- **Multiway model, three-way flop 8♥9♦2♠ after a button open.**
  - A set, checked to: bet 113 (+211 chips) over bet 50 (+185) and check (+135).
  - An open-ender, checked to: bets about +63, check +47.
  - 4-3 offsuit, checked to: check, because the bets are within the margin.
  - Ace-king high facing a bet and a call: fold. The call is −43; the raise is +8 ± 4.7, a tie, so fold wins.
  - A set facing the same: raise.
  - Top pair in the big blind facing a bet: call, because the raise is within the margin.

## The live log (helper.log, November 6, PST)

- **1:29 to 1:30 PM:** turn, river and flop solves, all converged.
- **4:39 PM:** a river not solved: "Your hand is outside the selected range".
- **4:43 PM:** turn 4.2 s and river 0.0 s, converged.
- **5:09 to 5:13 PM:** eight solves converged:
  - flops at 17.3 s (1.76 GB), 4.3 s and 7.1 s;
  - turns at 0.2 s, 1.0 s and 0.0 s;
  - rivers at 0.0 s, including one with a one-big-blind minimum bet.
- **5:11 PM:** a turn not solved, with the same "outside the selected range" error.

The 5:13 PM screenshot shows 1.7.3's corner placement, so the 5:11 error came from 1.7.3, where only a typed range explains it. 1.8 adds your hand to typed ranges too and logs whether a typed range was involved. No other failures appeared.

## Validation

- `npm test`: 73 tests pass. They cover:
  - closing a street from the table, and refusing a missed raise, a stack mismatch or a different flop;
  - chart ranges by line, and their history adjustment;
  - shove-or-fold by players behind, opens by depth, and chart grids;
  - the multiway model (plays, folds by minimum defence, ties, waits, routing and fallback);
  - the error log (repeats, card stripping, cap, clear, mirror) and the recorder's backoff (Retry-After, doubling, cap, reset, urgent spacing);
  - helper menus by version, and typed ranges.
- `npm run check`: syntax checks pass, and Convex passes TypeScript checks.
- `cargo test` (helper) passes.
- The universal helper (arm64 and x86_64, ad-hoc signed) answers `--check`, ping and log, and solves a flop with the grid through native-messaging framing.
- `scripts/ui-check.mjs`: 689 checks pass, 0 fail. The new *1.8* scenario (2000×977) checks:
  - no hover fill;
  - the strategy grid with Q5s outlined, the range switch and their range;
  - the card clear of the table with the grid open;
  - the preflop chart grid;
  - the Multiway label, table and opponent grids;
  - no Try again or Sync now while the log trails, and the advice arriving on its own;
  - the Settings error log;
  - the raise panel never covered at 2000×977 or 1440×900.

  The docking scenario checks the 1024×768 full table again; the card covers no board card, seat, button or control.
- `scripts/extension-check.mjs`: 14 checks pass in an isolated Chrome for Testing profile with the real unpacked extension. That profile has no Mac helper, so it exercises the browser solver and the new background files.

## Not validated in this session

- **The user's own Chrome.** Its profile is not readable from here, so 1.8 is checked on the fixture and in the isolated profile. The user's Chrome runs 1.8 after **Reload**.
- **PokerNow's real 429 responses.** Whether they send Retry-After is unknown. The backoff is tested against a fake server, and the new error log will show real refusals.
- **The multiway model against a multiway solver.** None exists here. It is a stated model (minimum-defence folds, then showdown), not an equilibrium, and is labelled as such.
- **Helper 1.2.0 on the friends' Macs.** Until they run `sh helper/install.sh` again, Atlas keeps the one-size flop there.
- **The raise panel's inner markup.** It is reconstructed with PokerNow's class names; its size comes from PokerNow's stylesheet.


# Atlas 1.7.3: the card stands in the bottom-right corner — November 6, 2026

At a live table the user asked why the card sat in the bottom-left over PokerNow's chat ("is it because it'll cover the poker board?") and asked for it to default to the bottom-right corner of the window. Their screenshots showed the reason for the old spot. On their turn PokerNow puts *Your turn*, the extra-time button and CALL / RAISE / CHECK / FOLD in that corner, so 1.7.2 reserved it. With the right side full of seats and no room under Atlas's button, the clearest remaining spot was the chat. The card they had dragged into the corner would have covered FOLD and CHECK on their next turn, because a pinned card was placed exactly where it was dropped.

## What changed

- **The corner is Auto's first choice** (`corner()` and `placeCorner()` in `content.js`). The card's right edge sits at the window's 8 px margin and its bottom edge on PokerNow's betting area, so the play is right above the buttons it refers to.
  - It may rise until it would reach the board, your seat, PokerNow's controls, Atlas's button, the pot, or another player's stack, cards or bet. Stacks and cards are measured by their contents: PokerNow's stack box is 119 px wide around a 53 px number.
  - An empty end of a seat, or the tail of a long name, may sit under the card.
  - The corner is taken when it leaves at least 14em (200 px minimum), as docking required. Taller content scrolls inside the card with the header and section buttons pinned.
  - The decision is made at the card's own width (20em, 24em with a tray). Judging it at a docked card's narrowed width made the card flip between the corner and the button between streets at 1280×800 with a 24 px font.
  - Trays lengthen the card upwards from the betting area. They stop below the seats above when that leaves 260 px, and never reach the board, your seat, PokerNow's controls or Atlas's button.
  - Otherwise the 1.7.2 order applies: on Atlas's button if there is room, otherwise the clearest spot. Bottom spots in that fallback also stand on the betting area.
- **The betting area is all of it.** PokerNow positions `.action-signal` (*Your turn*) and `.suspended-action` (extra time) absolutely above `.game-decisions-ctn`, outside its box (`top:-4.1rem` and `bottom:4.1rem` in PokerNow's stylesheet). The zone is now the union of the container and its visible parts. While the raise panel is open the label rises with it and is left out, so the card does not move while you size a bet.
- **It does not move when your turn starts.** Atlas keeps the largest betting area seen at the window size, and stands the card on it between turns. Before the first turn at a size, it estimates the area from PokerNow's own anchor: the empty container's bottom-right corner, and 24 × 7.7 of PokerNow's rem.
- **Pinned cards never cover the betting area.** Dropped on it, a card or the minimised pill stands on top of it instead.
- **Preferences.** `uiVersion` 6 clears an earlier pin once, so the card starts in the corner. The look and the open or minimised state are kept.
- **Fixture fidelity.** On your turn the fixture now renders PokerNow's *Your turn* label and extra-time button, positioned by PokerNow's stylesheet.

## Placement measurements

Fixture with PokerNow's stylesheet, facing a bet, real WASM solver, CSS pixels. At 2000×977, the user's window, the fixture's seats match the user's screenshots to within a few pixels.

| Window | Table | Card (left–right, top–bottom) | Betting area top | Result |
| --- | --- | --- | --- | --- |
| 2000×977 | heads-up | 1712–1992, 516–718 | 724 | corner |
| 2000×977 | full ring | 1712–1992, 516–718 | 724 | corner; Seat 10's stack ends at 1650 |
| 2000×977, text L | full ring | 1678–1992, 495–718 | 724 | corner; Seat 10's name ends at 1676 |
| 1440×900, 1280×800, 1680×1050, 1920×1080 | heads-up | right edge at width − 8 | — | corner |
| 1440×900, 1280×800, 1680×1050, 1920×1080 | full ring | x = 8, bottom-left | — | Seat 10's stack sits in the corner's column, right above the buttons |
| 1024×768 | heads-up | docked on the button | 523 | the board reaches the corner's column |
| 1280×800, 24 px font | heads-up | docked on the button | 573 | the 20em card's column reaches the board |

Before the first turn at 1990×970, the estimate put the card's bottom at 709. On the turn it stood at 713, on the betting area at 719.

## Validation

- `npm test`: 60 unit tests pass. `npm run check`: extension and maintenance scripts pass syntax checks, and Convex passes TypeScript checks.
- `scripts/ui-check.mjs` (fixture, through `Generation Scripts/capture-ui.mjs`): 673 checks pass, 0 fail.
  - The size loop now expects the corner at 1440×900 and 1280×800, and the button at 1024×768 and with a 24 px default font, where the corner is too tight. Trays stay in the corner and grow upwards.
  - The new *corner on a full table (2000×977)* scenario covers: the corner with a full table; no button, card, control, stack or bet covered; no move when the turn starts; the first-turn estimate within 12 px; players and settings trays; text size L; a drop onto the buttons standing on them; Auto returning to the corner; and a 1.7.2 pin cleared once.
  - The docking scenario moved to 1024×768, where the card still grows out of the button. The full-table fallback stays at 1440×900: the card opens in clear space covering no seat, control, board or hero card, and returns to the corner when the seats empty. The fixture shows seats with a style change, which Atlas notices on its next two-second check, so that check now waits for the move instead of a fixed 2.6 s.
- `scripts/extension-check.mjs` (real unpacked extension in an isolated Chrome for Testing profile, PokerNow hostnames mapped to the fixture): 14 checks pass, including the card standing in the corner on the betting area.
- One full run hit a timeout loading the journal list at 390×844. The journal did not change, and the scenario passed 22 of 22 on two reruns and in the final full run.

## Not validated in this session

- The user's own Chrome. Its profile is not readable from here, so the placement was checked on the fixture at the user's window size, which reproduces their table, and in the isolated extension profile.
- PokerNow's raise panel, which the fixture does not render. Its rules (`.raise-controller-form`, 40 × 4.7 rem, inside the betting container) come from PokerNow's stylesheet.
- At 1024×768 with a full table, the fallback card overlaps the first board card's corner by about 1 × 6 px, exactly as 1.7.2 did there.

# Atlas 1.5.1: the card grows out of the Atlas button — October 25, 2026

The user asked for the open card's top-right corner to sit on the Atlas button's top-right corner, "so it's like the Atlas button expands out into that card", and asked whether the card would then hide the table. They also asked why the cards looked odd in a fixture screenshot, what "rebuilt from PokerNow's stylesheet" meant, and agreed that shares should read 100% only when they are.

## What changed

- **Docking.** On wide windows the open card's top-right corner is placed on the Atlas button's top-right corner (`dock()` in `content.js`), and the button hides under the card.
  - The card grows out of the button's square from that corner: a 200 ms scale, with the contents fading in after 45% so nothing is seen squashed. **−**, **Esc** or the toolbar shrink it back into the button.
  - Reduced motion skips both animations.
  - Focus moves to the card's **−**, which sits in the button's corner, and returns to the button on close.
- **Clearance first.** The card docks only when the column under the button stays clear for at least 200 px of every seat, the pot, the board, your seat and the betting buttons.
  - Taller content scrolls inside the card, with the header and section buttons pinned.
  - The decision depends only on the table, never on the street's card, so the card does not dock and undock between streets.
  - The card may narrow to 18em so its left edge clears the board. At 1024×768, for example, it is 271 px wide instead of 280.
  - With a tray open it extends downwards. It stops above the seats when that leaves 260 px, and never reaches the board, your seat or the buttons.
  - Otherwise the earlier placement applies, and the button stays visible in its pressed state. That happens when a player sits under the button, when the card is pinned, or on a small window.
- **Shares.**
  - The headline, legend, ticker, minimised readout and journal verdict now use whole percentages, with a decimal near either end: `99.6%`, `>99.9%`, `0.3%`, `<0.1%`.
  - Only a truly pure line (exactly 100%) shows no number. Previously anything from 99.5% up read as pure.
  - The journal's strategy table now uses the same one-decimal shares as the HUD's Model tray.
  - `0.9995` now reads `>99.9%`, not `100.0%`.
- **Fixture fidelity.**
  - PokerNow's pages load Abril Fatface for card faces alongside Mulish. The fixture loaded only Mulish, so Chrome substituted a cursive font and the fixture's cards looked odd. That was a fixture flaw; Atlas never restyles PokerNow's cards. The fixture now loads both fonts, like PokerNow.
  - A **Full table** control seats seven folded players in seats 4–10.
- **Preferences.** `uiVersion` 5 clears any earlier pin once, so the card docks. A look chosen since 1.5 is kept.

## Docking measurements

Fixture, heads-up in seats 1 and 2, facing a bet, real WASM solver. Card and button edges are CSS pixels.

| Window | Docked | Card left, top, width | Card right / top | Button right / top | Seats covered | Players tray | Full table |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2560×1440 | yes | 2243, 433, 280 | 2523 / 433 | 2523 / 433 | 0 | docked, 336 wide | not docked, covers no seat |
| 1920×1080 | yes | 1613, 325, 280 | 1893 / 325 | 1893 / 325 | 0 | docked, 336 wide | not docked, covers no seat |
| 1536×864 | yes | 1234, 260, 280 | 1514 / 260 | 1514 / 260 | 0 | docked, 336 wide | not docked, covers no seat |
| 1440×900 | yes | 1139, 289, 280 | 1419 / 289 | 1419 / 289 | 0 | docked, 336 wide | not docked, covers no seat |
| 1366×768 | yes | 1066, 231, 280 | 1346 / 231 | 1346 / 231 | 0 | docked, 336 wide | not docked, covers no seat |
| 1280×800 | yes | 981, 257, 280 | 1261 / 257 | 1261 / 257 | 0 | docked, 336 wide | not docked, covers no seat |
| 1280×720 | yes | 981, 217, 280 | 1261 / 217 | 1261 / 217 | 0 | docked, 336 wide | not docked, covers no seat |
| 1024×768 | yes | 738.8, 269, 271.2 | 1010 / 269 | 1010 / 269 | 0 | docked, 271.2 wide | not docked, covers no seat |
| 900×600 | no | 8, 412.5, 280 | 288 / 412.5 | 887 / 199 | 1 | not docked | not docked, covers 1 seat |

With the full table, a player sits under the button at every size. The card then opens in clear space and covers no seat, except at 900×600. At 900×600, no 18em column beside the button is clear even heads-up, so the earlier placement applies and the card overlaps the edge of one seat.

## Validation

- `npm test`: **44 tests pass**. The share tests now also cover the headline format: pure, `>99.9%`, `99.6%`, `99%`, `66%`, `1%`, `0.3%`, `<0.1%` and `0%`.
- `npm run check` passes.
- `npm run test:ui`: **659 assertions pass**.
  - At 1440×900, 1280×800, 1024×768 and the 24 px default font, the open card's top-right corner sits on the Atlas button's within a pixel, the button is hidden, and no player is covered.
  - Every tray keeps the card on the button.
  - A docking scenario checks:
    - the grow animation starts at the button's size, from the top-right corner;
    - focus moves to the card's **−**;
    - the card shrinks back into the button, which is then visible and focused;
    - reduced motion skips the animation;
    - with a full table the card opens in clear space without covering a seat;
    - when the seat empties, the card docks again.
  - The pill-fallback check now waits for the card to move once PokerNow's column (its anchor) disappears.
- `npm run test:extension`: **14 assertions pass** on the real unpacked extension, including the docked card's corner on the Atlas button.

**Not validated:**
- The user's own Chrome at a live table. Apply 1.5.1 with **Reload** in `chrome://extensions` (the card shows 1.5.1 there), then reload the PokerNow tab.
- Live tables with players in PokerNow's right-hand seats 8–10, beyond the fixture's full-table check.
- Windows around 900×600, where no 18em column beside the button is clear. The card then takes the earlier placement, which can overlap the edge of a seat.

---

# Atlas 1.5: inside PokerNow's interface — October 25, 2026

After a live heads-up session, the user asked for Atlas's button to blend into PokerNow's interface, "under these 3 buttons". They wanted the card itself to look like part of PokerNow. They also questioned the "256 MB" flop message, and asked whether there really is no preflop strategy, given that heads-up play is different.

## What changed

- **Atlas button in PokerNow's control column.** The globe button sits at the foot of `.top-right-buttons` (sound, and for the owner pause and stop). Its geometry comes from the column, and its size, outline width, bottom edge, corner radius and colours from PokerNow's computed button styles. So it matches PokerNow's scaling and theme, including the portrait row, where it sits to the left. Atlas does not insert anything into PokerNow's React-managed DOM; the button lives in Atlas's own shadow root and is positioned over the column's foot. Hovering shows a PokerNow-style tip. While Atlas is minimised, the current play shows beside the button in the same tip style. If the column is missing or cannot be measured, the old floating pill stands in, with a back-off so render and placement never loop.
- **PokerNow look (default).**
  - Mulish (PokerNow's font), PokerNow's `#2F2F2F` panel grey and `#4E4E4E` outlines.
  - Buttons copy PokerNow's outlined style: a heavier bottom edge, bold uppercase labels and a grey fill when selected.
  - The header line uses PokerNow's uppercase table-label style.
  - Paper, Night and System remain in **Settings → Look**. Existing installs move to the PokerNow look once (preferences `uiVersion` 4), and placement returns to Auto.
- **Never covers PokerNow's controls.** Both control columns and Atlas's button are now protected placement zones, and the owner and blinds line is avoided when possible.
  - Wide windows rank each side by how much room it has for a typical card, so one spot wins on every street. At 1024×768 the protected column left too little room under the button for the taller turn card.
  - In portrait, the bar sits just under PokerNow's top controls. The expanded sheet stops above your seat whenever that leaves a usable height.
- **Plain size limits.** The solver worker reports the tree's real size. The card reads, for example, "Too large to solve live. It needs about 3.4 GB; Atlas can use 256 MB in the browser. Turn and river spots usually fit." A near miss (512 MB or less) still suggests fewer bet sizes. The Model tray no longer repeats the card's headline.
- **Heads-up default ranges.** Before there is history, a heads-up opener is assumed to play 80% of hands, a caller 65% and a 3-bettor or 4-bettor 24%, instead of the full-table 22% and 45%. History still takes over through the same 40-hand shrinkage.
- **Honest table shares.** The strategy table shows `<0.1%` and `>99.9%` rather than rounding to `0.0%` or `100.0%`.

## Why the flop said "too large"

The user's flop (3♦ 8♣ 6♠, pot 80, 960 effective, big blind to act, hand #1) was reproduced natively with the bundled `postflop-solver` and the ranges Atlas estimated. Sizes are compressed storage.

| Tree | Memory | Native time per iteration |
| --- | --- | --- |
| As configured (50% and all-in bets, 2.5x raises, unlimited) | 3.4 GB | not run |
| All-in and merging thresholds, raises capped at 1 per street | 2.0 GB | not run |
| One size per street, all-in the only raise | 521 MB | 0.55 s |
| Turn on the same board, heads-up-width ranges | 35 to 45 MB | 0.05 s |

Hand combinations (602 × 308) and branching over every turn and river card drive the flop size, not just the raise depth. A converged flop solve also needs hundreds of iterations, which is minutes, not seconds. So the limit is real. Atlas keeps reporting it rather than inventing a flop strategy, and the copy now says so with the actual size.

## Preflop

Atlas has no preflop solution, and none was added. A genuine heads-up preflop strategy needs a solved preflop tree or published solver data with a compatible licence, and neither is bundled. The HUD keeps showing "No preflop strategy" with table math. The user's hand, J♣5♣ in the big blind facing a min-raise to 40 at 10/20, priced a call at 25%. Measured with Atlas's evaluator, which reproduces 85.2% for aces and 34.6% for 7-2 offsuit against a random hand, it had about 50% equity against a random hand, 46% against a top-80% range and 40% against a top-60% range. That makes it a clear defend, not a fold. That analysis is in this note, not in the product.

## Validation

- `npm test`: **44 tests pass**. New tests cover the heads-up priors (opener, caller, 3-bettor, 4-bettor, full table, history taking over), the share formatting edges and both forms of the size message.
- `npm run check` passes.
- `npm run test:ui`: **626 assertions pass**. The fixture now carries PokerNow's real control-column markup (sound, pause and stop under PokerNow's live stylesheet) and loads Mulish.
  - At every size, the Atlas button sits flush under the column (beside it in portrait) at the same size as PokerNow's buttons, with a 24 px minimum.
  - Minimised, it shows the current play and reopens the card.
  - PokerNow's control buttons count as protected, like the betting buttons.
  - The pill fallback appears without the column and gives way to the button when the column returns.
  - Uppercase is checked everywhere except the PokerNow look's buttons and header line.
- `npm run test:extension`: **13 assertions pass** on the real unpacked extension.

**Not validated:**
- PokerNow's icon font does not load on the `127.0.0.1` fixture (it is cross-origin), so the fixture's PokerNow buttons show placeholder squares. In the extension test profile, where PokerNow's hostname maps to the local server, the real sound, pause and stop icons render, and the Atlas button matches them (`Extension test profile/Extension 3 HUD facing a bet.png`).
- The owner-only pause and stop buttons were reconstructed from PokerNow's stylesheet, because a spectator session does not render them; the placement code measures whatever the column contains.
- The user's own Chrome at a live table was not exercised. Apply 1.5 with **Reload** in `chrome://extensions`, then reload the PokerNow tab.

---

# Atlas 1.4.2 fix: HUD missing on games opened from PokerNow's start page — October 25, 2026

The user saw no HUD at a two-player table they had just created, even after reloading and using the toolbar button. In their tab, `document.getElementById('pokernow-atlas')` returned `null`, and the page's own console messages were attributed to `/start-game:1`.

## Cause

- **No injection.** PokerNow's create-game page (`/start-game`) switches to `/games/…` without loading a new page. Chrome injects content scripts only on a full page load, and Atlas matched only `/games/*`, so it never attached to games created in that tab. The two-player table was not the cause. Atlas was enabled at 1.4.1 with full site access in the user's only Chrome profile, and its service worker was running. A credential-free test copy, opened as a spectator on the user's actual table URL at their window size (about 1000×490), rendered with no errors. So did a simulated seat holding their 5♣ J♣.
- **"Extension context invalidated".** An older tab (room `pglgFh…`) still ran the copy that was cut off when the extension reloaded. Its timers kept calling into Chrome and threw that error.

## Fix

- Both content-script entries now match every page on the PokerNow hosts. These are the same hosts already granted in `host_permissions`, so Chrome asks for no new permission. `content.js` starts the HUD whenever the address is a game, checking once a second. Leaving a game removes the HUD, and a later game starts a fresh one.
- A copy that Chrome no longer answers (`chrome.runtime.id` is unset after a reload) shows **Reload this tab** in place of its advice and table math, stops its timers and observer, and makes no further calls. Settings saves never throw. A game change also stops the old copy's timers, and its message listener ignores further messages.
- The fixture's mock `chrome.runtime` now has an `id`, as real Chrome does. The version is 1.4.2. Storage, bindings and the backend are unchanged.

## Validation

- `npm test`: **42 pass**. `npm run check` passes.
- `npm run test:ui`: **603 assertions pass**. A new lifecycle scenario covers:
  - leaving a game without a page load, which removes the HUD;
  - opening a game the same way, which starts exactly one fresh HUD;
  - a disconnected copy, which replaces its advice with the reload prompt and stops reacting to the table, with no errors or warnings.
- `npm run test:extension`: **13 assertions pass** on the real unpacked extension. A new check loads `/start-game` and switches to a game with `history.pushState`. The HUD appears only after the switch and is removed again on leaving, with no errors.

**Not validated:** the user's own Chrome. Apply the fix with **Reload** on the extension, then reload any tab that is already open.

---

# Atlas 1.4.1 fix: equity warnings at live tables — October 25, 2026

The user's Extensions page showed two warnings from a live table (room `pglgFh_7C7blFFXBughJp-wrZ`): "Atlas calculation unavailable: Invalid Hold’em input". That wording comes from the 1.3 content script, so the entries were logged before 1.4 was loaded. Chrome keeps them until **Clear all**, and its viewer shows the current file at the old line number, which is why line 91 points at unrelated 1.4 markup code. The cause was still present in 1.4.

## Cause

The HUD asks the engine for a random-hand equity estimate (recorded with each snapshot) whenever the table changes. Two short-lived PokerNow states produced input that the engine rightly rejects:

- **Flop mid-flip.** PokerNow turns flop cards over one at a time, so a frame can show a 1- or 2-card board.
- **Hand changeover.** For a moment, the last hand's board can show beside the new hole cards. If a new hole card is also on that old board, the same card appears twice.

Each rejected request logged a warning. The solver was never affected, because it checks the board against the public log before it runs. The recorder only uses snapshots taken on your turn, which cannot happen mid-deal.

## Fix

- `engine.js` exports `problem(input)`, which gives the reason a request is invalid ("Board is still being dealt", "The same card appears twice", and so on). `simulate()` uses the same rule, so the two cannot drift apart.
- `content.js` checks the request first and skips frames that are not real spots, without sending or logging anything. The next settled frame has a new key and is estimated normally. A real failure still logs a warning. A stale connection after an extension reload now shows the existing "Reload this tab to reconnect." notice instead of a warning.
- The version is now 1.4.1, so the Extensions page shows when the reload has taken effect. Storage, bindings and the backend are unchanged.

Reproduced on the fixture before the fix: three warnings, from a 1-card board, a 2-card board, and Q♥ held while Q♥ was still on the old board. After the fix, none of these states sends a request.

## Validation

- `npm test`: **42 tests pass**. A new engine test covers each `problem()` reason and the matching `simulate()` error.
- `npm run check` passes.
- `npm run test:ui`: **598 assertions pass**.
  - A new *flop mid-flip and hand changeover* scenario checks that no request is sent for 1- or 2-card boards or for the changeover frame, that real boards before and after are still estimated, and that nothing is logged.
  - The other HUD scenarios now also fail on any Atlas console warning, not only on page errors.
  - The list probe now restores lazy rendering only after measuring row contents. The stress-library check had started failing at 390×844 because off-screen groups fell back to placeholder heights in the middle of the probe. With every group rendered, no row contents overflow, so this was a test bug and the journal is unchanged.
- `npm run test:extension`: **11 assertions pass** on the real unpacked extension in an isolated profile. The game-page check now also fails on Atlas console warnings.

**Not validated:** a live PokerNow table in the user's own Chrome. After pressing **Reload**, clear the old entries on the Extensions page and reload any open PokerNow tabs.

---

# Atlas 1.4 design refinement — October 24, 2026

After using 1.3, the user asked for a cleaner, more minimal design without generic "AI-designed" tells. They pointed to coloured accent strips, nested boxes, middots and em dashes, uppercase monospace labels, the logo and loose alignment. They also wanted an auto-resizing notes field that looks like a note, and components, especially the replay transport, that work smoothly. Data contracts are unchanged, apart from one metadata field (`basis`) on estimated ranges so the interface can say honestly where a range came from. Existing hands, notes, perspectives and queued uploads carry over. No backend redeploy was needed, and none was done.

## What changed

- **Type and colour.** One sans typeface with tabular numbers; the notes keep a serif. All labels are sentence case, with no uppercase micro-labels and no monospace. Colour appears only where it carries meaning: suits, results, the strategy mix and status. Selected and current items get a quiet fill, never an accent stripe.
- **Structure.** Section boxes, the stage's grid paper, chips, keyboard-hint pills and dashed placeholders are gone. Sections are separated by space, with hairlines only under column headings. The masthead is the word Atlas. Separator glyphs (· — › ★ ◆ ✓ ✕) are gone from the interface.
- **Notes.** A borderless ruled page that grows with its text (`field-sizing: content`, with a script fallback). It has no resize handle, and its review prompts sit in the placeholder.
- **Transport.** It is a custom slider whose thumb and fill glide between steps, with exact tick alignment and orange marks for captured decisions. It supports click, drag, touch (a vertical swipe still scrolls), arrow keys, Home and End, PageUp and PageDown, and Space. Play turns into replay at the end. The layout stacks when its own column is narrow, using a container query.
- **HUD.** The header line is the drag handle, so there is no grip glyph. The strategy share shows only for mixed spots and is never rounded up to 100%. ΔEV differences inside the solve's convergence gap read as about 0, with no "best" label. Model details sit behind *Assumptions*. Each range says whether it came from earlier hands at this table, from a default, or from Settings.

## Independent review

Two review rounds ran as workflows. Each round had four reviewers with different focuses (visual minimalism, alignment and typography, journal behaviour, HUD behaviour and copy), and each reviewer was followed by an adversarial verifier that tried to refute every finding against the code, the screenshots and live probes. Round one confirmed 85 findings and refuted 10. Round two confirmed that 70 of them were fully fixed and found 27 remaining items and regressions, all of which were then fixed. The more important fixes:

1. **Results hidden leaked hand length and outcome.** The "17 later actions are hidden" count, a "Skip to the end" label on hands that end preflop, the scrubber's scale and `aria-valuemax`, the decision count and the hand-details log counts all hinted at how far a hand went. With results hidden, the scrubber now uses an open-ended scale that depends only on the current step, and that scale is frozen during a drag so the thumb stays under the pointer. Counts are withheld until the end. A check now confirms that a long hand and a short hand look the same at step 1.
2. **Notes could lose keystrokes.** Text typed while a save was in flight was marked saved but never stored, and a failed save after switching hands was dropped. Notes and flags now have separate save counters. Unsaved text is held per hand and retried, and a check simulates a slow worker.
3. **Shortcuts died after clicking a hand.** On narrow screens, arrow keys in the list opened hands. On mobile, Space on a row drove the hidden replay. Home and End changed hands instead of stepping. All of these are fixed and checked.
4. **HUD placement.**
   - A taller card kept an old position and covered Bet/Check/Fold at 1024×768.
   - Pinned trays ignored the table.
   - A 1-pixel click jitter pinned the card.
   - Pinning or nudging while a tray was open stored the tray's geometry.
   - Large text on a mid-size window gave a card wider than a third of the window.

   Placement now uses a stable reference height, slides side anchors into gaps between table elements, re-checks a kept position, and switches large-text windows to the ticker. Checks cover bet-then-turn stability and large text at 1024×768.
5. **HUD honesty and noise.**
   - A redundant second solve hid a finished strategy for about 18 s after an unsupported spot.
   - The not-converged caveat was missing from the ticker and pill.
   - A routine upload showed an orange attention dot.
   - Identical consecutive strategies were not announced.
   - The Hands tray showed results while the journal hid them.
   - A newline in a range field produced a misleading "Solver unavailable".
6. Smaller fixes: suit colours lost on the first board card and in mobile seats and showdown rows; alignment of headings, controls, pager and masthead edges; focus restoration when a control is disabled or replaced; equal segmented controls; readable 11.4 px minimum HUD labels; dialog actions staying disabled while busy; and the development deployment name removed from user-facing copy.

## Automated validation

- `npm test`: **41 tests pass**. A new guard test rejects separator glyphs in rendered copy and uppercase or monospace labels and inset accent shadows in both stylesheets, and requires the notes to auto-size without a resize handle. Helper tests cover strategy shares, size labels and range sources.
- `npm run check`: JavaScript syntax and Convex TypeScript pass.
- `npm run test:ui`: **592 assertions pass** on the local fixture in throwaway Chrome for Testing profiles, under the same seven conditions as 1.3 plus 24 px text at 1024×768. New checks cover:
  - the design rules: no stripes, uppercase or monospace in computed styles; the logo-free masthead; one-line filters; baseline-aligned rows;
  - notes growing and shrinking, and the slow-save race;
  - scrubber clicks, mark alignment, drags, keys and hidden-mode stability;
  - results-hidden leaks;
  - HUD dragging, Auto placement, street-to-street stability, and large text.
- `npm run test:extension`: **11 assertions pass** for the real unpacked extension (sanitized copy, no credentials) in an isolated profile, including the journal showing the live solve recorded at its decision.

Screenshots and both reports are in `UI Evidence/`. Its README is generated from the reports.

## Not validated in this session

The 1.3 limits below still apply. In particular, the user's own Chrome at a live PokerNow table was not exercised. Applying 1.4 needs **Reload** on the extension and a reload of open PokerNow tabs. Touch scrubbing was checked with CDP touch emulation, not on a physical touch screen.

---

# Atlas 1.3 redesign — October 24, 2026

The HUD, player statistics, history, settings and review app were rebuilt with a new design system ("Field Notes"). Data contracts are unchanged: `archive:*` and `atlas:*` messages, IndexedDB stores, snapshot/analysis fields and Convex sync. The only background change is the optional `hand` parameter on `atlas:open-review`, which is validated to belong to the same PokerNow game. Existing hands, notes, perspectives and queued uploads carry over. No backend redeploy was needed, and none was done.

## The reported overlap: measured root cause

The bug was reproduced in the 1.2 review page at 1280×800 with 15 fixture hands. Every `.hand-item` row had a **42 px border box while its content needed 92 px**.

1. `#hand-list` was a column flexbox capped at `max-height: calc(100dvh - 360px)` with `overflow: auto`.
2. A global `button { min-height: 42px }` gave every row an explicit minimum height. An explicit `min-height` replaces a flex item's automatic, content-based minimum.
3. With the default `flex-shrink: 1`, the rows were squeezed to fit the capped list. Their three lines (title/status, an 18 px Georgia card line, date/review state) spilled across the following rows. This is the user's screenshot.
4. The `360px` magic number assumed a fixed header height, so wrapping filter chips or larger fonts made the cap wrong. The mobile `min-height: 122px` override was a fixed-height patch. Rows also used `space-between` lines with no wrapping, so long names collided sideways.

**1.3 layout:** rows are block-level grid items in normal flow. Heights are intrinsic, with no row minimum heights and no shrinkable flex items. The list's height comes from the page grid (`minmax(0,1fr)` and `min-height: 0`), not a `calc()`. Every text container can wrap. The automated check asserts that no row overlaps the next and no row's content exceeds its box. It runs under every condition below, including a 400-hand library.

## Other problems in the 1.2 interface

- The desktop sidebar zoomed PokerNow's `#main-container` with CSS `zoom` and computed margins. That trick is removed. Atlas now measures PokerNow's own elements and docks in clear space.
- Every tick (2 s, plus each table mutation) rebuilt the whole HUD with `innerHTML`, which destroyed focus and the caret in settings fields mid-typing. A focus-preserving DOM patcher (`AtlasUI.morph`) replaces it.
- The 1.2 mobile card covered the top of the table, including the pot, and PokerNow's top controls.

## Problems found by testing the new UI, and fixed

1. On desktop, an open tray covered PokerNow's CHECK and FOLD buttons. Tray columns now take the tallest stretch that stays clear of the board, your seat and the betting controls.
2. Switching trays lost keyboard focus: the patcher rebuilt the siblings after a replaced keyed node. It now removes departed keyed nodes first.
3. On short screens the expanded sheet clipped its own dock, which became unclickable. The body between the pinned header and dock now scrolls, and viewports under 520 px tall use the one-line ticker.
4. On a landscape phone (844×390) and at 200% zoom, the card overlapped the board. Both now use the ticker.
5. With no cloud connection, the HUD said "9 waiting for cloud backup". The not-connected state now takes precedence: "Recording · saved on this device … Cloud archive not connected".
6. The drag handle was 22 px wide and "Why this play" was 17 px tall. Targets are now at least 24 px at every text size.
7. Two paper-theme text colours measured 4.27–4.30:1 on the darker surface. They are darkened to at least 4.7:1. All documented text pairs pass WCAG AA in both themes.
8. The search placeholder promised player search, but stored summaries index only your own name. The copy now says "Hand #, table or note".
9. The HUD could overwrite a preference changed in the journal. It now merges stored preferences; only its open/minimised state stays per tab.
10. At a 24 px default font the HUD card grew to about 440 px. The base size is capped at 18 px; Atlas's own S–XL setting still scales it.
11. The replay stepped through log bookkeeping lines, and the pot read 0 at the end of a hand. Steps now skip bookkeeping lines, and the awarded pot is shown.
12. Sticky street headers in the action list let rows peek out beneath them. They are now non-sticky.

## Automated validation

- `npm test`: **40 tests pass**. These are the 31 existing tests plus 9 new ones covering:
  - replay state never reading past the current step;
  - seat positions from the dealer;
  - captured-decision grouping;
  - every solver reason classified as wait, scope, limit or error;
  - exact sizing and ΔEV formatting;
  - journal deep-link validation;
  - manifest and HUD script loading;
  - an assertion that the HUD never applies CSS `zoom` to the page.
- `npm run check`: JavaScript syntax and Convex TypeScript pass.
- `npm run test:ui`: **389 assertions pass** on the local fixture in a throwaway Chrome for Testing 151 profile. Conditions: 1440×900, 1280×800, 1024×768, 390×844, 844×390, 200% zoom and a 24 px default font. The assertions cover:
  - HUD placement: inside the viewport; clear of the betting buttons, hero cards and board, checked with both rectangles and `elementFromPoint` hit-testing; open trays leaving the betting buttons and hero cards clickable; header, dock and pill controls on top and clickable.
  - Layout and accessibility: no horizontal overflow; accessible names; 24 px targets; journal rows never overlapping or clipped (400-hand stress, desktop and mobile); no clipped containers.
  - Journal behaviour: the spoiler shield; the awarded pot at the last step; notes, reviewed and saved flags persisting across a reload; filters and search; keyboard (arrows, J/K, /, Esc); the archive dialog.
  - Solver honesty: real WASM strategies for river and facing-a-bet spots; the broad flop reported as a 256 MB limit; preflop and multiway showing no recommendation.
  - HUD behaviour: keys typed in Atlas fields never reaching PokerNow's shortcuts; background rerenders keeping focus and caret; theme and text size applying immediately.
- `npm run test:extension`: **11 assertions pass** for the **real unpacked extension** (a sanitized copy with no credentials) in an isolated Chrome for Testing profile, with PokerNow hostnames mapped to a local HTTPS fixture. Verified:
  - the service worker starts, and content-script injection puts the HUD on a PokerNow game URL;
  - the offscreen WASM solver returns strategies for the river and facing-a-bet spots;
  - the flop spot reports the solver limit;
  - a HUD hand row opens the `chrome-extension://` journal deep-linked to that hand, and the journal lists the hands the real recorder saved;
  - the live solve is stored with its captured decision and shown in the journal;
  - neither page logs errors.

Screenshots and both JSON reports are in `UI Evidence/` (see its README). Fixture captures are labelled **LOCAL PREVIEW** and isolated-profile captures **EXTENSION TEST PROFILE**.

## Not validated in this session

- **The user's installed extension in their regular Chrome profile at a live PokerNow table was not exercised.** The browser automation available here drives separate test browsers, not the user's Chrome. Applying 1.3 needs **Reload** on the existing extension and a reload of open PokerNow tabs. A short live check at a real table remains the final step. The 1.2 note still applies: browser tools could not observe the user's `chrome-extension://` pages, and no workaround was attempted.
- **Cloud backup and restore were not exercised by the new UI tests.** The fixture simulates the transport, and the isolated profile deliberately has no recording key. The recorder and Convex code paths are unchanged and remain covered by the existing unit tests and the earlier authenticated readbacks.
- The fixture models a two- or three-seat table. Placement relies on PokerNow class names verified against PokerNow's public CSS, but crowded 9–10 seat layouts were not observed live.
- PokerNow's portrait layout is approximated in the fixture, calibrated against the real 390×844 capture from the 1.2 demo. Desktop Chrome narrow windows and responsive mode are the supported surface; Chrome on phones does not run extensions.
- The T3 in-app preview browser could evaluate scripts, but its screenshot capture timed out in this environment, so every screenshot comes from Chrome for Testing. All viewport, zoom and font overrides applied only inside throwaway profiles, which are deleted after each run.

---

# Atlas 1.2 decision update

The minimal interface and packaged local solver were reloaded into the existing Chrome installation. The real controlled test room continued at hand #11. On the turn Jh 3d 7h 2c with Ac 7c, pot 400, no bet to call, the solver returned Bet 200 83.6% / Check 16.4%, root exploitability 0.436% of pot, 80 iterations, compressed storage 13.5 MB, approximately 2.4 seconds. The result, complete model inputs and captured decision were independently read back from the bound Convex archive. `Decision Demo/Verification.json` is the readback report.

The same hand's broad flop tree exceeded the 256 MiB storage guard and showed no recommendation. That is an explicit coverage limitation, not a successful flop solve. There is no preflop or multiway solution installed. Historical range construction remains heuristic and is labeled separately from the CFR engine.

31 automated tests passed, including a real WASM solve with an off-tree 37-chip bet, frequency normalization, zero folding with the nuts, exact action/stack reconstruction, unsupported/stale-state rejection, hole-card-independent range construction and no future-history leakage. JS and Convex TypeScript checks passed. The installed review page's new analyze controls were not browser-validated because the browser blocks its extension protocol; the solver/review service is covered by direct tests. No workaround of that protected page was used for the demo screenshots.

The final mobile check found that PokerNow omits the desktop game-type element in portrait mode; the adapter now recognizes the visible NLH label, with a regression test. The compact mobile strip, Settings access and return to Decision were checked in the actual installed extension at 390×844. The override was cleared.

The original 1.1 verification below is retained for history. Its pending payout-adapter reload was applied as part of the 1.2 update. Older screenshots show the former larger UI.

---

# Verification — October 24, 2026 · Version 1.1

## Installed Chrome test

The user installed and enabled PokerNow Atlas 1.1.0. The loaded source folder was confirmed in Chrome’s existing extension details. The real HUD ran in the user’s regular Chrome profile. Earlier agent-created test tabs did not have the installed extension; those tabs were not used as evidence of installation.

Played **ten completed hands** in the private play-chip room `pglgFh_7C7blFFXBughJp-wrZ`, using two controlled players, Atlas Learner and Atlas Demo. Actions covered calls, raises, three-bets, folding to raises/three-bets, continuation betting, a check-raise and four showdowns. The room was left between hands with automatic dealing disabled. No strangers or real-money stakes were involved.

The installed extension automatically stored all ten hands without manual log import. Authenticated readback from **khoilam / poker-now-tracker / development frugal-mongoose-110** verified ten complete records, all with both hero cards and captured table states. Final chips reconcile from 2,000 to 1,760: **−240**. Hero statistics reconcile to **60% VPIP (6/10), 30% PFR (3/10), 25% 3-bet (1/4), 50% flop c-bet (1/2)** and one recorded check-raise. The nine older disposable-game records remain separate.

`Live Demo/Verification.json` is the cloud readback report. `scripts/verify-demo.mjs` reproduces the check with the local scoped recording connection; it does not print credentials. The final cloud check is repeated after closing the recorded game tab.

## Bugs found and fixed

The first installed run exposed the service worker’s native fetch receiver requirement. The recorder now binds fetch to the global scope. Reloading the existing extension applied the fix; public logs and cloud sync then worked throughout the ten-hand test. A regression test checks the receiver.

PokerNow displays pending winnings separately from its stack number between hands, such as `1560 + 200`. A targeted adapter patch adds the pending prize to the HUD stack; its regression test passes. This latest source change still needs an extension reload to apply to the running installation. The screenshots captured before that reload retain PokerNow’s separate payout display. Net results and archived chip totals are correct independently.

## Screenshots and UI checks

`Live Demo/*.jpg` are actual Chrome captures of the installed extension on the real PokerNow room: preflop/turn/flop odds, a call decision with pot math, ten saved hands, player metrics and a 390-pixel responsive history drawer. Viewport overrides were cleared after capture. The live PokerNow site remained muted.

The replay page was opened through the HUD’s Open hand review control. Browser tools rejected observing its `chrome-extension://` URL and explicitly prohibited alternate routes to the same content; no workaround was used and no installed replay screenshot is claimed. Earlier `Hand Review.jpg` and other files named Preview remain clearly labeled local harness images, with simulated Chrome/cloud transport. Replay, notes, bookmarks and reviewed-state persistence were previously tested in that harness.

## Automated and backend checks

**25 tests pass**, plus JavaScript syntax and Convex TypeScript checks. Coverage includes all 2,598,960 five-card hands, seven-card comparisons, exact distributions, splits, dead/revealed cards, call-to amounts, player-stat denominators, lossless history merge, sequential card flips, IndexedDB reopen, offline queue/retry, edits during uploads, close cutoffs and newer-note preservation on restore. The fetch receiver and pending-payout cases are covered by regressions.

The backend was deployed and typechecked at the exact development deployment. Missing and invalid recording keys both return 401. Internal archive functions are reached through authenticated HTTP actions. The extension receives only the recording connection; deployment credentials remain in ignored local files.

The install ZIP excludes private config, credentials, environment files and dependency directories. Live game recording/cloud upload are now confirmed. Service-worker recovery after a full browser restart and the installed replay controls remain unverified; automated/local harness checks are not presented as those end-to-end checks.
