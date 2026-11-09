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
  // A raise after your limp is priced against the big blind's raising range.
  const limpRaise=P.advise(table(HU,'h1',['9c','8c'],{h1:20,v1:80}),log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','calls 20'],['v1','raises to 80']]));
  assert.equal(limpRaise.method,'chart');assert.match(limpRaise.chart,/Range and price/);assert(limpRaise.equity>.3&&limpRaise.needed>.2);
  assert.equal(top(limpRaise).kind,limpRaise.equity>=limpRaise.needed?'call':'fold');
  // A re-raise over your raise of a limp is not on the charts: the Simple guide answers.
  const limpRaiseRaise=P.advise(table(HU,'v1',['9c','8c'],{h1:240,v1:80}),log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','calls 20'],['v1','raises to 80'],['h1','raises to 240']]));
  assert.equal(limpRaiseRaise,null);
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

/* ---------- 1.8: the table closes a street the log has not, seat ranges, shove charts, grids ---------- */
// The table as the adapter reads it, with chips already in the pot from earlier streets.
function tableAt(players,hero,cards,bets,{folded=[],board=[],invested={}}={}){
  const ps=players.map(p=>({id:p.id,name:p.name,active:!folded.includes(p.id),folded:folded.includes(p.id),bet:bets[p.id]||0,stack:p.stack-(invested[p.id]||0)-(bets[p.id]||0)}));
  const me=ps.find(p=>p.id===hero),high=Math.max(...ps.map(p=>p.bet));
  return {handNumber:5,variant:"No Limit Texas Hold'em",supported:true,yourTurn:true,board,players:ps,hero:{...me,cards},
    pot:Object.values(invested).reduce((a,b)=>a+b,0)+ps.reduce((n,p)=>n+p.bet,0),toCall:Math.min(high-me.bet,me.stack)};
}
const SIX=['u','h','c','b','s','g'].map((id,i)=>({id,name:'P'+i,stack:2000}));          // dealer b: u, h, c (CO), b, s, g
const BLINDS=[['s','posts a small blind of 10'],['g','posts a big blind of 20']],EARLY=[['u','folds'],['h','folds'],['c','folds']];
test('a street the log has not closed is closed from the table, only when the pot and every stack agree',()=>{
  // The log stops at the button's open; the table shows the big blind's call, the flop and its check.
  const pre=log(SIX,'b',[...BLINDS,...EARLY,['b','raises to 50'],['s','folds']]),board=['8h','9d','2s'];
  const flop=tableAt(SIX,'b',['Ah','Kd'],{},{folded:['u','h','c','s'],board,invested:{b:50,s:10,g:50}});
  const f=D.fill(flop,pre);
  assert.deepEqual(f.entries.slice(-3).map(e=>e.msg),['"P5 @ g" calls 50','Flop:  [8♥, 9♦, 2♠]','"P5 @ g" checks']);
  assert(f.entries.slice(-3).every(e=>e.provisional));
  const prepared=D.prepare(flop,f.entries,{players:[]});assert.equal(prepared.supported,true);assert.equal(prepared.model.rootPot,110);
  // A raise the log has not seen leaves a bigger pot than calls can explain: wait for the log.
  assert.equal(D.fill(tableAt(SIX,'b',['Ah','Kd'],{},{folded:['u','h','c','s'],board,invested:{b:150,s:10,g:150}}),pre).added,0);
  // So does a stack that disagrees, and a flop the log already shows with other cards.
  const off=tableAt(SIX,'b',['Ah','Kd'],{},{folded:['u','h','c','s'],board,invested:{b:50,s:10,g:50}});off.players.find(p=>p.id==='g').stack-=5;
  assert.equal(D.fill(off,pre).added,0);
  const flopLog=log(SIX,'b',[...BLINDS,...EARLY,['b','raises to 50'],['s','folds'],['g','calls 50'],[null,'Flop:  [8♥, 9♦, 2♠]'],['g','checks'],['b','checks']]);
  assert.equal(D.fill(tableAt(SIX,'g',['Ah','Kd'],{},{folded:['u','h','c','s'],board:['8h','9d','3s','Kc'],invested:{b:50,s:10,g:50}}),flopLog).added,0);
  // The turn after a checked flop: both checks are closed from the table, then the turn card.
  const turn=D.fill(tableAt(SIX,'g',['Ah','Kd'],{},{folded:['u','h','c','s'],board:[...board,'Kc'],invested:{b:50,s:10,g:50}}),log(SIX,'b',[...BLINDS,...EARLY,['b','raises to 50'],['s','folds'],['g','calls 50'],[null,'Flop:  [8♥, 9♦, 2♠]']]));
  assert.deepEqual(turn.entries.slice(-3).map(e=>e.msg),['"P5 @ g" checks','"P3 @ b" checks','Turn: 8♥, 9♦, 2♠ [K♣]']);
});
test('each range starts from the chart for the seat and the preflop line',()=>{
  const H=require('../extension/history-core.js');
  const parse=lines=>H.parse({origin:'',gameId:'',entries:log(SIX,'b',lines),heroId:'b'})[0];
  const open=parse([...BLINDS,...EARLY,['b','raises to 50'],['s','folds'],['g','calls 50']]);
  const btn=P.lineRange(open,'b');assert.equal(btn.label,'button open');assert(Math.abs(btn.width-P.share(P.parse(P.charts.FULL.open.button)))<1e-9);
  const bb=P.lineRange(open,'g');assert.match(bb.label,/big-blind call against a late open/);assert(!bb.classes.has('AA')&&bb.classes.has('76s'));
  assert.equal(P.lineRange(open,'s'),null);                                             // folded
  const three=parse([...BLINDS,['u','folds'],['h','folds'],['c','raises to 50'],['b','folds'],['s','raises to 200'],['g','folds'],['c','calls 200']]);
  assert.match(P.lineRange(three,'s').label,/3-bet against a late open/);assert.match(P.lineRange(three,'c').label,/cutoff open, then called a 3-bet/);
  const limp=parse([...BLINDS,['u','calls 20'],['h','folds'],['c','folds'],['b','folds'],['s','folds'],['g','checks']]);
  assert.equal(P.lineRange(limp,'u').label,'limp');assert(!P.lineRange(limp,'u').classes.has('AA'));assert.equal(P.lineRange(limp,'g').label,'big-blind check');
  const hu=H.parse({origin:'',gameId:'',entries:log(HU,'h1',[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','raises to 50'],['v1','calls 50']]),heroId:'h1'})[0];
  assert.equal(P.lineRange(hu,'h1').label,'small-blind open');assert.match(P.lineRange(hu,'v1').label,/big-blind call against an open/);
});
test('play at this table widens or narrows a chart range, shrunk over the first 40 hands',()=>{
  const H=require('../extension/history-core.js');
  const hand=H.parse({origin:'',gameId:'',entries:log(SIX,'b',[...BLINDS,...EARLY,['b','raises to 50'],['s','folds'],['g','calls 50']]),heroId:'b'})[0];
  const width=stats=>D.estimatedRange({id:'b'},stats,hand.actions,6,hand);
  const none=width(undefined),loose=width({hands:100,pfr:40,vpip:50}),tight=width({hands:100,pfr:5,vpip:8});
  assert.equal(none.basis,'chart');assert.equal(none.label,'button open');assert(Math.abs(none.fraction-.409)<.01);
  assert.equal(loose.basis,'chart-history');assert(loose.ratio>1.6&&loose.fraction>.6);
  assert(tight.ratio===.5&&tight.fraction<.25);
  // The same raise rate over a handful of hands moves it far less than over a hundred.
  const few=width({hands:5,pfr:2,vpip:2}).ratio,many=width({hands:100,pfr:40,vpip:40}).ratio;
  assert(few>1&&few<1.15&&many>few+.4);
});
test('first-in at 15 big blinds or fewer: the shove-or-fold equilibrium for the players behind',()=>{
  const short=SIX.map(p=>({...p,stack:200}));                                            // 10 big blinds
  const at=(seat,cards,lines)=>P.advise(table(short,seat,cards,{s:10,g:20},{folded:lines.filter(l=>l[1]==='folds').map(l=>l[0])}),log(short,'b',[...BLINDS,...lines]));
  const btnA2=at('b',['Ah','2c'],EARLY);assert.match(btnA2.chart,/Shove-or-fold equilibrium, 10 big blinds, 2 players behind/);assert.equal(top(btnA2).kind,'allin');
  assert.equal(top(at('b',['7h','2c'],EARLY)).kind,'fold');
  const utg=at('u',['Kh','9c'],[]),btnK9=at('b',['Kh','9c'],EARLY);
  const share=r=>r.choices.find(c=>c.kind==='allin')?.frequency||0;
  assert(share(btnK9)>=share(utg));assert.equal(utg.grid.actions.map(a=>a.kind).join(),'allin,fold');assert.equal(utg.grid.strategy.length,169);
  // In the big blind against that shove: equity against the button's equilibrium range, with its grid.
  const vs=P.advise(table(short,'g',['Ah','Tc'],{b:200,s:10,g:20},{folded:['u','h','c','s']}),log(short,'b',[...BLINDS,...EARLY,['b','raises to 200 and go all in'],['s','folds']]));
  assert.match(vs.chart,/Shove-or-fold equilibrium/);assert(vs.equity>.5);assert.equal(top(vs).kind,'call');assert.equal(vs.range.weights.length,169);
});
test('opens shrink with the stack, and every chart answer carries its grid',()=>{
  const at=depth=>{const ps=SIX.map(p=>({...p,stack:depth*20}));return P.advise(table(ps,'c',['Kh','Qh'],{s:10,g:20},{folded:['u','h']}),log(ps,'b',[...BLINDS,['u','folds'],['h','folds']]));};
  assert.equal(chips(top(at(20))),40);assert.equal(chips(top(at(30))),44);assert.equal(chips(top(at(100))),50);
  const open=at(100);assert.equal(open.grid.actions.map(a=>a.kind).join(),'raise,fold');
  const kq=P.classOf(['Kh','Qh']),i=require('../extension/preflop-data.js').classes.indexOf(kq);assert.deepEqual(open.grid.strategy[i],[1,0]);
  const facing=P.advise(table(SIX,'g',['9s','8s'],{b:50,s:0,g:20},{folded:['u','h','c','s']}),log(SIX,'b',[...BLINDS,...EARLY,['b','raises to 50'],['s','folds']]));
  assert.equal(facing.grid.actions.map(a=>a.kind).join(),'raise,call,fold');
});

/* November 8, 2026: 77 in the small blind with 960 chips (9.6 big blinds); the cutoff goes all-in for 270, the button
   calls, the big blind is still to act. Atlas used to compare calling with folding against the shover alone. */
const SEVEN=[{id:'bt',name:'Button',stack:1540},{id:'sb',name:'Small',stack:960},{id:'bb',name:'Big',stack:1605},{id:'u1',name:'U1',stack:1450},{id:'u2',name:'U2',stack:1710},{id:'hj',name:'HJ',stack:465},{id:'co',name:'Short',stack:270}];
const ISO=[['sb','posts a small blind of 50'],['bb','posts a big blind of 100'],['u1','folds'],['u2','folds'],['hj','folds'],['co','raises to 270 and go all in'],['bt','calls 270']];
const isoSpot=cards=>P.advise(table(SEVEN,'sb',cards,{sb:50,bb:100,co:270,bt:270},{folded:['u1','u2','hj']}),log(SEVEN,'bt',ISO));
test('facing a short all-in that others are in: all-in to get heads-up with the short stack, call or fold',()=>{
  const sevens=isoSpot(['7d','7c']);
  assert.equal(sevens.chart,'Facing a short all-in: fold, call or all-in');
  assert.equal(top(sevens).kind,'allin');assert.equal(chips(top(sevens)),960);
  assert.match(sevens.why,/All-in wins the most on average: all-in \+[\d.]+ big blinds, call [+−][\d.]+ big blinds, fold 0\./);
  assert.match(sevens.why,/the caller and the player still to act fold \d+% of the time/);
  assert.equal(top(isoSpot(['As','Ad'])).kind,'allin');
  assert.equal(top(isoSpot(['7s','2d'])).kind,'fold');
  // The same seed gives the same answer.
  assert.deepEqual(isoSpot(['7d','7c']).choices,sevens.choices);
  // Nobody else in it and nobody behind (you are the big blind, the others folded): calling or folding, as before.
  const alone=P.advise(table(SEVEN,'bb',['7d','7c'],{sb:50,bb:100,co:270},{folded:['u1','u2','hj','bt','sb']}),log(SEVEN,'bt',[...ISO.slice(0,6),['bt','folds'],['sb','folds']]));
  assert.match(alone.chart,/^Shove-or-fold equilibrium/);assert.equal(top(alone).kind,'call');
});
test('a short all-in reads as a shove, and a call of it as a matter of price',()=>{
  const H=require('../extension/history-core.js');
  const parsed=H.parse({origin:'',gameId:'',entries:log(SEVEN,'bt',[...ISO,['sb','calls 270'],['bb','calls 270']]),heroId:'sb'}).find(h=>h.number===5);
  const shove=P.lineRange(parsed,'co'),button=P.lineRange(parsed,'bt'),big=P.lineRange(parsed,'bb');
  assert.equal(shove.label,'CO all-in for 2.7 big blinds');assert(shove.width>.3&&shove.width<.45,shove.width);
  assert.equal(button.label,'call against a 2.7-big-blind all-in');assert(button.width>.5&&button.width<.65,button.width);
  assert(big.width>.9,'the big blind closes the action at the best price');
  // A normal open is still an open.
  const opened=H.parse({origin:'',gameId:'',entries:log(SEVEN,'bt',[ISO[0],ISO[1],['u1','folds'],['u2','folds'],['hj','folds'],['co','raises to 250'],['bt','calls 250']]),heroId:'sb'}).find(h=>h.number===5);
  assert.match(P.lineRange(opened,'co').label,/open/);
});

/* The user's hands #24 and #25 of November 8, 2026 (names changed): a player busted from the big blind in #23, so #24
   had no small blind and #25 had the button on the empty seat (between Five and Seven). */
const BUST=[{id:'me',name:'Me',stack:874},{id:'p2',name:'Two',stack:1090},{id:'p3',name:'Three',stack:3142},{id:'p4',name:'Four',stack:36},
  {id:'p5',name:'Five',stack:545},{id:'p7',name:'Seven',stack:565},{id:'p10',name:'Ten',stack:1748}];
test('a dead small blind: the player after the big blind opens, and the chart counts the seats behind you',()=>{
  const entries=log(BUST,'p5',[[null,'Dead Small Blind'],['p7','posts a big blind of 150']]);
  // The table already shows Ten's open; the log does not have it yet.
  const state=table(BUST,'me',['7s','Qc'],{p7:150,p10:300});
  const filled=D.fill(state,entries);
  assert.deepEqual(filled.entries.filter(e=>e.provisional).map(e=>e.msg),['"Ten @ p10" raises to 300']);
  const sc=P.scene(state,filled.entries);
  assert.equal(sc.heroPos,'EP');assert.equal(sc.behind,5);assert.deepEqual(sc.order.map(p=>p.id),['p10','me','p2','p3','p4','p5','p7']);
  assert.equal(sc.name(sc.ring.find(p=>p.id==='p7')),'BB');assert(!sc.ring.some(p=>sc.name(p)==='SB'));
  const r=P.advise(state,filled.entries);
  assert.equal(r.supported,true,r.reason);assert.equal(top(r).kind,'fold');assert.match(r.why,/against an early open/);
});
test('a dead button: the seat before the small blind plays the button, and your aces get their play from the log',()=>{
  const stacks=BUST.map(p=>p.id==='p7'?{...p,stack:415}:p.id==='p10'?{...p,stack:1898}:p);
  const entries=log(stacks,'p5',[['p7','posts a small blind of 75'],['p10','posts a big blind of 150']]);
  entries[0]={...entries[0],msg:"-- starting hand #5 (id: test5) No Limit Texas Hold'em (dead button) --"};
  const state=table(stacks,'me',['Ad','As'],{p7:75,p10:150});
  const sc=P.scene(state,entries);
  assert.equal(sc.behind,6);assert.deepEqual(sc.order.map(p=>p.id),['me','p2','p3','p4','p5','p7','p10']);
  assert.equal(sc.name(sc.ring.find(p=>p.id==='p5')),'BTN');assert.equal(sc.name(sc.ring.find(p=>p.id==='p7')),'SB');
  const r=P.advise(state,entries);
  assert.equal(r.supported,true,r.reason);assert.equal(top(r).kind,'allin');assert.equal(chips(top(r)),874);
});
