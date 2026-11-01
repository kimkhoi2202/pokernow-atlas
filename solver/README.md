# Atlas decision solver

Real Discounted CFR via the open-source `postflop-solver`, compiled to local WebAssembly. Upstream commit `9d1509fe5077d019825f833eed04b16d342dfda1`, by Wataru Inariba, AGPL-3.0-or-later. The complete vendored source and license are included. Three raw-pointer autoreferences in action_tree.rs were made explicit for current Rust compiler compatibility. No algorithm changes.

Build with Rust, the wasm32-unknown-unknown target, and wasm-bindgen-cli 0.2.105:

```
cargo install wasm-bindgen-cli --version 0.2.105 --locked
python3 scripts/build-solver.py
```

The Rust wrapper accepts the board, both weighted ranges, street-start pot and effective stack, exact public action prefix, selected bet sizes, and rake assumptions. Cards use upstream notation. Amounts use hundredths of a chip to preserve fractional chips. It inserts observed bet/raise sizes into the tree rather than snapping them. Hero's exact cards select a result *after* the complete range-v-range solve; they do not replace the hero range. Returned frequencies and action EV differences are model-dependent approximate equilibrium results.

The extension's offscreen document hosts a disposable dedicated worker; heavy computation does not block PokerNow or hand recording. Compressed solver storage is capped at 256 MiB, worker lifetime at 25 seconds, iteration loop at 18 seconds / 500 iterations. Target root exploitability is 0.5% of street-start pot. A result above that threshold is explicitly unconverged. Resource guards may reject broad/deep flop trees, and the rejection states the tree's real size (a heads-up flop at 48 big blinds with wide ranges measured 0.5 to 10 GB compressed, against 15 to 50 MB for turn trees). Smaller convergence error does not certify the input ranges or make the abstraction a solution of unrestricted poker.

Supported: two players remaining at the start of the current postflop street, single-board no-limit Hold'em, consistent public log and visible stacks/pot. Unsupported: preflop, multiway street roots, other variants, unsupported exposed dead cards, incomplete/mismatched logs, hands with zero model reach, or oversized trees. There is no fabricated recommendation for unsupported spots.

History-derived ranges are **heuristics**, separate from the CFR engine: VPIP/PFR shrink toward a 40-hand prior (heads-up: opener 80%, caller 65%, 3-bettor or 4-bettor 24% of hands; otherwise 22% and 45%); preflop raises and reraises narrow a simple starting-hand ordering; prior postflop calls/aggression weight made-hand categories. This does not identify a unique true range and does not model an opponent's non-equilibrium future actions. Manual OOP/IP range, sizing and rake overrides are available in Settings. No preflop GTO charts, commercial solver API, learned neural value model, or node-locking engine is bundled.

For review, only entries at/before the saved decision and earlier completed hands inform the model. Later opponent reveals, future boards and later hands are excluded. Solves and their exact inputs, assumptions, convergence, frequencies and EVs are saved with captured decisions, then use the existing Convex queue. No betting action is automated.
