const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const D=require('../extension/decision-core.js'),H=require('../extension/history-core.js'),A=require('../extension/engine.js');
const log=require('./hand5-complete.json');
const h=H.parse({entries:log,origin:'x',gameId:'x',heroId:'yBVkcZtgdn'})[0];
function fixture(){
  const index=h.actions.findIndex(a=>a.kind==='street');
  const entries=h.rawEntries.filter(e=>Number(e.createdAt)<=Number(h.actions[index+1].id));
  const players=h.players.map(p=>({id:p.id,active:true,folded:false,stack:1980,bet:0,cards:[]}));
  return {entries,state:{hero:{...players[0],cards:['Qh','5h']},players,board:['8h','9d','8s'],pot:40,toCall:0,yourTurn:true,supported:true,variant:"No Limit Texas Hold'em",handNumber:5}};
}
test('model reconstructs the street root, stacks and exact observed action order',()=>{
  const {state,entries}=fixture(),p=D.prepare(state,entries,{players:[]});
  assert.equal(p.supported,true);assert.equal(p.input.hero,1);assert.equal(p.input.pot,4000);assert.equal(p.input.stack,198000);
  assert.deepEqual(p.input.line,[{kind:'check',amount:0}]);
  const extra={msg:'"River Test @ lYoq2R_pgH" bets 13',createdAt:String(Number(entries.at(-1).createdAt)+1)};
  const changed=entries.slice(0,-1).concat(extra);
  state.players[1].bet=13;state.pot=53;state.toCall=13;
  const bet=D.prepare(state,changed,{players:[]});assert.equal(bet.supported,true);assert.deepEqual(bet.input.line,[{kind:'bet',amount:1300}]);
});
test('never substitutes stale action logs or unsupported games with a recommendation',()=>{
  const {state,entries}=fixture();
  assert.match(D.prepare({...state,board:[]},entries).reason,/preflop/);
  assert.match(D.prepare({...state,players:[...state.players,{id:'third',active:true}]},entries).reason,/Multiway/);
  assert.equal(D.prepare({...state,pot:100},entries).supported,false);
  state.players[1].cards=['As'];assert.match(D.prepare(state,entries).reason,/Exposed/);state.players[1].cards=[];
  state.players[1].bet=100;assert.equal(D.prepare(state,entries).supported,false);
  assert.equal(D.prepare({...state,variant:'Limit Texas Hold\'em'},entries).supported,false);
});
test('history affects the estimated range, while hero hole cards do not construct it',()=>{
  const {state,entries}=fixture(),quiet={id:state.hero.id,hands:200,vpip:20,pfr:10},loose={...quiet,vpip:180,pfr:100};
  assert(D.estimatedRange(state.hero,quiet,H.derive({...h,rawEntries:entries}).actions).combos<D.estimatedRange(state.hero,loose,H.derive({...h,rawEntries:entries}).actions).combos);
  const one=D.prepare(state,entries,{players:[]});state.hero.cards=['As','Ad'];const two=D.prepare(state,entries,{players:[]});assert.deepEqual(one.input.ranges,two.input.ranges);
});
test('heads-up priors are far wider than full-table priors until history takes over',()=>{
  const open=[{playerId:'sb',street:'preflop',kind:'raises to',board:[]},{playerId:'bb',street:'preflop',kind:'calls',board:[]}];
  const threeBet=[{playerId:'sb',street:'preflop',kind:'raises to',board:[]},{playerId:'bb',street:'preflop',kind:'raises to',board:[]},{playerId:'sb',street:'preflop',kind:'calls',board:[]}];
  const width=(id,actions,dealt)=>D.estimatedRange({id},undefined,actions,dealt);
  // Heads-up: the small blind opens most hands and the big blind defends most of them.
  assert.equal(width('sb',open,2).fraction,.8);assert.equal(width('bb',open,2).fraction,.65);assert.equal(width('sb',open,2).headsUp,true);
  // Six-handed, the same actions keep the full-table priors.
  assert.ok(Math.abs(width('sb',open,6).fraction-.22)<1e-9);assert.equal(width('bb',open,6).fraction,.45);assert.equal(width('sb',open,6).headsUp,false);
  // A heads-up 3-bettor is much tighter than the player who opened and called it.
  assert.ok(Math.abs(width('bb',threeBet,2).fraction-.24)<1e-9);assert.ok(Math.abs(width('sb',threeBet,2).fraction-.48)<1e-9);
  const fourBet=[threeBet[0],threeBet[1],{playerId:'sb',street:'preflop',kind:'raises to',board:[]},{playerId:'bb',street:'preflop',kind:'calls',board:[]}];
  assert.ok(Math.abs(width('sb',fourBet,2).fraction-.24)<1e-9);
  // History moves the estimate: an opener seen raising 6 of 40 hands is far tighter than the heads-up prior.
  const tight={hands:40,pfr:6,vpip:8};
  assert.ok(D.estimatedRange({id:'sb'},tight,open,2).fraction<.5);
});
test('real WASM CFR solver keeps the nuts, normalizes frequencies and includes exact off-tree sizing',async()=>{
  const mod=await import('../extension/solver/atlas_solver.js');
  await mod.default({module_or_path:readFileSync(require('node:path').join(__dirname,'../extension/solver/atlas_solver_bg.wasm'))});
  const input={board:['Ah','Kh','Qh','Jh','2c'],ranges:['KK,22,8c7c','Th9c,AcAd'],pot:10000,stack:90000,hero:1,hole:['Th','9c'],line:[{kind:'bet',amount:3700}],betSizes:'50%, a',raiseSizes:'2.5x',rake:0,rakeCap:0};
  const solver=new mod.Solver(JSON.stringify(input));assert(solver.memory()<1024*1024);solver.allocate();
  for(let i=0;i<200;i++)solver.step(i);
  assert(solver.gap()/input.pot<.005);
  const choices=JSON.parse(solver.finish());assert.equal(choices.find(c=>c.kind==='fold').frequency,0);
  assert(Math.abs(choices.reduce((n,c)=>n+c.frequency,0)-1)<.00001);
  assert(choices.some(c=>c.kind==='raise'&&c.amount===9250));assert(choices.every(c=>Number.isFinite(c.ev)));
  solver.free();
});
test('service uses only prior completed hands and cuts review logs at the captured time',async()=>{
  const vm=require('node:vm');let observed;
  const current={...h,snapshots:[{id:'s',yourTurn:true,at:123,hole:['Qh','5h'],players:[{id:h.heroId}],board:['8h','9d','8s','2c']}]};
  const earlier={...h,number:4},future={...h,number:6};
  const context={Date,AtlasHistory:H,PokerAtlas:A,AtlasDecision:{prepare:(state,entries,stats)=>{observed={state,entries,stats};return {supported:false};}},chrome:{}};
  vm.runInNewContext(readFileSync(require('node:path').join(__dirname,'../extension/solver-service.js'),'utf8'),context);
  const recorder={ready:Promise.resolve(),db:{all:async()=>[earlier,current,future].map(data=>({data}))}};
  await context.solveAtlasDecision(recorder,{record:current,snapshotIndex:0});
  assert.equal(observed.stats.hands,1);assert.equal(observed.entries.length,0);
  // Preflop and flop never reach the model or the solver, live or in Review.
  for(const board of [[],['8h','9d','8s']]){observed=null;const out=await context.solveAtlasDecision(recorder,{record:{...current,snapshots:[{...current.snapshots[0],board}]},snapshotIndex:0});assert.equal(observed,null);assert.match(out.reason,/from the turn/);}
});
test('the Mac helper unlocks the flop with its own size menu; without it the browser keeps turn and river',async()=>{
  const vm=require('node:vm');let prepared,sent;
  const current={...h,snapshots:[{id:'s',yourTurn:true,at:123,hole:['Qh','5h'],players:[{id:h.heroId}],board:['8h','9d','8s']}]};
  const port=()=>{const on={};return {onMessage:{addListener:f=>on.msg=f},onDisconnect:{addListener:f=>on.dis=f},disconnect(){},
    postMessage(m){sent=m;on.msg({progress:{iterations:10}});on.msg({ok:true,result:{choices:[],engine:'postflop-solver@9d1509f · Mac helper, 12 threads',converged:true}});}};};
  const make=helperUp=>{const context={Date,AtlasHistory:H,PokerAtlas:A,AtlasDecision:{prepare:(state,entries,stats,options)=>{prepared=options;return {supported:true,input:{pot:40},model:{street:['flop','turn','river'][state.board.length-3]}};}},
    chrome:{runtime:{sendNativeMessage:async()=>{if(!helperUp)throw new Error('Specified native messaging host not found.');return {ok:true,result:{threads:12}};},connectNative:port,lastError:null}}};
    vm.runInNewContext(readFileSync(require('node:path').join(__dirname,'../extension/solver-service.js'),'utf8'),context);return context;};
  const recorder={ready:Promise.resolve(),db:{all:async()=>[{data:current}],mutate:async()=>{}},queueFlush(){}};
  const up=make(true),out=await up.solveAtlasDecision(recorder,{record:current,snapshotIndex:0});
  assert.equal(out.supported,true);assert.match(out.engine,/Mac helper/);assert.equal(prepared.betSizes,'50%');assert.equal(sent.timeMs,120000);
  // Sizes chosen in Settings are kept.
  await up.solveAtlasDecision(recorder,{record:current,snapshotIndex:0,options:{betSizes:'75%',raiseSizes:'3x'}});assert.equal(prepared.betSizes,'75%');
  // Preflop still has no solver.
  assert.match((await up.solveAtlasDecision(recorder,{record:{...current,snapshots:[{...current.snapshots[0],board:[]}]},snapshotIndex:0})).reason,/from the flop/);
  prepared=null;const down=make(false),flop=await down.solveAtlasDecision(recorder,{record:current,snapshotIndex:0});
  assert.equal(prepared,null);assert.match(flop.reason,/from the turn/);
});
