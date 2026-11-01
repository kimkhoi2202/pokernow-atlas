/* Preflop advice from charts, never presented as a live solve.
 * - Heads-up: the 50bb starting chart, and the shove-or-fold equilibrium (computed by
 *   scripts/build-preflop.mjs) at 15 big blinds or fewer.
 * - Three or more players: standard opening ranges by seat and simple 3-bet, 4-bet and 5-bet ranges.
 * - Facing an all-in: equity against the shover's likely range, compared with the price.
 * Spots the charts do not cover return null so the caller can fall back to the Simple guide. */
(function(root){
  'use strict';
  const D=typeof module!=='undefined'?require('./preflop-data.js'):root.AtlasPreflopData;
  const H=typeof module!=='undefined'?require('./history-core.js'):root.AtlasHistory;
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
          choices:[{kind:'call',amount:0,frequency:f,ev:0},{kind:'fold',amount:0,frequency:1-f,ev:0}].filter(c=>c.frequency>0),converged:true};
      }
      if(n===2)[range,source]=k===1?[[...index.keys()].filter(c=>level(pushFold(20).push,c)>=.5).join(','),'the 20-big-blind shoving range (deeper shoves are usually tighter)']:k===2?[HU.threeBet,'the heads-up 3-bet range']:[HU.vs3betAllin,'the heads-up 4-bet range'];
      else if(k===1)[range,source]=[FULL.open[TIGHTER[seatChart(sc.pos(shover),sc.name(shover)==='SB')]],'a tight opening range for that seat'];
      else [range,source]=k===2?[FULL.shove.three,'a typical 3-bet shoving range']:[FULL.shove.four,'a typical 4-bet or 5-bet shoving range'];
      const e=equityVs(hole,R_(range)),need=toCall/(pot+toCall);
      return out('Facing an all-in: equity against a typical range',e>=need?call:fold,
        `${cls} has ${pct(e)} equity against ${source} and needs ${pct(need)} to call.`,{equity:e,needed:need});
    }

    if(n===2){
      const sb=sc.heroPos==='SB',open=raises[0];
      if(sb&&!raises.length&&!sc.limpers.includes(sc.hero.id)){
        if(effBB<=15.25){
          const l=pushFold(effBB),f=level(l.push,cls);
          return {supported:true,method:'chart',chart:`Shove-or-fold equilibrium, ${l.s} big blinds`,depth:effBB,
            why:`At ${l.s} big blinds the small blind shoves ${cls} ${f>=.995?'every time':f<=.005?'never':pct(f)+' of the time'} and folds otherwise.`,
            choices:[{kind:'allin',amount:chip(heroTotal),frequency:f,ev:0},{kind:'fold',amount:0,frequency:1-f,ev:0}].filter(c=>c.frequency>0),converged:true};
        }
        const hit=inRange(HU.open,'opening range');
        return out('Heads-up chart, 50 big blinds',hit?raiseTo((effBB>30?2.5:2)*bb):fold,hit?`${cls} is in the small blind's opening range (${pct(hit.share)} of hands).`:`${cls} is outside the small blind's opening range.`);
      }
      if(!sb&&!raises.length){
        const hit=inRange(HU.vsLimp,'raise over a limp');
        return out('Heads-up chart, 50 big blinds',hit?(effBB<=15.25?allin:raiseTo(4*bb)):call,hit?`${cls} is in the big blind's raising range over a limp (${pct(hit.share)} of hands).`:`${cls} checks behind the limp.`);
      }
      if(!sb&&raises.length===1){
        const size=open.amount/bb,three=inRange(HU.threeBet,'3-bet');
        if(three)return out('Heads-up chart, 50 big blinds',effBB<=25.25?allin:raiseTo(4*open.amount),`${cls} is in the big blind's 3-bet range (${pct(three.share)} of hands).`);
        const folds=size<=2.25?HU.foldVsMin:HU.foldVsLarger,defend=!R_(folds).has(cls);
        return out('Heads-up chart, 50 big blinds',defend?call:fold,`Against a ${size.toFixed(1)}× open the big blind ${defend?'defends':'folds'} ${cls}${size>3?'. The chart covers opens up to 3×; larger ones call tighter.':'.'}`);
      }
      if(sb&&raises.length===2&&sc.heroRaised){
        const four=inRange(HU.vs3betAllin,'4-bet'),flat=inRange(HU.vs3betCall,'call');
        return out('Heads-up chart, 50 big blinds',four?(effBB>60?raiseTo(2.2*raises[1].amount):allin):flat?call:fold,
          four?`${cls} is in the small blind's 4-bet range (${pct(four.share)} of hands).`:flat?`${cls} calls the 3-bet.`:`${cls} folds to the 3-bet.`);
      }
      if(!sb&&raises.length===3&&sc.heroRaised){
        const five=inRange(HU.fiveBet,'5-bet');
        return out('Heads-up chart, 50 big blinds',five?allin:fold,five?`${cls} 5-bets all-in.`:`${cls} folds to the 4-bet.`);
      }
      return null; // e.g. a limp followed by a raise
    }

    // Three or more players.
    const pos=sc.heroPos,ip=!['SB','BB'].includes(pos);
    if(!raises.length){
      if(!sc.limpers.length){
        const chart=seatChart(sc.behind,pos==='SB');
        if(effBB<=15.25){const hit=inRange(FULL.open[TIGHTER[chart]],'short-stack shove');
          return out(`Full-table chart, ${LABEL[chart]} (short stack)`,hit?allin:fold,hit?`With ${depth} big blinds, ${cls} shoves from the ${LABEL[chart]} (a tighter range than a normal open).`:`With ${depth} big blinds, ${cls} folds from the ${LABEL[chart]}.`);}
        const hit=inRange(FULL.open[chart],'open');
        return out(`Full-table chart, ${LABEL[chart]} open`,hit?raiseTo((pos==='SB'?3:2.5)*bb):fold,hit?`${cls} is in the ${LABEL[chart]} opening range (${pct(hit.share)} of hands).`:`${cls} is outside the ${LABEL[chart]} opening range.`);
      }
      const chart=pos==='BB'?'early':pos==='SB'?'middle':TIGHTER[seatChart(sc.behind,false)],hit=inRange(FULL.open[chart],'raise over limpers');
      const to=(3+sc.limpers.length+(ip?0:1))*bb;
      return out('Full-table chart, raising over limpers',hit?raiseTo(to):fold,
        hit?`${cls} raises over ${sc.limpers.length===1?'a limper':sc.limpers.length+' limpers'} (a range one step tighter than an open).`:`${cls} ${pos==='BB'?'checks':'folds'} behind the ${sc.limpers.length===1?'limper':'limpers'}.`);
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
        three?`${cls} 3-bets against ${what} (${pct(three.share)} of hands).`:flat?`${cls} calls against ${what}.`:`${cls} folds against ${what}.`);
    }
    if(raises.length===2&&sc.heroRaised&&raises[0].playerId===sc.hero.id){
      const inPos=sc.ipVs(facing(raises[1])),four=inRange(FULL.vs3bet.fourBet,'4-bet'),flat=inRange(FULL.vs3bet.call,'call')||(inPos&&inRange(FULL.vs3bet.callInPosition,'call'));
      return out('Full-table chart, facing a 3-bet',four?raiseTo((inPos?2.2:2.5)*raises[1].amount):flat?call:fold,
        four?`${cls} 4-bets.`:flat?`${cls} calls the 3-bet${inPos?' in position':''}.`:`${cls} folds to the 3-bet.`);
    }
    if(raises.length===2&&!sc.heroRaised){
      const four=inRange(FULL.cold4bet,'4-bet');
      return out('Full-table chart, facing an open and a 3-bet',four?raiseTo(2.3*raises[1].amount):fold,four?`${cls} 4-bets.`:`${cls} folds; only the strongest hands continue against a 3-bet from another player.`);
    }
    if(raises.length===3&&sc.heroRaised){
      const short=effBB<=60,jam=inRange(short?FULL.vs4bet.allinShort:FULL.vs4bet.allin,'5-bet'),flat=!short&&sc.ipVs(facing(raises[2]))&&inRange(FULL.vs4bet.call,'call');
      return out('Full-table chart, facing a 4-bet',jam?allin:flat?call:fold,jam?`${cls} 5-bets all-in.`:flat?`${cls} calls the 4-bet in position.`:`${cls} folds to the 4-bet.`);
    }
    return null;
  }
  const api={classOf,parse,share,classEquity,equityVs,advise,scene,charts:{HU,FULL}};
  if(typeof module!=='undefined')module.exports=api;else root.AtlasPreflop=api;
})(globalThis);
