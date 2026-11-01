import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url),H=require('../extension/history-core.js');
const root=fileURLToPath(new URL('../',import.meta.url));
const connection=JSON.parse(await readFile(new URL('../../../.secrets/atlas-connection.json',import.meta.url),'utf8'));
const endpoint='https://frugal-mongoose-110.convex.site';
if(connection.endpoint!==endpoint||connection.deployment!=='frugal-mongoose-110')throw new Error('Deployment scope mismatch');
const health=await (await fetch(endpoint+'/v1/health')).json();if(health.deployment!=='frugal-mongoose-110')throw new Error('Unexpected backend');
const unauthorized=await fetch(endpoint+'/v1/archive',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});if(unauthorized.status!==401)throw new Error('Anonymous archive access was not denied');
const invalid=await fetch(endpoint+'/v1/archive',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer atlas_'+'z'.repeat(43)},body:'{}'});if(invalid.status!==401)throw new Error('Unknown-key archive access was not denied');
let imported=0;
if(process.argv.includes('--import-live')){
  const gameId='pgleEHxmggIrUUtjmGkA8_B1b',origin='https://www.pokernow.com',entries=[];
  for(let number=1;number<=9;number++){const text=execFileSync('curl',['--fail','--silent','--retry','2','--retry-delay','2','--retry-all-errors','--max-time','15',`${origin}/api/games/${gameId}/log_v3?hand_number=${number}`],{encoding:'utf8'});const list=JSON.parse(text);if(!Array.isArray(list))throw new Error('Unexpected public log format');entries.push(...list);}
  const hands=H.parse({origin,gameId,entries,heroId:'yBVkcZtgdn',heroName:'Atlas Test'}).map(h=>({...h,source:'Imported from the disposable live test table'}));
  const game={key:H.gameKey(origin,gameId),origin,gameId,title:'Atlas test table',heroId:'yBVkcZtgdn',startedAt:Math.min(...hands.map(h=>h.startedAt)),lastSeen:Date.now(),status:'paused',updatedAt:Date.now()};
  const response=await fetch(endpoint+'/v1/sync',{method:'POST',headers:{Authorization:'Bearer '+connection.token,'Content-Type':'application/json'},body:JSON.stringify({hands,games:[game]})});if(!response.ok)throw new Error('Live archive upload failed ('+response.status+')');const saved=await response.json();imported=saved.acknowledged.length;
  await writeFile(root+'tests/preview/live-archive.json',JSON.stringify(hands,null,2));
}
const records=[];let cursor=null;
do{const response=await fetch(endpoint+'/v1/archive',{method:'POST',headers:{Authorization:'Bearer '+connection.token,'Content-Type':'application/json'},body:JSON.stringify({cursor})});if(!response.ok)throw new Error('Authenticated cloud readback failed');const page=await response.json();records.push(...page.hands);cursor=page.done?null:page.cursor;}while(cursor);
const testHands=records.filter(r=>r.gameId==='pgleEHxmggIrUUtjmGkA8_B1b');
if(testHands.length!==9)throw new Error('Live record count did not reconcile');
const hand=testHands.find(r=>r.number===5);
if(hand?.net!==20||hand.status!=='complete'||hand.rawEntries.length!==19)throw new Error('Showdown cloud readback did not reconcile');
const result={deployment:health.deployment,version:health.version,anonymousRead:unauthorized.status,wrongKeyRead:invalid.status,importedThisRun:imported,storedHands:records.length,completedHands:records.filter(h=>h.status==='complete').length,testGameHands:testHands.length,showdown:{number:5,status:hand.status,rawEntries:hand.rawEntries.length,net:hand.net}};
console.log(JSON.stringify(result,null,2));
await writeFile(root+'Cloud Verification.json',JSON.stringify({...result,verifiedAt:new Date().toISOString()},null,2));
