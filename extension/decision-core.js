/* Model construction is deliberately separate from the equilibrium solver. */
(function(root){
  'use strict';
  const H=typeof module!=='undefined'?require('./history-core.js'):root.AtlasHistory;
  const A=typeof module!=='undefined'?require('./engine.js'):root.PokerAtlas;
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
  function estimatedRange(player,stats,priorActions,dealt=0){
    const n=stats?.hands||0, vpip=A.metric(stats,'vpip'),pfr=A.metric(stats,'pfr');
    const voluntary=priorActions.filter(a=>a.playerId===player.id&&a.street==='preflop'&&['calls','raises to'].includes(a.kind));
    const raises=priorActions.filter(a=>a.street==='preflop'&&a.kind==='raises to');
    const raised=voluntary.some(a=>a.kind==='raises to'),reraised=raises.length>1&&raised;
    // Heads-up, the small blind opens most hands and the big blind defends most, so the priors are far wider
    // than at a full table. History still takes over as hands accumulate.
    const headsUp=dealt===2,prior=raised?(headsUp?.8:.22):(headsUp?.65:.45),measure=raised?pfr:vpip;
    let fraction=(prior*40+(measure.n||0))/(40+(measure.d||n));
    // Heads-up, a player who 3-bets or 4-bets is much tighter than an opener who just calls the re-raise.
    if(reraised)fraction*=headsUp&&(raises[0].playerId!==player.id||raises.filter(a=>a.playerId===player.id).length>1)?.3:.6;
    if(!voluntary.length)fraction=.8; // e.g. a checked big blind
    fraction=Math.max(.08,Math.min(.9,fraction));
    const cutoff=combos[Math.min(1325,Math.floor(fraction*1326))].score;
    let selected=combos.filter(c=>c.score>=cutoff);
    // Condition prior streets on visible actions, without reading future cards/reveals.
    const earlier=priorActions.filter(a=>a.playerId===player.id&&a.board.length>=3&&['bets','raises to','calls'].includes(a.kind));
    const items=selected.map(c=>{
      let w=1;
      for(const a of earlier){
        if(c.cards.some(card=>a.board.includes(card)))continue;
        const category=A.category(A.evaluate([...c.cards,...a.board].map(A.card)));
        const value=category>=2?1:category===1?.65:.18;
        w*=a.kind==='calls'?Math.max(.22,value):Math.max(.12,value);
      }
      return {cards:c.cards,weight:Math.max(.01,w)};
    });
    // basis says where the width came from, so the interface can describe it honestly.
    return {text:items.map(c=>[...c.cards].sort((a,b)=>rank.indexOf(b[0])-rank.indexOf(a[0])).join('')+':'+c.weight.toFixed(3)).join(','),items,fraction,sample:n,combos:items.length,basis:!voluntary.length?'unopened':n?'history':'prior',headsUp};
  }
  // The solver only gives a strategy to hands in your range. An estimate built from your earlier play can leave out
  // the hand you actually hold; it is added at a small weight, which barely changes the range. Ranges typed in
  // Settings are left as they are.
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
  function prepare(state,entries,stats,options={}){
    if(!state?.yourTurn||!state.hero?.active)return fail('Waiting for your turn');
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
    const before=parsed.actions.slice(0,marker),current=parsed.actions.slice(marker+1).filter(a=>['checks','bets','raises to','calls','folds'].includes(a.kind));
    const folded=new Set(before.filter(a=>a.kind==='folds').map(a=>a.playerId));
    const remaining=parsed.players.filter(p=>!folded.has(p.id));
    if(remaining.length!==2||remaining.some(p=>!alive.some(q=>q.id===p.id)))return fail('A multiway street needs a different solver');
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
    // PokerNow rotates seats from the button; postflop the last player before it is IP.
    const dealer=parsed.rawEntries[0]?.msg.match(/dealer: ".*? @ ([^"]+)"/)?.[1];
    const seatOrder=[...parsed.players].sort((a,b)=>a.seat-b.seat),d=seatOrder.findIndex(p=>p.id===dealer);
    if(d<0)return fail('Dealer position was not captured');
    const order=[...seatOrder.slice(d+1),...seatOrder.slice(0,d+1)].filter(p=>remaining.some(q=>q.id===p.id));
    const hero=order.findIndex(p=>p.id===state.hero.id);
    if(hero<0)return fail('Your position is unknown');
    let turn=0;const line=[];
    for(const a of current){
      if(order[turn]?.id!==a.playerId)return fail('Action order is incomplete');
      const kind={checks:'check',calls:'call',folds:'fold',bets:'bet','raises to':'raise'}[a.kind];
      if(kind==='fold'||kind==='call')return fail('Waiting for a new decision');
      const allin=a.amount>=stack-.01&&['bet','raise'].includes(kind);
      line.push({kind:allin?'allin':kind,amount:chip(a.amount)});turn^=1;
    }
    if(turn!==hero)return fail('Waiting for the action log to match your turn');
    const ranges=order.map(p=>estimatedRange(p,stats?.players?.find(q=>q.id===p.id),before,parsed.players.length));
    const text=ranges.map((r,i)=>String(options[i===0?'oopRange':'ipRange']||'').trim()||(i===hero?withHand(r.text,state.hero.cards):r.text));
    const bb=parsed.actions.find(a=>a.kind==='posts a big blind of')?.amount||0;
    const input={board:state.board,ranges:text,pot:chip(rootPot),stack:chip(stack),hero,hole:state.hero.cards,line,
      betSizes:legalBets(options.betSizes||'50%, a',rootPot,bb),raiseSizes:options.raiseSizes||'2.5x',rake:Number(options.rake||0)/100,rakeCap:chip(Number(options.rakeCap||0))};
    return {supported:true,input,model:{street,hero:hero?'IP':'OOP',ranges:order.map((p,i)=>({id:p.id,name:p.name,position:i?'IP':'OOP',source:options[i?'ipRange':'oopRange']?'Manual':'History estimate',fraction:ranges[i].fraction,sample:ranges[i].sample,combos:ranges[i].combos,basis:ranges[i].basis,headsUp:ranges[i].headsUp})),betSizes:input.betSizes,raiseSizes:input.raiseSizes,rake:input.rake,rakeCap:input.rakeCap/100,rootPot,effectiveStack:stack}};
  }
  /* ---------- Whichever comes first: the table or PokerNow's log ----------
   * When it is your turn, the log usually has everything except the last action or two, which the table already
   * shows as chips in front of a player or folded cards. fill() adds those as provisional log lines, walking the
   * acting order from the last logged action, and keeps them only if they reproduce the table exactly (every bet
   * and fold). A street change the log has not reached is left to the log. The real log replaces them on arrival. */
  function fill(state,entries){
    const none={entries,added:0},hand=state?.hero?.id&&H.parse({origin:'',gameId:'',entries,heroId:state.hero.id}).find(h=>h.number===state.handNumber);
    if(!hand||hand.status==='complete'||!state.yourTurn)return none;
    const street=rounds[state.board?.length]||'preflop',marks=hand.actions.filter(a=>a.kind==='street');
    if((marks.at(-1)?.street||'preflop')!==street)return none;
    const dealer=hand.rawEntries[0]?.msg.match(/dealer: ".*? @ ([^"]+)"/)?.[1],seats=[...hand.players].sort((a,b)=>a.seat-b.seat),d=seats.findIndex(p=>p.id===dealer);
    if(d<0)return none;
    const ring=[...seats.slice(d),...seats.slice(0,d)],n=ring.length;
    const order=street==='preflop'?(n===2?ring:[...ring.slice(3),...ring.slice(0,3)]):(n===2?[ring[1],ring[0]]:[...ring.slice(1),ring[0]]);
    const acted=hand.actions.filter(a=>a.street===street&&['checks','bets','raises to','calls','folds'].includes(a.kind));
    const folded=new Set(hand.actions.filter(a=>a.kind==='folds').map(a=>a.playerId)),bets=new Map(hand.players.map(p=>[p.id,p.streetBet]));
    const left=p=>p.startStack-p.invested;  // chips behind before this street's missing actions
    let max=Math.max(0,...bets.values()),i=acted.length?order.findIndex(p=>p.id===acted.at(-1).playerId)+1:0;
    const lines=[];
    for(let step=0;step<n*3;step++){
      const p=order[i%n];i++;
      if(folded.has(p.id))continue;
      const live=state.players.find(q=>q.id===p.id),was=bets.get(p.id)||0;
      if(!live)return none;
      if(live.folded){lines.push(`"${p.name} @ ${p.id}" folds`);folded.add(p.id);continue;}
      const bet=live.bet||0,allin=(live.stack||0)<=0&&bet>was?' and go all in':'';
      if(p.id===state.hero.id&&bet===was)break;          // your turn, and you have not acted since the log
      if(left(p)<=0&&bet===was)continue;                  // already all-in
      if(bet>max){lines.push(`"${p.name} @ ${p.id}" ${max>0?'raises to':'bets'} ${bet}${allin}`);max=bet;}
      else if(bet===max&&bet>was)lines.push(`"${p.name} @ ${p.id}" calls ${bet}${allin}`);
      else if(bet===max&&bet===was)lines.push(`"${p.name} @ ${p.id}" checks`);
      else if(bet<max&&bet>was&&allin)lines.push(`"${p.name} @ ${p.id}" calls ${bet}${allin}`);  // all-in for less
      else return none;                                   // the table is mid-update; wait for it or the log
      bets.set(p.id,bet);
    }
    if(!lines.length)return none;
    let t=Math.max(...entries.map(e=>Number(e.createdAt)||0));
    const added=[...entries,...lines.map(msg=>({createdAt:String(++t),msg,provisional:true}))];
    // Keep the guess only if it reproduces the table: the same bets, folds and turn.
    const check=H.parse({origin:'',gameId:'',entries:added,heroId:state.hero.id}).find(h=>h.number===state.handNumber);
    for(const p of state.players.filter(q=>check.players.some(x=>x.id===q.id))){
      const q=check.players.find(x=>x.id===p.id);
      if(!!p.folded!==!!q.folded||!p.folded&&Math.abs((p.bet||0)-q.streetBet)>.011)return none;
    }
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
    const ranges=opponents.map(p=>({p,r:estimatedRange(p,stats?.players?.find(q=>q.id===p.id),parsed.actions,parsed.players.length)}));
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
      opponents:ranges.map(({p,r})=>({id:p.id,name:p.name,fraction:r.fraction,combos:r.combos,sample:r.sample,basis:r.basis,headsUp:r.headsUp})),
      choices:[{...action,amount:chip(action.amount),frequency:1,ev:0}]};
  }
  function choices(result,toCall){
    return [...result.choices].map(c=>({...c,amount:c.amount/100,ev:c.ev/100,label:c.kind==='call'?'Call '+toCall:c.kind==='fold'?'Fold':c.kind==='check'?'Check':c.kind==='allin'?'All-in to '+c.amount/100:(c.kind==='raise'?'Raise to ':'Bet ')+c.amount/100})).sort((a,b)=>b.frequency-a.frequency);
  }
  const api={prepare,estimatedRange,choices,legalBets,simple,fill,withHand};if(typeof module!=='undefined')module.exports=api;else root.AtlasDecision=api;
})(globalThis);
