const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const H=require('../extension/history-core.js');
globalThis.AtlasDecision=require('../extension/decision-core.js');
const U=require('../extension/ui-core.js');
const log=require('./hand5-complete.json');
const extension=path.join(__dirname,'../extension');
const hand=()=>H.parse({origin:'https://www.pokernow.com',gameId:'g',entries:log,heroId:'yBVkcZtgdn'})[0];

test('replay state rebuilds stacks, street bets and folds step by step',()=>{
  const h=hand(),at=kind=>h.actions.findIndex(a=>a.msg.includes(kind));
  const call=H.replayState(h,at('calls 20')),me=call.players.find(p=>p.id==='yBVkcZtgdn'),them=call.players.find(p=>p.id==='lYoq2R_pgH');
  assert.equal(me.streetBet,20);assert.equal(me.stack,1980);assert.equal(them.streetBet,20);assert.equal(call.pot,40);assert.equal(call.street,'preflop');
  const flop=H.replayState(h,h.actions.findIndex(a=>a.kind==='street'));
  assert.deepEqual(flop.board,['8h','9d','8s']);assert.equal(flop.street,'flop');assert(flop.players.every(p=>p.streetBet===0));
  const end=H.replayState(h,h.actions.length-1);
  assert.equal(end.players.find(p=>p.id==='yBVkcZtgdn').stack,2020);assert.equal(end.players.find(p=>p.id==='lYoq2R_pgH').stack,1980);
  assert.deepEqual(end.players.find(p=>p.id==='lYoq2R_pgH').shown,['2h','4h']);
});
test('replay state never reveals cards or actions after the current step',()=>{
  const h=hand(),showIndex=h.actions.findIndex(a=>a.kind==='shows'&&a.playerId==='lYoq2R_pgH');
  assert.deepEqual(H.replayState(h,showIndex-1).players.find(p=>p.id==='lYoq2R_pgH').shown,[]);
  assert.deepEqual(H.replayState(h,showIndex).players.find(p=>p.id==='lYoq2R_pgH').shown,['2h','4h']);
  assert.equal(H.replayState(h,-1).pot,0);assert.deepEqual(H.replayState(h,-1).board,[]);
  assert.equal(H.replayState(null,3).players.length,0);
});
test('seat positions follow the dealer named in the log',()=>{
  assert.deepEqual(H.seatPositions(hand()),{yBVkcZtgdn:'BTN/SB',lYoq2R_pgH:'BB'});
  const names=['A','B','C','D','E','F'],seat=(n,i)=>`#${i+1} "${n} @ id${n}" (1000)`;
  const six=H.parse({origin:'o',gameId:'g',heroId:'idA',entries:[{msg:`-- starting hand #2 (id: x) No Limit Texas Hold'em (dealer: "C @ idC") --`,createdAt:'100'},{msg:'Player stacks: '+names.map(seat).join(' | '),createdAt:'101'}]})[0];
  assert.deepEqual(H.seatPositions(six),{idC:'BTN',idD:'SB',idE:'BB',idF:'UTG',idA:'HJ',idB:'CO'});
  assert.deepEqual(H.seatPositions({players:[{id:'x',seat:1}],rawEntries:[]}),{});
});
test('captured decisions collapse into one entry per spot and keep the latest solve',()=>{
  const h=hand(),river=h.actions.find(a=>a.msg.startsWith('River')),later=h.actions.find(a=>a.at>river.at&&a.playerId==='lYoq2R_pgH');
  const snap=(id,at,extra={})=>({id,at,yourTurn:true,hole:['Qh','5h'],board:['8h','9d','8s','Jd','Ah'],pot:40,toCall:0,...extra});
  const record={...h,snapshots:[snap('a',later.at+1),snap('b',later.at+2,{analysis:{supported:true}}),snap('c',later.at+3),{id:'d',at:later.at+4,yourTurn:false,hole:['Qh','5h'],board:[],pot:40,toCall:0},{id:'e',at:later.at+5,yourTurn:true,hole:['Qh'],board:[],pot:40,toCall:0}]};
  const points=H.decisionPoints(record);
  assert.equal(points.length,1);assert.equal(points[0].index,2);assert.equal(points[0].analysisIndex,1);
  assert.equal(points[0].step,h.actions.indexOf(later));
});
test('every solver reason is phrased as wait, scope, limit or error',()=>{
  const tone=r=>U.reason(r).tone;
  for(const r of ['Waiting for the public action log','Waiting for the board in the public log','Waiting for the latest bet in the public log','Waiting for the pot in the public log','Waiting for the action log to match your turn','Waiting for a new decision','Waiting for the recorded hand'])assert.equal(tone(r),'wait',r);
  for(const r of ['No preflop solution installed','Multiway solver unavailable','A multiway street needs a different solver','A player who folded on this street had put chips in first','No-limit Hold’em only','Solver supports no-limit Hold’em','Multiple boards are not supported','Exposed opponent cards need a different model','Stack or pot is outside solver limits','This hand has ended'])assert.equal(tone(r),'scope',r);
  for(const r of ['This tree exceeds 256 MB. Use fewer bet sizes or narrower ranges.','Solve exceeded 25 seconds. Narrow the ranges or tree.','Another solve is running. Try again shortly.'])assert.equal(tone(r),'limit',r);
  assert.equal(tone('Solver worker failed'),'error');assert.equal(U.reason('').tone,'error');
  assert.match(U.reason('Multiway solver unavailable').detail,/multiway model answers/);assert.equal(tone('Waiting for the solver: another spot took the Mac helper'),'wait');
  // No background to answer: say what to press, not a raw Chrome error.
  const dead=U.reason('Could not establish connection. Receiving end does not exist.');
  assert.equal(dead.title,'Atlas’s background is not running');assert.match(dead.detail,/Reload on Atlas in chrome:\/\/extensions, then reload this tab/);
  assert.equal(U.sizes('50%, a'),'50% pot, all-in');
  assert.equal(U.rangeSource({basis:'unopened',sample:5}),'Default for a player who did not call or raise preflop');assert.match(U.rangeSource({basis:'history',sample:5}),/5 earlier hands/);
});
test('shares never round a sliver to 0% or a near-certainty to 100%, and size limits are stated plainly',()=>{
  assert.equal(U.share(0),'0%');assert.equal(U.share(.0003),'<0.1%');assert.equal(U.share(.0006),'0.1%');assert.equal(U.share(.661),'66.1%');
  assert.equal(U.share(.9994),'99.9%');assert.equal(U.share(.9997),'>99.9%');assert.equal(U.share(1),'100%');assert.equal(U.share(NaN),'n/a');
  assert.equal(U.share(.9995),'>99.9%');
  // The headline's share: whole percentages, a decimal near either end, and no number only for a truly pure line.
  assert.equal(U.freq(1),'');assert.equal(U.freq(.9997),'>99.9%');assert.equal(U.freq(.996),'99.6%');assert.equal(U.freq(.994),'99%');
  assert.equal(U.freq(.66),'66%');assert.equal(U.freq(.0095),'1%');assert.equal(U.freq(.003),'0.3%');assert.equal(U.freq(.0002),'<0.1%');assert.equal(U.freq(0),'0%');
  const huge=U.reason('This tree needs about 3.4 GB, over the 256 MB limit.');
  assert.equal(huge.tone,'limit');assert.equal(huge.title,'Too large to solve live');assert.match(huge.detail,/3\.4 GB/);assert.doesNotMatch(huge.detail,/Settings/);
  const near=U.reason('This tree needs about 300 MB, over the 256 MB limit.');
  assert.match(near.detail,/300 MB/);assert.match(near.detail,/Fewer bet sizes in Settings/);
});
test('strategy view formats exact sizes, mixes and EV gaps without inventing lines',()=>{
  const result={supported:true,converged:false,gapPercent:.81,iterations:120,choices:[{kind:'bet',amount:1250000,frequency:.57,ev:1000},{kind:'check',amount:0,frequency:.4,ev:900},{kind:'allin',amount:4000000,frequency:.03,ev:500}]};
  const v=U.strategy(result,0,25000);
  assert.deepEqual(v.choices.map(c=>c.label),['Bet 12,500','Check','All-in 40,000']);
  assert.equal(v.top.potShare,.5);assert.equal(v.mixed,true);assert.equal(v.converged,false);
  assert.deepEqual(v.choices.map(c=>Number(c.dEv.toFixed(2))),[0,-1,-5]);
  assert.equal(U.strategy({supported:false,reason:'x'}),null);
  const call=U.strategy({supported:true,choices:[{kind:'call',amount:3000,frequency:1,ev:0},{kind:'fold',amount:0,frequency:0,ev:-1}]},30,70);
  assert.equal(call.top.label,'Call 30');assert.equal(call.mixed,false);assert.equal(call.shown.length,1);
});
test('presentation helpers escape text and describe cards for assistive tech',()=>{
  assert.equal(U.esc('<b>"x"&</b>'),'&lt;b&gt;&quot;x&quot;&amp;&lt;/b&gt;');
  assert.equal(U.signed(240),'+240');assert.equal(U.signed(-1500),'−1,500');assert.equal(U.pct(.1667,1),'16.7%');assert.equal(U.pct(null),'n/a');assert.equal(U.signed(NaN),'');
  assert.match(U.card('Th','l'),/aria-label="Ten of hearts"/);assert.match(U.card('Th'),/<b>10<\/b>/);
  assert.match(U.card(null),/pc-void/);assert.equal((U.cards(['As'],'s',5).match(/class="pc /g)||[]).length,5);
  assert.equal(U.cardsInline(['Kd','bad']).match(/class="ci/g).length,1);
  assert.equal(U.sampleNote(12).tone,'thin');assert.equal(U.sampleNote(80).tone,'ok');
});
test('journal deep link accepts only a hand from the same PokerNow game',async()=>{
  let listener,created=[];
  const context={URL,URLSearchParams,setInterval:()=>0,PokerAtlas:require('../extension/engine.js'),importScripts(){},AtlasHistory:H,AtlasArchiveDB:class{open(){}},AtlasRecorder:class{constructor(){this.ready=Promise.resolve();this.trackers={};}},
    chrome:{runtime:{id:'ext',getURL:p=>'chrome-extension://ext/'+p,onMessage:{addListener:f=>listener=f}},action:{onClicked:{addListener(){}}},tabs:{create:async o=>created.push(o.url)}}};
  vm.runInNewContext(fs.readFileSync(path.join(extension,'background.js'),'utf8'),context);
  const send=message=>new Promise(resolve=>listener(message,{tab:{url:'https://www.pokernow.com/games/abc'}},resolve));
  await send({type:'atlas:open-review',hand:'https://www.pokernow.com|abc|12|hero'});
  await send({type:'atlas:open-review',hand:'https://www.pokernow.com|other|12|hero'});
  assert.equal(created[0],'chrome-extension://ext/review.html?game=abc&hand=https%3A%2F%2Fwww.pokernow.com%7Cabc%7C12%7Chero');
  assert.equal(created[1],'chrome-extension://ext/review.html?game=abc');
});
test('HUD scripts load in manifest order and define the shadow stylesheet',()=>{
  const m=JSON.parse(fs.readFileSync(path.join(extension,'manifest.json'))),js=m.content_scripts[1].js;
  assert.deepEqual(js.slice(-3),['ui-core.js','hud-style.js','content.js']);
  const context={};vm.runInNewContext(fs.readFileSync(path.join(extension,'hud-style.js'),'utf8'),context);
  for(const selector of ['.panel','.ticker','.pill','.tray','.launch','[data-theme=night]','[data-theme=pokernow]','prefers-reduced-motion','forced-colors'])assert(context.AtlasHudCSS.includes(selector),selector);
  const review=fs.readFileSync(path.join(extension,'review.html'),'utf8');
  assert(review.indexOf('ui-core.js')<review.indexOf('review.js'));assert(review.includes('<script src="review.js">'));
  assert(!/zoom\s*:/.test(fs.readFileSync(path.join(extension,'content.js'),'utf8')),'the HUD must not zoom PokerNow');
});
test('interface copy and styles stay free of decorative separators, stripes and micro-label styling',()=>{
  const read=f=>fs.readFileSync(path.join(extension,f),'utf8');
  // Strip comments so explanatory source notes are not policed, only what renders.
  const code=f=>read(f).replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'');
  for(const f of ['content.js','review.js','review.html','ui-core.js'])
    for(const glyph of ['·','—','›','★','◆','✓','✕'])assert(!code(f).includes(glyph),`${f} renders “${glyph}”`);
  const hud=(()=>{const c={};vm.runInNewContext(read('hud-style.js'),c);return c.AtlasHudCSS;})(),journal=read('review.css');
  // The PokerNow look copies PokerNow's own uppercase buttons and table labels; nothing else may use uppercase.
  const outsidePokerNow=css=>css.split('\n').filter(line=>!line.includes('[data-theme=pokernow]')).join('\n');
  for(const [name,css] of [['hud-style.js',outsidePokerNow(hud)],['review.css',journal]]){
    assert(!/text-transform:\s*uppercase/.test(css),`${name}: uppercase micro-labels`);
    assert(!/var\(--mono\)|monospace/.test(css),`${name}: monospace type`);
    assert(!/box-shadow:\s*inset/.test(css),`${name}: inset accent stripes`);
  }
  assert(/\.note textarea\{[^}]*field-sizing:content/.test(journal),'notes grow with their content');
  assert(/\.note textarea\{[^}]*resize:none/.test(journal),'notes have no manual resize handle');
  assert(!/<svg[^>]*class="mark"/.test(read('review.html')),'the journal masthead is the word Atlas, without a logo');
});

/* The user, November 8, 2026: "If it's a simple decision, the output should be a yellow color UI and the complex one
   is green so that I can distinguish between the simple the complex one." */
test('a play is green when solved, yellow when it is an estimate or stands in while the solver works',()=>{
  const v=(method,extra={})=>({method,converged:true,...extra});
  assert.equal(U.playKind(v('solver')),'solved');                            // Complex, finished
  assert.equal(U.playKind(v('chart')),'solved');                             // the preflop chart
  assert.equal(U.playKind(v('simple')),'estimate');
  assert.equal(U.playKind(v('multiway')),'estimate');
  assert.equal(U.playKind(v('solver',{converged:false})),'estimate');        // a rough guide
  assert.equal(U.playKind(v('simple',{interim:true})),'estimate');           // the Simple guide while the solver works
  assert.equal(U.playKind(v('solver'),true),'estimate');                     // the closest size while the exact one solves
  assert.equal(U.playKind(v('solver',{replayed:'Bo folded, so this street is solved as if only you and Ana had played it.'})),'estimate'); // a street replayed for two
  assert.equal(U.playKind(null),'');
  // Every look of the card and of the journal has both colours, and they differ.
  const hud=require('fs').readFileSync(path.join(extension,'hud-style.js'),'utf8'),journal=require('fs').readFileSync(path.join(extension,'review.css'),'utf8');
  const blocks=(css,heads)=>heads.map(h=>css.slice(css.indexOf(h),css.indexOf('}',css.indexOf(h))));
  for(const b of [...blocks(hud,['.atlas{','.atlas[data-theme=night]{','.atlas[data-theme=pokernow]{']),...blocks(journal,[':root,[data-theme=paper]{','[data-theme=night]{'])]){
    const solved=b.match(/--solved:(#[0-9A-Fa-f]{6})/)?.[1],estimate=b.match(/--estimate:(#[0-9A-Fa-f]{6})/)?.[1];
    assert(solved&&estimate&&solved!==estimate,b.slice(0,40));
  }
});
