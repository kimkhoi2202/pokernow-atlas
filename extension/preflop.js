/* Preflop advice from charts, never presented as a live solve.
 * - Heads-up: the 50bb starting chart, and the shove-or-fold equilibrium (computed by
 *   scripts/build-preflop.mjs) at 15 big blinds or fewer.
 * - Three or more players: standard opening ranges by seat and simple 3-bet, 4-bet and 5-bet ranges; opens are
 *   2 big blinds at 25 or fewer, 2.2 at 40 or fewer, 2.5 deeper. At 15 big blinds or fewer, a first-in spot uses the
 *   shove-or-fold equilibrium for the number of players behind (scripts/build-pushfold.mjs).
 * - Facing an all-in: equity against the shover's likely range (their equilibrium shoving range when short),
 *   compared with the price.
 * - Raises the charts do not list (a raise after you limped, a 4-bet or 5-bet you did not take part in): equity
 *   against the raiser's chart range, compared with the price, with a re-raise all-in only for the strongest hands.
 * Spots the charts do not cover return null so the caller can fall back to the Simple guide. */
(function(root){
  'use strict';
  const D=typeof module!=='undefined'?require('./preflop-data.js'):root.AtlasPreflopData;
  const H=typeof module!=='undefined'?require('./history-core.js'):root.AtlasHistory;
  const PF=typeof module!=='undefined'?require('./pushfold-data.js'):root.AtlasPushFold;
  const E=typeof module!=='undefined'?require('./engine.js'):root.PokerAtlas;
  const R='AKQJT98765432',chip=n=>Math.round(n*100);
  const index=new Map(D.classes.map((c,i)=>[c,i]));

  /* ---------- Hand classes and range notation ---------- */
  function classOf([a,b]){
    const x=R.indexOf(a[0]),y=R.indexOf(b[0]);
    if(x===y)return a[0]+b[0];
    const [hi,lo]=x<y?[a,b]:[b,a];
    return hi[0]+lo[0]+(a[1]===b[1]?'s':'o');
  }
  const combosIn=c=>c.length===2?6:c[2]==='s'?4:12;
  // "77+", "22-99", "A2s+", "A2s-A5s", "KTo+", "AK" (both), "QQ". Dashes may be en dashes.
  function parse(text){
    const out=new Set();
    for(const raw of String(text).split(',').map(t=>t.trim().replace(/–/g,'-')).filter(Boolean)){
      if(!/^[2-9TJQKA]{2}[so]?(\+|-[2-9TJQKA]{2}[so]?)?$/.test(raw))throw new Error('Unknown range token '+raw);
      const span=raw.match(/^([2-9TJQKA]{2}[so]?)-([2-9TJQKA]{2}[so]?)$/),plus=raw.endsWith('+'),t=plus?raw.slice(0,-1):raw;
      if(span){
        const [a,b]=[span[1],span[2]],pair=a[0]===a[1],k=pair?0:1;
        const [from,to]=[R.indexOf(a[k]),R.indexOf(b[k])].sort((x,y)=>x-y);
        for(let r=from;r<=to;r++)out.add(pair?R[r]+R[r]:a[0]+R[r]+(a[2]||''));
        continue;
      }
      if(t[0]===t[1]){for(let r=R.indexOf(t[0]);r>=0&&(plus||r===R.indexOf(t[0]));r--)out.add(R[r]+R[r]);continue;}
      const kinds=t[2]?[t[2]]:['s','o'],top=R.indexOf(t[0]);
      for(const k of kinds)for(let r=R.indexOf(t[1]);r>top&&(plus||r===R.indexOf(t[1]));r--)out.add(t[0]+R[r]+k);
    }
    for(const c of out)if(!index.has(c))throw new Error('Unknown hand '+c);
    return out;
  }
  const share=set=>[...set].reduce((n,c)=>n+combosIn(c),0)/1326;

  /* ---------- Equity against a range, from the precomputed table ---------- */
  function classEquity(a,b){
    const i=index.get(a),j=index.get(b);
    if(i===j)return D.pairEquity.substr(i*3,3)/1000;
    const [x,y]=i<j?[i,j]:[j,i];
    const k=x*168-x*(x-1)/2+(y-x-1),e=D.equity.substr(k*3,3)/1000;
    return i<j?e:1-e;
  }
  // Villain combos of a class that do not use the hero's two cards.
  function liveCombos(cls,hole){
    const S='cdhs',out=[];
    for(let x=0;x<4;x++)for(let y=0;y<4;y++){
      if(cls[0]===cls[1]?y<=x:cls[2]==='s'?x!==y:x===y)continue;
      const c=[cls[0]+S[x],cls[1]+S[y]];
      if(!c.some(card=>hole.includes(card)))out.push(c);
    }
    return out.length;
  }
  function equityVs(hole,range){
    const hero=classOf(hole);let num=0,den=0;
    for(const v of range){const n=liveCombos(v,hole);if(!n)continue;num+=n*classEquity(hero,v);den+=n;}
    return den?num/den:null;
  }

  // Equity against a range given as a share per class (0 to 1), such as a mixed shoving range.
  function equityVsShares(hole,shares){
    const hero=classOf(hole);let num=0,den=0;
    D.classes.forEach((v,i)=>{const f=shares[i];if(!f)return;const n=liveCombos(v,hole)*f;if(!n)return;num+=n*classEquity(hero,v);den+=n;});
    return den?num/den:null;
  }
  /* The shove-or-fold equilibrium with `behind` players still to act, at `depth` big blinds (between the computed
     depths, the shares are interpolated). Returns a share per class, or null when the data is missing. */
  function pushShares(behind,depth){
    if(!PF?.behind)return null;
    const ds=PF.depths,b=Math.min(8,Math.max(1,behind)),x=Math.min(ds.at(-1),Math.max(ds[0],depth));
    const hi=ds.findIndex(d=>d>=x),lo=Math.max(0,hi-(ds[hi]===x?0:1)),t=ds[hi]===ds[lo]?0:(x-ds[lo])/(ds[hi]-ds[lo]);
    const a=PF.behind[ds[lo]][b-1],c=PF.behind[ds[hi]][b-1];
    return Array.from({length:169},(_,i)=>((a.charCodeAt(i)-48)*(1-t)+(c.charCodeAt(i)-48)*t)/40);
  }

  /* ---------- Charts (starting points, not solved for the table) ---------- */
  const HU={
    open:'22+, A2s+, K2s+, Q2s+, J2s+, T2s+, 92s+, 84s+, 74s+, 63s+, 53s+, 43s, A2o+, K2o+, Q2o+, J5o+, T6o+, 96o+, 86o+, 76o',
    vsLimp:'55+, A2s+, K8s+, Q9s+, J9s+, T9s, A8o+, KTo+, QJo',
    threeBet:'77+, A8s+, A2s-A5s, KTs+, QJs, ATo+, KQo',
    foldVsMin:'T2o-T3o, 92o-95o, 82o-85o, 72o-75o, 62o-65o, 52o-54o, 42o-43o, 32o',
    foldVsLarger:'72s, 32s, Q2o, J2o-J6o, T2o-T7o, 92o-98o, 82o-87o, 72o-76o, 62o-65o, 52o-54o, 42o-43o, 32o',
    vs3betAllin:'TT+, AJs+, KQs, AQo+',
    vs3betCall:'22-99, A2s-ATs, K8s-KJs, Q9s+, J9s+, T8s+, 97s+, 86s+, 75s+, 65s, 54s, A5o-AJo, KTo+, QJo',
    fiveBet:'QQ+, AKs, AKo'
  };
  const FULL={
    open:{early:'77+, A9s+, KTs+, QTs+, JTs, AJo+, KQo',middle:'55+, A8s+, A5s, KTs+, QTs+, JTs, T9s, ATo+, KJo+',
      hijack:'22+, A2s+, K9s+, Q9s+, J9s+, T9s, 98s, ATo+, KJo+, QJo',
      cutoff:'22+, A2s+, K7s+, Q8s+, J8s+, T8s+, 97s+, 87s, 76s, 65s, A8o+, KTo+, QTo+, JTo',
      button:'22+, A2s+, K2s+, Q5s+, J7s+, T7s+, 96s+, 86s+, 75s+, 64s+, 54s, A2o+, K8o+, Q9o+, J9o+, T9o',
      sb:'22+, A2s+, K5s+, Q8s+, J8s+, T8s+, 97s+, 86s+, 76s, 65s, 54s, A2o+, K9o+, QTo+, JTo'},
    bbVsLate:{threeBet:'TT+, AJs+, A4s-A5s, KQs, AQo+',call:'22-99, A2s-A3s, A6s-ATs, K2s-KJs, Q5s-QJs, J7s-JTs, T7s+, 96s+, 85s+, 75s+, 64s+, 53s+, 43s, A7o-AJo, K7o-KQo, Q8o+, J8o+, T8o+, 98o'},
    bbVsEarly:{threeBet:'QQ+, AK',call:'22-JJ, A2s-AQs, KTs+, QTs+, JTs, T9s, 98s, 87s, 76s, AJo, KQo'},
    sbVsLate:{threeBet:'88+, A9s+, A2s-A5s, KTs+, QTs+, JTs, ATo+, KJo+',call:''},
    sbVsEarly:{threeBet:'JJ+, AQs+, AKo',call:''},
    ipVsEarly:{threeBet:'QQ+, AK',call:'22-JJ, AJs+, KQs, QJs, JTs, T9s, AQo',callTight:'77-JJ, AQs, KQs'},
    ipVsLate:{threeBet:'JJ+, AQs+, AKo, A4s-A5s, KQs',call:'22-TT, A9s-AJs, KTs+, QTs+, JTs, T9s, 98s, AQo, KQo',callTight:'22-TT, ATs-AJs, KJs, QJs, JTs, AQo'},
    squeeze:{threeBet:'QQ+, AK',call:'22-TT, ATs-AQs, KJs+, QJs, JTs, T9s, 98s',callTight:'22-TT'},
    vs3bet:{fourBet:'QQ+, AK, A5s',call:'TT-JJ, AQs, AJs, KQs',callInPosition:'88-99, ATs, KJs, QJs, JTs, T9s, AQo'},
    cold4bet:'QQ+, AK',
    vs4bet:{allin:'KK+, AKs',allinShort:'QQ+, AK',call:'QQ-JJ, AKo'},
    // What a shove usually holds, by how many raises came before it.
    shove:{three:'TT+, AJs+, A4s-A5s, KQs, AQo+',four:'JJ+, AQs+, AKo'}
  };
  const memo=new Map(),R_=t=>{if(!memo.has(t))memo.set(t,parse(t));return memo.get(t);};
  const pushFold=s=>D.pushFold.reduce((best,l)=>Math.abs(l.s-s)<Math.abs(best.s-s)?l:best);
  const level=(code,cls)=>(code.charCodeAt(index.get(cls))-48)*.025;

  /* ---------- Facing a short stack's all-in with others in the hand ---------- */
  /* When your stack covers a short stack's all-in and someone has called it or is still to act: fold, call, or go
     all-in yourself so the others fold and you play the short stack heads-up for what is already in. Each choice is
     valued by dealing the short stack a hand from their shoving range, each caller one from the range that calls such
     a shove, and everyone still to act a hand from all hands (they call when it is in the calling range for their
     price); then the board; each pot goes to the best hand among the players in it, the chips of those who folded are
     dead. Later betting between players with chips left is left out: with someone all-in it is usually checked down. */
  function comboList(shares,hole){
    const S='cdhs',out=[];
    D.classes.forEach((c,i)=>{const f=shares?shares[i]:1;if(!(f>0))return;
      for(let x=0;x<4;x++)for(let y=0;y<4;y++){
        if(c[0]===c[1]?y<=x:c[2]==='s'?x!==y:x===y)continue;
        const cards=[c[0]+S[x],c[1]+S[y]];if(cards.some(card=>hole.includes(card)))continue;
        out.push({cards:cards.map(E.card),cls:i,weight:f});
      }});
    let t=0;for(const x of out)x.cum=t+=x.weight;return out;
  }
  function isolation({hole,shove,callers,behind,heroBet,heroTotal,bb,pot,iterations=4000,seed=4321}){
    let s=seed>>>0||1;const rand=()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return (s>>>0)/4294967296;};
    const pick=list=>{const z=rand()*list.at(-1).cum;let lo=0,hi=list.length-1;while(lo<hi){const m=(lo+hi)>>1;if(list[m].cum>=z)hi=m;else lo=m+1;}return list[lo];};
    const callShares=depth=>D.classes.map(c=>level(pushFold(depth).call,c));
    const shoverList=comboList(shove.shares,hole),anyHand=comboList(null,hole),me=hole.map(E.card);
    const callerList=callers.map(c=>comboList(callShares(c.priorDepth),hole));
    // Prices: calling the all-in, or your all-in. The big blind closes at the best price; anyone else has players behind.
    const cheap=behind.map(p=>callShares(p.bb?shove.amount/bb:2*shove.amount/bb)),dear=behind.map(p=>callShares(p.bb?heroTotal/bb:2*heroTotal/bb));
    const vsShove=callers.map(()=>callShares(2*heroTotal/bb));
    const dead=Math.max(0,pot-shove.amount-callers.reduce((n,c)=>n+c.bet,0)-heroBet-behind.reduce((n,p)=>n+p.bet,0));
    const settle=(players,heroIn,heroScore)=>{
      // players: {in:chips put in, stays, score}; dead money joins the main pot.
      const levels=[...new Set([heroIn,...players.filter(p=>p.stays).map(p=>p.in)])].sort((a,b)=>a-b);let prev=0,won=0;
      for(const L of levels){
        let amount=Math.min(heroIn,L)-prev+(prev===0?dead:0);for(const p of players)amount+=Math.max(0,Math.min(p.in,L)-prev);
        if(L===levels.at(-1))for(const p of players)amount+=Math.max(0,p.in-L);
        if(heroIn>=L){let tied=1,lost=false;for(const p of players){if(!p.stays||p.in<L)continue;if(p.score>heroScore){lost=true;break;}if(p.score===heroScore)tied++;}if(!lost)won+=amount/tied;}
        prev=L;
      }
      return won;
    };
    let call=0,jam=0,callSq=0,jamSq=0,done=0,callShare=0,cleared=0;
    for(let t=0;t<iterations;t++){
      const taken=new Set(me),deal=list=>{for(let k=0;k<40;k++){const x=pick(list);if(!x.cards.some(c=>taken.has(c))){x.cards.forEach(c=>taken.add(c));return x;}}return null;};
      const sh=deal(shoverList),cs=callerList.map(deal),bs=behind.map(()=>deal(anyHand));
      if(!sh||cs.some(x=>!x)||bs.some(x=>!x))continue;
      const board=[];while(board.length<5){const c=Math.floor(rand()*52);if(!taken.has(c)){taken.add(c);board.push(c);}}
      const score=x=>E.evaluate([...x.cards,...board]),hero=E.evaluate([...me,...board]);
      const sS=score(sh),cS=cs.map(score),bS=bs.map(score);
      // You call: everyone still to act calls the all-in with their cheap calling range, or folds.
      const r1=bs.map((x,i)=>rand()<cheap[i][x.cls]);
      const w1=settle([{in:shove.amount,stays:true,score:sS},...cs.map((x,i)=>({in:callers[i].bet,stays:true,score:cS[i]})),...bs.map((x,i)=>({in:r1[i]?Math.min(behind[i].total,shove.amount):behind[i].bet,stays:r1[i],score:bS[i]}))],shove.amount,hero);
      const v1=w1-(shove.amount-heroBet);
      // You go all-in: callers and players still to act call it with a tighter range, or fold what they put in.
      const r2c=cs.map((x,i)=>rand()<vsShove[i][x.cls]),r2b=bs.map((x,i)=>rand()<dear[i][x.cls]);
      const w2=settle([{in:shove.amount,stays:true,score:sS},...cs.map((x,i)=>({in:r2c[i]?Math.min(callers[i].total,heroTotal):callers[i].bet,stays:r2c[i],score:cS[i]})),...bs.map((x,i)=>({in:r2b[i]?Math.min(behind[i].total,heroTotal):behind[i].bet,stays:r2b[i],score:bS[i]}))],heroTotal,hero);
      const v2=w2-(heroTotal-heroBet);
      call+=v1;callSq+=v1*v1;jam+=v2;jamSq+=v2*v2;done++;
      if(!r2c.some(Boolean)&&!r2b.some(Boolean))cleared++;
      const best=Math.max(sS,...cS,...bS.filter((_,i)=>r1[i]));callShare+=hero>best?1:hero===best?.5:0;
    }
    if(done<iterations/4)return null;
    const mean=x=>x/done,se=(sum,sq)=>Math.sqrt(Math.max(0,sq/done-(sum/done)**2)/done);
    return {call:mean(call),jam:mean(jam),callSE:se(call,callSq),jamSE:se(jam,jamSq),callEquity:mean(callShare),cleared:mean(cleared)};
  }

  /* ---------- The spot, from the public log ---------- */
  function scene(state,entries){
    const parsed=H.parse({origin:'',gameId:'',entries,heroId:state.hero.id}).find(h=>h.number===state.handNumber);
    if(!parsed)return {wait:'Waiting for the public action log'};
    if(parsed.status==='complete')return {wait:'This hand has ended'};
    if(parsed.actions.some(a=>a.kind==='street'))return {wait:'Waiting for the board in the public log'};
    const bb=parsed.actions.find(a=>a.kind==='posts a big blind of')?.amount;
    if(!bb)return {wait:'Waiting for the public action log'};
    for(const p of state.players.filter(p=>p.active&&!p.folded)){const q=parsed.players.find(x=>x.id===p.id);if(!q||Math.abs((p.bet||0)-q.streetBet)>.011)return {wait:'Waiting for the latest bet in the public log'};}
    const dealer=parsed.rawEntries[0]?.msg.match(/dealer: ".*? @ ([^"]+)"/)?.[1];
    const seats=[...parsed.players].sort((a,b)=>a.seat-b.seat),d=seats.findIndex(p=>p.id===dealer);
    if(d<0)return {wait:'Dealer position was not captured'};
    const ring=[...seats.slice(d),...seats.slice(0,d)],n=ring.length;
    const order=n===2?ring:[...ring.slice(3),...ring.slice(0,3)];  // preflop acting order
    const name=p=>{const i=ring.indexOf(p);return n===2?(i?'BB':'SB'):i===0?'BTN':i===1?'SB':i===2?'BB':i===n-1?'CO':i===n-2&&n>=6?'HJ':'EP';};
    const acts=parsed.actions.filter(a=>['calls','raises to','folds','checks','bets'].includes(a.kind));
    const hero=ring.find(p=>p.id===state.hero.id);if(!hero)return {wait:'Your position is unknown'};
    const folded=new Set(acts.filter(a=>a.kind==='folds').map(a=>a.playerId));
    const live=ring.filter(p=>!folded.has(p.id));
    const eff=Math.min(hero.startStack,Math.max(...live.filter(p=>p!==hero).map(p=>p.startStack)));
    const raises=acts.filter(a=>a.kind==='raises to'),firstRaise=acts.findIndex(a=>a.kind==='raises to');
    const limpers=acts.filter((a,i)=>a.kind==='calls'&&(firstRaise<0||i<firstRaise)).map(a=>a.playerId);
    const callers=raises.length?acts.slice(acts.lastIndexOf(raises.at(-1))+1).filter(a=>a.kind==='calls').length:0;
    const behind=order.length-1-order.indexOf(hero);  // players still to act after you on the first round
    const pos=p=>order.length-1-order.indexOf(p);       // same count for anyone
    const post=p=>(ring.indexOf(p)-1+n)%n;              // acting order after the flop: small blind first, button last
    return {parsed,bb,n,ring,order,hero,heroPos:name(hero),eff,effBB:eff/bb,raises,limpers,callers,behind,pos,name,ipVs:p=>post(hero)>post(p),
      heroRaised:raises.some(a=>a.playerId===hero.id),allin:raises.length&&/all in/i.test(raises.at(-1).msg)};
  }

  /* ---------- Advice ---------- */
  function seatChart(behind,isSB){return isSB?'sb':behind<=2?'button':behind===3?'cutoff':behind===4?'hijack':behind===5?'middle':'early';}
  const TIGHTER={button:'cutoff',cutoff:'hijack',hijack:'middle',middle:'early',early:'early',sb:'hijack'};
  const LABEL={early:'early seat',middle:'middle seat',hijack:'hijack',cutoff:'cutoff',button:'button',sb:'small blind'};
  function advise(state,entries){
    const hole=state.hero.cards,cls=classOf(hole),sc=scene(state,entries);
    if(sc.wait)return {supported:false,reason:sc.wait};
    const {bb,n,raises,eff,effBB}=sc,heroTotal=state.hero.stack+(state.hero.bet||0),toCall=state.toCall||0,pot=state.pot||0;
    const depth=effBB<10?effBB.toFixed(1):Math.round(effBB);
    // Sizes: to-amounts in chips, rounded to a whole chip; anything near the stack becomes all-in.
    const raiseTo=to=>to>=heroTotal*.4?{kind:'allin',amount:heroTotal}:{kind:'raise',amount:Math.round(to)};
    const allin={kind:'allin',amount:heroTotal},fold={kind:toCall>0?'fold':'check',amount:0},call={kind:toCall>0?'call':'check',amount:0};
    const out=(chart,action,why,extra={})=>({supported:true,method:'chart',chart,depth:effBB,why,choices:[{...action,amount:chip(action.amount),frequency:1,ev:0}],converged:true,...extra});
    const inRange=(text,label)=>R_(text).has(cls)?{label,share:share(R_(text))}:null;
    // The chart's play for every starting hand, for the Model tray's grid: a class takes the first listed play whose
    // range holds it, otherwise the last play. mixed() gives a shove-or-fold chart's shares; rangeOf() an opponent's range.
    const grid=list=>{const sets=list.map(([,t])=>t==null?null:t instanceof Set?t:R_(t));return {actions:list.map(([kind])=>({kind,amount:0})),strategy:D.classes.map(c=>{let k=sets.findIndex(x=>x&&x.has(c));if(k<0)k=list.length-1;return list.map((_,i)=>i===k?1:0);})};};
    const mixed=(kinds,shares)=>({actions:kinds.map(kind=>({kind,amount:0})),strategy:shares.map(f=>[Math.round(f*1000)/1000,Math.round((1-f)*1000)/1000])});
    const rangeOf=(label,range)=>({label,weights:Array.isArray(range)?range.map(x=>Math.round(x*1000)/1000):D.classes.map(c=>range.has(c)?1:0)});
    const shares=code=>D.classes.map(c=>level(code,c));
    // Equity against the raiser's range, compared with the price; an all-in re-raise only with the strongest hands.
    const priced=(range,what,jamText)=>{
      const e=equityVs(hole,range),need=toCall/(pot+toCall),jam=R_(jamText).has(cls);
      const action=jam?allin:e!==null&&e>=need?call:fold;
      return out(`Range and price: ${what}`,action,`${cls} has ${pct(e||0)} equity against ${what} and needs ${pct(need)} to call${jam?'; it is strong enough to go all-in':''}.`,{equity:e,needed:need,range:rangeOf(what,range)});
    };
    const pct=x=>Math.round(x*100)+'%';
    const facing=a=>sc.ring.find(p=>p.id===a.playerId);

    // Facing an all-in (or a call that puts you all-in): compare equity with the price.
    if(toCall>0&&(sc.allin||toCall>=state.hero.stack)){
      const shover=facing(raises.at(-1)||{}),k=raises.length;
      let range,source;
      if(n===2&&k===1&&effBB<=20.25){
        const l=pushFold(effBB),f=level(l.call,cls);
        return {supported:true,method:'chart',chart:`Shove-or-fold equilibrium, ${l.s} big blinds`,depth:effBB,
          why:`At ${l.s} big blinds the big blind calls a shove with ${cls} ${f>=.995?'every time':f<=.005?'never':pct(f)+' of the time'}.`,
          choices:[{kind:'call',amount:0,frequency:f,ev:0},{kind:'fold',amount:0,frequency:1-f,ev:0}].filter(c=>c.frequency>0),converged:true,grid:mixed(['call','fold'],shares(l.call))};
      }
      if(n===2)[range,source]=k===1?[[...index.keys()].filter(c=>level(pushFold(20).push,c)>=.5).join(','),'the 20-big-blind shoving range (deeper shoves are usually tighter)']:k===2?[HU.threeBet,'the heads-up 3-bet range']:[HU.vs3betAllin,'the heads-up 4-bet range'];
      else if(k===1){
        const shoveBB=(raises[0].amount||0)/bb,shares=shoveBB<=15.25&&!sc.limpers.length?pushShares(sc.pos(shover),Math.min(effBB,shoveBB)):null;
        // Your stack covers the all-in and others are in it or still to come: fold, call, or your own all-in.
        const acts=sc.parsed.actions.filter(a=>a.street==='preflop'),gone=new Set(acts.filter(a=>a.kind==='folds').map(a=>a.playerId));
        const live=id=>state.players.find(p=>p.id===id),after=sc.order.slice(sc.order.indexOf(sc.hero)+1).filter(p=>!gone.has(p.id)&&p!==shover);
        const calledIt=acts.slice(acts.indexOf(raises[0])+1).filter(a=>a.kind==='calls'&&a.playerId!==sc.hero.id).map(a=>a.playerId);
        const shoveAt=raises[0].amount||0,heroBet=state.hero.bet||0;
        if(shares&&heroTotal>shoveAt+.011&&(calledIt.length||after.length)){
          const callers=calledIt.map(id=>({bet:live(id)?.bet??shoveAt,total:(live(id)?.stack||0)+(live(id)?.bet||0),priorDepth:2*shoveBB}));
          const behind=after.map(p=>({bet:live(p.id)?.bet||0,total:(live(p.id)?.stack||0)+(live(p.id)?.bet||0),bb:sc.name(p)==='BB'}));
          const iso=isolation({hole,shove:{amount:shoveAt,shares},callers,behind,heroBet,heroTotal,bb,pot});
          if(iso){
            const need=toCall/(pot+toCall),plays=[{a:fold,ev:0,se:0},{a:call,ev:iso.call,se:iso.callSE},{a:allin,ev:iso.jam,se:iso.jamSE}];
            // Plays within two standard errors of the best are a tie, and a tie goes to the one that risks fewer chips.
            const top=plays.reduce((x,y)=>y.ev>x.ev?y:x),pick=plays.find(p=>p===top||top.ev-p.ev<2*Math.hypot(top.se,p.se));
            const others=[calledIt.length?`${calledIt.length===1?'the caller':'the callers'}`:'',after.length?`${after.length===1?'the player':'the players'} still to act`:''].filter(Boolean).join(' and ');
            const word=x=>(x>=0?'+':'−')+Math.abs(Math.round(x/bb*10)/10)+' big blinds';
            return {...out('Facing a short all-in: fold, call or all-in',pick.a,
              `${pick.a.kind==='allin'?'All-in':pick.a.kind==='call'?'Calling':'Folding'} wins the most on average: all-in ${word(iso.jam)}, call ${word(iso.call)}, fold 0. Your all-in makes ${others} fold ${pct(iso.cleared)} of the time, leaving ${cls} against the short stack's shoving range; calling lets more players in, where ${cls} wins ${pct(iso.callEquity)}.`,
              {equity:iso.callEquity,needed:need,range:rangeOf('the shoving range',shares)}),
              choices:[{kind:pick.a.kind,amount:pick.a.kind==='allin'?chip(heroTotal):0,frequency:1,ev:chip(pick.ev)}]};
          }
        }
        if(shares){
          const e=equityVsShares(hole,shares),need=toCall/(pot+toCall),round=Math.round(Math.min(15,Math.max(4,Math.min(effBB,shoveBB)))*2)/2;
          return out(`Shove-or-fold equilibrium, ${round} big blinds`,e>=need?call:fold,
            `${cls} has ${pct(e)} equity against the equilibrium shoving range for that seat at ${round} big blinds and needs ${pct(need)} to call.`,{equity:e,needed:need,range:rangeOf('the shoving range',shares)});
        }
        [range,source]=[FULL.open[TIGHTER[seatChart(sc.pos(shover),sc.name(shover)==='SB')]],'a tight opening range for that seat'];
      }
      else [range,source]=k===2?[FULL.shove.three,'a typical 3-bet shoving range']:[FULL.shove.four,'a typical 4-bet or 5-bet shoving range'];
      const e=equityVs(hole,R_(range)),need=toCall/(pot+toCall);
      return out('Facing an all-in: equity against a typical range',e>=need?call:fold,
        `${cls} has ${pct(e)} equity against ${source} and needs ${pct(need)} to call.`,{equity:e,needed:need,range:rangeOf(source,R_(range))});
    }

    if(n===2){
      const sb=sc.heroPos==='SB',open=raises[0];
      if(sb&&!raises.length&&!sc.limpers.includes(sc.hero.id)){
        if(effBB<=15.25){
          const l=pushFold(effBB),f=level(l.push,cls);
          return {supported:true,method:'chart',chart:`Shove-or-fold equilibrium, ${l.s} big blinds`,depth:effBB,
            why:`At ${l.s} big blinds the small blind shoves ${cls} ${f>=.995?'every time':f<=.005?'never':pct(f)+' of the time'} and folds otherwise.`,
            choices:[{kind:'allin',amount:chip(heroTotal),frequency:f,ev:0},{kind:'fold',amount:0,frequency:1-f,ev:0}].filter(c=>c.frequency>0),converged:true,grid:mixed(['allin','fold'],shares(l.push))};
        }
        const hit=inRange(HU.open,'opening range');
        return out('Heads-up chart, 50 big blinds',hit?raiseTo((effBB>30?2.5:2)*bb):fold,hit?`${cls} is in the small blind's opening range (${pct(hit.share)} of hands).`:`${cls} is outside the small blind's opening range.`,{grid:grid([['raise',HU.open],['fold']])});
      }
      if(!sb&&!raises.length){
        const hit=inRange(HU.vsLimp,'raise over a limp');
        return out('Heads-up chart, 50 big blinds',hit?(effBB<=15.25?allin:raiseTo(4*bb)):call,hit?`${cls} is in the big blind's raising range over a limp (${pct(hit.share)} of hands).`:`${cls} checks behind the limp.`,{grid:grid([['raise',HU.vsLimp],['check']])});
      }
      if(!sb&&raises.length===1){
        const size=open.amount/bb,three=inRange(HU.threeBet,'3-bet'),folds=size<=2.25?HU.foldVsMin:HU.foldVsLarger;
        const g={grid:grid([['raise',HU.threeBet],['fold',folds],['call']])};g.grid.actions.push(g.grid.actions.splice(1,1)[0]);g.grid.strategy=g.grid.strategy.map(([r,f,c])=>[r,c,f]);
        if(three)return out('Heads-up chart, 50 big blinds',effBB<=25.25?allin:raiseTo(4*open.amount),`${cls} is in the big blind's 3-bet range (${pct(three.share)} of hands).`,g);
        const defend=!R_(folds).has(cls);
        return out('Heads-up chart, 50 big blinds',defend?call:fold,`Against a ${size.toFixed(1)}× open the big blind ${defend?'defends':'folds'} ${cls}${size>3?'. The chart covers opens up to 3×; larger ones call tighter.':'.'}`,g);
      }
      if(sb&&raises.length===2&&sc.heroRaised){
        const four=inRange(HU.vs3betAllin,'4-bet'),flat=inRange(HU.vs3betCall,'call');
        return out('Heads-up chart, 50 big blinds',four?(effBB>60?raiseTo(2.2*raises[1].amount):allin):flat?call:fold,
          four?`${cls} is in the small blind's 4-bet range (${pct(four.share)} of hands).`:flat?`${cls} calls the 3-bet.`:`${cls} folds to the 3-bet.`,{grid:grid([['raise',HU.vs3betAllin],['call',HU.vs3betCall],['fold']])});
      }
      if(!sb&&raises.length===3&&sc.heroRaised){
        const five=inRange(HU.fiveBet,'5-bet');
        return out('Heads-up chart, 50 big blinds',five?allin:fold,five?`${cls} 5-bets all-in.`:`${cls} folds to the 4-bet.`,{grid:grid([['allin',HU.fiveBet],['fold']])});
      }
      // A raise after you limped: equity against the big blind's raising range, compared with the price.
      if(sb&&raises.length===1&&sc.limpers.includes(sc.hero.id))return priced(R_(HU.vsLimp),'the big blind’s raise over a limp',HU.vs3betAllin);
      if(raises.length>=4)return out('Heads-up chart, 50 big blinds',R_(HU.fiveBet).has(cls)?allin:fold,R_(HU.fiveBet).has(cls)?`${cls} goes all-in against a 5-bet.`:`${cls} folds to a 5-bet.`,{grid:grid([['allin',HU.fiveBet],['fold']])});
      return null;
    }

    // Three or more players.
    const pos=sc.heroPos,ip=!['SB','BB'].includes(pos);
    if(!raises.length){
      if(!sc.limpers.length){
        const chart=seatChart(sc.behind,pos==='SB');
        if(effBB<=15.25){
          const shares=pushShares(sc.behind,effBB);
          if(shares){
            const f=shares[index.get(cls)],round=Math.round(Math.min(15,Math.max(4,effBB))*2)/2,who=sc.behind===1?'the big blind':`${sc.behind} players`;
            return {supported:true,method:'chart',chart:`Shove-or-fold equilibrium, ${round} big blinds, ${who} behind`,depth:effBB,
              why:`At ${round} big blinds with ${who} still to act, ${cls} shoves ${f>=.995?'every time':f<=.005?'never':pct(f)+' of the time'} and folds otherwise.`,
              choices:[{kind:'allin',amount:chip(heroTotal),frequency:f,ev:0},{kind:toCall>0?'fold':'check',amount:0,frequency:1-f,ev:0}].filter(c=>c.frequency>0),converged:true,grid:mixed(['allin','fold'],shares)};
          }
          const hit=inRange(FULL.open[TIGHTER[chart]],'short-stack shove');
          return out(`Full-table chart, ${LABEL[chart]} (short stack)`,hit?allin:fold,hit?`With ${depth} big blinds, ${cls} shoves from the ${LABEL[chart]} (a tighter range than a normal open).`:`With ${depth} big blinds, ${cls} folds from the ${LABEL[chart]}.`,{grid:grid([['allin',FULL.open[TIGHTER[chart]]],['fold']])});
        }
        // Opens shrink as stacks get shorter: 2 big blinds at 25 or fewer, 2.2 at 40 or fewer, 2.5 deeper (3 from the small blind).
        const hit=inRange(FULL.open[chart],'open'),size=pos==='SB'?(effBB<=25?2.5:3):effBB<=25?2:effBB<=40?2.2:2.5;
        return out(`Full-table chart, ${LABEL[chart]} open`,hit?raiseTo(size*bb):fold,hit?`${cls} is in the ${LABEL[chart]} opening range (${pct(hit.share)} of hands); with ${depth} big blinds the open is ${size} big blinds.`:`${cls} is outside the ${LABEL[chart]} opening range.`,{grid:grid([['raise',FULL.open[chart]],['fold']])});
      }
      const chart=pos==='BB'?'early':pos==='SB'?'middle':TIGHTER[seatChart(sc.behind,false)],hit=inRange(FULL.open[chart],'raise over limpers');
      const to=(3+sc.limpers.length+(ip?0:1))*bb;
      return out('Full-table chart, raising over limpers',hit?raiseTo(to):fold,
        hit?`${cls} raises over ${sc.limpers.length===1?'a limper':sc.limpers.length+' limpers'} (a range one step tighter than an open).`:`${cls} ${pos==='BB'?'checks':'folds'} behind the ${sc.limpers.length===1?'limper':'limpers'}.`,{grid:grid([['raise',FULL.open[chart]],[pos==='BB'?'check':'fold']])});
    }
    const opener=facing(raises[0]),late=sc.pos(opener)<=3;
    if(raises.length===1&&!sc.heroRaised){
      const ctx=sc.callers?FULL.squeeze:pos==='BB'?(late?FULL.bbVsLate:FULL.bbVsEarly):pos==='SB'?(late?FULL.sbVsLate:FULL.sbVsEarly):late?FULL.ipVsLate:FULL.ipVsEarly;
      const multiplier=(sc.ipVs(opener)?3:4)+sc.callers;
      const wide=ctx===FULL.squeeze?['BTN','BB']:ctx===FULL.ipVsLate?['BTN']:['BTN','CO','BB'];
      const three=inRange(ctx.threeBet,'3-bet'),flatList=pos==='SB'&&ctx!==FULL.squeeze?'':wide.includes(pos)||!ctx.callTight?ctx.call:ctx.callTight;
      const flat=flatList&&inRange(flatList,'call');
      const what=sc.callers?'an open and a call':`a ${late?'late':'early'} open`;
      return out(`Full-table chart, facing ${what}`,three?raiseTo(multiplier*raises[0].amount):flat?call:fold,
        three?`${cls} 3-bets against ${what} (${pct(three.share)} of hands).`:flat?`${cls} calls against ${what}.`:`${cls} folds against ${what}.`,{grid:grid([['raise',ctx.threeBet],['call',flatList||null],['fold']])});
    }
    if(raises.length===2&&sc.heroRaised&&raises[0].playerId===sc.hero.id){
      const inPos=sc.ipVs(facing(raises[1])),four=inRange(FULL.vs3bet.fourBet,'4-bet'),flat=inRange(FULL.vs3bet.call,'call')||(inPos&&inRange(FULL.vs3bet.callInPosition,'call'));
      return out('Full-table chart, facing a 3-bet',four?raiseTo((inPos?2.2:2.5)*raises[1].amount):flat?call:fold,
        four?`${cls} 4-bets.`:flat?`${cls} calls the 3-bet${inPos?' in position':''}.`:`${cls} folds to the 3-bet.`,{grid:grid([['raise',FULL.vs3bet.fourBet],['call',FULL.vs3bet.call+(inPos?', '+FULL.vs3bet.callInPosition:'')],['fold']])});
    }
    if(raises.length===2&&!sc.heroRaised){
      const four=inRange(FULL.cold4bet,'4-bet');
      return out('Full-table chart, facing an open and a 3-bet',four?raiseTo(2.3*raises[1].amount):fold,four?`${cls} 4-bets.`:`${cls} folds; only the strongest hands continue against a 3-bet from another player.`,{grid:grid([['raise',FULL.cold4bet],['fold']])});
    }
    if(raises.length===3&&sc.heroRaised){
      const short=effBB<=60,jam=inRange(short?FULL.vs4bet.allinShort:FULL.vs4bet.allin,'5-bet'),flat=!short&&sc.ipVs(facing(raises[2]))&&inRange(FULL.vs4bet.call,'call');
      return out('Full-table chart, facing a 4-bet',jam?allin:flat?call:fold,jam?`${cls} 5-bets all-in.`:flat?`${cls} calls the 4-bet in position.`:`${cls} folds to the 4-bet.`,{grid:grid([['allin',short?FULL.vs4bet.allinShort:FULL.vs4bet.allin],['call',!short&&sc.ipVs(facing(raises[2]))?FULL.vs4bet.call:null],['fold']])});
    }
    // A 4-bet or more between other players: only the very top continues, all-in.
    if(raises.length>=3){
      const jam=inRange(FULL.vs4bet.allin,'5-bet');
      return out(`Full-table chart, facing ${raises.length===3?'a 4-bet':'a 5-bet'}`,jam?allin:fold,jam?`${cls} goes all-in; only the strongest hands continue after this many raises.`:`${cls} folds; only the strongest hands continue after this many raises.`,{grid:grid([['allin',FULL.vs4bet.allin],['fold']])});
    }
    return null;
  }
  /* ---------- Ranges for the models after the flop ----------
   * Each player's range starts from the chart range for their seat and their preflop line (an open from the
   * cutoff, a big-blind call against a button open, a 3-bet, a call of a 3-bet…). decision-core then widens or
   * narrows it to how loosely that player has played at this table. Lines the charts do not describe return null
   * and keep the earlier estimate from statistics alone. */
  const ALL=new Set(D.classes);
  const minus=(a,b)=>new Set([...a].filter(c=>!b.has(c)));
  const union=(...sets)=>new Set(sets.flatMap(x=>[...x]));
  // Starting-hand classes from strongest to weakest by all-in equity against a random hand (Atlas's own table).
  const STRONGEST=D.classes.map(c=>{let num=0,den=0;for(const d of D.classes){const w=combosIn(d);num+=w*classEquity(c,d);den+=w;}return [c,num/den];}).sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
  // Widen with the strongest hands not yet in the range (never ones that would have taken a stronger line), or
  // narrow by dropping the weakest, until the range holds about `target` of all hands.
  function resize(set,target,exclude=null){
    const out=new Set(set);let w=share(out);
    if(target<w){for(let i=STRONGEST.length-1;i>=0&&w>target&&out.size>1;i--){const c=STRONGEST[i];if(out.has(c)){out.delete(c);w-=combosIn(c)/1326;}}}
    else for(const c of STRONGEST){if(w>=target)break;if(!out.has(c)&&!exclude?.has(c)){out.add(c);w+=combosIn(c)/1326;}}
    return out;
  }
  function seating(parsed){
    const dealer=parsed.rawEntries?.[0]?.msg.match(/dealer: ".*? @ ([^"]+)"/)?.[1];
    const seats=[...parsed.players].sort((a,b)=>a.seat-b.seat),d=seats.findIndex(p=>p.id===dealer);
    if(d<0)return null;
    const ring=[...seats.slice(d),...seats.slice(0,d)],n=ring.length,order=n===2?ring:[...ring.slice(3),...ring.slice(0,3)];
    const name=p=>{const i=ring.indexOf(p);return n===2?(i?'BB':'SB'):i===0?'BTN':i===1?'SB':i===2?'BB':i===n-1?'CO':i===n-2&&n>=6?'HJ':'EP';};
    return {ring,order,n,name,behind:p=>order.length-1-order.indexOf(p),post:p=>(ring.indexOf(p)-1+n)%n,of:id=>ring.find(p=>p.id===id)};
  }
  function lineRange(parsed,id){
    const s=parsed&&seating(parsed),me=s?.of(id);if(!me)return null;
    const acts=parsed.actions.filter(a=>a.street==='preflop'&&['calls','raises to','folds','checks'].includes(a.kind));
    const mine=acts.filter(a=>a.playerId===id);if(!mine.length||mine.some(a=>a.kind==='folds'))return null;
    const raises=acts.filter(a=>a.kind==='raises to'),last=raises.filter(a=>a.playerId===id).at(-1),k=last?raises.indexOf(last)+1:0;
    const reRaised=!!last&&acts.slice(acts.indexOf(last)+1).some(a=>a.kind==='raises to');
    const pos=s.name(me),at=a=>acts.indexOf(a);
    const out=(set,label,exclude=null)=>({classes:set,width:share(set),label,exclude});
    const r=t=>R_(t);
    /* A short stack's all-in (15 big blinds or fewer) is a shove, not an open: its range is the shove-or-fold
       equilibrium for that seat and depth, much wider than an opening chart. Calling one is a matter of price, so a
       caller holds the equilibrium calling range at that depth, again much wider than a call against an open. */
    const bbAmount=parsed.actions.find(a=>a.kind==='posts a big blind of')?.amount||0;
    const shortShove=a=>!!a&&a.kind==='raises to'&&/all in/i.test(a.msg||'')&&bbAmount>0&&a.amount/bbAmount<=15.25;
    const setOf=shares=>new Set(D.classes.filter((c,i)=>shares[i]>=.5));
    if(k===1&&!reRaised&&shortShove(last)&&raises[0]===last){
      const depth=last.amount/bbAmount,shares=s.n===2?D.classes.map(c=>level(pushFold(depth).push,c)):pushShares(s.behind(me),depth);
      if(shares)return out(setOf(shares),`${pos} all-in for ${Math.round(depth*10)/10} big blinds`);
    }
    if(!last&&shortShove(raises[0])&&raises.length===1){
      // The big blind closes the action at the best price; anyone else calls with players still behind, so tighter
      // (the equilibrium calling range at twice the depth).
      const depth=raises[0].amount/bbAmount,priced=pos==='BB'||s.n===2?depth:depth*2;
      return out(setOf(D.classes.map(c=>level(pushFold(priced).call,c))),`call against a ${Math.round(depth*10)/10}-big-blind all-in`);
    }
    if(s.n===2){
      const bb=parsed.actions.find(a=>a.kind==='posts a big blind of')?.amount||1;
      if(k===1)return reRaised?out(r(HU.vs3betCall),'small-blind open, then called a 3-bet',r(HU.vs3betAllin)):out(r(HU.open),'small-blind open');
      if(k===2)return reRaised?out(r(HU.fiveBet),'3-bet, then called a 4-bet'):out(r(HU.threeBet),'big-blind 3-bet');
      if(k===3)return out(r(HU.vs3betAllin),'small-blind 4-bet');
      if(k>=4)return out(r(HU.fiveBet),'5-bet');
      const call=mine.find(a=>a.kind==='calls');
      if(pos==='SB'&&call&&!raises.some(x=>at(x)<at(call)))return out(minus(r(HU.open),r(HU.threeBet)),'small-blind limp',r(HU.threeBet));
      if(pos==='BB'&&!call)return out(minus(ALL,r(HU.vsLimp)),'big-blind check behind a limp',r(HU.vsLimp));
      if(pos==='BB'&&call&&raises[0]){const size=raises[0].amount/bb;return out(minus(minus(ALL,r(HU.threeBet)),r(size<=2.25?HU.foldVsMin:HU.foldVsLarger)),'big-blind call against an open',r(HU.threeBet));}
      return null;
    }
    const chartFor=p=>seatChart(s.behind(p),s.name(p)==='SB');
    const context=(callerPos,opener,callers)=>{const late=s.behind(opener)<=3;return {late,ctx:callers?FULL.squeeze:callerPos==='BB'?(late?FULL.bbVsLate:FULL.bbVsEarly):callerPos==='SB'?(late?FULL.sbVsLate:FULL.sbVsEarly):late?FULL.ipVsLate:FULL.ipVsEarly};};
    if(k===1){
      const limped=acts.some(a=>a.kind==='calls'&&at(a)<at(last)),chart=chartFor(me),open=r(FULL.open[limped?TIGHTER[chart]:chart]);
      if(!reRaised)return out(open,`${LABEL[chart]} ${limped?'raise over limpers':'open'}`);
      const three=s.of(raises[1].playerId),ip=s.post(me)>s.post(three);
      return out(r(FULL.vs3bet.call+(ip?', '+FULL.vs3bet.callInPosition:'')),`${LABEL[chart]} open, then called a 3-bet`,r(FULL.vs3bet.fourBet));
    }
    if(k===2){
      const opener=s.of(raises[0].playerId),callers=acts.slice(at(raises[0])+1,at(last)).filter(a=>a.kind==='calls').length,{late,ctx}=context(pos,opener,callers);
      if(!reRaised)return out(r(ctx.threeBet),callers?'squeeze against an open and a call':`3-bet against a ${late?'late':'early'} open`);
      return out(r(FULL.vs4bet.call),'3-bet, then called a 4-bet',r(FULL.vs4bet.allin));
    }
    if(k===3)return raises[0].playerId===id?out(r(FULL.vs3bet.fourBet),'4-bet after a 3-bet'):out(r(FULL.cold4bet),'cold 4-bet');
    if(k>=4)return out(r(FULL.vs4bet.allin),'5-bet');
    const call=mine.find(a=>a.kind==='calls');
    if(!call)return pos==='BB'?out(minus(ALL,r(FULL.open.early)),'big-blind check',r(FULL.open.early)):null;
    const before=raises.filter(x=>at(x)<at(call));
    // A limp: hands a player enters with but would not raise, so few premiums.
    if(!before.length)return out(minus(r(FULL.open.button),r(FULL.open.early)),'limp',r(FULL.open.early));
    if(before.length===1){
      const opener=s.of(before[0].playerId),callers=acts.slice(at(before[0])+1,at(call)).filter(a=>a.kind==='calls').length,{late,ctx}=context(pos,opener,callers);
      const wide=ctx===FULL.squeeze?['BTN','BB']:ctx===FULL.ipVsLate?['BTN']:['BTN','CO','BB'];
      const flat=pos==='SB'&&ctx!==FULL.squeeze?(late?FULL.ipVsLate.call:FULL.ipVsEarly.call):wide.includes(pos)||!ctx.callTight?ctx.call:ctx.callTight;
      return out(r(flat),`${pos==='BB'?'big-blind ':pos==='SB'?'small-blind ':''}call against ${callers?'an open and a call':`a ${late?'late':'early'} open`}`,r(ctx.threeBet));
    }
    return out(r(FULL.vs3bet.call),'call against a 3-bet',r(FULL.vs3bet.fourBet));
  }
  const api={classOf,parse,share,classEquity,equityVs,advise,scene,lineRange,resize,seating,STRONGEST,charts:{HU,FULL}};
  if(typeof module!=='undefined')module.exports=api;else root.AtlasPreflop=api;
})(globalThis);
