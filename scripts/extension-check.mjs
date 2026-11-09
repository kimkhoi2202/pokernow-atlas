#!/usr/bin/env node
/* End-to-end check of the real unpacked extension in an ISOLATED test profile.
 *
 * - Chrome for Testing (supports --load-extension) with a throwaway profile; the user's Chrome,
 *   installed extension, history and Convex archive are never touched.
 * - The extension is copied without .private/, so it has no recording key and makes no cloud calls.
 * - www.pokernow.com resolves to a local HTTPS fixture (self-signed, test profile only) serving the
 *   PokerNow markup fixture and public-log responses; the Convex host resolves to a closed port.
 * - Exercises real content-script injection, the service worker recorder, the offscreen WASM solver,
 *   IndexedDB and the chrome-extension:// hand journal.
 *   node scripts/extension-check.mjs [--capture DIR] */
import {launch,sleep,findChrome,Page} from './cdp.mjs';
import {execFileSync} from 'node:child_process';
import {mkdtemp,cp,rm,readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import https from 'node:https';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url)),argv=process.argv.slice(2);
const captureDir=argv.includes('--capture')?path.resolve(argv[argv.indexOf('--capture')+1]):null;
const PORT=8443,results=[],shots=[];let failures=0;
const check=(name,ok,detail)=>{results.push({name,ok:!!ok,detail});if(ok)console.log('  ✔',name);else{failures++;console.log('  ✖',name,detail===undefined?'':JSON.stringify(detail).slice(0,400));}};
const note=(name,detail)=>{results.push({name,ok:true,info:true,detail});console.log('  ·',name,JSON.stringify(detail).slice(0,300));};
if(!/for Testing/i.test(await findChrome())&&!process.env.CHROME_PATH)throw new Error('Chrome for Testing is required for --load-extension.');

/* Sanitized extension copy and local HTTPS fixture */
const work=await mkdtemp(path.join(tmpdir(),'atlas-ext-'));
const ext=path.join(work,'extension');
await cp(path.join(root,'extension'),ext,{recursive:true,filter:src=>!src.split(path.sep).includes('.private')});
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=www.pokernow.com','-addext','subjectAltName=DNS:www.pokernow.com,DNS:pokernow.com','-keyout',path.join(work,'key.pem'),'-out',path.join(work,'cert.pem')],{stdio:'ignore'});
const HERO='"Atlas Test @ yBVkcZtgdn"',VIL='"River Test @ lYoq2R_pgH"',THIRD='"Third Seat @ t3rdPlayer"',STREETS={6:'flop',7:'turn',8:'river',9:'bet',17:'replay'};
function handLog(n){
  // Hand 17: three players check to the river, where River Test bets 30 and Third Seat folds (as tests/preview/server.py).
  if(STREETS[n]==='replay'){
    const lines=[`-- starting hand #${n} (id: preview${n}) No Limit Texas Hold'em (dealer: "Atlas Test @ yBVkcZtgdn") --`,'Player stacks: #1 "Atlas Test @ yBVkcZtgdn" (2000) | #2 "River Test @ lYoq2R_pgH" (2000) | #3 "Third Seat @ t3rdPlayer" (2000)',
      `${VIL} posts a small blind of 10`,`${THIRD} posts a big blind of 20`,`${HERO} calls 20`,`${VIL} calls 20`,`${THIRD} checks`,'Flop:  [8♥, 9♦, 8♠]',`${VIL} checks`,`${THIRD} checks`,`${HERO} checks`,
      'Turn: 8♥, 9♦, 8♠ [A♥]',`${VIL} checks`,`${THIRD} checks`,`${HERO} checks`,'River: 8♥, 9♦, 8♠, A♥ [2♥]',`${VIL} bets 30`,`${THIRD} folds`];
    const base=179284900000000+n*1000000;return lines.map((msg,i)=>({msg,createdAt:String(base+i)})).reverse();
  }
  const street=STREETS[n],lines=[`-- starting hand #${n} (id: preview${n}) No Limit Texas Hold'em (dealer: "Atlas Test @ yBVkcZtgdn") --`,'Player stacks: #1 "Atlas Test @ yBVkcZtgdn" (2000) | #2 "River Test @ lYoq2R_pgH" (2000)',`${HERO} posts a small blind of 10`,`${VIL} posts a big blind of 20`,`${HERO} calls 20`,`${VIL} checks`,'Flop:  [8♥, 9♦, 8♠]',`${VIL} checks`];
  if(['turn','river','bet'].includes(street))lines.push(`${HERO} checks`,'Turn: 8♥, 9♦, 8♠ [A♥]',`${VIL} checks`);
  if(['river','bet'].includes(street))lines.push(`${HERO} checks`,'River: 8♥, 9♦, 8♠, A♥ [2♥]',street==='bet'?`${VIL} bets 30`:`${VIL} checks`);
  const base=179284900000000+n*1000000;return lines.map((msg,i)=>({msg,createdAt:String(base+i)})).reverse();
}
const page=(await readFile(path.join(root,'tests/preview/index.html'),'utf8')).replace('<!--ATLAS-CONTENT-SCRIPTS-->','').replace('LOCAL QA FIXTURE · PokerNow markup · no live game','EXTENSION TEST PROFILE · real unpacked extension · fixture markup · no live game');
const session=await readFile(path.join(root,'tests/preview/session.json'),'utf8');
const server=https.createServer({key:await readFile(path.join(work,'key.pem')),cert:await readFile(path.join(work,'cert.pem'))},(req,res)=>{
  const url=new URL(req.url,'https://www.pokernow.com');
  // /start-game stands in for PokerNow's create-game page, which switches to /games/… without a page load.
  if(url.pathname.startsWith('/games/')||url.pathname==='/start-game'){res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});res.end(page);return;}
  if(/^\/api\/games\/[\w-]+\/log_v3$/.test(url.pathname)){const n=Number(url.searchParams.get('hand_number'));res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(STREETS[n]?JSON.stringify(handLog(n)):session);return;}
  res.writeHead(404);res.end();
});
await new Promise(r=>server.listen(PORT,'127.0.0.1',r));

const browser=await launch({args:[`--load-extension=${ext}`,`--disable-extensions-except=${ext}`,`--host-resolver-rules=MAP www.pokernow.com 127.0.0.1:${PORT}, MAP pokernow.com 127.0.0.1:${PORT}, MAP frugal-mongoose-110.convex.site 127.0.0.1:9`,'--ignore-certificate-errors']});
const HUD=`document.getElementById('pokernow-atlas').shadowRoot`;
const verdict=`(()=>{const r=${HUD};const v=r?.querySelector('.verdict,.tk-verdict');const t=v?.textContent||'';return /Solving|Preparing|Catching|Reading/.test(t)?'':t;})()`;
async function shot(p,name,caption,opts){if(!captureDir)return;await mkdir(captureDir,{recursive:true});await p.screenshot(path.join(captureDir,name+'.png'),opts);shots.push({file:name+'.png',caption});}
async function hudClick(p,selector){const pt=await p.eval(`(()=>{const e=${HUD}.querySelector(${JSON.stringify(selector)});if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);if(!pt)throw new Error('missing '+selector);await p.clickAt(pt.x,pt.y);await sleep(500);}
async function presetAndWait(p,name,street,hand){
  await p.eval(`window.__qa.preset(${JSON.stringify(name)})`);
  await p.waitFor(`(()=>{const c=${HUD}?.querySelector('.ctx')?.textContent||'';return c.includes('#${hand}')&&c.includes('${street}');})()`,{timeout:20000}).catch(()=>{});
  return p.waitFor(verdict,{timeout:90000,interval:500});
}
try{
  console.log('\nIsolated extension profile');
  let extId=null;
  for(let i=0;i<40&&!extId;i++){const {targetInfos}=await browser.conn.send('Target.getTargets');extId=targetInfos.find(t=>t.type==='service_worker'&&t.url.endsWith('/background.js'))?.url.split('/')[2];if(!extId)await sleep(250);}
  check('Unpacked extension loaded and its service worker started',!!extId,extId);
  const p=await browser.page();await p.viewport(1440,900);
  await p.goto(`https://www.pokernow.com/games/atlas-preview?clean`);
  await p.waitFor(`!!document.getElementById('pokernow-atlas')?.shadowRoot?.querySelector('.panel,.ticker')`,{timeout:30000});
  check('Content scripts injected the HUD on the PokerNow game URL',true);
  const river=await presetAndWait(p,'river','River',8);
  check('Offscreen WASM solver produced a strategy through the service worker (river, checked to you)',/Bet|Check|All-in/.test(river),river);
  await sleep(800);await shot(p,'Extension 1 HUD river','Real unpacked extension in an isolated test profile: river decision solved by the offscreen WASM solver.');
  await hudClick(p,'.tab[data-tray="model"]');await shot(p,'Extension 2 HUD model details','Real extension: model details (ranges, tree, convergence) for the live solve.');
  await hudClick(p,'.tab[data-tray="model"]');
  const bet=await presetAndWait(p,'bet','River',9);
  check('Facing a bet: solver returns a strategy with exact call sizing',/Call|Raise|Fold|All-in/.test(bet),bet);
  await sleep(600);await shot(p,'Extension 3 HUD facing a bet','Real extension: facing a 30-chip river bet. The card grows out of the Atlas button, top-right corners together.');
  // The open card grows out of the Atlas button: its top-right corner on the button's, the button hidden under it.
  const dock=await p.eval(`(()=>{const r=${HUD},c=r.querySelector('.panel').getBoundingClientRect(),b=r.querySelector('.lb').getBoundingClientRect();return {docked:r.querySelector('.atlas').hasAttribute('data-docked'),dx:Math.round(c.right-b.right),dy:Math.round(c.top-b.top),hidden:getComputedStyle(r.querySelector('.launch')).visibility==='hidden'};})()`);
  check('The open card grows out of the Atlas button, top-right corners together',dock.docked&&Math.abs(dock.dx)<=1&&Math.abs(dock.dy)<=1&&dock.hidden,dock);
  const flop=await presetAndWait(p,'flop','Flop',6);
  const flopText=await p.eval(`${HUD}.querySelector('.live')?.textContent||''`);
  check('Without the Mac helper the flop gets the labelled Simple guide',/Simple\./.test(flopText)&&!/Complex/.test(flopText),flopText.slice(0,200));
  await sleep(600);await shot(p,'Extension 4 HUD flop simple guide','Real extension: without the Mac helper, the flop gets the Simple guide.');
  // A river that began three-handed and is heads-up after a fold: the service worker sends it to the offscreen solver as
  // if only the two players left had played it, and the card labels it so, as an estimate.
  await presetAndWait(p,'replay','River',17);
  const replayText=await p.waitFor(`(()=>{const t=${HUD}.querySelector('.live')?.textContent||'';return /Complex\\./.test(t)?t:'';})()`,{timeout:60000,interval:300}).catch(()=>'');
  check('A river that began three-handed and is heads-up after a fold is solved as if only the two players left had played it',/Complex\. Third Seat folded, so this street is solved as if only you and River Test had played it\./.test(replayText)&&/Call|Raise|Fold|All-in/.test(replayText),replayText.slice(0,200));
  await sleep(600);await shot(p,'Extension 4b HUD replayed street','Real extension: a river that began three-handed is heads-up after a fold; the offscreen solver takes it as if only the two players left had played it, shown in yellow.');
  // History tray → open the journal on one specific hand (background deep link).
  await p.eval(`window.__qa.preset('river')`);await sleep(1500);
  await hudClick(p,'.tab[data-tray="hands"]');
  await p.waitFor(`${HUD}.querySelectorAll('.hrow').length>0`,{timeout:20000});
  await shot(p,'Extension 5 HUD hands tray','Real extension: hands recorded in this test profile, with local-only status (no cloud connection in the sanitized copy).');
  const before=new Set((await browser.conn.send('Target.getTargets')).targetInfos.map(t=>t.targetId));
  // Anything solved after this moment could have been worked out by the journal itself, not recorded live.
  const openedAt=Date.now();
  await hudClick(p,'.hrow');
  let review=null;for(let i=0;i<40&&!review;i++){const {targetInfos}=await browser.conn.send('Target.getTargets');review=targetInfos.find(t=>!before.has(t.targetId)&&t.type==='page'&&t.url.includes('/review.html'));if(!review)await sleep(250);}
  check('HUD hand row opens the journal deep-linked to that hand',!!review&&/[?&]hand=/.test(review.url),review?.url);
  // Inspect the journal page that the extension opened.
  const {sessionId}=await browser.conn.send('Target.attachToTarget',{targetId:review.targetId,flatten:true});
  const j=new Page(browser.conn,sessionId,review.targetId);await j.send('Page.enable');await j.send('Runtime.enable');
  await j.viewport(1440,900);
  await j.waitFor(`document.getElementById('list')?.getAttribute('aria-busy')==='false'&&!!document.querySelector('.hand-title')`,{timeout:30000});
  const opened=await j.eval(`document.querySelector('.hand-title .hn').textContent.replace(/\\D/g,'')`);
  check('Journal (chrome-extension:// page) selected the deep-linked hand',/^\d+$/.test(opened),opened);
  const rows=await j.eval(`document.querySelectorAll('.list .row').length`);check('Journal lists the hands recorded by the real recorder',rows>=4,rows);
  // Pick the river hand: its live analysis was saved with the captured decision.
  await j.eval(`(()=>{const r=[...document.querySelectorAll('.list .row')].find(r=>r.querySelector('.num').textContent==='#8');r?.click();})()`);
  await j.waitFor(`document.querySelector('.hand-title .hn')?.textContent.includes('8')`,{timeout:10000});
  await j.eval(`document.querySelector('#shield').click()`);await sleep(300);
  await j.waitFor(`!!document.querySelector('.decision')`,{timeout:10000});
  await j.waitFor(`[...document.querySelectorAll('.decision .state')].some(s=>/Complex|Atlas/.test(s.textContent))`,{timeout:30000}).catch(()=>{});
  const saved=await j.eval(`[...document.querySelectorAll('.decision .state')].map(s=>s.textContent)`);
  await j.eval(`[...document.querySelectorAll('.decision')].find(d=>/Complex|Atlas/.test(d.querySelector('.state')?.textContent||''))?.click()`);await sleep(300);
  const shown=await j.eval(`document.querySelector('.analysis .verdict')?.textContent||''`);
  const stored=await j.eval(`(async()=>{const key=new URL(location.href).searchParams.get('hand');const r=await chrome.runtime.sendMessage({type:'archive:get',key});return (r?.result?.snapshots||[]).filter(s=>s.yourTurn&&s.analysis?.supported).map(s=>({method:s.analysis.method||'solver',solvedAt:s.analysis.solvedAt||0}));})()`);
  const live=stored.filter(a=>a.method==='solver'&&a.solvedAt&&a.solvedAt<openedAt);
  check('Live solver result was recorded with the captured decision and shows in the journal',live.length>0&&saved.some(s=>/Complex|Matches Atlas|In Atlas’s mix|Differs from Atlas/.test(s))&&/Bet|Check|All-in|Call|Raise|Fold/.test(shown),{saved,shown,stored,openedAt});
  await shot(j,'Extension 6 journal recorded hand','Real extension journal (chrome-extension:// page in the isolated test profile): hand #8 with the live solve recorded at the decision.');
  // The card's All settings link opens the journal's Settings page, where everything that left the card now lives.
  await hudClick(p,'.tab[data-tray="settings"]');
  const known=new Set((await browser.conn.send('Target.getTargets')).targetInfos.map(t=>t.targetId));
  await hudClick(p,'[data-act="all-settings"]');
  let set=null;for(let i=0;i<40&&!set;i++){const {targetInfos}=await browser.conn.send('Target.getTargets');set=targetInfos.find(t=>!known.has(t.targetId)&&t.type==='page'&&t.url.includes('/review.html'));if(!set)await sleep(250);}
  check('All settings on the card opens the journal on its Settings page',!!set&&/[?&]view=settings/.test(set.url),set?.url);
  const st=new Page(browser.conn,(await browser.conn.send('Target.attachToTarget',{targetId:set.targetId,flatten:true})).sessionId,set.targetId);await st.send('Page.enable');await st.send('Runtime.enable');
  await st.viewport(1440,900);
  await st.waitFor(`!!document.querySelector('.set-page')&&!/Checking/.test(document.getElementById('settings').textContent)`,{timeout:30000});
  const info=await st.eval(`({heads:[...document.querySelectorAll('.set-intro h2')].map(h=>h.textContent).join('|'),about:document.getElementById('set-about').closest('.set').textContent,helper:document.getElementById('set-helper').closest('.set').querySelector('.status-line').textContent,errors:document.getElementById('set-errors').closest('.set').querySelector('.status-line').textContent,version:chrome.runtime.getManifest().version,selects:document.querySelectorAll('select').length})`);
  check('The Settings page shows the installed version, the Mac helper and the error log, with no native dropdown',info.heads==='Backup|Display|Mac helper|Speed|Recorded equity|Table data|Error log|Stat definitions|About'&&info.about.includes('Version '+info.version)&&/Not installed|Connected|Update available|Needs attention/.test(info.helper)&&/in the last day/.test(info.errors)&&!info.selects,info);
  // The decisions the card faced in this run were timed and saved for the speed log.
  const timed=await st.eval(`(async()=>((await chrome.storage.local.get('atlas:speed'))['atlas:speed']||[]).map(e=>({street:e.street,hand:e.hand,first:e.firstMs,turn:e.turnMs,method:e.method,where:e.where,table:e.fromTable})))()`);
  const played=timed.filter(e=>Number.isFinite(e.first));
  check('The card timed its decisions for the speed log, and Settings sums them up',played.length>=2&&played.every(e=>e.first<=e.turn&&e.method)&&(await st.eval(`document.querySelectorAll('.speed tbody tr').length`))>0,timed);
  for(const e of played)note(`Seconds from your turn to the play, ${e.street.toLowerCase()} (real extension, hand #${e.hand})`,`${(e.first/1000).toFixed(1)} (${[e.method,e.where].filter(Boolean).join(', ')})`);
  await shot(st,'Extension 7 journal settings','Real extension: the journal’s Settings page (chrome-extension://), opened from the card’s All settings link.');
  // Chrome's Options for Atlas (right-click the toolbar icon) opens the same page.
  const known2=new Set((await browser.conn.send('Target.getTargets')).targetInfos.map(t=>t.targetId));
  await st.eval(`chrome.runtime.openOptionsPage()`);
  let options=null;for(let i=0;i<40&&!options;i++){const {targetInfos}=await browser.conn.send('Target.getTargets');options=targetInfos.find(t=>!known2.has(t.targetId)&&t.type==='page'&&t.url.includes('/review.html'));if(!options)await sleep(250);}
  check('Chrome’s Options for Atlas opens the Settings page',!!options&&/review\.html\?view=settings(&|$)/.test(options.url),options?.url);
  check('No errors on the Settings page',!st.errors.length,st.errors.slice(0,3));
  await j.viewport(390,844);await sleep(500);await shot(j,'Extension 8 journal mobile','Real extension journal at 390×844.');
  await p.viewport(390,844);await sleep(1500);await shot(p,'Extension 9 HUD mobile','Real extension HUD at 390×844: one-line ticker above the table.');
  const warned=p.logs.filter(l=>/^warning: Atlas/.test(l));
  check('No errors or Atlas warnings on the game page',!p.errors.length&&!warned.length,[...p.errors,...warned].slice(0,3));check('No errors on the journal page',!j.errors.length,j.errors.slice(0,3));
  // A game opened from the create-game page, with no page load in between.
  const s=await browser.page();await s.viewport(1440,900);await s.goto('https://www.pokernow.com/start-game');await sleep(2500);
  const early=await s.eval(`!!document.getElementById('pokernow-atlas')`);
  await s.eval(`history.pushState({},'','/games/atlas-preview?clean')`);
  const joined=await s.waitFor(`!!document.getElementById('pokernow-atlas')?.shadowRoot?.querySelector('.panel,.ticker')`,{timeout:15000}).then(()=>true,()=>false);
  check('A game opened without a page load (from /start-game) gets the HUD',!early&&joined,{early,joined});
  await s.eval(`history.pushState({},'','/start-game')`);await sleep(3000);
  const left=await s.eval(`!document.getElementById('pokernow-atlas')`);
  check('Leaving the game without a page load removes the HUD, with no errors',left&&!s.errors.length,{left,errors:s.errors.slice(0,3)});
  await s.close();
  note('Cloud transport','Sanitized copy has no recording connection; Convex host mapped to a closed port. Cloud backup was not exercised here.');
}catch(error){check('Extension scenario completed',false,error.message);}
finally{await browser.close();server.close();await rm(work,{recursive:true,force:true});}
const summary={generatedAt:new Date().toISOString(),surface:'Real unpacked extension (sanitized copy, no credentials) in an isolated Chrome for Testing profile; PokerNow hostnames resolved to a local HTTPS fixture. Not the user’s installed Chrome extension or data.',passed:results.filter(r=>r.ok&&!r.info).length,failed:failures,results,screenshots:shots};
if(captureDir)await writeFile(path.join(captureDir,'extension-check-report.json'),JSON.stringify(summary,null,2));
console.log(`\n${summary.passed} checks passed, ${failures} failed`);
process.exit(failures?1:0);
