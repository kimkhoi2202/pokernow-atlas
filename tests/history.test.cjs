const {test}=require('node:test');
const assert=require('node:assert/strict');
require('fake-indexeddb/auto');
const H=require('../extension/history-core.js'),DB=require('../extension/history-db.js');
globalThis.AtlasHistory=H;require('../extension/recorder.js');
const realLog=require('./hand5-complete.json');
const origin='https://www.pokernow.com',gameId='test_table',heroId='yBVkcZtgdn';
const hand=()=>H.parse({origin,gameId,entries:realLog,heroId})[0];
function setup(context,overrideFetch,now=()=>Date.now(),wait){
  const state={'atlas:cloud':{endpoint:'https://frugal-mongoose-110.convex.site',deployment:'frugal-mongoose-110',token:'atlas_'+'x'.repeat(43)}},cloud=new Map();
  const chrome={storage:{local:{get:async keys=>Object.fromEntries((typeof keys==='string'?[keys]:keys).map(k=>[k,state[k]])),set:async values=>Object.assign(state,structuredClone(values))}},runtime:{getURL:p=>'chrome-extension://unit/'+p},tabs:{get:async()=>({url:origin+'/games/'+gameId}),sendMessage:async()=>{}}};
  const fallback=async(url,options)=>{if(String(url).includes('/api/games/'))return Response.json(realLog);if(String(url).endsWith('/v1/archive'))return Response.json({hands:[...cloud.values()],games:[],done:true,cursor:null});const body=JSON.parse(options.body);body.hands.forEach(h=>cloud.set(h.key,h));return Response.json({acknowledged:body.hands.map(h=>h.key),games:body.games.map(g=>g.key)});};
  const db=new DB('AtlasTest-'+crypto.randomUUID()),recorder=new AtlasRecorder({db,chrome,fetch:overrideFetch||fallback,now,...(wait?{wait}:{})});
  context.after(()=>{clearTimeout(recorder.flushTimer);clearTimeout(recorder.urgentTimer);});return {db,recorder,chrome,state,cloud,fallback};
}
test('lossless public replay, boards, returned chips and showdown cards',()=>{
  const h=hand();assert.equal(h.status,'complete');assert.equal(h.rawEntries.length,realLog.length);assert.deepEqual(h.heroCards,['Qh','5h']);assert.deepEqual(h.board,['8h','9d','8s','Jd','Ah']);assert.equal(h.net,20);assert.equal(h.pot,40);assert.deepEqual(h.actions.find(a=>a.kind==='street').board,['8h','9d','8s']);assert.equal(h.actions.at(-1).kind,'end');
});
test('record merge deduplicates entries and snapshots and preserves newer review edits',()=>{
  const h=hand(),prior={...h,review:{note:'A thoughtful note',starred:true,reviewed:true,updatedAt:200},snapshots:[{id:'one',at:100,board:[]}],updatedAt:200};
  const merged=H.merge(prior,{...h,review:{note:'stale',updatedAt:100},snapshots:[{id:'one',at:100,board:[]}],updatedAt:100});
  assert.equal(merged.rawEntries.length,h.rawEntries.length);assert.equal(merged.snapshots.length,1);assert.equal(merged.review.note,'A thoughtful note');assert.equal(merged.status,'complete');
});
test('perspectives are separate and a snapshot preserves visible hole cards before a log exists',()=>{
  const h=H.fromObservation({origin,gameId,handNumber:5,heroId,heroName:'Hero',hole:['Qh','5h'],board:['8h','9d','8s'],at:100,id:'s1',variant:"No Limit Texas Hold'em"});
  assert.deepEqual(h.heroCards,['Qh','5h']);assert.deepEqual(h.board,['8h','9d','8s']);assert.equal(h.status,'in-progress');assert.notEqual(H.key(origin,gameId,5,heroId),H.key(origin,gameId,5,'other'));
});
test('sequential card flips upgrade a one-card capture to the full hole cards',()=>{
  const one=H.fromObservation({origin,gameId,handNumber:5,heroId,heroName:'Hero',hole:['Qh'],board:[],at:100,id:'one',variant:"No Limit Texas Hold'em"});
  const two=H.fromObservation({origin,gameId,handNumber:5,heroId,heroName:'Hero',hole:['Qh','5h'],board:[],at:200,id:'two',variant:"No Limit Texas Hold'em"});
  assert.deepEqual(H.merge(one,two).heroCards,['Qh','5h']);
  const empty={...two,heroCards:[]};assert.deepEqual(H.merge(H.merge(one,two),empty).heroCards,['Qh','5h']);
});
test('hand and summary survive reopening IndexedDB; pending index tracks durable cloud work',async context=>{
  const {db,recorder}=setup(context);await recorder.save(hand());const reopened=new DB(db.name);assert.equal((await reopened.get('hands',hand().key)).data.net,20);assert.equal((await reopened.summary()).length,1);assert.equal((await reopened.pending('hands')).length,1);assert.equal((await reopened.counts()).pending,1);
});
test('offline cloud failures preserve hands and queued uploads, then a retry acknowledges them',async context=>{
  const state=setup(context,async()=>{throw new Error('offline');});await state.recorder.save(hand());await state.recorder.flush();assert.equal((await state.db.counts()).pending,1);assert.match((await state.recorder.status()).error,/offline/);state.recorder.fetch=state.fallback;await state.recorder.flush();assert.equal((await state.db.counts()).pending,0);assert.equal(state.cloud.size,1);
});
test('browser network functions keep their required global receiver',async context=>{
  let state;
  state=setup(context,function(url,options){assert.equal(this,globalThis);return state.fallback(url,options);});
  await state.recorder.save(hand());await state.recorder.flush();
  assert.equal(state.cloud.size,1);assert.equal((await state.db.counts()).pending,0);
});
test('a note edited while an upload is in flight is not cleared by an older acknowledgement',async context=>{
  const state=setup(context);let calls=0;
  state.recorder.fetch=async(url,options)=>{calls++;if(calls===1)await state.recorder.annotate(hand().key,{note:'New decision notes'});return state.fallback(url,options);};
  await state.recorder.save(hand());await state.recorder.flush();assert(calls>=2);assert.equal((await state.db.get('hands',hand().key)).data.review.note,'New decision notes');assert.equal(state.cloud.get(hand().key).review.note,'New decision notes');assert.equal((await state.db.counts()).pending,0);
});
test('closed-tab catchup excludes post-close actions and marks a partial hand interrupted',async context=>{
  const end=Math.floor(Number(realLog.find(e=>/^-- ending/.test(e.msg)).createdAt)/100),now=()=>end-1;
  const {recorder,db}=setup(context,undefined,now),poll=recorder.poll.bind(recorder);recorder.poll=async()=>{};
  await recorder.observe(7,{origin,gameId,handNumber:5,heroId,heroName:'Hero',hole:['Qh','5h'],board:['8h','9d','8s'],pot:40,toCall:0,variant:"No Limit Texas Hold'em",players:[],equity:null});recorder.trackers[7].cursor=5;
  await recorder.close(7);recorder.poll=poll;await recorder.poll();const row=await db.get('hands',H.key(origin,gameId,5,heroId));assert.equal(row.data.status,'interrupted');assert(row.data.rawEntries.every(e=>Math.floor(Number(e.createdAt)/100)<end));assert.equal(Object.keys(recorder.trackers).length,0);assert.equal(Object.keys(recorder.closedJobs).length,0);
});
test('review annotations survive a fresh database object and a cloud restore',async context=>{
  const a=setup(context);await a.recorder.save(hand());await a.recorder.annotate(hand().key,{note:'Review the sizing',starred:true,reviewed:true});await a.recorder.flush();
  const b=setup(context,a.recorder.fetch);await b.recorder.restore();const recovered=await b.db.get('hands',hand().key);assert.equal(recovered.data.review.note,'Review the sizing');assert.equal(recovered.data.review.starred,true);assert.equal(recovered.data.review.reviewed,true);assert.equal(recovered.dirty,false);
});
test('a shared archive tags uploads with the recorder name and keeps it across reconnects',async context=>{
  const state=setup(context);
  await state.recorder.save(hand());await state.recorder.flush();
  assert.equal(state.cloud.get(hand().key).recordedBy,undefined);
  assert.equal((await state.recorder.setName('  Khoi ')).name,'Khoi');
  await state.recorder.configure({...state.state['atlas:cloud'],name:undefined});assert.equal((await state.recorder.status()).name,'Khoi');
  const other=H.parse({origin,gameId,entries:realLog,heroId:'friend123'})[0];
  await state.recorder.save(other);await state.recorder.flush();
  assert.equal(state.cloud.get(other.key).recordedBy,'Khoi');
  // Each person's hand stays a separate record; private cards never merge.
  assert.notEqual(other.key,hand().key);
});
test('your turn fetches the current hand at once; the regular cadence stays every 5.5 s',async context=>{
  let clock=1_000_000;const asked=[];
  const state=setup(context,async(url,options)=>{if(String(url).includes('/api/games/')){asked.push(Number(new URL(url).searchParams.get('hand_number')));return Response.json(realLog);}return state.fallback(url,options);},()=>clock,async ms=>{clock+=ms;});  // waits between requests move the clock
  await state.recorder.observe(1,{origin,gameId,handNumber:5,heroId,heroName:'Hero'});
  await new Promise(r=>setTimeout(r,20));const first=asked.length;assert(first>=1);
  await state.recorder.poll();assert.equal(asked.length,first);                 // regular poll: too soon
  await state.recorder.poll({urgent:true});assert.equal(asked.length,first);    // urgent, but under 1.2 s: deferred, not dropped
  assert(state.recorder.urgentTimer);clearTimeout(state.recorder.urgentTimer);
  clock+=1300;await state.recorder.poll({urgent:true});assert.deepEqual(asked.slice(first),[5]);  // current hand only
  clock+=1300;await state.recorder.poll();assert.equal(asked.length,first+1);   // regular cadence still waits for 5.5 s
});
test('the table hears about a hand log only when it gained entries',async context=>{
  let clock=2_000_000;const state=setup(context,undefined,()=>clock),sent=[];
  state.chrome.tabs.sendMessage=async(id,message)=>{if(message.type==='atlas:log-update')sent.push(message.entries.length);};
  await state.recorder.observe(1,{origin,gameId,handNumber:1,heroId,heroName:'Hero'});   // hand 1: nothing to backfill
  await new Promise(r=>setTimeout(r,20));const first=sent.length;assert.equal(first,1);
  clock+=6000;await state.recorder.poll();assert.equal(sent.length,first);       // same logs again: no redraw
});
