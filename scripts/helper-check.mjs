// Checks the Mac helper the way Chrome talks to it (native messaging: a 4-byte length, then JSON), on small turn and
// river spots: one connection kept for a hand, a street solved ahead and a later decision answered from it, a
// solve replaced by another spot, a line that leaves the solved strategy, and the one-shot requests of older Atlas
// versions. HOME points at a scratch folder, so your helper logs and settings are not touched; it runs at low
// priority. Usage: node scripts/helper-check.mjs [path to atlas-helper] (default: helper/target/release/atlas-helper,
// built with `cargo build --release` in helper/).
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const root=join(dirname(fileURLToPath(import.meta.url)),'..'),require=createRequire(import.meta.url);
const D=require(join(root,'extension/decision-core.js')),H=require(join(root,'extension/history-core.js'));
const bin=process.argv[2]||join(root,'helper/target/release/atlas-helper');
const home=mkdtempSync(join(tmpdir(),'atlas-helper-check-'));
let failures=0;const check=(ok,what)=>{console.log(`${ok?'ok  ':'FAIL'} ${what}`);if(!ok)failures++;};

function connect(){
  const p=spawn('/usr/bin/nice',['-n','15',bin,'chrome-extension://helper-check/'],{env:{...process.env,HOME:home},stdio:['pipe','pipe','inherit']});
  let buf=Buffer.alloc(0);const byId=new Map(),plain=[],progress=[];let exited=false;
  p.on('exit',()=>{exited=true;});
  p.stdout.on('data',d=>{buf=Buffer.concat([buf,d]);while(buf.length>=4){const n=buf.readUInt32LE(0);if(buf.length<4+n)break;const m=JSON.parse(buf.subarray(4,4+n));buf=buf.subarray(4+n);
    if(m.progress){progress.push(m);continue;}const w=m.id!==undefined?byId.get(m.id):plain.shift();if(m.id!==undefined)byId.delete(m.id);w?.(m);}});
  const write=m=>{const b=Buffer.from(JSON.stringify(m));const l=Buffer.alloc(4);l.writeUInt32LE(b.length);p.stdin.write(Buffer.concat([l,b]));};
  return {
    ask(m){return new Promise(r=>{if(m.id!==undefined)byId.set(m.id,r);else plain.push(r);write(m);});},
    timed:async function(m){const t=performance.now(),r=await this.ask(m);return {...r,ms:performance.now()-t};},
    progress,close(){p.stdin.end();return new Promise(r=>{const t=setInterval(()=>{if(exited){clearInterval(t);r(true);}},20);setTimeout(()=>{clearInterval(t);r(exited);},3000);});}
  };
}
// A heads-up hand to the turn: the button raises, the big blind calls; both check the flop; the turn comes. You are on
// the button, so the big blind acts first on the turn.
function hand(turnLine=[]){
  let t=179350105600000;const at=()=>String(t+=100);
  const tag=id=>id==='h1'?'"Hero @ h1"':'"Vil @ v1"';
  const lines=[`-- starting hand #5 (id: c5) No Limit Texas Hold'em (dealer: ${tag('h1')}) --`,`Player stacks: #1 ${tag('h1')} (2000) | #2 ${tag('v1')} (2000)`,
    `${tag('h1')} posts a small blind of 10`,`${tag('v1')} posts a big blind of 20`,`${tag('h1')} raises to 50`,`${tag('v1')} calls 50`,'Flop:  [8♥, 9♦, 2♠]',
    `${tag('v1')} checks`,`${tag('h1')} checks`,'Turn: 8♥, 9♦, 2♠ [K♣]',...turnLine.map(([id,x])=>`${tag(id)} ${x}`)];
  const entries=lines.map(msg=>({createdAt:at(),msg}));
  const parsed=H.parse({origin:'',gameId:'',entries,heroId:'h1'})[0];
  const players=['h1','v1'].map(id=>{const p=parsed.players.find(x=>x.id===id);return {id,name:p.name,active:true,folded:false,stack:p.startStack-p.invested,bet:p.streetBet,cards:[]};});
  const yourTurn=turnLine.length%2===1;
  const state={handNumber:5,variant:"No Limit Texas Hold'em",supported:true,yourTurn,board:['8h','9d','2s','Kc'],players,hero:{...players[0],cards:['Ah','Kd']},pot:parsed.actions.at(-1).pot,toCall:0};
  return {state,entries};
}
const sizes={betSizes:'33%, 75%, 125%, a',raiseSizes:'2.5x, a'};
const prep=(line,opts={})=>{const {state,entries}=hand(line);const p=D.prepare(state,entries,{players:[]},sizes,opts);if(!p.supported)throw new Error(p.reason);return p.input;};

const s=connect();
const ping=await s.ask({type:'ping',id:'p'});
check(ping.ok&&ping.result.session===true&&/^1\.4\./.test(ping.result.version),`ping: helper ${ping.result?.version} keeps connections (session ${ping.result?.session})`);
// Solved ahead while the big blind decides; their check is in the tree, so your decision comes from it at once.
const ahead=await s.timed({type:'presolve',id:1,input:{...prep([],{presolve:true}),presolve:true},timeMs:20000});
check(ahead.ok&&ahead.result.presolved&&ahead.result.iterations>0,`presolve of the turn before your turn: ${ahead.result?.iterations} iterations in ${Math.round(ahead.ms)} ms`);
const afterCheck=await s.timed({type:'solve',id:2,input:prep([['v1','checks']]),timeMs:20000});
check(afterCheck.ok&&afterCheck.result.choices.length>1&&afterCheck.ms<200,`their check: answered from the solved tree in ${Math.round(afterCheck.ms)} ms (${afterCheck.result?.choices.length} plays)`);
// The same answer as a fresh solve of that spot (same tree, same iterations).
const fresh=connect();const alone=await fresh.ask({type:'solve',id:9,input:prep([['v1','checks']]),timeMs:20000});await fresh.close();
const same=alone.ok&&JSON.stringify(alone.result.choices.map(c=>[c.kind,c.amount]))===JSON.stringify(afterCheck.result.choices.map(c=>[c.kind,c.amount]))&&alone.result.choices.every((c,i)=>Math.abs(c.frequency-afterCheck.result.choices[i].frequency)<1e-6);
check(same,'the answer from the kept tree equals a fresh solve of the same spot');
// A bet the tree does not have: at once from the solved tree, read as its closest size (33, a third of the pot)…
const quick=await s.timed({type:'solve',id:'q1',nearest:true,input:prep([['v1','bets 37']]),timeMs:20000});
const read=quick.ok&&quick.result.near?.length===1?quick.result.near[0]:{};
check(quick.ok&&quick.ms<200&&read.step===0&&read.real===3700&&read.tree===3300&&quick.result.choices.length>1,`their bet of 37, answered at once from the solved tree as 33 in ${Math.round(quick.ms)} ms`);
// …then solved again exactly, with that bet in the tree.
const odd=await s.timed({type:'solve',id:3,input:prep([['v1','bets 37']]),timeMs:20000});
check(odd.ok&&odd.result.iterations>0&&odd.result.choices.some(c=>c.kind==='call'),`their bet of 37 (not in the tree): solved again in ${Math.round(odd.ms)} ms`);
// While a street is being solved, an answer at once is refused rather than stopping it.
const solving=s.ask({type:'solve',id:'x1',input:prep([['v1','bets 51']]),timeMs:20000});
await new Promise(r=>setTimeout(r,300));
const refused=await s.timed({type:'solve',id:'q2',nearest:true,input:prep([['v1','bets 57']]),timeMs:20000});
const finished=await solving;
check(!refused.ok&&/No solved street/.test(refused.error)&&refused.ms<1000&&finished.ok,`an answer at once during a solve is refused in ${Math.round(refused.ms)} ms, and the solve finishes`);
// Two different spots at once: the first is replaced, the second answered.
const [first,second]=await Promise.all([s.ask({type:'solve',id:4,input:prep([['v1','bets 41']]),timeMs:20000}),s.ask({type:'solve',id:5,input:prep([['v1','bets 63']]),timeMs:20000})]);
check(!first.ok&&/another spot/.test(first.error)&&second.ok,`a newer spot replaces the running solve (first: ${first.error||'answered'})`);
// A shove their range never makes: no reach where you stand; the helper says which step to hold, and the next try answers.
const river={board:['Ah','Kd','7s','4c','2h'],pot:10000,stack:50000,hole:['As','Ad'],betSizes:'75%, a',raiseSizes:'a',rake:0,rakeCap:0,ranges:['AsAd:0.05,KK,77,44','QQ,JJ,AK,KQ'],hero:0,line:[{kind:'bet',amount:500},{kind:'allin',amount:50000}]};
const off=await s.ask({type:'solve',id:6,input:river,timeMs:20000});
check(!off.ok&&/zero reach/.test(off.error)&&off.locks?.length===1&&off.locks[0].all&&off.locks[0].step===1,`a shove outside the strategy: no reach, hold step ${off.locks?.[0]?.step} for all their hands`);
const held=await s.ask({type:'solve',id:7,input:{...river,locks:off.locks},timeMs:20000});
check(held.ok&&held.result.choices.find(c=>c.kind==='call')?.frequency>.99,'held, solved again: call with the set');
check(s.progress.every(m=>m.id!==undefined),`progress messages carry their request (${s.progress.length})`);
check(await s.close(),'closing the connection ends the helper');
// A new connection has nothing solved to answer from at once.
const bare=connect();const none=await bare.timed({type:'solve',id:'q3',nearest:true,input:prep([['v1','checks']]),timeMs:20000});await bare.close();
check(!none.ok&&/No solved street to answer from/.test(none.error)&&none.ms<1000,'nothing solved yet: no answer at once, and no solve started');
// Atlas 1.9 and earlier: one request without an id per connection.
const old=connect();const one=await old.ask({type:'solve',input:prep([['v1','checks']]),timeMs:20000});
check(one.ok&&one.id===undefined&&one.result.choices.length>1,'one-shot request without an id, as Atlas 1.9 sends it');
await old.close();
const log=readFileSync(join(home,'Library/Logs/Atlas Helper/helper.log'),'utf8');
check(/answered from the tree already solved/.test(log)&&/solve replaced after/.test(log)&&!/[AKQJT2-9][cdhs][AKQJT2-9][cdhs]/.test(log.replace(/chrome-extension:\/\/\S+/g,'')),'the helper log says what happened, without cards');
rmSync(home,{recursive:true,force:true});
console.log(failures?`${failures} failed`:'all passed');process.exit(failures?1:0);
