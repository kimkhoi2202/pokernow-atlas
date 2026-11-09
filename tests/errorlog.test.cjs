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
test('flush saves a line at once, so a worker stopped right after keeps it',async()=>{
  const {L,store,context}=logContext();
  await L.record({level:'info',source:'atlas',message:'Atlas 1.9.1 started; failures are logged here'});
  assert.equal(store['atlas:errors'],undefined);                          // the usual save waits a moment
  await L.flush();
  assert.equal(store['atlas:errors'].length,1);assert.match(store['atlas:errors'][0].message,/1\.9\.1 started/);
  context.pending.length=0;
});

// recorder.js in a fresh context. The clock is ours, and its waits move the clock instead of sleeping.
function recorderContext({fetch,clock={t:1e12},onWait}={}){
  const ctx={AtlasHistory:require(path.join(extension,'history-core.js'))};ctx.globalThis=ctx;
  vm.runInNewContext(readFileSync(path.join(extension,'recorder.js'),'utf8'),Object.assign(ctx,{Date,setTimeout,clearTimeout,AbortController,Promise,JSON,Math,Number,String,Array,Object,Set,Map,Error,TypeError,encodeURIComponent,crypto:globalThis.crypto,TextEncoder}));
  const chrome={storage:{local:{get:async()=>({}),set:async()=>{}}},tabs:{get:async id=>({url:`https://www.pokernow.com/games/g${id}`}),sendMessage:async()=>{}},runtime:{getURL:p=>p}};
  const db={open:async()=>{},get:async()=>null,put:async()=>{},mutate:async()=>{},counts:async()=>({hands:0}),pending:async()=>[]};
  return new ctx.AtlasRecorder({db,chrome,fetch,now:()=>clock.t,wait:async ms=>{clock.t+=ms;await onWait?.(ms);}});
}
const tracker=(id,extra={})=>({origin:'https://www.pokernow.com',gameId:'g'+id,heroId:'h',handNumber:3,cursor:3,pending:[],lastPoll:0,...extra});
const ok={ok:true,status:200,json:async()=>[]},refusal={ok:false,status:429,headers:{get:()=>null}};
const handOf=url=>Number(new URL(url).searchParams.get('hand_number'));

test('PokerNow refusals back off by Retry-After, then 10, 20, 40 and 60 seconds; a success clears it',async()=>{
  const now={t:1e12},reports=[];
  const statuses=[];const fetcher=async()=>{const s=statuses.shift()||200;return s===200?ok:{ok:false,status:s,headers:{get:k=>k==='retry-after'&&s===429&&statuses.retryAfter?String(statuses.retryAfter):null}};};
  const r=recorderContext({fetch:fetcher,clock:now});r.onError=e=>reports.push(e);await r.ready;
  r.trackers[1]=tracker(1);
  const poll=async()=>{r.trackers[1].lastPoll=0;await r.poll();};
  statuses.push(429);statuses.retryAfter=7;await poll();assert.equal(r.backoff-now.t,7000);
  statuses.retryAfter=0;now.t=r.backoff;statuses.push(429);await poll();assert.equal(r.backoff-now.t,20000);   // the second refusal in a row
  now.t=r.backoff;statuses.push(429);await poll();assert.equal(r.backoff-now.t,40000);
  now.t=r.backoff;statuses.push(429);await poll();assert.equal(r.backoff-now.t,60000);
  now.t=r.backoff;statuses.push(429);await poll();assert.equal(r.backoff-now.t,60000);                    // capped
  now.t=r.backoff;await poll();assert.equal(r.limited,0);                                                   // a success clears the count
  now.t+=100000;statuses.push(503);await poll();assert.equal(r.backoff-now.t,5000);
  assert(reports.length>=6&&reports.every(e=>e.level==='warn'&&e.source==='pokernow-log'));assert.match(reports[0].message,/429.*7 s/);
  // Urgent fetches: 3 s apart for ten minutes after a refusal, and never more than five in 15 seconds.
  const t=r.trackers[1];t.lastPoll=now.t;assert.equal(r.urgentWait(t),3000);
  r.limitedAt=0;r.urgentTimes=[now.t,now.t,now.t,now.t,now.t];assert.equal(r.urgentWait(t),15000);
});
test('a refusal ends the poll: no second request to another table or to a closed tab’s hands',async()=>{
  const calls=[],reports=[];
  const r=recorderContext({fetch:async url=>{calls.push(url);return calls.length===1?refusal:ok;}});r.onError=e=>reports.push(e);await r.ready;
  r.trackers[1]=tracker(1,{pending:[1,2]});r.trackers[2]=tracker(2);
  r.closedJobs.old={...tracker(9),pending:[1,2],cursor:1,closedAt:0};
  await r.poll();
  assert.equal(calls.length,1);                                           // the refusal, and nothing after it
  assert.equal(reports.filter(e=>/429/.test(e.message)).length,1);
  assert.equal(r.limited,1);                                              // a 10-second wait, not 20
});
test('one poll spaces its requests 0.6 s apart instead of firing them together',async()=>{
  const now={t:1e12},times=[];
  const r=recorderContext({clock:now,fetch:async url=>{times.push([handOf(url),now.t]);return ok;}});await r.ready;
  r.trackers[1]=tracker(1,{handNumber:5,cursor:5,pending:[2,3,4]});
  await r.poll();
  assert.deepEqual(times.map(([n])=>n),[5,2,3,4]);                        // the current hand first, then the backlog
  for(let i=1;i<times.length;i++)assert(times[i][1]-times[i-1][1]>=600,`request ${i} came ${times[i][1]-times[i-1][1]} ms after the one before`);
});
test('a poll catching up on earlier hands gives way when your turn starts',async()=>{
  const now={t:1e12},hands=[];let r,once=false;
  r=recorderContext({clock:now,fetch:async url=>{hands.push(handOf(url));return ok;},onWait:async()=>{if(!once){once=true;await r.poll({urgent:true});}}});await r.ready;
  r.trackers[1]=tracker(1,{handNumber:5,cursor:5,pending:[2,3,4]});
  await r.poll();
  clearTimeout(r.urgentTimer);
  assert.deepEqual(hands,[5]);                                            // the backlog waits for the next poll
  assert.equal(r.urgentWanted,true);
  r.trackers[1].lastPoll=0;await r.poll({urgent:true});                  // your turn's fetch, then the flag clears
  assert.deepEqual(hands,[5,5]);assert.equal(r.urgentWanted,false);
});
test('your turn’s poll fetches only the current hand, never a closed tab’s',async()=>{
  const asked=[];const r=recorderContext({fetch:async url=>{asked.push(new URL(url).pathname.split('/')[3]+' #'+handOf(url));return ok;}});await r.ready;
  r.trackers[1]=tracker(1,{handNumber:5,cursor:5,pending:[2]});r.closedJobs.old={...tracker(9),pending:[1,2],cursor:1,closedAt:0};
  await r.poll({urgent:true});
  assert.deepEqual(asked,['g1 #5']);
  r.trackers[1].lastPoll=0;await r.poll();                               // a regular poll then copies the rest
  assert(asked.includes('g9 #1'),asked);
});
test('the speed log keeps one line per decision apart from the errors, and copies it to atlas.log',async()=>{
  const {L,store,context,now}=logContext();
  const sent=[];L.setMirror(async lines=>{sent.push(...lines);return true;});
  await L.speed({hand:12,street:'Preflop',firstMs:612,exactMs:612,turnMs:4100,method:'Chart',fromTable:true});
  now.t+=5000;await L.speed({hand:13,street:'Flop',firstMs:280,exactMs:4210,turnMs:9000,method:'Complex',where:'Mac helper',fromTable:true});
  await L.speed({hand:14,street:'Turn',firstMs:null,exactMs:null,turnMs:9800,waited:'Catching up with the hand log',hidden:true});
  assert.equal(await L.speed({street:'River',turnMs:100}),null);                 // no hand number: not a decision
  assert.deepEqual(JSON.parse(JSON.stringify(store['atlas:speed'].map(e=>[e.hand,e.street,e.firstMs,e.exactMs]))),[[12,'Preflop',612,612],[13,'Flop',280,4210],[14,'Turn',null,null]]);
  assert.equal((await L.entries()).length,0);                                   // the error log stays as it was
  context.pending.splice(0).forEach(f=>f());await new Promise(r=>setImmediate(r));
  assert.deepEqual(JSON.parse(JSON.stringify(sent.map(e=>`${e.level} ${e.source}: ${e.message}`))),[
    'info speed: Preflop, hand #12: play in 0.6 s (Chart, from the table)',
    'info speed: Flop, hand #13: first play in 0.3 s (closest size), exact in 4.2 s (Complex, Mac helper, from the table)',
    'info speed: Turn, hand #14: no play in 9.8 s, until your turn ended (Catching up with the hand log)']);
  for(let i=0;i<320;i++)await L.speed({hand:i,street:'River',firstMs:10,exactMs:10,turnMs:2000});
  assert.equal(store['atlas:speed'].length,300);
  assert.equal(L.speedLine({hand:5,street:'River',firstMs:900,exactMs:900,turnMs:3000,method:'Complex',where:'this browser',fromTable:false,hidden:true}),'River, hand #5: play in 0.9 s (Complex, this browser, from PokerNow’s log, tab in the background)');
});
test('a speed line says when Atlas read your turn and whether the table was still being drawn',async()=>{
  const {L,store}=logContext();
  const e=await L.speed({hand:20,street:'Preflop',firstMs:830,exactMs:830,turnMs:4000,seenMs:160,changes:2,settledMs:420,method:'Chart',fromTable:true});
  assert.deepEqual([e.seenMs,e.changes,e.settledMs,e.movedMs],[160,2,420,null]);
  assert.equal(L.speedLine(e),'Preflop, hand #20: play in 0.8 s (Chart, from the table; seen at 0.2 s, the table changed twice until 0.4 s)');
  // A change after the play was up: the half-second wait was too short for this one.
  assert.equal(L.speedLine({hand:21,street:'Flop',firstMs:700,exactMs:700,turnMs:1600,seenMs:170,changes:0,movedMs:1600,method:'Simple',fromTable:true}),'Flop, hand #21: play in 0.7 s, then the table changed at 1.6 s (Simple, from the table; seen at 0.2 s)');
  assert.equal(L.speedLine({hand:22,street:'Turn',firstMs:null,exactMs:null,turnMs:2000,seenMs:140,changes:1,settledMs:300,waited:'Catching up with the hand log'}),'Turn, hand #22: no play in 2.0 s, until your turn ended (Catching up with the hand log; seen at 0.1 s, the table changed once until 0.3 s)');
  // Odd values from a page are cleaned: no negative times or runaway counts.
  const odd=await L.speed({hand:23,street:'River',firstMs:10,exactMs:10,turnMs:100,seenMs:-5,changes:1e6,settledMs:'x'});
  assert.deepEqual([odd.seenMs,odd.changes,odd.settledMs],[null,99,null]);
  assert.equal(store['atlas:speed'].length,2);
  // The Simple guide shown while the solver worked, then the solver's play; or only the guide before you acted.
  const guide=await L.speed({hand:24,street:'Flop',firstMs:1150,firstWas:'Simple guide',exactMs:7900,turnMs:9000,seenMs:200,method:'Complex',where:'Mac helper',fromTable:true});
  assert.equal(L.speedLine(guide),'Flop, hand #24: first play in 1.1 s (Simple guide), exact in 7.9 s (Complex, Mac helper, from the table; seen at 0.2 s)');
  // A street that began with more players, solved as if only the two left had played it.
  assert.equal(L.speedLine({...guide,replayed:true}),'Flop, hand #24: first play in 1.1 s (Simple guide), exact in 7.9 s (Complex, as if heads-up, Mac helper, from the table; seen at 0.2 s)');
  assert.equal(L.speedLine({...guide,exactMs:null,method:'Simple',where:''}),'Flop, hand #24: Simple guide in 1.1 s, no exact play before your turn ended (Simple, from the table; seen at 0.2 s)');
  assert.equal((await L.speed({hand:25,street:'Flop',firstMs:1,firstWas:'<b>x</b>',turnMs:2})).firstWas,'');
  // Only a real true marks a replayed street.
  assert.equal((await L.speed({hand:27,street:'Flop',firstMs:1,turnMs:2,method:'Complex',replayed:true})).replayed,true);
  assert.equal((await L.speed({hand:28,street:'Flop',firstMs:1,turnMs:2,method:'Complex',replayed:'yes'})).replayed,false);
  // No play: what Atlas was doing when your turn ended.
  assert.equal(L.speedLine({hand:26,street:'Flop',firstMs:null,exactMs:null,turnMs:6200,seenMs:200,waited:'still working it out'}),'Flop, hand #26: no play in 6.2 s, until your turn ended (still working it out; seen at 0.2 s)');
});
