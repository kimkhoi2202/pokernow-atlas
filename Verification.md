# Atlas 1.12.4: seats identified again after PokerNow changed its table, after 1.12.3's solver after a fold, 1.12.2's hands after a bust, 1.12.1's review spacing and 1.12.0's simpler Settings, timed decisions and the fixes from the first real games — November 17, 2026

The user wrote, with screenshots of the card's Settings tray: *"The Settings have too many things going on."* On a focused range field: *"I don't like the UI for this. When I click on it or when it's active, it should have a ring on it."* *"Remove things like: PokerNow matches the table. Paper, Night and System are the journal’s themes. / Mac helper … / Atlas Version … / Error log … / Table data … / Stats definition. For those we should have them in the real settings page when I click on the extension."* *"What's the difference between Auto and Pinned?"* *"The dropdown should use our own UI for the extension."* And: *"I want it to be the default placement to be the extension of the Atlas button … and you can't drag it anywhere. You can only close and open it the extension."* This is a UI release: recording, storage, the solver, the helper (1.4.0) and the Convex backend are unchanged.

## What the evidence showed

- **The tray.** In 1.11.0 the card's Settings tray held eleven groups: the solver model, the Mac helper, the version, the error log, Look (with a note about the journal's themes), Suits, Text size, Placement, Seat tags, Recorded equity and Table data, then Stat definitions. Only the model and the card's look are things changed at the table.
- **The ring.** Atlas drew focus with the page-wide rule, a 2 px outline 2 px outside the element. On a text field that reads as a second box around the field, detached from it.
- **The dropdowns.** Recorded equity's Simulations and Opponents were native `<select>` menus, which open the system's menu (the user's screenshot), not Atlas's.
- **Auto and Pinned.** Auto grew the card out of the Atlas button. Pinned kept it where it was dragged (by its header line or with the arrow keys), standing on top of the betting buttons if dropped on them. The user's screenshot shows Pinned selected.

## What changed

- **The card's Settings tray** (`content.js`). It keeps the solver model (both ranges, bet and raise sizes, rake and cap) and Display (Look, Suits, Text size, Seat tags), then **All settings**, which asks the background to open the journal at `review.html?view=settings` (`atlas:open-review` now takes `view`). The Look note, the helper, version, error log, recorded equity, table data, stat definitions and the log import are gone from the card.
- **The journal's Settings page** (`review.html`, `review.js`, `review.css`). The masthead's **Archive** button became a **Settings** link (same status dot). It shows one page in place of the hands, with its own address (`?view=settings`, so Back returns to the hand you were on, and the card's link and Chrome's Options open it directly): Backup (the former Archive dialog: status, Username, Back up now, Restore from cloud, Export all hands, and Connect recording file… when backup is off or needs attention), Display, Mac helper, Recorded equity, Table data, Error log, Stat definitions and About. The Archive `<dialog>` is gone. The manifest's `options_page` is `review.html?view=settings`.
- **Table data on the page.** Each table's cached public log (`atlas:table:<game>` in `chrome.storage.local`) is listed with its entries and hands, **Export** and **Reset** (press twice). **Import a PokerNow log** reads CSV or JSON with `AtlasHistory.parseLogFile` (moved from the content script into `history-core.js`, with `safeEntries`), sends it to the new own-page message `archive:import` for the chosen table (the recorder's `ingest`, as the card's import did), and merges it into that table's cache. An open table tab takes in an import or a reset through `storage.onChanged` instead of writing its older copy back.
- **Atlas's own dropdown** (`pickHTML`, `openPick`, `choosePick` in `review.js`). A button with `aria-haspopup="listbox"` opens a list under it, or above it near the bottom of the window. Keyboard: ↓/↑ on the button open it; ↑ ↓ Home End PageUp PageDown move; a letter or digit jumps to the next option starting with it; Enter or Space chooses; Escape closes; Tab closes and moves on. Mouse: hover marks an option, a click chooses, a click outside closes. Its open state is part of the markup, so the journal's background re-renders never close it. It is used for Opponents and the table to import into; Simulations became a three-way switch.
- **Focus on the field itself** (`hud-style.js`, `review.css`). Fields (and the dropdown's button, while open or keyboard-focused) show focus on their own border, `border-color` plus a 1 px ring in the focus colour, with no gap, whether clicked or tabbed into.
- **No dragging** (`content.js`, `hud-style.js`). The drag handle, pinning, keyboard nudging, the pinned placement code and the Placement switch are gone; the header line is plain text. Preferences move to `uiVersion` 8, which removes `placement` and `pin` once and keeps the look and the open or minimised state.

## Speed

The user then asked whether Atlas is fast now, whether its speed is logged, and why preflop takes long when the chart is already downloaded. Later, about the half-second wait before each answer: *"I thought that when everything is set and clean and it's my turn, then it'll give me the answer?"*

- **What the logs showed.** No hand had been played since 1.10.0: `helper.log` has no solves after 23:55Z on November 7, and only pings from 02:35 to 02:41Z on 1.11.0. The slow preflops were on 1.9.0, where preflop advice waited for PokerNow's hand log, which PokerNow was refusing (429) from 3:39 to 3:49 PM.
- **The archive read.** Every decision read the whole IndexedDB archive for the table's player stats (twice after the flop). With hand records the size the recorder saves, a full read took 0.06 s at 250 hands, 0.26 s at 1,000 and 0.81 s at 3,000 in the fixture. `priorStats` (`solver-service.js`) now reads only this table's summaries and hands by key range (`AtlasArchiveDB.range`) and keeps them, reading again only hands that changed.
- **The wait before each answer.** `queueSolve` waits half a second for the spot to stay the same before it asks the chart or solver, so a table caught mid-draw is not answered. PokerNow does draw in pieces: 1.4.1 removed warnings that came from reading the table while the flop was still flipping, or while the last hand's board was still showing beside new hole cards. Before 1.12.0, every page change (the turn timer, the chat) restarted that wait. Now only a change to the spot itself restarts it. The page is read 0.14 s after it goes quiet (the `MutationObserver` debounce), so a quick answer (the chart, or the Simple guide) comes about 0.65 s after your seat is marked: the fixture measured 0.65 s for a flop's Simple guide, 0.14 s of it reading the page.
- **The retry.** A spot that was waiting for PokerNow's log is asked again on the frame where the table's record takes over, not at its next 1.5 s retry.
- **The speed log.** `content.js` `timePace` times each decision from the moment PokerNow marks your seat (`turnShownAt`, noted in the page observer when `.you-player.decision-current` appears), not from Atlas's next read of the page. A spot that changes before any play is up stays one decision: its line counts the changes and when the last came (`changes`, `settledMs`), with when Atlas read the turn (`seenMs`). A change after a play was up, other than your own action landing, ends the line with its time (`movedMs`). A turn over in under half a second with no play (a pre-selected action, or the frame where your own action lands) is left out. `AtlasLog.speed` keeps the last 300 in `atlas:speed` and copies a line per decision to `atlas.log`, for example `Turn, hand #7: play in 19.8 s (Complex, this browser, from PokerNow’s log; seen at 0.1 s, the table changed once until 0.4 s)` (the fixture, with no Mac helper). The journal's Settings → Speed shows the typical (median) and slowest time per street over the last 100 decisions.
- **Not yet known.** How often the live PokerNow table changes after your seat is marked, and how late. The fixture draws a table all at once, so the first real session's `seen at` and `the table changed` details are what will show whether the half-second wait can be shorter.

## First real games (November 8, 2026)

The user then played two tournaments (blinds rising from 50/100; 38 hands, then 16 more) and asked how the bot did, how long it took, and where it could improve; then asked about hand #16 of the second game (77, flop 9♦ K♠ K♥): *"There's no way calling 200 on 9 K K and then the turn is 5 and calling twice is a GTO appropriate play … And pocket 7 should just be an all in."* With the user's approval, that table's 16 hands were read from the Convex backup the way **Restore from cloud** does (the recording key read inside a script, never printed; 1,778 hands scanned, only that table's kept).

- **Speed.** 92 timed decisions: 82 got a play, 76 within a second; preflop 0.7 s typical. After Atlas first read your turn, the table changed on only 4 decisions (all flops, settled by 0.6 s), never preflop (0 of 42).
- **Held-up spots.** The card asked about one spot at a time (`solvingKey`), so a solve for a spot already left held up every later spot: hand #37 got no play preflop, on the flop or on the turn while a 30 s flop solve ran; hand #17's turn waited 3 s for a 12 s flop solve. Reproduced on the fixture (a held-back solve, then the next hand's preflop: 22.1 s before the fix, 0.5 s after).
- **Slow heads-up flops.** Limped and deep flops took the helper 7–30 s; three got no play before the user acted. One had been solved ahead for 86 iterations and was thrown away because the bet was off the tree.
- **Atlas's record against PokerNow's log.** They differed in 22 of 38 and 13 of 16 hands. Diffing the backup's `tableEntries` and `rawEntries` showed every step conflict was a check the record invented after a call had closed the betting round, or in an all-in run-out: PokerNow keeps marking the last player to act, also into the next card. Hand #16's roster conflict was a player PokerNow folded the instant the cards came out.
- **Hand #16.** 960 chips (9.6 big blinds) in the small blind; a 2.7-big-blind all-in, a call. The chart compared calling with folding against the shover alone (56% against 24% needed) and said call; the big blind then joined, four-way. On the flop and turn the multiway model priced the calls at +594 and +786 because it left the all-in player (J♦J♥) out of the showdown, read the big blind's bets into an empty side pot like any bet, and counted every pocket pair as "two pair" on the paired board. Replayed with the all-in player kept in: +308 and +539. Against a big blind who bets an empty side pot only with a king, a nine or a big pair, 77 wins the main pot 7% of the time on the flop (13.5% needed) and 4% on the turn (10.6%): calling loses 94 and 127 chips.

### What changed

- **`table-log.js`.** `walk` never writes a check for a player who has acted since the last bet and matched it, nor anything when fewer than two players can bet; `close` writes no checks in an all-in run-out; on a new card the mark left on the last player to act is ignored until it moves (`stale`). `agrees` compares the log without a player whose whole hand was a fold before anyone else acted and whom the record never saw.
- **`content.js`.** A new spot is asked at once even while an older request runs (its answer is not shown). A heads-up spot after the flop with no play a second in gets the Simple guide, labelled, asked again each second while the solver works (`interim`). A flop being solved ahead is finished and read at the closest size before the exact solve (`waitPresolve`). The wait before asking is 0.15 s preflop, 0.5 s after the flop. The speed log times a decision that follows your own action on a new street, records the first play's kind (`firstWas`), what Atlas was doing when no play came, and what the background read (`source`); each hand not followed from the table is noted (the first ten per tab).
- **`solver-service.js`.** A live answer is kept with its decision when that decision has none (`keepLive`), and the card's review uses it as it is; the HUD review shares the live solve's cache. The Simple guide stand-in (`interim`) is never kept. The running presolve is tracked (`presolveJob`) so a quick request can wait for it.
- **`preflop.js`.** A short stack's all-in (15 big blinds or fewer, first raise) reads as the shove-or-fold range for that seat and depth; a call of it as the equilibrium calling range (the big blind at the shove's depth, anyone else at twice it). Facing such an all-in that others are in, `isolation` values fold, call and all-in by simulation (main and side pots, callers and players still to act calling with the range for their price) and picks the best, a near tie going to the play that risks fewer chips.
- **`decision-core.js`.** Range narrowing measures what a hand's own cards add to the board (`boardRank`), and a bet or raise into an empty side pot (`drySidePot`) keeps 3% of weak hands, not 12–18%.
- **`multiway.js`.** Showdowns settle main and side pots (`settle`): an all-in player stays in for what they matched; folded chips are dead. The next card's betting is priced in: whoever is still in with chips bets two thirds of the pot with the top 30% of their range on that card (or a bluff, 12% of the rest), and you call only when you beat enough of that betting range for the price.

## Validation

All on the final code, November 8, 2026, with the user's Chrome, profile, PokerNow tables, helper and Convex archive untouched by any check:

- **Unit tests:** `npm test`, 126 of 126. New:
  - `table-log.test.cjs`: 300 random hands with PokerNow's lingering mark (after every bet, raise and your own step, at the end of each street, on each new card and through all-in run-outs), the 77 hand's line, and a player folded at the deal. The new tests fail on the old record code.
  - `multiway.test.cjs`: the 77 spot (no call, the all-in player's range read as a shove), pot settlement, ranges after a bet into an empty side pot and on a paired board, and the next card priced in.
  - `preflop.test.cjs`: the isolating all-in with 77, aces and 7-2, and short-shove ranges.
  - `helper-session.test.cjs`: a late answer kept and reused by the review, the Simple guide never kept, and a presolve finished and read at the closest size.
  - `errorlog.test.cjs`: the new speed lines.
- **Syntax and TypeScript:** `npm run check` passed.
- **Fixture:** `scripts/ui-check.mjs`, 760 of 760 (evidence in `UI Evidence/Fixture`). The new `hud stale spot` group fails on the old card code: 22.1 s to the next spot's play behind a held-back solve, and no Simple guide. On the new code: 0.31 s, with the guide labelled. A two-step table: Atlas read the seat at 0.14 s, the last change was at 0.44 s, and the play came at 1.96 s (the Simple guide while the browser solver worked).
- **Real extension, test profile:** `scripts/extension-check.mjs`, 19 of 19. River 2.2 s and 1.5 s (Complex, this browser), flop 0.5 s (Simple).
- **Reloads:** `scripts/reload-check.mjs`, all passed.
- **The user's hand #16, replayed** from the backup through the new code:
  - Preflop is all-in: about +2.7 big blinds, against +1.1 for calling.
  - The flop call against 200 is worth about +1 chip, and the play is fold (a near tie goes to the play that risks fewer chips).
  - The turn call is worth −28, so the play is fold.
  - Each multiway decision took 70–200 ms; the preflop simulation took 46 ms.

Not tested here: the live PokerNow page itself (the fixture reproduces the lingering mark the backup's records show) and the Mac helper under the new waits (the helper is unchanged, 1.4.0). The next real session's `atlas.log` speed and table lines will show both.

## 1.12.1: the review's spacing

The user sent a screenshot of the card between turns (*#3 Flop, facing 150*, *Raise to 450*, a three-line *Multiway.* explanation, *You called 150. Atlas would raise to 450.*): *"Help me fix the spacing here. The text below the "Raise to 480" is too close and the spacing is off."*

- **Cause.** On your turn the card's lines sit in a grid with one gap (`.live`, 0.45em). The review between turns is a section inside it with no gap of its own, so its lines touched: the play, then its explanation directly under it, then only *what you did* had a small margin. A rule for the Hands tray's status rows (`.status`, margin-top 0.9em) was global and also pushed *Waiting for your turn* down from the header.
- **Change (`hud-style.js`).** `.review` is a grid with the same 0.45em gap; the nav row and *what you did* lose their own margins. The rule sits halfway between the table's state and the review: 0.35em above and below, plus the room the arrow buttons already leave above their text. The tray's status rules are scoped to `.tray`.
- **Measured on the fixture.** Gaps between the card's lines were about 33, 31, 31, 36, 8, 21 and 33 px (at 2×). They are now even, about 13–14 px between each line of the review, and the rule is centred. The Hands tray's status row keeps its dot layout.
- **Validation (1.12.1).** `npm test` 126 of 126, `npm run check` passed, `scripts/ui-check.mjs` 760 of 760 and `scripts/extension-check.mjs` 19 of 19 (evidence recaptured).

## 1.12.2: the hands after a bust

The user sent a screenshot of the card in hand #25 of a tournament (A♦ A♠, preflop, *Not worked out yet: You acted before Atlas finished*) and asked: *"Why did the bot not be able to give me a betting size for preflop when I have pocket Aces? Can you check that for me?"*

- **What `atlas.log` showed.** *Preflop, hand #25: no play in 8.9 s, until your turn ended (Catching up with the hand log; seen at 0.1 s)*. Hand #24 had already gone unfollowed (*Atlas did not follow hand #24 from the table (fewer than two players had cards)*), and so had #25 and, later, #32. Every other preflop play that session took 0.2–0.6 s from the table.
- **The hands themselves.** With the user's approval, the table's 35 hands were read from the Convex archive with Atlas's recording key, as before for hand #16. The key stayed inside the script, and only this table's hands were kept.
  - A player busted from the big blind in #23. PokerNow's log of #24 reads *Dead Small Blind*, then the big blind posted by the player after the button.
  - In #25, every seat Atlas read had no position: the button sat on the empty seat. The user, under the gun with 874 chips at 75/150, was first to act.
  - Two players busted in #31 (one from the small blind), and #32 again had the button on an empty seat.
  - #25 and #32 had no PokerNow log at all (still *in progress* in the archive). Every other hand had one.
- **Cause.**
  - The reader required *(dealer: "…")* on a hand's first line (`history-core.js`), so PokerNow's log of a dead-button hand was dropped every time it was fetched, during the hand and after it.
  - Atlas's own record of the table (`table-log.js`) required the button on a seat with cards and the small blind next to it, so it refused both #24 and #25.
  - With neither, the chart waited for a log that could not arrive.
  - The reason in `atlas.log` was misleading. The record retried every preflop frame and kept the last frame's reason, which in a hand that ends preflop is always *fewer than two players had cards*.
  - In #24, which was answered from PokerNow's log, the order of play was also wrong: everything counted the small blind and big blind as the two seats after the button. The player after the big blind was taken for the big blind, and the user for the first to act.
- **Change.**
  - `AtlasHistory.seating` finds the button and the blinds from who actually posted, gives the order of play before and after the flop, and names the seats. With a dead button, the player before the first blind takes the button's place. With a dead small blind, the big blind sits next to the button.
  - The chart (`preflop.js`), the solver's order of play and the log gap-filling (`decision-core.js`), the record's comparison with PokerNow's log, and the journal's seat names now all use it.
  - The reader accepts any first line.
  - The record reads a button on an empty seat (or no button on the page: the seat before the first blind), and a big blind next to the button with no small blind. Each is accepted only when the chips in front show exactly that, against the table's blinds. It writes *(dead button)* and *Dead Small Blind* as PokerNow does.
  - The card's seat names come from the record while a hand is followed.
  - `atlas.log` keeps the first reason seen once the cards are out.
  - The recorder (`recorder.js`) asks PokerNow once more for recent hands whose log never came (in progress, with a later hand at the same table, from the last week, never a table still open), two per regular check. It stops asking for a past hand whose log still can't be read after four tries, and logs how that log began, with names left out.
  - The chart's *against a early open* now reads *against an early open*.
- **The user's hands, replayed through the new record** (the dealer seat and turn mark filled in from the hands around them, since saved frames do not keep them).
  - #24 follows the table, and the record matches PokerNow's log step for step. Seats are named button, big blind, then UTG and on. The user, two after the big blind, folds Q♣7♠ against an early open.
  - #25 follows from the deal. The chart at the user's turn, from the table alone: **all-in for 874** (under 6 big blinds with AA, six players to act).
  - #32 follows to the walk.
  - The same results come with no button on the page at all.
- **Tests (10 new, 136 in all).**
  - `table-log.test.cjs`: 1,350 random hands with a dead small blind, a dead button or both (450 each), in three drawing modes. At every one of your turns the record says what PokerNow's log says and agrees with it, including the seats. Hands where every bet is drawn are held to the whole log. Heads-up spots after the flop give the solver the same input as the log.
  - Also in `table-log.test.cjs`: replicas of #24 and #25, and the refusals that must stay: heads-up with an empty button seat, blinds that do not follow the button, a big blind that is not the table's, and a small blind still being drawn.
  - `history.test.cjs`: dead-button and unknown first lines are read, and a dealer name with brackets and quotes reads as before. A dead small blind's seating is checked, as are the recorder's one more try (a 429 leaves the hand for later) and the four-try limit with one warning.
  - `preflop.test.cjs`: #24's spot. The log gap is filled with the open, there are five seats behind, and nobody is the small blind. #25's spot gives all-in for 874 from PokerNow's log.
  - All 10 fail on 1.12.1; the 39 earlier tests in those files pass on both.
- **Fixture.** `ui-check.mjs` gained *hud dead button*: hands 15 and 16 on the fixture, with the button on seat 10, Third Seat in the button's place, and you in the small blind.
  - Hand 15: PokerNow refuses the log three times, so the play can only come from Atlas's record. It came 0.31 s after the turn, the card names the seat *SB*, and the speed log says *from the table*.
  - Hand 16 is seen only after the first fold, so Atlas has no record of it. The play comes from PokerNow's dead-button log in about 2 s.
  - No differences or unread logs follow. On 1.12.1 the same group fails: *Catching up with the hand log* for 15 s, and no seat name.
- **Green and yellow plays.** The user then asked: *"When the bot gives a simple decision, does it keep going for the complex output? Because what if I'm willing to wait? And if it's a simple decision, the output should be a yellow color UI and the complex one is green."*
  - **Does it keep going?** On a heads-up street the Simple guide is a stand-in, shown after a second while the solver works, and the solver's play replaces it while it is still your turn. If you act first, the next spot takes the solver, and the one you left is worked out between turns.
  - **Where Simple is final.** It is final where the solver cannot take the spot: a street that began with three or more players and is heads-up after a fold. In the user's session that was 4 decisions (hands #1, #12 twice, #21: *A multiway street needs a different solver*). Every other heads-up street got the solver, and every pot of three or more got the multiway model.
  - **The change.** `AtlasUI.playKind` gives *solved* (the solver's converged play at the exact size, or the preflop chart) or *estimate* (the Simple guide, the multiway model, a solve that did not converge, the interim Simple guide, or the closest size while the exact one is solved). The card's play and its method word take `--solved` (green) or `--estimate` (yellow) in every look: #62CF80 and #F2C94C on PokerNow and Night, #1A7230 and #8A6100 on Paper. So do the ticker, the play beside the minimised button (always on PokerNow's black tip, so always the bright pair), the review between turns and the journal.
  - **Tests.** `ui.test.cjs` checks the mapping and both colours in every look of the card and the journal. `ui-check.mjs` checks the computed colour on the card:
    - Simple and Multiway are yellow; Chart and the finished solve are green.
    - The Simple guide standing in for a held-back river solve is yellow and turns green when the solver's play replaces it.
- **Validation (1.12.2).**
  - `npm test`: 137 of 137 (126 before, 10 new for dead blinds, 1 for the colours).
  - `npm run check`: passed.
  - `scripts/ui-check.mjs`: 772 of 772, with evidence recaptured in `UI Evidence/Fixture`.
    - In a dead-button hand, the play from Atlas's record came 0.30 s after your turn, and the play from PokerNow's log in 3.2 s.
    - The next spot's play behind a held-back solve came in 0.31 s.
  - `scripts/extension-check.mjs`: 19 of 19. River 1.6 s and 1.4 s (Complex, this browser), flop 0.5 s (Simple).
- **Replay checks.** The user's hands were replayed through the new code from the scratchpad copy of the table's archive (`hand25/replay.cjs`). Before the release, all 10 new unit tests and the new *hud dead button* fixture group were run against 1.12.1, and all failed there.

Not tested here: the live PokerNow page's own markup for a dead button. The fixture puts PokerNow's button on the empty seat, and the record also handles a page with no button. PokerNow's exact first line for a dead-button hand was not seen either, because the log of #25 and #32 was never kept. The reader takes any first line, and the next dead-button hand at a real table will show both in `atlas.log`.

## 1.12.3: the solver after a fold

After 1.12.2, the user asked what it meant that the Simple guide stays the final answer *"for spots where a street started with three players and one folded"*. Atlas's explanation compared three answers in such a spot and recommended the solver. The user: *"Okay, if your recommendation is Option 2, then let's go with that."*

- **The spot.** A flop, turn or river begins with three or more players, and one or more of them fold before your decision. The solver (`decision-core.js` `prepare`) took only a street that began heads-up (*A multiway street needs a different solver*), and the multiway model runs only while three or more players are in. So the Simple guide was the final answer, in yellow, with no solve to wait for. `atlas.log` since 1.12.0 has 6 final Simple plays in about 120 decisions after the flop. The log doesn't record why, but all six fit this spot, and three came right after a Multiway play on the same street.
- **What was compared.** The spot: 8♥ 9♦ 2♠, the small blind bets 100 into 150, the big blind folds, and the button acts.
  - Simple calls with J♣ 10♣, A♠ 8♠, 5♥ 5♣ and Q♠ J♥, folds A♥ K♦ and raises 9♠ 2♣.
  - The multiway model, given one opponent, raises to 300 with J♣ 10♣, 7♣ 6♣, A♥ K♦, 5♥ 5♣ and Q♠ J♥. It assumes a raise gets exactly the folds it needs to break even and never models a re-raise. It does the same in real three-way pots: as the big blind with the button behind, it raises 5♥ 5♣ and Q♠ J♥ where Simple folds. That option was withdrawn, and a fix to the multiway model's folds and re-raises was offered separately.
  - The Mac helper's solve of the street as if heads-up from the start (the live flop tree) calls with all seven hands, at 100%. Each solve took about 15 s at low priority. The flop tree's only raise is all-in.
- **Change.**
  - `prepare` replays a street that began with more players when everyone who left it folded without putting a chip in on it (they only checked, then folded). The pot at the street's start is the same, their actions drop out of the line, and the two players left keep their order. The model carries `replayed`, which lists who folded.
  - If someone who folded had bet, raised or called first on that street, the Simple guide still answers, with the reason *A player who folded on this street had put chips in first*. A fold the table shows before PokerNow's log does is waited for.
  - `AtlasUI.playKind` makes a replayed solve an estimate (yellow), even when it converged. The card says *Complex. Bo folded, so this street is solved as if only you and Ana had played it.* The model sheet and the journal add why it is an estimate, and the card's *How Atlas advises* says the same.
  - The speed log and `atlas.log` mark these plays *as if heads-up*.
  - Once the street is heads-up and the other player is still to act, the Mac helper solves it ahead, as for any heads-up street. `content.js` already asks whenever two players are left.
- **Tests (8 new, 145 in all).** `replay.test.cjs` covers:
  - **The example spot.** It gives exactly the input of the same street begun heads-up (the big blind's fold moved before the flop): line, pot, stacks and both ranges.
  - **Other lines.** Out of position; a check, then a fold; raises after the fold; four players with two folds; a folder who bet first; a fold not yet in the log; three players still in; solving ahead while the other player decides.
  - **The background's choice of method.** `solver-service.js` runs with the real decision code and a stand-in Mac helper. The replayed street reaches the solver and keeps its label. The folder who bet first gets the Simple guide with its note.
  - **The real WASM solver** takes a replayed river and returns fold, call and raise, summing to 1.
  - **The labels.** The card's and the journal's text, and the play's colour.
  - `ui.test.cjs` and `errorlog.test.cjs` gained the new reason, the colour and the speed-log mark.
  - All 8 fail on 1.12.2.
- **Fixture.** Hand 17 is a river that began three-handed: River Test bets 30, and Third Seat folds.
  - `ui-check.mjs` gained the group *hud replayed street*. The card shows *Raise to 75* in yellow, under *Complex. Third Seat folded, so this street is solved as if only you and River Test had played it.* The browser solver took 2.2 to 2.5 s.
  - The model sheet says why the play is an estimate, and the speed log says *Complex, as if heads-up*.
  - On 1.12.2 the same spot gets the Simple guide's *Raise to 90*, with *A multiway street needs a different solver*, and four of the six checks fail.
  - `extension-check.mjs` plays the same river through the real extension's service worker and offscreen solver.
- **Validation (1.12.3).**
  - `npm test`: 145 of 145.
  - `npm run check`: passed.
  - `scripts/ui-check.mjs`: 778 of 778, with evidence recaptured in `UI Evidence/Fixture`.
    - A first full run had two page loads where the card was not placed within 30 s: the mobile 390×844 scenario and the step that unpins a card pinned in 1.11. Neither touches this change. Both groups then passed on their own (54 and 9 checks), and a second full run passed 778 of 778.
  - `scripts/extension-check.mjs`: 20 of 20, with evidence recaptured in `UI Evidence/Extension test profile`. The replayed river took 1.2 s.

Not tested here: a replayed flop with the Mac helper on the live page. The fixture has no Mac helper, so its replayed street is a river solved in the browser. In a script, the Mac helper's solve of the example flop took about 15 s at low priority. On a live flop, `atlas.log` will show how long the Simple guide stood in: *first play in … (Simple guide), exact in … (Complex, as if heads-up, Mac helper, …)*.

## 1.12.4: seats identified after PokerNow changed its table

On November 17 the user wrote: *"Can you take a look and inspect this extension for me why is it not working? Like I don't see its decisions anymore? Can you check its logs or something?"*

- **What the logs showed.** `atlas.log` ended on November 14 at 7:47 PM PST (hand #70, a chart play in 0.4 s), with no error after it. `helper.log` showed a table tab asking for the Mac helper every minute on November 17, from 12:35 to 1:09 AM and again from 3:36 AM. That call comes from the card's own script on a game page. So Atlas was loaded and running at a table for both sessions, and it logged no decision, no solve and no failure.
- **What the live page showed.** The user's open PokerNow tab was inspected through Chrome DevTools, read-only: nothing was clicked or changed.
  - It had seven seats (`.table-player`) and no `.table-player-name a` in any of them. Each name was plain text in `<span class="table-player-name-text">`.
  - Atlas's card held only its button.
  - PokerNow's table script, `game.bundle-ea4a39c8077c4b98535f.js`, was last modified on November 16 at 21:30 GMT (1:30 PM PST). It draws every name as plain text. The link to a player's page is now in the box that opens when a seat is clicked.
- **Cause.** `adapter.js` kept only the seats whose name was a link, and took the player ID from the link's address. With no links it returned no players. The card's state stayed *Reading the table…* (`live()`: `boot`), and nothing was observed or solved. An empty table was not a failure to Atlas, so the error log got nothing either.
- **Change.**
  - `hand-number.js` is the page bridge that already read the hand number from PokerNow's React props. It now also lists the player ID of each occupied seat, in `data-atlas-seats` as `{"seat":["ID","name"]}`. This is the ID the link carried, and the one PokerNow's public log gives each player, so `heroId`, the journal's keys and the stats are unchanged. A seat is listed only when the props name the player the page shows there. React keeps two copies of a component's props, and the copy an element points at can be a render behind, so both are tried. Nothing else crosses the bridge.
  - `adapter.js` reads a name that is still a link as before. Otherwise it takes the seat's ID from the bridge, only while the bridge's name for the seat is the name on the page and the ID looks like one.
  - A table with a seat Atlas can't identify is not read at all: `players` is empty and `unidentified` counts the seats. A play never comes from a table with a player missing or wrong.
  - `content.js` skips such a frame and reads the table again for up to 1.5 s, which covers a player who has just sat down. After that the card says *Cannot read this table* (`unread`), and the error log gets one warning each time it happens: *PokerNow’s page does not say who sits in 6 of its 6 occupied seats, so Atlas cannot read this table and gives no plays (PokerNow may have changed its page)*.
- **Checked against the live table.** The new bridge and adapter were run inside the user's open PokerNow tab, read-only. The bridge's attribute writes went to a stand-in object, not to the page.
  - They identified 6 of 6 seats with 6 different IDs, each 10 characters long like every PokerNow player ID, and found the user in seat 1 with two cards, blinds of 30/60, a pot of 150 and hand #16.
  - The same adapter without the bridge reported 6 of 6 seats unidentified.
  - Everything else Atlas reads from the page was where it was before the update: cards, bets, stacks, the pot, the blinds, the button, the turn mark, the betting buttons and PokerNow's control column.
  - PokerNow's log address in the new script is unchanged (`/api/games/…/log_v3?hand_number=…`).
- **Tests (3 new, 148 in all)**, in `integration.test.cjs`:
  - **The bridge.** It lists a seat whose props name the player shown, and takes the other copy when the first is a render behind. It leaves out a seat that neither copy names, an ID that isn't one, a seat with no name and an element with no props. Cards and other props don't cross. A page with no table gets no attribute.
  - **The adapter.** It identifies plain-text seats through the bridge. It reads no players when the bridge names someone else in a seat, has no entry for it, carries something that isn't an ID, or is missing or malformed.
  - **Linked names.** A name that is still a link is read from the link, whatever the bridge says.
  - The first two fail on 1.12.3. The third fails there only because 1.12.3 has no `unidentified` count.
- **Fixture.** `tests/preview` now draws PokerNow's new markup: plain-text names, with the React props the bridge reads on each seat. `server.py` loads the bridge on the fixture page, so every HUD group runs on the new markup. `?names=links` draws the table as it was, and `__qa.set({lost:true})` takes the props away.
  - `ui-check.mjs` gained the group *hud seats* (19 checks):
    - the play on plain-text names;
    - a seat the bridge is a moment behind on keeps the play, with nothing logged;
    - a table whose seats can't be identified shows *Cannot read this table*, with no play and one warning in the error log;
    - the play returns when the seats can be identified again;
    - linked names still give a play.
  - `extension-check.mjs` runs unchanged on the new markup. The real extension's bridge runs in the page's MAIN world there, and its content scripts read the seats from it.
- **Validation (1.12.4).**
  - `npm test`: 148 of 148.
  - `npm run check`: passed.
  - `scripts/ui-check.mjs`: 797 of 797 on the first full run, with evidence recaptured in `UI Evidence/Fixture`.
  - `scripts/extension-check.mjs`: 20 of 20, with evidence recaptured in `UI Evidence/Extension test profile`.

Not tested here: the installed extension at a live table. The new code was run inside the user's open PokerNow tab (above), but Atlas has to be reloaded in the user's Chrome before it uses it. After Reload, `atlas.log` should show *Atlas 1.12.4 started* and `speed:` lines again. A table Atlas can't read would show *does not say who sits*.
