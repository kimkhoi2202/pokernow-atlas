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
  const one=D.prepare(state,entries,{players:[]});state.hero.cards=['Jh','8h'];const two=D.prepare(state,entries,{players:[]});assert.deepEqual(one.input.ranges,two.input.ranges);
  // A hand the estimate leaves out (aces never limp on the chart) joins at a small weight and changes nothing else.
  state.hero.cards=['As','Ad'];const three=D.prepare(state,entries,{players:[]}),me=three.input.hero;
  assert.equal(three.input.ranges[1-me],one.input.ranges[1-me]);assert.match(three.input.ranges[me],/,AdAs:0\.050$/);assert.equal(three.input.ranges[me].replace(',AdAs:0.050',''),one.input.ranges[me]);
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
test('service uses only prior completed hands, cuts review logs at the captured time, and picks chart, solver or Simple',async()=>{
  const vm=require('node:vm');let observed,simpleNote,chartCalled=false;
  const current={...h,snapshots:[{id:'s',yourTurn:true,at:123,hole:['Qh','5h'],players:[{id:h.heroId,active:true}],board:['8h','9d','8s','2c']}]};
  const earlier={...h,number:4},future={...h,number:6};
  const context={Date,AtlasHistory:H,PokerAtlas:A,chrome:{},
    AtlasDecision:{prepare:(state,entries,stats)=>{observed={state,entries,stats};return {supported:false,reason:'Waiting for the public action log'};},
      simple:(state,entries,stats,{note})=>{simpleNote=note;return {supported:true,method:'simple'};}},
    AtlasPreflop:{advise:()=>{chartCalled=true;return {supported:true,method:'chart'};}}};
  vm.runInNewContext(readFileSync(require('node:path').join(__dirname,'../extension/solver-service.js'),'utf8'),context);
  const recorder={ready:Promise.resolve(),db:{all:async()=>[earlier,current,future].map(data=>({data})),mutate:async()=>{}},queueFlush(){}};
  const at=patch=>context.solveAtlasDecision(recorder,{record:{...current,snapshots:[{...current.snapshots[0],...patch}]},snapshotIndex:0});
  await at({});
  assert.equal(observed.stats.hands,1);assert.equal(observed.entries.length,0);
  // Preflop goes to the chart; a flop without the Mac helper and a multiway pot get the Simple guide.
  observed=null;assert.equal((await at({board:[]})).method,'chart');assert(chartCalled);assert.equal(observed,null);
  assert.equal((await at({board:['8h','9d','8s']})).method,'simple');assert.match(simpleNote,/Mac helper/);assert.equal(observed,null);
  assert.equal((await at({players:[{id:h.heroId,active:true},{id:'a',active:true},{id:'b',active:true}]})).method,'simple');assert.match(simpleNote,/Three or more/);
  // A spot the solver cannot model falls back to Simple and says why; one still waiting for the log keeps waiting.
  assert.match((await at({})).reason,/Waiting/);
  context.AtlasDecision.prepare=()=>({supported:false,reason:'Exposed opponent cards need a different model'});
  assert.equal((await at({})).method,'simple');assert.match(simpleNote,/Exposed/);
});
test('the Mac helper unlocks the flop with its own size menu; without it the browser keeps turn and river',async()=>{
  const vm=require('node:vm');let prepared,sent;
  const current={...h,snapshots:[{id:'s',yourTurn:true,at:123,hole:['Qh','5h'],players:[{id:h.heroId}],board:['8h','9d','8s']}]};
  const port=()=>{const on={};return {onMessage:{addListener:f=>on.msg=f},onDisconnect:{addListener:f=>on.dis=f},disconnect(){},
    postMessage(m){sent=m;on.msg({progress:{iterations:10}});on.msg({ok:true,result:{choices:[],engine:'postflop-solver@9d1509f · Mac helper, 12 threads',converged:true}});}};};
  const make=helperUp=>{const context={Date,setTimeout,clearTimeout,AtlasHistory:H,PokerAtlas:A,AtlasDecision:{prepare:(state,entries,stats,options)=>{prepared=options;return {supported:true,input:{pot:40},model:{street:['flop','turn','river'][state.board.length-3]}};},simple:()=>({supported:true,method:'simple'})},
    AtlasPreflop:{advise:()=>({supported:true,method:'chart'})},
    chrome:{runtime:{sendNativeMessage:async()=>{if(!helperUp)throw new Error('Specified native messaging host not found.');return {ok:true,result:{threads:12,version:helperUp===true?'1.2.0':helperUp}};},connectNative:port,lastError:null}}};
    vm.runInNewContext(readFileSync(require('node:path').join(__dirname,'../extension/solver-service.js'),'utf8'),context);return context;};
  const recorder={ready:Promise.resolve(),db:{all:async()=>[{data:current}],mutate:async()=>{}},queueFlush(){}};
  const up=make(true),out=await up.solveAtlasDecision(recorder,{record:current,snapshotIndex:0});
  assert.equal(out.supported,true);assert.match(out.engine,/Mac helper/);assert.equal(prepared.betSizes,'33%, 75%');assert.equal(JSON.stringify(prepared.streets),'{"turn":["75%","a"],"river":["75%","a"]}');assert.equal(sent.timeMs,120000);
  // Sizes chosen in Settings are kept.
  await up.solveAtlasDecision(recorder,{record:current,snapshotIndex:0,options:{betSizes:'75%',raiseSizes:'3x'}});assert.equal(prepared.betSizes,'75%');
  // Preflop is the chart's job.
  assert.equal((await up.solveAtlasDecision(recorder,{record:{...current,snapshots:[{...current.snapshots[0],board:[]}]},snapshotIndex:0})).method,'chart');
  // A helper from before 1.2.0 cannot take a separate menu for the later streets, so it keeps the one-size flop.
  const old=make('1.1.0');await old.solveAtlasDecision(recorder,{record:current,snapshotIndex:0});assert.equal(prepared.betSizes,'50%');assert.equal(prepared.streets,undefined);
  prepared=null;const down=make(false),flop=await down.solveAtlasDecision(recorder,{record:current,snapshotIndex:0});
  assert.equal(prepared,null);assert.equal(flop.method,'simple');
});
test('the solver offers a one-big-blind minimum bet where a third of the pot would be smaller',async()=>{
  const mod=await import('../extension/solver/atlas_solver.js');
  await mod.default({module_or_path:readFileSync(require('node:path').join(__dirname,'../extension/solver/atlas_solver_bg.wasm'))});
  // A 40-chip pot at 10/20: a third would be 13 chips, so the menu becomes min-bet (20), 75%, 125%, all-in.
  const input={board:['8h','9d','8s','2c','Kd'],ranges:['KK,22,8c7c,AcQc','Th9c,AcAd,QsJs'],pot:4000,stack:96000,hero:0,hole:['Kc','Kh'],line:[],
    betSizes:D.legalBets('33%, 75%, 125%, a',40,20),raiseSizes:'2.5x, a',rake:0,rakeCap:0};
  const solver=new mod.Solver(JSON.stringify(input));solver.allocate();for(let i=0;i<100;i++)solver.step(i);
  const bets=JSON.parse(solver.finish()).filter(c=>c.kind==='bet').map(c=>c.amount).sort((a,b)=>a-b);
  assert.deepEqual(bets,[2000,3000,5000]);solver.free();
});
test('bet menus fit the Mac: four sizes on the river everywhere, on the turn and flop only with a strong helper',async()=>{
  const vm=require('node:vm');let prepared;
  const base={...h,snapshots:[{id:'s',yourTurn:true,at:123,hole:['Qh','5h'],players:[{id:h.heroId,active:true}],board:['8h','9d','8s']}]};
  const make=ping=>{const context={Date,AtlasHistory:H,PokerAtlas:A,AtlasPreflop:{advise:()=>null},
    AtlasDecision:{prepare:(state,entries,stats,options)=>{prepared=options;return {supported:false,reason:'Waiting for the public action log'};},simple:(s,e,st,{note})=>({supported:true,method:'simple',note})},
    chrome:{runtime:{sendNativeMessage:ping,connectNative:()=>{throw new Error('unused');},lastError:null}}};
    vm.runInNewContext(readFileSync(require('node:path').join(__dirname,'../extension/solver-service.js'),'utf8'),context);return context;};
  const recorder={ready:Promise.resolve(),db:{all:async()=>[{data:base}],mutate:async()=>{}},queueFlush(){}};
  const run=async(ctx,board)=>{prepared=null;const out=await ctx.solveAtlasDecision(recorder,{record:{...base,snapshots:[{...base.snapshots[0],board}]},snapshotIndex:0});return {out,sizes:prepared&&prepared.betSizes};};
  const flop=['8h','9d','8s'],turn=[...flop,'2c'],river=[...turn,'Kd'];
  const strong=make(async()=>({ok:true,result:{threads:12,memoryGb:12,version:'1.2.0'}})),small=make(async()=>({ok:true,result:{threads:6,memoryGb:3,version:'1.2.0'}}));
  const none=make(async()=>{throw new Error('Specified native messaging host not found.');}),blocked=make(async()=>{throw new Error('Access to the specified native messaging host is forbidden.');});
  assert.equal((await run(strong,flop)).sizes,'33%, 75%');assert.equal((await run(strong,turn)).sizes,'33%, 75%, 125%, a');assert.equal((await run(strong,river)).sizes,'33%, 75%, 125%, a');
  assert.match((await run(small,flop)).out.note,/8 or more cores/);assert.equal((await run(small,turn)).sizes,'50%, a');assert.equal((await run(small,river)).sizes,'33%, 75%, 125%, a');
  assert.match((await run(none,flop)).out.note,/need the Mac helper/);assert.equal((await run(none,turn)).sizes,'50%, a');assert.equal((await run(none,river)).sizes,'33%, 75%, 125%, a');
  const problem=ctx=>vm.runInContext('helperProblem',ctx);
  await run(none,turn);assert.equal(problem(none),'');
  await run(blocked,turn);assert.match(problem(blocked),/not linked to this copy of Atlas/);
});
test('live advice starts from the table, is marked provisional, and the real log reuses the same solve',async()=>{
  const vm=require('node:vm'),P=require('../extension/preflop.js');
  const players=[{id:'h1',name:'Hero',stack:1000},{id:'v1',name:'Vil',stack:1000}];
  let t=179350105600000;const line=msg=>({createdAt:String(t+=100),msg});
  const base=[line('-- starting hand #5 (id: t5) No Limit Texas Hold\'em (dealer: "Hero @ h1") --'),line('Player stacks: #1 "Hero @ h1" (1000) | #2 "Vil @ v1" (1000)'),line('"Hero @ h1" posts a small blind of 10'),line('"Vil @ v1" posts a big blind of 20')];
  const ps=[{id:'h1',name:'Hero',active:true,folded:false,bet:50,stack:950},{id:'v1',name:'Vil',active:true,folded:false,bet:20,stack:980}];
  const state={handNumber:5,variant:"No Limit Texas Hold'em",supported:true,yourTurn:true,board:[],players:ps,hero:{...ps[1],cards:['Ac','Kd']},pot:70,toCall:30};
  const context={Date,AtlasHistory:H,PokerAtlas:A,AtlasDecision:D,AtlasPreflop:P,chrome:{}};
  vm.runInNewContext(readFileSync(require('node:path').join(__dirname,'../extension/solver-service.js'),'utf8'),context);
  let record=H.parse({origin:'o',gameId:'g',entries:base,heroId:'v1'})[0];
  const polls=[],recorder={ready:Promise.resolve(),db:{get:async()=>({data:record}),all:async()=>[]},trackers:{},poll:async o=>{polls.push(o);}};
  const ask=()=>context.solveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'v1'},state,options:{}});
  const early=await ask();assert.equal(early.method,'chart');assert.equal(early.provisional,true);assert.equal(early.choices[0].kind,'raise');
  assert.equal(polls.length,1);assert.equal(polls[0].urgent,true);           // the log is behind: fetch it now
  record=H.parse({origin:'o',gameId:'g',entries:[...base,line('"Hero @ h1" raises to 50')],heroId:'v1'})[0];
  const settled=await ask();assert.equal(settled.provisional,undefined);assert.deepEqual(settled.choices,early.choices);
  assert.equal(polls.length,1);                                              // caught up: no extra request
});
test('your actual hand joins your estimated range at a small weight when the estimate left it out',async()=>{
  assert.equal(D.withHand('AhKd:1.000,KcKd:0.650',['Kd','Kc']),'AhKd:1.000,KcKd:0.650');   // already there, either card order
  assert.equal(D.withHand('AhKd:1.000',['7c','2d']),'AhKd:1.000,7c2d:0.050');
  // The real solver then has a strategy for it instead of refusing the spot.
  const mod=await import('../extension/solver/atlas_solver.js');
  await mod.default({module_or_path:readFileSync(require('node:path').join(__dirname,'../extension/solver/atlas_solver_bg.wasm'))});
  const input={board:['Ah','Kh','Qh','Jh','2c'],ranges:['KK,22,8c7c','AcAd,QsJs'],pot:10000,stack:90000,hero:1,hole:['7d','3c'],line:[{kind:'check',amount:0}],betSizes:'50%, a',raiseSizes:'2.5x',rake:0,rakeCap:0};
  assert.throws(()=>new mod.Solver(JSON.stringify(input)),/outside the selected range/);
  const s=new mod.Solver(JSON.stringify({...input,ranges:[input.ranges[0],D.withHand(input.ranges[1],input.hole)]}));
  s.allocate();for(let i=0;i<50;i++)s.step(i);assert(JSON.parse(s.finish()).length>0);s.free();
  // A range typed in Settings gets the hand too; one that already covers it keeps its own weight.
  const typed=new mod.Solver(JSON.stringify({...input,ranges:[input.ranges[0],D.withHand('AA,KQs',input.hole)]}));typed.free();
  const covered=new mod.Solver(JSON.stringify({...input,hole:['Kd','Qd'],ranges:[input.ranges[0],D.withHand('KQs:0.5',['Kd','Qd'])]}));
  covered.allocate();for(let i=0;i<20;i++)covered.step(i);assert(JSON.parse(covered.finish()).length>0);covered.free();
  const {state,entries}=fixture(),hand=D.prepare(state,entries,{players:[]},{oopRange:'AA',ipRange:'AA'});
  assert.equal(hand.input.ranges[hand.input.hero],'AA,Qh5h:0.050');assert.equal(hand.input.ranges[1-hand.input.hero],'AA');
});

test('a shove bigger than your stack is an all-in of your stack, which the solver accepts',async()=>{
  const players=[{id:'h1',name:'Hero',stack:1000},{id:'v1',name:'Vil',stack:2000}];
  let t=179350105600000;const at=()=>String(t+=100),tag=id=>`"${players.find(p=>p.id===id).name} @ ${id}"`;
  const entries=[{createdAt:at(),msg:`-- starting hand #5 (id: t5) No Limit Texas Hold'em (dealer: ${tag('h1')}) --`},{createdAt:at(),msg:`Player stacks: #1 ${tag('h1')} (1000) | #2 ${tag('v1')} (2000)`},
    ...[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','calls 20'],['v1','checks'],[null,'Flop:  [8♥, 9♦, 2♠]'],['v1','checks'],['h1','checks'],[null,'Turn: 8♥, 9♦, 2♠ [K♣]'],['v1','checks'],['h1','checks'],[null,'River: 8♥, 9♦, 2♠, K♣ [4♦]'],['v1','bets 1500']]
      .map(([id,text])=>({createdAt:at(),msg:id?`${tag(id)} ${text}`:text}))];
  const ps=[{id:'h1',name:'Hero',active:true,folded:false,bet:0,stack:980,cards:[]},{id:'v1',name:'Vil',active:true,folded:false,bet:1500,stack:480,cards:[]}];
  const state={handNumber:5,variant:"No Limit Texas Hold'em",supported:true,yourTurn:true,board:['8h','9d','2s','Kc','4d'],players:ps,hero:{...ps[0],cards:['Kd','Qd']},pot:1540,toCall:980};
  const p=D.prepare(state,entries,{players:[]},{betSizes:'33%, 75%, 125%, a',raiseSizes:'2.5x, a'});
  assert.equal(p.supported,true);assert.equal(p.input.stack,98000);assert.deepEqual(p.input.line,[{kind:'allin',amount:98000}]);
  const mod=await import('../extension/solver/atlas_solver.js');
  await mod.default({module_or_path:readFileSync(require('node:path').join(__dirname,'../extension/solver/atlas_solver_bg.wasm'))});
  const s=new mod.Solver(JSON.stringify(p.input));s.allocate();for(let i=0;i<30;i++)s.step(i);
  const kinds=JSON.parse(s.finish()).map(c=>c.kind).sort();s.free();
  assert.deepEqual(kinds,['call','fold']);
});
test('in the browser, a live spot is solved before queued background work, after the solve already running',async()=>{
  const vm=require('node:vm'),context={Date,AtlasHistory:H,PokerAtlas:A,AtlasDecision:D,chrome:{},Promise,setTimeout};
  vm.runInNewContext(readFileSync(require('node:path').join(__dirname,'../extension/solver-service.js'),'utf8'),context);
  const order=[],job=(name,ms)=>()=>new Promise(resolve=>setTimeout(()=>{order.push(name);resolve(name);},ms));
  // A background solve is running; two more background solves and then a live spot arrive while it runs.
  const running=context.browserTurn(job('background 1',40),true);
  const queued=[context.browserTurn(job('background 2',5),true),context.browserTurn(job('background 3',5),true)];
  await new Promise(r=>setTimeout(r,5));
  const live=context.browserTurn(job('live',5),false);
  assert.equal(await live,'live');await Promise.all([running,...queued]);
  assert.deepEqual(order,['background 1','live','background 2','background 3']);
  // A failure is passed to its caller and the queue moves on.
  const failed=context.browserTurn(()=>Promise.reject(new Error('worker died')),false),after=context.browserTurn(job('next',1),true);
  await assert.rejects(failed,/worker died/);assert.equal(await after,'next');
});
test('a river the log has already closed is not your turn: no extra line, no solve',async()=>{
  // You check behind on the river; for a moment the table still looks like your turn.
  const players=[{id:'h1',name:'Hero',stack:2000},{id:'v1',name:'Vil',stack:2000}];
  let t=179350105600000;const at=()=>String(t+=100),tag=id=>`"${players.find(p=>p.id===id).name} @ ${id}"`;
  const entries=[{createdAt:at(),msg:`-- starting hand #6 (id: t6) No Limit Texas Hold'em (dealer: ${tag('h1')}) --`},{createdAt:at(),msg:`Player stacks: #1 ${tag('h1')} (2000) | #2 ${tag('v1')} (2000)`},
    ...[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','calls 20'],['v1','checks'],[null,'Flop:  [8♥, 9♦, 2♠]'],['v1','checks'],['h1','checks'],[null,'Turn: 8♥, 9♦, 2♠ [K♣]'],['v1','checks'],['h1','checks'],[null,'River: 8♥, 9♦, 2♠, K♣ [4♦]'],['v1','checks'],['h1','checks']]
      .map(([id,text])=>({createdAt:at(),msg:id?`${tag(id)} ${text}`:text}))];
  const ps=[{id:'h1',name:'Hero',active:true,folded:false,bet:0,stack:1980,cards:[]},{id:'v1',name:'Vil',active:true,folded:false,bet:0,stack:1980,cards:[]}];
  const state={handNumber:6,variant:"No Limit Texas Hold'em",supported:true,yourTurn:true,board:['8h','9d','2s','Kc','4d'],players:ps,hero:{...ps[0],cards:['Kd','Qd']},pot:40,toCall:0};
  const {entries:filled,added}=D.fill(state,entries);
  assert.equal(added,0);                                                   // no third check invented
  const p=D.prepare(state,filled,{players:[]},{betSizes:'33%, 75%, 125%, a',raiseSizes:'2.5x, a'});
  assert.equal(p.supported,false);assert.match(p.reason,/^Waiting for a new decision/);
  // Out of position the same stale moment reads both checks as the line; that is no decision either.
  const flipped=entries.map(e=>({...e,msg:e.msg.replace('(dealer: "Hero @ h1")','(dealer: "Vil @ v1")').replace(/"Hero @ h1" posts a small/,'"Hero @ h1" posts a big').replace(/"Vil @ v1" posts a big blind of 20/,'"Vil @ v1" posts a small blind of 10')}));
  assert.equal(D.prepare(state,flipped,{players:[]},{betSizes:'33%, 75%, 125%, a',raiseSizes:'2.5x, a'}).supported,false);
  // The same moment on the turn: before, the invented check was read past the river card, and the solve ran only to
  // end in "Not a decision node".
  const turnLog=entries.slice(0,entries.findIndex(e=>/^River:/.test(e.msg)));
  const onTurn={...state,board:['8h','9d','2s','Kc']};
  const t2=D.fill(onTurn,turnLog);assert.equal(t2.added,0);
  const p2=D.prepare(onTurn,t2.entries,{players:[]},{betSizes:'33%, 75%, 125%, a',raiseSizes:'2.5x, a'});
  assert.equal(p2.supported,false);assert.match(p2.reason,/^Waiting for a new decision/);
});
