let creatingSolverHost;
/* ---------- Mac helper (native messaging) ----------
   The helper runs the same solver core natively on many cores. Without it, the browser solver handles
   the turn and river only. Sizes are what the helper finished live on recorded hands: one size from
   the flop (about 25 s on a deep flop), four on the turn and river (11 to 21 s). */
const HELPER='com.pokernowatlas.helper',DEFAULT_SIZES=['50%, a','2.5x'];
const HELPER_SIZES={flop:['50%','a'],turn:['33%, 75%, 125%, a','2.5x, a'],river:['33%, 75%, 125%, a','2.5x, a']};
let helperPort=null,helperInfo=null,helperCheckedAt=0;
async function helperStatus(){
  if(!chrome.runtime?.sendNativeMessage)return null;
  if(Date.now()-helperCheckedAt<30000)return helperInfo;
  helperCheckedAt=Date.now();
  try{const reply=await chrome.runtime.sendNativeMessage(HELPER,{type:'ping'});helperInfo=reply?.ok?reply.result:null;}catch{helperInfo=null;}
  return helperInfo;
}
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
async function runAtlasSolver(prepared,{helper=null,review=false}={}){
  if(!prepared.supported)return prepared;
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
  // Preflop has no solver. The flop needs the Mac helper; the browser recommends from the turn.
  const streets=state?.board?.length||0,helper=await helperStatus();
  if(streets<3||streets===3&&!helper)return {supported:false,reason:helper?'Atlas recommends from the flop':'Atlas recommends from the turn'};
  // Default sizes are replaced by the helper's per-street menu; sizes chosen in Settings are kept.
  if(helper&&(options.betSizes||DEFAULT_SIZES[0])===DEFAULT_SIZES[0]&&(options.raiseSizes||DEFAULT_SIZES[1])===DEFAULT_SIZES[1]){
    const [betSizes,raiseSizes]=HELPER_SIZES[['flop','turn','river'][streets-3]];options={...options,betSizes,raiseSizes};
  }
  const current=record||(await r.db.get('hands',AtlasHistory.key(source.origin,source.gameId,state.handNumber,tracker?.heroId)))?.data;
  if(!current)return {supported:false,reason:'Waiting for the recorded hand'};
  // Only earlier completed hands inform priors. Never use a later reveal or future hand.
  const rows=(await r.db.all('hands')).filter(row=>row.data.origin===current.origin&&row.data.gameId===current.gameId&&row.data.heroId===current.heroId&&row.data.number<current.number&&row.data.status==='complete');
  const stats=PokerAtlas.stats(rows.flatMap(row=>row.data.rawEntries));
  const entries=current.rawEntries.filter(e=>!frame||Math.floor(Number(e.createdAt)/100)<=frame.at);
  const prepared=AtlasDecision.prepare(state,entries,stats,options);
  const result=await runAtlasSolver(prepared,{helper,review:!!frame});
  if(result.supported&&frame){
    await r.db.mutate('hands',current.key,prior=>{if(!prior)return prior;return {...prior,dirty:true,version:prior.version+1,data:{...prior.data,updatedAt:Date.now(),snapshots:prior.data.snapshots.map(s=>s.id===frame.id?{...s,analysis:result}:s)}};});
    r.queueFlush();
  }
  return result;
}
