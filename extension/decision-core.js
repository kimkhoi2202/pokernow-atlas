/* Model construction is deliberately separate from the equilibrium solver. */
(function(root){
  'use strict';
  const H=typeof module!=='undefined'?require('./history-core.js'):root.AtlasHistory;
  const A=typeof module!=='undefined'?require('./engine.js'):root.PokerAtlas;
  // Chart ranges by seat and preflop line (preflop.js), looked up when used: the background worker loads preflop.js,
  // the table's own scripts do not need it and keep the statistics-only estimate.
  const charts=()=>typeof module!=='undefined'?require('./preflop.js'):root.AtlasPreflop;
  const rounds={3:'flop',4:'turn',5:'river'},rank='23456789TJQKA';
  const fail=reason=>({supported:false,reason});
  const chip=n=>Math.round(n*100);
  function strength(a,b){
    const x=rank.indexOf(a[0])+2,y=rank.indexOf(b[0])+2,hi=Math.max(x,y),lo=Math.min(x,y),gap=hi-lo;
    // A transparent ordering prior, not a preflop GTO chart or equity calculation.
    return x===y?hi*4+25:hi*2+lo+(a[1]===b[1]?5:0)+(gap<=1?4:gap<=2?2:0)+(hi===14?3:0);
  }
  const deck=Array.from({length:52},(_,n)=>rank[Math.floor(n/4)]+'cdhs'[n%4]);
  const combos=[];
  for(let a=0;a<52;a++)for(let b=a+1;b<52;b++)combos.push({cards:[deck[a],deck[b]],score:strength(deck[a],deck[b])});
  combos.sort((a,b)=>b.score-a.score);
  /* How often a player who follows the charts enters the pot (VPIP) and raises first or re-raises (PFR), by the
   * number of players dealt in. A player's ratio to these says how much wider or tighter than the charts they play. */
  const EXPECTED={vpip:[0,0,.72,.42,.33,.28,.25,.23,.21,.19,.18],pfr:[0,0,.45,.32,.26,.22,.2,.18,.17,.15,.14]};
  // The board's own made-hand category (a pair, two pair, trips on board, or a five-card board's hand).
  function boardRank(board){
    if(board.length>=5)return A.category(A.evaluate(board.slice(0,5).map(A.card)));
    const counts=Object.values(board.reduce((m,c)=>(m[c[0]]=(m[c[0]]||0)+1,m),{})).sort((a,b)=>b-a);
    return counts[0]>=4?7:counts[0]===3?3:counts[0]===2&&counts[1]===2?2:counts[0]===2?1:0;
  }
  // A bet or raise is into a dry side pot when someone went all-in earlier in the hand and no bet or raise has been
  // made since (the calls of that all-in close its street).
  function drySidePot(actions,bet){
    const i=actions.indexOf(bet);if(i<0)return false;
    const allin=actions.slice(0,i).map((a,k)=>({a,k})).filter(({a})=>a.playerId!==bet.playerId&&/all in/i.test(a.msg||'')&&['bets','raises to','calls'].includes(a.kind)).at(-1);
    if(!allin)return false;
    return !actions.slice(allin.k+1,i).some(a=>['bets','raises to'].includes(a.kind));
  }
  function estimatedRange(player,stats,priorActions,dealt=0,parsed=null){
    const n=stats?.hands||0, vpip=A.metric(stats,'vpip'),pfr=A.metric(stats,'pfr');
    const voluntary=priorActions.filter(a=>a.playerId===player.id&&a.street==='preflop'&&['calls','raises to'].includes(a.kind));
    const raises=priorActions.filter(a=>a.street==='preflop'&&a.kind==='raises to');
    const raised=voluntary.some(a=>a.kind==='raises to'),reraised=raises.length>1&&raised;
    const headsUp=dealt===2,measure=raised?pfr:vpip;
    // 1. The chart range for this seat and line, widened or narrowed to how this player has played here. The ratio to
    //    a chart player's VPIP or PFR is shrunk toward 1 over the first 40 hands, and held between half and double.
    const P=charts(),chart=parsed&&P?.lineRange?.(parsed,player.id);
    let selected,fraction,basis,ratio=1,label='';
    if(chart){
      const expect=EXPECTED[raised?'pfr':'vpip'][Math.min(10,Math.max(2,dealt||2))],d=measure.d||0,seen=d?(measure.n||0)/d:expect;
      ratio=Math.max(.5,Math.min(2,(40+d*seen/expect)/(40+d)));
      const classes=P.resize(chart.classes,Math.min(.95,chart.width*ratio),chart.exclude);
      selected=combos.filter(c=>classes.has(P.classOf(c.cards)));
      fraction=selected.length/1326;basis=d?'chart-history':'chart';label=chart.label;
    }else{
      // 2. Otherwise the statistics alone, over a transparent ordering of starting hands.
      const prior=raised?(headsUp?.8:.22):(headsUp?.65:.45);
      fraction=(prior*40+(measure.n||0))/(40+(measure.d||n));
      // Heads-up, a player who 3-bets or 4-bets is much tighter than an opener who just calls the re-raise.
      if(reraised)fraction*=headsUp&&(raises[0].playerId!==player.id||raises.filter(a=>a.playerId===player.id).length>1)?.3:.6;
      if(!voluntary.length)fraction=.8; // e.g. a checked big blind
      fraction=Math.max(.08,Math.min(.9,fraction));
      const cutoff=combos[Math.min(1325,Math.floor(fraction*1326))].score;
      selected=combos.filter(c=>c.score>=cutoff);
      basis=!voluntary.length?'unopened':n?'history':'prior';
    }
    // Condition prior streets on visible actions, without reading future cards/reveals. A hand's strength is what its
    // own cards add to the board: on K-K-9 every hand already holds the board's pair, so an ace-high is still nothing
    // and a pocket pair below the kings is one pair, not "two pair".
    const earlier=priorActions.filter(a=>a.playerId===player.id&&a.board.length>=3&&['bets','raises to','calls'].includes(a.kind));
    const boardCategory=new Map(earlier.map(a=>[a.board.join(''),boardRank(a.board)]));
    // A bet or raise into an empty side pot (someone all-in, nothing bet since) helps the all-in player whenever it
    // makes a hand fold, so players rarely do it without a strong hand: weak hands keep 3% of their weight, not 12%.
    const dry=new Set(earlier.filter(a=>a.kind!=='calls'&&drySidePot(priorActions,a)));
    const items=selected.map(c=>{
      let w=1;
      for(const a of earlier){
        if(c.cards.some(card=>a.board.includes(card)))continue;
        const added=A.category(A.evaluate([...c.cards,...a.board].map(A.card)))-boardCategory.get(a.board.join(''));
        const value=added>=2?1:added===1?.65:.18;
        w*=a.kind==='calls'?Math.max(.22,value):dry.has(a)?(added>=2?1:added===1?.5:.03):Math.max(.12,value);
      }
      return {cards:c.cards,weight:Math.max(.01,w)};
    });
    // basis says where the width came from, so the interface can describe it honestly.
    return {text:items.map(c=>[...c.cards].sort((a,b)=>rank.indexOf(b[0])-rank.indexOf(a[0])).join('')+':'+c.weight.toFixed(3)).join(','),items,fraction,sample:n,combos:items.length,basis,label,ratio,headsUp};
  }
  // The solver only gives a strategy to hands in your range. An estimate, or a range typed in Settings, can leave out
  // the hand you actually hold; it is added at a small weight, which barely changes the range. A typed range that
  // already covers the hand (AKs covers AhKh) keeps its own weight: the solver reads the groups last to first, so the
  // typed group decides.
  function withHand(text,cards){
    const key=c=>[...c].sort((a,b)=>rank.indexOf(b[0])-rank.indexOf(a[0])||'cdhs'.indexOf(a[1])-'cdhs'.indexOf(b[1])).join('');
    const mine=key(cards);
    return String(text).split(',').some(t=>t.split(':')[0]===mine)?text:(text?text+',':'')+mine+':0.050';
  }
  // PokerNow's smallest bet is one big blind. A pot share below it (a third of a small pot) becomes that minimum bet.
  function legalBets(sizes,pot,bb){
    const out=[];
    for(const t of String(sizes).split(',').map(s=>s.trim()).filter(Boolean)){
      const share=t.match(/^(\d+(?:\.\d+)?)%$/),size=share&&bb>0&&Number(share[1])/100*pot<bb?chip(bb)+'c':t;
      if(!out.includes(size))out.push(size);
    }
    return out.join(', ');
  }
  // presolve: the street as it stands before your turn (the other player may be to act), for the Mac helper to solve
  // ahead; your decision on it is then answered from that tree when its line is in it.
  function prepare(state,entries,stats,options={},{presolve=false}={}){
    if(!state?.yourTurn&&!presolve||!state.hero?.active)return fail('Waiting for your turn');
    if(!/^No Limit Texas Hold'em$/i.test(state.variant||''))return fail('Solver supports no-limit Hold’em');
    if(!state.supported)return fail('Multiple boards are not supported');
    if(state.hero?.cards?.length!==2)return fail('Waiting for your cards');
    if(!rounds[state.board?.length])return fail('No preflop solution installed');
    const alive=state.players.filter(p=>p.active&&!p.folded);
    if(alive.length!==2)return fail('Multiway solver unavailable');
    if(state.players.some(p=>p.id!==state.hero.id&&p.cards?.length))return fail('Exposed opponent cards need a different model');
    const parsed=H.parse({origin:'',gameId:'',entries,heroId:state.hero.id}).find(h=>h.number===state.handNumber);
    if(!parsed)return fail('Waiting for the public action log');
    if(parsed.status==='complete')return fail('This hand has ended');
    const street=rounds[state.board.length],marker=parsed.actions.findIndex(a=>a.kind==='street'&&a.street===street);
    if(marker<0||parsed.actions.at(-1)?.board.join('')!==state.board.join(''))return fail('Waiting for the board in the public log');
    const before=parsed.actions.slice(0,marker),acted=parsed.actions.slice(marker+1).filter(a=>['checks','bets','raises to','calls','folds'].includes(a.kind));
    const folded=new Set(before.filter(a=>a.kind==='folds').map(a=>a.playerId));
    const started=parsed.players.filter(p=>!folded.has(p.id)),remaining=started.filter(p=>alive.some(q=>q.id===p.id));
    if(remaining.length!==2||alive.some(p=>!remaining.some(q=>q.id===p.id)))return fail('A multiway street needs a different solver');
    /* A street that began with three or more players and is heads-up now: when everyone who has left it folded
       without putting a chip in on it (they checked, or folded to the first bet), it is replayed as if only the two
       players left had been in it from the start. The pot is the same and their checks and folds drop out of the line.
       A bet made before they folded was aimed at more players, which usually means a stronger hand than the solver
       assumes, so the play is labelled as worked out this way (model.replayed). Someone who bet, raised or called
       first left chips on this street that a two-player tree cannot place: the Simple guide answers instead. */
    const out=started.filter(p=>!remaining.includes(p)),by=id=>acted.filter(a=>a.playerId===id);
    if(out.some(p=>!by(p.id).some(a=>a.kind==='folds')))return fail('Waiting for the public action log');
    if(out.some(p=>by(p.id).some(a=>a.kind!=='checks'&&a.kind!=='folds')))return fail('A player who folded on this street had put chips in first');
    const current=acted.filter(a=>remaining.some(p=>p.id===a.playerId));
    const bet=new Map(remaining.map(p=>[p.id,0]));
    for(const a of current)if(bet.has(a.playerId)&&['bets','raises to','calls'].includes(a.kind))bet.set(a.playerId,a.amount);
    if(alive.some(p=>Math.abs((p.bet||0)-bet.get(p.id))>.011))return fail('Waiting for the latest bet in the public log');
    const rootPot=parsed.actions[marker].pot;
    const stacks=[];
    const prefix=H.derive({...parsed,rawEntries:parsed.rawEntries.filter(e=>Number(e.createdAt)<=Number(parsed.actions[marker].id)),snapshots:[]});
    remaining.forEach((p,i)=>stacks[i]=prefix.players.find(q=>q.id===p.id).startStack-prefix.players.find(q=>q.id===p.id).invested);
    const stack=Math.min(...stacks);
    if(rootPot<=0||stack<=0||rootPot+stack>10000000)return fail('Stack or pot is outside solver limits');
    if(Math.abs(state.pot-(rootPot+[...bet.values()].reduce((a,b)=>a+b,0)))>.011)return fail('Waiting for the pot in the public log');
    // Postflop the order runs from the button's left, the button (or, with a dead button, the seat before it) last: IP.
    const seat=H.seating(parsed);
    if(!seat)return fail('Dealer position was not captured');
    const order=seat.postflop.filter(p=>remaining.some(q=>q.id===p.id));
    const hero=order.findIndex(p=>p.id===state.hero.id);
    if(hero<0)return fail('Your position is unknown');
    let turn=0;const line=[];
    for(const a of current){
      if(order[turn]?.id!==a.playerId)return fail('Action order is incomplete');
      const kind={checks:'check',calls:'call',folds:'fold',bets:'bet','raises to':'raise'}[a.kind];
      if(kind==='fold'||kind==='call')return fail('Waiting for a new decision');
      // Both players checked: the street is over, and a table that still shows your turn is a moment behind the log.
      if(kind==='check'&&line.at(-1)?.kind==='check')return fail('Waiting for a new decision');
      // An all-in is as big as the shorter stack: a bigger stack's shove only puts that much at risk, and the solver
      // reads it that way (a 300 shove against 285 behind is an all-in of 285).
      const allin=a.amount>=stack-.01&&['bet','raise'].includes(kind);
      line.push({kind:allin?'allin':kind,amount:chip(allin?stack:a.amount)});turn^=1;
    }
    if(turn!==hero&&!presolve)return fail('Waiting for the action log to match your turn');
    const ranges=order.map(p=>estimatedRange(p,stats?.players?.find(q=>q.id===p.id),before,parsed.players.length,parsed));
    const text=ranges.map((r,i)=>{const typed=String(options[i===0?'oopRange':'ipRange']||'').trim(),t=typed||r.text;return i===hero?withHand(t,state.hero.cards):t;});
    const bb=parsed.actions.find(a=>a.kind==='posts a big blind of')?.amount||0;
    const input={board:state.board,ranges:text,pot:chip(rootPot),stack:chip(stack),hero,hole:state.hero.cards,line,
      betSizes:legalBets(options.betSizes||'50%, a',rootPot,bb),raiseSizes:options.raiseSizes||'2.5x',rake:Number(options.rake||0)/100,rakeCap:chip(Number(options.rakeCap||0)),
      // A flop solve builds the turn and river with a smaller menu of their own.
      ...(options.streets?{turnSizes:options.streets.turn,riverSizes:options.streets.river}:{})};
    return {supported:true,input,model:{street,hero:hero?'IP':'OOP',ranges:order.map((p,i)=>({id:p.id,name:p.name,position:i?'IP':'OOP',source:options[i?'ipRange':'oopRange']?'Manual':'History estimate',fraction:ranges[i].fraction,sample:ranges[i].sample,combos:ranges[i].combos,basis:ranges[i].basis,label:ranges[i].label,ratio:ranges[i].ratio,headsUp:ranges[i].headsUp})),betSizes:input.betSizes,raiseSizes:input.raiseSizes,laterSizes:options.streets?{turn:options.streets.turn,river:options.streets.river}:null,rake:input.rake,rakeCap:input.rakeCap/100,rootPot,effectiveStack:stack,
      ...(out.length?{replayed:out.map(p=>({id:p.id,name:p.name}))}:{})}};
  }
  /* ---------- Whichever comes first: the table or PokerNow's log ----------
   * When it is your turn, the log usually has everything except the last action or two, which the table already
   * shows as chips in front of a player or folded cards. fill() adds those as provisional log lines, walking the
   * acting order from the last logged action, and keeps them only if they reproduce the table exactly (every bet
   * and fold). When the table has already dealt the next street, the street the log has not closed is closed too:
   * everyone still in must have matched the last bet, so the missing actions are calls, checks or folds in order,
   * then the new board. Those lines are kept only if the pot and every stack also match the table; a missing raise
   * would not, and then Atlas waits for the log. The real log replaces all of them on arrival. */
  const ACTS=['checks','bets','raises to','calls','folds'],ORDER=['preflop','flop','turn','river'],BOARD={flop:3,turn:4,river:5};
  const SYMBOL={c:'♣',d:'♦',h:'♥',s:'♠'},cardsText=list=>list.map(c=>(c[0]==='T'?'10':c[0])+SYMBOL[c[1]]).join(', ');
  function streetLine(street,board){
    if(street==='flop')return `Flop:  [${cardsText(board.slice(0,3))}]`;
    if(street==='turn')return `Turn: ${cardsText(board.slice(0,3))} [${cardsText(board.slice(3,4))}]`;
    return `River: ${cardsText(board.slice(0,4))} [${cardsText(board.slice(4,5))}]`;
  }
  function fill(state,entries){
    const none={entries,added:0},hand=state?.hero?.id&&H.parse({origin:'',gameId:'',entries,heroId:state.hero.id}).find(h=>h.number===state.handNumber);
    if(!hand||hand.status==='complete'||!state.yourTurn)return none;
    const street=rounds[state.board?.length]||'preflop',marks=hand.actions.filter(a=>a.kind==='street'),logged=marks.at(-1)?.street||'preflop';
    const behind=ORDER.indexOf(street)-ORDER.indexOf(logged);
    if(behind<0||behind>1||!(state.board?.length===(BOARD[street]||0)))return none;
    // The street the log is on must show the table's cards so far.
    if(behind===1&&logged!=='preflop'&&marks.at(-1).board.join('')!==state.board.slice(0,BOARD[logged]).join(''))return none;
    const seat=H.seating(hand);
    if(!seat)return none;
    const n=seat.n,orderOf=st=>st==='preflop'?seat.preflop:seat.postflop;
    const folded=new Set(hand.actions.filter(a=>a.kind==='folds').map(a=>a.playerId)),bets=new Map(hand.players.map(p=>[p.id,p.streetBet]));
    const spent=new Map(hand.players.map(p=>[p.id,p.invested])),left=p=>p.startStack-spent.get(p.id);
    const tag=p=>`"${p.name} @ ${p.id}"`,lines=[];
    if(behind===1){
      const order=orderOf(logged),acts=hand.actions.filter(a=>a.street===logged&&ACTS.includes(a.kind));
      const lastBet=acts.map(a=>a.kind==='bets'||a.kind==='raises to').lastIndexOf(true),aggressor=lastBet>=0?acts[lastBet].playerId:null;
      const since=new Set(acts.slice(lastBet+1).map(a=>a.playerId)),max=Math.max(0,...bets.values());
      // Everyone still in who has not answered the last bet (or, with none, has not acted) owes an action.
      const owes=new Set(hand.players.filter(p=>!folded.has(p.id)&&left(p)>0&&p.id!==aggressor&&!since.has(p.id)).map(p=>p.id));
      let i=acts.length?order.findIndex(p=>p.id===acts.at(-1).playerId)+1:0;
      for(let step=0;step<n&&owes.size;step++){
        const p=order[(i+step)%n];if(!owes.has(p.id))continue;owes.delete(p.id);
        const live=state.players.find(q=>q.id===p.id),was=bets.get(p.id)||0;
        if(!live)return none;
        if(live.folded){lines.push(`${tag(p)} folds`);folded.add(p.id);continue;}
        if(was<max){const allin=left(p)<=max-was,to=allin?was+left(p):max;lines.push(`${tag(p)} calls ${to}${allin?' and go all in':''}`);spent.set(p.id,spent.get(p.id)+to-was);bets.set(p.id,to);}
        else lines.push(`${tag(p)} checks`);
      }
      if(owes.size)return none;
      lines.push(streetLine(street,state.board));
      for(const k of bets.keys())bets.set(k,0);
    }
    const order=orderOf(street),acted=behind?[]:hand.actions.filter(a=>a.street===street&&ACTS.includes(a.kind));
    // A street the log has already closed (everyone still in has answered the last bet, or all checked) has no turn
    // left to fill: the table is a moment behind the log, and the next card or the showdown is on its way.
    if(acted.length){
      const last=acted.map(a=>a.kind==='bets'||a.kind==='raises to').lastIndexOf(true),aggressor=last>=0?acted[last].playerId:null;
      const since=new Set(acted.slice(last+1).map(a=>a.playerId)),owe=hand.players.filter(p=>!folded.has(p.id)&&left(p)>0&&p.id!==aggressor);
      if(owe.length&&owe.every(p=>since.has(p.id)))return none;
    }
    let max=Math.max(0,...bets.values()),i=acted.length?order.findIndex(p=>p.id===acted.at(-1).playerId)+1:0;
    for(let step=0;step<n*3;step++){
      const p=order[i%n];i++;
      if(folded.has(p.id))continue;
      const live=state.players.find(q=>q.id===p.id),was=bets.get(p.id)||0;
      if(!live)return none;
      if(live.folded){lines.push(`${tag(p)} folds`);folded.add(p.id);continue;}
      const bet=live.bet||0,allin=(live.stack||0)<=0&&bet>was?' and go all in':'';
      if(p.id===state.hero.id&&bet===was)break;          // your turn, and you have not acted since the log
      if(left(p)<=0&&bet===was)continue;                  // already all-in
      if(bet>max){lines.push(`${tag(p)} ${max>0?'raises to':'bets'} ${bet}${allin}`);max=bet;}
      else if(bet===max&&bet>was)lines.push(`${tag(p)} calls ${bet}${allin}`);
      else if(bet===max&&bet===was)lines.push(`${tag(p)} checks`);
      else if(bet<max&&bet>was&&allin)lines.push(`${tag(p)} calls ${bet}${allin}`);  // all-in for less
      else return none;                                   // the table is mid-update; wait for it or the log
      spent.set(p.id,spent.get(p.id)+bet-was);bets.set(p.id,bet);
    }
    if(!lines.length)return none;
    let t=Math.max(...entries.map(e=>Number(e.createdAt)||0));
    const added=[...entries,...lines.map(msg=>({createdAt:String(++t),msg,provisional:true}))];
    // Keep the guess only if it reproduces the table: the same bets, folds and turn, and after a street the log has
    // not closed, the same pot and stacks.
    const check=H.parse({origin:'',gameId:'',entries:added,heroId:state.hero.id}).find(h=>h.number===state.handNumber);
    for(const p of state.players.filter(q=>check.players.some(x=>x.id===q.id))){
      const q=check.players.find(x=>x.id===p.id);
      if(!!p.folded!==!!q.folded||!p.folded&&Math.abs((p.bet||0)-q.streetBet)>.011)return none;
      if(behind&&!p.folded&&Math.abs((p.stack||0)-(q.startStack-q.invested))>.011)return none;
    }
    if(behind&&Math.abs((state.pot||0)-(check.actions.at(-1)?.pot||0))>.011)return none;
    return {entries:added,added:lines.length};
  }
  /* ---------- Simple guide: equity against estimated ranges, compared with the price ----------
   * Used where the solver cannot run (three or more players, a heads-up flop without the Mac helper, a tree
   * too large) and for preflop spots no chart covers. Always labelled; never presented as a solved strategy. */
  function simple(state,entries,stats,{note=''}={}){
    if(!state?.yourTurn||!state.hero?.active)return fail('Waiting for your turn');
    if(state.hero?.cards?.length!==2)return fail('Waiting for your cards');
    const parsed=H.parse({origin:'',gameId:'',entries,heroId:state.hero.id}).find(h=>h.number===state.handNumber);
    if(!parsed)return fail('Waiting for the public action log');
    if(parsed.status==='complete')return fail('This hand has ended');
    const street=rounds[state.board.length]||'preflop',last=parsed.actions.filter(a=>a.kind==='street').at(-1);
    if((last?.street||'preflop')!==street||(last&&last.board.join('')!==state.board.join('')))return fail('Waiting for the board in the public log');
    for(const p of state.players.filter(p=>p.active&&!p.folded)){const q=parsed.players.find(x=>x.id===p.id);if(!q||Math.abs((p.bet||0)-q.streetBet)>.011)return fail('Waiting for the latest bet in the public log');}
    const opponents=state.players.filter(p=>p.active&&!p.folded&&p.id!==state.hero.id);
    if(!opponents.length)return fail('Waiting for a new decision');
    // Every action so far shapes the ranges, including bets on this street.
    const ranges=opponents.map(p=>({p,r:estimatedRange(p,stats?.players?.find(q=>q.id===p.id),parsed.actions,parsed.players.length,parsed)}));
    const sim=A.rangeEquity({hole:state.hero.cards,board:state.board,ranges:ranges.map(x=>x.r.items),iterations:6000});
    const e=sim.equity,n=opponents.length,toCall=state.toCall||0,pot=state.pot||0,need=toCall>0?toCall/(pot+toCall):0;
    const bb=parsed.actions.find(a=>a.kind==='posts a big blind of')?.amount||0,total=state.hero.stack+(state.hero.bet||0);
    const topBet=Math.max(0,...state.players.map(p=>p.bet||0));
    // A bet or raise that would use half the stack or more goes all-in instead.
    const sized=(kind,amount)=>amount>=total*.5?{kind:'allin',amount:total}:{kind,amount:Math.round(amount)};
    const value=n===1?.6:n===2?.5:.45,pct=x=>Math.round(x*100)+'%',vs=`${n===1?'the':n+' players’'} estimated range${n===1?'':'s'}`;
    let action,why;
    if(toCall>0){
      const raiseAt=Math.max(n===1?.65:.55,need+.25);
      if(e>=raiseAt){action=sized('raise',3*topBet);why=`Equity ${pct(e)} against ${vs} is well above the ${pct(need)} a call needs, so raise for value.`;}
      else if(e>=need){action={kind:'call',amount:0};why=`Equity ${pct(e)} against ${vs}; calling needs ${pct(need)}.`;}
      else{action={kind:'fold',amount:0};why=`Equity ${pct(e)} against ${vs} is below the ${pct(need)} a call needs.`;}
    }else if(e>=value){
      const limpers=street==='preflop'?state.players.filter(p=>p.id!==state.hero.id&&(p.bet||0)>=bb).length:0;
      action=street==='preflop'?sized('raise',(3+limpers)*bb):sized('bet',Math.max(bb,(e>=value+.15?.75:.33)*pot));
      why=`Equity ${pct(e)} against ${vs} is ahead of the ${pct(value)} a value ${street==='preflop'?'raise':'bet'} wants${street==='preflop'?'':e>=value+.15?', so bet three quarters of the pot':', so bet a third of the pot'}.`;
    }else{action={kind:'check',amount:0};why=`Equity ${pct(e)} against ${vs} is below the ${pct(value)} a value ${street==='preflop'?'raise':'bet'} wants, so check.`;}
    return {supported:true,method:'simple',street,why,note,equity:e,needed:need,iterations:sim.iterations,standardError:sim.standardError,converged:true,
      opponents:ranges.map(({p,r})=>({id:p.id,name:p.name,fraction:r.fraction,combos:r.combos,sample:r.sample,basis:r.basis,label:r.label,ratio:r.ratio,headsUp:r.headsUp,grid:gridOf(r.items,state.board)})),
      choices:[{...action,amount:chip(action.amount),frequency:1,ev:0}]};
  }
  /* Starting-hand grid (13×13, row-major, A first; pairs on the diagonal, suited above, offsuit below). gridOf gives,
     for a weighted range, the share of each class's live combos (not on the board) that the range holds, 0 to 1. */
  const GRID='AKQJT98765432';
  function gridIndex([a,b]){
    const x=GRID.indexOf(a[0]),y=GRID.indexOf(b[0]),[hi,lo]=x<=y?[x,y]:[y,x];
    return hi===lo?hi*14:a[1]===b[1]?hi*13+lo:lo*13+hi;
  }
  function gridOf(items,board=[]){
    const sum=new Array(169).fill(0),n=new Array(169).fill(0),dead=new Set(board),S='cdhs';
    for(let x=0;x<13;x++)for(let y=0;y<13;y++)for(let s=0;s<4;s++)for(let t=0;t<4;t++){
      const a=GRID[x]+S[s],b=GRID[y]+S[t];if(a>=b||dead.has(a)||dead.has(b))continue;n[gridIndex([a,b])]++;
    }
    for(const it of items){if(it.cards.some(c=>dead.has(c)))continue;sum[gridIndex(it.cards)]+=it.weight;}
    return sum.map((v,i)=>n[i]?Math.round(Math.min(1,v/n[i])*1000)/1000:0);
  }
  function choices(result,toCall){
    return [...result.choices].map(c=>({...c,amount:c.amount/100,ev:c.ev/100,label:c.kind==='call'?'Call '+toCall:c.kind==='fold'?'Fold':c.kind==='check'?'Check':c.kind==='allin'?'All-in to '+c.amount/100:(c.kind==='raise'?'Raise to ':'Bet ')+c.amount/100})).sort((a,b)=>b.frequency-a.frequency);
  }
  const api={prepare,estimatedRange,choices,legalBets,simple,fill,withHand,gridIndex,gridOf,streetLine};if(typeof module!=='undefined')module.exports=api;else root.AtlasDecision=api;
})(globalThis);
