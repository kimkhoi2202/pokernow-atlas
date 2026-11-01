# Atlas 1.2 · installed Chrome verification

These are real captures of the installed extension in the controlled PokerNow room, not a mockup or a mirrored review page. Two controlled players use play chips. Hand #11 follows the previous ten-hand demonstration.

- **01 Minimal Decision.png** — final compact desktop panel: turn Ac 7c on Jh 3d 7h 2c, bet 200 at about 84%, check about 16%.
- **02 Solver Details.png** — optional assumptions, sample sizes, convergence and action EV differences.
- **03 Facing a Bet.png** — river Kd, opponent bets 100 into 400; exact off-tree bet inserted, model calls 100. Pot including the bet is 500, call price 16.7%.
- **04 Mobile Decision.png** — final 390×844 layout; decision strip fits above the board and leaves betting controls visible. Settings and the Decision tab were exercised. Temporary viewport override was cleared.
- **05 Decision Panel.png** — browser screenshot clipped to the actual desktop panel, with no image reconstruction.
- **06 Recorded Hand.png** — completed hand #11 in the live HUD history, with all 11 hands saved and cloud queue clear.
- **Verification.json** — independent authenticated Convex readback of captured solver results and their assumptions. Run `node scripts/verify-decisions.mjs` to refresh.

The game is paused in the turn and river captures to keep the test state stable. Recording and cloud upload continued. The broad flop tree exceeded the memory guard and showed no advice. The local solver covers heads-up postflop abstractions; it does not solve every possible poker situation. Historical range estimates remain heuristics. The new installed review-page controls were not browser tested because browser policy blocks its extension URL; their service path and future-information cutoff were tested directly.
