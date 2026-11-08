const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),path=require('node:path'),{readFileSync}=require('node:fs');
const extension=path.join(__dirname,'../extension');
const H=require('../extension/history-core.js'),T=require('../extension/table-log.js'),D=require('../extension/decision-core.js'),A=require('../extension/engine.js');

/* Atlas records each hand from the table itself (1.11): the journal and the review between turns read that record
   until PokerNow's log of the hand arrives, which then takes over unchanged; while a hand is followed from the table
   in a visible tab, PokerNow's log of it is fetched only once the hand is over. */
const HU=[{id:'h1',name:'Hero',seat:1,stack:2000},{id:'v1',name:'Vil',seat:2,stack:2000}];
// A heads-up hand, frame by frame, each frame at its own time: the button (you) raises, the big blind calls, the flop
// comes and the big blind checks; then you bet 40 and they call.
function hand(number=7,t0=1_800_000_000_000){
  const ps=HU.map(p=>({...p,bet:0,folded:false,active:true,hasCards:true}));let pot=0,board=[],acting=null,at=t0;
  const put=(id,to)=>{const p=ps.find(x=>x.id===id);p.stack-=to-p.bet;pot+=to-p.bet;p.bet=to;};
  const frame=()=>({handNumber:number,variant:"No Limit Texas Hold'em",supported:true,dealerSeat:1,bigBlind:20,smallBlind:10,board:[...board],pot,acting,at:at+=1000,players:ps.map(p=>({...p}))});
  put('h1',10);put('v1',20);acting='h1';
  const frames=[frame()];
  put('h1',50);acting='v1';frames.push(frame());
  put('v1',50);for(const p of ps)p.bet=0;board=['8h','9d','2s'];acting='v1';frames.push(frame());
  acting='h1';frames.push(frame());                                     // they checked: your turn on the flop
  put('h1',40);acting='v1';frames.push(frame());
  put('v1',40);frames.push(frame());
  return frames;
}
const record=frames=>{const j=T.start(frames[0]);for(const f of frames.slice(1))T.advance(j,f);return j;};
const logOf=(number,lines)=>{let t=179350105600000+number*1e9;return lines.map(msg=>({createdAt:String(t+=100),msg}));};
const realLog=n=>logOf(n,[`-- starting hand #${n} (id: real${n}) No Limit Texas Hold'em (dealer: "Hero @ h1") --`,'Player stacks: #1 "Hero @ h1" (2000) | #2 "Vil @ v1" (2000)','"Hero @ h1" posts a small blind of 10','"Vil @ v1" posts a big blind of 20','"Hero @ h1" raises to 50','"Vil @ v1" calls 50','Flop:  [8♥, 9♦, 2♠]','"Vil @ v1" checks','"Hero @ h1" bets 40','"Vil @ v1" calls 40']);

test('a hand reads the table’s record until PokerNow’s log arrives, which then takes over without the two mixing',()=>{
  const j=record(hand()),table=T.entries(j);
  // The record's lines carry when the table showed them (PokerNow's own format: milliseconds × 100).
  assert(table.every((e,i)=>i===0||Number(e.createdAt)>Number(table[i-1].createdAt)));
  assert.equal(Math.floor(Number(table.at(-1).createdAt)/100),1_800_000_006_000);
  const frame={origin:'o',gameId:'g',handNumber:7,heroId:'h1',heroName:'Hero',hole:['Ah','Kd'],board:['8h','9d','2s'],at:1_800_000_006_000,id:'s1',players:[]};
  const fromTable=H.fromObservation(frame,table);
  assert.equal(fromTable.source,'table');assert.equal(fromTable.status,'in-progress');
  assert.deepEqual(fromTable.actions.filter(a=>['raises to','calls','checks','bets'].includes(a.kind)).map(a=>`${a.playerId} ${a.kind} ${a.amount}`),['h1 raises to 50','v1 calls 50','v1 checks 0','h1 bets 40','v1 calls 40']);
  assert.equal(fromTable.net,null);assert(fromTable.players.every(p=>p.net===null&&p.endStack===null));   // no result before the log
  assert.deepEqual(fromTable.rawEntries,[]);
  // PokerNow's log arrives: it is what the hand reads, kept exactly as PokerNow wrote it.
  const merged=H.merge(fromTable,H.parse({origin:'o',gameId:'g',entries:realLog(7),heroId:'h1'})[0]);
  assert.equal(merged.source,'pokernow');assert.equal(merged.rawEntries.length,10);
  assert(merged.rawEntries.every(e=>!/atlas-table/.test(e.msg)));assert.equal(merged.tableEntries.length,table.length);
  // A shorter record never replaces a longer one.
  assert.equal(H.merge(merged,H.fromObservation(frame,table.slice(0,4))).tableEntries.length,table.length);
});

/* The recorder with an in-memory archive and a fake PokerNow that logs which hands are asked for. */
function recorderWith(logs){
  const stores={hands:new Map(),games:new Map()},asked=[],warnings=[];
  const db={open:async()=>{},get:async(s,k)=>stores[s].get(k)||null,put:async(s,row)=>{stores[s].set(row.key,row);},
    mutate:async(s,k,fn)=>{const next=fn(stores[s].get(k)||null);if(next)stores[s].set(k,next);return next;},counts:async()=>({hands:stores.hands.size}),pending:async()=>[],all:async s=>[...stores[s].values()]};
  const fetch=async url=>{if(String(url).includes('.private'))return {ok:false,status:404};const n=Number(new URL(url).searchParams.get('hand_number'));asked.push(n);return {ok:true,status:200,json:async()=>logs[n]||[]};};
  const chrome={storage:{local:{get:async()=>({}),set:async()=>{}}},tabs:{get:async()=>({url:'https://www.pokernow.com/games/g'}),sendMessage:async()=>{}},runtime:{getURL:p=>p}};
  const ctx={AtlasHistory:H,AtlasTableLog:T};ctx.globalThis=ctx;
  vm.runInNewContext(readFileSync(path.join(extension,'recorder.js'),'utf8'),Object.assign(ctx,{Date,setTimeout,clearTimeout,AbortController,Promise,JSON,Math,Number,String,Array,Object,Set,Map,Error,TypeError,URL,encodeURIComponent,crypto:globalThis.crypto,TextEncoder,console}));
  let clock=1e12;const r=new ctx.AtlasRecorder({db,chrome,fetch,now:()=>clock,wait:async ms=>{clock+=ms;}});r.onError=e=>warnings.push(e);
  return {r,stores,asked,warnings,tick:ms=>{clock+=ms;}};
}
const observed=(n,extra={})=>({origin:'https://www.pokernow.com',gameId:'g',handNumber:n,heroId:'h1',heroName:'Hero',hole:['Ah','Kd'],board:[],pot:30,toCall:0,yourTurn:false,players:[],...extra});

// observe() starts a poll of its own on a new hand; let it finish.
const settle=()=>new Promise(r=>setTimeout(r,30));
test('while a visible hand is followed from the table, PokerNow’s log of it waits until the hand is over',async()=>{
  const j=record(hand(7)),table=T.entries(j);
  const {r,stores,asked,warnings,tick}=recorderWith({7:realLog(7)});await r.ready;
  r.trackers[1]={origin:'https://www.pokernow.com',gameId:'g',heroId:'h1',heroName:'Hero',handNumber:7,cursor:7,pending:[],startedAt:0,lastPoll:1};
  await r.observe(1,observed(7),{table,verified:true});await settle();
  assert.equal(r.trackers[1].tableHand,7);
  const key=H.key('https://www.pokernow.com','g',7,'h1');assert.equal(stores.hands.get(key).data.tableEntries.length,table.length);
  r.trackers[1].lastPoll=0;await r.poll();
  assert.deepEqual(asked,[]);                                              // hand 7 is in progress and covered
  // The next hand is dealt: hand 7 is over, so its log is fetched once, and it agrees with the record.
  tick(10000);r.trackers[1].lastPoll=0;await r.observe(1,observed(8),{table:null,verified:false});await settle();
  assert.deepEqual(asked,[8,7]);                                           // hand 8 has no record, so it is fetched as before
  const seven=stores.hands.get(key).data;assert.equal(seven.source,'pokernow');assert.equal(warnings.filter(w=>w.source==='table').length,0);
  // A hidden tab: the record is kept but not trusted alone, so the hand's log is fetched during it again.
  tick(10000);r.trackers[1].lastPoll=0;asked.length=0;await r.observe(1,observed(9),{table,verified:false});await settle();
  assert.equal(asked[0],9);
});

test('a log that differs from the record is kept, and the difference is logged once',async()=>{
  const j=record(hand(7)),table=T.entries(j);
  const other=realLog(7).map(e=>({...e,msg:e.msg.replace('bets 40','bets 45').replace('calls 40','calls 45')}));
  const {r,warnings}=recorderWith({7:other});await r.ready;
  r.trackers[1]={origin:'https://www.pokernow.com',gameId:'g',heroId:'h1',heroName:'Hero',handNumber:7,cursor:7,pending:[],startedAt:0,lastPoll:1};
  await r.observe(1,observed(7),{table,verified:true});await settle();
  r.trackers[1].lastPoll=0;await r.observe(1,observed(8),{table:null,verified:false});await settle();
  const w=warnings.filter(x=>x.source==='table');
  assert.equal(w.length,1);assert.match(w[0].message,/differs from Atlas’s record of the table \(step 7\) in hand #7; the log is kept/);
  r.trackers[1].lastPoll=0;r.trackers[1].pending.push(7);await r.poll();
  assert.equal(warnings.filter(x=>x.source==='table').length,1);
});

test('a past decision read from the record sees only what the table had shown by then',async()=>{
  const frames=hand(7),j=record(frames),table=T.entries(j);
  // Your flop decision: the frame where the big blind has checked (4th frame); you bet and they call afterwards.
  const decision=frames[3],snapshot={id:'s',yourTurn:true,at:decision.at,hole:['Ah','Kd'],board:decision.board,pot:decision.pot,toCall:0,players:decision.players.map(p=>({...p}))};
  const saved=H.derive({key:'k',origin:'o',gameId:'g',number:7,heroId:'h1',rawEntries:[],tableEntries:table,snapshots:[snapshot],status:'in-progress'});
  let seen=null;
  const context={Date,AtlasHistory:H,PokerAtlas:A,AtlasLog:{record(){},setMirror(){}},AtlasPreflop:{advise:()=>null},chrome:{runtime:{sendNativeMessage:async()=>({ok:true,result:{threads:16,memoryGb:12,version:'1.3.0'}})}},
    AtlasDecision:{...D,prepare:(state,entries)=>{seen=entries;return {supported:false,reason:'Waiting for the solver: test'};},simple:()=>({supported:true,method:'simple'})}};
  vm.runInNewContext(readFileSync(path.join(extension,'solver-service.js'),'utf8'),context);
  await context.solveAtlasDecision({ready:Promise.resolve(),db:{all:async()=>[],mutate:async()=>{}},queueFlush(){}},{record:saved,snapshotIndex:0});
  assert(seen,'the decision was prepared from the record');
  assert.deepEqual(seen.map(e=>e.msg.replace(/^".*? @ /,'').replace(/"/,'')).slice(-2),['Flop:  [8♥, 9♦, 2♠]','v1 checks']);
  assert(!seen.some(e=>/bets 40|calls 40/.test(e.msg)));                    // nothing after the decision
});
