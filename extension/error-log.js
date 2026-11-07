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
  root.AtlasLog={record,entries,clear,setMirror,clean,send,flush};
})(globalThis);
