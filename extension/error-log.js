/* Atlas's error log: every failure Atlas meets in the background worker, on the table and in the journal.
 * - Kept in this browser (chrome.storage.local 'atlas:errors', newest last, at most 400 lines). A message that repeats
 *   within ten minutes is counted on its line instead of filling the log.
 * - Copied to the Mac helper's log folder when a helper that supports it (1.2.0 or later) is installed:
 *   ~/Library/Logs/Atlas Helper/atlas.log, readable in Console.app.
 * - Cards are removed from every message and nothing is uploaded; the log never leaves this Mac.
 * Separate from hands, notes and the upload queue, so clearing it never touches them. */
(function(root){
  'use strict';
  const KEY='atlas:errors',SENT='atlas:errors-sent',MAX=400,REPEAT=10*60*1000;
  // A card is a rank and a suit standing alone ("Ah", "10h", "A♥"); suit symbols on their own go too.
  const CARD=/(?<![A-Za-z0-9])(?:10|[2-9TJQKA])[cdhs♣♦♥♠](?![A-Za-z0-9])|[♣♦♥♠]/g;
  const clean=(t,n=600)=>String(t??'').replace(/[\u0000-\u001f]+/g,' ').replace(CARD,'··').replace(/\s+/g,' ').trim().slice(0,n);
  const LEVELS=['error','warn','info'];
  let list=null,loading=null,saveTimer=0,sendTimer=0,mirror=null,sentAt=0;
  const store=()=>root.chrome?.storage?.local;
  function load(){
    if(list)return Promise.resolve(list);
    loading??=Promise.resolve(store()?.get([KEY,SENT])).then(r=>{list=Array.isArray(r?.[KEY])?r[KEY]:[];sentAt=Number(r?.[SENT])||0;return list;}).catch(()=>list=[]);
    return loading;
  }
  function save(){clearTimeout(saveTimer);saveTimer=setTimeout(()=>{Promise.resolve(store()?.set({[KEY]:list,[SENT]:sentAt})).catch(()=>{});},400);}
  /* level: error | warn | info. source: where it happened (solver, pokernow-log, cloud, table, journal…). */
  async function record({level='error',source='background',message='',detail=''}={}){
    const entry={level:LEVELS.includes(level)?level:'error',source:clean(source,40)||'background',message:clean(message),detail:clean(detail,300)};
    if(!entry.message)return null;
    await load();
    const now=Date.now(),version=root.chrome?.runtime?.getManifest?.().version||'';
    const same=list.findLast?.(e=>e.source===entry.source&&e.message===entry.message&&now-e.lastAt<REPEAT);
    if(same){same.count++;same.lastAt=now;if(entry.detail)same.detail=entry.detail;}
    else{list.push({...entry,at:now,lastAt:now,count:1,version});if(list.length>MAX)list.splice(0,list.length-MAX);}
    save();queueSend();
    return same||list.at(-1);
  }
  // Lines not yet copied to the helper's file go in one batch a few seconds after the last error. A worker that
  // stops before then sends them the next time it starts.
  function queueSend(delay=3000){clearTimeout(sendTimer);if(mirror)sendTimer=setTimeout(()=>send().catch(()=>{}),delay);}
  async function send(){
    if(!mirror)return;await load();
    const fresh=list.filter(e=>e.lastAt>sentAt);if(!fresh.length)return;
    const ok=await mirror(fresh.map(({at,lastAt,level,source,message,detail,count,version})=>({at,lastAt,level,source,message,detail,count,version})));
    if(ok){sentAt=Math.max(...fresh.map(e=>e.lastAt));save();}
  }
  async function entries(){await load();return list.slice();}
  async function clear(){await load();list.length=0;sentAt=Date.now();clearTimeout(saveTimer);await Promise.resolve(store()?.set({[KEY]:[],[SENT]:sentAt})).catch(()=>{});}
  // mirror(entries) resolves true once the helper has written them; solver-service sets it when the helper can.
  function setMirror(fn){mirror=fn;if(fn)queueSend(500);}
  // Saves at once instead of after the short delay, for a line that must survive the worker stopping right after.
  async function flush(){await load();clearTimeout(saveTimer);await Promise.resolve(store()?.set({[KEY]:list,[SENT]:sentAt})).catch(()=>{});}
  /* The speed log: for each decision you faced, how long Atlas took to show its play, from the first frame that showed
     your turn. Kept apart from the errors ('atlas:speed', the last 300, for the journal's Settings) and copied to
     atlas.log next to them, one info line each. */
  const SPEED='atlas:speed',SPEED_MAX=300;
  let speedList=null,speedLoading=null,speedTimer=0;const speedOut=[];
  const loadSpeed=()=>speedList?Promise.resolve(speedList):speedLoading??=Promise.resolve(store()?.get(SPEED)).then(r=>speedList=Array.isArray(r?.[SPEED])?r[SPEED]:[]).catch(()=>speedList=[]);
  const sec=ms=>(ms/1000).toFixed(1)+' s';
  // Times count from PokerNow marking your seat. "seen at" is when Atlas had read the page; table changes before a play
  // was up mean the table was still being drawn, and one after it means Atlas's half-second wait was too short.
  function speedLine(e){
    const how=[e.method,e.replayed?'as if heads-up':'',e.where,e.fromTable?'from the table':'from PokerNow’s log',e.hidden?'tab in the background':''].filter(Boolean).join(', '),at=`${e.street}, hand #${e.hand}`;
    const n=e.changes||0,table=[Number.isFinite(e.seenMs)?`seen at ${sec(e.seenMs)}`:'',n&&Number.isFinite(e.settledMs)?`the table changed ${n===1?'once':n===2?'twice':n+' times'} until ${sec(e.settledMs)}`:''].filter(Boolean).join(', ');
    const moved=Number.isFinite(e.movedMs)?`, then the table changed at ${sec(e.movedMs)}`:'';
    if(e.firstMs===null)return `${at}: no play in ${sec(e.turnMs)}, until your turn ended${e.waited||table?` (${[e.waited,table].filter(Boolean).join('; ')})`:''}`;
    // A first play that stood in for the exact one: the closest solved size, or the Simple guide while the solver worked.
    const first=e.firstWas||'closest size';
    if(e.exactMs!==null&&e.exactMs-e.firstMs>=100)return `${at}: first play in ${sec(e.firstMs)} (${first}), exact in ${sec(e.exactMs)}${moved} (${how}${table?'; '+table:''})`;
    if(e.exactMs===null&&e.firstWas)return `${at}: ${e.firstWas==='Simple guide'?'Simple guide':'closest-size play'} in ${sec(e.firstMs)}, no exact play before your turn ended${moved} (${how}${table?'; '+table:''})`;
    return `${at}: play in ${sec(e.firstMs)}${moved} (${how}${table?'; '+table:''})`;
  }
  async function speed(raw={}){
    const ms=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0?Math.round(Number(v)):null;
    const e={at:Date.now(),hand:ms(raw.hand),street:clean(raw.street,12),firstMs:ms(raw.firstMs),firstWas:['closest size','Simple guide'].includes(raw.firstWas)?raw.firstWas:'',exactMs:ms(raw.exactMs),turnMs:ms(raw.turnMs),seenMs:ms(raw.seenMs),changes:Math.min(99,ms(raw.changes)??0),settledMs:ms(raw.settledMs),movedMs:ms(raw.movedMs),method:clean(raw.method,20),replayed:raw.replayed===true,where:clean(raw.where,30),fromTable:raw.fromTable===true,hidden:raw.hidden===true,waited:clean(raw.waited,120),version:root.chrome?.runtime?.getManifest?.().version||''};
    if(!e.street||e.turnMs===null||e.hand===null)return null;
    await loadSpeed();
    speedList.push(e);if(speedList.length>SPEED_MAX)speedList.splice(0,speedList.length-SPEED_MAX);
    Promise.resolve(store()?.set({[SPEED]:speedList})).catch(()=>{});
    if(mirror){
      speedOut.push({at:e.at,lastAt:e.at,level:'info',source:'speed',message:speedLine(e),detail:'',count:1,version:e.version});
      clearTimeout(speedTimer);speedTimer=setTimeout(()=>{const out=speedOut.splice(0);if(out.length&&mirror)Promise.resolve(mirror(out)).catch(()=>{});},4000);
    }
    return e;
  }
  root.AtlasLog={record,entries,clear,setMirror,clean,send,flush,speed,speedLine};
})(globalThis);
