const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const extension=path.join(__dirname,'../extension');
test('manifest limits recording permissions and every declared file exists',()=>{
  const m=JSON.parse(fs.readFileSync(path.join(extension,'manifest.json')));
  assert.equal(m.manifest_version,3);assert.deepEqual(m.permissions,['storage','unlimitedStorage','alarms','offscreen','nativeMessaging']);
  assert.equal(m.content_security_policy.extension_pages,"script-src 'self' 'wasm-unsafe-eval'; object-src 'self'");
  assert(m.host_permissions.every(h=>/^https:\/\/(?:(?:www\.)?pokernow\.(?:com|club)|frugal-mongoose-110.convex.site)\/\*$/.test(h)));assert(!m.web_accessible_resources);
  for(const file of [m.background.service_worker,...m.content_scripts.flatMap(s=>s.js),...Object.values(m.icons)])assert(fs.existsSync(path.join(extension,file)),file);
  assert.equal(m.content_scripts[0].world,'MAIN');
});
test('main-world bridge exposes only the public hand counter',()=>{
  const attributes={},element={__reactFiber$fixture:{memoizedProps:{},return:{memoizedProps:{ui:{currentFrame:{gN:73,privateSentinel:'must not cross bridge'}}}}}};
  const context={document:{body:{},querySelector:()=>element,documentElement:{setAttribute:(k,v)=>attributes[k]=v}},MutationObserver:class{observe(){} disconnect(){}},setInterval:()=>1,clearInterval(){},window:{addEventListener(){}}};
  vm.runInNewContext(fs.readFileSync(path.join(extension,'hand-number.js'),'utf8'),context);
  assert.deepEqual(attributes,{'data-atlas-hand-number':'73'});
});
test('background responds only to PokerNow game tabs',()=>{
  let listener;const context={URL,setInterval:()=>0,PokerAtlas:require('../extension/engine.js'),importScripts(){},chrome:{runtime:{onMessage:{addListener:f=>listener=f}},action:{onClicked:{addListener(){}}}}};
  vm.runInNewContext(fs.readFileSync(path.join(extension,'background.js'),'utf8'),context);
  let response=null;const message={type:'atlas:simulate',input:{hole:['Ah','Kh'],board:['Qh','Jh','Th','2d','3c'],iterations:1000}};
  listener(message,{tab:{url:'https://example.com/games/test'}},r=>response=r);assert.equal(response,null);
  listener(message,{tab:{url:'https://www.pokernow.com/games/test'}},r=>response=r);assert.equal(response.ok,true);assert.equal(response.result.equity,1);
});
test('table stack includes the visible payout while PokerNow waits to deal again',()=>{
  const context={};vm.runInNewContext(fs.readFileSync(path.join(extension,'adapter.js'),'utf8'),context);
  const chips=value=>({textContent:String(value),querySelector:()=>({textContent:String(value)})});
  let prize=200;
  const player={className:'table-player table-player-1 you-player',classList:{contains:c=>c==='you-player'},querySelector:s=>s==='.table-player-name a'?{textContent:'Atlas Learner',getAttribute:()=>'/players/hero'}:s==='.table-player-stack'?chips(1560):s==='.table-player-stack-prize'&&prize?chips(prize):null};
  const doc={querySelectorAll:s=>s==='.table-player:not(.table-player-seat)'?[player]:[],querySelector:s=>s==='.table-game-type'?{textContent:"No Limit Texas Hold'em"}:null,documentElement:{getAttribute:()=>10}};
  assert.equal(context.AtlasAdapter.snapshot(doc).hero.stack,1760);
  prize=0;assert.equal(context.AtlasAdapter.snapshot(doc).hero.stack,1560);
});
test('mobile NLH label identifies no-limit Holdem when PokerNow omits the desktop type text',()=>{
  const context={};vm.runInNewContext(fs.readFileSync(path.join(extension,'adapter.js'),'utf8'),context);
  const doc={querySelectorAll:()=>[],querySelector:s=>s==='.game-type-ctn'?{textContent:'NLH'}:null,documentElement:{getAttribute:()=>11}};
  assert.equal(context.AtlasAdapter.snapshot(doc).variant,"No Limit Texas Hold'em");
  assert.equal(context.AtlasAdapter.snapshot(doc).supported,true);
});
