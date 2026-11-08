/* Multiway model: three or more players after the flop, where no solver can run live.
 * For each play you can make (check, or bet a third or three quarters of the pot; against a bet: fold, call, or raise
 * to three times it), Atlas estimates the chips it wins on average against every opponent's estimated range:
 * - Ranges: each opponent's chart range for their seat and preflop line (a short stack's all-in is a shove, and a
 *   call of it a matter of price), adjusted to how they have played at this table and weighted by their bets and
 *   calls since (decision-core's estimatedRange), a bet into an empty side pot much more than any other.
 * - Folds: facing a bet or raise, the players who have to answer it give up, together, exactly as often as the bet
 *   needs in order to profit on its own (minimum defence), each folding the weakest part of their range on this
 *   board. Opponents who already put in the bet you face, and players all-in, always continue.
 * - The next card: whoever is still in with chips may bet two thirds of the pot with the top of their range on it
 *   (now and then as a bluff); you call when you beat enough of that betting range for the price, and fold
 *   otherwise. The street after it, your own later bets and further raises are left out.
 * - Showdown: each pot goes to the best hand among the players who put chips into it, so a player all-in for less
 *   keeps a claim on the main pot and the bets above it make side pots only the others can win.
 * The play with the most expected chips is shown with every play's value. It is a model with stated assumptions,
 * never a solved strategy, and Atlas never bets for you. */
(function(root){
  'use strict';
  const A=typeof module!=='undefined'?require('./engine.js'):root.PokerAtlas;
  const H=typeof module!=='undefined'?require('./history-core.js'):root.AtlasHistory;
  const D=typeof module!=='undefined'?require('./decision-core.js'):root.AtlasDecision;
  const chip=n=>Math.round(n*100),rounds={3:'flop',4:'turn',5:'river'};
  const fail=reason=>({supported:false,reason});
  const rng=seed=>{let s=seed>>>0||1;return ()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return (s>>>0)/4294967296;};};
  const gridOf=(items,board)=>D.gridOf(items,board);
  /* How strong each combo of a range is on this board: its equity against a random hand over the cards to come
     (on the river, its made hand). Returned per combo as a percentile within the range, by weight. */
  function percentiles(list,board,rand,samples=28){
    const score=list.map(x=>{
      if(board.length===5)return A.evaluate([...x.cards,...board]);
      let won=0;
      for(let i=0;i<samples;i++){
        const taken=new Set([...x.cards,...board]),deal=()=>{let c;do c=Math.floor(rand()*52);while(taken.has(c));taken.add(c);return c;};
        const other=[deal(),deal()],run=[...board];while(run.length<5)run.push(deal());
        const me=A.evaluate([...x.cards,...run]),them=A.evaluate([...other,...run]);won+=me>them?1:me===them?.5:0;
      }
      return won/samples;
    });
    const order=list.map((_,i)=>i).sort((a,b)=>score[a]-score[b]),total=list.reduce((n,x)=>n+x.weight,0),out=new Float64Array(list.length);
    let seen=0;for(const i of order){out[i]=(seen+list[i].weight/2)/total;seen+=list[i].weight;}
    return out;
  }
  /* The chips you win at showdown: each pot, from the smallest stake up, goes to the best hand among the players still
     in who put in at least that much (ties split it); chips above the largest stake still in go to the last pot.
     heroC and oppC are what each has put in this hand, stays who is still in, me and score the hands' values. */
  function settle(heroC,me,oppC,stays,score,deadChips=[]){
    const levels=[heroC];for(let i=0;i<oppC.length;i++)if(stays[i])levels.push(oppC[i]);
    const steps=[...new Set(levels)].sort((x,y)=>x-y),top=steps.at(-1);let prev=0,won=0;
    for(const L of steps){
      let amount=Math.min(heroC,L)-prev;for(const c of oppC)amount+=Math.max(0,Math.min(c,L)-prev);for(const d of deadChips)amount+=Math.max(0,Math.min(d,L)-prev);
      if(L===top){for(const c of oppC)amount+=Math.max(0,c-top);for(const d of deadChips)amount+=Math.max(0,d-top);}
      if(heroC>=L&&amount>0){let tied=1,lost=false;for(let i=0;i<oppC.length;i++){if(!stays[i]||oppC[i]<L)continue;if(score[i]>me){lost=true;break;}if(score[i]===me)tied++;}if(!lost)won+=amount/tied;}
      prev=L;
    }
    return won;
  }
  function advise(state,entries,stats,{iterations=5000,seed=91847}={}){
    if(!state?.yourTurn||!state.hero?.active)return fail('Waiting for your turn');
    if(state.hero?.cards?.length!==2)return fail('Waiting for your cards');
    const street=rounds[state.board?.length];if(!street)return fail('The multiway model starts on the flop');
    const parsed=H.parse({origin:'',gameId:'',entries,heroId:state.hero.id}).find(h=>h.number===state.handNumber);
    if(!parsed)return fail('Waiting for the public action log');
    if(parsed.status==='complete')return fail('This hand has ended');
    const mark=parsed.actions.filter(a=>a.kind==='street').at(-1);
    if(mark?.street!==street||mark.board.join('')!==state.board.join(''))return fail('Waiting for the board in the public log');
    for(const p of state.players.filter(p=>p.active&&!p.folded)){const q=parsed.players.find(x=>x.id===p.id);if(!q||Math.abs((p.bet||0)-q.streetBet)>.011)return fail('Waiting for the latest bet in the public log');}
    const seated=state.players.filter(p=>p.active&&!p.folded&&p.id!==state.hero.id);
    if(!seated.length)return fail('Waiting for a new decision');
    if(state.players.some(p=>p.id!==state.hero.id&&p.cards?.length&&!p.folded))return fail('Exposed opponent cards need a different model');

    // Each opponent's range, already narrowed by every action so far, including bets on this street.
    const board=state.board.map(A.card),heroCards=state.hero.cards.map(A.card),dead=new Set([...board,...heroCards]),rand=rng(seed);
    const opps=seated.map(p=>{
      const r=D.estimatedRange(p,stats?.players?.find(q=>q.id===p.id),parsed.actions,parsed.players.length,parsed);
      const list=r.items.map(x=>({cards:x.cards.map(A.card),weight:x.weight,text:x.cards})).filter(x=>x.weight>0&&!x.cards.some(c=>dead.has(c)));
      return {p,r,list,bet:p.bet||0,stack:p.stack||0};
    });
    if(opps.some(o=>!o.list.length))return fail('An opponent range has no hands left on this board');
    for(const o of opps){
      o.pct=percentiles(o.list,board,rand);
      let s=0;o.cum=o.list.map(x=>s+=x.weight);
    }

    // The plays: amounts are what you put in now, on top of your bet on this street.
    const pot=state.pot||0,toCall=state.toCall||0,mine=state.hero.bet||0,behindMe=state.hero.stack||0,total=mine+behindMe;
    const topBet=Math.max(0,...state.players.map(p=>p.bet||0)),bb=parsed.actions.find(a=>a.kind==='posts a big blind of')?.amount||1;
    const plays=[];
    const add=(kind,to)=>{const amount=Math.round(Math.min(total,to));if(amount<=mine+toCall)return;const allin=amount>=total||amount-mine>=behindMe*.5;
      const play={kind:allin?'allin':kind,to:allin?total:amount};if(!plays.some(x=>x.to===play.to))plays.push(play);};
    if(toCall>0){plays.push({kind:'fold',to:mine},{kind:'call',to:Math.min(total,topBet)});if(behindMe>toCall)add('raise',Math.max(3*topBet,topBet+2*bb));}
    else{plays.push({kind:'check',to:mine});for(const f of [1/3,.75])add('bet',Math.max(bb,f*pot));}

    // Who answers what: opponents who already matched the bet you face continue; the rest answer it.
    const inAlready=opps.filter(o=>toCall>0&&o.bet>=topBet-.001),answering=opps.filter(o=>!inAlready.includes(o)&&o.stack>0);
    const foldShare=(risk,potAfter,k)=>k?Math.pow(Math.min(.999,Math.max(0,risk/potAfter)),1/k):0;
    for(const play of plays){
      const put=play.to-mine;
      if(play.kind==='fold'||play.kind==='check'){play.continuing=null;continue;}
      if(play.kind==='call'){
        // Players behind still face the original bet.
        const k=answering.length+1,potBefore=pot-opps.reduce((n,o)=>n+o.bet,0)-mine;
        play.cut=foldShare(topBet,potBefore+topBet,k);play.answering=answering;
      }else{
        const k=opps.filter(o=>o.stack>0).length;
        play.cut=foldShare(put,pot+put,k);play.answering=opps.filter(o=>o.stack>0);
      }
    }

    // Pots: what everyone has put in this hand (PokerNow's count), so a player all-in for less keeps a claim on the
    // main pot and the bets above it make side pots only the others can win. Chips from players who folded are dead.
    const invested=new Map(parsed.players.map(p=>[p.id,Math.max(0,p.invested||0)]));
    const heroIn=invested.get(state.hero.id)??mine,oppIn=opps.map(o=>invested.get(o.p.id)??(o.bet||0));
    const deadChips=parsed.players.filter(p=>p.id!==state.hero.id&&!opps.some(o=>o.p.id===p.id)).map(p=>invested.get(p.id)||0);
    const counted=heroIn+oppIn.reduce((a,b)=>a+b,0)+deadChips.reduce((a,b)=>a+b,0);if(pot>counted+.5)deadChips.push(pot-counted);
    const winnings=(heroC,me,oppC,stays,score)=>settle(heroC,me,oppC,stays,score,deadChips);
    /* The next card's betting: with a card to come, whoever still has chips may bet two thirds of the pot, with the top
       30% of their range on that card or, now and then, a bluff (12% of the rest); you call when your hand beats
       enough of that betting range for the price, and fold otherwise, losing what you had put in. Your own later
       bets, and the street after the next, are left out. Thresholds and your chances against each betting range are
       worked out once per card. */
    const nextStreet=board.length<5,VALUE=.3,BLUFF=.12;
    if(nextStreet)for(const o of opps){
      if(o.stack<=0)continue;
      o.thr=new Float64Array(52);o.eqBet=new Float64Array(52);
      for(let c=0;c<52;c++){
        if(dead.has(c))continue;
        const rows=[];let total=0;
        for(const x of o.list){if(x.cards.includes(c))continue;rows.push({r:A.evaluate([...x.cards,...board,c]),w:x.weight});total+=x.weight;}
        if(!rows.length)continue;
        rows.sort((p,q)=>q.r-p.r);let acc=0,thr=rows[0].r;for(const row of rows){acc+=row.w;thr=row.r;if(acc>=VALUE*total)break;}
        const h=A.evaluate([...heroCards,...board,c]);let num=0,den=0;
        for(const row of rows){const w=row.r>=thr?row.w:row.w*BLUFF;den+=w;num+=w*(h>row.r?1:h===row.r?.5:0);}
        o.thr[c]=thr;o.eqBet[c]=den?num/den:0;
      }
    }
    // Simulate: deal every opponent a hand from their range and the rest of the board, then score every play.
    const sums=plays.map(()=>0),squares=plays.map(()=>0);let done=0;
    for(let t=0;t<iterations;t++){
      const taken=new Set(dead),hands=[];
      for(const o of opps){
        let pick=-1;
        for(let tries=0;tries<40&&pick<0;tries++){
          const target=rand()*o.cum.at(-1);let lo=0,hi=o.cum.length-1;
          while(lo<hi){const mid=(lo+hi)>>1;if(o.cum[mid]>=target)hi=mid;else lo=mid+1;}
          if(!o.list[lo].cards.some(c=>taken.has(c)))pick=lo;
        }
        if(pick<0)break;
        o.list[pick].cards.forEach(c=>taken.add(c));hands.push(pick);
      }
      if(hands.length!==opps.length)continue;
      const run=[...board];while(run.length<5){const c=Math.floor(rand()*52);if(!taken.has(c)){taken.add(c);run.push(c);}}
      const me=A.evaluate([...heroCards,...run]),score=opps.map((o,i)=>A.evaluate([...o.list[hands[i]].cards,...run]));
      const next=run[board.length],bluffs=opps.map(()=>rand()<BLUFF);
      plays.forEach((play,j)=>{
        let v=0;
        if(play.kind!=='fold'){
          const put=play.to-mine;let heroC=heroIn+put,extra=0,folded=false;
          const oppC=oppIn.slice(),stays=opps.map(()=>true);
          if(play.kind!=='check')opps.forEach((o,i)=>{
            // Players who already put in the bet you call stay; all-in players stay; the rest answer the bet.
            const answers=play.kind==='call'?play.answering.includes(o):o.stack>0;
            if(!answers)return;
            if(o.pct[hands[i]]>=play.cut)oppC[i]+=Math.min(o.stack,Math.max(0,play.to-o.bet));else stays[i]=false;
          });
          // The next card's betting, when you and someone still in both have chips behind.
          const heroLeft=total-play.to;
          if(nextStreet&&heroLeft>0){
            let bettor=-1,best=-1;
            opps.forEach((o,i)=>{
              if(!stays[i]||!o.thr||o.stack-(oppC[i]-oppIn[i])<=0)return;
              const r=A.evaluate([...o.list[hands[i]].cards,...board,next]);
              if((r>=o.thr[next]||bluffs[i])&&r>best){best=r;bettor=i;}
            });
            if(bettor>=0){
              const o=opps[bettor],potNow=heroC+oppC.reduce((a,b)=>a+b,0)+deadChips.reduce((a,b)=>a+b,0);
              const size=Math.min(Math.round(potNow*2/3),heroLeft,o.stack-(oppC[bettor]-oppIn[bettor]));
              if(size>0){
                if(o.eqBet[next]>=size/(potNow+2*size)){
                  heroC+=size;extra=size;oppC[bettor]+=size;
                  // Anyone else still in calls with the top of their range on that card, or folds.
                  opps.forEach((x,i)=>{if(i===bettor||!stays[i]||!x.thr||x.stack-(oppC[i]-oppIn[i])<=0)return;
                    if(A.evaluate([...x.list[hands[i]].cards,...board,next])>=x.thr[next])oppC[i]+=Math.min(size,x.stack-(oppC[i]-oppIn[i]));else stays[i]=false;});
                }else folded=true;
              }
            }
          }
          v=folded?-put:winnings(heroC,me,oppC,stays,score)-put-extra;
        }
        sums[j]+=v;squares[j]+=v*v;
      });
      done++;
    }
    if(done<iterations/4)return fail('Could not deal from these ranges');
    plays.forEach((play,j)=>{play.ev=sums[j]/done;play.se=Math.sqrt(Math.max(0,squares[j]/done-play.ev**2)/done);});
    // Plays within the simulation's margin of the top value (two standard errors of the difference) are a tie, and a
    // tie goes to the play that risks the fewest chips: check, fold, call, then the smallest bet or raise.
    const top=plays.reduce((a,b)=>b.ev>a.ev?b:a),RISK=['check','fold','call','bet','raise','allin'];
    const tied=plays.filter(x=>x===top||top.ev-x.ev<2*Math.hypot(top.se,x.se));
    const best=tied.sort((a,b)=>RISK.indexOf(a.kind)-RISK.indexOf(b.kind)||a.to-b.to)[0];
    const runnerUp=plays.filter(x=>x!==best).reduce((a,b)=>!a||b.ev>a.ev?b:a,null);
    const close=tied.length>1;
    const label=play=>play.kind==='fold'?'Fold':play.kind==='check'?'Check':play.kind==='call'?'Call':play.kind==='allin'?'All-in':(play.kind==='raise'?'Raise to ':'Bet ')+play.to;
    const n=opps.length,vs=`${n} opponents’ estimated ranges`;
    const why=close?`${[label(best),...tied.filter(x=>x!==best).map(x=>label(x).toLowerCase())].join(tied.length>2?', ':' and ').replace(/, ([^,]*)$/,' and $1')} come out about even against ${vs}, within the model’s margin, so Atlas takes the one that risks fewer chips.`
      :`${label(best)} wins the most chips on average against ${vs}`+(runnerUp?`, ${Math.round(best.ev-runnerUp.ev)} more than ${label(runnerUp).toLowerCase()}.`:'.');
    // Your equity against everyone, for the card's price line.
    const eq=A.rangeEquity({hole:state.hero.cards,board:state.board,ranges:opps.map(o=>o.r.items),iterations:3000,seed:seed+1});
    return {supported:true,method:'multiway',street,why,close,equity:eq.equity,needed:toCall>0?toCall/(pot+toCall):0,iterations:done,converged:true,
      standardError:Math.max(...plays.map(x=>x.se)),
      plays:plays.map(x=>({kind:x.kind,amount:x.to,ev:Math.round(x.ev*100)/100,se:Math.round(x.se*100)/100,foldShare:x.cut??null})),
      opponents:opps.map(o=>({id:o.p.id,name:o.p.name,fraction:o.r.fraction,combos:o.r.combos,sample:o.r.sample,basis:o.r.basis,label:o.r.label,ratio:o.r.ratio,headsUp:o.r.headsUp,
        grid:gridOf(o.r.items,state.board)})),
      choices:plays.map(x=>({kind:x.kind,amount:x.kind==='fold'||x.kind==='check'||x.kind==='call'?0:chip(x.to),frequency:x===best?1:0,ev:chip(x.ev)}))};
  }
  const api={advise,percentiles,settle};
  if(typeof module!=='undefined')module.exports=api;else root.AtlasMultiway=api;
})(globalThis);
