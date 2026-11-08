let creatingSolverHost;
/* ---------- Mac helper (native messaging) ----------
   The helper runs the same solver core natively on many cores. Without it, the browser solver handles
   the turn and river only. Sizes are what the helper finishes live on recorded hands (see FLOP_TREE). */
const HELPER='com.pokernowatlas.helper';
// Every failure goes to Atlas's error log; the unit tests run this file without it.
const logError=entry=>{try{globalThis.AtlasLog?.record(entry);}catch{}};
// Atlas's official menu: four bet sizes (a third, three quarters and one and a quarter of the pot, all-in).
// Without a strong helper the turn keeps the older two-size tree, the largest the browser can finish.
// The opponent's real bets always enter the tree exactly.
const OFFICIAL_SIZES=['33%, 75%, 125%, a','2.5x, a'],LEGACY_SIZES=['50%, a','2.5x'];
// A flop solve builds the turn and river too, so it uses a smaller menu: two sizes on the flop (a third and three
// quarters of the pot) with all-in raises, then three quarters of the pot and all-in on the turn and river. Helpers
// before 1.2.0 cannot take a separate menu for the later streets, and two sizes on every street do not finish live,
// so they keep the earlier one-size flop.
const FLOP_TREE={betSizes:'33%, 75%',raiseSizes:'a',streets:{turn:['75%','a'],river:['75%','a']}},FLOP_TREE_OLD={betSizes:'50%',raiseSizes:'a'};
let helperInfo=null,helperProblem='',helperCheckedAt=0,helperJob=null;
const atLeast=(v,min)=>{const a=String(v||'0').split('.').map(Number),b=String(min).split('.').map(Number);for(let i=0;i<3;i++)if((a[i]||0)!==(b[i]||0))return (a[i]||0)>(b[i]||0);return true;};
async function helperStatus(){
  if(!chrome.runtime?.sendNativeMessage)return null;
  if(Date.now()-helperCheckedAt<30000)return helperInfo;
  helperCheckedAt=Date.now();const before=helperProblem;
  try{const reply=await chrome.runtime.sendNativeMessage(HELPER,{type:'ping'});helperInfo=reply?.ok?reply.result:null;helperProblem=helperInfo?'':'The Mac helper did not answer.';}
  catch(error){
    helperInfo=null;
    // Chrome says "not found" when no helper is installed, and "forbidden" when it is installed for another copy of Atlas.
    helperProblem=/not found/i.test(error.message)?'':/forbidden/i.test(error.message)?'The Mac helper is installed but not linked to this copy of Atlas. Run helper/install.sh again (needed after moving the Atlas folder).':error.message;
  }
  if(helperProblem&&helperProblem!==before)logError({level:'warn',source:'helper',message:helperProblem});
  if(helperLogs())globalThis.AtlasLog?.setMirror(mirrorLog);
  return helperInfo;
}
// Helpers from 1.2.0 also keep Atlas's error log on disk: ~/Library/Logs/Atlas Helper/atlas.log.
const helperLogs=()=>!!helperInfo&&atLeast(helperInfo.version,'1.2.0');
async function mirrorLog(entries){
  if(!helperLogs())return false;
  try{const reply=await chrome.runtime.sendNativeMessage(HELPER,{type:'log',entries});return !!reply?.ok;}catch{return false;}
}
// Flop strategies and the four-size turn need a helper with about 8 threads to finish live; smaller Macs use the
// two-size turn and the Simple guide on the flop. The river is small enough for four sizes everywhere.
const strongHelper=h=>!!h&&h.threads>=8;
/* Helpers from 1.3.0 keep one connection open for live play (helper/src/main.rs): the street just solved stays in
   memory, so a later decision on it whose line is in the tree is answered at once, and a street can be solved before
   your turn (presolve). A request for another spot replaces the running solve inside the helper. A connection with
   nothing asked of it for a minute is closed, which ends the helper and frees what it kept. Background work (the
   journal, the card's review of past decisions) keeps one connection per solve, as with older helpers. */
const sessionHelper=h=>!!h&&atLeast(h.version,'1.3.0');
// Helpers from 1.4.0 also answer at once from the street already solved, reading a size it does not have as its
// closest one (path_near in solver/src/core.rs), while the exact size is solved.
const quickHelper=h=>!!h&&atLeast(h.version,'1.4.0');
let session=null;
function closeSession(s,error){
  clearTimeout(s.idle);if(session===s)session=null;
  for(const p of s.pending.values()){clearTimeout(p.timer);p.reject(error);}
  s.pending.clear();try{s.port.disconnect();}catch{}
}
function openSession(){
  const s={port:chrome.runtime.connectNative(HELPER),pending:new Map(),next:1,idle:0};
  s.port.onMessage.addListener(m=>{
    if(m.progress)return;
    const p=s.pending.get(m.id);if(!p)return;
    s.pending.delete(m.id);clearTimeout(p.timer);idle(s);
    if(m.ok)p.resolve(m.result);else p.reject(Object.assign(new Error(m.error||'Mac helper failed'),Array.isArray(m.locks)?{locks:m.locks}:{}));
  });
  s.port.onDisconnect.addListener(()=>{helperCheckedAt=0;closeSession(s,new Error(chrome.runtime.lastError?.message||'Mac helper stopped'));});
  return s;
}
function idle(s){clearTimeout(s.idle);s.idle=setTimeout(()=>{if(!s.pending.size)closeSession(s,new Error('Mac helper closed'));},60000);}
function ask(type,input,timeMs,extra={}){
  const s=session||=openSession(),id=s.next++;
  return new Promise((resolve,reject)=>{
    // The helper stops itself at its time budget; this only catches a helper that hangs.
    const timer=setTimeout(()=>{s.pending.delete(id);reject(new Error('The Mac helper did not answer in time'));closeSession(s,new Error('The Mac helper did not answer in time'));},timeMs+15000);
    s.pending.set(id,{resolve,reject,timer,type});idle(s);
    try{s.port.postMessage({type,id,input,timeMs,...extra});}catch(error){s.pending.delete(id);clearTimeout(timer);reject(error);}
  });
}
// Live work is your spot and the street being solved ahead of it; past decisions wait for both.
const pending=type=>[...(session?.pending.values()||[])].some(p=>p.type===type);
const liveBusy=()=>!!(helperJob&&!helperJob.background)||pending('solve')||pending('presolve');
function helperSolve(input,timeMs,{background=false,live=false}={}){
  // Your live spot always comes first: a past decision (the HUD's review, the journal) never takes the helper from it,
  // and a live spot takes the helper from a past one, which is checked again later.
  if(background&&liveBusy())return Promise.reject(new Error('Waiting for the solver: your current spot comes first'));
  if(!background&&helperJob?.background)helperJob.cancel(new Error('Waiting for the solver: your current spot comes first'));
  if(live)return ask('solve',input,timeMs);
  // A newer spot replaces the running solve. Disconnecting closes the helper's input and it exits; Chrome does not
  // report our own disconnect back to us, so the replaced request is settled here instead of waiting forever.
  helperJob?.cancel(new Error('Waiting for the solver: another spot took the Mac helper'));
  return new Promise((resolve,reject)=>{
    const port=chrome.runtime.connectNative(HELPER);let done=false;
    const settle=fn=>{if(done)return;done=true;clearTimeout(guard);if(helperJob?.port===port)helperJob=null;fn();};
    const guard=setTimeout(()=>{try{port.disconnect();}catch{}settle(()=>reject(new Error('The Mac helper did not answer in time')));},timeMs+15000);
    helperJob={port,background,cancel:error=>{try{port.disconnect();}catch{}settle(()=>reject(error));}};
    port.onMessage.addListener(m=>{if(m.progress)return;try{port.disconnect();}catch{}settle(()=>m.ok?resolve(m.result):reject(Object.assign(new Error(m.error||'Mac helper failed'),Array.isArray(m.locks)?{locks:m.locks}:{})));});
    port.onDisconnect.addListener(()=>{helperCheckedAt=0;settle(()=>reject(new Error(chrome.runtime.lastError?.message||'Mac helper stopped')));});
    port.postMessage({type:'solve',input,timeMs});
  });
}
const liveBudget=prepared=>prepared.model.street==='flop'?30000:25000;
// A provisional spot rechecked once the real log arrives usually has the same inputs, so its solve is reused.
const solved=new Map();
/* A line that leaves the solved strategy (a size or raise it never uses, or a step your hand alone would not take)
   leaves you with no reach at your decision. The solver then says which step to hold as played, and the spot is
   solved again with it, at most three times (core.rs, locks_needed); the strategy says what was assumed. */
async function runHeld(prepared,opts){
  for(let round=0;;round++){
    try{return await runAtlasSolver(prepared,opts);}
    catch(error){if(!error.locks?.length||round>=2)throw error;prepared={...prepared,input:{...prepared.input,locks:error.locks}};}
  }
}
async function runAtlasSolver(prepared,{helper=null,review=false,hud=false}={}){
  if(!prepared.supported)return prepared;
  // The card's review of a decision you made before Atlas finished keeps the live budget, so the live answer serves it.
  const key=JSON.stringify([prepared.input,!!helper,review&&!hud]);
  if(solved.has(key))return {...solved.get(key),model:prepared.model,solvedAt:Date.now()};
  const result=await solveOnce(prepared,{helper,review,hud});
  if(result.supported){solved.set(key,result);if(solved.size>30)solved.delete(solved.keys().next().value);}
  return result;
}
/* The browser runs one solve at a time; later requests wait their turn instead of failing. Live spots go before
 * background work (the journal and the card's review of past decisions); a background solve already running
 * finishes first. */
const browserJobs={live:[],background:[]};let browserBusy=false;
function browserTurn(run,background){
  return new Promise((resolve,reject)=>{(background?browserJobs.background:browserJobs.live).push({run,resolve,reject});browserNext();});
}
async function browserNext(){
  if(browserBusy)return;
  const job=browserJobs.live.shift()||browserJobs.background.shift();if(!job)return;
  browserBusy=true;
  try{job.resolve(await job.run());}catch(error){job.reject(error);}
  finally{browserBusy=false;browserNext();}
}
async function solveOnce(prepared,{helper,review,hud}){
  if(helper){
    // The journal may take two minutes over a past decision; the HUD's review keeps the live budget.
    const result=await helperSolve(prepared.input,review&&!hud?120000:liveBudget(prepared),{background:review,live:!review&&sessionHelper(helper)});
    return {...result,supported:true,model:prepared.model,solvedAt:Date.now()};
  }
  const run=async()=>{
    const url=chrome.runtime.getURL('solver-host.html');
    if(!(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[url]})).length){
      if(!creatingSolverHost)creatingSolverHost=chrome.offscreen.createDocument({url:'solver-host.html',reasons:['WORKERS'],justification:'Compute local Hold’em equilibrium strategies without blocking the poker table.'}).finally(()=>creatingSolverHost=null);
      await creatingSolverHost;
    }
    const response=await chrome.runtime.sendMessage({type:'solver:run',input:prepared.input});
    if(!response?.ok)throw Object.assign(new Error(response?.error||'Solver unavailable'),Array.isArray(response?.locks)?{locks:response.locks}:{});
    return {...response.result,supported:true,model:prepared.model,solvedAt:Date.now()};
  };
  return browserTurn(run,review);
}
// Saved analyses keep everything the card and journal show, but not the raw range text the solver was given
// (thousands of characters per decision); each range keeps its combo count.
function slim(result){
  if(!Array.isArray(result?.input?.ranges))return result;
  return {...result,input:{...result.input,ranges:result.input.ranges.map(r=>`${String(r).split(',').filter(Boolean).length} combos`)}};
}
// The official menu is adapted to what can finish; sizes typed in Settings are used as they are.
function treeOptions(streets,helper,options){
  const chosen=[options.betSizes||OFFICIAL_SIZES[0],options.raiseSizes||OFFICIAL_SIZES[1]].join('|');
  const custom=chosen!==OFFICIAL_SIZES.join('|')&&chosen!==LEGACY_SIZES.join('|');
  if(custom)return {options,custom};
  if(streets===3)return {options:{...options,...(atLeast(helper?.version,'1.2.0')?FLOP_TREE:FLOP_TREE_OLD)},custom};
  const [betSizes,raiseSizes]=streets===5||strongHelper(helper)?OFFICIAL_SIZES:LEGACY_SIZES;
  return {options:{...options,betSizes,raiseSizes},custom};
}
/* A street solved before your turn (presolve in content.js), with helpers from 1.3.0: the same tree your decision
   will need, built from the table's record of the hand, so the helper can start while the other player decides.
   Nothing is saved or shown; a live solve already waiting is never displaced. */
/* Players' stats come only from earlier completed hands at this table, recorded from the same seat: never a later
   reveal or a future hand. Each table's hands are read once and kept for the worker's life; later decisions read only
   the hands finished since (the summaries say which), so a decision never reads the whole archive, which costs about
   a quarter of a second per thousand saved hands. */
const priorMemo=new Map();
async function priorStats(r,{origin,gameId,heroId,number}){
  const keep=d=>d.origin===origin&&d.gameId===gameId&&d.heroId===heroId&&d.number<number&&d.status==='complete';
  // A stand-in archive without key ranges (the tests') is read whole.
  if(!r.db.range)return PokerAtlas.stats((await r.db.all('hands')).map(row=>row.data).filter(keep).flatMap(d=>d.rawEntries||[]));
  const prefix=`${origin}|${gameId}|`,memoKey=prefix+(heroId??'');
  let memo=priorMemo.get(memoKey);if(!memo)priorMemo.set(memoKey,memo={hands:new Map(),sig:'',stats:null});
  const done=(await r.db.range('summaries',prefix)).filter(keep);
  const stale=done.filter(h=>memo.hands.get(h.key)?.endedAt!==(h.endedAt??null));
  if(stale.length){
    const rows=stale.length>12?await r.db.range('hands',prefix):await Promise.all(stale.map(h=>r.db.get('hands',h.key)));
    for(const row of rows)if(row?.data&&row.data.status==='complete')memo.hands.set(row.key,{endedAt:row.data.endedAt??null,entries:row.data.rawEntries||[]});
  }
  const use=done.filter(h=>memo.hands.has(h.key)),sig=`${use.length}|${use.reduce((t,h)=>t+(Number(h.endedAt)||0)+h.number,0)}`;
  if(memo.sig!==sig){memo.sig=sig;memo.stats=PokerAtlas.stats(use.sort((a,b)=>a.number-b.number).flatMap(h=>memo.hands.get(h.key).entries));}
  return memo.stats;
}
const presolved=new Set();
let presolveJob=null;
const streetOf=state=>`${state?.handNumber}|${(state?.board||[]).join('')}`;
async function presolveAtlasDecision(r,{source,tracker,state,options={},table}){
  if(!table||!state?.hero?.active||(state.board?.length||0)<3)return {presolved:false,reason:'No street to solve'};
  const helper=await helperStatus(),streets=state.board.length;
  if(!sessionHelper(helper)||streets===3&&!strongHelper(helper)||pending('solve'))return {presolved:false,reason:'Not now'};
  const heroId=tracker?.heroId??state.hero?.id??null;
  const current=(await r.db.get('hands',AtlasHistory.key(source.origin,source.gameId,state.handNumber,heroId)))?.data;
  const stats=await priorStats(r,{origin:source.origin,gameId:source.gameId,heroId,number:state.handNumber});
  const {entries}=liveEntries(state,current?.rawEntries||[],table);
  const prepared=AtlasDecision.prepare(state,entries,stats,treeOptions(streets,helper,options).options,{presolve:true});
  if(!prepared.supported)return {presolved:false,reason:prepared.reason};
  const key=JSON.stringify(prepared.input);if(presolved.has(key))return {presolved:true};
  presolved.add(key);if(presolved.size>20)presolved.delete(presolved.values().next().value);
  if(helperJob?.background)helperJob.cancel(new Error('Waiting for the solver: your current spot comes first'));
  // Kept while it runs: a bet the tree does not have waits for it and is read at its closest size (quick answers below),
  // instead of a new solve throwing it away.
  const job=ask('presolve',{...prepared.input,presolve:true},liveBudget(prepared)),mine={key:streetOf(state),promise:job};presolveJob=mine;
  job.catch(error=>{if(!/^Waiting for the solver|Mac helper closed/.test(error.message))logError({level:'warn',source:'helper',message:'Solving ahead: '+error.message,detail:prepared.model.street});}).finally(()=>{if(presolveJob===mine)presolveJob=null;});
  return {presolved:true};
}
/* A live answer is kept with the decision it answers (the hand's latest snapshot of that spot: street, pot and price)
   when that decision has none yet: one that came after you acted then serves the card's review between turns, which
   would otherwise solve the same spot again. */
async function keepLive(r,current,state,result){
  if(!current?.key)return;
  const id=s=>[s?.board?.length||0,s?.pot,s?.toCall].join('|'),want=id(state);
  let changed=false;
  await r.db.mutate('hands',current.key,prior=>{
    const snaps=prior?.data?.snapshots;if(!snaps?.length)return;
    if(snaps.some(s=>s?.yourTurn&&s.analysis&&id(s)===want))return;
    let i=-1;for(let k=snaps.length-1;k>=0;k--)if(snaps[k]?.yourTurn&&id(snaps[k])===want){i=k;break;}
    if(i<0)return;
    const next=snaps.slice();next[i]={...snaps[i],analysis:result};changed=true;
    return {...prior,dirty:true,version:(prior.version||0)+1,data:{...prior.data,updatedAt:Date.now(),snapshots:next}};
  });
  if(changed)r.queueFlush();
}
/* Live advice reads whichever knows more of this hand: PokerNow's log, or the table's own record of it (followed from
   the deal, table-log.js) while the log agrees with the record as far as the log goes. fill() then adds anything the
   table shows that neither has yet. Wherever the two differ, PokerNow's log decides. */
const disagreed=new Set();
function liveEntries(state,logged,table){
  const T=globalThis.AtlasTableLog,check=table&&T?T.agrees(logged,table,state.hero?.id,state.handNumber):null;
  if(check&&!check.agrees&&logged.length&&!disagreed.has(state.handNumber)){
    disagreed.add(state.handNumber);if(disagreed.size>50)disagreed.delete(disagreed.values().next().value);
    // A log further along than the record is expected (the table drawn a moment late); a real difference is worth knowing.
    if(check.conflict)logError({level:'warn',source:'table',message:`PokerNow’s log differs from Atlas’s record of the table (${check.conflict==='roster'?'the seats or stacks':'step '+(check.at+1)}) in hand #${state.handNumber}; the log is used`});
  }
  const base=check?.agrees?table:logged,filled=AtlasDecision.fill(state,base);
  return {entries:filled.entries,added:filled.added+(check?.agrees?check.ahead:0),fromTable:!!check?.agrees};
}
// quick: only the answer at once from the street the helper already solved, or nothing (content.js asks for it before
// the exact answer).
async function solveAtlasDecision(r,{source,tracker,state,options={},record,snapshotIndex,hud=false,table=null,quick=false,interim=false,waitPresolve=false}){
  await r.ready;
  // A quick answer, or the Simple guide shown while the solver works, only exists after the flop in a heads-up pot,
  // for a live spot: anything else needs no reading.
  if((quick||interim)&&(record||(state?.board?.length||0)<3||state.players.filter(p=>p.active&&!p.folded).length>2))return {supported:false,reason:'No quick answer',retryable:false};
  let frame;
  if(record){
    frame=record.snapshots?.[snapshotIndex];
    if(!frame?.yourTurn)throw new Error('Select a captured decision');
    // The card's review of a decision you made before Atlas finished: the live answer that came after you acted is
    // kept with the decision, and used as it is.
    if(hud){const point=AtlasHistory.decisionPoints(record).find(p=>p.index===snapshotIndex||p.analysisIndex===snapshotIndex),kept=point&&point.analysisIndex>=0?record.snapshots[point.analysisIndex]?.analysis:null;if(kept?.supported)return kept;}
    state={...frame,handNumber:record.number,supported:true,hero:{...frame.players.find(p=>p.id===record.heroId),id:record.heroId,cards:frame.hole,active:true}};
  }
  const heroId=tracker?.heroId??state.hero?.id??null;
  let current=record||(await r.db.get('hands',AtlasHistory.key(source.origin,source.gameId,state.handNumber,heroId)))?.data;
  // The log is behind the table and the table's record cannot cover it: ask PokerNow for this hand now rather than
  // at the next regular fetch.
  const behind=()=>{if(!frame&&!quick)r.poll?.({urgent:true})?.catch(()=>{});};
  const noQuick={supported:false,reason:'No quick answer',retryable:false};
  // A hand followed from the deal needs nothing recorded yet.
  if(!current&&table)current={origin:source.origin,gameId:source.gameId,heroId,number:state.handNumber,key:AtlasHistory.key(source.origin,source.gameId,state.handNumber,heroId),rawEntries:[]};
  if(!current){behind();return {supported:false,reason:'Waiting for the recorded hand'};}
  // Only earlier completed hands inform priors. Never use a later reveal or future hand.
  const stats=await priorStats(r,current);
  // Live advice starts from whichever comes first: the table's record of the hand, PokerNow's log, and actions the
  // table already shows that neither has yet.
  // A past decision reads PokerNow's log or, until it arrives, Atlas's own record of the table; either only up to the
  // moment of the decision (the record's lines carry when the table showed them).
  const recorded=frame&&!current.rawEntries?.length?current.tableEntries||[]:current.rawEntries||[];
  const logged=recorded.filter(e=>!frame||Math.floor(Number(e.createdAt)/100)<=frame.at);
  const {entries,added,fromTable}=frame?{entries:logged,added:0,fromTable:false}:liveEntries(state,logged,table);
  if(!fromTable&&(added||!logged.length))behind();
  // What live advice read: the table's own record of the hand, or PokerNow's log (for the speed log).
  const readFrom=frame?undefined:fromTable?'table':'log';
  const save=async result=>{
    result=slim(result);
    if(result?.supported&&added)result={...result,provisional:true};
    if(result?.supported&&!frame)result={...result,source:readFrom};
    if(result?.supported&&frame){
      await r.db.mutate('hands',current.key,prior=>{if(!prior)return prior;return {...prior,dirty:true,version:prior.version+1,data:{...prior.data,updatedAt:Date.now(),snapshots:prior.data.snapshots.map(s=>s.id===frame.id?{...s,analysis:result}:s)}};});
      r.queueFlush();
    }
    if(result?.supported&&!frame)keepLive(r,current,state,result).catch(()=>{});
    return result;
  };
  // Atlas picks the strongest method that can run: a chart preflop, the solver (Complex) for heads-up pots it can
  // finish, the multiway model for three or more players, and the Simple guide (equity against estimated ranges,
  // compared with the price) wherever those cannot run. A failure never leaves the spot without advice: it is
  // logged, and the next method down answers instead.
  const streets=state?.board?.length||0,alive=state.players.filter(p=>p.active&&!p.folded).length;
  if(quick&&(frame||streets<3||alive>2))return noQuick;
  const simple=note=>AtlasDecision.simple(state,entries,stats,{note});
  // The Simple guide at once, while the solver works on a heads-up spot; never kept as the decision's advice.
  if(interim){const s=simple('Your equity against their estimated ranges, compared with the price, while the solver works.');return s?.supported?{...slim(s),interim:true,source:readFrom}:{supported:false,reason:'No quick answer',retryable:false};}
  if(streets<3){
    const chart=AtlasPreflop.advise(state,entries,stats);
    if(chart&&!chart.supported){if(/^Waiting/.test(chart.reason))behind();return chart;}
    return save(chart||simple('No preflop chart covers this spot.'));
  }
  if(alive>2){
    const model=globalThis.AtlasMultiway?.advise(state,entries,stats);
    if(model?.supported)return save(model);
    if(model&&/^Waiting/.test(model.reason)){behind();return model;}
    if(model?.reason)logError({level:'warn',source:'multiway',message:model.reason});
    return save(simple('Three or more players: the multiway model could not run here.'));
  }
  const helper=await helperStatus();
  if(quick&&!quickHelper(helper))return noQuick;
  if(streets===3&&!strongHelper(helper))return save(simple(helper?'Flop strategies need the Mac helper with about 8 or more cores.':'Flop strategies need the Mac helper.'));
  let custom;({options,custom}=treeOptions(streets,helper,options));
  const prepared=AtlasDecision.prepare(state,entries,stats,options);
  if(quick){
    if(!prepared.supported)return noQuick;
    const nearest=async()=>({...slim(await ask('solve',prepared.input,liveBudget(prepared),{nearest:true})),supported:true,model:prepared.model,solvedAt:Date.now(),quick:true,source:readFrom});
    try{return await nearest();}
    catch{
      // The Mac helper is still solving this street ahead: say so, or (asked to wait) let it finish and read your
      // spot from it at the closest size, so the exact solve that follows does not throw that work away.
      const job=presolveJob?.key===streetOf(state)?presolveJob:null;
      if(!job)return noQuick;
      if(!waitPresolve)return {...noQuick,presolving:true};
      await job.promise.catch(()=>{});
      try{return await nearest();}catch{return noQuick;}
    }
  }
  if(!prepared.supported&&/^Waiting for the (public|board|latest|action)/.test(prepared.reason))behind();
  // A spot the solver cannot model (not merely one still waiting for the log) gets the Simple guide.
  if(!prepared.supported&&!/^Waiting|ended/i.test(prepared.reason))return save(simple('The solver cannot model this spot: '+prepared.reason));
  if(!prepared.supported)return prepared;
  try{return save(await runHeld(prepared,{helper,review:!!frame,hud}));}
  catch(error){
    if(/^Waiting for the solver/.test(error.message))return {supported:false,reason:error.message};
    // Enough to tell causes apart later, never cards: the street, the menu, and whether a range was typed in Settings.
    logError({level:/zero reach/.test(error.message)?'info':'warn',source:helper?'helper':'solver',message:/zero reach/.test(error.message)?'A line outside the solved strategy, even with its steps held; the Simple guide answered':error.message,detail:`${prepared.model.street}, bets ${prepared.input.betSizes}${options.oopRange||options.ipRange?', a range typed in Settings':''}${frame?', journal':''}`});
    // The helper failed on its own, not on a limit of the model: the browser can still solve the turn and river.
    if(helper&&streets>=4&&!/needs about|zero reach|outside the selected range|Invalid|outside tree|Duplicate/i.test(error.message)){
      try{
        const sizes=streets===5?OFFICIAL_SIZES:LEGACY_SIZES,browser=custom?prepared:AtlasDecision.prepare(state,entries,stats,{...options,betSizes:sizes[0],raiseSizes:sizes[1],streets:undefined});
        if(browser.supported)return save(await runHeld(browser,{helper:null,review:!!frame,hud}));
      }catch(again){logError({level:'warn',source:'solver',message:again.message,detail:`${prepared.model.street}, in the browser after the helper failed`});}
    }
    // A line the strategy never reaches, even with its steps held, is a limit of the model rather than a failure.
    if(/zero reach/.test(error.message))return save(simple('This line leaves the solved strategy (a size or raise it never uses), so Atlas compares your equity with the price instead.'));
    return save(simple('The solver could not finish here: '+error.message));
  }
}
