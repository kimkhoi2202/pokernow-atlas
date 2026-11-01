const {test}=require('node:test');
const assert=require('node:assert/strict');
const A=require('../extension/engine.js');
const rank=s=>A.evaluate(s.split(' ').map(A.card));
test('all hand classes, wheel and best five cards',()=>{
  const fixtures=[['As Kd 9c 7h 5s 3c 2h',0],['As Ad Kc Jh 8s 4h 2c',1],['As Ad Kc Kh 8s 4h 2c',2],['As Ad Ac Kh 8s 4h 2c',3],['As 2d 3c 4h 5s Kh Qc',4],['As Js 9s 7s 3s Kd Qh',5],['As Ad Ac Kh Ks Kd 2c',6],['As Ad Ac Ah Ks 3d 2c',7],['9s 8s 7s 6s 5s Ad Ac',8],['As Ks Qs Js Ts 2d 3c',9]];
  for(const [s,c] of fixtures)assert.equal(A.category(rank(s)),c,s);
  assert(rank('2c 3d 4h 5s 6c Kd Qd')>rank('Ac 2d 3h 4s 5c Kd Qd'));
  assert.equal(rank('As Ad Ac Ah Ks 3d 2c'),rank('As Ad Ac Ah Ks Qd Jc'));
  assert.equal(rank('As Ad Ac Kh Ks 3d 2c'),rank('As Ad Ac Kh Ks Qd Jc'));
  assert(rank('As Ad Ac Kh Ks 3d 2c')>rank('Ks Kd Kc Ah As 3d 2c'));
});
test('all 2,598,960 five-card hands have the standard category counts',()=>{
  const counts=Array(10).fill(0);
  for(let a=0;a<48;a++)for(let b=a+1;b<49;b++)for(let c=b+1;c<50;c++)for(let d=c+1;d<51;d++)for(let e=d+1;e<52;e++)counts[A.category(A.evaluate([a,b,c,d,e]))]++;
  assert.deepEqual(counts,[1302540,1098240,123552,54912,10200,5108,3744,624,36,4]);
});
test('forced win, forced loss, ties and split-pot equity',()=>{
  const board=['Ah','Kh','Qh','Jh','Th'];
  const tie=A.simulate({hole:['2c','3d'],board,opponents:3,iterations:1000});
  assert.equal(tie.equity,.25);assert.equal(tie.tie,1);assert.equal(tie.win,0);
  const win=A.simulate({hole:['Ah','Kh'],board:['Qh','Jh','Th','2c','3d'],opponents:1,iterations:1000});
  assert.equal(win.equity,1);
  const loss=A.simulate({hole:['2c','2d'],board:['Ah','Kh','Qh','Jh','3d'],opponents:1,known:[['Th','9h']],iterations:1000});
  assert.equal(loss.equity,0);
});
test('exact turn flush probability; known cards and input validation',()=>{
  const r=A.simulate({hole:['Ah','Kh'],board:['Qh','2h','7c','3d'],iterations:1000});
  assert.equal(r.exact,true);assert.equal(r.outcomes,46);assert.equal(r.distribution[5],9/46);
  assert(Math.abs(r.distribution.reduce((a,b)=>a+b,0)-1)<1e-12);
  const dead=A.simulate({hole:['Ah','Kh'],board:['Qh','2h','7c','3d'],dead:['4h'],iterations:1000});
  assert.equal(dead.distribution[5],8/45);
  assert.throws(()=>A.simulate({hole:['As','As']}));
  assert.throws(()=>A.simulate({hole:['As','Kd'],board:['3h']}));
});
test('input check names the table states the live HUD must wait out',()=>{
  assert.equal(A.problem({hole:['Qh','5h'],board:['8h','9d','8s'],opponents:1}),'');
  assert.equal(A.problem({hole:['Qh','5h'],board:[],opponents:2,known:[['Th']],dead:['2c','3c']}),'');
  // PokerNow flips flop cards one at a time.
  assert.equal(A.problem({hole:['Qh','5h'],board:['8h']}),'Board is still being dealt');
  assert.equal(A.problem({hole:['Qh','5h'],board:['8h','9d']}),'Board is still being dealt');
  // The last hand's board can sit beside new hole cards for a moment.
  assert.equal(A.problem({hole:['Qh','5h'],board:['Qh','9d','8s']}),'The same card appears twice');
  assert.equal(A.problem({hole:['Qh','5h'],board:['8h','9d','8s'],known:[['8h','2c']]}),'The same card appears twice');
  assert.equal(A.problem({hole:['Qh'],board:[]}),'Need two hole cards');
  assert.equal(A.problem({hole:['Qh','Zz']}),'Unreadable card');
  assert.equal(A.problem({hole:['Qh','5h'],opponents:0}),'Invalid Hold’em input');
  assert.throws(()=>A.simulate({hole:['Qh','5h'],board:['8h','9d']}),/still being dealt/);
});
test('aces have plausible heads-up random-hand equity',()=>{
  const r=A.simulate({hole:['As','Ad'],iterations:10000});assert(r.equity>.83&&r.equity<.88);
});
test('seven-card evaluation agrees with best of all 21 five-card subsets',()=>{
  let seed=19398;const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%52;};
  for(let sample=0;sample<2000;sample++){
    const set=new Set();while(set.size<7)set.add(next());const cards=[...set];let best=0;
    for(let a=0;a<6;a++)for(let b=a+1;b<7;b++)best=Math.max(best,A.evaluate(cards.filter((_,i)=>i!==a&&i!==b)));
    assert.equal(A.evaluate(cards),best,cards.join(','));
  }
});
test('a single publicly revealed opponent card is fixed while its partner is sampled',()=>{
  const r=A.simulate({hole:['As','Ad'],board:['Ah','Kh','Qh','Jh','2c'],known:[['Th']],iterations:1000});assert.equal(r.equity,0);
});
function log(lines){return lines.map((msg,i)=>({msg,createdAt:String(100000+i)}));}
test('real PokerNow log: blinds do not count as VPIP; return and collection reconcile',()=>{
  const entries=require('./live-log.json');
  const s=A.stats([...entries,...entries]);assert.equal(s.hands,1);
  const hero=s.players.find(p=>p.name==='Atlas Test'),villain=s.players.find(p=>p.name==='River Test');
  assert.equal(hero.vpip,0);assert.equal(hero.net,-10);assert.equal(villain.net,10);assert.equal(villain.won,1);
  assert.equal(A.metric(hero,'threeBet').value,null);
});
test('live hand played through showdown reconciles call-to amounts and chips',()=>{
  const s=A.stats(require('./hand5-complete.json')),hero=s.players.find(p=>p.name==='Atlas Test'),other=s.players.find(p=>p.name==='River Test');
  assert.equal(s.hands,1);assert.equal(hero.vpip,1);assert.equal(other.vpip,0);
  assert.equal(hero.net,20);assert.equal(other.net,-20);assert.equal(hero.wtsd,1);assert.equal(other.wtsd,1);assert.equal(hero.wsd,1);assert.equal(other.wsd,0);
});
test('preflop opportunities, c-bet, fold to c-bet, net chips and incomplete hands',()=>{
  const entries=log([
    '-- starting hand #7 (id: x) No Limit Texas Hold\'em (dealer: "A @ a") --',
    'Player stacks: #1 "A @ a" (1000) | #2 "B @ b" (1000)',
    '"A @ a" posts a small blind of 5','"B @ b" posts a big blind of 10',
    '"A @ a" raises to 30','"B @ b" raises to 90','"A @ a" calls 90',
    'Flop: [2c, 5d, 9s]','"A @ a" checks','"B @ b" bets 100','"A @ a" folds',
    'Uncalled bet of 100 returned to "B @ b"','"B @ b" collected 180 from pot','-- ending hand #7 --',
    '-- starting hand #8 (id: y) No Limit Texas Hold\'em (dealer: "B @ b") --',
    'Player stacks: #1 "A @ a" (910) | #2 "B @ b" (1090)','"A @ a" raises to 30'
  ]);
  const s=A.stats(entries),a=s.players.find(p=>p.id==='a'),b=s.players.find(p=>p.id==='b');
  assert.equal(s.hands,1);assert.equal(s.observedHands,2);assert.equal(a.hands,1);assert.equal(a.net,-90);assert.equal(b.net,90);
  assert.equal(b.threeBet,1);assert.equal(b.threeBetOpp,1);assert.equal(a.foldThreeOpp,1);assert.equal(a.foldThree,0);
  assert.equal(b.cbet,1);assert.equal(b.cbetOpp,1);assert.equal(a.foldCbet,1);assert.equal(a.foldCbetOpp,1);
  assert.equal(a.vpip,1);assert.equal(a.wtsd,0);
});
test('showdown, check-raise and street contributions',()=>{
  const s=A.stats(log([
    '-- starting hand #1 (id: x) No Limit Texas Hold\'em (dealer: "A @ a") --',
    'Player stacks: #1 "A @ a" (1000) | #2 "B @ b" (1000)',
    '"A @ a" posts a small blind of 5','"B @ b" posts a big blind of 10','"A @ a" calls 10','"B @ b" checks',
    'Flop: [2c, 5d, 9s]','"A @ a" checks','"B @ b" bets 10','"A @ a" raises to 40','"B @ b" calls 40',
    'Turn: [2c, 5d, 9s, Tc]','"A @ a" checks','"B @ b" checks',
    'River: [2c, 5d, 9s, Tc, Ah]','"A @ a" checks','"B @ b" checks','"A @ a" collected 100 from pot','-- ending hand #1 --'
  ]));
  const a=s.players.find(p=>p.id==='a');assert.equal(a.net,50);assert.equal(a.checkRaise,1);assert.equal(a.checkRaiseOpp,1);assert.equal(a.wtsd,1);assert.equal(a.wsd,1);
});
