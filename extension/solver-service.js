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
function helperSolve(input,timeMs,{background=false}={}){
  // Your live spot always comes first: a past decision (the HUD's review, the journal) never takes the helper from it,
  // and a live spot takes the helper from a past one, which is checked again later.
  if(background&&helperJob&&!helperJob.background)return Promise.reject(new Error('Waiting for the solver: your current spot comes first'));
  // A newer spot replaces the running solve. Disconnecting closes the helper's input and it exits; Chrome does not
  // report our own disconnect back to us, so the replaced request is settled here instead of waiting forever.
  helperJob?.cancel(new Error('Waiting for the solver: another spot took the Mac helper'));
  return new Promise((resolve,reject)=>{
    const port=chrome.runtime.connectNative(HELPER);let done=false;
    const settle=fn=>{if(done)return;done=true;clearTimeout(guard);if(helperJob?.port===port)helperJob=null;fn();};
    // The helper stops itself at its time budget; this only catches a helper that hangs.
    const guard=setTimeout(()=>{try{port.disconnect();}catch{}settle(()=>reject(new Error('The Mac helper did not answer in time')));},timeMs+15000);
    helperJob={port,background,cancel:error=>{try{port.disconnect();}catch{}settle(()=>reject(error));}};
    port.onMessage.addListener(m=>{if(m.progress)return;try{port.disconnect();}catch{}settle(()=>m.ok?resolve(m.result):reject(new Error(m.error||'Mac helper failed')));});
    port.onDisconnect.addListener(()=>{helperCheckedAt=0;settle(()=>reject(new Error(chrome.runtime.lastError?.message||'Mac helper stopped')));});
    port.postMessage({type:'solve',input,timeMs});
  });
}
// A provisional spot rechecked once the real log arrives usually has the same inputs, so its solve is reused.
const solved=new Map();
async function runAtlasSolver(prepared,{helper=null,review=false,hud=false}={}){
  if(!prepared.supported)return prepared;
  const key=JSON.stringify([prepared.input,!!helper,review]);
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
    const result=await helperSolve(prepared.input,review&&!hud?120000:prepared.model.street==='flop'?30000:25000,{background:review});
    return {...result,supported:true,model:prepared.model,solvedAt:Date.now()};
  }
  const run=async()=>{
    const url=chrome.runtime.getURL('solver-host.html');
    if(!(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[url]})).length){
      if(!creatingSolverHost)creatingSolverHost=chrome.offscreen.createDocument({url:'solver-host.html',reasons:['WORKERS'],justification:'Compute local Hold’em equilibrium strategies without blocking the poker table.'}).finally(()=>creatingSolverHost=null);
      await creatingSolverHost;
    }
    const response=await chrome.runtime.sendMessage({type:'solver:run',input:prepared.input});
    if(!response?.ok)throw new Error(response?.error||'Solver unavailable');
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
async function solveAtlasDecision(r,{source,tracker,state,options={},record,snapshotIndex,hud=false}){
  await r.ready;
  let frame;
  if(record){
    frame=record.snapshots?.[snapshotIndex];
    if(!frame?.yourTurn)throw new Error('Select a captured decision');
    state={...frame,handNumber:record.number,supported:true,hero:{...frame.players.find(p=>p.id===record.heroId),id:record.heroId,cards:frame.hole,active:true}};
  }
  const current=record||(await r.db.get('hands',AtlasHistory.key(source.origin,source.gameId,state.handNumber,tracker?.heroId)))?.data;
  // The log is behind the table: ask PokerNow for this hand now rather than at the next regular fetch.
  const behind=()=>{if(!frame)r.poll?.({urgent:true})?.catch(()=>{});};
  if(!current){behind();return {supported:false,reason:'Waiting for the recorded hand'};}
  // Only earlier completed hands inform priors. Never use a later reveal or future hand.
  const rows=(await r.db.all('hands')).filter(row=>row.data.origin===current.origin&&row.data.gameId===current.gameId&&row.data.heroId===current.heroId&&row.data.number<current.number&&row.data.status==='complete');
  const stats=PokerAtlas.stats(rows.flatMap(row=>row.data.rawEntries));
  // Live advice starts from whichever comes first: actions the table already shows fill the log's last gap.
  const logged=current.rawEntries.filter(e=>!frame||Math.floor(Number(e.createdAt)/100)<=frame.at);
  const {entries,added}=frame?{entries:logged,added:0}:AtlasDecision.fill(state,logged);
  if(added||!logged.length)behind();
  const save=async result=>{
    result=slim(result);
    if(result?.supported&&added)result={...result,provisional:true};
    if(result?.supported&&frame){
      await r.db.mutate('hands',current.key,prior=>{if(!prior)return prior;return {...prior,dirty:true,version:prior.version+1,data:{...prior.data,updatedAt:Date.now(),snapshots:prior.data.snapshots.map(s=>s.id===frame.id?{...s,analysis:result}:s)}};});
      r.queueFlush();
    }
    return result;
  };
  // Atlas picks the strongest method that can run: a chart preflop, the solver (Complex) for heads-up pots it can
  // finish, the multiway model for three or more players, and the Simple guide (equity against estimated ranges,
  // compared with the price) wherever those cannot run. A failure never leaves the spot without advice: it is
  // logged, and the next method down answers instead.
  const streets=state?.board?.length||0,alive=state.players.filter(p=>p.active&&!p.folded).length;
  const simple=note=>AtlasDecision.simple(state,entries,stats,{note});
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
  if(streets===3&&!strongHelper(helper))return save(simple(helper?'Flop strategies need the Mac helper with about 8 or more cores.':'Flop strategies need the Mac helper.'));
  // The official menu is adapted to what can finish; sizes typed in Settings are used as they are.
  const chosen=[options.betSizes||OFFICIAL_SIZES[0],options.raiseSizes||OFFICIAL_SIZES[1]].join('|');
  const custom=chosen!==OFFICIAL_SIZES.join('|')&&chosen!==LEGACY_SIZES.join('|');
  if(!custom){
    if(streets===3)options={...options,...(atLeast(helper?.version,'1.2.0')?FLOP_TREE:FLOP_TREE_OLD)};
    else{const [betSizes,raiseSizes]=streets===5||strongHelper(helper)?OFFICIAL_SIZES:LEGACY_SIZES;options={...options,betSizes,raiseSizes};}
  }
  const prepared=AtlasDecision.prepare(state,entries,stats,options);
  if(!prepared.supported&&/^Waiting for the (public|board|latest|action)/.test(prepared.reason))behind();
  // A spot the solver cannot model (not merely one still waiting for the log) gets the Simple guide.
  if(!prepared.supported&&!/^Waiting|ended/i.test(prepared.reason))return save(simple('The solver cannot model this spot: '+prepared.reason));
  if(!prepared.supported)return prepared;
  try{return save(await runAtlasSolver(prepared,{helper,review:!!frame,hud}));}
  catch(error){
    if(/^Waiting for the solver/.test(error.message))return {supported:false,reason:error.message};
    // Enough to tell causes apart later, never cards: the street, the menu, and whether a range was typed in Settings.
    logError({level:'warn',source:helper?'helper':'solver',message:error.message,detail:`${prepared.model.street}, bets ${prepared.input.betSizes}${options.oopRange||options.ipRange?', a range typed in Settings':''}${frame?', journal':''}`});
    // The helper failed on its own, not on a limit of the model: the browser can still solve the turn and river.
    if(helper&&streets>=4&&!/needs about|zero reach|outside the selected range|Invalid|outside tree|Duplicate/i.test(error.message)){
      try{
        const sizes=streets===5?OFFICIAL_SIZES:LEGACY_SIZES,browser=custom?prepared:AtlasDecision.prepare(state,entries,stats,{...options,betSizes:sizes[0],raiseSizes:sizes[1],streets:undefined});
        if(browser.supported)return save(await runAtlasSolver(browser,{helper:null,review:!!frame,hud}));
      }catch(again){logError({level:'warn',source:'solver',message:again.message,detail:`${prepared.model.street}, in the browser after the helper failed`});}
    }
    return save(simple('The solver could not finish here: '+error.message));
  }
}
