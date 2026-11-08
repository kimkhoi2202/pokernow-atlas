const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const M=require('../extension/multiway.js'),D=require('../extension/decision-core.js'),H=require('../extension/history-core.js'),A=require('../extension/engine.js');

/* A six-handed hand: the button opens, both blinds call, then the flop. */
function log(players,dealer,lines){
  let t=179350105600000;const at=()=>String(t+=100);
  const tag=id=>{const p=players.find(x=>x.id===id);return `"${p.name} @ ${p.id}"`;};
  return [{createdAt:at(),msg:`-- starting hand #5 (id: test5) No Limit Texas Hold'em (dealer: ${tag(dealer)}) --`},
    {createdAt:at(),msg:'Player stacks: '+players.map((p,i)=>`#${i+1} ${tag(p.id)} (${p.stack})`).join(' | ')},
    ...lines.map(([id,text])=>({createdAt:at(),msg:id?`${tag(id)} ${text}`:text}))];
}
function table(players,hero,cards,bets,{folded=[],board=[],invested={}}={}){
  const ps=players.map(p=>({id:p.id,name:p.name,active:!folded.includes(p.id),folded:folded.includes(p.id),bet:bets[p.id]||0,stack:p.stack-(invested[p.id]||0)-(bets[p.id]||0),cards:[]}));
  const me=ps.find(p=>p.id===hero),high=Math.max(...ps.map(p=>p.bet));
  return {handNumber:5,variant:"No Limit Texas Hold'em",supported:true,yourTurn:true,board,players:ps,hero:{...me,cards},
    pot:Object.values(invested).reduce((a,b)=>a+b,0)+ps.reduce((n,p)=>n+p.bet,0),toCall:Math.min(high-me.bet,me.stack)};
}
const SIX=Array.from({length:6},(_,i)=>({id:'p'+i,name:'P'+i,stack:2000}));   // dealer p0; p1 small blind, p2 big blind
const PRE=[['p1','posts a small blind of 10'],['p2','posts a big blind of 20'],['p3','folds'],['p4','folds'],['p5','folds'],['p0','raises to 50'],['p1','calls 50'],['p2','calls 50'],[null,'Flop:  [8♥, 9♦, 2♠]']];
const spot=(hero,cards,extra,bets={})=>({state:table(SIX,hero,cards,bets,{folded:['p3','p4','p5'],board:['8h','9d','2s'],invested:{p0:50,p1:50,p2:50}}),entries:log(SIX,'p0',[...PRE,...extra])});
const best=r=>r.plays.find(x=>r.choices.find(c=>c.frequency===1).kind===x.kind&&(x.kind!=='bet'&&x.kind!=='raise'||Math.round(x.amount*100)===r.choices.find(c=>c.frequency===1).amount));

test('the multiway model values every play against each range and bets a set into two checks',()=>{
  const {state,entries}=spot('p0',['9s','9c'],[['p1','checks'],['p2','checks']]);
  const r=M.advise(state,entries,{players:[]});
  assert.equal(r.supported,true);assert.equal(r.method,'multiway');
  assert.deepEqual(r.plays.map(x=>x.kind),['check','bet','bet']);assert.deepEqual(r.plays.slice(1).map(x=>x.amount),[50,113]);
  assert.equal(best(r).kind,'bet');assert(r.plays.find(x=>x.kind==='check').ev<best(r).ev);
  assert.equal(r.opponents.length,2);assert(r.opponents.every(o=>o.grid.length===169&&o.basis==='chart'));
  assert.match(r.opponents[0].label,/small-blind call|big-blind call/);
  // The same seed gives the same answer.
  assert.deepEqual(M.advise(state,entries,{players:[]}).plays,r.plays);
});
test('facing a bet and a call, ace high folds; a set raises; near ties go to the play that risks fewer chips',()=>{
  const air=spot('p0',['Ah','Kd'],[['p1','bets 100'],['p2','calls 100']],{p1:100,p2:100});
  const r=M.advise(air.state,air.entries,{players:[]});
  assert.deepEqual(r.plays.map(x=>x.kind),['fold','call','raise']);assert.equal(best(r).kind,'fold');
  const set=spot('p0',['8s','8c'],[['p1','bets 100'],['p2','calls 100']],{p1:100,p2:100}),s=M.advise(set.state,set.entries,{players:[]});
  assert.equal(best(s).kind,'raise');assert(s.plays.find(x=>x.kind==='call').ev>0);
  // Folds follow minimum defence: answering a bet of three quarters of the pot, two players fold about 0.43^(1/2) of their ranges each.
  const checked=spot('p0',['9s','9c'],[['p1','checks'],['p2','checks']]),c=M.advise(checked.state,checked.entries,{players:[]});
  const big=c.plays.find(x=>x.amount===113);assert(Math.abs(big.foldShare-Math.sqrt(113/(150+113)))<1e-9);
});
test('the model waits for the log and refuses what it cannot see',()=>{
  const {state,entries}=spot('p0',['9s','9c'],[['p1','checks'],['p2','checks']]);
  assert.match(M.advise({...state,board:[]},entries,{players:[]}).reason,/starts on the flop/);
  assert.match(M.advise(state,entries.slice(0,-3),{players:[]}).reason,/Waiting for the board/);
  const bet={...state,players:state.players.map(p=>p.id==='p1'?{...p,bet:40}:p)};
  assert.match(M.advise(bet,entries,{players:[]}).reason,/latest bet/);
});
test('three or more players go to the multiway model, and to the Simple guide when it cannot run',async()=>{
  const vm=require('node:vm');let simpleNote;
  const {state,entries}=spot('p0',['9s','9c'],[['p1','checks'],['p2','checks']]);
  const record={...H.parse({origin:'o',gameId:'g',entries,heroId:'p0'})[0],snapshots:[{id:'s',yourTurn:true,at:Infinity,hole:['9s','9c'],players:state.players,board:state.board,pot:state.pot,toCall:0}]};
  const make=model=>{const context={Date,setTimeout,clearTimeout,AtlasHistory:H,PokerAtlas:A,AtlasMultiway:model,AtlasPreflop:{advise:()=>null},
    AtlasDecision:{...D,simple:(s,e,st,{note})=>{simpleNote=note;return {supported:true,method:'simple'};}},chrome:{runtime:{}}};
    vm.runInNewContext(readFileSync(path.join(__dirname,'../extension/solver-service.js'),'utf8'),context);return context;};
  const recorder={ready:Promise.resolve(),db:{all:async()=>[{data:record}],mutate:async()=>{}},queueFlush(){}};
  assert.equal((await make(M).solveAtlasDecision(recorder,{record,snapshotIndex:0})).method,'multiway');
  const broken=await make({advise:()=>({supported:false,reason:'An opponent range has no hands left on this board'})}).solveAtlasDecision(recorder,{record,snapshotIndex:0});
  assert.equal(broken.method,'simple');assert.match(simpleNote,/multiway model could not run/);
});
test('grids: chart ranges and solver output share the 13×13 order of preflop-data.js',()=>{
  const classes=require('../extension/preflop-data.js').classes;
  for(const cards of [['Ah','Kh'],['Kd','Ah'],['7c','7d'],['Th','9s'],['2c','3c']])assert.equal(classes[D.gridIndex(cards)],require('../extension/preflop.js').classOf(cards));
  const g=D.gridOf([{cards:['Ah','Kh'],weight:1},{cards:['As','Ks'],weight:.5}],['Ac']);
  assert.equal(g[D.gridIndex(['Ah','Kh'])],.5);                    // 1.5 of the 3 suited AK combos left once A♣ is on the board
  assert.equal(g.filter(x=>x>0).length,1);
});

/* November 8, 2026: 77 in the small blind with 9.6 big blinds. A 2.7-big-blind all-in, called by the button, you and
   the big blind; on 9♦ K♠ K♥ you check, the big blind bets 200 into the empty side pot, the button folds. The model
   used to leave the all-in player out of the showdown (a +594 call) and to read the bet as from any hand. */
const FOUR=[{id:'bt',name:'Button',stack:1540},{id:'sb',name:'Small',stack:960},{id:'bb',name:'Big',stack:1605},{id:'co',name:'Short',stack:270}];
const SHOVE=[['sb','posts a small blind of 50'],['bb','posts a big blind of 100'],['co','raises to 270 and go all in'],['bt','calls 270'],['sb','calls 270'],['bb','calls 270'],[null,'Flop:  [9♦, K♠, K♥]']];
function sevens(lines,bets,{board=['9d','Ks','Kh'],folded=['bt'],invested={bt:270,sb:270,bb:270,co:270}}={}){
  const state=table(FOUR,'sb',['7d','7c'],bets,{folded,board,invested});
  return {state,entries:log(FOUR,'bt',[...SHOVE,...lines])};
}
test('an all-in player keeps a claim on the main pot, and a bet into the empty side pot reads as strong',()=>{
  const flop=sevens([['sb','checks'],['bb','bets 200'],['bt','folds']],{bb:200});
  const r=M.advise(flop.state,flop.entries,{players:[]});
  assert.equal(r.supported,true,r.reason);assert.equal(r.opponents.length,2);
  const call=r.plays.find(x=>x.kind==='call');
  assert(call.ev<100,`the flop call is worth about nothing now, not +594: ${call.ev}`);
  assert.notEqual(best(r).kind,'call');
  assert(r.equity<.2,`77 against a short stack's shove and a bet into the empty side pot: ${r.equity}`);
  assert.match(r.opponents.find(o=>o.id==='co').label,/all-in for 2\.7 big blinds/);
  assert.match(r.opponents.find(o=>o.id==='bb').label,/call against a 2\.7-big-blind all-in/);
  // The turn: the big blind bets again; you have 490 behind.
  const turn=sevens([['sb','checks'],['bb','bets 200'],['bt','folds'],['sb','calls 200'],[null,'Turn: 9♦, K♠, K♥ [5♣]'],['sb','checks'],['bb','bets 200']],{bb:200},{board:['9d','Ks','Kh','5c'],invested:{bt:270,sb:470,bb:470,co:270}});
  const t=M.advise(turn.state,turn.entries,{players:[]});
  assert.equal(t.supported,true,t.reason);assert.equal(best(t).kind,'fold');
});
test('pots: the all-in player can only win what they matched, ties split, folded chips are dead',()=>{
  // You 300, an all-in player 100 with the best hand, another player 300 with the worst: the main pot (300) goes to
  // the all-in player, the side pot (400) to you.
  assert.equal(M.settle(300,5,[100,300],[true,true],[9,3]),400);
  // The same, and you also beat the all-in player: everything.
  assert.equal(M.settle(300,9,[100,300],[true,true],[5,3]),700);
  // A tie with the other player splits the side pot; 50 folded chips are dead money in the main pot.
  assert.equal(M.settle(300,5,[100,300],[true,true],[9,5],[50]),200);
  // Everyone else folded: you take it all, folded chips included.
  assert.equal(M.settle(300,1,[100,300],[false,false],[9,9],[50]),750);
});
test('ranges: a bet into an empty side pot keeps few weak hands, and on a paired board ace-high is still nothing',()=>{
  const parse=entries=>H.parse({origin:'',gameId:'',entries,heroId:'sb'}).find(h=>h.number===5);
  const dry=parse(log(FOUR,'bt',[...SHOVE,['sb','checks'],['bb','bets 200']]));
  // The same bet with nobody all-in (the short stack folded preflop instead).
  const normal=parse(log(FOUR,'bt',[['sb','posts a small blind of 50'],['bb','posts a big blind of 100'],['co','folds'],['bt','raises to 270'],['sb','calls 270'],['bb','calls 270'],[null,'Flop:  [9♦, K♠, K♥]'],['sb','checks'],['bb','bets 200']]));
  const same=(a,b)=>[...a].sort().join()===[...b].sort().join();
  const weight=(parsed,cards)=>{const r=D.estimatedRange({id:'bb'},null,parsed.actions,4,parsed);return r.items.find(x=>same(x.cards,cards.match(/../g)))?.weight;};
  // Queen-jack has nothing of its own on K-K-9 (the board's pair is everyone's).
  assert(weight(dry,'QhJh')<=.031&&weight(normal,'QhJh')>.15&&weight(normal,'QhJh')<.2,'no hand of its own: 3% into the empty side pot, 18% otherwise');
  assert.equal(weight(dry,'KdQd'),1);assert.equal(weight(normal,'KdQd'),1);                  // trips keep their weight
  assert(weight(normal,'9c8c')>weight(normal,'QhJh'),'a nine is more than queen-high on K-K-9');
});
test('the next card is priced in: a middling hand facing a bet is worth less with deep stacks behind',()=>{
  // Six-handed pot of 150 on 8♥ 9♦ 2♠; the small blind bets 100 and the big blind calls; you hold a pair of nines.
  const deep=spot('p0',['9s','Tc'],[['p1','bets 100'],['p2','calls 100']],{p1:100,p2:100});
  const shallowPlayers=SIX.map(p=>p.id==='p0'?{...p,stack:200}:p);
  const shallow={state:table(shallowPlayers,'p0',['9s','Tc'],{p1:100,p2:100},{folded:['p3','p4','p5'],board:['8h','9d','2s'],invested:{p0:50,p1:50,p2:50}}),entries:log(shallowPlayers,'p0',[...PRE,['p1','bets 100'],['p2','calls 100']])};
  const callEV=s=>M.advise(s.state,s.entries,{players:[]}).plays.find(x=>x.kind==='call').ev;
  assert(callEV(deep)<callEV(shallow),`deep ${callEV(deep)} vs nearly all-in ${callEV(shallow)}`);
});
