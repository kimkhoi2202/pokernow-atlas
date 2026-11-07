const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path'),vm=require('node:vm');
const extension=path.join(__dirname,'../extension');

// error-log.js in a fresh context with a fake chrome.storage.local; the clock is ours.
function logContext(now={t:1e12}){
  const store={},context={Date:{now:()=>now.t},setTimeout:(f)=>{context.pending.push(f);return context.pending.length;},clearTimeout(){},pending:[],Promise,JSON,Math,String,Number,Array,Object,Set,Map,
    chrome:{runtime:{getManifest:()=>({version:'1.8.0'})},storage:{local:{get:async keys=>Object.fromEntries([].concat(keys).map(k=>[k,store[k]])),set:async v=>Object.assign(store,v)}}}};
  context.globalThis=context;vm.runInNewContext(readFileSync(path.join(extension,'error-log.js'),'utf8'),context);
  return {L:context.AtlasLog,store,context,now};
}
test('the error log keeps each failure once, counts repeats, and removes cards',async()=>{
  const {L,now}=logContext();
  await L.record({level:'warn',source:'pokernow-log',message:'PokerNow log unavailable (429)'});
  now.t+=60000;await L.record({level:'warn',source:'pokernow-log',message:'PokerNow log unavailable (429)'});
  let list=await L.entries();assert.equal(list.length,1);assert.equal(list[0].count,2);assert.equal(list[0].version,'1.8.0');
  // After ten quiet minutes the same message starts a new line.
  now.t+=11*60000;await L.record({level:'warn',source:'pokernow-log',message:'PokerNow log unavailable (429)'});
  assert.equal((await L.entries()).length,2);
  await L.record({source:'solver',message:'Your hand Ah Kd on 10h 9♦ 2♠ failed',detail:'river, Qc'});
  const last=(await L.entries()).at(-1);assert.equal(last.message,'Your hand ·· ·· on ·· ·· ·· failed');assert.equal(last.detail,'river, ··');
  assert.equal(await L.record({message:''}),null);                     // nothing to say, nothing logged
  for(let i=0;i<450;i++)await L.record({source:'x',message:'m'+i});
  assert.equal((await L.entries()).length,400);
  await L.clear();assert.equal((await L.entries()).length,0);
});
test('lines go to the helper once, and wait for it when it is not there',async()=>{
  const {L,context,now}=logContext();
  const sent=[];let up=false;
  await L.record({message:'first'});
  L.setMirror(async entries=>{if(!up)return false;sent.push(...entries.map(e=>e.message+'×'+e.count));return true;});
  while(context.pending.length)await context.pending.shift()();         // the helper is down: nothing is marked sent
  up=true;now.t+=1000;await L.record({message:'second'});
  while(context.pending.length)await context.pending.shift()();
  assert.deepEqual(sent,['first×1','second×1']);
  await L.send();assert.equal(sent.length,2);                             // nothing new
  now.t+=1000;await L.record({message:'second'});await L.send();assert.deepEqual(sent.slice(2),['second×2']);
});
test('PokerNow refusals back off by Retry-After, then 10, 20, 40 and 60 seconds; a success clears it',async()=>{
  require(path.join(extension,'history-core.js'));
  const ctx={AtlasHistory:require(path.join(extension,'history-core.js'))};ctx.globalThis=ctx;
  vm.runInNewContext(readFileSync(path.join(extension,'recorder.js'),'utf8'),Object.assign(ctx,{Date,setTimeout,clearTimeout,AbortController,Promise,JSON,Math,Number,String,Array,Object,Set,Map,Error,TypeError,encodeURIComponent,crypto:globalThis.crypto,TextEncoder}));
  let clock=1e12;const reports=[];
  const statuses=[];const fetcher=async()=>{const s=statuses.shift()||200;return s===200?{ok:true,status:200,json:async()=>[]}:{ok:false,status:s,headers:{get:k=>k==='retry-after'&&s===429&&statuses.retryAfter?String(statuses.retryAfter):null}};};
  const chrome={storage:{local:{get:async()=>({}),set:async()=>{}}},tabs:{get:async()=>({url:'https://www.pokernow.com/games/g1'}),sendMessage:async()=>{}},runtime:{getURL:p=>p}};
  const db={open:async()=>{},get:async()=>null,put:async()=>{},mutate:async()=>{},counts:async()=>({hands:0}),pending:async()=>[]};
  const r=new ctx.AtlasRecorder({db,chrome,fetch:fetcher,now:()=>clock});r.onError=e=>reports.push(e);await r.ready;
  r.trackers[1]={origin:'https://www.pokernow.com',gameId:'g1',heroId:'h',handNumber:3,cursor:3,pending:[],lastPoll:0};
  const poll=async()=>{r.trackers[1].lastPoll=0;await r.poll();};
  statuses.push(429);statuses.retryAfter=7;await poll();assert.equal(r.backoff-clock,7000);
  statuses.retryAfter=0;clock=r.backoff;statuses.push(429);await poll();assert.equal(r.backoff-clock,20000);   // the second refusal in a row
  clock=r.backoff;statuses.push(429);await poll();assert.equal(r.backoff-clock,40000);
  clock=r.backoff;statuses.push(429);await poll();assert.equal(r.backoff-clock,60000);
  clock=r.backoff;statuses.push(429);await poll();assert.equal(r.backoff-clock,60000);                    // capped
  clock=r.backoff;await poll();assert.equal(r.limited,0);                                                  // a success clears the count
  clock+=100000;statuses.push(503);await poll();assert.equal(r.backoff-clock,5000);
  assert(reports.length>=6&&reports.every(e=>e.level==='warn'&&e.source==='pokernow-log'));assert.match(reports[0].message,/429.*7 s/);
  // Urgent fetches: 3 s apart for ten minutes after a refusal, and never more than five in 15 seconds.
  const t=r.trackers[1];t.lastPoll=clock;assert.equal(r.urgentWait(t),3000);
  r.limitedAt=0;r.urgentTimes=[clock,clock,clock,clock,clock];assert.equal(r.urgentWait(t),15000);
});
