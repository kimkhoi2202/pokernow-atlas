/* PokerNow Atlas: shared presentation helpers for the in-game HUD and the review journal.
 * Formatting, playing cards, icons, honest solver wording and an in-place DOM patcher.
 * Holds no data and makes no requests. */
(function(root){
  'use strict';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const numberFormat=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
  const num=n=>numberFormat.format(Number.isFinite(Number(n))?Number(n):0);
  const MINUS='−';
  const signed=n=>!Number.isFinite(Number(n))?'':n>0?'+'+num(n):n<0?MINUS+num(-n):'0';
  const NA='n/a';
  const pct=(x,digits=0)=>x===null||x===undefined||!Number.isFinite(x)?NA:(x*100).toFixed(digits)+'%';
  const longNumber=text=>String(text).replace(/[^0-9]/g,'').length>6;
  // Strategy-table shares to one decimal. A sliver never shows as 0% and a near-certainty never as 100%.
  const share=f=>!Number.isFinite(f)?NA:f<=0?'0%':f<.0005?'<0.1%':f>=1?'100%':f>=.9995?'>99.9%':(f*100).toFixed(1)+'%';

  /* Playing cards. Text presentation selector keeps suits from turning into emoji. */
  const SUIT={c:'♣',d:'♦',h:'♥',s:'♠'},VS='︎';
  const SUIT_NAME={c:'clubs',d:'diamonds',h:'hearts',s:'spades'};
  const RANK_NAME={A:'Ace',K:'King',Q:'Queen',J:'Jack',T:'Ten',9:'Nine',8:'Eight',7:'Seven',6:'Six',5:'Five',4:'Four',3:'Three',2:'Two'};
  const valid=c=>typeof c==='string'&&/^[2-9TJQKA][cdhs]$/.test(c);
  const rank=c=>c[0]==='T'?'10':c[0];
  const cardName=c=>valid(c)?`${RANK_NAME[c[0]]} of ${SUIT_NAME[c[1]]}`:'Unknown card';
  const cardText=c=>valid(c)?rank(c)+SUIT[c[1]]+VS:'?';
  function card(c,size='m'){
    if(!valid(c))return `<span class="pc pc-${size} pc-void" aria-hidden="true"></span>`;
    return `<span class="pc pc-${size} s-${c[1]}" role="img" aria-label="${cardName(c)}"><b>${rank(c)}</b><i>${SUIT[c[1]]}${VS}</i></span>`;
  }
  function cards(list,size='m',slots=0){
    const items=[...(list||[])];while(items.length<slots)items.push(null);
    return items.map(c=>card(c,size)).join('');
  }
  /* Compact inline cards for lists: rank + suit glyph in suit colour. */
  const cardsInline=list=>(list||[]).filter(valid).map(c=>`<span class="ci s-${c[1]}" role="img" aria-label="${cardName(c)}">${rank(c)}${SUIT[c[1]]}${VS}</span>`).join('');

  /* 24-unit stroke icons. */
  const ICON={
    minus:'<path d="M6 12h12"/>',close:'<path d="M7 7l10 10M17 7L7 17"/>',
    grip:'<circle cx="9" cy="7" r="1.1"/><circle cx="15" cy="7" r="1.1"/><circle cx="9" cy="12" r="1.1"/><circle cx="15" cy="12" r="1.1"/><circle cx="9" cy="17" r="1.1"/><circle cx="15" cy="17" r="1.1"/>',
    expand:'<path d="M6 15l6-6 6 6"/>',collapse:'<path d="M6 9l6 6 6-6"/>',
    model:'<circle cx="12" cy="5.5" r="2"/><circle cx="6" cy="18.5" r="2"/><circle cx="18" cy="18.5" r="2"/><path d="M12 7.5v4M12 11.5l-5 5M12 11.5l5 5"/>',
    players:'<circle cx="9" cy="9" r="3"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="8" r="2.4"/><path d="M15.8 13.2c2.4.1 4.1 1.7 4.7 4.6"/>',
    hands:'<rect x="4" y="6" width="10" height="14" rx="1.6"/><path d="M8 4h9.4c.9 0 1.6.7 1.6 1.6V18"/>',
    settings:'<path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h10M19 17h0"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="17" cy="17" r="2"/>',
    sync:'<path d="M19 8a7.5 7.5 0 0 0-13.4-1.6M5 4v3h3M5 16a7.5 7.5 0 0 0 13.4 1.6M19 20v-3h-3"/>',
    external:'<path d="M14 5h5v5M19 5l-8 8M17 14v4.4c0 .9-.7 1.6-1.6 1.6H6.6c-.9 0-1.6-.7-1.6-1.6V9.6C5 8.7 5.7 8 6.6 8H11"/>',
    play:'<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',pause:'<path d="M8 5.5v13M16 5.5v13"/>',
    first:'<path d="M6 6v12M18 6l-8 6 8 6z" fill="currentColor"/>',last:'<path d="M18 6v12M6 6l8 6-8 6z" fill="currentColor"/>',
    prev:'<path d="M15 6l-6 6 6 6"/>',next:'<path d="M9 6l6 6-6 6"/>',
    star:'<path d="M12 4.2l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.6l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z"/>',
    check:'<path d="M5.5 12.5l4 4 9-9"/>',circle:'<circle cx="12" cy="12" r="7.5"/>',checkCircle:'<circle cx="12" cy="12" r="7.5"/><path d="M8.6 12.3l2.3 2.3 4.5-4.7"/>',search:'<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>',
    download:'<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>',upload:'<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14"/>',
    cloud:'<path d="M7.5 18.5h9.2a4 4 0 0 0 .5-8 5.5 5.5 0 0 0-10.6 1.4A3.4 3.4 0 0 0 7.5 18.5z"/>',
    alert:'<path d="M12 4l9 16H3z"/><path d="M12 10v4.5M12 17.2v.3"/>',eye:'<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    eyeoff:'<path d="M4 4l16 16M10 6c.6-.1 1.3-.2 2-.2 6 0 9.5 6.4 9.5 6.4a17 17 0 0 1-3 3.6M6.4 7.6A16 16 0 0 0 2.5 12s3.5 6.4 9.5 6.4c1.6 0 3-.4 4.2-1"/>',
    moon:'<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/>',sun:'<circle cx="12" cy="12" r="3.6"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
    globe:'<circle cx="12" cy="12" r="8"/><path d="M4 12h16"/><path d="M12 4c2.3 2.2 3.5 4.9 3.5 8s-1.2 5.8-3.5 8c-2.3-2.2-3.5-4.9-3.5-8S9.7 6.2 12 4z"/>',
    back:'<path d="M15 5l-7 7 7 7"/>',restart:'<path d="M5.5 12a6.5 6.5 0 1 0 1.9-4.6"/><path d="M5 4.5V8.5h4"/>',note:'<path d="M6 4h9l3 3v13H6z"/><path d="M9 11h6M9 15h6"/>'
  };
  const icon=(name,label='')=>`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${label?`role="img" aria-label="${esc(label)}"`:'aria-hidden="true" focusable="false"'}>${ICON[name]||''}</svg>`;

  /* Solver output, phrased without overstating what the model knows. */
  function choiceLabel(c,toCall){
    if(c.kind==='fold')return 'Fold';
    if(c.kind==='check')return 'Check';
    if(c.kind==='call')return 'Call '+num(toCall);
    if(c.kind==='allin')return 'All-in '+num(c.amount);
    return (c.kind==='raise'?'Raise to ':'Bet ')+num(c.amount);
  }
  function strategy(result,toCall=0,pot=0){
    if(!result?.supported||!Array.isArray(result.choices)||!root.AtlasDecision)return null;
    const list=root.AtlasDecision.choices(result,toCall);
    if(!list.length)return null;
    const best=Math.max(...list.map(c=>c.ev));
    const sizes=[...new Set(list.filter(c=>c.kind==='bet'||c.kind==='raise').map(c=>c.amount))].sort((a,b)=>a-b);
    const choices=list.map(c=>{
      const step=sizes.indexOf(c.amount);
      const tone=c.kind==='bet'||c.kind==='raise'?`size${sizes.length<2?2:Math.min(3,1+Math.round(step*2/(sizes.length-1)))}`:c.kind;
      return {...c,label:choiceLabel(c,toCall),tone,dEv:c.ev-best,potShare:c.kind==='bet'&&pot>0?c.amount/pot:null};
    });
    const top=choices[0],shown=choices.filter(c=>c.frequency>=.005);
    // method: 'solver' (Complex), 'multiway' (expected value of each play against every range), 'simple' (equity
    // against estimated ranges) or 'chart' (preflop).
    return {choices,shown,top,mixed:top.frequency<.9&&shown.length>1,converged:!!result.converged,gapPercent:Number(result.gapPercent),
      iterations:result.iterations,elapsedMs:result.elapsedMs,memory:result.memory,model:result.model,solvedAt:result.solvedAt,
      method:result.method||'solver',chart:result.chart||'',why:result.why||'',note:result.note||'',equity:result.equity,needed:result.needed,grid:result.grid||null,range:result.range||null,held:held(result.input),near:near(result.input,result.near),interim:!!result.interim,
      replayed:(result.method||'solver')==='solver'?replayed(result.model):''};
  }
  // A street that began with more players and is solved as if only the two left had played it (decision-core
  // prepare, model.replayed): who folded, and who is left with you.
  function replayed(model){
    const out=Array.isArray(model?.replayed)?model.replayed:[];if(!out.length)return '';
    const names=out.map(p=>String(p?.name||'').trim()||'A player'),list=names.length<3?names.join(' and '):names.slice(0,-1).join(', ')+' and '+names.at(-1);
    const other=String((model.ranges||[]).find(r=>r.position!==model.hero)?.name||'').trim()||'the other player';
    return `${list} folded, so this street is solved as if only you and ${other} had played it.`;
  }
  // Why a street solved that way is an estimate (the card's model sheet and the journal say it under the play).
  const REPLAYED_WHY='A bet made while more players were in usually means a stronger hand than the solver assumes, so this play is shown as an estimate.';
  // An answer read from a street already solved, with a size it did not have taken as its closest (helper path_near):
  // which bet was read as which. Amounts are in hundredths of a chip.
  function near(input,list){
    if(!Array.isArray(list)||!list.length)return '';
    const chips=x=>num(Math.round(x)/100);
    return list.map(n=>`${n.step%2===input?.hero?'Your':'Their'} bet of ${chips(n.real)} is read here as ${chips(n.tree)}, the closest size Atlas had already solved.`).join(' ');
  }
  // What a solve assumed where the line left the solved strategy and a step of it was held as played (core.rs,
  // locks_needed). Step 0 is the street's first action, by the player out of position (hero 0).
  function held(input){
    const locks=Array.isArray(input?.locks)?input.locks:[];if(!locks.length)return '';
    const name=m=>({bet:'bet',raise:'raise',allin:'all-in',check:'check',call:'call'}[m?.kind]||'play');
    return locks.map(l=>{const m=input.line?.[l.step],yours=l.step%2===input.hero;
      return !l.all?'Your hand would not take this line in the solved strategy, so Atlas solved on from the line you played.':
        yours?`Your ${name(m)} here is not in the solved strategy, so Atlas assumed you could make it with any hand you held.`:
        `Their ${name(m)} is not in the solved strategy for the range Atlas estimated, so Atlas assumed they could make it with any hand they held.`;}).join(' ');
  }
  /* ---------- Starting-hand grid ----------
   * 13×13 classes, row-major with A first: pairs on the diagonal, suited above it, offsuit below (the order of
   * preflop-data.js and the solver's grid). */
  const GRID='AKQJT98765432';
  const gridName=i=>{const r=Math.floor(i/13),c=i%13;return r===c?GRID[r]+GRID[c]:r<c?GRID[r]+GRID[c]+'s':GRID[c]+GRID[r]+'o';};
  function gridIndex(cards){
    if(!Array.isArray(cards)||cards.length!==2||!cards.every(valid))return -1;
    const [a,b]=cards.map(c=>String(c).replace('10','T')),x=GRID.indexOf(a[0].toUpperCase()),y=GRID.indexOf(b[0].toUpperCase()),[hi,lo]=x<=y?[x,y]:[y,x];
    return hi===lo?hi*14:a[1].toLowerCase()===b[1].toLowerCase()?hi*13+lo:lo*13+hi;
  }
  // Tones for a grid's plays, as on the strategy bar: bets and raises by size, smallest first.
  function gridTones(actions){
    const sizes=[...new Set(actions.filter(a=>a.kind==='bet'||a.kind==='raise').map(a=>a.amount))].sort((a,b)=>a-b);
    return actions.map(a=>a.kind==='bet'||a.kind==='raise'?`size${sizes.length<2?2:Math.min(3,1+Math.round(sizes.indexOf(a.amount)*2/(sizes.length-1)))}`:a.kind);
  }
  // A grid play's name. Solver amounts are in hundredths of a chip; chart plays carry no amount.
  const gridAction=a=>a.kind==='fold'?'Fold':a.kind==='check'?'Check':a.kind==='call'?'Call':a.kind==='allin'?'All-in':(a.kind==='raise'?'Raise':'Bet')+(a.amount?(a.kind==='raise'?' to ':' ')+num(a.amount/100):'');
  /* strategy: a mix per class (null where the range has none); weights: a share per class (0 to 1). In a strategy
     grid each class shows its plays side by side, paler where little of the range reaches this point; a range grid
     shades each class by how much of it the range holds. Your hand is outlined; every cell names its class. */
  function handGrid({strategy=null,weights=null,reach=null,actions=[],mark=-1,label=''}){
    const tones=gridTones(actions);
    const cells=Array.from({length:169},(_,i)=>{
      const name=gridName(i),me=i===mark?' me':'';
      if(strategy){
        const mix=strategy[i];
        if(!mix)return `<i class="off${me}" title="${name}: not in this range">${name}</i>`;
        let at=0;const stops=mix.map((f,j)=>{const from=at;at+=f*100;return f>.001?`var(--t-${tones[j]}) ${from.toFixed(1)}% ${Math.min(100,at).toFixed(1)}%`:'';}).filter(Boolean);
        const w=reach?Math.min(1,reach[i]||0):1,title=`${name}: ${mix.map((f,j)=>f>=.005?`${gridAction(actions[j])} ${Math.round(f*100)}%`:'').filter(Boolean).join(', ')}`;
        return `<i class="${me.trim()}" style="background:${stops.length>1?`linear-gradient(90deg,${stops.join(',')})`:`var(--t-${tones[mix.findIndex(f=>f>.001)]})`};opacity:${(.4+.6*w).toFixed(2)}" title="${esc(title)}">${name}</i>`;
      }
      const w=Math.min(1,weights?.[i]||0);
      return w>.004?`<i class="${me.trim()}" style="background:color-mix(in srgb,var(--t-call) ${Math.round(25+w*75)}%,var(--cell))" title="${name}: ${Math.round(w*100)}% of its combos">${name}</i>`:`<i class="off${me}" title="${name}: not in this range">${name}</i>`;
    });
    return `<div class="grid13" role="img" aria-label="${esc(label)}">${cells.join('')}</div>`;
  }
  // The grid's key: each play with its tone.
  const gridKey=actions=>{const tones=gridTones(actions);return `<p class="gkey">${actions.map((a,j)=>`<span><span class="sw tone-${tones[j]}"></span>${esc(gridAction(a))}</span>`).join('')}</p>`;};

  /* ---------- Your decisions, reviewed ----------
   * didLabel: what you did, in the card's words. verdictOf: the share of the advice that took the same kind of action
   * (bets, raises and all-ins count together): 'same' at 90% or more, 'mix' from 10%, otherwise 'differs'. */
  function didLabel(did,toCall=0){
    if(!did)return '';
    if(did.allin&&did.kind!=='calls')return 'went all-in';
    return {folds:'folded',checks:'checked',calls:toCall>0?'called '+num(toCall):'called',bets:'bet '+num(did.amount),'raises to':'raised to '+num(did.amount)}[did.kind]||did.kind;
  }
  // Atlas's play as a verb phrase ("call 175", "go all-in"), and what you did next to it, in one sentence that the
  // card and the journal share: "You folded. Atlas would call 30."
  const would=label=>/^all-in/i.test(label)?'go all-in':String(label||'').replace(/^./,c=>c.toLowerCase());
  function youVsAtlas(item,view,v){
    const did=`You ${didLabel(item.did,item.toCall)}`;
    if(!v||!view)return did+'.';
    return v.tone==='same'?`${did}: the same as Atlas.`:v.tone==='mix'?`${did}: part of Atlas’s mix (${share(v.share)}).`:`${did}. Atlas would ${would(view.top.label)}.`;
  }
  function verdictOf(item){
    const a=item?.analysis,did=item?.did;if(!a?.supported||!Array.isArray(a.choices)||!did)return null;
    const kind={folds:'fold',checks:'check',calls:'call',bets:'bet','raises to':'raise'}[did.kind],mine=did.allin&&kind!=='call'?'allin':kind;
    const group=k=>['bet','raise','allin'].includes(k)?'aggressive':k;
    const share=a.choices.filter(c=>group(c.kind)===group(mine)).reduce((n,c)=>n+(c.frequency||0),0);
    return {mine,share,tone:share>=.9?'same':share>=.1?'mix':'differs'};
  }

  /* A line's share of the strategy at a glance: whole percentages, with a decimal near either end, so it never
   * rounds up to 100% or down to 0%. Only a truly pure line (exactly 100%) shows no number. */
  const freq=f=>!Number.isFinite(f)||f>=1?'':f>=.995||f<.0095?share(f):Math.round(f*100)+'%';
  /* ΔEV against the highest-EV line. Differences inside the solve's own convergence gap are noise, so they read as about 0. */
  function evText(c,v,pot=0){
    const noise=Math.max(.005,Number.isFinite(v?.gapPercent)&&pot>0?v.gapPercent/100*pot:pot*.005);
    return Math.abs(c.dEv)<noise?'≈0':signed(Number(c.dEv.toFixed(2)));
  }
  /* Bet-size settings for display: "50%, a" reads as "50% pot, all-in". */
  const sizes=s=>String(s||'').split(',').map(t=>t.trim()).filter(Boolean).map(t=>/^a(ll-?in)?$/i.test(t)?'all-in':/^\d+(\.\d+)?%$/.test(t)?t+' pot':/^\d+c$/i.test(t)?'minimum bet':t).join(', ')||'None';
  /* Where an estimated range came from, without overstating how data-driven it is. */
  function rangeSource(r){
    if(r.source==='Manual')return 'Entered in Settings';
    // Chart ranges: the seat and line, then how this player's play here moved it.
    if(r.basis==='chart'||r.basis==='chart-history'){
      const line=String(r.label||'chart range');const what=line[0].toUpperCase()+line.slice(1)+' on the chart';
      if(r.basis==='chart'||!r.sample)return `${what}; no earlier hands here yet`;
      const moved=r.ratio>1.05?'widened':r.ratio<.95?'narrowed':'kept as is';
      return `${what}, ${moved} for ${r.sample} earlier ${r.sample===1?'hand':'hands'} here`;
    }
    if(r.basis==='unopened')return 'Default for a player who did not call or raise preflop';
    if(r.basis==='prior'||!r.sample)return `No earlier hands here, so a ${r.headsUp?'heads-up ':''}default range`;
    return `From ${r.sample} earlier ${r.sample===1?'hand':'hands'} at this table`;
  }
  /* Classify every reason the pipeline can return so the UI states it plainly. */
  function reason(text=''){
    const t=String(text||'');
    const r=(tone,title,detail,extra={})=>({tone,title,detail,raw:t,...extra});
    if(/^Waiting for the solver/i.test(t))return r('wait','Waiting for the solver','Another spot is using the solver.');
    if(/^Waiting for (the public action log|the board|the latest bet|the pot|the action log|the recorded hand|a new decision|your)/i.test(t))
      return r('wait','Catching up with the hand log','PokerNow’s log trails the table by a moment.');
    if(/preflop/i.test(t))return r('scope','Preflop uses the chart','The solver starts on the flop; preflop advice comes from the charts.');
    if(/folded on this street/i.test(t))return r('scope','Street began with more players','Someone who folded on this street had put chips in first, so the solver cannot replay it with two players.');
    if(/multiway/i.test(t))return r('scope','Multiway pot','The solver needs exactly two players in the pot; the multiway model answers instead.');
    if(/no-limit Hold|Solver supports/i.test(t))return r('scope','Game type not covered','The solver covers no-limit Texas Hold’em on a single board.');
    if(/Multiple boards/i.test(t))return r('scope','Multiple boards','Run-it-twice and multi-board deals are not covered.');
    if(/Exposed opponent/i.test(t))return r('scope','Opponent cards exposed','A revealed opponent hand needs a different model than estimated ranges.');
    if(/256 ?MB|exceeds/i.test(t)){
      // The worker reports the tree's real size. Only a near miss is worth a Settings change.
      const size=t.match(/about ([\d.]+) ([MG]B)/),mb=size?Number(size[1])*(size[2]==='GB'?1024:1):0;
      return r('limit','Too large to solve live',`${size?`It needs about ${size[1]} ${size[2]}; `:''}Atlas can use 256 MB in the browser.${mb&&mb<=512?' Fewer bet sizes in Settings may make it fit.':' Turn and river spots usually fit.'}`);
    }
    if(/25 seconds|exceeded/i.test(t))return r('limit','Solve timed out','It stopped at the 25-second limit; Atlas tries again on its own. A smaller tree in Settings may finish.',{retry:true});
    if(/Failed to parse range|parse range/i.test(t))return r('scope','Range not understood','Check the ranges in Settings, for example AA,KK,AKs.');
    if(/Another solve/i.test(t))return r('limit','Solver busy','Another spot is still solving; Atlas tries again in a moment.',{retry:true});
    if(/outside solver limits/i.test(t))return r('scope','Stacks outside limits','The stack or pot size is outside what the solver supports.');
    if(/hand has ended/i.test(t))return r('scope','Hand finished','The hand ended before a strategy was needed.');
    if(/Dealer position|position is unknown|Action order/i.test(t))return r('wait','Reading positions','Waiting for the log to confirm the dealer and action order.');
    // Atlas's background did not start (it reloads itself when that happens), so nothing can answer this tab.
    if(/Receiving end does not exist|Could not establish connection/i.test(t))return r('error','Atlas’s background is not running','Press Reload on Atlas in chrome://extensions, then reload this tab.');
    return r('error','Solver unavailable',t||'The local solver did not respond.',{retry:true});
  }

  /* Player statistics with honest sample context. */
  function metricView(A,player,key){
    const m=A.metric(player,key);
    const value=m.value===null?NA:key==='af'?m.value.toFixed(1):pct(m.value,0);
    return {...m,value,label:A.definitions[key][0],definition:A.definitions[key][1],sample:m.d?`${m.n}/${m.d}`:'no chances yet'};
  }
  function sampleNote(hands){
    if(!hands)return {tone:'none',text:'No completed hands yet'};
    if(hands<20)return {tone:'thin',text:`${hands} ${hands===1?'hand':'hands'}, a very small sample`};
    if(hands<60)return {tone:'light',text:`${hands} hands, a small sample`};
    return {tone:'ok',text:`${hands} hands`};
  }

  const dateTime=t=>t?new Date(t).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Unknown time';
  const timeOnly=t=>t?new Date(t).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):'Unknown time';
  function dayLabel(t){
    if(!t)return 'Unknown date';const d=new Date(t),today=new Date(),y=new Date(Date.now()-864e5);
    const same=(a,b)=>a.toDateString()===b.toDateString();
    return same(d,today)?'Today':same(d,y)?'Yesterday':d.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',year:d.getFullYear()===today.getFullYear()?undefined:'numeric'});
  }
  function ago(t,now=Date.now()){
    if(!t)return 'never';const s=Math.max(0,Math.round((now-t)/1000));
    return s<45?'just now':s<3600?Math.round(s/60)+' min ago':s<86400?Math.round(s/3600)+' h ago':dateTime(t);
  }

  /* In-place DOM patcher. Rerenders keep focus, caret, scroll, <details> state and
   * any form value the user is editing, so a background update never steals input. */
  function activeIn(node){let a=node.getRootNode?.().activeElement||document.activeElement;return a;}
  function syncAttributes(from,to){
    for(const {name} of [...from.attributes])if(!to.hasAttribute(name)&&!(from.tagName==='DETAILS'&&name==='open'))from.removeAttribute(name);
    for(const {name,value} of [...to.attributes]){
      if(from.tagName==='DETAILS'&&name==='open')continue;
      if(from.getAttribute(name)!==value)from.setAttribute(name,value);
    }
  }
  function patchNode(from,to){
    if(from.nodeType!==to.nodeType||from.nodeName!==to.nodeName){from.replaceWith(to);return;}
    if(from.nodeType===3||from.nodeType===8){if(from.nodeValue!==to.nodeValue)from.nodeValue=to.nodeValue;return;}
    if(from.nodeType!==1)return;
    if(from.dataset.morph==='keep')return;
    const focused=activeIn(from)===from;
    syncAttributes(from,to);
    const tag=from.tagName;
    if(tag==='INPUT'){
      if(from.type==='checkbox'||from.type==='radio'){const c=to.hasAttribute('checked');if(from.checked!==c)from.checked=c;}
      else if(!focused){const v=to.getAttribute('value')??'';if(from.value!==v)from.value=v;}
      return;
    }
    if(tag==='TEXTAREA'){if(!focused&&from.value!==to.value)from.value=to.value;return;}
    patchChildren(from,to);
    if(tag==='SELECT'&&!focused){const chosen=[...to.options].find(o=>o.hasAttribute('selected'));if(chosen&&from.value!==chosen.value)from.value=chosen.value;}
  }
  function patchChildren(parent,next){
    const incoming=[...next.childNodes],wanted=new Set(incoming.filter(n=>n.nodeType===1&&n.dataset.key).map(n=>n.dataset.key)),keyed=new Map();
    // Drop keyed nodes that are gone first, so stable siblings after them are patched in
    // place (and keep focus) instead of being rebuilt.
    for(const node of [...parent.childNodes])if(node.nodeType===1&&node.dataset.key){if(wanted.has(node.dataset.key))keyed.set(node.dataset.key,node);else node.remove();}
    let index=0;
    for(const node of incoming){
      const current=parent.childNodes[index]||null,key=node.nodeType===1&&node.dataset.key;
      if(key){
        const match=keyed.get(key);
        if(match&&match.nodeName===node.nodeName){keyed.delete(key);if(match!==current)parent.insertBefore(match,current);patchNode(match,node);}
        else parent.insertBefore(node,current);
      }else if(current&&!(current.nodeType===1&&current.dataset.key&&keyed.has(current.dataset.key))){patchNode(current,node);}
      else parent.insertBefore(node,current);
      index++;
    }
    while(parent.childNodes.length>index)parent.lastChild.remove();
  }
  function morph(target,html){
    const template=document.createElement('template');template.innerHTML=html;
    patchChildren(target,template.content);
  }

  // How each recommendation was made, in the words the HUD and journal use.
  const METHOD={solver:'Complex',simple:'Simple',chart:'Chart',multiway:'Multiway'};
  /* How a play was worked out, shown as its colour (the label under it says the same in words):
     - 'solved' (green): the solver's finished strategy for this spot, or the preflop chart.
     - 'estimate' (yellow): the Simple guide, the multiway model, or a solve that did not converge. Also a play that
       stands in while the solver works: the Simple guide meanwhile (interim), or the closest solved size while the
       exact one is solved (refining). And a solve of a street replayed as if only the two players left had played
       it (replayed): it is solved, but for a slightly different street. */
  const playKind=(v,refining=false)=>!v?'':v.method==='chart'||v.method==='solver'&&v.converged&&!v.interim&&!refining&&!v.replayed?'solved':'estimate';
  const api={held,near,replayed,REPLAYED_WHY,METHOD,playKind,esc,num,signed,pct,share,NA,freq,evText,sizes,rangeSource,longNumber,MINUS,SUIT,valid,cardText,cardName,card,cards,cardsInline,icon,choiceLabel,strategy,reason,metricView,sampleNote,dateTime,timeOnly,dayLabel,ago,morph,handGrid,gridKey,gridIndex,gridName,gridTones,gridAction,didLabel,verdictOf,would,youVsAtlas};
  if(typeof module!=='undefined')module.exports=api;else root.AtlasUI=api;
})(typeof globalThis!=='undefined'?globalThis:this);
