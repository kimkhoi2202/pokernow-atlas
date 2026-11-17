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
// Since 16 Nov 2026 PokerNow shows names as plain text, so a seat's player ID comes through the bridge.
test('main-world bridge lists a seat’s player ID only while its props name the player the page shows there',()=>{
  const attributes={},bridge=fs.readFileSync(path.join(extension,'hand-number.js'),'utf8');
  const props=(id,name)=>({memoizedProps:{seatPosition:1,player:{id,name,cards:['must not cross bridge'],privateSentinel:'must not cross bridge'}}});
  const seat=(n,shown,parent)=>({className:`table-player table-player-${n} `,querySelector:s=>s==='.table-player-name-text'&&shown!==null?{textContent:shown}:null,__reactInternalInstance$fixture:{memoizedProps:{},return:parent}});
  const seats=[
    seat(1,'Ana',props('anaAna_123','Ana')),
    // React's copy on this element is a render behind (the last player in the seat); its other copy names Bo.
    seat(4,'Bo',{...props('goneGone_1','Old Bo'),alternate:props('boBoBoBo-2','Bo')}),
    seat(7,'Cy',props('someoneEls','Dee')),          // neither copy names the player shown
    seat(8,'Eve',props('not an id!','Eve')),         // not a player ID
    seat(9,null,props('noNameHere','')),             // no name on the page
    {className:'table-player table-player-10',querySelector:()=>({textContent:'Flo'})}];  // no React props at all
  const context={document:{body:{},querySelector:()=>null,querySelectorAll:s=>s==='.table-player:not(.table-player-seat)'?seats:[],documentElement:{setAttribute:(k,v)=>attributes[k]=v}},MutationObserver:class{observe(){} disconnect(){}},setInterval:()=>1,clearInterval(){},window:{addEventListener(){}}};
  vm.runInNewContext(bridge,context);
  assert.deepEqual(attributes,{'data-atlas-seats':'{"1":["anaAna_123","Ana"],"4":["boBoBoBo-2","Bo"]}'});
  // A page with no table (PokerNow's lobby) gets no attribute.
  const lobby={};vm.runInNewContext(bridge,{...context,document:{...context.document,querySelectorAll:()=>[],documentElement:{setAttribute:(k,v)=>lobby[k]=v}}});
  assert.deepEqual(lobby,{});
});
test('seats are identified through the page bridge when PokerNow shows names as plain text',()=>{
  const context={};vm.runInNewContext(fs.readFileSync(path.join(extension,'adapter.js'),'utf8'),context);
  const chips=value=>({textContent:String(value),querySelector:()=>({textContent:String(value)})});
  const seat=(n,name,hero=false)=>({className:`table-player table-player-${n}${hero?' you-player':''}`,classList:{contains:c=>hero&&c==='you-player'},querySelector:s=>s==='.table-player-name-text'?{textContent:name}:s==='.table-player-stack'?chips(1000):null});
  const table=[seat(1,'Atlas Learner',true),seat(2,'River Test')];let bridge;
  const doc={querySelectorAll:s=>s==='.table-player:not(.table-player-seat)'?table:[],querySelector:s=>s==='.table-game-type'?{textContent:"No Limit Texas Hold'em"}:null,documentElement:{getAttribute:k=>k==='data-atlas-seats'?bridge:'12'}};
  const read=()=>{const s=context.AtlasAdapter.snapshot(doc);return {players:s.players.map(p=>[p.id,p.name,p.seat,p.hero].join('|')).join(' '),hero:s.hero?.id||null,seats:s.seats,unidentified:s.unidentified};};
  bridge=JSON.stringify({1:['heroHero_1','Atlas Learner'],2:['villain-22','River Test']});
  assert.deepEqual(read(),{players:'heroHero_1|Atlas Learner|1|true villain-22|River Test|2|false',hero:'heroHero_1',seats:2,unidentified:0});
  // The bridge still names the last player in seat 2: the table is left unread, not read with a wrong or missing player.
  bridge=JSON.stringify({1:['heroHero_1','Atlas Learner'],2:['villain-22','Someone Else']});
  assert.deepEqual(read(),{players:'',hero:null,seats:2,unidentified:1});
  // Something that is not a player ID, a seat the bridge does not list, and no bridge at all (PokerNow's page changed again).
  bridge=JSON.stringify({1:['heroHero_1','Atlas Learner'],2:['<b>','River Test']});assert.equal(read().unidentified,1);
  bridge=JSON.stringify({1:['heroHero_1','Atlas Learner']});assert.equal(read().unidentified,1);
  for(const none of [null,'','not json','[]','7'])
  {bridge=none;assert.deepEqual(read(),{players:'',hero:null,seats:2,unidentified:2});}
});
test('a name that is still a link to the player’s page is read from the link, with or without the bridge',()=>{
  const context={};vm.runInNewContext(fs.readFileSync(path.join(extension,'adapter.js'),'utf8'),context);
  const linked={className:'table-player table-player-3',classList:{contains:()=>false},querySelector:s=>s==='.table-player-name a'?{textContent:'Old Layout',getAttribute:()=>'/players/linkedId_1'}:null};
  const doc={querySelectorAll:s=>s==='.table-player:not(.table-player-seat)'?[linked]:[],querySelector:()=>null,documentElement:{getAttribute:k=>k==='data-atlas-seats'?JSON.stringify({3:['otherId__9','Old Layout']}):'12'}};
  const s=context.AtlasAdapter.snapshot(doc);
  assert.equal(s.players[0].id,'linkedId_1');assert.equal(s.players[0].name,'Old Layout');assert.equal(s.unidentified,0);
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
