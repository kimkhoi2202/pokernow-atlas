const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),{readFileSync}=require('node:fs'),path=require('node:path');
const H=require('../extension/history-core.js'),A=require('../extension/engine.js'),U=require('../extension/ui-core.js');

/* A stand-in for the Mac helper on Chrome's native messaging. version '1.3.0' answers by request id over one kept
   connection; '1.2.0' takes one request per connection and answers without an id. A spot with pot 777 has no reach
   until the step the helper names is held. hold() keeps replies back until release(). */
function fakeHelper(version){
  const h={version,connects:0,sent:[],held:false,queue:[]};
  h.release=()=>{h.held=false;const q=h.queue;h.queue=[];q.forEach(f=>f());};
  h.connectNative=()=>{
    h.connects++;const on={msg:[],dis:[]};let open=true;
    const port={onMessage:{addListener:f=>on.msg.push(f)},onDisconnect:{addListener:f=>on.dis.push(f)},disconnect(){open=false;},
      postMessage(m){h.sent.push(m);const reply=()=>{if(!open)return;
        const answer=m.nearest?(m.input?.pot===555?{ok:true,result:{choices:[{kind:'call',amount:0,frequency:1,ev:0}],converged:true,iterations:90,input:m.input,near:[{step:0,real:3700,tree:3300}]}}:{ok:false,error:'No solved street to answer from'})
          :m.input?.pot===777&&!m.input.locks?{ok:false,error:'Your hand has zero reach on this line. Edit the ranges/tree.',locks:[{step:1,all:true}]}
          :m.type==='presolve'?{ok:true,result:{presolved:true,iterations:12}}:{ok:true,result:{choices:[{kind:'check',amount:0,frequency:1,ev:0}],converged:true,iterations:12,input:m.input}};
        on.msg.forEach(f=>f({...answer,...(version!=='1.2.0'&&m.id!==undefined?{id:m.id}:{})}));};
        setTimeout(()=>h.held?h.queue.push(reply):reply(),0);}};
    return port;
  };
  return h;
}
function service(helper,{prepare}={}){
  const context={Date,setTimeout,clearTimeout,Promise,AtlasHistory:H,PokerAtlas:A,AtlasLog:{record(){},setMirror(){}},
    AtlasTableLog:{agrees:(logged,table)=>({agrees:true,ahead:table.length,conflict:''})},
    AtlasDecision:{fill:(state,entries)=>({entries,added:0}),simple:()=>({supported:true,method:'simple'}),
      prepare:prepare||((state,entries,stats,options,flags={})=>({supported:true,input:{pot:state.pot,line:[],hero:0,presolve:undefined,flags},model:{street:['flop','turn','river'][state.board.length-3]}}))},
    AtlasPreflop:{advise:()=>null},
    chrome:{runtime:{sendNativeMessage:async()=>({ok:true,result:{threads:12,memoryGb:12,version:helper.version,session:helper.version==='1.3.0'}}),connectNative:helper.connectNative,lastError:null}}};
  vm.runInNewContext(readFileSync(path.join(__dirname,'../extension/solver-service.js'),'utf8'),context);
  return context;
}
const players=[{id:'h1',active:true,folded:false,bet:0,stack:1000},{id:'v1',active:true,folded:false,bet:0,stack:1000}];
const live=(pot,board=['8h','9d','8s','2c'])=>({handNumber:5,variant:"No Limit Texas Hold'em",supported:true,yourTurn:true,board,players,hero:{...players[0],cards:['Ah','Kd']},pot,toCall:0});
const table=[{createdAt:'1',msg:'-- starting hand #5 (id: x) --'}];
const recorder={ready:Promise.resolve(),db:{get:async()=>null,all:async()=>[],mutate:async()=>{}},queueFlush(){},trackers:{},poll:async()=>{}};
const ask=(ctx,pot,extra={})=>ctx.solveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state:live(pot),options:{},table,...extra});

test('with helper 1.3.0, live spots share one connection and are matched to their answers by id',async()=>{
  const helper=fakeHelper('1.3.0'),ctx=service(helper);
  const [a,b]=[await ask(ctx,100),await ask(ctx,140)];
  assert.equal(a.supported,true);assert.equal(b.supported,true);
  assert.equal(helper.connects,1);
  assert.deepEqual(helper.sent.map(m=>[m.type,typeof m.id]),[['solve','number'],['solve','number']]);
  assert.notEqual(helper.sent[0].id,helper.sent[1].id);
});

test('older helpers still get one request per connection, without ids',async()=>{
  const helper=fakeHelper('1.2.0'),ctx=service(helper);
  assert.equal((await ask(ctx,100)).supported,true);assert.equal((await ask(ctx,140)).supported,true);
  assert.equal(helper.connects,2);assert(helper.sent.every(m=>m.id===undefined&&m.type==='solve'));
});

test('a past decision waits while your live spot is being solved',async()=>{
  const helper=fakeHelper('1.3.0'),ctx=service(helper);helper.held=true;
  const running=ask(ctx,100);
  await new Promise(r=>setTimeout(r,5));
  await assert.rejects(ctx.helperSolve({pot:1},1000,{background:true}),/your current spot comes first/);
  helper.release();assert.equal((await running).supported,true);
});

test('a line outside the solved strategy is solved again with the step the helper names held, and says so',async()=>{
  const helper=fakeHelper('1.3.0'),ctx=service(helper,{prepare:state=>({supported:true,input:{pot:state.pot,hero:0,line:[{kind:'bet',amount:500},{kind:'allin',amount:50000}]},model:{street:'river'}})});
  const out=await ask(ctx,777);
  assert.equal(out.supported,true);
  assert.deepEqual(helper.sent.map(m=>m.input.locks||null),[null,[{step:1,all:true}]]);
  assert.match(U.held(out.input),/^Their all-in is not in the solved strategy for the range Atlas estimated, so Atlas assumed they could make it with any hand they held\.$/);
  assert.equal(U.held({hero:0,line:[{kind:'bet',amount:500}],locks:[{step:0,all:false}]}),'Your hand would not take this line in the solved strategy, so Atlas solved on from the line you played.');
  assert.equal(U.held({hero:1,line:[{kind:'check',amount:0},{kind:'bet',amount:30}],locks:[{step:1,all:true}]}),'Your bet here is not in the solved strategy, so Atlas assumed you could make it with any hand you held.');
});

test('the next street is solved ahead with helper 1.3.0, never over a live solve, and not with older helpers',async()=>{
  const helper=fakeHelper('1.3.0'),ctx=service(helper);
  const state={...live(100,['8h','9d','8s']),yourTurn:false};
  const done=await ctx.presolveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state,options:{},table});
  assert.equal(done.presolved,true);
  await new Promise(r=>setTimeout(r,5));
  assert.equal(helper.sent[0].type,'presolve');assert.equal(helper.sent[0].input.presolve,true);assert.equal(helper.sent[0].timeMs,30000);
  assert.equal(JSON.stringify(helper.sent[0].input.flags),'{"presolve":true}');
  // The same street again: nothing new is sent.
  assert.equal((await ctx.presolveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state,options:{},table})).presolved,true);
  assert.equal(helper.sent.length,1);
  // While your live spot is solving, nothing is solved ahead.
  helper.held=true;const running=ask(ctx,120);await new Promise(r=>setTimeout(r,5));
  assert.equal((await ctx.presolveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state:{...state,pot:180},options:{},table})).presolved,false);
  helper.release();await running;
  // While a street is being solved ahead, a past decision waits too.
  helper.held=true;await ctx.presolveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state:{...state,pot:220},options:{},table});
  await new Promise(r=>setTimeout(r,5));
  await assert.rejects(ctx.helperSolve({pot:1},1000,{background:true}),/your current spot comes first/);
  helper.release();
  const old=fakeHelper('1.2.0'),octx=service(old);
  assert.equal((await octx.presolveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state,options:{},table})).presolved,false);
  assert.equal(old.sent.length,0);
});

test('the browser solver names the step to hold too, and answers once it is held',async()=>{
  const mod=await import('../extension/solver/atlas_solver.js');
  await mod.default({module_or_path:readFileSync(path.join(__dirname,'../extension/solver/atlas_solver_bg.wasm'))});
  // You hold the nuts and bet very small; their range (all beaten) never shoves, but they did.
  const input={board:['Ah','Kd','7s','4c','2h'],pot:10000,stack:50000,hole:['As','Ad'],betSizes:'75%, a',raiseSizes:'a',rake:0,rakeCap:0,
    ranges:['AsAd:0.05,KK,77,44','QQ,JJ,AK,KQ'],hero:0,line:[{kind:'bet',amount:500},{kind:'allin',amount:50000}]};
  const run=i=>{const s=new mod.Solver(JSON.stringify(i));s.allocate();for(let k=0;k<200;k++)s.step(k);try{return {choices:JSON.parse(s.finish())};}catch(e){return {error:String(e),locks:JSON.parse(s.locks())};}finally{s.free();}};
  const first=run(input);
  assert.match(first.error,/zero reach/);assert.deepEqual(first.locks,[{step:1,all:true}]);
  const second=run({...input,locks:first.locks});
  assert(second.choices.find(c=>c.kind==='call').frequency>.99);
  // A hold that does not fit the line is refused.
  assert.throws(()=>new mod.Solver(JSON.stringify({...input,locks:[{step:2,all:true}]})),/Invalid solver input/);
});

test('with helper 1.4.0 a size the solved street lacks gets an answer at once, read as its closest size, and says so',async()=>{
  const prepare=state=>({supported:true,input:{pot:state.pot,hero:1,line:[{kind:'bet',amount:3700}]},model:{street:'flop'}});
  const helper=fakeHelper('1.4.0'),ctx=service(helper,{prepare});
  const quick=await ask(ctx,555,{quick:true});
  assert.equal(quick.supported,true);assert.equal(quick.quick,true);
  assert.equal(helper.sent[0].nearest,true);assert.equal(helper.sent[0].type,'solve');
  assert.equal(U.near(quick.input,quick.near),'Their bet of 37 is read here as 33, the closest size Atlas had already solved.');
  // Nothing solved to read from: no answer at once, and the exact solve is left to the next request.
  const none=await ask(ctx,100,{quick:true});assert.equal(none.supported,false);assert.equal(none.reason,'No quick answer');
  // Preflop, or a helper before 1.4.0: nothing is asked at all.
  const sent=helper.sent.length;
  assert.equal((await ctx.solveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state:{...live(555),board:[]},options:{},table,quick:true})).reason,'No quick answer');
  const old=fakeHelper('1.3.0'),octx=service(old,{prepare});
  assert.equal((await ask(octx,555,{quick:true})).reason,'No quick answer');
  assert.equal(helper.sent.length,sent);assert.equal(old.sent.length,0);
});

/* An archive with one hand of yours whose decision has no advice yet (you acted before Atlas finished). */
function archive(frame){
  const store=new Map(),key=H.key('o','g',5,'h1');
  store.set(key,{key,data:H.fromObservation({...frame,origin:'o',gameId:'g',handNumber:5,heroId:'h1',at:1,id:'s1'}),version:1});
  const rec={ready:Promise.resolve(),db:{get:async(_,k)=>store.get(k)||null,all:async()=>[],mutate:async(_,k,f)=>{const next=f(store.get(k)||null);if(next)store.set(k,next);return next?.data;}},queueFlush(){},trackers:{},poll:async()=>{}};
  return {store,key,rec};
}
const decision=pot=>({yourTurn:true,hole:['Ah','Kd'],board:['8h','9d','8s','2c'],pot,toCall:0,players});

test('an answer that comes after you acted is kept with that decision, and the card’s review uses it as it is',async()=>{
  const helper=fakeHelper('1.3.0'),ctx=service(helper),{store,key,rec}=archive(decision(100));
  const live=await ctx.solveAtlasDecision(rec,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state:live100(),options:{},table});
  assert.equal(live.supported,true);assert.equal(live.source,'table');
  await new Promise(r=>setTimeout(r,5));
  const kept=store.get(key).data.snapshots[0].analysis;
  assert.equal(kept?.supported,true,'kept with the decision');
  const sent=helper.sent.length;
  const review=await ctx.solveAtlasDecision(rec,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},record:store.get(key).data,snapshotIndex:0,options:{},hud:true});
  assert.deepEqual(review,kept);assert.equal(helper.sent.length,sent,'not solved again');
  // A decision that already has advice keeps it.
  await ctx.solveAtlasDecision(rec,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state:live100(),options:{betSizes:'50%'},table});
  await new Promise(r=>setTimeout(r,5));
  assert.deepEqual(store.get(key).data.snapshots[0].analysis,kept);
});
function live100(){return live(100);}

test('the Simple guide while the solver works: heads-up after the flop only, labelled, and never kept',async()=>{
  const helper=fakeHelper('1.3.0'),ctx=service(helper),{store,key,rec}=archive(decision(100));
  const interim=await ctx.solveAtlasDecision(rec,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state:live(100),options:{},table,interim:true});
  assert.equal(interim.supported,true);assert.equal(interim.interim,true);assert.equal(interim.method,'simple');
  await new Promise(r=>setTimeout(r,5));
  assert.equal(store.get(key).data.snapshots[0].analysis,undefined);assert.equal(helper.sent.length,0);
  const preflop=await ctx.solveAtlasDecision(rec,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state:{...live(100),board:[]},options:{},table,interim:true});
  assert.equal(preflop.supported,false);
});

test('a street the helper is solving ahead is finished and read at the closest size, not thrown away',async()=>{
  // A helper whose closest-size answers exist only once the street solved ahead has finished.
  const h={sent:[],held:true,queue:[],ready:false};const on={msg:[]};
  const answer=m=>m.type==='presolve'?(h.ready=true,{ok:true,result:{presolved:true}}):m.nearest?(h.ready?{ok:true,result:{choices:[{kind:'call',amount:0,frequency:1,ev:0}],converged:true,iterations:90,input:m.input,near:[{step:0,real:3700,tree:3300}]}}:{ok:false,error:'No solved street to answer from yet'}):{ok:true,result:{choices:[{kind:'check',amount:0,frequency:1,ev:0}],converged:true,iterations:12,input:m.input}};
  h.connectNative=()=>({onMessage:{addListener:f=>on.msg.push(f)},onDisconnect:{addListener(){}},disconnect(){},postMessage(m){h.sent.push(m);const reply=()=>on.msg.forEach(f=>f({...answer(m),id:m.id}));if(m.type==='presolve'&&h.held)h.queue.push(reply);else setTimeout(reply,0);}});
  h.version='1.4.0';
  const prepare=state=>({supported:true,input:{pot:state.pot,hero:1,line:[]},model:{street:'flop'}});
  const ctx=service(h,{prepare});
  const flop=['8h','9d','8s'];
  await ctx.presolveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'h1'},state:{...live(100,flop),yourTurn:false},options:{},table});
  await new Promise(r=>setTimeout(r,5));
  const first=await ask(ctx,100,{quick:true,state:live(100,flop)});
  assert.equal(first.supported,false);assert.equal(first.presolving,true);
  const waiting=ask(ctx,100,{quick:true,waitPresolve:true,state:live(100,flop)});
  await new Promise(r=>setTimeout(r,5));h.held=false;h.queue.forEach(f=>f());
  const read=await waiting;
  assert.equal(read.supported,true);assert.equal(read.quick,true);assert.equal(read.near.length,1);
  assert(!h.sent.some(m=>m.type==='solve'&&!m.nearest),'no exact solve was sent while the street was being solved ahead');
});
