let creatingSolverHost;
/* ---------- Mac helper (native messaging) ----------
   The helper runs the same solver core natively on many cores. Without it, the browser solver handles
   the turn and river only. Sizes are what the helper finished live on recorded hands: one size from
   the flop (about 25 s on a deep flop), four on the turn and river (11 to 21 s). */
const HELPER='com.pokernowatlas.helper';
// Atlas's official menu: four bet sizes (a third, three quarters and one and a quarter of the pot, all-in).
// The flop keeps one size because four do not finish live even on the helper; without a strong helper the turn
// keeps the older two-size tree, the largest the browser can finish. The opponent's real bets always enter exactly.
const OFFICIAL_SIZES=['33%, 75%, 125%, a','2.5x, a'],LEGACY_SIZES=['50%, a','2.5x'],FLOP_SIZES=['50%','a'];
let helperPort=null,helperInfo=null,helperProblem='',helperCheckedAt=0;
async function helperStatus(){
  if(!chrome.runtime?.sendNativeMessage)return null;
  if(Date.now()-helperCheckedAt<30000)return helperInfo;
  helperCheckedAt=Date.now();
  try{const reply=await chrome.runtime.sendNativeMessage(HELPER,{type:'ping'});helperInfo=reply?.ok?reply.result:null;helperProblem=helperInfo?'':'The Mac helper did not answer.';}
  catch(error){
    helperInfo=null;
    // Chrome says "not found" when no helper is installed, and "forbidden" when it is installed for another copy of Atlas.
    helperProblem=/not found/i.test(error.message)?'':/forbidden/i.test(error.message)?'The Mac helper is installed but not linked to this copy of Atlas. Run helper/install.sh again (needed after moving the Atlas folder).':error.message;
  }
  return helperInfo;
}
// Flop strategies and the four-size turn need a helper with about 8 threads to finish live; smaller Macs use the
// two-size turn and the Simple guide on the flop. The river is small enough for four sizes everywhere.
const strongHelper=h=>!!h&&h.threads>=8;
function helperSolve(input,timeMs){
  // A newer spot replaces the running solve: disconnecting closes the helper's input and it exits.
  helperPort?.disconnect();
  return new Promise((resolve,reject)=>{
    const port=chrome.runtime.connectNative(HELPER);helperPort=port;let done=false;
    const settle=fn=>{done=true;if(helperPort===port)helperPort=null;fn();};
    port.onMessage.addListener(m=>{if(m.progress)return;port.disconnect();settle(()=>m.ok?resolve(m.result):reject(new Error(m.error||'Mac helper failed')));});
    port.onDisconnect.addListener(()=>{if(!done){helperCheckedAt=0;settle(()=>reject(new Error(chrome.runtime.lastError?.message||'Mac helper stopped')));}});
    port.postMessage({type:'solve',input,timeMs});
  });
}
// A provisional spot rechecked once the real log arrives usually has the same inputs, so its solve is reused.
const solved=new Map();
async function runAtlasSolver(prepared,{helper=null,review=false}={}){
  if(!prepared.supported)return prepared;
  const key=JSON.stringify([prepared.input,!!helper,review]);
  if(solved.has(key))return {...solved.get(key),model:prepared.model,solvedAt:Date.now()};
  const result=await solveOnce(prepared,{helper,review});
  if(result.supported){solved.set(key,result);if(solved.size>30)solved.delete(solved.keys().next().value);}
  return result;
}
async function solveOnce(prepared,{helper,review}){
  if(helper){
    const result=await helperSolve(prepared.input,review?120000:prepared.model.street==='flop'?30000:25000);
    return {...result,supported:true,model:prepared.model,solvedAt:Date.now()};
  }
  const url=chrome.runtime.getURL('solver-host.html');
  if(!(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[url]})).length){
    if(!creatingSolverHost)creatingSolverHost=chrome.offscreen.createDocument({url:'solver-host.html',reasons:['WORKERS'],justification:'Compute local Hold’em equilibrium strategies without blocking the poker table.'}).finally(()=>creatingSolverHost=null);
    await creatingSolverHost;
  }
  const response=await chrome.runtime.sendMessage({type:'solver:run',input:prepared.input});
  if(!response?.ok)throw new Error(response?.error||'Solver unavailable');
  return {...response.result,supported:true,model:prepared.model,solvedAt:Date.now()};
}
async function solveAtlasDecision(r,{source,tracker,state,options={},record,snapshotIndex}){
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
    if(result?.supported&&added)result={...result,provisional:true};
    if(result?.supported&&frame){
      await r.db.mutate('hands',current.key,prior=>{if(!prior)return prior;return {...prior,dirty:true,version:prior.version+1,data:{...prior.data,updatedAt:Date.now(),snapshots:prior.data.snapshots.map(s=>s.id===frame.id?{...s,analysis:result}:s)}};});
      r.queueFlush();
    }
    return result;
  };
  // Atlas picks the strongest method that can run: a chart preflop, the solver (Complex) for heads-up pots it
  // can finish, and the Simple guide (equity against estimated ranges, compared with the price) everywhere else.
  const streets=state?.board?.length||0,alive=state.players.filter(p=>p.active&&!p.folded).length;
  const simple=note=>AtlasDecision.simple(state,entries,stats,{note});
  if(streets<3){
    const chart=AtlasPreflop.advise(state,entries);
    if(chart&&!chart.supported){if(/^Waiting/.test(chart.reason))behind();return chart;}
    return save(chart||simple('No preflop chart covers this spot.'));
  }
  if(alive>2)return save(simple('Three or more players: the solver handles heads-up pots only.'));
  const helper=await helperStatus();
  if(streets===3&&!strongHelper(helper))return save(simple(helper?'Flop strategies need the Mac helper with about 8 or more cores.':'Flop strategies need the Mac helper.'));
  // The official menu is adapted to what can finish; sizes typed in Settings are used as they are.
  const sizes=[options.betSizes||OFFICIAL_SIZES[0],options.raiseSizes||OFFICIAL_SIZES[1]].join('|');
  if(sizes===OFFICIAL_SIZES.join('|')||sizes===LEGACY_SIZES.join('|')){
    const [betSizes,raiseSizes]=streets===3?FLOP_SIZES:streets===5||strongHelper(helper)?OFFICIAL_SIZES:LEGACY_SIZES;options={...options,betSizes,raiseSizes};
  }
  const prepared=AtlasDecision.prepare(state,entries,stats,options);
  if(!prepared.supported&&/^Waiting for the (public|board|latest|action)/.test(prepared.reason))behind();
  // A spot the solver cannot model (not merely one still waiting for the log) gets the Simple guide.
  if(!prepared.supported&&!/^Waiting|ended/i.test(prepared.reason))return save(simple('The solver cannot model this spot: '+prepared.reason));
  try{return save(await runAtlasSolver(prepared,{helper,review:!!frame}));}
  catch(error){
    if(/needs about|limit|seconds|zero reach|outside the selected range|helper/i.test(error.message))return save(simple('The solver could not finish here: '+error.message));
    throw error;
  }
}
