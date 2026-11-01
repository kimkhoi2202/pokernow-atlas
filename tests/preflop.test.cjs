const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../extension/preflop.js'),D=require('../extension/decision-core.js'),A=require('../extension/engine.js');

/* A PokerNow-style public log for one hand. players: [{id,name,stack}] in seat order; dealer is an id. */
function log(players,dealer,lines){
  let t=179350105600000;const at=()=>String(t+=100);
  const tag=id=>{const p=players.find(x=>x.id===id);return `"${p.name} @ ${p.id}"`;};
  return [
    {createdAt:at(),msg:`-- starting hand #5 (id: test5) No Limit Texas Hold'em (dealer: ${tag(dealer)}) --`},
    {createdAt:at(),msg:'Player stacks: '+players.map((p,i)=>`#${i+1} ${tag(p.id)} (${p.stack})`).join(' | ')},
    ...lines.map(([id,text])=>({createdAt:at(),msg:id?`${tag(id)} ${text}`:text}))
  ];
}
/* The table as Atlas's adapter would read it at the hero's turn. bets: {id: chips in front}. */
function table(players,hero,cards,bets,{folded=[],board=[]}={}){
  const ps=players.map(p=>({id:p.id,name:p.name,active:!folded.includes(p.id),folded:folded.includes(p.id),bet:bets[p.id]||0,stack:p.stack-(bets[p.id]||0)}));
  const me=ps.find(p=>p.id===hero),top=Math.max(...ps.map(p=>p.bet));
  return {handNumber:5,variant:"No Limit Texas Hold'em",supported:true,yourTurn:true,board,players:ps,hero:{...me,cards},
    pot:ps.reduce((n,p)=>n+p.bet,0),toCall:Math.min(top-me.bet,me.stack)};
}
const top=r=>r.choices[0],chips=c=>c.amount/100;
const HU=[{id:'h1',name:'Hero',stack:1000},{id:'v1',name:'Vil',stack:1000}];

test('range notation, chart sizes and the precomputed equity table',()=>{
  assert.deepEqual([...P.parse('22-99')].sort(),['22','33','44','55','66','77','88','99']);
  assert.deepEqual([...P.parse('ATs-A6s')].sort(),['A6s','A7s','A8s','A9s','ATs']);
  assert.deepEqual([...P.parse('KTo+')].sort(),['KJo','KQo','KTo']);
  assert.equal(P.parse('AK').size,2);
  assert.throws(()=>P.parse('ZZ'));
  // The charts keep the widths agreed on Oct 25.
  const w=t=>Math.round(P.share(P.parse(t))*100);
  assert.equal(w(P.charts.HU.open),71);assert.equal(w(P.charts.HU.threeBet),12);assert.equal(w(P.charts.FULL.open.button),41);assert.equal(w(P.charts.FULL.open.early),11);
  // Known all-in equities (±1%).
  for(const [a,b,e] of [['AA','KK',.82],['AKo','QQ',.43],['JTs','22',.54],['AKs','AKo',.52]])assert(Math.abs(P.classEquity(a,b)-e)<.012,`${a} v ${b}: ${P.classEquity(a,b)}`);
  assert(Math.abs(P.classEquity('KK','AA')+P.classEquity('AA','KK')-1)<1e-9);
});

test('heads-up chart: open sizes, big blind defence and 3-bets, small blind against a 3-bet',()=>{
  const open=P.advise(table(HU,'h1',['Kd','7c'],{h1:10,v1:20}),log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20']]));
  assert.equal(open.method,'chart');assert.equal(top(open).kind,'raise');assert.equal(chips(top(open)),50);   // 2.5× at 50bb
  const trash=P.advise(table(HU,'h1',['7d','2c'],{h1:10,v1:20}),log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20']]));
  assert.equal(top(trash).kind,'fold');
  const facing=(cards,to)=>P.advise(table(HU,'v1',cards,{h1:to,v1:20}),log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','raises to '+to]]));
  assert.equal(top(facing(['Jc','5c'],40)).kind,'call');                     // the J5s defend from the live session
  assert.equal(top(facing(['Td','3c'],40)).kind,'fold');
  const three=facing(['Ah','Qc'],50);assert.equal(top(three).kind,'raise');assert.equal(chips(top(three)),200);  // 4× the open
  assert.equal(top(facing(['9d','4c'],60)).kind,'fold');                     // offsuit 9-high folds to 3×
  const vs3=P.advise(table(HU,'h1',['Ac','Qd'],{h1:50,v1:200}),log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','raises to 50'],['v1','raises to 200']]));
  assert.equal(top(vs3).kind,'allin');assert.equal(chips(top(vs3)),1000);
  const flat=P.advise(table(HU,'h1',['8c','7c'],{h1:50,v1:200}),log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','raises to 50'],['v1','raises to 200']]));
  assert.equal(top(flat).kind,'call');
});

test('shove-or-fold equilibrium at 10 big blinds, and calling a shove by the equilibrium',()=>{
  const short=[{id:'h1',name:'Hero',stack:200},{id:'v1',name:'Vil',stack:200}];
  const sb=cards=>P.advise(table(short,'h1',cards,{h1:10,v1:20}),log(short,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20']]));
  assert.equal(top(sb(['Kc','2c'])).kind,'allin');assert.match(sb(['Kc','2c']).chart,/Shove-or-fold equilibrium, 10 big blinds/);
  assert.equal(top(sb(['7d','2c'])).kind,'fold');
  const bb=cards=>P.advise(table(short,'v1',cards,{h1:200,v1:20}),log(short,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','raises to 200 and go all in']]));
  assert.equal(top(bb(['Ac','5d'])).kind,'call');assert.equal(top(bb(['Qd','8c'])).kind,'fold');
});

test('full-table chart: opens by seat, limpers, an open, a 3-bet and an all-in priced by equity',()=>{
  const six=['u','h','c','b','s','g'].map((id,i)=>({id,name:'P'+i,stack:2000}));   // dealer b: order u,h,c (CO),b,s,g
  const blinds=[['s','posts a small blind of 10'],['g','posts a big blind of 20']];
  const coOpen=P.advise(table(six,'c',['Kh','9h'],{s:10,g:20},{folded:['u','h']}),log(six,'b',[...blinds,['u','folds'],['h','folds']]));
  assert.match(coOpen.chart,/cutoff/);assert.equal(top(coOpen).kind,'raise');assert.equal(chips(top(coOpen)),50);
  const utgFold=P.advise(table(six,'u',['Kh','9h'],{s:10,g:20}),log(six,'b',blinds));
  assert.equal(top(utgFold).kind,'fold');
  const iso=P.advise(table(six,'b',['Ac','Jd'],{u:20,s:10,g:20},{folded:['h','c']}),log(six,'b',[...blinds,['u','calls 20'],['h','folds'],['c','folds']]));
  assert.equal(top(iso).kind,'raise');assert.equal(chips(top(iso)),80);                                  // 3bb + 1 per limper
  const bbDefend=P.advise(table(six,'g',['9s','8s'],{b:50,s:0,g:20},{folded:['u','h','c','s']}),log(six,'b',[...blinds,['u','folds'],['h','folds'],['c','folds'],['b','raises to 50'],['s','folds']]));
  assert.equal(top(bbDefend).kind,'call');
  const bb3=P.advise(table(six,'g',['Ad','Qd'],{b:50,s:0,g:20},{folded:['u','h','c','s']}),log(six,'b',[...blinds,['u','folds'],['h','folds'],['c','folds'],['b','raises to 50'],['s','folds']]));
  assert.equal(top(bb3).kind,'raise');assert.equal(chips(top(bb3)),200);                                 // 4× out of position
  const vs3=P.advise(table(six,'c',['Ks','Kd'],{c:50,b:150,s:0,g:0},{folded:['u','h','s','g']}),log(six,'b',[...blinds,['u','folds'],['h','folds'],['c','raises to 50'],['b','raises to 150'],['s','folds'],['g','folds']]));
  assert.equal(top(vs3).kind,'raise');assert.equal(chips(top(vs3)),375);                                 // 2.5× out of position
  const shove=P.advise(table(six,'g',['Tc','Td'],{b:2000,s:0,g:20},{folded:['u','h','c','s']}),log(six,'b',[...blinds,['u','folds'],['h','folds'],['c','folds'],['b','raises to 2000 and go all in'],['s','folds']]));
  assert.equal(shove.method,'chart');assert(Number.isFinite(shove.equity)&&shove.needed>.45);assert.equal(top(shove).kind,shove.equity>=shove.needed?'call':'fold');
});

test('waits for the public log instead of guessing, and leaves uncovered spots to the Simple guide',()=>{
  const behind=P.advise(table(HU,'v1',['Ac','Kd'],{h1:50,v1:20}),log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20']]));
  assert.equal(behind.supported,false);assert.match(behind.reason,/latest bet/);
  const limpRaise=P.advise(table(HU,'h1',['9c','8c'],{h1:20,v1:80}),log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','calls 20'],['v1','raises to 80']]));
  assert.equal(limpRaise,null);
});

test('range equity handles several opponents; the Simple guide compares equity with the price',()=>{
  const kk=['Kc','Kd','Kh','Ks'].flatMap((a,i,s)=>s.slice(i+1).map(b=>({cards:[a,b],weight:1})));
  assert(Math.abs(A.rangeEquity({hole:['As','Ah'],ranges:[kk],iterations:20000}).equity-.82)<.01);
  const three=[{id:'h1',name:'Hero',stack:2000},{id:'a',name:'A',stack:2000},{id:'b',name:'B',stack:2000}];
  const flop=['Ah','7d','2c'],lines=[['a','posts a small blind of 10'],['b','posts a big blind of 20'],['h1','calls 20'],['a','calls 20'],['b','checks'],[null,'Flop:  [A♥, 7♦, 2♣]']];
  const strong=D.simple(table(three,'h1',['As','Ad'],{},{board:flop}),log(three,'h1',[...lines,['a','checks'],['b','checks']]),null);
  assert.equal(strong.method,'simple');assert(strong.equity>.85);assert.equal(top(strong).kind,'bet');
  const weak=D.simple(table(three,'h1',['9s','8s'],{b:60},{board:flop}),log(three,'h1',[...lines,['a','checks'],['b','bets 60']]),null);
  assert.equal(weak.opponents.length,2);assert(weak.needed>.5-1e-9&&weak.needed<.51);assert.equal(top(weak).kind,'fold');
  const stale=D.simple(table(three,'h1',['9s','8s'],{b:60},{board:flop}),log(three,'h1',[...lines,['a','checks']]),null);
  assert.match(stale.reason,/latest bet/);
});

test('the four-size menu never offers a bet below the big blind',()=>{
  assert.equal(D.legalBets('33%, 75%, 125%, a',40,20),'2000c, 75%, 125%, a');
  assert.equal(D.legalBets('33%, 75%, 125%, a',200,20),'33%, 75%, 125%, a');
  assert.equal(D.legalBets('10%, 20%, a',40,20),'2000c, a');
});

test('whichever comes first: actions the table shows fill the log gap, only when they reproduce the table',()=>{
  const blinds=[['h1','posts a small blind of 10'],['v1','posts a big blind of 20']];
  // Preflop: the small blind's raise is on the table but not in the log yet.
  const open=table(HU,'v1',['Ac','Kd'],{h1:50,v1:20}),f1=D.fill(open,log(HU,'h1',blinds));
  assert.equal(f1.added,1);assert.match(f1.entries.at(-1).msg,/"Hero @ h1" raises to 50$/);
  assert.equal(top(P.advise(open,f1.entries)).kind,'raise');                       // AKo 3-bets at once, no waiting
  // Flop: the big blind (first to act) checked or bet; the hero on the button is next.
  const flopLog=log(HU,'h1',[...blinds,['h1','calls 20'],['v1','checks'],[null,'Flop:  [8♥, 9♦, 8♠]']]),board=['8h','9d','8s'];
  assert.match(D.fill(table(HU,'h1',['Qh','5h'],{},{board}),flopLog).entries.at(-1).msg,/"Vil @ v1" checks$/);
  assert.match(D.fill(table(HU,'h1',['Qh','5h'],{v1:30},{board}),flopLog).entries.at(-1).msg,/"Vil @ v1" bets 30$/);
  // Your own bet and the raise behind it, both missing.
  const both=D.fill(table(HU,'v1',['Ad','2d'],{v1:20,h1:60},{board}),flopLog);
  assert.equal(both.added,2);assert.deepEqual(both.entries.slice(-2).map(e=>e.msg.replace(/^".*?" /,'')),['bets 20','raises to 60']);
  // A fold and a raise at a six-handed table.
  const six=['u','h','c','b','s','g'].map((id,i)=>({id,name:'P'+i,stack:2000}));
  const sixFill=D.fill(table(six,'b',['Ac','Jd'],{c:50,s:10,g:20},{folded:['u','h']}),log(six,'b',[['s','posts a small blind of 10'],['g','posts a big blind of 20'],['u','folds']]));
  assert.deepEqual(sixFill.entries.slice(-2).map(e=>e.msg),['"P1 @ h" folds','"P2 @ c" raises to 50']);
  // Left to the log: a street it has not reached, a table caught mid-update, and nothing missing.
  assert.equal(D.fill(table(HU,'h1',['Qh','5h'],{},{board:[...board,'Ah']}),flopLog).added,0);
  assert.equal(D.fill(table(HU,'v1',['Ac','Kd'],{h1:15,v1:20}),log(HU,'h1',blinds)).added,0);
  assert.equal(D.fill(table(HU,'h1',['Kd','7c'],{h1:10,v1:20}),log(HU,'h1',blinds)).added,0);
});
