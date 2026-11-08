// Chrome can fail to read one of these files while Atlas is being reloaded (two Reloads close together, or the folder
// changing at that moment): "importScripts … failed to load", and the background stays dead until the next Reload.
// Instead Atlas reloads itself a second later, at most three times in ten minutes. The next good start logs it.
const START_FAILURES='atlas:start-failures';let startFailed=false;
try{importScripts('error-log.js','engine.js','history-core.js','history-db.js','recorder.js','preflop-data.js','pushfold-data.js','preflop.js','decision-core.js','table-log.js','multiway.js','solver-service.js');}
catch(error){
  if(error?.name!=='NetworkError')throw error;
  startFailed=true;
  const file=String(error.message||'').match(/([\w-]+\.js)' failed to load/)?.[1]||'a file';
  chrome.storage.local.get(START_FAILURES).then(saved=>{
    const now=Date.now(),recent=(saved[START_FAILURES]||[]).filter(f=>now-f.at<600000);recent.push({at:now,file});
    return chrome.storage.local.set({[START_FAILURES]:recent}).then(()=>{if(recent.length<=3)setTimeout(()=>chrome.runtime.reload(),1000);});
  }).catch(()=>{});
}
// Every failure lands in Atlas's error log (Settings → Error log, and the Mac helper's log folder when it can).
const log=entry=>{try{globalThis.AtlasLog?.record(entry);}catch{}};
globalThis.addEventListener?.('error',e=>log({source:'background',message:e.message,detail:`${String(e.filename||'').split('/').pop()}:${e.lineno||0}`}));
globalThis.addEventListener?.('unhandledrejection',e=>log({source:'background',message:String(e.reason?.message||e.reason||'Unhandled rejection')}));
(async()=>{try{
  if(startFailed)return;
  // A start that could not read its files (above), logged now that one has worked.
  const failures=(await chrome.storage.local.get(START_FAILURES))[START_FAILURES];
  if(failures?.length){const n=failures.length;await chrome.storage.local.remove(START_FAILURES);log({level:'warn',source:'background',message:`Atlas's background could not read ${failures.at(-1).file} while starting${n>1?` (${n} times)`:''}; it reloaded itself${n>3?' three times, then waited for Reload':''}`});}
  // Once per version, a first line in the error log, so the log (and the helper's copy on disk) shows it is being
  // written. The line is saved before the version is marked as announced: a worker stopped in between (Reload
  // pressed twice) announces it again instead of never.
  const v=chrome.runtime.getManifest?.().version||'',k='atlas:errors-started',seen=(await chrome.storage.local.get(k))[k];
  if(v&&seen!==v){await globalThis.AtlasLog?.record({level:'info',source:'atlas',message:`Atlas ${v} started; failures are logged here`});await globalThis.AtlasLog?.flush?.();await chrome.storage.local.set({[k]:v});}
}catch{}})();
let recorder;
const getRecorder=()=>recorder||=Object.assign(new AtlasRecorder({db:new AtlasArchiveDB(),chrome}),{onError:log});
// The table's own record of the hand (table-log.js), as log lines; anything else is ignored.
const tableLines=list=>Array.isArray(list)&&list.length<=400&&list.every(e=>typeof e?.msg==='string'&&e.msg.length<600&&/^\d{1,20}$/.test(String(e.createdAt)))?list.map(e=>({createdAt:String(e.createdAt),msg:e.msg})):null;
function pokerSource(sender){try{const u=new URL(sender.tab?.url);return /^https:$/.test(u.protocol)&&/^(www\.)?pokernow\.(com|club)$/.test(u.hostname)&&u.pathname.match(/^\/games\/([\w-]+)/)?{origin:u.origin,gameId:u.pathname.match(/^\/games\/([\w-]+)/)[1]}:null;}catch{return null;}}
const extensionPage=sender=>!!chrome.runtime.id&&sender.id===chrome.runtime.id&&sender.url?.startsWith(chrome.runtime.getURL(''));
async function handle(message,sender){
  const source=pokerSource(sender),own=extensionPage(sender),r=getRecorder();
  if(message.type==='atlas:solve'&&source){await r.ready;return solveAtlasDecision(r,{source,tracker:r.trackers[sender.tab.id],state:message.state,options:message.options,table:tableLines(message.table),quick:message.quick===true,interim:message.interim===true,waitPresolve:message.waitPresolve===true});}
  if(message.type==='atlas:presolve'&&source){await r.ready;return presolveAtlasDecision(r,{source,tracker:r.trackers[sender.tab.id],state:message.state,options:message.options,table:tableLines(message.table)});}
  if(message.type==='atlas:observe'&&source){const f=message.frame;if(!f||!Number.isInteger(f.handNumber)||f.handNumber<1||f.handNumber>10000000)throw new Error('Invalid hand counter');return r.observe(sender.tab.id,{...f,...source},{table:tableLines(message.table),verified:message.verified===true});}
  if(message.type==='atlas:record-log'&&source){if(!Array.isArray(message.entries))throw new Error('Invalid log');await r.ready;const t=r.trackers[sender.tab.id];return r.ingest({...source,entries:message.entries,heroId:t?.heroId||null,heroName:t?.heroName||''});}
  if(message.type==='atlas:sync-table'&&source){await r.ready;await r.poll({urgent:!!message.urgent});const t=r.trackers[sender.tab.id];const entries=[];if(t)for(const n of [Math.max(1,t.handNumber-1),t.handNumber]){const row=await r.db.get('hands',AtlasHistory.key(source.origin,source.gameId,n,t.heroId));if(row)entries.push(...row.data.rawEntries);}return {entries,status:await r.status(source.gameId)};}
  if(message.type==='atlas:history-list'&&source){await r.ready;const t=r.trackers[sender.tab.id];return {hands:(await r.db.summary(source.gameId)).filter(h=>h.origin===source.origin&&h.heroId===(t?.heroId||null)).slice(0,30),status:await r.status(source.gameId)};}
  if(message.type==='atlas:helper'&&(source||own))return {info:await helperStatus(),problem:helperProblem};
  // Your decisions at this table (the last 25 hands), oldest first, for the HUD's review between turns.
  if(message.type==='atlas:decisions'&&source){
    await r.ready;const hero=r.trackers[sender.tab.id]?.heroId||null,items=[];
    const recent=(await r.db.summary(source.gameId)).filter(h=>h.origin===source.origin&&h.heroId===hero).slice(0,25).reverse();
    for(const h of recent){const record=(await r.db.get('hands',h.key))?.data;if(record)items.push(...AtlasHistory.reviewItems(record));}
    return {decisions:items.slice(-60)};
  }
  // Finish the advice for a decision you made before Atlas had it, from what was known at that moment only.
  if(message.type==='atlas:decision-review'&&source){
    await r.ready;const key=String(message.key||'');
    if(!key.startsWith(source.origin+'|'+source.gameId+'|'))throw new Error('That hand is not from this table');
    const record=(await r.db.get('hands',key))?.data;if(!record)throw new Error('Hand not found');
    return solveAtlasDecision(r,{record,snapshotIndex:Number(message.snapshotIndex),options:message.options||{},hud:true});
  }
  if(message.type==='atlas:log'&&(source||own)){const e=message.entry||{};await globalThis.AtlasLog?.record({level:e.level,source:(source?'table':'journal')+(e.source?' · '+e.source:''),message:e.message,detail:e.detail});return true;}
  if(message.type==='atlas:speed'&&source)return !!(await globalThis.AtlasLog?.speed(message.entry||{}));
  if(message.type==='atlas:errors'&&(source||own))return {entries:await globalThis.AtlasLog?.entries()||[],helperFile:helperLogs()};
  if(message.type==='atlas:errors-clear'&&(source||own)){await globalThis.AtlasLog?.clear();return {entries:[]};}
  if(message.type==='atlas:open-review'&&(source||own)){const params=new URLSearchParams();if(message.view==='settings')params.set('view','settings');if(source)params.set('game',source.gameId);if(typeof message.hand==='string'&&message.hand.length<400&&(!source||message.hand.startsWith(source.origin+'|'+source.gameId+'|')))params.set('hand',message.hand);const query=params.toString();await chrome.tabs.create({url:chrome.runtime.getURL('review.html')+(query?'?'+query:'')});return {opened:true};}
  if(!own)throw new Error('Extension page required');
  if(message.type==='archive:solve'){const record=(await r.db.get('hands',message.key))?.data;if(!record)throw new Error('Hand not found');return solveAtlasDecision(r,{record,snapshotIndex:message.snapshotIndex,options:message.options});}
  if(message.type==='archive:list')return {hands:await r.db.summary(message.gameId||null),games:(await r.db.all('games')).map(g=>g.data),status:await r.status()};
  if(message.type==='archive:get')return (await r.db.get('hands',message.key))?.data||null;
  if(message.type==='archive:annotate')return r.annotate(message.key,message.review||{});
  if(message.type==='archive:status')return r.status();
  if(message.type==='archive:sync'){await r.flush();return r.status();}
  if(message.type==='archive:restore'){const restored=await r.restore();return {...restored,status:await r.status()};}
  if(message.type==='archive:connect')return r.configure(message.connection);
  // A PokerNow log file imported on the Settings page, into one of the archive's tables.
  if(message.type==='archive:import'){
    const g=(await r.db.get('games',String(message.game||'')))?.data;if(!g)throw new Error('Choose a table to import into');
    const entries=Array.isArray(message.entries)?AtlasHistory.safeEntries(message.entries):[];if(!entries.length)throw new Error('No supported public log entries found');
    return r.ingest({origin:g.origin,gameId:g.gameId,entries,heroId:g.heroId||null});
  }
  if(message.type==='archive:name')return r.setName(message.name);
  throw new Error('Unknown archive operation');
}
// A start that could not read its files answers nothing, so the table says Atlas's background is not running instead
// of passing on errors from code that never loaded.
if(!startFailed){
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message.type==='atlas:simulate'){
    if(!pokerSource(sender))return;
    try{respond({ok:true,result:PokerAtlas.simulate(message.input)});}catch(error){log({level:'warn',source:'equity',message:error.message});respond({ok:false,error:error.message});}return;
  }
  if(!message.type?.startsWith('atlas:')&&!message.type?.startsWith('archive:'))return;
  handle(message,sender).then(result=>respond({ok:true,result}),error=>{if(!/^(Extension page required|Unknown archive operation)$/.test(error.message))log({source:message.type,message:error.message});respond({ok:false,error:error.message});});return true;
});
chrome.action.onClicked.addListener(tab=>{
  if(tab.id&&pokerSource({tab}))chrome.tabs.sendMessage(tab.id,{type:'atlas:toggle'}).catch(()=>{});
  else chrome.tabs.create({url:chrome.runtime.getURL('review.html')});
});
chrome.tabs?.onRemoved?.addListener(id=>getRecorder().close(id).catch(()=>{}));
chrome.tabs?.onUpdated?.addListener(async(id,change)=>{if(!change.url||!recorder)return;await recorder.ready;const t=recorder.trackers[id];if(t&&!change.url.startsWith(t.origin+'/games/'+t.gameId))recorder.close(id,'left the game').catch(()=>{});});
chrome.alarms?.onAlarm?.addListener(async alarm=>{if(alarm.name==='atlas:archive'){const r=getRecorder();await r.poll();await r.flush();}});
chrome.alarms?.create('atlas:archive',{periodInMinutes:.5});
chrome.runtime.onStartup?.addListener(()=>{getRecorder().poll().then(()=>getRecorder().flush()).catch(()=>{});});
setInterval(()=>{if(recorder)recorder.poll().catch(()=>{});},7000);
}
