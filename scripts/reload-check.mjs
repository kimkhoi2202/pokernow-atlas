#!/usr/bin/env node
/* Reload check: the real unpacked extension in an ISOLATED Chrome for Testing profile, reloaded the ways that broke
 * Atlas 1.9.0 on November 6, 2026 ("importScripts … error-log.js failed to load" after pressing Reload):
 *   - Reload pressed twice close together, which lost the version's first line in the error log;
 *   - a file Chrome cannot read for a moment while the background starts, which left the background dead;
 *   - a file that stays unreadable, where Atlas must stop reloading itself after three tries.
 * The user's Chrome, profile, history and helper logs are never touched; the copy has no .private/ folder.
 *   node scripts/reload-check.mjs */
import {launch,sleep,findChrome} from './cdp.mjs';
import {mkdtemp,cp,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
let failures=0;
const check=(name,ok,detail)=>{if(ok)console.log('  ✔',name);else{failures++;console.log('  ✖',name,detail===undefined?'':JSON.stringify(detail).slice(0,500));}};
if(!/for Testing/i.test(await findChrome())&&!process.env.CHROME_PATH)throw new Error('Chrome for Testing is required for --load-extension.');

const work=await mkdtemp(path.join(tmpdir(),'atlas-reload-')),ext=path.join(work,'extension'),errorLog=path.join(ext,'error-log.js');
// ATLAS_EXTENSION points the check at another copy, such as an earlier release, to see what it catches.
await cp(process.env.ATLAS_EXTENSION||path.join(root,'extension'),ext,{recursive:true,filter:src=>!src.split(path.sep).includes('.private')});
const browser=await launch({args:[`--load-extension=${ext}`,`--disable-extensions-except=${ext}`]});
const {conn}=browser;
// A worker replaced mid-call never answers DevTools, so every call has a time limit.
const limit=(promise,ms=5000)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error('DevTools call timed out')),ms))]);
async function evalIn(targetId,expression){
  const {sessionId}=await limit(conn.send('Target.attachToTarget',{targetId,flatten:true}));
  try{const r=await limit(conn.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId));return r.exceptionDetails?{error:r.exceptionDetails.exception?.description||r.exceptionDetails.text}:r.result.value;}
  finally{limit(conn.send('Target.detachFromTarget',{sessionId}),2000).catch(()=>{});}
}
const workers=async()=>(await limit(conn.send('Target.getTargets'))).targetInfos.filter(t=>t.type==='service_worker'&&t.url.endsWith('/background.js'));
let id=null;
for(let i=0;i<80&&!id;i++){for(const t of await workers())if(await evalIn(t.targetId,'chrome.runtime.getManifest().name').catch(()=>null)==='PokerNow Atlas')id=t.url.split('/')[2];if(!id)await sleep(250);}
const atlasWorker=async(timeout=15000)=>{const end=Date.now()+timeout;while(Date.now()<end){const w=(await workers()).find(t=>t.url.split('/')[2]===id);if(w)return w;await sleep(200);}return null;};
// Chrome can list a replaced worker for a moment, and it never answers: ask each listed Atlas worker, newest answer wins.
const inAtlas=async expression=>{
  await atlasWorker();let last={error:'no worker'};
  for(const w of (await workers()).filter(t=>t.url.split('/')[2]===id).reverse()){
    const {sessionId}=await limit(conn.send('Target.attachToTarget',{targetId:w.targetId,flatten:true}),2000).catch(()=>({}));if(!sessionId)continue;
    try{const r=await limit(conn.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId),2500);last=r.exceptionDetails?{error:r.exceptionDetails.text}:r.result.value;if(!last?.error)return last;}
    catch(error){last={error:error.message};}finally{limit(conn.send('Target.detachFromTarget',{sessionId}),2000).catch(()=>{});}
  }
  return last;
};
const storage=`(async()=>{const s=await chrome.storage.local.get(['atlas:errors','atlas:errors-started','atlas:start-failures']);return {log:(s['atlas:errors']||[]).map(e=>e.level+' '+e.message),started:s['atlas:errors-started']||null,failures:(s['atlas:start-failures']||[]).length,loaded:typeof AtlasLog==='object'&&typeof AtlasRecorder==='function',version:chrome.runtime.getManifest().version};})()`;
const version=(await inAtlas('chrome.runtime.getManifest().version'));
const extensions=await browser.page();await extensions.goto('chrome://extensions');
await extensions.eval(`new Promise(r=>chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true},r))`);
// What the Reload button does.
const reload=(gap=-1)=>limit(extensions.eval(`(()=>{const go=()=>chrome.developerPrivate.reload(${JSON.stringify(id)},{failQuietly:true,populateErrorForUnpacked:true},()=>void chrome.runtime.lastError);go();${gap>=0?`setTimeout(go,${gap});`:''}return 1;})()`));
const waitFor=async(test,timeout=15000)=>{const end=Date.now()+timeout;let last;while(Date.now()<end){last=await inAtlas(storage).catch(e=>({error:e.message}));if(test(last))return last;await sleep(300);}return last;};
try{
  console.log(`\nReloading Atlas ${version} in an isolated profile`);
  check('The unpacked extension loaded and its background started',!!id&&(await inAtlas(storage)).loaded,id);

  // Reload pressed twice: the worker that announces the version can be stopped by the second Reload.
  for(const gap of [15,80,150]){
    await inAtlas(`chrome.storage.local.set({'atlas:errors':[],'atlas:errors-sent':Date.now()}).then(()=>chrome.storage.local.remove('atlas:errors-started')).then(()=>1)`);
    await reload(gap);await sleep(3500);
    const s=await waitFor(x=>x?.log?.some(l=>/started; failures are logged here/.test(l)),8000);
    check(`Reload pressed twice (${gap} ms apart): the background runs ${version} and logs its first line`,s?.loaded&&s.version===version&&s.started===version&&s.log.some(l=>new RegExp(`Atlas ${version.replace(/\./g,'\\.')} started`).test(l)),s);
  }

  // A file Chrome cannot read for a moment while the background starts.
  await chmod(errorLog,0o000);await reload();await sleep(400);await chmod(errorLog,0o644);
  const healed=await waitFor(x=>x?.loaded&&x.log?.some(l=>/could not read error-log\.js while starting/.test(l)),15000);
  check('A file Chrome cannot read while starting: Atlas reloads itself a second later and runs',!!healed?.loaded&&healed.failures===0,healed);
  check('…and logs it once it runs',!!healed?.log?.some(l=>/^warn Atlas's background could not read error-log\.js while starting; it reloaded itself$/.test(l)),healed?.log);

  // A file that stays unreadable: three automatic reloads, then Atlas waits for Reload instead of looping.
  await chmod(errorLog,0o000);await reload();await sleep(9000);
  const seen=new Set((await workers()).filter(t=>t.url.split('/')[2]===id).map(t=>t.targetId));
  const stuck=await inAtlas(`(async()=>({failures:(await chrome.storage.local.get('atlas:start-failures'))['atlas:start-failures']?.length||0,loaded:typeof AtlasRecorder==='function'}))()`);
  await sleep(4000);
  const later=new Set((await workers()).filter(t=>t.url.split('/')[2]===id).map(t=>t.targetId));
  check('A file that stays unreadable: Atlas reloads itself three times, then stops',stuck?.failures===4&&!stuck.loaded&&[...later].every(t=>seen.has(t)),{stuck,seen:[...seen],later:[...later]});
  const page=await browser.page();await page.goto(`chrome-extension://${id}/review.html`);await sleep(800);
  const answer=await page.eval(`new Promise(r=>{setTimeout(()=>r('no answer'),4000);chrome.runtime.sendMessage({type:'atlas:helper'},x=>r(chrome.runtime.lastError?.message||x));})`).catch(e=>e.message);
  check('…and answers nothing, so the table says the background is not running',/Receiving end does not exist|Could not establish connection/i.test(String(answer)),answer);
  await page.close();
  await chmod(errorLog,0o644);await reload();
  const back=await waitFor(x=>x?.loaded&&x.log?.some(l=>/4 times/.test(l)),15000);
  check('After Reload with the file readable again, Atlas runs and logs what happened',!!back?.loaded&&back.failures===0&&back.log.some(l=>/could not read error-log\.js while starting \(4 times\); it reloaded itself three times, then waited for Reload/.test(l)),back?.log);
}catch(error){check('Reload scenario completed',false,error.message);}
finally{await chmod(errorLog,0o644).catch(()=>{});await browser.close();await rm(work,{recursive:true,force:true}).catch(()=>{});}
console.log(`\n${failures?`${failures} failed`:'All reload checks passed'}`);
process.exitCode=failures?1:0;
