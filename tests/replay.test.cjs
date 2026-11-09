/* A street that began with three or more players and is heads-up after a fold, before your decision.
   The user, November 8, 2026, asked for the solver to take these spots ("if your recommendation is Option 2, then let's
   go with that"): when everyone who left the street folded without putting a chip in on it, Atlas replays it as if only
   the two players left had been in it from the start, solves it, and shows the play as an estimate. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path'),vm=require('node:vm');
const D=require('../extension/decision-core.js'),H=require('../extension/history-core.js'),A=require('../extension/engine.js');
globalThis.AtlasDecision=D;
const U=require('../extension/ui-core.js');

function log(players,dealer,lines){
  let t=179350105600000;const at=()=>String(t+=100);
  const tag=id=>{const p=players.find(x=>x.id===id);return `"${p.name} @ ${p.id}"`;};
  return [{createdAt:at(),msg:`-- starting hand #5 (id: test5) No Limit Texas Hold'em (dealer: ${tag(dealer)}) --`},
    {createdAt:at(),msg:'Player stacks: '+players.map((p,i)=>`#${i+1} ${tag(p.id)} (${p.stack})`).join(' | ')},
    ...lines.map(([id,text])=>({createdAt:at(),msg:id?`${tag(id)} ${text}`:text}))];
}
function table(players,hero,cards,bets,{folded=[],board=[],invested={},yourTurn=true}={}){
  const ps=players.map(p=>({id:p.id,name:p.name,active:!folded.includes(p.id),folded:folded.includes(p.id),bet:bets[p.id]||0,stack:p.stack-(invested[p.id]||0)-(bets[p.id]||0),cards:[]}));
  const me=ps.find(p=>p.id===hero),high=Math.max(...ps.map(p=>p.bet));
  return {handNumber:5,variant:"No Limit Texas Hold'em",supported:true,yourTurn,board,players:ps,hero:{...me,cards},
    pot:Object.values(invested).reduce((a,b)=>a+b,0)+ps.reduce((n,p)=>n+p.bet,0),toCall:Math.min(high-me.bet,me.stack)};
}
// Six-handed at 10/20, 2,000 each: the button (p0) opens to 50 and both blinds call. Postflop the small blind (p1) acts
// first, then the big blind (p2), then the button.
const SIX=Array.from({length:6},(_,i)=>({id:'p'+i,name:'P'+i,stack:2000}));
const PRE=[['p1','posts a small blind of 10'],['p2','posts a big blind of 20'],['p3','folds'],['p4','folds'],['p5','folds'],['p0','raises to 50'],['p1','calls 50'],['p2','calls 50']];
const FLOP=[null,'Flop:  [8♥, 9♦, 2♠]'],BOARD=['8h','9d','2s'],PAID={p0:50,p1:50,p2:50};
const spot=(hero,lines,bets,folded,extra={})=>({entries:log(SIX,'p0',[...PRE,FLOP,...lines]),state:table(SIX,hero,['Tc','Jc'],bets,{folded:['p3','p4','p5',...folded],board:BOARD,invested:PAID,...extra})});
const WAIT='Waiting for the public action log';

test('the small blind bets, the big blind folds: the button’s spot is solved as if the flop had been heads-up from the start',()=>{
  const {state,entries}=spot('p0',[['p1','bets 100'],['p2','folds']],{p1:100},['p2']);
  const p=D.prepare(state,entries,{players:[]});
  assert.equal(p.supported,true,p.reason);
  assert.deepEqual(p.input.line,[{kind:'bet',amount:10000}]);
  assert.equal(p.input.hero,1);assert.equal(p.input.pot,15000);assert.equal(p.input.stack,195000);
  assert.deepEqual(p.model.replayed,[{id:'p2',name:'P2'}]);
  assert.deepEqual(p.model.ranges.map(r=>[r.id,r.position]),[['p1','OOP'],['p0','IP']]);
  // The same street had the big blind folded before it began: the solver gets exactly the same spot.
  const heads=log(SIX,'p0',[...PRE,['p2','folds'],FLOP,['p1','bets 100']]);
  const q=D.prepare(state,heads,{players:[]});
  assert.equal(q.supported,true,q.reason);assert.equal(q.model.replayed,undefined);
  assert.deepEqual(p.input,q.input);
  // A street that began heads-up is unchanged: no replay.
  assert.equal(D.prepare(state,heads,{players:[]}).model.replayed,undefined);
});

test('out of position, and after a check then a fold: the two players’ own actions make the line',()=>{
  // You check in the small blind, the big blind bets, the button folds.
  const oop=spot('p1',[['p1','checks'],['p2','bets 100'],['p0','folds']],{p2:100},['p0']);
  const a=D.prepare(oop.state,oop.entries,{players:[]});
  assert.equal(a.supported,true,a.reason);assert.equal(a.input.hero,0);
  assert.deepEqual(a.input.line,[{kind:'check',amount:0},{kind:'bet',amount:10000}]);assert.deepEqual(a.model.replayed,[{id:'p0',name:'P0'}]);
  // The small blind checks, you check in the big blind, the button bets, the small blind folds: their check drops out.
  const late=spot('p2',[['p1','checks'],['p2','checks'],['p0','bets 100'],['p1','folds']],{p0:100},['p1']);
  const b=D.prepare(late.state,late.entries,{players:[]});
  assert.equal(b.supported,true,b.reason);assert.equal(b.input.hero,0);
  assert.deepEqual(b.input.line,[{kind:'check',amount:0},{kind:'bet',amount:10000}]);assert.deepEqual(b.model.replayed,[{id:'p1',name:'P1'}]);
  // Raises after the fold stay in the line: you bet, the big blind raises, the button folds, you face the raise.
  const raise=spot('p1',[['p1','bets 100'],['p2','raises to 300'],['p0','folds']],{p1:100,p2:300},['p0']);
  const c=D.prepare(raise.state,raise.entries,{players:[]});
  assert.equal(c.supported,true,c.reason);assert.deepEqual(c.input.line,[{kind:'bet',amount:10000},{kind:'raise',amount:30000}]);
});

test('four players: two fold without a chip in, and the street is replayed for the last two',()=>{
  const PRE4=[['p1','posts a small blind of 10'],['p2','posts a big blind of 20'],['p3','folds'],['p4','folds'],['p5','raises to 50'],['p0','calls 50'],['p1','calls 50'],['p2','calls 50']];
  const entries=log(SIX,'p0',[...PRE4,FLOP,['p1','checks'],['p2','checks'],['p5','bets 150'],['p0','folds'],['p1','folds']]);
  const state=table(SIX,'p2',['Tc','Jc'],{p5:150},{folded:['p3','p4','p0','p1'],board:BOARD,invested:{p0:50,p1:50,p2:50,p5:50}});
  const p=D.prepare(state,entries,{players:[]});
  assert.equal(p.supported,true,p.reason);assert.equal(p.input.pot,20000);assert.equal(p.input.hero,0);
  assert.deepEqual(p.input.line,[{kind:'check',amount:0},{kind:'bet',amount:15000}]);
  assert.deepEqual(p.model.replayed.map(x=>x.id),['p0','p1']);
  assert.equal(U.replayed(p.model),'P0 and P1 folded, so this street is solved as if only you and P5 had played it.');
});

test('a player who bet or called before folding keeps the Simple guide, and a fold the log has not shown yet is waited for',()=>{
  // The small blind bets, the big blind calls, the button raises, the small blind folds: their 100 is on this street.
  const chips=spot('p2',[['p1','bets 100'],['p2','calls 100'],['p0','raises to 300'],['p1','folds']],{p1:100,p2:100,p0:300},['p1']);
  assert.equal(D.prepare(chips.state,chips.entries,{players:[]}).reason,'A player who folded on this street had put chips in first');
  assert.equal(U.reason('A player who folded on this street had put chips in first').tone,'scope');
  // The table shows the big blind's fold before PokerNow's log does.
  const early=spot('p0',[['p1','bets 100']],{p1:100},['p2']);
  assert.equal(D.prepare(early.state,early.entries,{players:[]}).reason,WAIT);
  // Three players still in: the multiway model's spot, as before.
  const three=spot('p0',[['p1','bets 100']],{p1:100},[]);
  assert.equal(D.prepare(three.state,three.entries,{players:[]}).reason,'Multiway solver unavailable');
});

test('the street is solved ahead once it is heads-up and the other player is deciding',()=>{
  // You raise the small blind's bet from the big blind, the button folds, the small blind decides.
  const {state,entries}=spot('p2',[['p1','bets 100'],['p2','raises to 300'],['p0','folds']],{p1:100,p2:300},['p0'],{yourTurn:false});
  assert.equal(D.prepare(state,entries,{players:[]}).reason,'Waiting for your turn');
  const ahead=D.prepare(state,entries,{players:[]},{},{presolve:true});
  assert.equal(ahead.supported,true,ahead.reason);assert.deepEqual(ahead.model.replayed,[{id:'p0',name:'P0'}]);
  assert.deepEqual(ahead.input.line,[{kind:'bet',amount:10000},{kind:'raise',amount:30000}]);
});

test('the background sends the replayed street to the solver; a street it cannot replay gets the Simple guide',async()=>{
  let sent=null;
  const port=()=>{const on={};return {onMessage:{addListener:f=>on.msg=f},onDisconnect:{addListener:f=>on.dis=f},disconnect(){},
    postMessage(m){sent=m;on.msg({ok:true,result:{choices:[{kind:'fold',amount:0,frequency:.2,ev:0},{kind:'call',amount:0,frequency:.8,ev:12}],engine:'postflop-solver@9d1509f · Mac helper, 16 threads',converged:true,iterations:300}});}};};
  const context={Date,setTimeout,clearTimeout,AtlasHistory:H,PokerAtlas:A,AtlasDecision:D,AtlasPreflop:{advise:()=>({supported:true,method:'chart'})},
    chrome:{runtime:{sendNativeMessage:async()=>({ok:true,result:{threads:16,version:'1.4.0'}}),connectNative:port,lastError:null}}};
  vm.runInNewContext(readFileSync(path.join(__dirname,'../extension/solver-service.js'),'utf8'),context);
  // The journal's path: a recorded hand and the decision captured in it.
  const run=async({state,entries})=>{
    const players=state.players.map(({id,name,active,folded,bet,stack})=>({id,name,active,folded,bet,stack}));
    const frame={id:'s',yourTurn:true,at:Math.floor(Number(entries.at(-1).createdAt)/100),hole:state.hero.cards,players,board:state.board,pot:state.pot,toCall:state.toCall,variant:state.variant};
    const record={origin:'o',gameId:'g',heroId:state.hero.id,number:5,key:'k',status:'in-progress',rawEntries:entries,snapshots:[frame]};
    const recorder={ready:Promise.resolve(),db:{all:async()=>[],mutate:async()=>{}},queueFlush(){}};
    sent=null;return context.solveAtlasDecision(recorder,{record,snapshotIndex:0});
  };
  const out=await run(spot('p0',[['p1','bets 100'],['p2','folds']],{p1:100},['p2']));
  assert.equal(out.supported,true);assert.equal(out.method,undefined);assert.match(out.engine,/Mac helper/);
  assert.deepEqual(sent.input.line,[{kind:'bet',amount:10000}]);assert.deepEqual(out.model.replayed,[{id:'p2',name:'P2'}]);
  const view=U.strategy(out,100,250);assert.equal(U.playKind(view),'estimate');
  assert.equal(view.replayed,'P2 folded, so this street is solved as if only you and P1 had played it.');
  // Where the folder had put chips in, nothing reaches the solver and the Simple guide says why.
  const simple=await run(spot('p2',[['p1','bets 100'],['p2','calls 100'],['p0','raises to 300'],['p1','folds']],{p1:100,p2:100,p0:300},['p1']));
  assert.equal(sent,null);assert.equal(simple.method,'simple');assert.match(simple.note,/folded on this street had put chips in first/);
});

test('the real solver takes a replayed river: a full strategy for your hand',async()=>{
  const mod=await import('../extension/solver/atlas_solver.js');
  await mod.default({module_or_path:readFileSync(path.join(__dirname,'../extension/solver/atlas_solver_bg.wasm'))});
  // Checked to the river three-handed; the small blind bets 100, the big blind folds, and the button has J♣ 10♣.
  const lines=[['p1','checks'],['p2','checks'],['p0','checks'],[null,'Turn: 8♥, 9♦, 2♠ [K♣]'],['p1','checks'],['p2','checks'],['p0','checks'],
    [null,'River: 8♥, 9♦, 2♠, K♣ [3♦]'],['p1','bets 100'],['p2','folds']];
  const entries=log(SIX,'p0',[...PRE,FLOP,...lines]);
  const state=table(SIX,'p0',['Tc','Jc'],{p1:100},{folded:['p3','p4','p5','p2'],board:['8h','9d','2s','Kc','3d'],invested:PAID});
  const p=D.prepare(state,entries,{players:[]},{betSizes:'50%, a',raiseSizes:'2.5x'});
  assert.equal(p.supported,true,p.reason);assert.equal(p.model.street,'river');assert.deepEqual(p.model.replayed,[{id:'p2',name:'P2'}]);
  const solver=new mod.Solver(JSON.stringify(p.input));solver.allocate();
  for(let i=0;i<300&&solver.gap()/p.input.pot>=.005;i++)solver.step(i);
  const choices=JSON.parse(solver.finish());solver.free();
  // Facing the bet: fold, call, or raise 2.5 times it (the menu has no all-in).
  assert.deepEqual([...new Set(choices.map(c=>c.kind))].sort(),['call','fold','raise']);
  assert(Math.abs(choices.reduce((n,c)=>n+c.frequency,0)-1)<1e-5);assert(choices.every(c=>Number.isFinite(c.ev)));
});

test('a replayed street is labelled on the card and in the journal, and shown as an estimate even when it converged',()=>{
  const result=(model={})=>({supported:true,converged:true,iterations:200,choices:[{kind:'fold',amount:0,frequency:.3,ev:0},{kind:'call',amount:0,frequency:.7,ev:5}],
    model:{hero:'IP',ranges:[{name:'Ana',position:'OOP'},{name:'You',position:'IP'}],...model}});
  const plain=U.strategy(result(),100,250),again=U.strategy(result({replayed:[{id:'b',name:'Bo'}]}),100,250);
  assert.equal(plain.replayed,'');assert.equal(U.playKind(plain),'solved');
  assert.equal(again.replayed,'Bo folded, so this street is solved as if only you and Ana had played it.');assert.equal(U.playKind(again),'estimate');
  assert.equal(U.replayed({hero:'OOP',ranges:[{name:'Me',position:'OOP'},{name:'Cy',position:'IP'}],replayed:[{name:'A'},{name:'B'},{name:'C'}]}),'A, B and C folded, so this street is solved as if only you and Cy had played it.');
  // The card says it under the play, and the model sheet and the journal say why it is an estimate.
  const extension=path.join(__dirname,'../extension'),content=readFileSync(path.join(extension,'content.js'),'utf8'),review=readFileSync(path.join(extension,'review.js'),'utf8');
  assert.match(content,/v\.replayed\?esc\(v\.replayed\):'Solved strategy for this spot\.'/);
  assert.match(content,/\$\{esc\(v\.replayed\)\} \$\{esc\(U\.REPLAYED_WHY\)\}/);assert.match(review,/\$\{esc\(view\.replayed\)\} \$\{esc\(U\.REPLAYED_WHY\)\}/);
  assert.match(U.REPLAYED_WHY,/stronger hand than the solver assumes/);
});
