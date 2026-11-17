#!/usr/bin/env node
/* Automated layout/interaction checks for the Atlas HUD and hand journal on the local
 * fixture (tests/preview). Uses a throwaway headless Chrome profile; never touches the
 * user's browser, installed extension, IndexedDB or Convex archive.
 *   node scripts/ui-check.mjs                 run assertions
 *   node scripts/ui-check.mjs --capture DIR   also save screenshots + report to DIR */
import {launch,sleep} from './cdp.mjs';
import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url)),argv=process.argv.slice(2);
const captureDir=argv.includes('--capture')?path.resolve(argv[argv.indexOf('--capture')+1]||path.join(root,'UI Evidence','Fixture')):null;
const only=argv.includes('--only')?argv[argv.indexOf('--only')+1]:'';
const BASE='http://127.0.0.1:8766',results=[],shots=[];let failures=0;
const check=(name,ok,detail)=>{results.push({name,ok:!!ok,detail});if(ok)console.log('  ✔',name);else{failures++;console.log('  ✖',name,detail===undefined?'':JSON.stringify(detail).slice(0,500));}};
const note=(name,detail)=>{results.push({name,ok:true,info:true,detail});console.log('  ·',name,JSON.stringify(detail).slice(0,300));};

async function ensureServer(){
  try{if((await fetch(BASE+'/games/atlas-preview')).ok)return null;}catch{}
  const proc=spawn('python3',[path.join(root,'tests/preview/server.py')],{stdio:'ignore'});
  for(let i=0;i<60;i++){await sleep(200);try{if((await fetch(BASE+'/games/atlas-preview')).ok)return proc;}catch{}}
  throw new Error('Fixture server did not start');
}
async function shot(page,name,caption,opts={}){
  if(!captureDir)return;const file=path.join(captureDir,name+'.png');
  // Full-page captures stitch the whole document; pin the fixture label to the top instead of leaving a fixed copy mid-page.
  if(opts.full)await page.eval(`(()=>{const b=[...document.body.children].find(e=>/LOCAL PREVIEW/.test(e.textContent||'')&&e.style.position==='fixed');if(b){b.style.position='absolute';b.style.top='4px';b.style.bottom='auto';}})()`);
  await page.screenshot(file,opts);shots.push({file:path.basename(file),caption});
}

/* ---------- In-page probes ---------- */
const HUD=`document.getElementById('pokernow-atlas').shadowRoot`;
const HUD_PROBE=`(()=>{
  const host=document.getElementById('pokernow-atlas'),root=host?.shadowRoot;if(!root)return {missing:true};
  const surface=root.querySelector('.panel,.ticker,.pill')||root.querySelector('.launch');if(!surface)return {missing:true};
  const vw=document.documentElement.clientWidth,vh=innerHeight,box=e=>{const b=e.getBoundingClientRect();return {x:b.left,y:b.top,w:b.width,h:b.height};};
  const inter=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const guarded=[...document.querySelectorAll('.game-decisions-ctn .action-buttons button,.you-player .table-player-cards .card-container,.table-cards .card-container,.top-right-buttons button,.top-buttons button')].filter(e=>e.getBoundingClientRect().width>2);
  const label=e=>e.closest('.table-cards')?'board card':e.closest('.you-player')?'hero card':e.closest('.top-right-buttons,.top-buttons')?'PokerNow '+e.textContent.trim().toLowerCase():e.textContent.trim().slice(0,18)||'control';
  const s=box(surface),r=surface.getBoundingClientRect();
  const overlaps=guarded.map(e=>({what:label(e),area:Math.round(inter(s,box(e)))})).filter(o=>o.area>0);
  const covered=guarded.filter(e=>{const b=e.getBoundingClientRect();return [[b.left+b.width/2,b.top+b.height/2],[b.left+3,b.top+3],[b.right-3,b.bottom-3],[b.left+3,b.bottom-3],[b.right-3,b.top+3]].some(([x,y])=>x>=0&&y>=0&&x<vw&&y<vh&&document.elementFromPoint(x,y)===host);}).map(label);
  const overflow=[...root.querySelectorAll('.panel,.tray,.ticker,.pill,.live,.math,.dock,.bar,.prow,.hrow,.kv,.field,.mgrid')].filter(e=>e.getClientRects().length&&e.scrollWidth>e.clientWidth+1).map(e=>e.className.split(' ')[0]);
  const shown=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const controls=[...root.querySelectorAll('button,input:not([type=file]),select,textarea,summary')].filter(shown);
  const name=e=>e.getAttribute('aria-label')||e.textContent.trim()||e.labels?.[0]?.textContent.trim()||e.title;
  const unnamed=controls.filter(e=>!name(e)).map(e=>e.outerHTML.slice(0,90));
  const small=controls.filter(e=>{if(e.type==='checkbox')return false;const b=e.getBoundingClientRect();return b.width<24||b.height<24;}).map(e=>(name(e)||'?').slice(0,24)+' '+Math.round(e.getBoundingClientRect().width)+'x'+Math.round(e.getBoundingClientRect().height));
  const pinned=[...root.querySelectorAll('.bar button,.dock button,.ticker button,button.pill,button.lb')].filter(shown);
  const lb=root.querySelector('.lb'),col=document.querySelector('.top-right-buttons'),pnb=col?.querySelector('button');
  const launch=lb&&pnb?{box:box(lb),column:box(col),button:box(pnb),readout:root.querySelector('.lread')?.textContent.trim()||null,expanded:lb.getAttribute('aria-expanded')}:null;
  const unreachable=pinned.filter(e=>{const b=e.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;if(x<0||y<0||x>=vw||y>=vh)return true;const hit=root.elementFromPoint(x,y);return !(hit&&(hit===e||e.contains(hit)));}).map(e=>e.getAttribute('aria-label')||e.textContent.trim().slice(0,20));
  // Docking: the open card's top-right corner on the Atlas button's, with the button hidden under it.
  const panel=root.querySelector('.panel'),dock=panel&&lb?{docked:root.querySelector('.atlas').hasAttribute('data-docked'),card:box(panel),button:box(lb),hidden:getComputedStyle(root.querySelector('.launch')).visibility==='hidden'}:null;
  const seatsCovered=[...document.querySelectorAll('.table-player:not(.table-player-seat)')].filter(e=>e.getClientRects().length&&inter(s,box(e))>0).map(e=>e.querySelector('.table-player-name')?.textContent.trim()||'seat');
  // PokerNow's betting area: the buttons plus the "Your turn" label and extra-time button floating above them.
  const parts=[...document.querySelectorAll('.game-decisions-ctn,.game-decisions-ctn .action-signal,.game-decisions-ctn .suspended-action,.game-decisions-ctn button')].map(e=>e.getBoundingClientRect()).filter(b=>b.width>2&&b.height>2);
  const bet=parts.length?{top:Math.min(...parts.map(b=>b.top)),left:Math.min(...parts.map(b=>b.left)),right:Math.max(...parts.map(b=>b.right))}:null;
  // What matters in a seat: the stack's number, the cards and the bet (a range measures the number, not its wider box).
  const stacksCovered=[...document.querySelectorAll('.table-player:not(.you-player) :is(.table-player-stack,.table-player-cards,.table-player-bet-value)')].filter(e=>{let b=e.getBoundingClientRect();if(!e.matches('.table-player-bet-value')){const g=document.createRange();g.selectNodeContents(e);b=g.getBoundingClientRect();}return b.width>=2&&b.height>=2&&inter(s,{x:b.left,y:b.top,w:b.width,h:b.height})>0;}).map(e=>(e.closest('.table-player').querySelector('.table-player-name')?.textContent.trim()||'seat')+' '+e.className.split(' ')[0].replace('table-player-',''));
  const tray=root.querySelector('.tray');
  return {vw,vh,bet,stacksCovered,unreachable,dock,seatsCovered,kind:surface.className.split(' ')[0],rect:{x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)},inViewport:r.left>=-.5&&r.top>=-.5&&r.right<=vw+.5&&r.bottom<=vh+.5,overlaps,covered,overflow,unnamed,small,
    tray:tray?{scrollable:tray.scrollHeight>tray.clientHeight,height:Math.round(tray.clientHeight)}:null,launch,verdict:root.querySelector('.verdict,.tk-verdict,.pill span')?.textContent.trim()};
})()`;
const LIST_PROBE=`(()=>{
  // Off-screen groups skip rendering (content-visibility:auto) and report placeholder geometry, so lay them all out first.
  const groups=[...document.querySelectorAll('.list .game')];groups.forEach(g=>g.style.contentVisibility='visible');
  const rows=[...document.querySelectorAll('.list .row')].filter(r=>r.getClientRects().length),rect=rows.map(r=>r.getBoundingClientRect());
  let overlaps=0;for(let i=1;i<rect.length;i++)if(rect[i].top<rect[i-1].bottom-.5&&rect[i].left<rect[i-1].right)overlaps++;
  const clipped=rows.filter(r=>r.scrollHeight>r.clientHeight+1||r.scrollWidth>r.clientWidth+1).length;
  let escaping=0;rows.forEach((r,i)=>{for(const c of r.children){const b=c.getBoundingClientRect();if(b.width&&(b.bottom>rect[i].bottom+.5||b.top<rect[i].top-.5||b.right>rect[i].right+.5||b.left<rect[i].left-.5))escaping++;}});
  // Restore lazy rendering only after every measurement, or later groups fall back to placeholder heights mid-probe.
  groups.forEach(g=>g.style.contentVisibility='');
  const heights=rect.map(b=>Math.round(b.height));return {rows:rows.length,overlaps,clipped,escaping,minHeight:Math.min(...heights),maxHeight:Math.max(...heights)};
})()`;
const PAGE_PROBE=`(()=>{
  const d=document.documentElement,visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('dialog:not([open])');
  const controls=[...document.querySelectorAll('button,input:not([type=file]),select,textarea,summary,a[href],[role=slider]')].filter(visible).filter(e=>!e.classList.contains('skip'));
  const name=e=>e.getAttribute('aria-label')||(e.getAttribute('aria-labelledby')&&document.getElementById(e.getAttribute('aria-labelledby'))?.textContent)||e.labels?.[0]?.textContent||e.textContent.trim()||e.title||e.placeholder;
  const textOverflow=[...document.querySelectorAll('.hand-head,.stage,.transport,.notebook>section,.index-head,.masthead,.seats,.moves,.seat,.move,.decision,.kv,.dlg,.row,.game-toggle')].filter(visible).filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className.split(' ')[0]);
  return {hOverflow:Math.max(0,d.scrollWidth-d.clientWidth),textOverflow,unnamed:controls.filter(e=>!String(name(e)||'').trim()).map(e=>e.outerHTML.slice(0,100)),
    small:controls.filter(e=>{if(['range','checkbox'].includes(e.type))return false;const b=e.getBoundingClientRect();return b.width<24||b.height<24;}).map(e=>String(name(e)||'?').trim().slice(0,24)+' '+Math.round(e.getBoundingClientRect().width)+'x'+Math.round(e.getBoundingClientRect().height))};
})()`;

/* Design guard: no accent stripes (inset shadows, thick left borders, thin coloured pseudo-bars),
 * no uppercase micro-labels and no monospace type anywhere Atlas renders (the PokerNow look's buttons and header
 * line copy PokerNow's own uppercase style). Fixture labels are excluded. */
const STYLE_PROBE=root=>`(()=>{
  const root=${root},seen={stripes:new Set(),upper:new Set(),mono:new Set()};
  const desc=e=>typeof e.className==='string'&&e.className.trim()?'.'+e.className.trim().split(/\\s+/)[0]:e.tagName.toLowerCase();
  for(const e of root.querySelectorAll('*')){
    if(e.closest('[data-fixture],#qa-label')||!e.getClientRects().length)continue;
    const cs=getComputedStyle(e);if(cs.visibility==='hidden')continue;
    if(/inset/.test(cs.boxShadow))seen.stripes.add(desc(e)+' inset shadow');
    if(parseFloat(cs.borderLeftWidth)>1.5&&cs.borderLeftStyle!=='none')seen.stripes.add(desc(e)+' left border');
    for(const pseudo of ['::before','::after']){const ps=getComputedStyle(e,pseudo);if(!ps.content||ps.content==='none'||ps.content==='normal')continue;const w=parseFloat(ps.width),h=parseFloat(ps.height);if(w>0&&w<=6&&h>=12&&!/rgba\\(0, 0, 0, 0\\)|transparent/.test(ps.backgroundColor))seen.stripes.add(desc(e)+pseudo);}
    const text=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
    // The PokerNow look mirrors PokerNow's uppercase buttons and table labels; anywhere else uppercase is a micro-label.
    if(text&&cs.textTransform==='uppercase'&&!(e.closest('.atlas[data-theme=pokernow]')&&e.closest('button,.ctx')))seen.upper.add(desc(e));
    if(text&&/mono|courier|menlo|consolas/i.test(cs.fontFamily))seen.mono.add(desc(e));
  }
  return {stripes:[...seen.stripes].slice(0,8),upper:[...seen.upper].slice(0,8),mono:[...seen.mono].slice(0,8)};
})()`;
async function styleAsserts(p,label,root='document'){
  const r=await p.eval(STYLE_PROBE(root));
  check(`${label}: no accent stripes`,!r.stripes.length,r.stripes);
  check(`${label}: no uppercase micro-labels or monospace type`,!r.upper.length&&!r.mono.length,r);
}

/* ---------- Helpers ---------- */
const verdictReady=`(()=>{const r=${HUD};const v=r?.querySelector('.verdict,.tk-verdict');const t=v?.textContent||'';return /Solving|Preparing|Catching|Reading/.test(t)?'':t;})()`;
async function hudPage(b,{w,h,dpr=1,font=0},query='?clean'){
  const p=await b.page();await p.viewport(w,h,{dpr});if(font)await p.fontSize(font);
  // Start every scenario from default HUD preferences (an earlier scenario may have minimised it).
  await p.goto(BASE+'/tests/preview/hand5.json');await p.eval(`localStorage.removeItem('atlas:preferences')`);
  await p.goto(BASE+'/games/atlas-preview'+query);
  await p.waitFor(`!!document.getElementById('pokernow-atlas')?.shadowRoot?.querySelector('[data-placed] .panel,[data-placed] .ticker,[data-placed] .pill')||!!document.getElementById('pokernow-atlas')?.shadowRoot?.querySelector('.atlas[data-placed]')`);
  return p;
}
const PRESET_STREET={flop:'Flop',turn:'Turn',river:'River',bet:'River',preflop:'Preflop',multi:'Flop',ahead:'Flop',review:'River',refused:'Preflop',dead:'Preflop',deadlog:'Preflop',replay:'River'};
async function preset(p,name){
  const state=await p.eval(`window.__qa.preset(${JSON.stringify(name)})`);
  await p.eval(`window.__atlasPreview.forcePoll()`);
  // Wait until the header shows the new hand number and street (wide layouts), then for a settled verdict.
  const want=JSON.stringify(['#'+state.hand,PRESET_STREET[name]||'']);
  await p.waitFor(`(()=>{const ctx=${HUD}.querySelector('.ctx');if(!ctx)return true;const [hand,street]=${want};return ctx.textContent.includes(hand)&&ctx.textContent.includes(street);})()`,{timeout:15000}).catch(()=>{});
  await sleep(500);
  // The Simple guide may stand in while the solver works: a preset waits for the play that replaces it.
  await p.waitFor(`!/solver is still working on this spot/.test(${HUD}.querySelector('.live')?.textContent||'')`,{timeout:60000,interval:300}).catch(()=>{});
  return p.waitFor(verdictReady,{timeout:60000,interval:300});
}
async function hudClick(p,selector){
  const pt=await p.eval(`(()=>{const e=${HUD}.querySelector(${JSON.stringify(selector)});if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  if(!pt)throw new Error('HUD control not found: '+selector);await p.clickAt(pt.x,pt.y);await sleep(450);
}
async function hudAsserts(p,label,{trayOpen=false,allowCover=false}={}){
  await sleep(350);const r=await p.eval(HUD_PROBE);
  check(`${label}: HUD inside the viewport`,r.inViewport,r.rect);
  if(!trayOpen)check(`${label}: HUD clear of betting buttons, hero cards and board`,!r.overlaps.length&&!r.covered.length,{overlaps:r.overlaps,covered:r.covered,rect:r.rect});
  else if(allowCover)note(`${label}: open tray on a very short viewport`,{covered:r.covered});
  else check(`${label}: open tray leaves betting buttons and hero cards clickable`,!r.covered.filter(x=>x!=='board card').length,{covered:r.covered,rect:r.rect});
  check(`${label}: header, dock and Atlas button are on top and clickable`,!r.unreachable.length,r.unreachable);
  check(`${label}: no horizontal overflow inside the HUD`,!r.overflow.length,r.overflow);
  check(`${label}: every HUD control has an accessible name`,!r.unnamed.length,r.unnamed);
  check(`${label}: HUD controls are at least 24px`,!r.small.length,r.small);
  await styleAsserts(p,label,HUD);
  return r;
}
async function pageAsserts(p,label){
  const r=await p.eval(PAGE_PROBE);
  check(`${label}: no horizontal page overflow`,r.hOverflow===0,r.hOverflow);
  check(`${label}: no clipped text containers`,!r.textOverflow.length,r.textOverflow);
  check(`${label}: every control has an accessible name`,!r.unnamed.length,r.unnamed);
  check(`${label}: controls are at least 24px`,!r.small.length,r.small);
  await styleAsserts(p,label);
}
async function listAsserts(p,label){
  const r=await p.eval(LIST_PROBE);
  check(`${label}: ${r.rows} hand rows, none overlapping`,r.rows>0&&r.overlaps===0,r);
  check(`${label}: row content fits inside each row`,r.clipped===0&&r.escaping===0,r);
  return r;
}
async function journalDesign(p,label){
  const r=await p.eval(`(()=>{
    const brand=document.querySelector('.brand'),filters=[...document.querySelectorAll('#filters button')].filter(b=>b.getClientRects().length);
    const rows=[...document.querySelectorAll('.list .row')].filter(r=>r.getClientRects().length).slice(0,40);
    const top=e=>e?e.getBoundingClientRect().top:null;
    const misaligned=rows.filter(r=>{const n=top(r.querySelector('.num')),c=top(r.querySelector('.cards')),x=top(r.querySelector('.result'));return Math.abs(n-c)>1||(x!==null&&Math.abs(x-n)>1);}).length;
    const t=document.getElementById('note'),ts=t&&getComputedStyle(t);
    return {brand:brand?.textContent.trim(),logo:!!brand?.querySelector('svg,img'),filters:filters.length,filterRows:new Set(filters.map(b=>Math.round(b.getBoundingClientRect().top))).size,rows:rows.length,misaligned,note:t&&t.getClientRects().length?{border:ts.borderTopWidth+' '+ts.borderLeftWidth+' '+ts.borderRightWidth,resize:ts.resize}:null};
  })()`);
  check(`${label}: masthead is the word Atlas, with no logo`,r.brand==='Atlas'&&!r.logo,r);
  if(r.filters)check(`${label}: show filters stay on one line`,r.filterRows===1,r);
  if(r.rows)check(`${label}: hand number, cards and result line up in every row`,r.misaligned===0,r);
  if(r.note)check(`${label}: notes look like ruled paper, with no box border or resize handle`,r.note.border==='0px 0px 0px'&&r.note.resize==='none',r.note);
}
async function journal(b,{w,h,dpr=1,font=0},query=''){
  const p=await b.page();await p.viewport(w,h,{dpr});if(font)await p.fontSize(font);
  await p.goto(BASE+'/tests/preview/hand5.json');await p.eval(`localStorage.removeItem('atlas:preferences')`);
  await p.goto(BASE+'/extension/review.html'+query);
  await p.waitFor(`document.getElementById('list')?.getAttribute('aria-busy')==='false'`,{timeout:180000});
  return p;
}
async function pickHand(p,n){
  const ok=await p.eval(`(()=>{const r=[...document.querySelectorAll('.list .row')].find(r=>r.querySelector('.num').textContent==='#${n}');r?.click();return !!r;})()`);
  if(!ok)throw new Error('Hand #'+n+' not in list');await p.waitFor(`document.querySelector('.hand-title .hn')?.textContent.replace(/\\D/g,'')==='${n}'`);await sleep(250);
}
const atlasWarnings=p=>p.logs.filter(l=>/^warning: Atlas/.test(l));
// The play's colour on the card (PokerNow look): green when solved, yellow for an estimate or a stand-in.
const SOLVED='rgb(98, 207, 128)',ESTIMATE='rgb(242, 201, 76)';
const playColour=p=>p.eval(`(()=>{const v=${HUD}.querySelector('.live>.verdict:not(.quiet)');return v?getComputedStyle(v).color:'';})()`);
// The open card sits on the Atlas button: top-right corners within a pixel, and the button hidden under the card.
const meets=d=>!!d?.docked&&d.hidden&&Math.abs(d.card.x+d.card.w-d.button.x-d.button.w)<=1&&Math.abs(d.card.y-d.button.y)<=1;
const where=r=>({rect:r?.rect,bet:r?.bet,vw:r?.vw,docked:r?.dock?.docked});
const clickJ=(p,sel)=>p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;e.click();return true;})()`);

/* ---------- Scenarios ---------- */
const SIZES=[
  {name:'desktop 1440×900',file:'desktop-1440x900',w:1440,h:900,spot:'dock'},
  {name:'laptop 1280×800',file:'laptop-1280x800',w:1280,h:800,spot:'dock'},
  {name:'intermediate 1024×768',file:'intermediate-1024x768',w:1024,h:768,spot:'dock'},
  {name:'mobile 390×844',file:'mobile-390x844',w:390,h:844,narrow:true},
  {name:'landscape phone 844×390',file:'landscape-844x390',w:844,h:390,narrow:true,short:true},
  {name:'200% zoom (1280×800 window)',file:'zoom200-1280x800',w:640,h:400,dpr:2,narrow:true,short:true},
  {name:'24px default font (1280×800)',file:'font24-1280x800',w:1280,h:800,font:24,spot:'dock'},
];
async function hudScenarios(b){
  for(const size of SIZES){
    if(only&&!('hud '+size.file).includes(only))continue;
    console.log(`\nHUD · ${size.name}`);
    let p;
    try{p=await hudPage(b,size);
      const verdict=await preset(p,'bet');note(`${size.name}: facing-a-bet verdict from the real solver`,verdict);
      const first=await hudAsserts(p,`HUD ${size.name} compact`);
      await shot(p,`HUD ${size.file} 1 facing a bet`,`HUD, ${size.name}: river, facing a 30-chip bet. Real WASM solver output.`);
      if(!size.narrow){
        // Auto grows the card out of the Atlas button at every wide size: top-right corners together.
        check(`HUD ${size.name}: the open card grows out of the Atlas button, top-right corners together`,meets(first.dock),first.dock);
        check(`HUD ${size.name}: the card covers no player's stack, cards or bet`,!first.stacksCovered.length,first.stacksCovered);
        // A taller card (mixed strategy, not converged) must still clear the table, and the card should not hop sides between streets.
        await preset(p,'turn');const tall=await hudAsserts(p,`HUD ${size.name} taller turn card`);
        await preset(p,'bet');const again=await p.eval(HUD_PROBE);
        check(`HUD ${size.name}: the card keeps its side from street to street, and its anchored edge stays put once it fits`,Math.abs(tall.rect.x-first.rect.x)<4&&Math.abs(again.rect.x-first.rect.x)<4&&(Math.abs(again.rect.y-tall.rect.y)<4||Math.abs(again.rect.y+again.rect.h-tall.rect.y-tall.rect.h)<4),{bet:first.rect,turn:tall.rect,betAgain:again.rect});
      }
      if(size.narrow){await hudClick(p,'.tk-open');await hudAsserts(p,`HUD ${size.name} sheet`,{trayOpen:true,allowCover:!!size.short});await shot(p,`HUD ${size.file} 2 sheet`,`HUD, ${size.name}: expanded sheet; board echoed, betting buttons stay visible.`);}
      for(const id of ['model','players','hands','settings']){
        await hudClick(p,`.tab[data-tray="${id}"]`);
        const tr=await hudAsserts(p,`HUD ${size.name} ${id} tray`,{trayOpen:true,allowCover:!!size.short});
        if(!size.narrow)check(`HUD ${size.name} ${id} tray: the card stays on the Atlas button and grows downwards`,meets(tr.dock),tr.dock);
        if(['desktop-1440x900','mobile-390x844'].includes(size.file)||id==='model')await shot(p,`HUD ${size.file} 3 ${id} tray`,`HUD, ${size.name}: ${id} tray open.`);
      }
      await p.key('Escape');await sleep(300);if(size.narrow){await p.key('Escape');await sleep(300);}
      await p.key('Escape');await sleep(400);
      const mini=await p.eval(HUD_PROBE),L=mini.launch;
      check(`HUD ${size.name}: Escape minimises Atlas to its button`,mini.kind==='launch'&&L?.expanded==='false',{kind:mini.kind,launch:L});
      // The button joins PokerNow's column: same width, flush under it (portrait: beside it), and the same size as PokerNow's buttons.
      const flush=L&&(size.narrow&&L.column.w>L.column.h*1.5?Math.abs(L.box.y-L.button.y)<2&&L.box.x+L.box.w<=L.column.x+1:Math.abs(L.box.x-L.button.x)<1.5&&L.box.y>=L.column.y+L.column.h-2&&L.box.y<=L.column.y+L.column.h+6);
      check(`HUD ${size.name}: the Atlas button joins PokerNow's control column at the same size`,flush&&Math.abs(L.box.w-Math.max(24,L.button.w))<1.5,L);
      check(`HUD ${size.name}: minimised, the button shows the current play`,!!L?.readout&&L.readout.startsWith(verdict.split(/\s/)[0]),{readout:L?.readout,verdict});
      check(`HUD ${size.name}: the Atlas button stays clear of PokerNow controls`,!mini.overlaps.length&&!mini.covered.length&&mini.inViewport,mini);
      if(size.file==='desktop-1440x900')await shot(p,`HUD ${size.file} 4 minimised`,`HUD, ${size.name}: minimised to the Atlas button under PokerNow's controls, with the current play beside it.`);
      // The button reopens Atlas where it was.
      await hudClick(p,'.lb');const reopened=await p.eval(HUD_PROBE);
      check(`HUD ${size.name}: the Atlas button reopens the card`,reopened.kind!=='launch'&&reopened.launch?.expanded==='true',reopened.kind);
    }catch(e){check(`HUD ${size.name}: scenario completed`,false,e.message);if(p)await shot(p,`HUD ${size.file} FAILED`,'failure state').catch(()=>{});}
    if(p){check(`HUD ${size.name}: no page errors or Atlas warnings`,!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));await p.close();}
  }
}
async function hudStates(b){
  if(only&&!'hud states'.includes(only))return;
  console.log('\nHUD · solver states, honesty and safety (1440×900)');
  const p=await hudPage(b,{w:1440,h:900});
  try{
    const live=()=>p.eval(`${HUD}.querySelector('.live')?.textContent||''`);
    const flop=await preset(p,'flop'),flopText=await live();
    check('Without the Mac helper the flop gets the labelled Simple guide, never a solver strategy',/Simple\./.test(flopText)&&!/Complex|Too large/.test(flopText),flopText.slice(0,200));
    check('The Simple guide’s play is yellow',await playColour(p)===ESTIMATE,await playColour(p));
    await shot(p,'HUD state 1 flop simple guide','HUD: a heads-up flop without the Mac helper gets the Simple guide (equity against estimated ranges, compared with the price).');
    const pre=await preset(p,'preflop'),preText=await live();
    check('Preflop shows the labelled chart play with an exact size',/Raise to 50/.test(pre)&&/Chart\./.test(preText),preText.slice(0,200));
    check('The chart’s play is green',await playColour(p)===SOLVED,await playColour(p));
    await shot(p,'HUD state 2 preflop chart','HUD: preflop advice comes from the chart, labelled as a chart, with the exact raise size.');
    const multi=await preset(p,'multi'),multiText=await live();
    check('Three players get the labelled multiway model, never a solver strategy',/Multiway\./.test(multiText)&&!/Complex/.test(multiText),multiText.slice(0,200));
    check('The multiway model’s play is yellow',await playColour(p)===ESTIMATE,await playColour(p));
    await p.eval(`window.__qa.set({three:false})`);
    // The table is ahead of the log (the villain's bet is not logged yet): advice starts from the table at once.
    const started=Date.now(),ahead=await preset(p,'ahead'),aheadText=await live(),seconds=(Date.now()-started)/1000;
    check('When the table is ahead of the log, advice starts from the table instead of waiting',/Call|Fold|Raise|All-in/.test(ahead)&&!/Catching/.test(aheadText),{ahead,seconds,text:aheadText.slice(0,120)});
    note('Seconds from the bet appearing to advice (table ahead of the log)',seconds.toFixed(1));
    // PokerNow refuses this hand's log for a while (429): the table's own record of the hand, followed from the deal,
    // gives the chart play at once.
    const refusedAt=Date.now(),refused=await preset(p,'refused'),refusedText=await live(),refusedSeconds=(Date.now()-refusedAt)/1000;
    check('When PokerNow refuses the hand log, advice comes from the table’s own record of the hand',/Raise to 50/.test(refused)&&/Chart\./.test(refusedText)&&!/Catching/.test(refusedText),{refused,refusedSeconds,text:refusedText.slice(0,160)});
    note('Seconds from the deal to advice while PokerNow refuses the log',refusedSeconds.toFixed(1));
    const river=await preset(p,'river'),riverText=await live();note('River verdict',river);
    check('The solver’s finished play is green',/Complex\. Solved strategy/.test(riverText)?await playColour(p)===SOLVED:await playColour(p)===ESTIMATE,{colour:await playColour(p),text:riverText.slice(0,80)});
    await p.eval(`window.__qa.set({turn:false})`);await sleep(900);
    // Between turns the card may show the decision you just made, but only inside its labelled review block.
    const wait=await p.eval(`(()=>{const r=${HUD},live=[...r.querySelectorAll('.verdict')].filter(v=>!v.closest('.review')).map(v=>v.textContent.trim());return {status:[...r.querySelectorAll('p.status')].map(s=>s.textContent).join('|'),live,review:r.querySelector('.review .rpos')?.textContent||''};})()`);
    check('Not your turn: waiting state, no stale advice',/Waiting for your turn/.test(wait.status+wait.live.join('|'))&&wait.live.every(t=>/^Waiting for your turn/.test(t)),wait);
    // The turn that just ended was timed for the speed log, from the frame that showed it to Atlas's play.
    const timed=await p.eval(`(async()=>((await chrome.storage.local.get('atlas:speed'))['atlas:speed']||[]).map(e=>({street:e.street,hand:e.hand,first:e.firstMs,firstWas:e.firstWas,exact:e.exactMs,turn:e.turnMs,method:e.method,table:e.fromTable})))()`);
    const rivers=timed.filter(e=>e.street==='River'&&Number.isFinite(e.first));
    // The first play may be the Simple guide shown while the solver works (firstWas); the exact play then may come after.
    check('Each decision is timed for the speed log: the river got its play within the turn, with how it was made',rivers.length>0&&rivers.every(e=>e.first<=e.turn&&(e.exact>=e.first||e.exact===null&&!!e.firstWas)&&!!e.method),timed.slice(-3));
    note('Seconds from your turn showing to Atlas’s play, river (fixture)',rivers.length?(rivers.at(-1).first/1000).toFixed(1):null);
    // A table drawn in two steps (the turn card lands 0.3 s after your seat is marked) is still one decision: timed from
    // the mark, with the change counted, and the play waits for the settled spot.
    const speedList=`(async()=>(await chrome.storage.local.get('atlas:speed'))['atlas:speed']||[])()`;
    const drawnFrom=await p.eval(`${speedList}.then(l=>l.length)`);
    await p.eval(`window.__qa.preset('turn');window.__qa.set({board:['8h','9d','8s']})`);await sleep(300);
    await p.eval(`window.__qa.set({board:['8h','9d','8s','Ah']})`);await sleep(200);
    const drawnPlay=await p.waitFor(verdictReady,{timeout:60000,interval:200});await sleep(400);
    await p.eval(`window.__qa.set({turn:false})`);await sleep(900);
    const drawn=await p.eval(`${speedList}.then(l=>l.slice(${drawnFrom}).map(e=>({street:e.street,hand:e.hand,first:e.firstMs,turn:e.turnMs,seen:e.seenMs,changes:e.changes,settled:e.settledMs,moved:e.movedMs})))`);
    const drawnLine=drawn.length?await p.eval(`${speedList}.then(l=>globalThis.AtlasLog?.speedLine?.(l.at(-1))||'')`).catch(()=>''):'';
    check('A table still being drawn when your turn shows is one timed decision, from your seat being marked, with the change counted',drawn.length===1&&drawn[0].street==='Turn'&&drawn[0].hand===7&&drawn[0].changes>=1&&drawn[0].settled>=300&&Number.isFinite(drawn[0].seen)&&drawn[0].seen<=drawn[0].settled&&drawn[0].first>=drawn[0].settled+400&&drawn[0].first<=drawn[0].turn&&drawn[0].moved===null,{drawn,drawnPlay});
    note('Two-step table: seconds from your seat being marked to Atlas reading it, to the last change, and to the play (fixture)',drawn.length?[drawn[0].seen,drawn[0].settled,drawn[0].first].map(v=>(v/1000).toFixed(2)).join(' / '):null);
    if(drawnLine)note('Its speed line',drawnLine);
    await p.eval(`window.__qa.preset('river');window.__qa.set({turn:false})`);await sleep(600);
    // Auto-clear: a tray opened while waiting folds away when your turn starts if it would cover the table.
    await hudClick(p,'.tab[data-tray="settings"]');
    await p.eval(`window.__qa.set({turn:true})`);await p.waitFor(verdictReady,{timeout:60000});await sleep(900);
    const after=await p.eval(HUD_PROBE);check('Your turn starting keeps betting buttons and hero cards clickable',!after.covered.filter(x=>x!=='board card').length,after.covered);
    // Typing into an Atlas field must not reach PokerNow's single-key shortcuts.
    await p.eval(`window.__keys=[];document.addEventListener('keydown',e=>window.__keys.push(e.key));`);
    if(!(await p.eval(`!!${HUD}.querySelector('.tray #a-bet')`))){await hudClick(p,'.tab[data-tray="settings"]');}
    await p.eval(`${HUD}.querySelector('#a-bet').focus()`);await p.key('End');
    for(const ch of 'kfc')await p.key(ch,{text:ch});
    const leaked=await p.eval('window.__keys');check('Keys typed in Atlas settings never reach PokerNow shortcuts',!leaked.length,leaked);
    const value=await p.eval(`${HUD}.querySelector('#a-bet').value`);check('Typed text lands in the Atlas field',value.endsWith('kfc'),value);
    await p.eval(`${HUD}.querySelector('#a-bet').value='50%, a'`);
    // Re-render stability: focus and caret survive background updates.
    await p.eval(`(()=>{const i=${HUD}.querySelector('#a-raise');i.focus();i.setSelectionRange(1,1);})()`);
    await sleep(2600);
    const stable=await p.eval(`(()=>{const a=${HUD}.activeElement;return {id:a?.id,caret:a?.selectionStart};})()`);
    check('Background rerenders keep focus and caret in a settings field',stable.id==='a-raise'&&stable.caret===1,stable);
    await p.key('Escape');await sleep(300);
    // The card never moves: it always grows out of the Atlas button, and dragging its header does nothing.
    const before=await p.eval(HUD_PROBE),grab=await p.eval(`(()=>{const r=${HUD}.querySelector('.ctx').getBoundingClientRect();return {x:r.left+12,y:r.top+r.height/2,handles:${HUD}.querySelectorAll('[data-drag]').length};})()`);
    await p.mouse('mouseMoved',grab.x,grab.y);await p.mouse('mousePressed',grab.x,grab.y);
    await p.mouse('mouseMoved',grab.x-160,grab.y+40,{buttons:1});await p.mouse('mouseMoved',grab.x-320,grab.y+80,{buttons:1});await p.mouse('mouseReleased',grab.x-320,grab.y+80);await sleep(500);
    const still=await p.eval(HUD_PROBE);
    check('Dragging the header leaves the card where it is, growing out of the Atlas button',!grab.handles&&meets(still.dock)&&Math.abs(still.rect.x-before.rect.x)<=1&&Math.abs(still.rect.y-before.rect.y)<=1,{before:before.rect,after:still.rect,dock:still.dock,handles:grab.handles});
    // Night theme, XL text and long names.
    await hudClick(p,'.tab[data-tray="settings"]');await hudClick(p,'[data-pref="look"][data-value="night"]');await hudClick(p,'[data-pref="scale"][data-value="1.25"]');
    const applied=await p.eval(`({theme:${HUD}.querySelector('.atlas').dataset.theme,scale:${HUD}.querySelector('.atlas').style.getPropertyValue('--scale')})`);
    check('Theme and text-size settings apply immediately',applied.theme==='night'&&applied.scale==='1.25',applied);
    await hudClick(p,'.tab[data-tray="settings"]');await sleep(500);
    await hudAsserts(p,'HUD night + XL text');await shot(p,'HUD state 3 night XL text','HUD: Night theme at XL text size.');
    await p.eval(`window.__qa.set({long:true})`);await sleep(900);await hudClick(p,'.tab[data-tray="players"]');await hudClick(p,'.prow');
    await hudAsserts(p,'HUD long names + 8-digit stacks, players tray',{trayOpen:true});await shot(p,'HUD state 4 long names','HUD: very long player names and 8-digit stacks wrap without overflow.');
  }catch(e){check('HUD states scenario completed',false,e.message);await shot(p,'HUD states FAILED','failure state').catch(()=>{});}
  check('HUD states: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));
  await p.close();
}
/* November 8, 2026: a solve still running for a spot you had left held up every spot after it (hand #37: no play
   preflop, on the flop or on the turn). And a slow heads-up spot showed nothing until the solver finished. */
async function hudStaleSpot(b){
  if(only&&!'hud stale spot'.includes(only))return;
  console.log('\nHUD · a spot you left never holds up the next, and the Simple guide stands in meanwhile (1440×900)');
  const p=await hudPage(b,{w:1440,h:900});
  try{
    const live=()=>p.eval(`${HUD}.querySelector('.live')?.textContent||''`);
    // The turn's solve is held back 8 s (then the browser solver works on it); the Simple guide shows after a second.
    await p.eval(`window.__solveDelay=8000;window.__qa.preset('turn')`);await p.eval(`window.__atlasPreview.forcePoll()`);
    const guide=await p.waitFor(`(()=>{const t=${HUD}.querySelector('.live')?.textContent||'';return /Simple\./.test(t)?t:'';})()`,{timeout:8000,interval:100}).catch(()=>'');
    check('A slow heads-up spot gets the labelled Simple guide while the solver works',/Simple\./.test(guide)&&/solver is still working on this spot/.test(guide),guide.slice(0,240));
    check('The Simple guide standing in while the solver works is yellow',await playColour(p)===ESTIMATE,await playColour(p));
    await shot(p,'HUD state Simple guide while solving','HUD: a heads-up turn the solver is still working on shows the Simple guide, labelled, until the solver’s play replaces it.');
    // You act on the turn; the next hand's preflop spot comes while that solve is still running.
    await p.eval(`window.__qa.set({turn:false})`);await sleep(300);
    const at=Date.now();await p.eval(`window.__qa.preset('preflop')`);
    const next=await p.waitFor(`(()=>{const t=${verdictReady};return /Raise to 50/.test(t||'')?t:'';})()`,{timeout:30000,interval:100}).catch(()=>'');
    const seconds=(Date.now()-at)/1000;
    check('A solve still running for a spot you left does not hold up the next one',/Raise to 50/.test(next)&&seconds<3,{next,seconds});
    note('Seconds to the next spot’s play while an earlier solve was still running (fixture)',seconds.toFixed(2));
    // On your turn, the stand-in is yellow until the solver's play replaces it, in green.
    await p.eval(`window.__solveDelay=3000;window.__qa.preset('river')`);await p.eval(`window.__atlasPreview.forcePoll()`);
    const stand=await p.waitFor(`(()=>{const t=${HUD}.querySelector('.live')?.textContent||'';return /solver is still working on this spot/.test(t)?t:'';})()`,{timeout:8000,interval:100}).catch(()=>''),standColour=await playColour(p);
    const solved=await p.waitFor(`(()=>{const t=${HUD}.querySelector('.live')?.textContent||'';return /Complex\\./.test(t)?t:'';})()`,{timeout:40000,interval:200}).catch(()=>'');
    check('A stand-in is yellow until the solver’s play replaces it, in green',!!stand&&standColour===ESTIMATE&&/Complex\. Solved strategy/.test(solved)&&await playColour(p)===SOLVED,{standColour,colour:await playColour(p),text:solved.slice(0,120)});
    check('No page errors',!p.errors.length,p.errors.slice(0,3));
  }finally{await p.close();}
}
/* The hand after a player busts from the small blind: PokerNow puts the button on the empty seat and names no
   dealer. On November 8, 2026 such a hand got no play for the user's pocket aces in 8.9 s: Atlas's record refused it,
   and Atlas's reader dropped PokerNow's log of it. */
async function hudDeadButton(b){
  if(only&&!'hud dead button'.includes(only))return;
  console.log('\nHUD · the hand after a bust: the button on an empty seat (1440×900)');
  const p=await hudPage(b,{w:1440,h:900});
  try{
    const live=()=>p.eval(`${HUD}.querySelector('.live')?.textContent||''`),ctx=()=>p.eval(`${HUD}.querySelector('.ctx')?.textContent||''`);
    // Hand 15: Atlas sees the deal, with Third Seat (before the small blind) to act first. PokerNow refuses the log
    // for a while, so your play can only come from Atlas's own record of the hand.
    await p.eval(`window.__qa.preset('dead')`);await p.eval(`window.__atlasPreview.forcePoll()`);await sleep(700);
    const at=Date.now();await p.eval(`window.__qa.set({actor:null,thirdFolded:true,turn:true})`);
    const verdict=await p.waitFor(`(()=>{const t=${verdictReady};return t&&!/Waiting/.test(t)?t:'';})()`,{timeout:15000,interval:100}).catch(()=>''),seconds=(Date.now()-at)/1000,text=await live(),seat=await ctx();
    check('A dead button: your play comes from Atlas’s record of the table at once',/Chart\./.test(text)&&!/Catching/.test(text)&&seconds<3,{verdict,seconds,text:text.slice(0,160)});
    check('A dead button: the card names your seat, the small blind',/SB$/.test(seat.trim()),seat);
    note('Seconds from your turn to the play in a dead-button hand (fixture)',seconds.toFixed(2));
    // Hand 16: Atlas first sees the hand after Third Seat's fold, so it has no record of it; the play comes from
    // PokerNow's log, whose first line names no dealer.
    const from=Date.now(),logged=await preset(p,'deadlog'),loggedText=await live(),loggedSeconds=(Date.now()-from)/1000;
    check('A dead button: PokerNow’s log of the hand is read when Atlas has no record of it',/Chart\./.test(loggedText)&&!/Catching/.test(loggedText),{logged,loggedSeconds,text:loggedText.slice(0,160)});
    note('Seconds to the play from PokerNow’s log in a dead-button hand (fixture)',loggedSeconds.toFixed(2));
    // Once PokerNow lets the log of hand 15 through, it agrees with the record: nothing differs, nothing unread.
    await sleep(4500);await p.eval(`window.__atlasPreview.forcePoll()`);await sleep(800);
    const warned=await p.eval(`AtlasLog.entries().then(list=>list.map(e=>e.message).filter(m=>/differs|does not read|never had/.test(m)))`);
    check('A dead button: PokerNow’s log agrees with Atlas’s record, and every log is read',!warned.length,warned.slice(0,3));
    const speed=await p.eval(`chrome.storage.local.get('atlas:speed').then(s=>(s['atlas:speed']||[]).filter(e=>e.hand===15).map(e=>AtlasLog.speedLine(e)))`).catch(e=>[e.message]);
    if(!speed.length)note('Speed log (all hands)',await p.eval(`chrome.storage.local.get('atlas:speed').then(s=>(s['atlas:speed']||[]).map(e=>AtlasLog.speedLine(e)))`).catch(e=>e.message));
    check('A dead button: the speed log says the play came from the table',speed.length===1&&/: play in [\d.]+ s \(Chart, from the table/.test(speed[0]),speed);
  }catch(e){check('HUD dead button: scenario completed',false,e.message);}
  check('HUD dead button: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));
  await p.close();
}
/* A street that began three-handed and is heads-up after a fold, before your decision. Until 1.12.3 it got the Simple
   guide as its final answer; on November 8, 2026 the user chose to have the solver take it ("let's go with that"):
   the street is solved as if only the two players left had played it, and the play is shown as an estimate. */
async function hudReplayedStreet(b){
  if(only&&!'hud replayed street'.includes(only))return;
  console.log('\nHUD · a river that began three-handed, heads-up after a fold (1440×900)');
  const p=await hudPage(b,{w:1440,h:900});
  try{
    const live=()=>p.eval(`${HUD}.querySelector('.live')?.textContent||''`);
    const at=Date.now(),verdict=await preset(p,'replay'),text=await live(),seconds=(Date.now()-at)/1000;
    check('A street that began three-handed and is heads-up after a fold gets the solver’s play, not the Simple guide as its answer',/Complex\./.test(text)&&!/Simple\./.test(text)&&/Call|Fold|Raise|All-in/.test(verdict),{verdict,text:text.slice(0,200)});
    check('The card says who folded and that the street is solved as if only the two players left had played it',/Complex\. Third Seat folded, so this street is solved as if only you and River Test had played it\./.test(text),text.slice(0,240));
    check('A replayed street’s play is yellow, an estimate, though the solve converged',await playColour(p)===ESTIMATE,await playColour(p));
    note('Seconds to the replayed river’s play (fixture, browser solver)',seconds.toFixed(1));
    await shot(p,'HUD state replayed street','HUD: a river that began three-handed is heads-up after a fold; the solver takes it as if only the two players left had played it, shown in yellow as an estimate.');
    await hudClick(p,'[data-tray="model"]');await sleep(300);
    const sheet=await p.eval(`${HUD}.querySelector('.tray')?.textContent||${HUD}.textContent`);
    check('The model sheet says why a replayed street is an estimate',/as if only you and River Test had played it\. A bet made while more players were in usually means a stronger hand than the solver assumes/.test(sheet),sheet.slice(0,300));
    await hudClick(p,'[data-tray="model"]');
    // The speed log marks the play, so atlas.log shows how often these spots come up and how long they take.
    await p.eval(`window.__qa.set({turn:false})`);await sleep(900);
    const speed=await p.eval(`chrome.storage.local.get('atlas:speed').then(s=>(s['atlas:speed']||[]).filter(e=>e.hand===17).map(e=>AtlasLog.speedLine(e)))`).catch(e=>[e.message]);
    check('The speed log marks the play as solved as if heads-up',speed.length===1&&/\(Complex, as if heads-up, this browser, from PokerNow’s log/.test(speed[0]),speed);
  }catch(e){check('HUD replayed street: scenario completed',false,e.message);}
  check('HUD replayed street: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));
  await p.close();
}
/* Who sits where. Until November 16, 2026 PokerNow linked each player's name to their page, and Atlas read the seat's
   player ID from that link. PokerNow then made names plain text: Atlas found no players, gave no plays for two
   sessions, and neither its card nor its log said anything. The ID now comes through Atlas's page bridge
   (hand-number.js); a table whose seats cannot be identified says so on the card and in the error log. */
async function hudSeats(b){
  if(only&&!'hud seats'.includes(only))return;
  console.log('\nHUD · names as plain text, and a table whose seats cannot be identified (1440×900)');
  const p=await hudPage(b,{w:1440,h:900});
  try{
    const live=()=>p.eval(`${HUD}.querySelector('.live')?.textContent||''`);
    const unread=()=>p.eval(`AtlasLog.entries().then(list=>list.filter(e=>/does not say who sits/.test(e.message)).map(e=>e.level+' ×'+e.count+': '+e.message))`);
    const layout=await p.eval(`({links:document.querySelectorAll('.table-player-name a').length,names:document.querySelectorAll('.table-player:not(.table-player-seat) .table-player-name-text').length,bridge:Object.keys(JSON.parse(document.documentElement.getAttribute('data-atlas-seats')||'{}')).length})`);
    check('The fixture draws names as PokerNow does now: plain text, with no link to the player’s page',layout.links===0&&layout.names>=3,layout);
    check('Atlas’s page bridge lists every seat’s player',layout.bridge===layout.names,layout);
    const verdict=await preset(p,'bet'),text=await live();
    check('With names as plain text, Atlas identifies the seats and gives its play',/Complex\./.test(text)&&/Call|Fold|Raise|All-in/.test(verdict),{verdict,text:text.slice(0,160)});
    // A player renamed on the page a moment before the bridge catches up: the table is read again, not blanked.
    await p.eval(`document.querySelector('.table-player-2 .table-player-name-text').textContent='River Test II'`);await sleep(600);
    const during=await live();await p.eval(`window.__qa.apply()`);await sleep(600);
    check('A seat the bridge is a moment behind on keeps the play on the card',/Complex\./.test(during)&&!/Cannot read|Reading the table/.test(during),during.slice(0,160));
    check('…and nothing is logged for it',!(await unread()).length,await unread());
    // PokerNow's page stops carrying the IDs where the bridge reads them.
    const at=Date.now();await p.eval(`window.__qa.set({lost:true})`);
    const said=await p.waitFor(`/Cannot read this table/.test(${HUD}.querySelector('.live')?.textContent||'')`,{timeout:8000,interval:100}).then(()=>true,()=>false),seconds=(Date.now()-at)/1000,lost=await live();
    check('A table whose seats cannot be identified says so on the card, with no play',said&&/PokerNow’s page does not say who sits in each seat/.test(lost)&&!/Complex\.|Call|Fold|Raise/.test(lost),{seconds,text:lost.slice(0,200)});
    await sleep(2600);const logged=await unread();
    check('…and the error log has one warning that counts the seats',logged.length===1&&/^warn ×1: PokerNow’s page does not say who sits in (\d+) of its \1 occupied seats, so Atlas cannot read this table and gives no plays/.test(logged[0]),logged);
    await shot(p,'HUD state unread table','HUD: PokerNow’s page no longer says who sits in each seat, so the card says it cannot read the table instead of staying silent; the error log has the same line.');
    await hudAsserts(p,'Unread table');
    // The IDs are back (an Atlas update, or PokerNow's page): the play returns without a reload.
    await p.eval(`window.__qa.set({lost:false})`);
    const back=await p.waitFor(`(()=>{const t=${verdictReady};return t&&!/Cannot|Waiting/.test(t)?t:'';})()`,{timeout:15000,interval:100}).catch(()=>''),again=await live();
    check('When the seats can be identified again the play is back',/Complex\./.test(again)&&/Call|Fold|Raise|All-in/.test(back),{back,text:again.slice(0,160)});
  }catch(e){check('HUD seats: scenario completed',false,e.message);}
  check('HUD seats: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));
  await p.close();
  // The table as PokerNow drew it before: names that link to the player's page still identify the seats.
  const q=await hudPage(b,{w:1440,h:900},'?clean&names=links');
  try{
    const layout=await q.eval(`({links:document.querySelectorAll('.table-player-name a').length,names:document.querySelectorAll('.table-player-name-text').length})`);
    const verdict=await preset(q,'bet'),text=await q.eval(`${HUD}.querySelector('.live')?.textContent||''`);
    check('Names that link to the player’s page (PokerNow before November 16) still give a play',layout.links>=3&&layout.names===0&&/Complex\./.test(text)&&/Call|Fold|Raise|All-in/.test(verdict),{layout,verdict,text:text.slice(0,160)});
  }catch(e){check('HUD seats, linked names: scenario completed',false,e.message);}
  check('HUD seats, linked names: no page errors or Atlas warnings',!q.errors.length&&!atlasWarnings(q).length,[...q.errors,...atlasWarnings(q)].slice(0,3));
  await q.close();
}
async function hudLargeText(b){
  if(only&&!'hud large text'.includes(only))return;
  console.log('\nHUD · 24px default font at 1024×768 (large text on a mid-size window)');
  const p=await hudPage(b,{w:1024,h:768,font:24});
  try{await preset(p,'turn');const r=await hudAsserts(p,'HUD large text 1024');
    check('Large text on a mid-size window switches to the one-line ticker',r.kind==='ticker',r.kind);
    await shot(p,'HUD large-text-1024x768 1 ticker','HUD, 1024×768 with a 24px default font: the card would be too wide, so the ticker is used.');
  }catch(e){check('HUD large text scenario completed',false,e.message);}
  check('HUD large text: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));await p.close();
}
async function hudDealing(b){
  if(only&&!'hud dealing'.includes(only))return;
  console.log('\nHUD · flop mid-flip and hand changeover (1440×900)');
  const p=await hudPage(b,{w:1440,h:900});
  try{
    await sleep(1500);
    // Record every equity request the HUD makes, and whether the engine would accept it.
    await p.eval(`(()=>{window.__sims=[];const run=PokerAtlas.simulate;PokerAtlas.simulate=i=>{window.__sims.push({board:i.board,problem:PokerAtlas.problem(i)});return run(i);};})()`);
    const frame=async next=>{await p.eval(`window.__qa.set(${JSON.stringify(next)})`);await sleep(900);return p.eval('window.__sims.splice(0)');};
    const one=await frame({hand:10,board:['Kd']}),two=await frame({hand:10,board:['Kd','7c']}),flop=await frame({hand:10,board:['Kd','7c','2s']});
    check('A flop caught mid-flip sends no equity request',!one.length&&!two.length,{one,two});
    check('The settled flop gets its equity estimate',flop.length===1&&!flop[0].problem,flop);
    // Hand #11 starts while hand #10's board still shows a card now in your hand (Q♥).
    const stale=await frame({hand:11,board:['Qh','7c','2s']}),next=await frame({hand:11,board:['Ad','Jc','3s']});
    check('The last hand’s board beside new hole cards sends no equity request',!stale.length,stale);
    check('The next real board is estimated again',next.length===1&&!next[0].problem,next);
    const warned=p.logs.filter(l=>/^warning: Atlas|^error/.test(l));
    check('Dealing and changeover frames log no warnings',!warned.length,warned);
  }catch(e){check('HUD dealing scenario completed',false,e.message);}
  check('HUD dealing: no page errors',!p.errors.length,p.errors.slice(0,3));await p.close();
}
async function hudLifecycle(b){
  if(only&&!'hud lifecycle'.includes(only))return;
  console.log('\nHUD · games opened and left without a page load, and a disconnected copy (1440×900)');
  const p=await hudPage(b,{w:1440,h:900});
  try{
    // Without PokerNow's control column (a layout Atlas does not recognise), minimising falls back to the floating pill.
    // The docked card moves to clear space once the column (its anchor) is gone, so minimise after it has moved.
    await p.eval(`document.querySelector('.top-right-buttons').style.display='none'`);await sleep(2600);await hudClick(p,'[data-act="minimize"]');await sleep(600);
    const fallback=await p.eval(HUD_PROBE);
    check('Without PokerNow\u2019s control column, Atlas minimises to a floating pill instead',fallback.kind==='pill'&&!fallback.launch,fallback.kind);
    await p.eval(`document.querySelector('.top-right-buttons').style.display=''`);await sleep(2600);
    const back=await p.eval(HUD_PROBE);
    check('When the column returns, the pill gives way to the Atlas button',back.kind==='launch'&&!!back.launch,back.kind);
    await hudClick(p,'.lb');await sleep(400);
    const has=`!!document.getElementById('pokernow-atlas')`;
    await p.eval(`history.pushState({},'','/start-game')`);await sleep(3000);
    check('Leaving the game without a page load removes the HUD',!(await p.eval(has)));
    await p.eval(`history.pushState({},'','/games/atlas-preview?clean')`);
    const fresh=await p.waitFor(`!!document.getElementById('pokernow-atlas')?.shadowRoot?.querySelector('[data-placed] .panel,[data-placed] .ticker')`,{timeout:15000}).then(()=>true,()=>false);
    check('Opening a game without a page load starts a fresh HUD',fresh&&(await p.eval(`document.querySelectorAll('#pokernow-atlas').length`))===1);
    // Reloading the extension leaves open tabs with a copy Chrome no longer answers (no runtime id).
    await p.eval(`chrome.runtime.id=undefined`);await sleep(3000);
    const text=await p.eval(`document.getElementById('pokernow-atlas')?.shadowRoot?.querySelector('.atlas')?.textContent||''`);
    check('A disconnected copy replaces its advice with a reload prompt',/Reload this tab/.test(text)&&!/Too large|Pot\d/.test(text),text.slice(0,200));
    await p.eval(`window.__qa.preset('turn')`);await sleep(2500);
    const after=await p.eval(`document.getElementById('pokernow-atlas')?.shadowRoot?.querySelector('.atlas')?.textContent||''`);
    check('After disconnecting it no longer reacts to the table',after===text,{before:text.slice(0,80),after:after.slice(0,80)});
  }catch(e){check('HUD lifecycle scenario completed',false,e.message);}
  check('HUD lifecycle: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));await p.close();
}
/* The card grows out of the Atlas button and folds back into it; a player seated under the button moves it aside. */
const OPEN_PROBE=`(()=>{const r=${HUD};r.querySelector('.lb').click();const panel=r.querySelector('.panel');if(!panel)return {panel:false};
  const a=panel.getAnimations()[0],k=a?.effect.getKeyframes()||[],c={width:panel.offsetWidth,height:panel.offsetHeight},b=r.querySelector('.lb').getBoundingClientRect(),o=getComputedStyle(panel).transformOrigin.split(' ').map(parseFloat);
  const m=String(k[0]?.transform||'').match(/^scale\\(([\\d.]+), ([\\d.]+)\\)/);
  return {panel:true,running:!!a,from:k[0]?.transform||'',to:k.at(-1)?.transform||'',sx:m?+m[1]:null,sy:m?+m[2]:null,expect:{sx:b.width/c.width,sy:b.height/c.height},topRight:Math.abs(o[0]-c.width)<1&&Math.abs(o[1])<1};})()`;
const CLOSE_PROBE=`(()=>{const r=${HUD};r.querySelector('.panel [data-act="minimize"]').click();const a=r.querySelector('.panel')?.getAnimations()[0],k=a?.effect.getKeyframes()||[];return {running:!!a,to:k.at(-1)?.transform||''};})()`;
/* The user's own window: 2000×977 with a full ring, where a seat sits right above the betting buttons. */
async function hudFullTable(b){
  if(only&&!'hud full table'.includes(only))return;
  console.log('\nHUD · a full table (2000×977): the card still grows out of the Atlas button');
  const p=await hudPage(b,{w:2000,h:977});
  const bottom=r=>r.rect.y+r.rect.h;
  try{
    await p.eval(`window.__qa.set({full:true,turn:false})`);await sleep(2600);
    const wait=await p.eval(HUD_PROBE);
    const turn=await preset(p,'bet').then(()=>p.eval(`window.__qa.set({full:true})`)).then(()=>sleep(2600)).then(()=>p.eval(HUD_PROBE));
    check('Full table: the open card grows out of the Atlas button, top-right corners together, whatever seats sit beside it',meets(turn.dock),{dock:turn.dock,seats:turn.seatsCovered});
    check('Full table: the card covers no betting button, board card, your cards or PokerNow control',!turn.overlaps.length&&!turn.covered.length&&bottom(turn)<=turn.bet.top+.5,{overlaps:turn.overlaps,covered:turn.covered,rect:turn.rect,bet:turn.bet});
    check('The card does not move when your turn starts',meets(wait.dock)&&Math.abs(wait.rect.x-turn.rect.x)<=1&&Math.abs(wait.rect.y-turn.rect.y)<=1,{wait:wait.rect,turn:turn.rect});
    await shot(p,'HUD full table 1 card on the button','HUD, 2000×977, full table: the card grows out of the Atlas button as at a heads-up table. It may cover the end of a seat beside the button, never PokerNow’s controls, the board, your cards or the betting buttons.');
    // Trays lengthen the card downwards, down to the betting area at most.
    for(const id of ['players','settings']){
      await hudClick(p,`.tab[data-tray="${id}"]`);const tr=await p.eval(HUD_PROBE);
      check(`Full table, ${id} tray: the card stays on the Atlas button and grows downwards, clear of the buttons`,meets(tr.dock)&&!tr.covered.length&&!tr.overlaps.length,{dock:tr.dock,covered:tr.covered,overlaps:tr.overlaps});
      if(id==='settings'){
        const tray=await p.eval(`(()=>{const r=${HUD}.querySelector('.tray');return {heads:[...r.querySelectorAll('h3')].map(h=>h.textContent),text:r.textContent.replace(/\\s+/g,' '),all:r.querySelector('[data-act="all-settings"]')?.textContent||'',selects:r.querySelectorAll('select').length,files:r.querySelectorAll('input[type=file]').length};})()`);
        check('The card’s settings hold only the solver model and the card’s look, with All settings for the rest',tray.heads.join('|')==='Solver model|Display'&&tray.all==='All settings'&&!tray.selects&&!tray.files&&!/Mac helper|Error log|Table data|Stat definitions|Recorded equity|Placement|Pinned|Version \d|PokerNow matches the table/.test(tray.text),{heads:tray.heads,all:tray.all,selects:tray.selects,files:tray.files});
      }
      if(id==='players')await shot(p,'HUD full table 2 players tray','HUD, 2000×977, full table: the players tray lengthens the card downwards from the Atlas button.');
    }
    // Larger text: the card is wider and still sits on the button.
    await hudClick(p,'[data-pref="scale"][data-value="1.12"]');await p.key('Escape');await sleep(900);
    const large=await p.eval(HUD_PROBE);
    check('Text size L: the wider card still grows out of the Atlas button and covers no button or control',meets(large.dock)&&!large.overlaps.length&&!large.covered.length,{dock:large.dock,overlaps:large.overlaps});
  }catch(e){check('HUD full-table scenario completed',false,e.message);await shot(p,'HUD full table FAILED','failure state').catch(()=>{});}
  check('HUD full table: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));await p.close();
  // A card pinned in 1.11 (or any earlier version) is unpinned once, so it grows out of the Atlas button again.
  const q=await b.page();await q.viewport(2000,977);
  try{
    await q.goto(BASE+'/tests/preview/hand5.json');await q.eval(`localStorage.setItem('atlas:preferences',JSON.stringify({minimalVersion:2,sizesVersion:1,hudStyle:'atlas',theme:'night',open:true,uiVersion:7,placement:'pinned',pin:{fx:.25,fy:.7}}))`);
    await q.goto(BASE+'/games/atlas-preview?clean');await q.waitFor(`!!${HUD.replace('.shadowRoot','')}?.shadowRoot?.querySelector('.atlas[data-placed] .panel')`);await sleep(1500);
    const moved=await q.eval(HUD_PROBE),saved=await q.eval(`JSON.parse(localStorage.getItem('atlas:preferences'))`);
    check('A card pinned in 1.11 is unpinned once and grows out of the Atlas button; its look is kept',meets(moved.dock)&&!('placement' in saved)&&!('pin' in saved)&&saved.uiVersion===8&&saved.open===true&&saved.hudStyle==='atlas'&&saved.theme==='night',{dock:moved.dock,placement:saved.placement,pin:saved.pin,ui:saved.uiVersion,look:saved.hudStyle+' '+saved.theme});
  }catch(e){check('HUD pin migration completed',false,e.message);}
  await q.close();
}
async function hudAdvice(b){
  if(only&&!'hud advice'.includes(only))return;
  console.log('\nHUD · 1.8: grids, the multiway model, automatic catch-up, the raise panel and the error log (2000×977)');
  const p=await hudPage(b,{w:2000,h:977});
  const noRetry=()=>p.eval(`(()=>{const r=${HUD};return !r.querySelector('[data-act="solve"],[data-act="refresh"]')&&![...r.querySelectorAll('button')].some(e=>/try again|sync now/i.test(e.textContent));})()`);
  try{
    // The header is plain text, not a button or a handle: no fill on hover, no grab cursor.
    const ctx=await p.eval(`(()=>{const e=${HUD}.querySelector('.ctx'),r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,bg:getComputedStyle(e).backgroundColor};})()`);
    await p.mouse('mouseMoved',ctx.x,ctx.y);await sleep(300);
    const hovered=await p.eval(`(()=>{const e=${HUD}.querySelector('.ctx');return {bg:getComputedStyle(e).backgroundColor,cursor:getComputedStyle(e).cursor};})()`);
    check('Hovering the header leaves it as it was: no fill and no grab cursor, so it never reads as a button or a handle',hovered.bg===ctx.bg&&/rgba\(0, 0, 0, 0\)|transparent/.test(hovered.bg)&&!/grab|move/.test(hovered.cursor),{before:ctx.bg,after:hovered});
    await p.mouse('mouseMoved',5,5);
    await hudClick(p,'[data-tray="model"]');
    // A solve: the strategy grid for every hand, your hand outlined, and both ranges one click away.
    await preset(p,'river');await sleep(400);
    const solved=await p.eval(`(()=>{const r=${HUD},g=r.querySelectorAll('.grid13 i');return {cells:g.length,me:r.querySelector('.grid13 i.me')?.textContent,switch:[...r.querySelectorAll('[data-grid]')].map(e=>e.textContent),painted:[...g].filter(e=>/gradient|var\\(--t-/.test(e.getAttribute('style')||'')).length,key:r.querySelectorAll('.gkey .sw').length};})()`);
    check('A solve shows the strategy for every hand on the 13×13 grid, with your hand (Q5s) outlined and a key for each play',solved.cells===169&&solved.me==='Q5s'&&solved.painted>20&&solved.key>=2,solved);
    check('The grid switches between your strategy, your range and their range',solved.switch.join('|')==='Your strategy|Your range|Their range',solved.switch);
    // The tab bar is pinned over the tray's bottom edge, so bring the switch to the middle before clicking it.
    await p.eval(`${HUD}.querySelector('[data-grid="theirs"]').scrollIntoView({block:'center'})`);await hudClick(p,'[data-grid="theirs"]');
    const theirs=await p.eval(`(()=>{const r=${HUD};return {pressed:r.querySelector('[data-grid="theirs"]').getAttribute('aria-pressed'),shaded:[...r.querySelectorAll('.grid13 i')].filter(e=>/color-mix/.test(e.getAttribute('style')||'')).length};})()`);
    check('Their range shades each hand by how much of it is still in their range',theirs.pressed==='true'&&theirs.shaded>10,theirs);
    await shot(p,'HUD advice 1 strategy grid','HUD, 2000×977: the Model tray on a river solve, with the strategy for every hand on the 13×13 grid (your hand outlined) and a switch to either range.');
    const tray=await p.eval(HUD_PROBE);
    check('With the grid open the card stays clear of the buttons, the board and your cards',!tray.overlaps.length&&!tray.covered.length&&tray.inViewport,{overlaps:tray.overlaps,covered:tray.covered});
    // Preflop: the chart's play for every hand.
    await preset(p,'preflop');await sleep(400);
    const chart=await p.eval(`(()=>{const r=${HUD};return {cells:r.querySelectorAll('.grid13 i').length,me:r.querySelector('.grid13 i.me')?.textContent,key:[...r.querySelectorAll('.gkey>span')].map(e=>e.textContent.trim()),h:r.querySelector('.tray h3')?.textContent};})()`);
    check('Preflop shows the chart’s play for every starting hand, with yours outlined',chart.cells===169&&chart.me==='Q5s'&&chart.key.join(',')==='Raise,Fold',chart);
    // Three players: the multiway model, its values, and each opponent's range.
    await p.eval(`window.__qa.set({three:true})`);await preset(p,'multi');await sleep(500);
    const multi=await p.eval(`(()=>{const r=${HUD};return {detail:r.querySelector('.live .detail')?.textContent.trim(),h:r.querySelector('.tray h3')?.textContent,plays:[...r.querySelectorAll('.strat li:not(.head) .nm')].map(e=>e.textContent),pick:r.querySelector('.strat .pick .nm')?.textContent,people:[...r.querySelectorAll('[data-grid]')].map(e=>e.textContent),cells:r.querySelectorAll('.grid13 i').length};})()`);
    check('Three players get the multiway model, labelled as such on the card',/^Multiway\./.test(multi.detail||'')&&multi.h==='Multiway model',multi);
    check('The Model tray lists every play’s average chips, marks the one shown, and has each opponent’s range',multi.plays.length>=2&&!!multi.pick&&multi.people.length===2&&multi.cells===169,multi);
    await shot(p,'HUD advice 2 multiway','HUD, 2000×977, three players: the multiway model’s average chips for each play, and an opponent’s estimated range on the grid.');
    await p.eval(`window.__qa.set({three:false})`);
    // Catching up needs no click: no Try again or Sync now anywhere, even while the log trails the table.
    await p.eval(`window.__qa.preset('ahead')`);await p.eval(`window.__atlasPreview.forcePoll()`);await sleep(1200);
    check('While PokerNow’s log trails the table there is nothing to press: Atlas rechecks on its own',await noRetry(),await p.eval(`${HUD}.querySelector('.live')?.textContent.trim().slice(0,120)`));
    await p.waitFor(verdictReady,{timeout:60000,interval:300});
    check('…and the advice arrives on its own',await noRetry()&&!!(await p.eval(verdictReady)),await p.eval(verdictReady));
    await hudClick(p,'[data-tray="hands"]');
    check('The Hands tray has no Sync now button; catching up is automatic',await noRetry(),await p.eval(`[...${HUD}.querySelectorAll('.tray button')].map(e=>e.textContent.trim())`));
    // The card's settings link to the journal's Settings page, which has the error log and everything else.
    await hudClick(p,'[data-tray="settings"]');await sleep(300);
    await p.eval(`window.__opened=[];window.open=url=>{window.__opened.push(String(url));return null;}`);
    await hudClick(p,'[data-act="all-settings"]');await sleep(400);
    const opened=await p.eval(`window.__opened`);
    check('All settings opens the journal on its Settings page',opened.length===1&&/review\.html\?view=settings/.test(opened[0]),opened);
    await hudClick(p,'[data-tray="settings"]');
    // The raise panel: the card stays above it.
    for(const [w,h] of [[2000,977],[1440,900]]){
      await p.viewport(w,h);await preset(p,'bet');await p.eval(`window.__qa.set({raise:true})`);await sleep(2800);
      const r=await p.eval(`(()=>{const c=${HUD}.querySelector('.panel').getBoundingClientRect(),f=document.querySelector('.raise-controller-form').getBoundingClientRect();return {card:[c.left,c.top,c.right,c.bottom].map(Math.round),form:[f.left,f.top,f.right,f.bottom].map(Math.round),overlap:!(c.right<=f.left||c.left>=f.right||c.bottom<=f.top||c.top>=f.bottom)};})()`);
      check(`${w}×${h}: with PokerNow’s raise panel open (40 × 4.7 rem), the card never covers it`,!r.overlap,r);
      if(w===2000)await shot(p,'HUD advice 3 raise panel','HUD, 2000×977: with PokerNow’s raise panel open, the card stays above it.');
      await p.eval(`window.__qa.set({raise:false})`);
    }
  }catch(e){check('HUD 1.8 scenario completed',false,e.message);await shot(p,'HUD advice FAILED','failure state').catch(()=>{});}
  check('HUD 1.8: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));await p.close();
}
async function hudReview(b){
  if(only&&!'hud review'.includes(only))return;
  console.log('\nHUD · 1.9: your decisions, reviewed between turns (2000×977)');
  const p=await hudPage(b,{w:2000,h:977});
  const review=()=>p.eval(`(()=>{const x=${HUD}.querySelector('.review');if(!x)return null;return {where:x.querySelector('.rpos')?.textContent.trim(),verdict:x.querySelector('.verdict')?.textContent.trim(),you:x.querySelector('.you')?.textContent.trim(),tone:x.querySelector('.you')?.className,status:${HUD}.querySelector('.live .status')?.textContent.trim(),prev:!x.querySelector('[data-act="review-prev"]').disabled,next:!x.querySelector('[data-act="review-next"]').disabled};})()`);
  try{
    await p.eval(`fetch('/qa/act?hand=13&reset=1')`);
    // Facing a river bet, Atlas gives its play live.
    const live=await preset(p,'review');
    // Atlas's whole decision as a block shows it: play, size, mix, each play's frequency and how it was worked out.
    const strategyOf=inReview=>p.eval(`(()=>{const r=${HUD},own=e=>${inReview?'!!e.closest(".review")':'!e.closest(".review")'},all=s=>[...r.querySelectorAll('.live '+s)].filter(own);
      return {verdict:all('.verdict').map(e=>e.textContent.trim()),sub:all('.sub').map(e=>e.textContent.trim()),mix:all('.mix i').length,legend:all('.legend li').map(e=>e.textContent.trim()),detail:all('.detail').map(e=>e.textContent.trim())};})()`);
    const liveBlock=await strategyOf(false);
    // You call; your turn ends. The card keeps that decision, with what you did and how it compares.
    await p.eval(`fetch('/qa/act?hand=13&line='+encodeURIComponent('"Atlas Test @ yBVkcZtgdn" calls 30'))`);
    await p.eval(`window.__qa.set({turn:false,heroBet:30})`);await p.eval(`window.__atlasPreview.forcePoll()`);
    await p.waitFor(`/You called 30/.test(${HUD}.querySelector('.review .you')?.textContent||'')`,{timeout:20000}).catch(()=>{});
    const after=await review();
    check('After your turn, the card keeps the decision you just made: where it was, Atlas’s play and what you did',!!after&&/#13 River, facing 30/.test(after.where)&&after.verdict===live&&/^You called 30/.test(after.you)&&/Waiting for your turn/.test(after.status||''),{after,live});
    check('…and says whether your play matched Atlas’s, in words',!!after&&/the same as Atlas|part of Atlas’s mix|Atlas would/.test(after.you),after?.you);
    const reviewBlock=await strategyOf(true);
    check('…with Atlas’s whole decision exactly as the live card showed it (play, sizes, mix and method)',liveBlock.verdict.length===1&&liveBlock.detail.length>=1&&JSON.stringify(reviewBlock)===JSON.stringify(liveBlock),{liveBlock,reviewBlock});
    // The sentence is laid out as text, whatever its verdict: never squeezed into the strategy bar's shape.
    const youBox=await p.eval(`(()=>{const e=${HUD}.querySelector('.review .you');if(!e)return null;const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return {h:Math.round(r.height),line:parseFloat(cs.lineHeight)||parseFloat(cs.fontSize)*1.2,overflow:cs.overflow,cls:e.className};})()`);
    check('…on a readable line of its own',!!youBox&&youBox.h>=youBox.line-1&&youBox.overflow==='visible',youBox);
    const math=await p.eval(`[...${HUD}.querySelectorAll('.math dd')].map(e=>e.textContent)`);
    check('The pot and price shown are the reviewed decision’s',math[0]==='70'&&math[1]==='30',math);
    await shot(p,'HUD review 1 after your turn','HUD, 2000×977: after you call, the card keeps the decision you just made: Atlas’s play, what you did and whether it matched. ← and → step through your earlier decisions.');
    // ← steps back through earlier decisions (earlier hands too); → comes back to the latest.
    await p.key('ArrowLeft');await sleep(400);const back1=await review();
    check('← steps back to your previous decision',!!back1&&back1.where!==after.where&&back1.next,back1);
    let steps=1,older=back1;while(older?.prev&&steps<6){await p.key('ArrowLeft');await sleep(300);older=await review();steps++;}
    check('The oldest decisions come from earlier hands at this table',!!older&&/#5 /.test(older.where),older);
    // A decision captured without advice (the seeded hand #5) is worked out between turns, from what was known then.
    // A background solve yields to anything live and can take a while on a loaded machine.
    await p.waitFor(`(()=>{const t=${HUD}.querySelector('.review')?.textContent||'';return t&&!/Working this spot out|Not worked out yet/.test(t);})()`,{timeout:120000}).catch(()=>{});
    const worked=await review();
    check('A decision made before Atlas had advice is worked out between turns',!!worked&&!/Working this spot out|Not worked out yet/.test(worked.verdict||'')&&!!worked.verdict&&/^You /.test(worked.you),worked);
    const workedBlock=await strategyOf(true);
    check('…and shows Atlas’s decision the way the live card does, with how it was worked out',workedBlock.verdict.length===1&&workedBlock.detail.some(d=>/^(Chart|Simple|Complex|Multiway)\./.test(d))&&(!workedBlock.mix||workedBlock.legend.length===workedBlock.mix),workedBlock);
    await shot(p,'HUD review 2 an earlier decision','HUD, 2000×977: ← steps back to a decision from an earlier hand, worked out between turns. Atlas’s decision shows as it would have live (play, mix and how it was worked out), then what you did.');
    for(let i=0;i<steps;i++){await p.key('ArrowRight');await sleep(250);}
    const latest=await review();
    check('→ returns to the latest decision',!!latest&&/#13 River/.test(latest.where)&&!latest.next,latest);
    // The Model tray explains the decision on screen.
    await hudClick(p,'[data-tray="model"]');await sleep(300);
    const note=await p.eval(`${HUD}.querySelector('.tray .note')?.textContent||''`);
    check('The Model tray explains the reviewed decision',/Hand #13, river: the decision shown above/.test(note),note);
    await hudClick(p,'[data-tray="model"]');
    // On your turn the card shows the live spot, and the arrows are left to PokerNow.
    await p.eval(`window.__qa.set({turn:true,heroBet:0})`);await sleep(2500);
    await p.key('ArrowLeft');await sleep(400);
    check('On your turn the live spot is shown and the arrows do nothing to Atlas',!(await review()),await p.eval(`${HUD}.querySelector('.live')?.textContent.trim().slice(0,80)`));
  }catch(e){check('HUD review scenario completed',false,e.message);await shot(p,'HUD review FAILED','failure state').catch(()=>{});}
  await p.eval(`fetch('/qa/act?hand=13&reset=1')`).catch(()=>{});
  check('HUD review: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));await p.close();
}
async function hudDock(b){
  if(only&&!'hud dock'.includes(only))return;
  console.log('\nHUD · the card grows out of the Atlas button and folds back into it (1024×768)');
  const p=await hudPage(b,{w:1024,h:768});
  try{
    await preset(p,'bet');
    await hudClick(p,'[data-act="minimize"]');await sleep(300);
    const open=await p.eval(OPEN_PROBE);
    check('Opening from the Atlas button grows the card out of the button’s square, from its top-right corner',open.running&&open.topRight&&Math.abs(open.sx-open.expect.sx)<.01&&Math.abs(open.sy-open.expect.sy)<.01&&open.to==='none',open);
    await sleep(500);
    const focus=await p.eval(`${HUD}.activeElement?.dataset.act||''`);
    check('Opening moves focus to the card’s minimise control in the button’s corner',focus==='minimize',focus);
    const close=await p.eval(CLOSE_PROBE);
    check('Minimising shrinks the card back into the button',close.running&&/^scale\(/.test(close.to),close);
    await sleep(500);
    const shut=await p.eval(HUD_PROBE);
    check('After folding back, the Atlas button is visible and focused',shut.kind==='launch'&&(await p.eval(`${HUD}.activeElement?.classList.contains('lb')`)),shut.kind);
    await p.media([{name:'prefers-reduced-motion',value:'reduce'}]);
    const calm=await p.eval(OPEN_PROBE);
    check('With reduced motion the card opens without the unfold',calm.panel&&!calm.running,calm);
    await p.media([]);await sleep(500);
    await shot(p,'HUD dock 1 card on the button','HUD, 1024×768: the open card sits on the Atlas button, top-right corners together; PokerNow’s sound, pause and stop stay uncovered above it.');
    // A full table at this size: the card stays on the button and covers no board card, button or control.
    await p.eval(`window.__qa.set({full:true})`);await sleep(2600);
    const small=await p.eval(HUD_PROBE);
    check('1024×768, full table: the card stays on the Atlas button and covers no board card, button or control',meets(small.dock)&&!small.overlaps.length&&!small.covered.length&&small.inViewport,{dock:small.dock,overlaps:small.overlaps,covered:small.covered,rect:small.rect});
    await p.eval(`window.__qa.set({full:false})`);
  }catch(e){check('HUD dock scenario completed',false,e.message);await shot(p,'HUD dock FAILED','failure state').catch(()=>{});}
  check('HUD dock: no page errors or Atlas warnings',!p.errors.length&&!atlasWarnings(p).length,[...p.errors,...atlasWarnings(p)].slice(0,3));await p.close();
  // At 1440×900 a full ring puts a seat beside the Atlas button and another under it; the card still grows out of the button.
  const q=await hudPage(b,{w:1440,h:900});
  try{
    await preset(q,'bet');
    // The fixture shows seats with a style change, which Atlas notices on its next two-second check.
    const before=await q.eval(HUD_PROBE);
    await q.eval(`window.__qa.set({full:true})`);await sleep(2600);
    const full=await q.eval(HUD_PROBE);
    check('With seats beside and under the Atlas button, the card still grows out of the button and stays put',meets(full.dock)&&Math.abs(full.rect.x-before.rect.x)<=1&&Math.abs(full.rect.y-before.rect.y)<=1,{dock:full.dock,before:before.rect,rect:full.rect,seats:full.seatsCovered});
    check('That card still leaves PokerNow’s controls, the board, your cards and the betting buttons uncovered',!full.overlaps.length&&!full.covered.length,{overlaps:full.overlaps,covered:full.covered});
    await shot(q,'HUD dock 2 full table','HUD, 1440×900, full table: the card grows out of the Atlas button as at a heads-up table, covering the end of the seat beside it but none of PokerNow’s controls, the board, your cards or the betting buttons.');
    await q.eval(`window.__qa.set({full:false})`);await sleep(2600);
    const back=await q.eval(HUD_PROBE);
    check('When those seats empty, the card is still on the button',meets(back.dock),back.dock);
  }catch(e){check('HUD full-table dock completed',false,e.message);await shot(q,'HUD dock 2 FAILED','failure state').catch(()=>{});}
  check('HUD full-table dock: no page errors or Atlas warnings',!q.errors.length&&!atlasWarnings(q).length,[...q.errors,...atlasWarnings(q)].slice(0,3));await q.close();
}
async function hudNarrowLong(b){
  if(only&&!'hud narrow long'.includes(only))return;
  console.log('\nHUD · mobile with long names and 8-digit stacks');
  const p=await hudPage(b,{w:390,h:844});
  try{await p.eval(`window.__qa.set({long:true})`);await preset(p,'bet');await hudAsserts(p,'HUD mobile long names');
    await hudClick(p,'.tk-open');await hudClick(p,'.tab[data-tray="players"]');await hudAsserts(p,'HUD mobile long names players',{trayOpen:true});
    await shot(p,'HUD mobile-390x844 5 long names players','HUD, 390×844: players tray with very long names; the betting buttons stay visible.');
  }catch(e){check('HUD mobile long names scenario completed',false,e.message);}
  await p.close();
}
async function journalScenarios(b){
  const sizes=[SIZES[0],SIZES[2],SIZES[3],SIZES[5],SIZES[6]];
  for(const size of sizes){
    if(only&&!('journal '+size.file).includes(only))continue;
    console.log(`\nJournal · ${size.name}`);
    let p;
    try{p=await journal(b,size);
      await listAsserts(p,`Journal ${size.name} list`);
      await journalDesign(p,`Journal ${size.name} list`);
      await pickHand(p,5);
      await pageAsserts(p,`Journal ${size.name} hand view`);
      await journalDesign(p,`Journal ${size.name} hand view`);
      await shot(p,`Journal ${size.file} 1 replay start`,`Journal, ${size.name}: hand #5 at its first step; later actions and the result are hidden.`);
      const hiddenBoard=await p.eval(`({board:document.querySelectorAll('.list .row .board-ci').length,result:document.querySelectorAll('.list .row .result').length})`);
      check(`Journal ${size.name}: with results hidden, rows show no board and no result`,!hiddenBoard.board&&!hiddenBoard.result,hiddenBoard);
      for(let i=0;i<6;i++)await clickJ(p,'[data-act="next"]');
      const shield=await p.eval(`({moves:document.querySelectorAll('#moves .move').length,step:document.getElementById('scrubber').getAttribute('aria-valuetext'),fog:!!document.querySelector('.fog')})`);
      check(`Journal ${size.name}: hidden future actions stay hidden while stepping`,shield.fog&&shield.moves<=7,shield);
      await p.eval(`document.activeElement?.blur()`);await p.key('End');await sleep(250);
      const end=await p.eval(`({result:document.querySelector('.now .result')?.textContent,pot:document.querySelector('.pot b')?.textContent})`);
      check(`Journal ${size.name}: result revealed at the last step with the awarded pot`,/won 20/.test(end.result)&&end.pot==='40',end);
      await pageAsserts(p,`Journal ${size.name} at last step`);
      await shot(p,`Journal ${size.file} 2 last step`,`Journal, ${size.name}: hand #5 at the river; result revealed at the end.`,{full:size.narrow});
    }catch(e){check(`Journal ${size.name}: scenario completed`,false,e.message);if(p)await shot(p,`Journal ${size.file} FAILED`,'failure state').catch(()=>{});}
    if(p){check(`Journal ${size.name}: no page errors`,!p.errors.length,p.errors.slice(0,3));await p.close();}
  }
}
async function journalFeatures(b){
  if(only&&!'journal features'.includes(only))return;
  console.log('\nJournal · notes, flags, filters, model check (1440×900)');
  let p=await journal(b,{w:1440,h:900});
  try{
    await pickHand(p,5);
    // Notes grow with what you type instead of scrolling inside a box, and shrink back.
    const grow=await p.eval(`(async()=>{const t=document.getElementById('note'),frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const h0=t.getBoundingClientRect().height;t.focus();t.value=Array.from({length:16},(_,i)=>'Line '+(i+1)).join(String.fromCharCode(10));t.dispatchEvent(new Event('input',{bubbles:true}));await frame();const h1=t.getBoundingClientRect().height,inner=t.scrollHeight-t.clientHeight;t.value='';t.dispatchEvent(new Event('input',{bubbles:true}));await frame();return {h0,h1,inner,h2:t.getBoundingClientRect().height};})()`);
    check('Notes grow to fit what you type, with no inner scrollbar, and shrink back',grow.h1>grow.h0*1.8&&grow.inner<=1&&Math.abs(grow.h2-grow.h0)<2,grow);
    // Typing while a save is still in flight (a slow, waking worker) must not drop the later keystrokes.
    const race=await p.eval(`(async()=>{window.__annotateDelay=300;const t=document.getElementById('note'),wait=ms=>new Promise(r=>setTimeout(r,ms));t.focus();
      t.value='Race check A';t.dispatchEvent(new Event('input',{bubbles:true}));await wait(520);t.value='Race check AB';t.dispatchEvent(new Event('input',{bubbles:true}));await wait(1600);
      t.blur();await wait(900);window.__annotateDelay=0;const key=new URL(location.href).searchParams.get('hand');const r=await chrome.runtime.sendMessage({type:'archive:get',key});
      return {stored:r.result.review?.note,status:document.getElementById('note-status').textContent};})()`);
    check('A note typed during a slow save is stored in full',race.stored==='Race check AB'&&/Saved/.test(race.status),race);
    // Hide results: nothing on screen may reveal how long a hand runs or how it ends before you step there.
    const leak=async n=>{await pickHand(p,n);return p.eval(`({max:document.getElementById('scrubber').getAttribute('aria-valuemax'),f:getComputedStyle(document.getElementById('scrubber')).getPropertyValue('--f').trim(),fog:document.querySelector('.fog')?.textContent||'',next:document.querySelector('[data-act="next-street"]')?.textContent||'',count:document.getElementById('scrubber').getAttribute('aria-valuetext'),aside:[...document.querySelectorAll('.notebook .aside')].map(a=>a.textContent).join('|'),details:document.querySelector('.details')?.textContent||'',decisions:document.querySelectorAll('.decision').length})`);};
    const l5=await leak(5),l4=await leak(4);
    check('Hide results: the replay looks the same at step 1 for a long hand and a short one',l5.max===l4.max&&l5.f===l4.f&&l5.next===l4.next&&l5.count===l4.count&&l5.next==='Next street',{l5,l4});
    check('Hide results: no counts of later actions, decisions or log lines',!/\d/.test(l5.fog)&&!/captured/.test(l5.aside)&&!/log lines/i.test(l5.details)&&l5.decisions===0,{fog:l5.fog,aside:l5.aside,decisions:l5.decisions});
    await pickHand(p,5);
    const text='Fixture check: I checked back the river with a flush draw that got there — '+Date.now();
    await p.eval(`document.getElementById('note').focus()`);await p.type(text.slice(0,40));
    await p.eval(`(()=>{const t=document.getElementById('note');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await p.waitFor(`/Saved/.test(document.getElementById('note-status').textContent)`,{timeout:10000});
    await clickJ(p,'.hand-tools [data-act="star"]');await sleep(600);
    await p.goto(BASE+'/extension/review.html');await p.waitFor(`document.getElementById('list')?.getAttribute('aria-busy')==='false'`);
    await pickHand(p,5);
    const saved=await p.eval(`({note:document.getElementById('note').value,starred:document.querySelector('.hand-tools [data-act="star"]').getAttribute('aria-pressed'),tools:[...document.querySelectorAll('.hand-tools button')].map(b=>b.getAttribute('aria-label')||b.textContent.trim())})`);
    check('Notes and stars persist across a reload',saved.note===text&&saved.starred==='true',saved);
    check('The hand’s toolbar is just Star and newer/older',saved.tools.join('|')==='Star|Newer hand (K)|Older hand (J)',saved.tools);
    await clickJ(p,'[data-filter="starred"]');await sleep(200);
    const starred=await p.eval(`[...document.querySelectorAll('.list .row')].map(r=>r.querySelector('.num').textContent)`);
    check('“Starred” filter lists only starred hands',starred.length===1&&starred[0]==='#5',starred);
    await clickJ(p,'[data-filter="all"]');await sleep(200);
    await p.eval(`(()=>{const s=document.getElementById('search');s.value='#5';s.dispatchEvent(new Event('input'))})()`);await sleep(350);
    const searched=await p.eval(`[...document.querySelectorAll('.list .row .num')].map(n=>n.textContent)`);check('Search finds a hand by number',searched.includes('#5'),searched);
    // While searching, a game's heading still closes and opens it.
    const flip=async()=>{await p.eval(`document.querySelector('.game-toggle').click()`);await sleep(200);return p.eval(`({open:document.querySelector('.game-toggle').getAttribute('aria-expanded'),rows:document.querySelectorAll('.list .row').length})`);};
    const shutSearch=await flip(),openSearch=await flip();
    check('While searching, a game’s heading still closes and opens it',shutSearch.open==='false'&&shutSearch.rows===0&&openSearch.open==='true'&&openSearch.rows>0,{shutSearch,openSearch});
    await p.eval(`(()=>{const s=document.getElementById('search');s.value='flush draw';s.dispatchEvent(new Event('input'))})()`);await sleep(350);
    const byNote=await p.eval(`[...document.querySelectorAll('.list .row .num')].map(n=>n.textContent)`);check('Search finds a hand by its note',byNote.length===1&&byNote[0]==='#5',byNote);
    await p.eval(`(()=>{const s=document.getElementById('search');s.value='zzzz-no-match';s.dispatchEvent(new Event('input'))})()`);await sleep(350);
    const empty=await p.eval(`document.querySelector('.list-empty')?.textContent||''`);check('Empty search shows a clear “no hands match” state',/No hands match/.test(empty),empty);
    await clickJ(p,'[data-act="clear-filters"]');await sleep(300);
    // Model check on the captured river decision (real WASM solver via the fixture worker).
    await pickHand(p,5);await p.eval(`document.activeElement?.blur()`);await p.key('End');await sleep(250);
    await p.eval(`[...document.querySelectorAll('.decision')].at(-1).click()`);await sleep(200);
    // No button to press: the decision on screen is worked out on its own.
    const noButton=await p.eval(`!document.querySelector('.analysis [data-act="analyze"]:not(details [data-act])')`);
    await p.waitFor(`!document.querySelector('.analysis .progress')&&!!document.querySelector('.analysis .verdict:not(.quiet),.analysis .state-title')`,{timeout:90000});
    const read=()=>p.eval(`({verdict:document.querySelector('.analysis .verdict')?.textContent||document.querySelector('.analysis .state-title')?.textContent,you:document.querySelector('.analysis .you')?.textContent||'',state:[...document.querySelectorAll('.decision .state')].at(-1)?.textContent||''})`);
    const verdict=await read();
    check('Your river decision is worked out on its own, with a solver strategy',noButton&&/Bet|Check|All-in/.test(verdict.verdict),verdict);
    // Choosing a decision rewinds to that moment, so with results hidden what you did shows once the replay passes it.
    check('With results hidden, choosing a decision rewinds to it and keeps what you did hidden',!verdict.you,verdict);
    await p.eval(`document.activeElement?.blur()`);for(let i=0;i<3&&!(await read()).you;i++){await p.key('ArrowRight');await sleep(200);}
    const youShown=await read();
    check('…and stepping past your action shows it next to Atlas’s play, in words',/^You checked/.test(youShown.you)&&/Matches Atlas|In Atlas’s mix|Differs from Atlas/.test(youShown.state),youShown);
    await p.eval(`document.querySelector('.analysis').scrollIntoView({block:'center'})`);await sleep(200);
    await shot(p,'Journal desktop-1440x900 3 model check','Journal: captured river decision analysed with the real local solver; frequencies, ΔEV and convergence.');
    // Keyboard: arrows step, J/K change hands, slash focuses search.
    await p.eval(`document.activeElement.blur()`);await p.key('Home');await p.key('ArrowRight');await p.key('ArrowRight');
    const stepped=await p.eval(`document.getElementById('scrubber').getAttribute('aria-valuetext')`);check('Arrow keys step the replay',/Step 3/.test(stepped),stepped);
    // Hide results on: a press keeps the thumb under the pointer, and small wiggles never run the hand forward.
    {await p.eval(`document.activeElement?.blur()`);await p.key('Home');await sleep(300);
      const gh=await p.eval(`(()=>{const t=document.querySelector('#scrubber .track').getBoundingClientRect();return {left:t.left,width:t.width,y:t.top+t.height/2};})()`);
      const x=gh.left+gh.width*.85;await p.mouse('mouseMoved',x,gh.y);await p.mouse('mousePressed',x,gh.y);await sleep(250);
      const held=await p.eval(`(()=>{const s=document.getElementById('scrubber'),th=s.querySelector('.thumb').getBoundingClientRect();return {step:s.getAttribute('aria-valuenow'),thumb:th.left+th.width/2};})()`);
      for(let i=0;i<8;i++){await p.mouse('mouseMoved',x+(i%2?1:-1),gh.y,{buttons:1});await sleep(60);}
      const after=await p.eval(`document.getElementById('scrubber').getAttribute('aria-valuenow')`);await p.mouse('mouseReleased',x,gh.y);await sleep(400);
      check('Hide results: pressing the scrubber keeps the thumb under the pointer, and wiggling never runs ahead',Math.abs(held.thumb-x)<=gh.width/8+2&&Math.abs(Number(after)-Number(held.step))<=1,{x,held,after});}
    // Scrubber: clicks land on the nearest step, marks sit exactly under the thumb, drags follow the pointer, keys work on the slider.
    await clickJ(p,'#shield');await sleep(300);await p.eval(`document.activeElement?.blur()`);await p.key('End');await sleep(300);
    const geo=()=>p.eval(`(()=>{const s=document.getElementById('scrubber'),t=s.querySelector('.track').getBoundingClientRect(),th=s.querySelector('.thumb').getBoundingClientRect();return {left:t.left,width:t.width,y:t.top+t.height/2,thumb:th.left+th.width/2,now:+s.getAttribute('aria-valuenow'),max:+s.getAttribute('aria-valuemax'),marks:[...new Set([...s.querySelectorAll('.mark')].map(m=>{const r=m.getBoundingClientRect();return Math.round((r.left+r.width/2)*10)/10;}))],dragging:s.classList.contains('still'),transition:getComputedStyle(s.querySelector('.thumb')).transitionProperty};})()`);
    const g=await geo();
    await p.clickAt(g.left+g.width*.5,g.y);await sleep(450);const half=await geo();
    check('Clicking the scrubber jumps to the nearest step',half.now===Math.round(.5*(g.max-1))+1,{now:half.now,max:g.max});
    let worst=0;for(const x of g.marks){await p.clickAt(x,g.y);await sleep(450);const m=await geo();worst=Math.max(worst,Math.abs(m.thumb-x));}
    check('Decision marks sit exactly under the thumb',g.marks.length>=1&&worst<=1.5,{worst,marks:g.marks.length});
    check('The thumb glides between steps',/left|all/.test(g.transition),g.transition);
    await p.mouse('mouseMoved',g.left+2,g.y);await p.mouse('mousePressed',g.left+2,g.y);
    await p.mouse('mouseMoved',g.left+g.width*.3,g.y,{buttons:1});await sleep(80);const mid=await geo();
    await p.mouse('mouseMoved',g.left+g.width*.9,g.y,{buttons:1});await sleep(80);const late=await geo();
    await p.mouse('mouseReleased',g.left+g.width*.9,g.y);await sleep(300);const after=await geo();
    const expected=g.left+g.width*((late.now-1)/Math.max(1,g.max-1));
    check('Dragging the scrubber follows the pointer directly',mid.dragging&&late.now>mid.now&&!after.dragging&&Math.abs(late.thumb-expected)<=1.5,{mid:mid.now,late:late.now,dragging:mid.dragging,released:!after.dragging,offset:Math.round(late.thumb-expected)});
    await p.eval(`document.getElementById('scrubber').focus()`);await p.key('End');await sleep(250);const kEnd=await geo();await p.key('Home');await sleep(250);const kHome=await geo();await p.key('ArrowRight');await sleep(250);const kNext=await geo();
    check('Slider keys: End, Home and arrows',kEnd.now===kEnd.max&&kHome.now===1&&kNext.now===2,{end:kEnd.now,home:kHome.now,next:kNext.now});
    await clickJ(p,'[data-street="turn"]');await sleep(250);const street=await p.eval(`document.querySelector('.stage .street').textContent`);check('Street buttons jump to that street',street==='Turn',street);
    // Results showing: a hand opens at its end with the whole board, rows carry their board, and the game its total.
    await pickHand(p,4);await pickHand(p,5);
    const ending=await p.eval(`({board:document.querySelectorAll('.stage .board .pc:not(.pc-void)').length,result:document.querySelector('.now .result')?.textContent||'',row:document.querySelector('.row[aria-current="true"] .board-ci')?.textContent||'',net:document.querySelector('.game-net')?.textContent||''})`);
    check('With results showing, a hand opens at its end with the whole board',ending.board===5&&/won 20/.test(ending.result),ending);
    check('With results showing, each row shows its board and the game its total',ending.row.length>0&&/^[+−]\d/.test(ending.net),ending);
    await clickJ(p,'#shield');await sleep(300);
    await p.key('j',{text:'j'});await sleep(500);const jk=await p.eval(`document.querySelector('.hand-title .hn').textContent`);check('J opens the next (older) hand',/4/.test(jk),jk);
    await p.key('/',{text:'/'});const focused=await p.eval(`document.activeElement.id`);check('Slash focuses search',focused==='search',focused);
    await p.eval(`document.activeElement.blur()`);
    await clickJ(p,'#open-settings');await p.waitFor(`document.getElementById('app').dataset.view==='settings'`);await sleep(300);
    const inPlace=await p.eval(`({view:document.getElementById('app').dataset.view,url:location.search,hands:!document.getElementById('workspace').hidden,title:document.getElementById('settings-title')?.textContent,dialogs:document.querySelectorAll('dialog').length})`);
    check('Settings in the masthead opens the Settings page in place, with no dialog',inPlace.view==='settings'&&/view=settings/.test(inPlace.url)&&!inPlace.hands&&inPlace.title==='Settings'&&!inPlace.dialogs,inPlace);
    await p.eval(`history.back()`);await p.waitFor(`document.getElementById('app').dataset.view!=='settings'`);
    const back=await p.eval(`({url:location.search,hand:document.querySelector('.hand-title .hn')?.textContent||'',hands:!document.getElementById('workspace').hidden})`);
    check('The browser’s Back button returns from Settings to the same hand',!/view=settings/.test(back.url)&&back.hands&&/4/.test(back.hand),back);
  }catch(e){check('Journal features scenario completed',false,e.message);await shot(p,'Journal features FAILED','failure state').catch(()=>{});}
  check('Journal features: no page errors',!p.errors.length,p.errors.slice(0,3));
  await p.close();
}
/* The journal's Settings page: everything that used to crowd the card's settings, and Atlas's own dropdown. */
async function journalSettings(b){
  if(only&&!'journal settings'.includes(only))return;
  console.log('\nJournal · the Settings page and Atlas’s dropdown (1440×900, 390×844)');
  const tmp=path.join(os.tmpdir(),'atlas-ui-check-'+process.pid);await mkdir(tmp,{recursive:true});
  let p=await journal(b,{w:1440,h:900});
  const view=()=>p.eval(`document.getElementById('app').dataset.view`);
  const pickState=name=>p.eval(`(()=>{const b=document.getElementById('pick-${name}'),l=document.getElementById('pick-${name}-list'),a=l&&document.getElementById(l.getAttribute('aria-activedescendant')||'');const r=l&&!l.hidden?l.getBoundingClientRect():null,cs=getComputedStyle(b);return {expanded:b.getAttribute('aria-expanded'),open:!!l&&!l.hidden,value:b.querySelector('.pick-value').textContent,active:a?.dataset.value??null,focus:document.activeElement?.id||'',up:l?.hasAttribute('data-up'),list:r&&{top:r.top,bottom:r.bottom},button:(()=>{const x=b.getBoundingClientRect();return {top:x.top,bottom:x.bottom};})(),ring:{outline:cs.outlineStyle,shadow:cs.boxShadow,border:cs.borderTopColor}};})()`);
  const stored=()=>p.eval(`(async()=>(await chrome.storage.local.get('atlas:preferences'))['atlas:preferences']||{})()`);
  const focusColor=()=>p.eval(`getComputedStyle(document.documentElement).getPropertyValue('--focus').trim()`);
  const rgb=hex=>{const n=parseInt(hex.replace('#',''),16);return `rgb(${n>>16&255}, ${n>>8&255}, ${n&255})`;};
  try{
    // A table for the import, as the recorder saves one when you sit down at it.
    // Timed decisions, as the card sends them to the speed log.
    await p.eval(`(async()=>{for(const [hand,street,first,exact,turn,method] of [[11,'Preflop',400,400,3000,'Chart'],[12,'Preflop',800,800,5000,'Chart'],[13,'Preflop',600,600,4000,'Chart'],[13,'Flop',250,4100,9000,'Complex'],[14,'Turn',null,null,7000,'']])await chrome.runtime.sendMessage({type:'atlas:speed',entry:{hand,street,firstMs:first,exactMs:exact,turnMs:turn,method,where:method==='Complex'?'Mac helper':'',fromTable:true,waited:first===null?'Catching up with the hand log':''}});})()`);
    await p.eval(`(async()=>{const k=AtlasHistory.gameKey(location.origin,'atlas-preview'),t=Date.now()-3600e3;await window.__atlasPreview.db.put('games',{key:k,data:{key:k,gameId:'atlas-preview',origin:location.origin,title:'PokerNow table',heroId:'yBVkcZtgdn',startedAt:t,lastSeen:t+600e3,closedAt:t+600e3,status:'closed',updatedAt:t},dirty:false,version:1});await chrome.runtime.sendMessage({type:'atlas:log',entry:{level:'warn',source:'qa',message:'QA warning for the error log'}});await AtlasLog.flush();})()`);
    // Settings can be the first thing shown, as when the card's All settings link opens it.
    await p.goto(BASE+'/extension/review.html?view=settings&game=atlas-preview');
    await p.waitFor(`document.getElementById('list')?.getAttribute('aria-busy')==='false'&&!!document.querySelector('.set-page')&&!/Checking/.test(document.querySelector('.settings').textContent)`,{timeout:60000});await sleep(400);
    const page=await p.eval(`({view:document.getElementById('app').dataset.view,heads:[...document.querySelectorAll('.set-intro h2')].map(h=>h.textContent),current:document.getElementById('open-settings').getAttribute('aria-current'),shield:document.getElementById('shield').hidden,hands:document.getElementById('workspace').hidden,selects:document.querySelectorAll('select').length,dialogs:document.querySelectorAll('dialog').length,version:document.querySelector('#set-about')?.closest('.set').textContent.replace(/\\s+/g,' ').trim(),manifest:window.__atlasVersion})`);
    check('Settings opens straight from its address, with every section that left the card',page.view==='settings'&&page.heads.join('|')==='Backup|Display|Mac helper|Speed|Recorded equity|Table data|Error log|Stat definitions|About'&&page.current==='page'&&page.shield&&page.hands,page);
    check('Settings uses Atlas’s own dropdowns: no native select and no dialog anywhere',!page.selects&&!page.dialogs,page);
    check('About shows the version of Atlas that is installed',page.version.includes('Version '+page.manifest),page.version);
    await pageAsserts(p,'Settings page');
    await shot(p,'Journal settings 1 desktop','Journal Settings page, 1440×900: backup, display, the Mac helper, recorded equity, table data, the error log, stat definitions and the version, moved here from the card.',{full:true});
    const helper=await p.eval(`document.getElementById('set-helper').closest('.set').querySelector('.status-line').textContent`);
    check('Mac helper: Not installed in the fixture',/Not installed/.test(helper),helper);
    const glossary=await p.eval(`document.querySelectorAll('.glossary dt').length`);check('Stat definitions list every stat',glossary===14,glossary);
    const speed=await p.eval(`(()=>{const s=document.getElementById('set-speed').closest('.set');return {rows:[...s.querySelectorAll('tbody tr')].map(r=>[...r.children].map(c=>c.textContent.trim()).join(' | ')),latest:s.querySelector('.log li .msg')?.textContent||''};})()`);
    check('Speed shows the typical and slowest wait for a play on each street, and the latest decision',speed.rows.join(' / ')==='Preflop | 0.6 s | 0.8 s | 3 / Flop | 0.3 s | 0.3 s | 1 / Turn | – | – | 1 (1 with no play)'&&/^Turn, hand #14: no play in 7\.0 s, until your turn ended \(Catching up with the hand log\)$/.test(speed.latest),speed);
    // The dropdown, by mouse: it opens under its button with the current value active, and the button shows the ring.
    const box=await p.eval(`(()=>{const e=document.getElementById('pick-opponents');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await p.clickAt(box.x,box.y);await sleep(250);
    let st=await pickState('opponents');const ring=rgb(await focusColor());
    const all=await p.eval(`(()=>{const l=document.getElementById('pick-opponents-list');return l.scrollHeight<=l.clientHeight+1;})()`);
    check('Clicking the dropdown opens its list under it, focused, with the current value active and all ten options in view',st.expanded==='true'&&st.open&&st.focus==='pick-opponents-list'&&st.active==='auto'&&!st.up&&st.list.top>=st.button.bottom&&all,{...st,all});
    check('An open dropdown shows the focus ring on its own border, with no gap',st.ring.outline==='none'&&st.ring.border===ring&&st.ring.shadow.includes(ring),{ring:st.ring,want:ring});
    await shot(p,'Journal settings 2 dropdown','Journal Settings: Atlas’s own dropdown for Opponents, open, with the focus ring on the button.');
    // A background re-render (a table tab saving its log) keeps the list open and focused.
    await p.eval(`chrome.storage.local.set({'atlas:table:qa-table':{version:1,entries:[{msg:'-- starting hand #3 (id: x) No Limit Texas Hold\\'em (dealer: "A @ a") --',createdAt:'179350105600000'},{msg:'-- ending hand #3 --',createdAt:'179350105700000'}],updatedAt:1}})`);await sleep(300);
    st=await pickState('opponents');const listed=await p.eval(`[...document.querySelectorAll('.tbl')].map(t=>t.textContent.replace(/\\s+/g,' ').trim())`);
    check('A re-render while the dropdown is open keeps it open and focused',st.open&&st.focus==='pick-opponents-list',st);
    check('Table data lists a table’s log as soon as it is saved',listed.some(t=>/2 log entries, hands 3 to 3/.test(t)),listed);
    for(let i=0;i<3;i++)await p.key('ArrowDown');
    st=await pickState('opponents');check('Arrow keys move through the options',st.active==='3'&&st.open,st);
    await p.key('Enter');await sleep(250);st=await pickState('opponents');let saved=await stored();
    check('Enter chooses the option, closes the list and returns focus to the button',!st.open&&st.expanded==='false'&&st.value==='3'&&st.focus==='pick-opponents'&&saved.opponents==='3',{st,opponents:saved.opponents});
    // By keyboard alone: ↓ opens, a digit jumps, Escape closes without choosing, End and Space choose.
    await p.key('ArrowDown');await sleep(150);await p.key('7',{text:'7'});st=await pickState('opponents');
    check('↓ on the button opens the list, and typing a digit jumps to it',st.open&&st.active==='7',st);
    await p.key('Escape');await sleep(150);st=await pickState('opponents');
    check('Escape closes the list without changing the value, focus on the button',!st.open&&st.value==='3'&&st.focus==='pick-opponents',st);
    await p.key('ArrowDown');await sleep(150);await p.key('End');await p.key(' ',{text:' '});await sleep(200);st=await pickState('opponents');saved=await stored();
    check('End then Space chooses the last option',!st.open&&st.value==='9'&&saved.opponents==='9',{st,opponents:saved.opponents});
    await p.key('ArrowDown');await sleep(150);await p.key('Tab');await sleep(200);
    const tabbed=await p.eval(`({open:!document.getElementById('pick-opponents-list').hidden,id:document.activeElement?.id||'',text:document.activeElement?.textContent?.trim().slice(0,40)||'',tag:document.activeElement?.tagName})`);
    check('Tab closes the list and moves on to the next control',!tabbed.open&&tabbed.tag==='BUTTON'&&!/^pick-opponents/.test(tabbed.id),tabbed);
    // By mouse: a click on an option chooses it; a click outside closes without choosing.
    await p.clickAt(box.x,box.y);await sleep(200);
    const auto=await p.eval(`(()=>{const e=document.querySelector('#pick-opponents-list [data-value="auto"]');e.scrollIntoView({block:'nearest'});const o=e.getBoundingClientRect();return {x:o.left+o.width/2,y:o.top+o.height/2};})()`);
    await p.mouse('mouseMoved',auto.x,auto.y);await sleep(100);st=await pickState('opponents');const hoverActive=st.active;
    await p.clickAt(auto.x,auto.y);await sleep(250);st=await pickState('opponents');saved=await stored();
    check('Hovering an option makes it active, and clicking it chooses it',hoverActive==='auto'&&!st.open&&st.value==='Auto'&&saved.opponents==='auto',{hoverActive,st,opponents:saved.opponents});
    await p.clickAt(box.x,box.y);await sleep(200);
    const outside=await p.eval(`(()=>{const r=document.getElementById('set-equity').getBoundingClientRect();return {x:r.left+4,y:r.top+r.height/2};})()`);
    await p.clickAt(outside.x,outside.y);await sleep(200);st=await pickState('opponents');
    check('A click outside closes the list without choosing',!st.open&&st.value==='Auto',st);
    // Near the bottom of the window it opens upwards, still inside the window.
    await p.eval(`(()=>{const s=document.getElementById('settings'),b=document.getElementById('pick-opponents');s.scrollTop+=b.getBoundingClientRect().bottom-(innerHeight-24);})()`);await sleep(150);
    const low=await p.eval(`(()=>{const r=document.getElementById('pick-opponents').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await p.clickAt(low.x,low.y);await sleep(250);st=await pickState('opponents');
    check('Near the bottom of the window the list opens upwards, fully visible',st.open&&st.up&&st.list.top>=0&&st.list.bottom<=st.button.top,st);
    await p.key('Escape');
    // Simulations: a segmented control, saved for the card's recorded equity.
    await clickJ(p,'[data-pref="iterations"][data-value="20000"]');await sleep(200);saved=await stored();
    const sims=await p.eval(`document.querySelector('[data-pref="iterations"][aria-pressed="true"]')?.textContent`);
    check('Simulations are saved for the card',saved.iterations===20000&&sims==='20,000',{saved:saved.iterations,sims});
    // Fields show their focus ring on their own border, whether clicked or tabbed into.
    const name=await p.eval(`(()=>{const e=document.getElementById('atlas-name');if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+20,y:r.top+r.height/2};})()`);
    if(name){
      await p.clickAt(name.x,name.y);await sleep(150);
      const f=await p.eval(`(()=>{const cs=getComputedStyle(document.activeElement);return {id:document.activeElement.id,outline:cs.outlineStyle,border:cs.borderTopColor,shadow:cs.boxShadow};})()`);
      check('A clicked field shows the ring on its own border, with no gap',f.id==='atlas-name'&&f.outline==='none'&&f.border===ring&&f.shadow.includes(ring),f);
    }else note('Username field not shown (archive not connected in this fixture run)',null);
    // Table data: export and a reset that asks for a second press.
    await clickJ(p,'[data-table-reset="qa-table"]');await sleep(150);
    const ask=await p.eval(`document.querySelector('[data-table-reset="qa-table"]')?.textContent`);
    await clickJ(p,'[data-table-reset="qa-table"]');await sleep(400);
    const reset=await p.eval(`(async()=>({row:!!document.querySelector('[data-table-reset="qa-table"]'),stored:!!(await chrome.storage.local.get('atlas:table:qa-table'))['atlas:table:qa-table']}))()`);
    check('Resetting a table’s log asks for a second press, then removes it',ask==='Press again to reset'&&!reset.row&&!reset.stored,{ask,reset});
    // Import a PokerNow log into the table chosen in the dropdown.
    const options=await p.eval(`[...document.querySelectorAll('#pick-import-list .pick-opt')].map(o=>o.textContent)`);
    check('The import dropdown names the archive’s tables as the hand list does, with the day',options.length===1&&/^Game at \d{1,2}:\d{2}\s?[AP]M \(Today\)$/.test(options[0]),options);
    const log=JSON.parse(await readFile(path.join(root,'tests/hand5-complete.json'),'utf8')),file=path.join(tmp,'pokernow-log.json');
    const kept=log.filter(e=>!/your hand|hole cards|your cards/i.test(e.msg)),unique=new Set(kept.map(e=>String(e.createdAt))).size;
    await writeFile(file,JSON.stringify(log));
    const {result:input}=await p.send('Runtime.evaluate',{expression:`document.getElementById('log-file')`});
    await p.send('DOM.setFileInputFiles',{files:[file],objectId:input.objectId});
    await p.waitFor(`/Imported|not a PokerNow|No supported/.test(document.querySelector('#set-tables')?.closest('.set').textContent||'')`,{timeout:20000});await sleep(300);
    const imported=await p.eval(`(async()=>({msg:document.getElementById('set-tables').closest('.set').querySelector('[role=status]')?.textContent||'',cache:((await chrome.storage.local.get('atlas:table:atlas-preview'))['atlas:table:atlas-preview']?.entries||[]).length,rows:[...document.querySelectorAll('.tbl')].map(t=>t.textContent.replace(/\\s+/g,' ').trim())}))()`);
    check('Importing a PokerNow log adds it to the table’s saved hands and its live stats',new RegExp('Imported '+kept.length+' log entries').test(imported.msg)&&imported.cache===unique&&imported.rows.some(t=>/log entries/.test(t)),{...imported,kept:kept.length,unique});
    // The error log: what happened in the last day, the latest entries, export, and a clear that asks twice.
    const errors=await p.eval(`(()=>{const s=document.getElementById('set-errors').closest('.set');return {line:s.querySelector('.status-line').textContent,latest:s.querySelector('.log')?.textContent||'',buttons:[...s.querySelectorAll('[data-set^="errors-"]')].map(b=>b.textContent+(b.disabled?' (off)':''))};})()`);
    check('The error log says what happened in the last day, with the latest entries, export and clear',/\d+ warnings? in the last day/.test(errors.line)&&/QA warning for the error log/.test(errors.latest)&&errors.buttons.join('|')==='Export error log|Clear',errors);
    await clickJ(p,'[data-set="errors-clear"]');await sleep(150);const again=await p.eval(`document.querySelector('[data-set="errors-clear"]').textContent`);
    await clickJ(p,'[data-set="errors-clear"]');await sleep(400);
    const cleared=await p.eval(`(()=>{const s=document.getElementById('set-errors').closest('.set');return {line:s.querySelector('.status-line').textContent,off:[...s.querySelectorAll('[data-set^="errors-"]')].every(b=>b.disabled)};})()`);
    check('Clearing the error log asks for a second press, then empties it',again==='Press again to clear'&&/No errors in the last day/.test(cleared.line)&&cleared.off,{again,cleared});
    // A helper reported by Chrome shows its version, threads and memory.
    await p.eval(`window.__atlasHelper={version:'1.4.0',threads:18,memoryGb:38}`);
    await clickJ(p,'[data-set="hands"]');await p.waitFor(`document.getElementById('app').dataset.view!=='settings'`);
    const home=await p.eval(`({view:document.getElementById('app').dataset.view,url:location.search,list:!document.getElementById('workspace').hidden,settings:document.getElementById('settings').hidden})`);
    check('Hands (or the browser’s Back) leaves Settings for the hands',home.view==='library'&&!/view=settings/.test(home.url)&&home.list&&home.settings,home);
    await clickJ(p,'#open-settings');await p.waitFor(`/Connected/.test(document.getElementById('set-helper')?.closest('.set').textContent||'')`,{timeout:10000}).catch(()=>{});
    const connected=await p.eval(`document.getElementById('set-helper').closest('.set').querySelector('.status-line').textContent.replace(/\\s+/g,' ')`);
    check('Mac helper: Connected, with its version, threads and memory',/Connected/.test(connected)&&/Version 1\.4\.0, 18 threads, up to 38 GB/.test(connected),connected);
    // Narrow: one column, and the dropdown stays inside the screen.
    await p.viewport(390,844);await sleep(400);
    await pageAsserts(p,'Settings page 390×844');
    const narrow=await p.eval(`(()=>{const s=[...document.querySelectorAll('.set')].map(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length);const b=document.getElementById('pick-opponents');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {cols:[...new Set(s)],x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await p.clickAt(narrow.x,narrow.y);await sleep(250);
    const fit=await p.eval(`(()=>{const r=document.getElementById('pick-opponents-list').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,vw:document.documentElement.clientWidth,vh:innerHeight};})()`);
    check('390×844: sections are one column and the open dropdown stays on screen',narrow.cols.join()==='1'&&fit.left>=0&&fit.right<=fit.vw&&fit.top>=0&&fit.bottom<=fit.vh,{cols:narrow.cols,fit});
    await shot(p,'Journal settings 3 mobile','Journal Settings at 390×844: one column, Opponents dropdown open.');
    await p.key('Escape');
  }catch(e){check('Journal settings scenario completed',false,e.message);await shot(p,'Journal settings FAILED','failure state').catch(()=>{});}
  check('Journal settings: no page errors',!p.errors.length,p.errors.slice(0,3));
  await p.close();await rm(tmp,{recursive:true,force:true}).catch(()=>{});
}
async function journalStress(b){
  for(const size of [SIZES[0],SIZES[3]]){
    if(only&&!('journal stress '+size.file).includes(only))continue;
    console.log(`\nJournal · 400-hand stress library · ${size.name}`);
    let p;
    try{p=await journal(b,size,'?stress=400');
      const total=await p.eval(`document.getElementById('count').textContent`);check(`Stress ${size.name}: library loaded`,/400/.test(total),total);
      // Each table is its own game, named and counted, and only the newest game starts open.
      const games=await p.eval(`[...document.querySelectorAll('.game-toggle')].map(g=>({open:g.getAttribute('aria-expanded'),name:g.querySelector('.game-name').textContent,sub:g.querySelector('.game-sub').textContent,rows:document.getElementById(g.getAttribute('aria-controls')).querySelectorAll('.row').length}))`);
      check(`Stress ${size.name}: the three tables are three games, each with its hand count`,games.length===3&&games.every(g=>/\d+ hands/.test(g.sub))&&games.reduce((n,g)=>n+Number(g.sub.match(/([\d,]+) hands/)[1].replace(/,/g,'')),0)===400,games);
      check(`Stress ${size.name}: only the newest game starts open`,games[0].open==='true'&&games[0].rows>0&&games.slice(1).every(g=>g.open==='false'&&g.rows===0),games.map(g=>g.open+' '+g.rows));
      // Open every game, then the long list scrolls cleanly and “Show more” reaches the last hand.
      for(let i=1;i<games.length;i++){await p.eval(`document.querySelectorAll('.game-toggle')[${i}].click()`);await sleep(250);}
      const opened=await p.eval(`[...document.querySelectorAll('.game-toggle')].every(g=>g.getAttribute('aria-expanded')==='true')`);check(`Stress ${size.name}: a game’s heading opens it`,opened,opened);
      const scroller=size.narrow?'document.scrollingElement':`document.getElementById('list')`;
      for(const y of [0,2400,6000,12000]){await p.eval(`${scroller}.scrollTop=${y}`);await sleep(250);await listAsserts(p,`Stress ${size.name} at scroll ${y}`);}
      if(!size.narrow)await shot(p,'Journal stress 1 desktop scrolled','Journal: simulated 400-hand library with long table names, multi-tabling and 8-digit stacks, scrolled mid-list.');
      await p.eval(`${scroller}.scrollTop=${scroller}.scrollHeight`);await sleep(300);
      const more=await clickJ(p,'.list .more');await sleep(500);
      const count=await p.eval(`document.querySelectorAll('.list .row').length`);check(`Stress ${size.name}: “Show more” extends the list`,more&&count===400,count);
      await p.eval(`document.querySelectorAll('.game-toggle')[1].click()`);await sleep(300);
      const closed=await p.eval(`(()=>{const g=document.querySelectorAll('.game-toggle')[1];return {open:g.getAttribute('aria-expanded'),rows:document.getElementById(g.getAttribute('aria-controls')).querySelectorAll('.row').length};})()`);
      check(`Stress ${size.name}: a game’s heading closes it again`,closed.open==='false'&&closed.rows===0,closed);
      await p.eval(`${scroller}.scrollTop=0`);await sleep(200);
      await listAsserts(p,`Stress ${size.name} after show more`);
      if(size.narrow){await p.eval(`${scroller}.scrollTop=0`);await sleep(200);await shot(p,'Journal stress 2 mobile library','Journal, 390×844: stress library list view.');
        await p.eval(`document.querySelector('.list .row').click()`);await p.waitFor(`document.getElementById('app').dataset.view==='hand'`);await sleep(300);
        await pageAsserts(p,'Stress mobile hand');await shot(p,'Journal stress 3 mobile hand','Journal, 390×844: stress hand detail with a long table name.');
        await clickJ(p,'[data-act="back"]');await sleep(400);const view=await p.eval(`document.getElementById('app').dataset.view`);check('Mobile back button returns to the list',view==='library',view);}
      else{await p.eval(`document.querySelector('.list .row').click()`);await sleep(500);
        // The theme lives on the Settings page, under Display.
        await clickJ(p,'#open-settings');await sleep(300);await clickJ(p,'[data-pref="theme"][data-value="night"]');await sleep(200);await clickJ(p,'[data-set="hands"]');await sleep(300);
        const night=await p.eval(`document.documentElement.dataset.theme`);check('Night theme from Settings → Display',night==='night',night);
        await pageAsserts(p,'Stress desktop night');await shot(p,'Journal stress 4 night theme','Journal: Night theme on the stress library.');}
    }catch(e){check(`Stress ${size.name}: scenario completed`,false,e.message);if(p)await shot(p,`Journal stress ${size.file} FAILED`,'failure state').catch(()=>{});}
    if(p){check(`Stress ${size.name}: no page errors`,!p.errors.length,p.errors.slice(0,3));await p.close();}
  }
}

const server=await ensureServer();
if(captureDir)await mkdir(captureDir,{recursive:true});
const started=Date.now();let chromePath='';
// Each group gets its own throwaway profile so fixture state from one group never affects another.
try{
  for(const group of [hudScenarios,hudStates,hudStaleSpot,hudDeadButton,hudReplayedStreet,hudSeats,hudLargeText,hudDealing,hudLifecycle,hudFullTable,hudAdvice,hudReview,hudDock,hudNarrowLong,journalScenarios,journalFeatures,journalSettings,journalStress]){
    const browser=await launch();chromePath=browser.chrome;
    try{await group(browser);}catch(e){check(`${group.name}: group completed`,false,e.message);}finally{await browser.close();}
  }
}finally{server?.kill();}
const summary={generatedAt:new Date().toISOString(),surface:'Local fixture (tests/preview) in a throwaway headless Chrome for Testing profile. Not the installed extension; cloud transport is simulated.',chrome:chromePath,durationSeconds:Math.round((Date.now()-started)/1000),passed:results.filter(r=>r.ok&&!r.info).length,failed:failures,results,screenshots:shots};
if(captureDir)await writeFile(path.join(captureDir,'ui-check-report.json'),JSON.stringify(summary,null,2));
console.log(`\n${summary.passed} checks passed, ${failures} failed${captureDir?' · evidence in '+captureDir:''}`);
process.exit(failures?1:0);
