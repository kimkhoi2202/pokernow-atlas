const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../extension/history-core.js'),U=require('../extension/ui-core.js');

/* A heads-up hand: you limp the small blind, call a raise, check the flop, bet the turn, check the river and fold to a bet. */
function hand(){
  const players=[{id:'h1',name:'Hero',stack:2000},{id:'v1',name:'Vil',stack:2000}];
  let t=179350105600000;const at=()=>String(t+=100),tag=id=>`"${players.find(p=>p.id===id).name} @ ${id}"`;
  const lines=[['h1','posts a small blind of 10'],['v1','posts a big blind of 20'],['h1','calls 20'],['v1','raises to 80'],['h1','calls 80'],[null,'Flop:  [8♥, 9♦, 2♠]'],['v1','checks'],['h1','checks'],
    [null,'Turn: 8♥, 9♦, 2♠ [K♣]'],['v1','checks'],['h1','bets 100'],['v1','calls 100'],[null,'River: 8♥, 9♦, 2♠, K♣ [4♦]'],['v1','checks'],['h1','checks'],['v1','bets 200'],['h1','folds']];
  const entries=[{createdAt:at(),msg:`-- starting hand #5 (id: t5) No Limit Texas Hold'em (dealer: ${tag('h1')}) --`},{createdAt:at(),msg:`Player stacks: #1 ${tag('h1')} (2000) | #2 ${tag('v1')} (2000)`},...lines.map(([id,text])=>({createdAt:at(),msg:id?`${tag(id)} ${text}`:text}))];
  const record=H.parse({origin:'o',gameId:'g',entries,heroId:'h1'})[0];
  // Snapshots as the HUD captures them at each of your turns; this computer's clock runs a few seconds behind PokerNow's.
  let n=0;const snap=(board,pot,toCall,analysis)=>({id:'s'+(++n),yourTurn:true,hole:['Kd','Qd'],board,pot,toCall,at:record.startedAt-5000,position:'BTN / SB',analysis});
  record.snapshots=[snap([],30,10,{supported:true,method:'chart',choices:[{kind:'raise',amount:5000,frequency:1,ev:0}]}),snap([],100,60,null),
    snap(['8h','9d','2s'],160,0,{supported:true,choices:[{kind:'check',amount:0,frequency:.7,ev:0},{kind:'bet',amount:5000,frequency:.3,ev:0}]}),snap(['8h','9d','2s'],160,0,null),
    snap(['8h','9d','2s','Kc'],160,0,{supported:true,choices:[{kind:'bet',amount:12000,frequency:.95,ev:0},{kind:'check',amount:0,frequency:.05,ev:0}]}),
    snap(['8h','9d','2s','Kc','4d'],360,0,null),snap(['8h','9d','2s','Kc','4d'],560,200,{supported:true,choices:[{kind:'call',amount:0,frequency:.8,ev:0},{kind:'fold',amount:0,frequency:.2,ev:0}]})];
  return record;
}
test('each decision you faced is listed once, with what you did there, whatever the clocks say',()=>{
  const items=H.reviewItems(hand());
  assert.deepEqual(items.map(i=>[i.street,i.pot,i.toCall]),[['preflop',30,10],['preflop',100,60],['flop',160,0],['turn',160,0],['river',360,0],['river',560,200]]);
  assert.deepEqual(items.map(i=>i.did&&i.did.kind),['calls','calls','checks','bets','checks','folds']);
  assert.equal(items[3].did.amount,100);
  // The flop was captured twice; the solved snapshot is the one kept.
  assert.ok(items[2].analysis);assert.equal(items[2].index,2);
  assert.equal(items[1].analysis,null);assert.match(items[0].id,/^o\|g\|5\|h1#/);
});
test('your play is compared with the advice: the same, part of the mix, or different',()=>{
  const [limp,call,flop,turn,river,fold]=H.reviewItems(hand()).map(U.verdictOf);
  assert.equal(limp.tone,'differs');assert.equal(call,null);
  assert.equal(flop.tone,'mix');assert.equal(Math.round(flop.share*100),70);
  assert.equal(turn.tone,'same');assert.equal(river,null);
  assert.equal(fold.tone,'mix');assert.equal(Math.round(fold.share*100),20);
  // Bets, raises and all-ins count as one kind of play.
  assert.equal(U.verdictOf({analysis:{supported:true,choices:[{kind:'allin',frequency:1}]},did:{kind:'raises to',amount:300}}).tone,'same');
  assert.equal(U.verdictOf({analysis:{supported:true,choices:[{kind:'raise',frequency:1}]},did:{kind:'calls',amount:300,allin:true}}).tone,'differs');
});
test('what you did, in the card’s words',()=>{
  assert.equal(U.didLabel({kind:'folds'}),'folded');assert.equal(U.didLabel({kind:'calls',amount:80},60),'called 60');
  assert.equal(U.didLabel({kind:'bets',amount:100}),'bet 100');assert.equal(U.didLabel({kind:'raises to',amount:300}),'raised to 300');
  assert.equal(U.didLabel({kind:'raises to',amount:2000,allin:true}),'went all-in');assert.equal(U.didLabel({kind:'calls',amount:500,allin:true},500),'called 500');
});
test('your play next to Atlas’s, in one sentence the card and the journal share',()=>{
  const view=label=>({top:{label}}),item=(kind,amount,toCall=0)=>({did:{kind,amount},toCall});
  assert.equal(U.youVsAtlas(item('checks'),view('Check'),{tone:'same',share:1}),'You checked: the same as Atlas.');
  assert.equal(U.youVsAtlas(item('checks'),view('Bet 20'),{tone:'mix',share:.309}),'You checked: part of Atlas’s mix (30.9%).');
  assert.equal(U.youVsAtlas(item('folds',0,30),view('Call 30'),{tone:'differs',share:0}),'You folded. Atlas would call 30.');
  assert.equal(U.youVsAtlas(item('calls',30,30),view('All-in 1,980'),{tone:'differs',share:0}),'You called 30. Atlas would go all-in.');
  assert.equal(U.youVsAtlas(item('bets',100),null,null),'You bet 100.');
});
test('each decision knows its moment in the replay, and your action’s',()=>{
  const record=hand(),items=H.reviewItems(record),points=H.decisionPoints(record);
  assert.deepEqual(items.map(i=>i.point),points.map(p=>p.id));
  assert.deepEqual(items.map(i=>i.step),points.map(p=>p.step));
  // What you did comes at or after the moment of the decision, and is the action at that step of the replay.
  for(const i of items.filter(i=>i.did)){assert.ok(i.did.step>=0);assert.equal(record.actions[i.did.step].kind,i.did.kind);assert.ok(record.actions[i.did.step].heroAction);}
});
