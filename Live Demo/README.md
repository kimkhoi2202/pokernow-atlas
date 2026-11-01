# Ten-hand live Chrome demonstration

These screenshots show the **installed extension on a real PokerNow room**, using two test players controlled by the agent. They are not fixture previews or games with strangers. The room uses play chips.

Ten completed hands were captured automatically and read back from `frugal-mongoose-110`. Every hand includes both hero cards, the public action log and captured table states. No manual log import was used. Hero results: 2,000 → 1,760 chips; −240 net. VPIP 60%, PFR 30%, 3-bet 25%, flop c-bet 50%.

| File | View |
| --- | --- |
| `01 Live Preflop.jpg` | Installed HUD with preflop equity and call price |
| `02 Live Turn.jpg` | Installed HUD during hand one |
| `03 Live Flop.jpg` | Flop odds, hand-category probabilities and a bet |
| `04 Facing a Bet.jpg` | Hand nine: 25.7% estimated equity and a 21.4% break-even call price |
| `05 Ten Saved Hands.jpg` | All ten completed hands, cards and net results in History |
| `06 Player Statistics.jpg` | Player metrics with opportunity denominators |
| `07 More Player Statistics.jpg` | Further player metrics and observed net chips |
| `08 Mobile History.jpg` | Real game and installed History drawer at 390 pixels |
| `Verification.json` | Authenticated cloud readback and per-hand evidence |

The test actions deliberately exercised UI/stat paths; they are not recommended poker strategy. During payout, PokerNow shows the remaining stack and prize separately. The latest adapter source includes the fix to combine these in Atlas, and needs an extension reload. Historical net results are already correct.

The real replay page is open in Chrome. Browser automation blocks observing `chrome-extension://` pages, so it was not captured through another route. Earlier review screenshots outside this directory are local previews, not evidence of the installed replay page.
