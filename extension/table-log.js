/* ---------- The hand as the table shows it, written the way PokerNow's log would say it ----------
 * PokerNow's public log trails the table, by a second or two and sometimes much longer (not at all while PokerNow
 * refuses requests as too frequent). So from the deal on, Atlas keeps its own record of the hand in front of it: the
 * blinds, then each bet, raise, call and fold as the chips and cards move, and each check as the turn passes a player
 * whose chips did not. It is written as PokerNow log lines, so the decision code reads it exactly as it reads the log.
 *
 * A frame it cannot explain yet (the page caught between two updates) is skipped until one it can. Anything it cannot
 * explain at all ends the record for that hand, and Atlas goes back to waiting for PokerNow's log: a hand already
 * under way when the tab opened, a straddle or missed blind, a street that closed in a way the pot and stacks
 * contradict, or a tab that was hidden, where Chrome slows the page's timers and steps can be missed.
 *
 * The record is used only for advice on the hand in progress, and only while PokerNow's log agrees with it so far
 * (agrees() below). The archive keeps PokerNow's own log. */
(function(root){
  'use strict';
  const D=typeof module!=='undefined'?require('./decision-core.js'):root.AtlasDecision;
  const H=typeof module!=='undefined'?require('./history-core.js'):root.AtlasHistory;
  const CARDS=[0,3,4,5],STREETS=['preflop','flop','turn','river'];
  const same=(a,b)=>Math.abs((a||0)-(b||0))<.011,amount=x=>String(Math.round(x*100)/100);
  const tag=p=>`"${p.name} @ ${p.id}"`;
  const left=(j,p)=>p.start-j.spent.get(p.id);
  // PokerNow's order of play: preflop from the player after the big blind, later streets from the player after the
  // button. Heads-up, the button is the small blind and acts first preflop and last after. bbAt is the big blind's
  // place in the ring: 2, or 1 heads-up or with a dead small blind.
  const orderOf=j=>{const r=j.ring,b=j.bbAt??(r.length===2?1:2);return j.street==='preflop'?[...r.slice(b+1),...r.slice(0,b+1)]:[...r.slice(1),r[0]];};
  function fail(j,why){j.ok=false;j.why=why;return false;}

  /* The button and the blinds at the deal (seats: the players dealt in, in seat order). The button is on a seat with
     cards, the small blind next and the big blind after it; heads-up, the button posts the small blind.
     In a tournament, a player who busts from the blinds leaves the next two hands one short (PokerNow's dead button rule):
     - The next hand has no small blind, so the big blind sits next to the button.
     - The hand after has the button on the empty seat, and the player before it is last to act in its place.
     Either is recognised only when the chips in front show exactly that, against the table's blinds. */
  function layout(seats,frame){
    const n=seats.length,at=seats.findIndex(p=>p.seat===frame.dealerSeat);let d=at;
    if(d<0){
      if(n<3)return {why:'the dealer button was not at a seat with cards'};
      // The seat before the button's (or, with no button on the page, before the first blind) plays in its place.
      const before=seats.filter(p=>p.seat<frame.dealerSeat),first=seats.findIndex((p,i)=>p.bet>0&&!(seats[(i-1+n)%n].bet>0));
      if(Number.isFinite(frame.dealerSeat))d=seats.indexOf(before.length?before.at(-1):seats.at(-1));
      else if(first>=0)d=(first-1+n)%n;
      else return {why:'the dealer button was not at a seat with cards'};
    }
    const ring=[...seats.slice(d),...seats.slice(0,d)],dead=at<0,[sb,bb]=n===2?ring:[ring[1],ring[2]];
    const only=(...posted)=>ring.every(p=>posted.includes(p)||!(p.bet>0));
    if(sb.bet>0&&bb.bet>=sb.bet-.011&&(!dead||only(sb,bb)))return {ring,sb,bb,dead};
    // A dead small blind: the big blind, in full, next to the button, and no other chips out.
    if(n>2&&frame.bigBlind>0&&same(sb.bet,frame.bigBlind)&&only(sb))return {ring,sb:null,bb:sb,dead};
    return {why:dead?'the dealer button was not at a seat with cards':'the blinds were not in front of the blind seats'};
  }

  /* A new hand, from a frame taken before anyone has acted: the cards are out, the blinds are the only chips in
     front, and nobody has folded. Anything else (a straddle, a missed blind, a hand joined part way) gives no record
     and the hand is left to PokerNow's log; why() says which check stopped it, for the error log. */
  function begin(frame){
    if(!Number.isInteger(frame?.handNumber))return {why:'no hand number'};
    if(frame.board?.length)return {why:'the hand was already past preflop'};
    if(!frame.supported||!/^No Limit Texas Hold'em$/i.test(frame.variant||''))return {why:'not no-limit Hold’em on one board'};
    // Dealt in: the players with cards. A folded seat without cards is someone not in this hand (PokerNow takes a
    // folder's cards away, so it could also be an early fold, which the first-to-act check below then catches);
    // a folded seat still showing cards means the hand is under way.
    const players=frame.players||[],dealt=players.filter(p=>p.active);
    if(dealt.length<2)return {why:'fewer than two players had cards'};
    if(players.some(p=>p.folded&&p.hasCards))return {why:'someone had folded already'};
    if(dealt.some(p=>!Number.isFinite(p.seat)))return {why:'a seat number was missing'};
    const seats=[...dealt].sort((a,b)=>a.seat-b.seat),place=layout(seats,frame);
    if(place.why)return {why:place.why};
    const {ring,sb,bb,dead}=place,n=ring.length,bbAt=ring.indexOf(bb);
    if(ring.some(p=>p!==sb&&p!==bb&&p.bet>0))return {why:'chips besides the blinds were out (a straddle, a missed blind or a bet)'};
    // The blinds as posted (a small blind that has completed looks like two big blinds), and, when the table shows
    // whose turn it is, the first player to act preflop.
    if(frame.bigBlind>0&&!same(bb.bet,frame.bigBlind)||sb&&frame.smallBlind>0&&!same(sb.bet,frame.smallBlind))return {why:'the blinds in front differed from the table’s blinds'};
    if(frame.acting&&frame.acting!==ring[(bbAt+1)%n].id)return {why:'the first player to act had acted already'};
    // Antes go straight into the pot. The same ante from everyone is written as PokerNow writes it; any other amount
    // in the pot leaves the hand to the log. A pot not shown yet (PokerNow shows the total once chips are out) is no ante.
    const extra=(frame.pot||0)-(sb?.bet||0)-bb.bet,ante=extra>.011?Math.round(extra/n*100)/100:0;
    if(ante&&!same(ante*n,extra))return {why:'the pot held more than the blinds and equal antes'};
    const j={number:frame.handNumber,ok:true,why:'',street:'preflop',board:[],max:bb.bet,last:bb.id,bbAt,acted:new Set(),folded:new Set(),lines:[],times:[],now:frame.at??Date.now(),
      ring:ring.map(p=>({id:p.id,name:p.name,seat:p.seat,start:(p.stack||0)+(p.bet||0)+ante})),
      bets:new Map(ring.map(p=>[p.id,p.bet||0])),spent:new Map(ring.map(p=>[p.id,(p.bet||0)+ante]))};
    // Written as PokerNow writes it: no dealer named for a dead button, and a "Dead Small Blind" line.
    say(j,`-- starting hand #${frame.handNumber} (id: atlas-table) No Limit Texas Hold'em (${dead?'dead button':'dealer: '+tag(ring[0])}) --`);
    say(j,'Player stacks: '+seats.map(p=>`#${p.seat} ${tag(p)} (${amount(j.ring.find(q=>q.id===p.id).start)})`).join(' | '));
    if(ante)for(const p of ring)say(j,`${tag(p)} posts an ante of ${amount(ante)}`);
    say(j,sb?`${tag(sb)} posts a small blind of ${amount(sb.bet)}`:'Dead Small Blind',`${tag(bb)} posts a big blind of ${amount(bb.bet)}`);
    return {j};
  }
  const start=frame=>begin(frame).j||null,why=frame=>begin(frame).why||'';
  // Each line keeps when the table showed it, so a past decision can be read with only what was known at the time.
  function say(j,...msgs){for(const m of msgs){j.lines.push(m);j.times.push(j.now);}}
  function act(j,p,kind,to=0,allin=false){
    if(kind==='folds')j.folded.add(p.id);
    else if(kind!=='checks'){
      j.spent.set(p.id,j.spent.get(p.id)+to-j.bets.get(p.id));j.bets.set(p.id,to);
      if(to>j.max+.011){j.max=to;j.acted=new Set();}
    }
    j.acted.add(p.id);j.last=p.id;
    say(j,`${tag(p)} ${kind}${kind==='folds'||kind==='checks'?'':' '+amount(to)+(allin?' and go all in':'')}`);
  }
  /* This street so far: from the player after the last one recorded, each player who can still act, once around.
     Chips that went in are a bet, raise or call. A player whose chips did not move checked if someone after them has
     acted since, or the turn has moved past them; otherwise they have not acted yet, and the walk stops there. A step
     the frame shows only half of (a stack that moved before its chips, or the reverse) waits for the next frame.
     A player who has acted since the last bet or raise and matched it is done for this round: PokerNow keeps marking
     the last player to act for a moment, and reading that as the turn going round again wrote checks nobody made.
     With fewer than two players able to bet (the rest all-in), nobody acts until the next card. */
  function walk(j,live,acting){
    // On a new card the mark can still be on whoever acted last before it: no turn until the mark has left them once.
    if(j.stale){if(acting===j.stale)acting=null;else j.stale=null;}
    const able=j.ring.filter(p=>!j.folded.has(p.id)&&left(j,p)>.011);
    if(able.length<2&&able.every(p=>j.bets.get(p.id)>=j.max-.011))return;
    const order=orderOf(j),n=order.length,from=order.findIndex(p=>p.id===j.last)+1,seen=[];
    for(let k=0;k<n;k++){
      const p=order[(from+k)%n];if(j.folded.has(p.id)||left(j,p)<=.011)continue;
      const f=live.get(p.id);if(!f)break;
      const was=j.bets.get(p.id),bet=f.bet||0,move=f.folded?'fold':bet>was+.011?'chips':'none';
      if(move==='none'&&j.acted.has(p.id)&&same(was,j.max))continue;
      seen.push({p,f,move});
    }
    const lastMove=seen.map(s=>s.move!=='none').lastIndexOf(true);
    const turn=seen.findIndex((s,i)=>i>lastMove&&s.p.id===acting);
    const upto=turn>=0?turn:lastMove+1;
    for(let i=0;i<upto;i++){
      const {p,f,move}=seen[i],was=j.bets.get(p.id),before=j.spent.get(p.id)-was;
      if(move==='fold'){act(j,p,'folds');continue;}
      if(move==='none'){
        // A check needs nothing to call and a stack that has not moved.
        if(!same(j.max,was)||!same(f.stack,p.start-j.spent.get(p.id)))return;
        act(j,p,'checks');continue;
      }
      const bet=f.bet,allin=(f.stack||0)<=.011;
      if(!same((f.stack||0)+bet,p.start-before))return;               // chips and stack not updated together yet
      if(bet>j.max+.011)act(j,p,j.max>0?'raises to':'bets',bet,allin);
      else if(same(bet,j.max)||allin)act(j,p,'calls',bet,allin);     // a call, or all-in for less
      else return;
    }
  }
  /* The table has moved to the next street. Everyone still in had to match the last bet or fold, and a player who had
     not acted since it checked; a bet nobody could match comes back to the bettor. Kept only if every stack and the
     pot then agree with the table. When they do not while chips still show in front of players (the new card drawn
     a moment before the bets were swept into the pot), nothing is kept and the next frame is tried; with no chips out,
     the record ends for this hand. */
  function close(j,live,frame){
    const saved={lines:j.lines.length,bets:new Map(j.bets),spent:new Map(j.spent),folded:new Set(j.folded),acted:new Set(j.acted),max:j.max,last:j.last};
    const undo=why=>{
      if(j.ring.some(p=>(live.get(p.id)?.bet||0)>.011)){j.lines.length=saved.lines;j.times.length=saved.lines;Object.assign(j,{bets:saved.bets,spent:saved.spent,folded:saved.folded,acted:saved.acted,max:saved.max,last:saved.last});return false;}
      return fail(j,why);
    };
    const order=orderOf(j),n=order.length,from=order.findIndex(p=>p.id===j.last)+1;
    // With everyone else all-in, the one player who still has chips is never asked to check.
    const able=j.ring.filter(p=>!j.folded.has(p.id)&&left(j,p)>.011).length;
    for(let k=0;k<n;k++){
      const p=order[(from+k)%n],was=j.bets.get(p.id);
      if(j.folded.has(p.id)||left(j,p)<=.011||was>=j.max-.011&&j.acted.has(p.id))continue;
      const f=live.get(p.id);if(!f)return fail(j,'a player left the table');
      if(f.folded){act(j,p,'folds');continue;}
      if(was<j.max-.011){const allin=left(j,p)<=j.max-was+.011;act(j,p,'calls',allin?was+left(j,p):j.max,allin);}
      else if(able>1)act(j,p,'checks');
    }
    const bets=j.ring.filter(p=>!j.folded.has(p.id)).map(p=>j.bets.get(p.id)).sort((a,b)=>b-a);
    const top=j.ring.find(p=>!j.folded.has(p.id)&&same(j.bets.get(p.id),bets[0])),second=Math.max(0,...j.ring.filter(p=>p!==top).map(p=>j.bets.get(p.id)));
    if(top&&bets[0]>second+.011){
      const back=bets[0]-second;j.bets.set(top.id,second);j.spent.set(top.id,j.spent.get(top.id)-back);
      say(j,`Uncalled bet of ${amount(back)} returned to ${tag(top)}`);
    }
    for(const p of j.ring){
      if(j.folded.has(p.id))continue;const f=live.get(p.id);
      if(!f||!same((f.stack||0)+(f.bet||0),p.start-j.spent.get(p.id)))return undo('a street closed in a way the stacks do not show');
    }
    const pot=[...j.spent.values()].reduce((a,b)=>a+b,0)+j.ring.reduce((t,p)=>t+(live.get(p.id)?.bet||0),0);
    if(frame.pot>0&&!same(frame.pot,pot))return undo('a street closed in a way the pot does not show');
    return true;
  }
  function deal(j,street,board){
    say(j,D.streetLine(street,board));j.street=street;j.board=board.slice(0,CARDS[STREETS.indexOf(street)]);
    if(j.last)j.stale=j.last;
    for(const p of j.ring)j.bets.set(p.id,0);j.max=0;j.last=null;j.acted=new Set();
  }
  /* The next frame of the same hand. */
  function advance(j,frame){
    if(!j?.ok||frame?.handNumber!==j.number)return j;
    j.now=frame.at??Date.now();
    const board=frame.board||[];
    // A board that does not continue this hand's (the next deal before the counter moved, cards still turning) waits.
    if(board.length<j.board.length||j.board.some((c,i)=>board[i]!==c)||!CARDS.includes(board.length))return j;
    const live=new Map((frame.players||[]).map(p=>[p.id,p]));
    if(board.length>j.board.length){
      const now=STREETS.indexOf(j.street),next=CARDS.indexOf(board.length);
      if(!close(j,live,frame))return j;
      // Two streets at once only happen when nobody can bet any more (all-in); otherwise a whole street was missed.
      const able=j.ring.filter(p=>!j.folded.has(p.id)&&left(j,p)>.011).length;
      if(next-now>1&&able>1){fail(j,'a street went by unseen');return j;}
      for(let s=now+1;s<=next;s++)deal(j,STREETS[s],board);
    }
    walk(j,live,frame.acting);
    return j;
  }
  /* The record as log entries. Their times only keep the order; they are never stored. */
  /* The record as log entries, timed as PokerNow times its own (milliseconds × 100, plus a count to keep the order). */
  function entries(j){let last=0;return (j?.lines||[]).map((msg,i)=>{last=Math.max(last+1,Math.round((j.times?.[i]||0)*100));return {createdAt:String(last),msg};});}

  /* Does PokerNow's log, as far as it goes, say what the table record says? Compared step by step: the button, the
     players in their order round the table and their stacks, then every blind, bet, call, check, fold and card.
     `ahead` counts the steps only the record has. */
  const STEPS=['posts a small blind of','posts a big blind of','posts an ante of','checks','bets','raises to','calls','folds','street'];
  function steps(entries,heroId,number,without=new Set()){
    const hand=H.parse({origin:'',gameId:'',entries,heroId}).find(h=>h.number===number);
    if(!hand)return null;
    // The players round the table from the button (with a dead button, from the seat that plays in its place), so
    // both sides read the same whatever seat numbers they use.
    const ring=H.seating({...hand,players:hand.players.filter(p=>!without.has(p.id))})?.ring||[];
    const roster=(ring[0]?.id||'')+'>'+ring.map(p=>`${p.id}:${p.startStack}`).join('|');
    // The players whose hand was over before anyone acted otherwise: the folds that open the action.
    const early=new Set();for(const a of hand.actions.filter(a=>['checks','bets','raises to','calls','folds'].includes(a.kind))){if(a.kind!=='folds')break;early.add(a.playerId);}
    return {roster,ids:new Set(hand.players.map(p=>p.id)),early,
      steps:hand.actions.filter(a=>STEPS.includes(a.kind)&&!without.has(a.playerId)).map(a=>a.kind==='street'?'board:'+a.board.join(''):`${a.playerId}:${a.kind}:${a.amount}`)};
  }
  // conflict says why they do not agree: 'roster' (the button, seats or stacks), 'step' (a step that differs), or ''
  // when the log is simply further along than the record (the table drawn a moment after the log moved on).
  function agrees(logged,record,heroId,number){
    const mine=steps(record,heroId,number);if(!mine)return {agrees:false,ahead:0,conflict:''};
    let theirs=logged?.length?steps(logged,heroId,number):null;
    if(!theirs)return {agrees:true,ahead:mine.steps.length,conflict:''};
    // A player in the log but not in the record whose hand was only a fold, before anyone else acted: PokerNow folded
    // them as the cards came out (a fold chosen in advance), before Atlas's first look at the hand.
    if(theirs.roster!==mine.roster){
      const unseen=[...theirs.ids].filter(id=>!mine.ids.has(id));
      if(unseen.length&&unseen.every(id=>theirs.early.has(id)))theirs=steps(logged,heroId,number,new Set(unseen));
    }
    if(theirs.roster!==mine.roster)return {agrees:false,ahead:0,conflict:'roster'};
    const at=mine.steps.findIndex((x,i)=>i<theirs.steps.length&&x!==theirs.steps[i]);
    if(at>=0)return {agrees:false,ahead:0,conflict:'step',at};
    if(theirs.steps.length>mine.steps.length)return {agrees:false,ahead:0,conflict:''};
    return {agrees:true,ahead:mine.steps.length-theirs.steps.length,conflict:''};
  }
  // Seat names as the deal fixed them (button, blinds, then UTG on), for the card: counting the players who still
  // show cards, as the page alone can, renames seats as players fold and has no button to count from when it is dead.
  function positions(j){const labels={};(j?.ok&&j.ring||[]).forEach((p,i)=>{labels[p.id]=H.positionName(i,j.ring.length,j.bbAt);});return labels;}
  const api={start,why,advance,entries,agrees,positions};
  if(typeof module!=='undefined')module.exports=api;else root.AtlasTableLog=api;
})(typeof globalThis!=='undefined'?globalThis:this);
