// Players' stats for a decision come from this table's earlier completed hands only, read once per table and kept
// (solver-service.js priorStats), instead of reading the whole archive for every decision.
require('fake-indexeddb/auto');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),path=require('node:path'),{readFileSync}=require('node:fs');
const extension=path.join(__dirname,'../extension');
const H=require('../extension/history-core.js'),A=require('../extension/engine.js');
const AtlasArchiveDB=require('../extension/history-db.js');

const lines=(n,raiser)=>{let t=179350105600000+n*1e9;return [`-- starting hand #${n} (id: s${n}) No Limit Texas Hold'em (dealer: "Hero @ h1") --`,'Player stacks: #1 "Hero @ h1" (2000) | #2 "Vil @ v1" (2000)','"Hero @ h1" posts a small blind of 10','"Vil @ v1" posts a big blind of 20',raiser==='v1'?'"Hero @ h1" calls 20':'"Hero @ h1" raises to 60',raiser==='v1'?'"Vil @ v1" raises to 80':'"Vil @ v1" folds',raiser==='v1'?'"Hero @ h1" folds':'"Hero @ h1" collected 40 from pot',`-- ending hand #${n} --`].map(msg=>({msg,createdAt:String(t+=100)}));};
const hand=(gameId,n,{heroId='h1',status='complete',raiser='h1'}={})=>({key:H.key('o',gameId,n,heroId),dirty:false,version:1,data:{key:H.key('o',gameId,n,heroId),origin:'o',gameId,number:n,heroId,status,endedAt:status==='complete'?1000+n:null,startedAt:n,rawEntries:lines(n,raiser)}});

function service(){
  const context={Date,AtlasHistory:H,PokerAtlas:A,AtlasLog:{record(){},setMirror(){}},chrome:{runtime:{}}};
  vm.runInNewContext(readFileSync(path.join(extension,'solver-service.js'),'utf8'),context);
  return context;
}
test('stats come from this table’s earlier completed hands from your seat, never the rest of the archive',async()=>{
  const db=new AtlasArchiveDB('prior-stats-'+Math.random());
  for(let n=1;n<=6;n++)await db.put('hands',hand('g',n,{raiser:n%2?'h1':'v1'}));
  await db.put('hands',hand('g',7,{status:'in-progress'}));                       // not finished
  await db.put('hands',hand('g',9));                                              // a later hand
  await db.put('hands',hand('g',3,{heroId:'other'}));                            // another seat's recording
  for(let n=1;n<=40;n++)await db.put('hands',hand('elsewhere',n,{raiser:'v1'}));  // another table
  const reads={all:0,range:[],get:0},spy={...db,range:(s,p)=>{reads.range.push(s);return db.range(s,p);},get:(s,k)=>{reads.get++;return db.get(s,k);},all:s=>{reads.all++;return db.all(s);}};
  const ctx=service(),r={db:spy};
  const got=await ctx.priorStats(r,{origin:'o',gameId:'g',heroId:'h1',number:8});
  const want=A.stats([1,2,3,4,5,6].flatMap(n=>lines(n,n%2?'h1':'v1')));
  assert.deepEqual(JSON.parse(JSON.stringify(got)),JSON.parse(JSON.stringify(want)));
  assert.equal(reads.all,0);                                                      // never the whole archive
  // The next decision at the table reads only the summaries: the hands are kept.
  reads.range.length=0;reads.get=0;
  assert.equal(await ctx.priorStats(r,{origin:'o',gameId:'g',heroId:'h1',number:8}),got);
  assert.deepEqual(reads.range,['summaries']);assert.equal(reads.get,0);
  // A hand that finishes is read on its own and counted from the next hand on.
  await db.put('hands',hand('g',7,{raiser:'v1'}));reads.range.length=0;
  const next=await ctx.priorStats(r,{origin:'o',gameId:'g',heroId:'h1',number:9});
  assert.deepEqual(reads.range,['summaries']);assert.equal(reads.get,1);
  assert.deepEqual(JSON.parse(JSON.stringify(next)),JSON.parse(JSON.stringify(A.stats([1,2,3,4,5,6,7].flatMap(n=>lines(n,n===7?'v1':n%2?'h1':'v1'))))));
});
test('a stand-in archive without key ranges is still filtered the same way',async()=>{
  const ctx=service(),rows=[hand('g',1),hand('g',2,{status:'in-progress'}),hand('g',5),hand('x',1)];
  const got=await ctx.priorStats({db:{all:async()=>rows}},{origin:'o',gameId:'g',heroId:'h1',number:3});
  assert.deepEqual(JSON.parse(JSON.stringify(got)),JSON.parse(JSON.stringify(A.stats(lines(1,'h1')))));
});
