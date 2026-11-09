const {test}=require('node:test');
const assert=require('node:assert/strict');
const T=require('../extension/table-log.js'),D=require('../extension/decision-core.js'),H=require('../extension/history-core.js');

/* A small PokerNow table: it deals, takes actions, and gives both what Atlas's adapter would read at each moment
   (frame) and the public log PokerNow would write for the same hand (log). A tournament's dead button rule:
   deadSB leaves the small blind out ("Dead Small Blind", the big blind next to the button); deadButton is the empty
   seat PokerNow puts the button on, and dealer is then the player before it, who plays in its place. */
function table({players,dealer,sb=10,bb=20,number=5,deadSB=false,deadButton=null}){
  const ps=players.map((p,i)=>({id:p.id,name:p.name,seat:p.seat??i+1,stack:p.stack??2000,bet:0,folded:false,active:true}));
  const t={ps,board:[],acting:null,pot:0,lines:[],frames:[]};
  const tag=id=>{const p=ps.find(x=>x.id===id);return `"${p.name} @ ${p.id}"`;};
  const seats=[...ps].sort((a,b)=>a.seat-b.seat),d=seats.findIndex(p=>p.id===dealer),ring=[...seats.slice(d),...seats.slice(0,d)];
  const [s,b]=ring.length===2?ring:deadSB?[null,ring[1]]:[ring[1],ring[2]];
  t.lines.push(`-- starting hand #${number} (id: real${number}) No Limit Texas Hold'em (${deadButton!=null?'dead button':'dealer: '+tag(dealer)}) --`,'Player stacks: '+seats.map(p=>`#${p.seat} ${tag(p.id)} (${p.stack})`).join(' | '));
  const put=(p,to)=>{const add=to-p.bet;p.stack-=add;p.bet=to;t.pot+=add;};
  if(s){put(s,sb);t.lines.push(`${tag(s.id)} posts a small blind of ${sb}`);}else t.lines.push('Dead Small Blind');
  put(b,bb);t.lines.push(`${tag(b.id)} posts a big blind of ${bb}`);
  t.frame=(extra={})=>({handNumber:number,variant:"No Limit Texas Hold'em",supported:true,dealerSeat:deadButton??ps.find(p=>p.id===dealer).seat,bigBlind:bb,smallBlind:sb,board:[...t.board],pot:t.pot,acting:t.acting,
    players:ps.map(p=>({id:p.id,name:p.name,seat:p.seat,stack:p.stack,bet:p.bet,folded:p.folded,active:!p.folded,hasCards:!p.folded})),...extra});
  t.turn=id=>{t.acting=id;return t;};
  t.act=(id,kind,to)=>{
    const p=ps.find(x=>x.id===id),allin=['bets','raises to','calls'].includes(kind)&&to>=p.stack+p.bet-1e-9;
    if(kind==='folds'){p.folded=true;}else if(kind!=='checks')put(p,Math.min(to,p.stack+p.bet));
    t.lines.push(`${tag(id)} ${kind}${['folds','checks'].includes(kind)?'':' '+p.bet+(allin?' and go all in':'')}`);t.acting=null;return t;
  };
  t.deal=(cards,line)=>{for(const p of ps)p.bet=0;t.board.push(...cards);t.lines.push(line);t.acting=null;return t;};
  t.log=()=>{let at=179350105600000;return t.lines.map(msg=>({createdAt:String(at+=100),msg}));};
  return t;
}
const steps=(entries,heroId,number=5)=>{const h=H.parse({origin:'',gameId:'',entries,heroId}).find(x=>x.number===number);return h.actions.filter(a=>!['start','info','shows','collected','end','returned'].includes(a.kind)).map(a=>a.kind==='street'?a.board.join(''):`${a.playerId} ${a.kind} ${a.amount}`);};
const HU=[{id:'h1',name:'Hero'},{id:'v1',name:'Vil'}];
// The adapter's view at your turn: the frame plus who you are and your cards.
const spot=(frame,hero,cards)=>({...frame,yourTurn:true,hero:{...frame.players.find(p=>p.id===hero),cards},toCall:Math.max(...frame.players.map(p=>p.bet))-frame.players.find(p=>p.id===hero).bet});

test('a heads-up hand followed from the deal reads exactly as PokerNow logs it, without the log',()=>{
  const t=table({players:HU,dealer:'h1'});
  const j=T.start(t.turn('h1').frame());assert(j,'a fresh deal starts a record');
  const feed=()=>T.advance(j,t.frame());
  // Preflop: the button (small blind) raises, the big blind calls; the flop comes.
  t.act('h1','raises to',50).turn('v1');feed();
  t.act('v1','calls',50);feed();
  t.deal(['8h','9d','8s'],'Flop:  [8♥, 9♦, 8♠]').turn('v1');feed();
  // The big blind checks: the turn passes to you with no chips moved.
  t.act('v1','checks').turn('h1');feed();
  assert.deepEqual(steps(T.entries(j),'h1'),steps(t.log(),'h1'));
  const state=spot(t.frame(),'h1',['Ah','Kd']);
  const opts={betSizes:'33%, 75%',raiseSizes:'a'};
  const fromTable=D.prepare(state,T.entries(j),{players:[]},opts),fromLog=D.prepare(state,t.log(),{players:[]},opts);
  assert.equal(fromTable.supported,true,fromTable.reason);
  assert.deepEqual(fromTable.input,fromLog.input);                         // the same solve as with PokerNow's log
  // You bet, they raise, you are to act again.
  t.act('h1','bets',33).turn('v1');feed();
  t.act('v1','raises to',100).turn('h1');feed();
  assert.deepEqual(steps(T.entries(j),'h1'),steps(t.log(),'h1'));
  // You call; the turn: they bet, you call; the river: they check.
  t.act('h1','calls',100);feed();
  t.deal(['Ah'],'Turn: 8♥, 9♦, 8♠ [A♥]').turn('v1');feed();
  t.act('v1','bets',150).turn('h1');feed();
  t.act('h1','calls',150);feed();
  t.deal(['2c'],'River: 8♥, 9♦, 8♠, A♥ [2♣]').turn('v1');feed();
  t.act('v1','checks').turn('h1');feed();
  assert.equal(j.ok,true,j.why);
  assert.deepEqual(steps(T.entries(j),'h1'),steps(t.log(),'h1'));
  const river=spot(t.frame(),'h1',['Ah','Kd']);
  assert.deepEqual(D.prepare(river,T.entries(j),{players:[]},opts).input,D.prepare(river,t.log(),{players:[]},opts).input);
});

test('checks are read from the turn passing a player, also when several steps arrive in one frame',()=>{
  const six=['u','h','c','b','s','g'].map((id,i)=>({id,name:'P'+i}));    // button b: u, h, c (CO), b, s, g
  const t=table({players:six,dealer:'b'});
  const j=T.start(t.turn('u').frame());assert(j);
  // Three folds and an open arrive together; the small blind is to act.
  t.act('u','folds').act('h','folds').act('c','raises to',50).act('b','folds').turn('s');T.advance(j,t.frame());
  t.act('s','calls',50).act('g','calls',50);T.advance(j,t.frame());
  t.deal(['Ks','7d','2c'],'Flop:  [K♠, 7♦, 2♣]').turn('s');T.advance(j,t.frame());
  // The small blind and the big blind check in one frame; the turn is now with the opener.
  t.act('s','checks').act('g','checks').turn('c');T.advance(j,t.frame());
  assert.deepEqual(steps(T.entries(j),'c'),steps(t.log(),'c'));
  // With no one marked as acting (between two updates), a player whose chips did not move is not assumed to have checked.
  t.act('c','bets',50);T.advance(j,t.frame());
  assert.match(T.entries(j).at(-1).msg,/"P2 @ c" bets 50$/);
  t.act('s','folds');T.advance(j,t.frame({acting:null}));
  assert.match(T.entries(j).at(-1).msg,/"P4 @ s" folds$/);
  assert.equal(j.ok,true);
});

test('a frame caught between updates waits, and a street the stacks contradict ends the record',()=>{
  const t=table({players:HU,dealer:'h1'});
  const j=T.start(t.frame());
  t.act('h1','raises to',60).turn('v1');
  const half=t.frame();half.players.find(p=>p.id==='h1').bet=20;           // the stack moved, the chips not yet
  T.advance(j,half);assert.equal(T.entries(j).length,4);assert.equal(j.ok,true);
  T.advance(j,t.frame());assert.match(T.entries(j).at(-1).msg,/raises to 60$/);
  // A raise and a call the record never saw: the flop's pot is bigger than a call of 60 explains.
  t.act('v1','raises to',180).act('h1','calls',180);
  t.deal(['8h','9d','8s'],'Flop:  [8♥, 9♦, 8♠]').turn('v1');
  T.advance(j,t.frame());
  assert.equal(j.ok,false);assert.match(j.why,/stacks|pot/);
});

test('a new card drawn before the bets are swept waits for the next frame',()=>{
  const t=table({players:HU,dealer:'h1'});
  const j=T.start(t.frame());
  t.act('h1','raises to',50).turn('v1');T.advance(j,t.frame());
  t.act('v1','calls',50);
  const unswept=t.frame({board:['8h','9d','8s']});                         // the flop is out, the 50s still in front
  T.advance(j,unswept);
  assert.equal(j.ok,true);assert.equal(j.street,'preflop');assert.equal(T.entries(j).length,5);
  t.deal(['8h','9d','8s'],'Flop:  [8♥, 9♦, 8♠]').turn('v1');T.advance(j,t.frame());
  assert.equal(j.ok,true);assert.deepEqual(steps(T.entries(j),'h1'),steps(t.log(),'h1'));
});

test('only a fresh deal starts a record: a hand under way, a straddle, or an unknown button do not',()=>{
  const t=table({players:HU,dealer:'h1'});
  assert(T.start(t.frame()));
  t.act('h1','calls',20);assert.equal(T.start(t.frame()),null);            // a hand already under way
  assert.equal(T.start({...t.frame(),smallBlind:0,acting:'v1'}),null);     // the big blind to act: someone acted
  // Seats not in the hand (folded-looking, no cards) are left out; a folded seat still showing cards means a fold.
  const fresh=table({players:HU,dealer:'h1'}).frame(),away={id:'z9',name:'Away',seat:7,stack:900,bet:0,folded:true,active:false,hasCards:false};
  const j=T.start({...fresh,players:[...fresh.players,away]});assert(j);assert.equal(j.ring.length,2);
  assert.equal(T.start({...fresh,players:[...fresh.players,{...away,hasCards:true}]}),null);
  const three=table({players:[...HU,{id:'x',name:'X'}],dealer:'h1'});
  const straddle=three.frame();straddle.players.find(p=>p.id==='h1').bet=40;
  assert.equal(T.start(straddle),null);
  assert.equal(T.start({...three.frame(),dealerSeat:9}),null);
  assert.equal(T.start({...three.frame(),board:['8h','9d','8s']}),null);
  // Each refusal says why, for the error log.
  assert.equal(T.why({...three.frame(),dealerSeat:9}),'the dealer button was not at a seat with cards');
  assert.equal(T.why(straddle),'chips besides the blinds were out (a straddle, a missed blind or a bet)');
  assert.equal(T.why({...three.frame(),board:['8h','9d','8s']}),'the hand was already past preflop');
  assert.equal(T.why(three.frame()),'');
});

test('PokerNow’s log is followed wherever it differs from the record, and the record only runs ahead of it',()=>{
  const t=table({players:HU,dealer:'h1'});
  const j=T.start(t.frame());
  t.act('h1','raises to',50).turn('v1');T.advance(j,t.frame());
  t.act('v1','calls',50);T.advance(j,t.frame());
  t.deal(['8h','9d','8s'],'Flop:  [8♥, 9♦, 8♠]').turn('v1');T.advance(j,t.frame());
  t.act('v1','checks').turn('h1');T.advance(j,t.frame());
  const log=t.log(),record=T.entries(j);
  assert.deepEqual(T.agrees([],record,'h1',5),{agrees:true,ahead:6,conflict:''});    // no log yet: the record is all there is
  assert.deepEqual(T.agrees(log.slice(0,5),record,'h1',5),{agrees:true,ahead:3,conflict:''});
  assert.deepEqual(T.agrees(log,record,'h1',5),{agrees:true,ahead:0,conflict:''});
  const other=log.map(e=>({...e,msg:e.msg.replace('raises to 50','raises to 60').replace('calls 50','calls 60')}));
  assert.deepEqual(T.agrees(other,record,'h1',5),{agrees:false,ahead:0,conflict:'step',at:2});
  const longer=[...log,{createdAt:String(Number(log.at(-1).createdAt)+100),msg:'"Hero @ h1" checks'}];
  assert.deepEqual(T.agrees(longer,record,'h1',5),{agrees:false,ahead:0,conflict:''});   // the log is ahead: it decides
  const seats=log.map(e=>({...e,msg:e.msg.replace('(2000) | #2','(1990) | #2')}));
  assert.equal(T.agrees(seats,record,'h1',5).conflict,'roster');
});

test('an all-in bigger than the other stack comes back as PokerNow returns it, and the board runs out',()=>{
  const t=table({players:[{id:'h1',name:'Hero',stack:2000},{id:'v1',name:'Vil',stack:800}],dealer:'h1'});
  const j=T.start(t.frame());
  t.act('h1','raises to',2000).turn('v1');T.advance(j,t.frame());
  t.act('v1','calls',800);
  // PokerNow gives back the 1200 nobody could call, then deals all five cards.
  const h=t.ps.find(p=>p.id==='h1');h.stack+=1200;t.pot-=1200;h.bet=800;
  t.deal(['8h','9d','8s','Ah','2c'],'Flop:  [8♥, 9♦, 8♠]');
  T.advance(j,t.frame());
  assert.equal(j.ok,true,j.why);
  assert.equal(T.entries(j).filter(e=>/^Uncalled bet of 1200 returned to "Hero @ h1"$/.test(e.msg)).length,1);
  assert.deepEqual(T.entries(j).slice(-3).map(e=>e.msg.split(':')[0]),['Flop','Turn','River']);
});

/* Random hands: 2 to 6 players, random bets, raises, calls, checks, folds and all-ins, with several steps sometimes
   reaching the page in one frame (never one player twice), half-updated frames, and tables that mark only your turn.
   At every one of your turns the record must say exactly what PokerNow's log says, and with two players left after
   the flop, give the solver the same spot. */
function rng(seed){let s=seed>>>0;return ()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;};}
// dead: 'sb' (a dead small blind), 'button' (the button on an empty seat), 'both', or none; three players or more.
function randomHand(seed,{onlyYourTurn=false,linger=false,dead=null}={}){
  const r=rng(seed),n=(dead?3:2)+Math.floor(r()*(dead?4:5)),ids=['a','b','c','d','e','f'].slice(0,n);
  const players=ids.map((id,i)=>({id,name:'P'+id,seat:[1,3,4,6,8,9][i],stack:[2000,1500,800,3000,1200,2600][(i+seed)%6]}));
  let dealer=ids[Math.floor(r()*n)];const hero=ids[Math.floor(r()*n)];
  // A dead button sits on the empty seat after the player who plays in its place.
  const taken=new Set(players.map(p=>p.seat)),deadButton=dead==='button'||dead==='both'?(()=>{const p=players.find(p=>!taken.has(p.seat+1)&&p.id===dealer)||players.find(p=>!taken.has(p.seat+1));dealer=p.id;return p.seat+1;})():null;
  const deadSB=dead==='sb'||dead==='both';
  const t=table({players,dealer,deadSB,deadButton});const ps=t.ps;
  const seats=[...ps].sort((a,b)=>a.seat-b.seat),d=seats.findIndex(p=>p.id===dealer),ring=[...seats.slice(d),...seats.slice(0,d)],bbAt=n===2||deadSB?1:2;
  const order=street=>street===0?[...ring.slice(bbAt+1),...ring.slice(0,bbAt+1)]:[...ring.slice(1),ring[0]];
  const frames=[];let pending=new Set(),shown=false;
  const emit=(why)=>{const f=t.frame();if(onlyYourTurn&&f.acting!==hero)f.acting=null;frames.push({frame:f,lines:t.lines.length,yourTurn:t.acting===hero,why});pending=new Set();
    // Sometimes a frame with the stack moved but not the chips (or the reverse), which must change nothing.
    if(r()<.15){const g=t.frame();const p=g.players[Math.floor(r()*g.players.length)];p.stack-=7;frames.push({frame:g,half:true});}};
  emit('deal');
  const boards=[['8h','9d','8s'],['Ah'],['2c']],texts=['Flop:  [8♥, 9♦, 8♠]','Turn: 8♥, 9♦, 8♠ [A♥]','River: 8♥, 9♦, 8♠, A♥ [2♣]'];
  for(let street=0;street<4;street++){
    let max=street===0?20:0,acted=new Set(),i=street===0?0:0;const o=order(street);let lastRaise=street===0?20:20;
    const live=()=>ps.filter(p=>!p.folded);const canAct=()=>live().filter(p=>p.stack>0);
    if(live().length<2)break;
    for(let guard=0;guard<60;guard++){
      const p=o[i%o.length];i++;
      if(p.folded||p.stack<=0)continue;
      if(acted.has(p.id)&&p.bet>=max)break;
      if(live().length<2)break;
      if(canAct().length<2&&p.bet>=max)break;
      // A frame before this player acts when they acted since the last one (never twice in one frame), after a bet,
      // a raise or any step of yours (each redraws the page while the next player thinks), or at random. Only passive
      // steps (PokerNow's check, fold and call-any boxes act at once) arrive several to a frame.
      t.turn(p.id);
      if(pending.has(p.id)||p.id===hero||shown||r()<.55)emit('turn');
      const owe=max-p.bet,roll=r(),before=t.lines.length;
      if(owe>0&&roll<.25)t.act(p.id,'folds');
      else if(owe>0&&roll<.7||owe>0&&p.stack<=owe)t.act(p.id,'calls',Math.min(max,p.bet+p.stack));
      else if(owe===0&&roll<.55)t.act(p.id,'checks');
      else{
        const minTo=max+Math.max(lastRaise,20),cap=p.bet+p.stack;
        if(cap<=max)t.act(p.id,'calls',cap);
        else{const to=r()<.12||minTo>=cap?cap:Math.min(cap,minTo+Math.floor(r()*(cap-minTo)/4));lastRaise=Math.max(lastRaise,to-max);t.act(p.id,max>0?'raises to':'bets',to);max=to;acted=new Set();}
      }
      acted.add(p.id);pending.add(p.id);shown=p.id===hero||/ (bets|raises to) /.test(t.lines[before]||'');
      // PokerNow keeps marking the player who just acted for a moment after their chips (or fold) land. It is not
      // anyone's turn: a check moves nothing, so the record can only see it once the mark moves on.
      // Your own step and any bet or raise are always drawn before anything else happens (a raise over an all-in is
      // seen before PokerNow returns the part nobody can call).
      if(linger&&(r()<.5||p.id===hero||/ (bets|raises to) /.test(t.lines[before]||''))){t.turn(p.id);emit('lingering mark');for(const f of frames.slice(-2))f.yourTurn=false;}
    }
    if(live().length<2||street===3)break;
    // An uncalled bet comes back before the next card, as PokerNow does it.
    const bets=live().map(p=>p.bet).sort((x,y)=>y-x),top=live().find(p=>p.bet===bets[0]),second=Math.max(0,...ps.filter(p=>p!==top).map(p=>p.bet));
    if(bets[0]>second){const back=bets[0]-second;top.stack+=back;top.bet=second;t.pot-=back;t.lines.push(`Uncalled bet of ${back} returned to "${top.name} @ ${top.id}"`);}
    if(shown||r()<.6){emit('end of street');if(linger)for(const f of frames.slice(-2))f.yourTurn=false;}  // a last call is sometimes seen with the next card
    const marked=t.acting;t.deal(boards[street],texts[street]);
    // A run-out: with lingering marks, each card is seen on its own with the last player still marked.
    if(canAct().length<2&&linger){t.turn(marked);emit('run out');for(let s=street+1;s<3;s++){t.deal(boards[s],texts[s]);t.turn(marked);emit('run out');}break;}
    if(canAct().length<2){for(let s=street+1;s<3;s++)t.deal(boards[s],texts[s]);emit('run out');break;}
    if(linger&&marked){t.turn(marked);emit('new card, old mark');for(const f of frames.slice(-2))f.yourTurn=false;}
    // A new card always changes the page, so each street is seen before anyone acts on it.
    const first=order(street+1).find(p=>!p.folded&&p.stack>0);t.turn(first.id);emit('deal');
  }
  if(linger){emit('end of hand');for(const f of frames.slice(-2))f.yourTurn=false;}
  return {t,frames,hero,n};
}
test('random hands: at each of your turns the record says what PokerNow’s log says',()=>{
  let turns=0,solves=0,records=0;
  for(const onlyYourTurn of [false,true])for(let seed=1;seed<=300;seed++){
    const {t,frames,hero}=randomHand(seed,{onlyYourTurn}),log=t.log();
    const j=T.start(frames[0].frame);assert(j,`seed ${seed}: a fresh deal starts a record`);records++;
    for(const {frame,lines,yourTurn,half} of frames){
      T.advance(j,frame);
      assert.equal(j.ok,true,`seed ${seed}: ${j.why}`);
      if(half||!yourTurn)continue;
      const truth=log.slice(0,lines),mine=T.entries(j);
      assert.deepEqual(steps(mine,hero),steps(truth,hero),`seed ${seed}${onlyYourTurn?' (only your turn marked)':''}`);
      turns++;
      if(frame.board.length>=3&&frame.players.filter(p=>!p.folded).length===2){
        const state=spot(frame,hero,['Kc','Qc']);if(state.hero.stack<=0)continue;
        const a=D.prepare(state,mine,{players:[]},{betSizes:'33%, 75%',raiseSizes:'a'}),b=D.prepare(state,truth,{players:[]},{betSizes:'33%, 75%',raiseSizes:'a'});
        assert.deepEqual(a,b,`seed ${seed}: the same spot for the solver`);if(a.supported)solves++;
      }
    }
  }
  assert(turns>1500&&solves>150,`${turns} turns, ${solves} solver spots`);
});

/* PokerNow keeps marking the player who just acted for a moment, also when their call closes the betting round and
   when everyone else is all-in. Read as the turn going round again, that mark wrote checks nobody made: in 13 of the 16
   hands of the user's game on November 8, 2026, Atlas's record and PokerNow's log first differed at such a check. */
test('a lingering mark on the player who just acted adds no checks, and an all-in run-out has none',()=>{
  let hands=0,frames=0;
  for(let seed=1;seed<=300;seed++){
    const {t,frames:fs,hero}=randomHand(seed,{linger:true}),log=t.log();
    const j=T.start(fs[0].frame);assert(j);
    for(const {frame,lines,yourTurn,half} of fs){
      T.advance(j,frame);assert.equal(j.ok,true,`seed ${seed}: ${j.why}`);frames++;
      if(half||!yourTurn)continue;
      assert.deepEqual(steps(T.entries(j),hero),steps(log.slice(0,lines),hero),`seed ${seed}: at your turn`);
    }
    // The last checks before the showdown are never seen by the record (no card or turn comes after them); the log
    // being further along is not a difference.
    const whole=T.agrees(log,T.entries(j),hero,5),mine=steps(T.entries(j),hero),truth=steps(log,hero);
    assert.equal(whole.conflict,'',`seed ${seed}: no difference reported`);
    assert.deepEqual(mine,truth.slice(0,mine.length),`seed ${seed}: the record is the log so far`);
    assert(truth.slice(mine.length).every(x=>/ checks /.test(x)),`seed ${seed}: only final checks missing: ${truth.slice(mine.length)}`);
    hands++;
  }
  assert(hands===300&&frames>6000,`${hands} hands, ${frames} frames`);
  // The 77 hand: an all-in for 270 called three ways, then the big blind bets and is called on the flop and the turn,
  // with each caller's seat still marked when the next card comes.
  const four=[{id:'bt',name:'Button',stack:1540},{id:'sb',name:'Small',stack:960},{id:'bb',name:'Big',stack:1605},{id:'co',name:'Short',stack:270}];
  const t=table({players:four,dealer:'bt',sb:50,bb:100});
  const j=T.start(t.turn('co').frame());assert(j);
  const feed=()=>T.advance(j,t.frame());
  t.act('co','raises to',270).turn('co');feed();t.turn('bt');feed();
  t.act('bt','calls',270).turn('bt');feed();t.turn('sb');feed();
  t.act('sb','calls',270).turn('sb');feed();t.turn('bb');feed();
  t.act('bb','calls',270).turn('bb');feed();
  t.deal(['9d','Ks','Kh'],'Flop:  [9♦, K♠, K♥]').turn('bb');feed();t.turn('sb');feed();
  t.act('sb','checks').turn('sb');feed();t.turn('bb');feed();
  t.act('bb','bets',200).turn('bb');feed();t.turn('bt');feed();
  t.act('bt','folds').turn('bt');feed();t.turn('sb');feed();
  t.act('sb','calls',200).turn('sb');feed();
  t.deal(['5c'],'Turn: 9♦, K♠, K♥ [5♣]').turn('sb');feed();
  t.act('sb','checks').turn('sb');feed();t.turn('bb');feed();
  t.act('bb','bets',200).turn('bb');feed();t.turn('sb');feed();
  t.act('sb','calls',200).turn('sb');feed();
  t.deal(['2s'],'River: 9♦, K♠, K♥, 5♣ [2♠]').turn('sb');feed();
  assert.equal(j.ok,true,j.why);
  assert.deepEqual(steps(T.entries(j),'sb'),steps(t.log(),'sb'));
  assert(!T.entries(j).some(e=>/"(Big @ bb|Button @ bt)" checks/.test(e.msg)),'no check by a player who already acted');
});

test('a player PokerNow folds the moment the cards come out is not a difference from the log',()=>{
  // Seven seats; the first to act had chosen to fold in advance, so Atlas's first look at the hand has them without
  // cards and the next player marked.
  const seven=['bt','sb','bb','u1','u2','u3','co'].map(id=>({id,name:id.toUpperCase()}));
  const t=table({players:seven,dealer:'bt'});
  t.act('u1','folds');
  const first=t.turn('u2').frame();first.players=first.players.filter(p=>p.id!=='u1');
  const j=T.start(first);assert(j,'the record starts');
  t.act('u2','folds').act('u3','folds').act('co','raises to',60).turn('bt');T.advance(j,t.frame());
  t.act('bt','folds').act('sb','folds').turn('bb');T.advance(j,t.frame());
  const log=t.log(),check=T.agrees(log,T.entries(j),'bb',5);
  assert.equal(check.conflict,'');assert.equal(check.agrees,true);
  // A missing player who did anything but fold first is still a difference.
  const called=log.map(e=>/"U1 @ u1" folds/.test(e.msg)?{...e,msg:'"U1 @ u1" calls 20'}:e);
  assert.equal(T.agrees(called,T.entries(j),'bb',5).conflict,'roster');
});

test('live advice from the table’s record: no wait for the log, no extra request, and the log decides when it differs',async()=>{
  const vm=require('node:vm'),{readFileSync}=require('node:fs'),A=require('../extension/engine.js'),P=require('../extension/preflop.js');
  const warnings=[],context={Date,AtlasHistory:H,PokerAtlas:A,AtlasDecision:D,AtlasPreflop:P,AtlasTableLog:T,chrome:{},AtlasLog:{record:e=>warnings.push(e)}};
  vm.runInNewContext(readFileSync(require('node:path').join(__dirname,'../extension/solver-service.js'),'utf8'),context);
  // The button opens; the big blind (you) is to act. PokerNow's log has nothing of this hand yet.
  const t=table({players:[{id:'h1',name:'Hero'},{id:'v1',name:'Vil'}],dealer:'h1'});
  const j=T.start(t.turn('h1').frame());
  t.act('h1','raises to',50).turn('v1');T.advance(j,t.frame());
  const state=spot(t.frame(),'v1',['Ac','Kd']);
  let record=null;const polls=[],recorder={ready:Promise.resolve(),db:{get:async()=>record&&{data:record},all:async()=>[]},trackers:{},poll:async o=>{polls.push(o);}};
  const ask=()=>context.solveAtlasDecision(recorder,{source:{origin:'o',gameId:'g'},tracker:{heroId:'v1'},state,options:{},table:T.entries(j)});
  const early=await ask();
  assert.equal(early.method,'chart');assert.equal(early.choices[0].kind,'raise');assert.equal(early.provisional,true);
  assert.equal(polls.length,0);                                              // the record covers it: no request to PokerNow
  // The log arrives and agrees: the same advice, now settled.
  record=H.parse({origin:'o',gameId:'g',entries:t.log(),heroId:'v1'})[0];
  const settled=await ask();assert.equal(settled.provisional,undefined);assert.deepEqual(settled.choices,early.choices);
  // A log that says otherwise (a raise to 60) wins, and the difference is logged once. Here the table shows 50, so
  // neither is trusted until they agree: Atlas waits instead of advising from either.
  record=H.parse({origin:'o',gameId:'g',entries:t.log().map(e=>({...e,msg:e.msg.replace('raises to 50','raises to 60')})),heroId:'v1'})[0];
  const corrected=await ask();
  assert.equal(corrected.supported,false);assert.match(corrected.reason,/^Waiting/);
  assert.equal(warnings.filter(w=>w.source==='table').length,1);assert.match(warnings[0].message,/differs from Atlas’s record of the table \(step 3\) in hand #5; the log is used/);
  await ask();assert.equal(warnings.filter(w=>w.source==='table').length,1);
});

/* A tournament's dead button rule. A player who busts from the big blind leaves the next hand without a small blind
   ("Dead Small Blind") and the hand after with the button on their empty seat. In the user's game of November 8,
   2026 (hands #24, #25 and #32), Atlas's record refused both kinds of hand, and its reader dropped PokerNow's log of a
   dead-button hand, so the pocket aces of hand #25 got no play in 8.9 seconds. */
test('random hands with a dead small blind, a dead button or both: the record says what PokerNow’s log says',()=>{
  let turns=0,solves=0;
  // The last mode draws every bet and raise before anything else happens (and the lingering mark of each player who
  // just acted), so the whole hand can be held to PokerNow's log at the end; the others only at your turns.
  for(const dead of ['sb','button','both'])for(const mode of [{},{onlyYourTurn:true},{linger:true}])for(let seed=1;seed<=150;seed++){
    const {onlyYourTurn=false,linger=false}=mode,{t,frames,hero}=randomHand(seed,{...mode,dead}),log=t.log();
    const j=T.start(frames[0].frame);assert(j,`${dead} seed ${seed}: a fresh deal starts a record (${T.why(frames[0].frame)})`);
    for(const {frame,lines,yourTurn,half} of frames){
      T.advance(j,frame);assert.equal(j.ok,true,`${dead} seed ${seed}: ${j.why}`);
      if(half||!yourTurn)continue;
      const truth=log.slice(0,lines),mine=T.entries(j);
      assert.deepEqual(steps(mine,hero),steps(truth,hero),`${dead} seed ${seed}${onlyYourTurn?' (only your turn marked)':linger?' (lingering marks)':''}`);
      assert.equal(T.agrees(truth,mine,hero,5).agrees,true,`${dead} seed ${seed}: the record agrees with the log so far`);
      turns++;
      if(frame.board.length>=3&&frame.players.filter(p=>!p.folded).length===2){
        const state=spot(frame,hero,['Kc','Qc']);if(state.hero.stack<=0)continue;
        const a=D.prepare(state,mine,{players:[]},{betSizes:'33%, 75%',raiseSizes:'a'}),b=D.prepare(state,truth,{players:[]},{betSizes:'33%, 75%',raiseSizes:'a'});
        assert.deepEqual(a,b,`${dead} seed ${seed}: the same spot for the solver`);if(a.supported)solves++;
      }
    }
    if(linger)assert.equal(T.agrees(log,T.entries(j),hero,5).conflict,'',`${dead} seed ${seed}: no difference from the whole log`);
  }
  assert(turns>1500&&solves>120,`${turns} turns, ${solves} solver spots`);
});

// The user's seats in hands #24 and #25 (names changed). Seat 6 is the empty seat of the player who busted in #23.
const BUST=[{id:'me',name:'Me',seat:1,stack:874},{id:'p2',name:'Two',seat:2,stack:1090},{id:'p3',name:'Three',seat:3,stack:3142},{id:'p4',name:'Four',seat:4,stack:36},
  {id:'p5',name:'Five',seat:5,stack:545},{id:'p7',name:'Seven',seat:7,stack:415},{id:'p10',name:'Ten',seat:10,stack:1898}];
test('the hand after a bust from the big blind: no small blind, and the record follows it as PokerNow logs it',()=>{
  const t=table({players:BUST,dealer:'p5',deadSB:true,sb:75,bb:150,number:24});
  assert.match(t.lines[2],/^Dead Small Blind$/);
  const j=T.start(t.turn('p10').frame());assert(j,T.why(t.frame()));
  assert.equal(T.entries(j)[2].msg,'Dead Small Blind');
  // The player after the big blind opens; you are next, two seats after the big blind.
  t.act('p10','raises to',300).turn('me');T.advance(j,t.frame());
  assert.deepEqual(steps(T.entries(j),'me',24),steps(t.log(),'me',24));
  assert.deepEqual(T.positions(j),{p5:'BTN',p7:'BB',p10:'UTG',me:'UTG+1',p2:'UTG+2',p3:'HJ',p4:'CO'});
  t.act('me','folds').act('p2','folds').act('p3','folds').act('p4','folds').act('p5','folds').act('p7','folds');T.advance(j,t.frame());
  assert.deepEqual(T.agrees(t.log(),T.entries(j),'me',24),{agrees:true,ahead:0,conflict:''});
});
test('the hand after that: the button on the empty seat, the player before it last to act, and a play for your aces at once',()=>{
  const P=require('../extension/preflop.js');
  const t=table({players:BUST,dealer:'p5',deadButton:6,sb:75,bb:150,number:25});
  assert.match(t.lines[0],/\(dead button\) --$/);
  // You are first to act, at the deal.
  const j=T.start(t.turn('me').frame());assert(j,T.why(t.frame()));
  assert.match(T.entries(j)[0].msg,/\(dead button\) --$/);
  assert.deepEqual(T.positions(j),{p5:'BTN',p7:'SB',p10:'BB',me:'UTG',p2:'UTG+1',p3:'HJ',p4:'CO'});
  const state=spot(t.frame(),'me',['Ad','As']);
  const fromTable=P.advise(state,T.entries(j),{players:[]}),fromLog=P.advise(state,t.log(),{players:[]});
  assert.equal(fromTable.supported,true,fromTable.reason);assert.equal(fromTable.choices[0].kind,'allin');
  assert.deepEqual(fromTable.choices,fromLog.choices);                       // the same play once PokerNow’s log reads
  // Everyone folds to your raise, in the order of play from you round to the big blind.
  t.act('me','raises to',525);T.advance(j,t.frame());
  for(const id of ['p2','p3','p4','p5','p7','p10']){t.act(id,'folds');T.advance(j,t.frame());}
  assert.deepEqual(steps(T.entries(j),'me',25),steps(t.log(),'me',25));
  assert.deepEqual(T.agrees(t.log(),T.entries(j),'me',25),{agrees:true,ahead:0,conflict:''});
  // With no button on the page at all, the seat before the first blind plays in its place.
  const k=T.start(table({players:BUST,dealer:'p5',deadButton:6,sb:75,bb:150,number:25}).turn('me').frame({dealerSeat:null}));
  assert(k);assert.deepEqual(T.positions(k),T.positions(T.start(table({players:BUST,dealer:'p5',deadButton:6,sb:75,bb:150,number:25}).turn('me').frame())));
});
test('a dead button or a missing small blind is read only when the chips in front show exactly that',()=>{
  const three=[{id:'a',name:'A',seat:1},{id:'b',name:'B',seat:3},{id:'c',name:'C',seat:5}];
  // Heads-up the button is always a player: an empty button seat there is not read as a dead button.
  assert.equal(T.why(table({players:three.slice(0,2),dealer:'a'}).frame({dealerSeat:2})),'the dealer button was not at a seat with cards');
  // The button on an empty seat that the blinds do not follow.
  assert.equal(T.why(table({players:three,dealer:'a'}).frame({dealerSeat:4})),'the dealer button was not at a seat with cards');
  // A big blind next to the button with the small blind’s chips missing only counts when it is the table’s big blind.
  const half=table({players:three,dealer:'a',deadSB:true}),f=half.frame();
  assert(T.start(f));assert.equal(T.why({...f,bigBlind:0}),'the blinds were not in front of the blind seats');
  assert.equal(T.why({...f,bigBlind:40}),'the blinds were not in front of the blind seats');
  // A small blind still being drawn (its chips out, the big blind’s not yet) waits for the next frame.
  const early=table({players:three,dealer:'a'}).frame();early.players.find(p=>p.id==='a').bet=0;early.players.find(p=>p.id==='c').bet=0;
  assert.equal(T.start(early),null);
});
