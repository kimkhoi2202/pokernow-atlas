#!/usr/bin/env node
/* Builds extension/pushfold-data.js: shove-or-fold equilibria for tables of 3 to 9 players at 4 to 15 big blinds.
 *   node scripts/build-pushfold.mjs [iterations=1200]
 * Uses the 169×169 all-in equity table in extension/preflop-data.js (Atlas's own evaluator) and the same method as
 * the heads-up chart there: fictitious play on the simplified game. Everyone is folded to a player, who shoves or
 * folds; each player behind may call, and once someone calls the rest fold (overcalls are left out, as most
 * shove-or-fold charts do). Stacks are equal, blinds are 0.5 and 1, no antes, no rake; the payoff is chips.
 * Card removal is counted between the shover and each caller, not between callers. */
import {writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const D = require('../extension/preflop-data.js');
const T = Number(process.argv[2] || 1200);
const C = D.classes, K = 169, R = 'AKQJT98765432', S = 'cdhs';
// Equity of class i against class j, and the number of valid combo pairs (card removal) between them.
const E = new Float64Array(K * K), W = new Float64Array(K * K);
for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) {
  if (i === j) E[i * K + j] = D.pairEquity.substr(i * 3, 3) / 1000;
  else { const [x, y] = i < j ? [i, j] : [j, i], k = x * 168 - x * (x - 1) / 2 + (y - x - 1), e = D.equity.substr(k * 3, 3) / 1000; E[i * K + j] = i < j ? e : 1 - e; }
}
const combos = c => { const out = []; for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) { if (c[0] === c[1] ? y <= x : c[2] === 's' ? x !== y : x === y) continue; out.push([c[0] + S[x], c[1] + S[y]]); } return out; };
const cc = C.map(combos);
for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) { let n = 0; for (const p of cc[i]) for (const q of cc[j]) if (!p.includes(q[0]) && !p.includes(q[1])) n++; W[i * K + j] = n; }
const WE = W.map((w, k) => w * E[k]);
const enc = arr => Array.from(arr, x => String.fromCharCode(48 + Math.round(x * 40))).join(''); // 0..1 in steps of 2.5%, '0'..'X'

/* Seats in preflop acting order: 0 … n-3 are the non-blind seats (first to act … button), n-2 the small blind,
 * n-1 the big blind. blind(k) is what seat k has posted. */
function solve(n, s) {
  const blind = k => k === n - 2 ? 0.5 : k === n - 1 ? 1 : 0;
  const push = Array.from({length: n - 1}, () => new Float64Array(K).fill(0.5));
  const call = Array.from({length: n - 1}, (_, k) => Array.from({length: n}, (_, j) => j > k ? new Float64Array(K).fill(0.3) : null));
  const avgPush = push.map(() => new Float64Array(K)), avgCall = call.map(row => row.map(c => c && new Float64Array(K)));
  const half = Math.floor(T / 2);
  for (let t = 1; t <= T; t++) {
    // Callers' best responses to each shover's current range: call when the call beats folding.
    for (let k = 0; k < n - 1; k++) for (let j = k + 1; j < n; j++) {
      const pot = 2 * s + 1.5 - blind(k) - blind(j), c = call[k][j];
      for (let h = 0; h < K; h++) {
        let num = 0, den = 0;
        for (let x = 0; x < K; x++) { const w = W[h * K + x] * push[k][x]; if (w) { den += w; num += w * E[h * K + x]; } }
        const br = den && (num / den) * pot - s + blind(j) > 0 ? 1 : 0;
        c[h] += (br - c[h]) / (t + 1);
      }
    }
    // Shovers' best responses: fold equity first, then equity against whoever calls first.
    for (let k = 0; k < n - 1; k++) {
      const p = push[k];
      for (let h = 0; h < K; h++) {
        let none = 1, ev = 0;
        for (let j = k + 1; j < n; j++) {
          const c = call[k][j];let den = 0, wc = 0, num = 0;
          for (let x = 0; x < K; x++) { const w = W[h * K + x]; if (!w) continue; den += w; const y = w * c[x]; if (y) { wc += y; num += y * E[h * K + x]; } }
          const pc = den ? wc / den : 0;
          if (pc > 0) ev += none * pc * ((num / wc) * (2 * s + 1.5 - blind(k) - blind(j)) - s + blind(k));
          none *= 1 - pc;
        }
        ev += none * 1.5;
        const br = ev > 0 ? 1 : 0;
        p[h] += (br - p[h]) / (t + 1);
      }
    }
    if (t > half) for (let k = 0; k < n - 1; k++) { for (let h = 0; h < K; h++) avgPush[k][h] += push[k][h]; for (let j = k + 1; j < n; j++) for (let h = 0; h < K; h++) avgCall[k][j][h] += call[k][j][h]; }
  }
  const div = T - half;
  return {push: avgPush.map(a => a.map(x => x / div)), call: avgCall.map(row => row.map(c => c && c.map(x => x / div)))};
}
const share = arr => { let n = 0; for (let h = 0; h < K; h++) n += arr[h] * cc[h].length; return n / 1326; };
const pct = x => (x * 100).toFixed(1) + '%';

const started = Date.now(), depths = [4, 6, 8, 10, 12, 15], tables = {};
// Heads-up first, as a check against the published chart in preflop-data.js (58% shove, 37% call at 10 big blinds).
const hu = solve(2, 10);
console.log(`check, heads-up 10 bb: shove ${pct(share(hu.push[0]))}, call ${pct(share(hu.call[0][1]))}`);
for (let n = 3; n <= 9; n++) {
  tables[n] = {};
  for (const s of depths) {
    const r = solve(n, s);
    tables[n][s] = r.push.map(enc).join('');
    console.log(`${n} players, ${s} bb: shoves ${r.push.map(p => pct(share(p))).join(' ')} · big blind calls the button ${pct(share(r.call[n - 3][n - 1]))}`);
  }
}
// A seat's equilibrium depends only on how many players are still to act behind it (the output above shows the same
// numbers for every table size), so one 9-player table serves 3 to 10 players: index by players behind, 1 to 8.
for (let n = 3; n < 9; n++) for (const s of depths) if (tables[9][s].slice((9 - n) * 169) !== tables[n][s]) throw new Error(`seat ranges differ at ${n} players, ${s} bb`);
const behind = {}; for (const s of depths) behind[s] = Array.from({length: 8}, (_, b) => tables[9][s].substr((7 - b) * 169, 169));
const out = `/* Generated by scripts/build-pushfold.mjs (${T} rounds of fictitious play per table) from the equity table in
 * preflop-data.js. Do not edit.
 * Shove-or-fold equilibria when everyone before you folded, at 4, 6, 8, 10, 12 and 15 big blinds: equal stacks,
 * blinds 0.5 and 1, no antes, chips; once a player calls, everyone behind folds. A seat's range depends only on how
 * many players are still to act behind it, so behind[depth][b - 1] is the range with b players behind (1 is the
 * small blind, 2 the button, …, 8 the first of nine), as 169 characters: the share of the time each starting-hand
 * class shoves, coded '0' (0%) to 'X' (100%), in the order of preflop-data.js. */
(function(root){
  const data={depths:${JSON.stringify(depths)},behind:${JSON.stringify(behind)}};
  if(typeof module!=='undefined')module.exports=data;else root.AtlasPushFold=data;
})(globalThis);
`;
await writeFile(new URL('../extension/pushfold-data.js', import.meta.url), out);
console.log(`done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
