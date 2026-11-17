# Atlas 1.12.4 UI evidence

Every image here is a real capture from the current code, taken by `scripts/ui-check.mjs` and `scripts/extension-check.mjs` in a **throwaway headless Chrome for Testing profile**. There are two kinds of evidence, labelled separately. Neither is the user's installed extension in their own Chrome, and no capture shows the user's real hands, account or archive.

| Folder | Surface | What is real | What is simulated |
| --- | --- | --- | --- |
| `Fixture/` | Local fixture at `http://127.0.0.1:8766` (`tests/preview`) | Production HUD/journal scripts and CSS, PokerNow's public CSS, the archive/recorder code, and the real WASM solver running in a page worker | Chrome runtime and cloud transport (labelled **LOCAL PREVIEW** on screen), PokerNow markup and hands, the 400-hand stress library |
| `Extension test profile/` | The real unpacked extension, loaded from a sanitized copy with no `.private` credentials | Content-script injection, service worker, offscreen WASM solver, IndexedDB recording and the `chrome-extension://` journal page | PokerNow hostnames resolve to a local HTTPS fixture, and the Convex host resolves to a closed port, so no cloud backup runs |

Results: **797 fixture assertions passed, 0 failed** (`Fixture/ui-check-report.json`) and **20 extension assertions passed, 0 failed** (`Extension test profile/extension-check-report.json`). Each report lists every individual check.

Conditions covered: desktop 1440×900, laptop 1280×800, intermediate 1024×768, mobile portrait 390×844, landscape phone 844×390, 200% browser zoom on a 1280×800 window (rendered as 640×400 at 2× density), and a 24 px default browser font (at 1280×800, and at 1024×768 where the HUD switches to its one-line ticker). The HUD was also tested in the Night theme at XL text, with very long player names and 8-digit stacks, and at a full ten-seat table.

Besides layout, the checks assert the design rules this version was built around. The HUD's Atlas button joins the foot of PokerNow's own control column at the same size as PokerNow's buttons. While minimised it shows the current play. Open, the card sits on the Atlas button with their top-right corners together, grows out of the button's square and shrinks back into it, at every table size; at a full table it may cover the end of a seat beside the button (the full-table checks). The card never covers PokerNow's control columns, the board, your cards or the betting buttons, PokerNow's raise panel included. There are no accent stripes (inset shadows, thick left borders or thin coloured bars) and no monospace type. Uppercase appears only where the PokerNow look copies PokerNow's own buttons and table labels. The journal masthead is the word Atlas with no logo, notes have no box border or resize handle and grow with their text, filters stay on one line, and row text shares a baseline.

## Fixture captures

| File | What it shows |
| --- | --- |
| `Fixture/HUD desktop-1440x900 1 facing a bet.png` | HUD, desktop 1440×900: river, facing a 30-chip bet. Real WASM solver output. |
| `Fixture/HUD desktop-1440x900 3 model tray.png` | HUD, desktop 1440×900: model tray open. |
| `Fixture/HUD desktop-1440x900 3 players tray.png` | HUD, desktop 1440×900: players tray open. |
| `Fixture/HUD desktop-1440x900 3 hands tray.png` | HUD, desktop 1440×900: hands tray open. |
| `Fixture/HUD desktop-1440x900 3 settings tray.png` | HUD, desktop 1440×900: settings tray open. |
| `Fixture/HUD desktop-1440x900 4 minimised.png` | HUD, desktop 1440×900: minimised to the Atlas button under PokerNow's controls, with the current play beside it. |
| `Fixture/HUD laptop-1280x800 1 facing a bet.png` | HUD, laptop 1280×800: river, facing a 30-chip bet. Real WASM solver output. |
| `Fixture/HUD laptop-1280x800 3 model tray.png` | HUD, laptop 1280×800: model tray open. |
| `Fixture/HUD intermediate-1024x768 1 facing a bet.png` | HUD, intermediate 1024×768: river, facing a 30-chip bet. Real WASM solver output. |
| `Fixture/HUD intermediate-1024x768 3 model tray.png` | HUD, intermediate 1024×768: model tray open. |
| `Fixture/HUD mobile-390x844 1 facing a bet.png` | HUD, mobile 390×844: river, facing a 30-chip bet. Real WASM solver output. |
| `Fixture/HUD mobile-390x844 2 sheet.png` | HUD, mobile 390×844: expanded sheet; board echoed, betting buttons stay visible. |
| `Fixture/HUD mobile-390x844 3 model tray.png` | HUD, mobile 390×844: model tray open. |
| `Fixture/HUD mobile-390x844 3 players tray.png` | HUD, mobile 390×844: players tray open. |
| `Fixture/HUD mobile-390x844 3 hands tray.png` | HUD, mobile 390×844: hands tray open. |
| `Fixture/HUD mobile-390x844 3 settings tray.png` | HUD, mobile 390×844: settings tray open. |
| `Fixture/HUD landscape-844x390 1 facing a bet.png` | HUD, landscape phone 844×390: river, facing a 30-chip bet. Real WASM solver output. |
| `Fixture/HUD landscape-844x390 2 sheet.png` | HUD, landscape phone 844×390: expanded sheet; board echoed, betting buttons stay visible. |
| `Fixture/HUD landscape-844x390 3 model tray.png` | HUD, landscape phone 844×390: model tray open. |
| `Fixture/HUD zoom200-1280x800 1 facing a bet.png` | HUD, 200% zoom (1280×800 window): river, facing a 30-chip bet. Real WASM solver output. |
| `Fixture/HUD zoom200-1280x800 2 sheet.png` | HUD, 200% zoom (1280×800 window): expanded sheet; board echoed, betting buttons stay visible. |
| `Fixture/HUD zoom200-1280x800 3 model tray.png` | HUD, 200% zoom (1280×800 window): model tray open. |
| `Fixture/HUD font24-1280x800 1 facing a bet.png` | HUD, 24px default font (1280×800): river, facing a 30-chip bet. Real WASM solver output. |
| `Fixture/HUD font24-1280x800 3 model tray.png` | HUD, 24px default font (1280×800): model tray open. |
| `Fixture/HUD state 1 flop simple guide.png` | HUD: a heads-up flop without the Mac helper gets the Simple guide (equity against estimated ranges, compared with the price). |
| `Fixture/HUD state 2 preflop chart.png` | HUD: preflop advice comes from the chart, labelled as a chart, with the exact raise size. |
| `Fixture/HUD state 3 night XL text.png` | HUD: Night theme at XL text size. |
| `Fixture/HUD state 4 long names.png` | HUD: very long player names and 8-digit stacks wrap without overflow. |
| `Fixture/HUD state Simple guide while solving.png` | HUD: a heads-up turn the solver is still working on shows the Simple guide, labelled, until the solver’s play replaces it. |
| `Fixture/HUD state replayed street.png` | HUD: a river that began three-handed is heads-up after a fold; the solver takes it as if only the two players left had played it, shown in yellow as an estimate. |
| `Fixture/HUD state unread table.png` | HUD: PokerNow’s page no longer says who sits in each seat, so the card says it cannot read the table instead of staying silent; the error log has the same line. |
| `Fixture/HUD large-text-1024x768 1 ticker.png` | HUD, 1024×768 with a 24px default font: the card would be too wide, so the ticker is used. |
| `Fixture/HUD full table 1 card on the button.png` | HUD, 2000×977, full table: the card grows out of the Atlas button as at a heads-up table. It may cover the end of a seat beside the button, never PokerNow’s controls, the board, your cards or the betting buttons. |
| `Fixture/HUD full table 2 players tray.png` | HUD, 2000×977, full table: the players tray lengthens the card downwards from the Atlas button. |
| `Fixture/HUD advice 1 strategy grid.png` | HUD, 2000×977: the Model tray on a river solve, with the strategy for every hand on the 13×13 grid (your hand outlined) and a switch to either range. |
| `Fixture/HUD advice 2 multiway.png` | HUD, 2000×977, three players: the multiway model’s average chips for each play, and an opponent’s estimated range on the grid. |
| `Fixture/HUD advice 3 raise panel.png` | HUD, 2000×977: with PokerNow’s raise panel open, the card stays above it. |
| `Fixture/HUD review 1 after your turn.png` | HUD, 2000×977: after you call, the card keeps the decision you just made: Atlas’s play, what you did and whether it matched. ← and → step through your earlier decisions. |
| `Fixture/HUD review 2 an earlier decision.png` | HUD, 2000×977: ← steps back to a decision from an earlier hand, worked out between turns. Atlas’s decision shows as it would have live (play, mix and how it was worked out), then what you did. |
| `Fixture/HUD dock 1 card on the button.png` | HUD, 1024×768: the open card sits on the Atlas button, top-right corners together; PokerNow’s sound, pause and stop stay uncovered above it. |
| `Fixture/HUD dock 2 full table.png` | HUD, 1440×900, full table: the card grows out of the Atlas button as at a heads-up table, covering the end of the seat beside it but none of PokerNow’s controls, the board, your cards or the betting buttons. |
| `Fixture/HUD mobile-390x844 5 long names players.png` | HUD, 390×844: players tray with very long names; the betting buttons stay visible. |
| `Fixture/Journal desktop-1440x900 1 replay start.png` | Journal, desktop 1440×900: hand #5 at its first step; later actions and the result are hidden. |
| `Fixture/Journal desktop-1440x900 2 last step.png` | Journal, desktop 1440×900: hand #5 at the river; result revealed at the end. |
| `Fixture/Journal intermediate-1024x768 1 replay start.png` | Journal, intermediate 1024×768: hand #5 at its first step; later actions and the result are hidden. |
| `Fixture/Journal intermediate-1024x768 2 last step.png` | Journal, intermediate 1024×768: hand #5 at the river; result revealed at the end. |
| `Fixture/Journal mobile-390x844 1 replay start.png` | Journal, mobile 390×844: hand #5 at its first step; later actions and the result are hidden. |
| `Fixture/Journal mobile-390x844 2 last step.png` | Journal, mobile 390×844: hand #5 at the river; result revealed at the end. |
| `Fixture/Journal zoom200-1280x800 1 replay start.png` | Journal, 200% zoom (1280×800 window): hand #5 at its first step; later actions and the result are hidden. |
| `Fixture/Journal zoom200-1280x800 2 last step.png` | Journal, 200% zoom (1280×800 window): hand #5 at the river; result revealed at the end. |
| `Fixture/Journal font24-1280x800 1 replay start.png` | Journal, 24px default font (1280×800): hand #5 at its first step; later actions and the result are hidden. |
| `Fixture/Journal font24-1280x800 2 last step.png` | Journal, 24px default font (1280×800): hand #5 at the river; result revealed at the end. |
| `Fixture/Journal desktop-1440x900 3 model check.png` | Journal: captured river decision analysed with the real local solver; frequencies, ΔEV and convergence. |
| `Fixture/Journal settings 1 desktop.png` | Journal Settings page, 1440×900: backup, display, the Mac helper, recorded equity, table data, the error log, stat definitions and the version, moved here from the card. |
| `Fixture/Journal settings 2 dropdown.png` | Journal Settings: Atlas’s own dropdown for Opponents, open, with the focus ring on the button. |
| `Fixture/Journal settings 3 mobile.png` | Journal Settings at 390×844: one column, Opponents dropdown open. |
| `Fixture/Journal stress 1 desktop scrolled.png` | Journal: simulated 400-hand library with long table names, multi-tabling and 8-digit stacks, scrolled mid-list. |
| `Fixture/Journal stress 4 night theme.png` | Journal: Night theme on the stress library. |
| `Fixture/Journal stress 2 mobile library.png` | Journal, 390×844: stress library list view. |
| `Fixture/Journal stress 3 mobile hand.png` | Journal, 390×844: stress hand detail with a long table name. |

## Real extension in an isolated test profile

| File | What it shows |
| --- | --- |
| `Extension test profile/Extension 1 HUD river.png` | Real unpacked extension in an isolated test profile: river decision solved by the offscreen WASM solver. |
| `Extension test profile/Extension 2 HUD model details.png` | Real extension: model details (ranges, tree, convergence) for the live solve. |
| `Extension test profile/Extension 3 HUD facing a bet.png` | Real extension: facing a 30-chip river bet. The card grows out of the Atlas button, top-right corners together. |
| `Extension test profile/Extension 4 HUD flop simple guide.png` | Real extension: without the Mac helper, the flop gets the Simple guide. |
| `Extension test profile/Extension 4b HUD replayed street.png` | Real extension: a river that began three-handed is heads-up after a fold; the offscreen solver takes it as if only the two players left had played it, shown in yellow. |
| `Extension test profile/Extension 5 HUD hands tray.png` | Real extension: hands recorded in this test profile, with local-only status (no cloud connection in the sanitized copy). |
| `Extension test profile/Extension 6 journal recorded hand.png` | Real extension journal (chrome-extension:// page in the isolated test profile): hand #8 with the live solve recorded at the decision. |
| `Extension test profile/Extension 7 journal settings.png` | Real extension: the journal’s Settings page (chrome-extension://), opened from the card’s All settings link. |
| `Extension test profile/Extension 8 journal mobile.png` | Real extension journal at 390×844. |
| `Extension test profile/Extension 9 HUD mobile.png` | Real extension HUD at 390×844: one-line ticker above the table. |

## Reproduce

```sh
cd 'outputs/PokerNow Atlas'
npm test && npm run check
node scripts/ui-check.mjs --capture 'UI Evidence/Fixture'          # starts tests/preview/server.py if needed
node scripts/extension-check.mjs --capture 'UI Evidence/Extension test profile'
```

Both scripts look for Chrome for Testing in `~/.cache/puppeteer/chrome`; set `CHROME_PATH` to override. The extension check requires Chrome for Testing, because branded Chrome ignores `--load-extension`. Viewport, zoom and font overrides apply only inside the throwaway profile, which is deleted afterwards. `Generation Scripts/capture-ui.mjs` in the workspace runs both and rewrites this file with `evidence-readme.mjs`.
