/* PokerNow Atlas — dependency-free Hold'em evaluator and public-log statistics. */
(function (root) {
  'use strict';
  const RANKS = '23456789TJQKA', SUITS = 'cdhs', BASE = 15 ** 5;
  const CATEGORIES = ['High card', 'One pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush', 'Royal flush'];
  function card(value) {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 52) return value;
    const s = String(value).replace('10', 'T').replace(/[♣♦♥♠]/g, x => ({'♣':'c','♦':'d','♥':'h','♠':'s'}[x]));
    const r = RANKS.indexOf(s[0]?.toUpperCase()), u = SUITS.indexOf(s[1]?.toLowerCase());
    if (s.length !== 2 || r < 0 || u < 0) throw new Error('Invalid card');
    return u * 13 + r;
  }
  function straight(mask) {
    for (let high = 14; high >= 6; high--) if ((mask & (31 << (high - 6))) === (31 << (high - 6))) return high;
    return (mask & 4111) === 4111 ? 5 : 0;
  }
  function pack(category, values) { let n = category; for (let i = 0; i < 5; i++) n = n * 15 + (values[i] || 0); return n; }
  function evaluate(cards) {
    const counts = new Uint8Array(15), suits = [[], [], [], []]; let mask = 0;
    for (const c of cards) { const r = c % 13 + 2; counts[r]++; suits[Math.floor(c / 13)].push(r); mask |= 1 << (r - 2); }
    const flush = suits.find(s => s.length >= 5);
    if (flush) { const high = straight(flush.reduce((m,r) => m | 1 << (r - 2), 0)); if (high) return pack(high === 14 ? 9 : 8, [high]); }
    const groups = [[], [], [], [], []];
    for (let r = 14; r >= 2; r--) if (counts[r]) groups[counts[r]].push(r);
    const high = [...groups[1], ...groups[2], ...groups[3], ...groups[4]].sort((a,b) => b-a);
    if (groups[4].length) return pack(7, [groups[4][0], ...high.filter(r => r !== groups[4][0]).slice(0,1)]);
    if (groups[3].length && groups[2].length + groups[3].length > 1) return pack(6, [groups[3][0], Math.max(groups[2][0] || 0, groups[3][1] || 0)]);
    if (flush) return pack(5, flush.sort((a,b) => b-a).slice(0,5));
    const st = straight(mask); if (st) return pack(4, [st]);
    if (groups[3].length) return pack(3, [groups[3][0], ...high.filter(r => r !== groups[3][0]).slice(0,2)]);
    if (groups[2].length >= 2) return pack(2, [...groups[2].slice(0,2), ...high.filter(r => !groups[2].slice(0,2).includes(r)).slice(0,1)]);
    if (groups[2].length) return pack(1, [groups[2][0], ...high.filter(r => r !== groups[2][0]).slice(0,3)]);
    return pack(0, high.slice(0,5));
  }
  const category = score => Math.floor(score / BASE);
  function random(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
  // Why an equity request cannot run, or '' when it can. The live HUD asks first, because PokerNow
  // flips flop cards one at a time and can briefly show the last board beside new hole cards.
  function problem({hole = [], board = [], opponents = 1, known = [], dead = []} = {}) {
    try { hole = hole.map(card); board = board.map(card); known = known.map(h => h.map(card)); dead = dead.map(card); } catch { return 'Unreadable card'; }
    const seen = [...hole,...board,...known.flat(),...dead];
    if (hole.length !== 2) return 'Need two hole cards';
    if (![0,3,4,5].includes(board.length)) return 'Board is still being dealt';
    if (new Set(seen).size !== seen.length) return 'The same card appears twice';
    if (known.some(h => h.length > 2) || !Number.isInteger(opponents) || opponents < 1 || opponents > 9 || known.length > opponents || seen.length+(5-board.length)+opponents*2-known.flat().length>52) return 'Invalid Hold’em input';
    return '';
  }
  function simulate({hole, board = [], opponents = 1, known = [], dead = [], iterations = 10000, seed = 73821}) {
    hole = hole.map(card); board = board.map(card); known = known.map(h => h.map(card)); dead = dead.map(card);
    const issue = problem({hole, board, opponents, known, dead}); if (issue) throw new Error(issue);
    const seen = [...hole,...board,...known.flat(),...dead];
    iterations = Number.isFinite(iterations)?Math.max(1000, Math.min(30000, Math.floor(iterations))):10000;
    const deck = Array.from({length:52}, (_,i) => i).filter(c => !seen.includes(c)), rng = random(seed);
    let wins = 0, ties = 0, equity = 0; const distribution = Array(10).fill(0);
    for (let trial = 0; trial < iterations; trial++) {
      let used = 0; const swaps = [];
      const draw = () => { const j = used + Math.floor(rng() * (deck.length - used)); swaps.push([used,j]); [deck[used],deck[j]] = [deck[j],deck[used]]; return deck[used++]; };
      const runout = [...board]; while (runout.length < 5) runout.push(draw());
      const hero = evaluate([...hole,...runout]); let best = hero, tied = 1;
      for (let p = 0; p < opponents; p++) {
        const hand = [...(known[p]||[])];while(hand.length<2)hand.push(draw());const score = evaluate([...hand,...runout]);
        if (score > best) { best = score; tied = 1; } else if (score === best) tied++;
      }
      if (best === hero) { equity += 1 / tied; if (tied === 1) wins++; else ties++; }
      distribution[category(hero)]++;
      for (let i = swaps.length-1; i >= 0; i--) { const [a,b] = swaps[i]; [deck[a],deck[b]] = [deck[b],deck[a]]; }
    }
    let outcomes = iterations, exact = false;
    // Exact final-category distribution on flop/turn/river, independent of opponent ranges.
    if (board.length >= 3) {
      distribution.fill(0); outcomes = 0; exact = true;
      const add = cards => { distribution[category(evaluate([...hole,...board,...cards]))]++; outcomes++; };
      if (board.length === 5) add([]);
      else for (let i = 0; i < deck.length; i++) { if (board.length === 4) add([deck[i]]); else for (let j = i+1; j < deck.length; j++) add([deck[i],deck[j]]); }
    }
    const current = board.length >= 3 ? category(evaluate([...hole,...board])) : null;
    const improving = board.length >= 3 && board.length < 5 ? deck.filter(c => category(evaluate([...hole,...board,c])) > current) : [];
    return {equity:equity/iterations,win:wins/iterations,tie:ties/iterations,loss:1-(wins+ties)/iterations,iterations,standardError:Math.sqrt((equity/iterations)*(1-equity/iterations)/iterations),distribution:distribution.map(n=>n/outcomes),exact,outcomes,current,improving:improving.map(c=>RANKS[c%13]+SUITS[Math.floor(c/13)]),improveByRiver:current === null ? null : distribution.reduce((n,v,i)=>n+(i>current?v:0),0)/outcomes};
  }
  /* Equity against weighted ranges. Each opponent's hand is drawn in proportion to its weight, skipping hands
   * that collide with the board, your cards or another opponent's hand; the runout is then dealt at random. */
  function rangeEquity({hole, board = [], ranges, iterations = 6000, seed = 52711}) {
    hole = hole.map(card); board = board.map(card);
    const dead = new Set([...hole, ...board]), rng = random(seed);
    const lists = ranges.map(r => r.map(x => ({cards: x.cards.map(card), weight: x.weight})).filter(x => x.weight > 0 && !x.cards.some(c => dead.has(c))));
    if (!lists.length || lists.some(l => !l.length)) throw new Error('An opponent range has no hands left');
    const totals = lists.map(l => { let s = 0; return l.map(x => s += x.weight); });
    let equity = 0, done = 0;
    for (let trial = 0; trial < iterations; trial++) {
      const taken = new Set(dead), hands = [];
      for (let p = 0; p < lists.length; p++) {
        let pick = null;
        for (let tries = 0; tries < 40 && !pick; tries++) {
          const target = rng() * totals[p].at(-1); let lo = 0, hi = totals[p].length - 1;
          while (lo < hi) { const mid = (lo + hi) >> 1; if (totals[p][mid] >= target) hi = mid; else lo = mid + 1; }
          if (!lists[p][lo].cards.some(c => taken.has(c))) pick = lists[p][lo].cards;
        }
        if (!pick) break;
        pick.forEach(c => taken.add(c)); hands.push(pick);
      }
      if (hands.length !== lists.length) continue;
      const runout = [...board];
      while (runout.length < 5) { const c = Math.floor(rng() * 52); if (!taken.has(c)) { taken.add(c); runout.push(c); } }
      const hero = evaluate([...hole, ...runout]); let best = hero, tied = 1;
      for (const h of hands) { const s = evaluate([...h, ...runout]); if (s > best) { best = s; tied = 1; } else if (s === best) tied++; }
      if (best === hero) equity += 1 / tied;
      done++;
    }
    if (!done) throw new Error('Could not deal from these ranges');
    return {equity: equity / done, iterations: done, standardError: Math.sqrt((equity / done) * (1 - equity / done) / done)};
  }
  const definitions = {
    vpip:['VPIP','Hands with a voluntary preflop call or raise. Forced blinds and antes do not count.'],
    pfr:['PFR','Hands with any preflop raise.'],
    rfi:['RFI','Raise first in: raises when the action reaches a player in an unopened pot.'],
    threeBet:['3-bet','Preflop re-raise, divided by hands where the player acted facing one raise.'],
    foldThree:['Fold to 3-bet','Folds after raising preflop and then facing a 3-bet.'],
    fourBet:['4-bet','Preflop fourth bet, divided by hands where the player acted facing a 3-bet.'],
    cbet:['Flop c-bet','Flop bet by the last preflop raiser when no one has bet first.'],
    foldCbet:['Fold to c-bet','Folds when facing a flop continuation bet.'],
    checkRaise:['Check-raise','Postflop check-raises, divided by streets where the player checked then faced a bet.'],
    wtsd:['WTSD','Went to showdown, divided by hands where the player saw a flop.'],
    wsd:['W$SD','Won any portion of a showdown pot, divided by showdowns. Split pots count as wins.'],
    won:['Won hand','Won any portion of the pot, divided by completed hands.'],
    af:['AF','Postflop bets plus raises, divided by postflop calls. No calls gives no finite ratio.'],
    afq:['AFq','Postflop bets plus raises, divided by bets, raises, calls, and folds. Checks excluded.']
  };
  const blank = (id,name) => ({id,name,hands:0,vpip:0,pfr:0,rfi:0,rfiOpp:0,threeBet:0,threeBetOpp:0,foldThree:0,foldThreeOpp:0,fourBet:0,fourBetOpp:0,cbet:0,cbetOpp:0,foldCbet:0,foldCbetOpp:0,checkRaise:0,checkRaiseOpp:0,sawFlop:0,wtsd:0,wsd:0,won:0,bets:0,calls:0,folds:0,net:0});
  function stats(entries) {
    const sorted = [...new Map(entries.filter(e=>e && typeof e.msg === 'string' && /^\d+$/.test(String(e.createdAt))).map(e=>[String(e.createdAt),e])).values()].sort((a,b)=>Number(a.createdAt)-Number(b.createdAt));
    const players = Object.create(null), hands = []; let hand = null;
    const identity = msg => { const m = msg.match(/"(.*?) @ ([^"\s]+)"/); return m ? {name:m[1],id:m[2]} : null; };
    for (const e of sorted) {
      const msg = e.msg, who = identity(msg);
      if (/^-- starting hand #/.test(msg)) { hand = {number:Number(msg.match(/#(\d+)/)[1]),players:Object.create(null),street:0,raises:0,lastRaiser:null,firstFlopAction:true,flopBettor:null,complete:false,holdem:/Texas Hold'em/i.test(msg)}; hands.push(hand); continue; }
      if (!hand || !hand.holdem) continue;
      if (/^Player stacks:/.test(msg)) {
        for (const m of msg.matchAll(/#(\d+) "(.*?) @ ([^"]+)" \(([\d.,]+)\)/g)) { const id=m[3]; players[id] ||= blank(id,m[2]); players[id].name=m[2]; hand.players[id]={id,flags:{},invested:0,collected:0,streetBet:0,folded:false,checked:false}; }
        continue;
      }
      const street = /^(Flop|Turn|River):/i.exec(msg);
      if (street) { hand.street = {flop:1,turn:2,river:3}[street[1].toLowerCase()]; for (const p of Object.values(hand.players)) { p.streetBet=0; p.checked=false; if (hand.street===1 && !p.folded) p.flags.sawFlop=1; } continue; }
      if (/^-- ending hand #/.test(msg)) {
        hand.complete = true;
        const remaining = Object.values(hand.players).filter(p=>!p.folded), showdown = hand.street===3 && remaining.length>1;
        for (const p of Object.values(hand.players)) { const s=players[p.id]; s.hands++; for (const [key,n] of Object.entries(p.flags)) s[key]=(s[key]||0)+n; if (p.collected>0) s.won++; if (showdown && !p.folded) { s.wtsd++; if(p.collected>0) s.wsd++; } s.net+=p.collected-p.invested; }
        continue;
      }
      if (!who || !hand.players[who.id]) continue;
      const p=hand.players[who.id], f=p.flags; let m;
      if ((m=msg.match(/^Uncalled bet of ([\d.]+) returned/))) { p.invested-=Number(m[1]); p.streetBet-=Number(m[1]); continue; }
      if ((m=msg.match(/ collected ([\d.]+) from/))) { p.collected+=Number(m[1]); continue; }
      const action = msg.match(/^".*? @ [^"]+" (folds|checks|calls|bets|raises to|posts a small blind of|posts a big blind of|posts an ante of|posts a dead blind of)\b(?: ([\d.]+))?/);
      if (!action) continue;
      const a=action[1], amount=Number(action[2]||0), voluntary=['folds','checks','calls','bets','raises to'].includes(a);
      if (!hand.street && voluntary) {
        if (!hand.raises && !Object.values(hand.players).some(q=>q.flags.vpip)) { f.rfiOpp=1; if(a==='raises to'||a==='bets') f.rfi=1; }
        if(hand.raises===1) { f.threeBetOpp=1; if(a==='raises to') f.threeBet=1; }
        if(hand.raises===2) { f.fourBetOpp=1; if(a==='raises to') f.fourBet=1; if(f.pfr) { f.foldThreeOpp=1; if(a==='folds') f.foldThree=1; } }
        if(['calls','bets','raises to'].includes(a)) f.vpip=1;
        if(a==='raises to'||a==='bets') { f.pfr=1; hand.raises++; hand.lastRaiser=p.id; }
      }
      if (hand.street && voluntary) {
        if (p.checked && ['folds','calls','raises to'].includes(a)) { f.checkRaiseOpp=(f.checkRaiseOpp||0)+1; if(a==='raises to') f.checkRaise=(f.checkRaise||0)+1; p.checked=false; }
        if (hand.street===1) {
          if (p.id===hand.lastRaiser && hand.firstFlopAction) { f.cbetOpp=1; if(a==='bets') { f.cbet=1; hand.flopBettor=p.id; } }
          if (hand.flopBettor && p.id!==hand.flopBettor && !f.foldCbetOpp && ['folds','calls','raises to'].includes(a)) { f.foldCbetOpp=1; if(a==='folds') f.foldCbet=1; }
          if(a==='bets'||a==='raises to') hand.firstFlopAction=false;
          if(a==='raises to')hand.flopBettor=null;
        }
        if(a==='bets'||a==='raises to') f.bets=(f.bets||0)+1;
        if(a==='calls') f.calls=(f.calls||0)+1;
        if(a==='folds') f.folds=(f.folds||0)+1;
      }
      if(a==='folds') p.folded=true;
      if(a==='checks') p.checked=true;
      if(a==='raises to'||a==='bets'||a==='calls') { p.invested+=Math.max(0,amount-p.streetBet); p.streetBet=amount; }
      else if(a.includes('blind of')) { p.invested+=amount; if(!a.includes('dead blind')) p.streetBet+=amount; }
      else if(a.includes('ante of')) p.invested+=amount;
    }
    return {players:Object.values(players),hands:hands.filter(h=>h.complete&&h.holdem).length,observedHands:hands.filter(h=>h.holdem).length,lastHand:hands.at(-1)?.number||0,firstHand:hands[0]?.number||0};
  }
  function metric(player,key) {
    if(!player) return {value:null,n:0,d:0};
    const d = {vpip:player.hands,pfr:player.hands,rfi:player.rfiOpp,threeBet:player.threeBetOpp,foldThree:player.foldThreeOpp,fourBet:player.fourBetOpp,cbet:player.cbetOpp,foldCbet:player.foldCbetOpp,checkRaise:player.checkRaiseOpp,wtsd:player.sawFlop,wsd:player.wtsd,won:player.hands,af:player.calls,afq:player.bets+player.calls+player.folds}[key]||0;
    const n = key==='af'||key==='afq'?player.bets:player[key]||0;
    return {value:d?n/d:null,n,d};
  }
  const api={card,evaluate,category,problem,simulate,rangeEquity,stats,metric,definitions,CATEGORIES,RANKS,SUITS};
  if(typeof module!=='undefined') module.exports=api; else root.PokerAtlas=api;
})(typeof globalThis!=='undefined'?globalThis:this);
