let creatingSolverHost;
async function runAtlasSolver(prepared){
  if(!prepared.supported)return prepared;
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
  // Preflop and flop trees are far over the browser budget; recommend from the turn only.
  if((state?.board?.length||0)<4)return {supported:false,reason:'Atlas recommends from the turn'};
  const current=record||(await r.db.get('hands',AtlasHistory.key(source.origin,source.gameId,state.handNumber,tracker?.heroId)))?.data;
  if(!current)return {supported:false,reason:'Waiting for the recorded hand'};
  // Only earlier completed hands inform priors. Never use a later reveal or future hand.
  const rows=(await r.db.all('hands')).filter(row=>row.data.origin===current.origin&&row.data.gameId===current.gameId&&row.data.heroId===current.heroId&&row.data.number<current.number&&row.data.status==='complete');
  const stats=PokerAtlas.stats(rows.flatMap(row=>row.data.rawEntries));
  const entries=current.rawEntries.filter(e=>!frame||Math.floor(Number(e.createdAt)/100)<=frame.at);
  const prepared=AtlasDecision.prepare(state,entries,stats,options);
  const result=await runAtlasSolver(prepared);
  if(result.supported&&frame){
    await r.db.mutate('hands',current.key,prior=>{if(!prior)return prior;return {...prior,dirty:true,version:prior.version+1,data:{...prior.data,updatedAt:Date.now(),snapshots:prior.data.snapshots.map(s=>s.id===frame.id?{...s,analysis:result}:s)}};});
    r.queueFlush();
  }
  return result;
}
