/* PokerNow Atlas: in-game HUD. Reads your visible cards and the public table, records
 * every observed hand, and shows the local solver's strategy. It never acts for you.
 * Surfaces: a card (wide windows), a one-line ticker (narrow/portrait) and a pill (minimised).
 * Placement measures PokerNow's own board, seats and betting area. The card grows out of Atlas's
 * button at every table size, and never covers PokerNow's controls, the board, your seat or the
 * betting buttons. The page itself is never zoomed or transformed. */
(() => {
  'use strict';
  // PokerNow opens a new game without a page load (/start-game → /games/…), and Chrome only injects
  // content scripts on a full load. So this runs on every PokerNow page and starts the HUD whenever
  // the address is a game; leaving a game removes the HUD and a later game starts a fresh one.
  const gameOf=()=>location.pathname.match(/^\/games\/([\w-]+)/)?.[1];
  const watcher=setInterval(()=>{if(!chrome.runtime?.id)clearInterval(watcher);else watch();},1000);
  function watch(){if(gameOf()&&!document.getElementById('pokernow-atlas'))boot();}
  watch();
  function boot(){
  const A=PokerAtlas,U=AtlasUI,game=gameOf();
  const {esc,num,pct,icon}=U;
  const storageKey=`atlas:table:${game}`,prefsKey='atlas:preferences';
  const STREET=['Preflop',null,null,'Flop','Turn','River'];
  const TRAYS={model:'Model details',players:'Players',hands:'Hands',settings:'Settings'};

  const host=document.createElement('div');host.id='pokernow-atlas';
  host.style.cssText='all:initial!important;display:block!important;position:fixed!important;inset:0!important;z-index:95!important;pointer-events:none!important';
  document.documentElement.append(host);
  /* Keep this shadow root OPEN: PokerNow's Mousetrap shortcuts use composedPath()[0] to
   * ignore keys typed into inputs, which only works for open shadow trees. */
  const shadow=host.attachShadow({mode:'open'}),styleEl=document.createElement('style'),atlas=document.createElement('div');
  styleEl.textContent=globalThis.AtlasHudCSS||'';atlas.className='atlas';shadow.append(styleEl,atlas);

  let entries=[],data=A.stats([]),state=null,result=null,resultKey='',pendingKey='',failedKey='',lastFetch=0,lastAttempt=0,fetchError='',busy=false,destroyed=false;
  let archiveStatus=null,recentHands=[],frameSignature='',lastObservation=0,historyLoaded=0;
  let decision=null,decisionKey='',solvingKey='',attemptedKey='',solveTimer,offline=false;
  // The hand as the table shows it, followed from the deal (table-log.js), so advice need not wait for PokerNow's log.
  let tableRecord=null;
  let pendingSince=0,tray=null,sheet=false,selected=null,confirmReset=false,fileMessage='',notice='',noticeTimer=0,announce='',lastHeadline='',wasTurn=false,drag=null,recorderError='',pendingNotice=false;
  const announcedScope=new Set();
  // The Mac helper (native app) unlocks flop solves and bigger trees; checked at start and every minute.
  let helper=null,errorLog=null;
  // Helpers from 1.3.0 keep a connection for the hand and solve the next street ahead (solver-service.js).
  const helperAtLeast=(x,y)=>{const [a=0,b=0]=String(helper?.version||'0').split('.').map(Number);return a>x||a===x&&b>=y;};
  const helperCurrent=()=>helperAtLeast(1,4);
  /* ---------- Your decisions, reviewed between turns ----------
   * After you act (or fold), the card keeps the advice for the decision you just made and says whether your play
   * matched; ← and → (or ‹ ›) step through your earlier decisions this hand and in earlier hands at this table.
   * reviewAt is the decision on screen; -1 follows the newest. A decision you made before Atlas finished is worked
   * out afterwards, one at a time, and never while it is your turn. */
  // reviewFresh: the list was loaded after your last turn ended, so its newest item is the decision you just made.
  let reviewItems=[],reviewAt=-1,reviewHand=null,reviewTimer=0,reviewFresh=false,reviewBusy=false,reviewDwell=0;const reviewAsked=new Set();
  const version=(()=>{try{return chrome.runtime.getManifest().version;}catch{return '';}})();
  // Failures go to Atlas's error log in the background (Settings → Error log). The same message is sent at most
  // once a minute from this tab; the log counts repeats.
  const reported=new Map();
  function report(level,source,message){
    message=String(message||'').slice(0,500);if(!message||!chrome.runtime?.id)return;
    const k=`${level}|${source}|${message}`,now=Date.now();if(now-(reported.get(k)||0)<60000)return;reported.set(k,now);
    try{chrome.runtime.sendMessage({type:'atlas:log',entry:{level,source,message}}).catch(()=>{});}catch{}
  }
  const ownScript=()=>{try{return chrome.runtime.getURL('');}catch{return 'chrome-extension://';}};
  addEventListener('error',e=>{if(String(e.filename||'').startsWith(ownScript()))report('error','script',`${e.message} (${String(e.filename).split('/').pop()}:${e.lineno})`);});
  addEventListener('unhandledrejection',e=>{const r=e.reason;if(String(r?.stack||'').includes(ownScript()))report('error','script',String(r?.message||r));});
  let prefs={open:true,badges:false,iterations:10000,opponents:'auto',minimalVersion:2,betSizes:'33%, 75%, 125%, a',raiseSizes:'2.5x, a',oopRange:'',ipRange:'',rake:0,rakeCap:0,theme:'paper',hudStyle:'pokernow',suits:'two',scale:1,placement:'auto',pin:null,uiVersion:7};
  const savePrefs=async()=>{try{await chrome.storage.local.set({[prefsKey]:prefs});}catch{}};
  const darkQuery=matchMedia('(prefers-color-scheme: dark)');
  const theme=()=>prefs.theme==='system'?(darkQuery.matches?'night':'paper'):prefs.theme==='night'?'night':'paper';
  const viewport=()=>({vw:document.documentElement.clientWidth||innerWidth,vh:innerHeight});
  // Narrow, portrait and short viewports (landscape phones, 200% zoom) use the one-line ticker, and so does a
  // wide window whose text is so large that the card would take more than about a third of it.
  const emPx=()=>parseFloat(getComputedStyle(atlas).fontSize)||14;
  const isNarrow=()=>{const {vw,vh}=viewport();return vw<600||vw/vh<.8||vh<520||emPx()*20>vw*.34;};

  /* ---------- Live model ---------- */
  function spotKey(){return state?JSON.stringify([state.handNumber,state.hero?.cards,state.board,state.pot,state.toCall,state.yourTurn,state.hero?.active,state.players.map(p=>[p.id,p.stack,p.bet,p.active]),prefs.oopRange,prefs.ipRange,prefs.betSizes,prefs.raiseSizes,prefs.rake,prefs.rakeCap]):'';}
  function live(){
    const s=state;if(!s)return {phase:'boot',cards:[]};
    const hero=s.hero,key=spotKey(),d=decisionKey===key?decision:null,inHand=s.players.filter(p=>p.active).length;
    const base={hand:s.handNumber,street:STREET[s.board.length]||'',position:hero?.position||'',cards:hero?.cards||[],inHand,postflop:s.board.length>=3,solvable:s.board.length>=4||s.board.length===3&&helper?.threads>=8,paused:s.paused};
    if(offline)return {...base,phase:'offline'};
    if(!s.players.length)return {...base,phase:'boot'};
    if(!hero)return {...base,phase:'spectate'};
    if(hero.folded)return {...base,phase:'folded'};
    if(!hero.active||hero.cards.length!==2)return {...base,phase:'between'};
    if(!s.yourTurn)return {...base,phase:'waiting'};
    // A play already on screen stays there while the same spot is rechecked (the real log arriving, a retry).
    if(solvingKey&&solvingKey===key&&!d?.supported)return {...base,phase:'solving'};
    if(d?.supported){const view=U.strategy(d,s.toCall,s.pot);if(view)return {...base,phase:'ready',view,d};}
    if(d){const info=U.reason(d.reason);return {...base,phase:'blocked',info,auto:d.retryable!==false&&(info.retry||info.tone==='wait')};}
    return {...base,phase:'preparing'};
  }
  function headline(m){
    switch(m.phase){
      case 'ready':return {text:m.view.top.label,freq:U.freq(m.view.top.frequency),rough:m.view.method==='solver'&&!m.view.converged,method:U.METHOD[m.view.method]};
      case 'solving':return {text:'Solving…'};
      case 'blocked':return {text:m.info.title};
      case 'waiting':return {text:'Waiting for your turn'};
      case 'preparing':return {text:'Preparing strategy…'};
      case 'folded':return {text:'You folded'};
      case 'between':return {text:'Waiting for the deal'};
      case 'spectate':return {text:'Watching this table'};
      case 'offline':return {text:'Reload this tab'};
      default:return {text:'Reading the table…'};
    }
  }
  // Spoken form of a headline: a bare percentage would read as confidence, so it says what it is.
  const spoken=h=>h.text+(h.freq?`, chosen ${h.freq} of the time`:'')+(h.rough?', rough guide':'');
  const ctxBits=m=>[m.hand?'#'+m.hand:'',m.street||(m.phase==='between'?'Between hands':''),String(m.position||'').replace(/\s*\/\s*/g,'/')].filter(Boolean);
  const ctxText=m=>ctxBits(m).join(' ');
  function priceText(){const s=state;return s&&s.toCall>0?pct(s.toCall/(s.pot+s.toCall),1):U.NA;}
  function syncInfo(){
    const a=archiveStatus;
    if(recorderError)return {tone:'bad',title:'Not recording',detail:recorderError};
    if(fetchError)return {tone:'warn',title:'PokerNow log unavailable',detail:`${fetchError.replace(/\.$/,'')}. Atlas keeps retrying on its own${archiveStatus?.retryIn?`, next in ${archiveStatus.retryIn} s`:''}.`};
    if(!a)return {tone:'',title:'Connecting to the recorder…',detail:'Hands save on this device first, then back up to your archive.'};
    if(a.error&&a.connected)return {tone:'warn',title:'Cloud backup needs attention',detail:`${String(a.error).replace(/\.$/,'')}. Hands stay saved on this device.`};
    const saved=`${num(a.hands)} ${a.hands===1?'hand':'hands'} on this device`,back=a.backfilling?`, copying ${a.backfilling} earlier ${a.backfilling===1?'hand':'hands'}`:'';
    if(!a.connected)return {tone:a.recording?'rec':'',title:a.recording?'Recording to this device':'Saved on this device',detail:`${saved}${back}. Cloud archive not connected.`};
    // Routine queueing (a hand saved a moment ago) is not a problem; only a queue that stays for a minute is.
    if(a.pending){const stale=pendingSince&&Date.now()-pendingSince>60000;return {tone:stale?'warn':a.recording?'rec':'',title:stale?`${num(a.pending)} ${a.pending===1?'hand':'hands'} waiting to back up`:`Backing up ${num(a.pending)} ${a.pending===1?'hand':'hands'}`,detail:stale?`${saved}${back}. Atlas keeps retrying.`:`${saved}${back}.`};}
    return {tone:a.recording?'rec':'ok',title:a.recording?'Recording this table':'Saved and backed up',detail:`${saved}${back}. Cloud queue is clear.`};
  }
  const statusWord=h=>h.status==='complete'?'Complete':h.status==='interrupted'?'Interrupted':'In progress';

  /* ---------- Markup ---------- */
  function barHTML(m,narrow){
    const bits=ctxBits(m),inner=bits.length?bits.map((b,i)=>i===0&&m.hand?`<b>${esc(b)}</b>`:`<span>${esc(b)}</span>`).join(''):'<span>PokerNow Atlas</span>';
    // On wide windows the context line doubles as the drag handle, so the header needs no grip glyph.
    const ctx=narrow?`<span class="ctx">${inner}</span>`:`<div class="ctx" data-drag tabindex="0" role="group" aria-roledescription="move handle" aria-label="${esc(ctxText(m)||'PokerNow Atlas')}. Move the panel with the arrow keys, or drag" title="Drag to move">${inner}</div>`;
    return `<header class="bar">${ctx}${m.cards.length?`<span class="hole">${U.cardsInline(m.cards)}</span>`:''}${narrow?`<button class="ib" data-act="sheet-close" aria-label="Collapse to one line">${icon('collapse')}</button>`:''}<button class="ib" data-act="minimize" aria-label="Minimize Atlas" title="Minimize (Esc)">${icon('minus')}</button></header>`;
  }
  const reviewShown=m=>['waiting','folded','between'].includes(m.phase)&&reviewFresh&&reviewItems.length>0;
  const currentReview=()=>reviewItems.length?reviewItems[reviewAt>=0?Math.min(reviewAt,reviewItems.length-1):reviewItems.length-1]:null;
  const STREET_NAME={preflop:'Preflop',flop:'Flop',turn:'Turn',river:'River'};
  function reviewHTML(){
    const item=currentReview();if(!item)return '';
    const n=reviewItems.length,i=reviewAt>=0?Math.min(reviewAt,n-1):n-1,a=item.analysis,view=a?.supported?U.strategy(a,item.toCall,item.pot):null,v=U.verdictOf(item);
    const where=`#${item.number} ${STREET_NAME[item.street]||''}${item.toCall>0?`, facing ${num(item.toCall)}`:''}`;
    const nav=`<div class="rnav"><button class="ib" data-act="review-prev" aria-label="Earlier decision" title="Earlier decision (←)" ${i<=0?'disabled':''}>${icon('prev')}</button><span class="rpos"><span>${esc(where)}</span>${item.hole?.length?`<span class="hole">${U.cardsInline(item.hole)}</span>`:''}</span><button class="ib" data-act="review-next" aria-label="Later decision" title="Later decision (→)" ${i>=n-1?'disabled':''}>${icon('next')}</button></div>`;
    let body;
    if(view)body=strategyHTML(view);
    else if(a&&!a.supported)body=`<p class="verdict quiet">No advice for this spot</p><p class="detail">${esc(U.reason(a.reason).detail)}</p>`;
    else body=`<p class="verdict quiet">${reviewAsked.has(item.id)?'Working this spot out…':'Not worked out yet'}</p><p class="detail">You acted before Atlas finished. It works the spot out between turns, from what was known then.</p>`;
    const you=item.did?U.youVsAtlas(item,view,v):'Your action is not in PokerNow’s log yet.';
    // The tone class is prefixed: a bare "mix" would pick up the strategy bar's style and hide the line.
    return `<section class="review" data-key="review" aria-label="Your decision, reviewed">${nav}${body}<p class="you${v?' v-'+v.tone:''}">${esc(you)}</p></section>`;
  }
  // Atlas's decision for a spot: its play, the mix when it mixes, and how it was worked out. The same on your turn
  // and when you step back through earlier decisions.
  // refining: an answer read at the closest size is on screen while the exact one is being solved.
  function strategyHTML(v,refining=false){
    const top=v.top,f=U.freq(top.frequency);
    return `<p class="verdict"><span>${esc(top.label)}</span>${f?`<small>${f}</small>`:''}</p>`+
      (top.potShare&&!v.mixed?`<p class="sub">${pct(top.potShare,0)} pot</p>`:'')+
      (v.mixed?`<div class="mix" role="img" aria-label="Strategy: ${esc(v.shown.map(c=>c.label+' '+(U.freq(c.frequency)||'100%')).join(', '))}">${v.shown.map(c=>`<i class="tone-${c.tone}" style="flex:${c.frequency.toFixed(4)} 1 0"></i>`).join('')}</div><ul class="legend">${v.shown.map(c=>`<li><span class="sw tone-${c.tone}"></span><span class="nm">${esc(c.label)}${c.potShare?`<em>${pct(c.potShare,0)} pot</em>`:''}</span><span class="fq">${U.freq(c.frequency)||'100%'}</span></li>`).join('')}</ul>`:'')+
      (v.method==='chart'?`<p class="detail"><b>Chart.</b> ${esc(v.why)}</p>`:v.method==='simple'?`<p class="detail"><b>Simple.</b> ${esc(v.why)}</p>`:v.method==='multiway'?`<p class="detail"><b>Multiway.</b> ${esc(v.why)}</p>`:
        (v.converged?'<p class="detail"><b>Complex.</b> Solved strategy for this spot.</p>':'<p class="detail warn"><b>Complex.</b> Did not converge. Treat this as a rough guide.</p>')+(v.held?`<p class="detail">${esc(v.held)}</p>`:'')+
        (v.near?`<p class="detail">${esc(v.near)}${refining?' Solving the exact size now.':''}</p>`:''));
  }
  function liveHTML(m){
    const quiet=(title,detail='')=>`<p class="verdict quiet">${esc(title)}</p>${detail?`<p class="detail">${detail}</p>`:''}`;
    const scopeNote=!m.postflop?'Atlas shows its preflop chart when the action reaches you.':m.inHand>2?'Three or more players: Atlas weighs each play against every range when the action reaches you.':!m.solvable?'On the flop Atlas gives its Simple guide; the Mac helper adds full strategies.':'Atlas solves this spot when the action reaches you.';
    let body;
    switch(m.phase){
      case 'ready':body=strategyHTML(m.view,!!m.d?.quick&&!!solvingKey);break;
      case 'solving':body=quiet('Solving…',`Solving on this ${helper?'Mac, up to about 30':'device, up to about 20'} seconds.`)+'<div class="progress" role="progressbar" aria-label="Solving"></div>';break;
      // Nothing here needs a click: a spot waiting for the log, or a solve that failed for a moment, is rechecked on its own.
      case 'blocked':{const i=m.info;body=quiet(i.title,esc(i.detail)+(m.auto?' Atlas rechecks on its own.':''));break;}
      case 'preparing':body=quiet('Preparing strategy…','Reading the public log for this street.');break;
      // Between turns the card reviews your last decision; the table's state is the line above it.
      case 'waiting':body=reviewShown(m)?`<p class="status">Waiting for your turn</p>${reviewHTML()}`:quiet('Waiting for your turn',scopeNote);break;
      case 'folded':body=reviewShown(m)?`<p class="status">You folded. Atlas keeps recording until the hand ends.</p>${reviewHTML()}`:quiet('You folded','Atlas keeps recording until the hand ends.');break;
      case 'between':body=reviewShown(m)?`<p class="status">Waiting for the deal</p>${reviewHTML()}`:quiet('Waiting for the deal',archiveStatus?`${num(archiveStatus.hands)} ${archiveStatus.hands===1?'hand':'hands'} on this device.`:'');break;
      case 'offline':body=quiet('Reload this tab','Atlas was reloaded or updated, so this copy has stopped. Reload the page to reconnect.');break;
      case 'spectate':body=quiet('Watching this table','Public hands are still recorded. Take a seat to get a strategy for your own cards.');break;
      default:body=quiet('Reading the table…','Atlas starts once PokerNow shows the players.');
    }
    const flags=[m.paused?'Game paused.':'',notice].filter(Boolean);
    return `<div class="live">${flags.map(f=>`<p class="notice">${esc(f)}</p>`).join('')}${body}</div>`;
  }
  function mathHTML(m){
    // While a past decision is on screen, its pot and price are shown with it.
    const r=m&&reviewShown(m)?currentReview():null,s=r?{pot:r.pot,toCall:r.toCall}:state,pot=num(s?.pot||0),call=num(s?.toCall||0);
    const dd=t=>`<dd class="${U.longNumber(t)?'long':''}">${t}</dd>`;
    // With nothing to call there is no price to show, so that cell is simply left out.
    if(!(s?.toCall>0))return `<dl class="math"><div><dt>Pot</dt>${dd(pot)}</div><div><dt>To call</dt><dd>Nothing</dd></div></dl>`;
    return `<dl class="math"><div><dt>Pot</dt>${dd(pot)}</div><div><dt>To call</dt>${dd(call)}</div><div title="Share of the final pot a call must win to break even. Ignores rake and later betting."><dt>Break-even</dt>${dd(r?pct(r.toCall/(r.pot+r.toCall),1):priceText())}</div></dl>`;
  }
  function dockHTML(){
    const st=syncInfo(),tabs=[['model','Model'],['players','Players'],['hands','Hands'],['settings','Settings']],flag=['warn','bad'].includes(st.tone);
    // A dot on the Hands tab only when something needs attention; normal recording is shown inside the tray.
    return `<nav class="dock" aria-label="Atlas sections">${tabs.map(([id,label])=>`<button class="tab" data-tray="${id}" aria-expanded="${tray===id}"${tray===id?' aria-controls="atlas-tray"':''}>${label}${id==='hands'&&flag?`<span class="dot ${st.tone}" aria-hidden="true"></span><span class="sr">, ${esc(st.title)}</span>`:''}</button>`).join('')}</nav>`;
  }
  function modelTray(m){
    const r=reviewShown(m)?currentReview():null,view=r?.analysis?.supported?U.strategy(r.analysis,r.toCall,r.pot):null;
    if(view)return `<p class="note">Hand #${r.number}, ${(STREET_NAME[r.street]||'').toLowerCase()}: the decision shown above.</p>`+modelBody({phase:'ready',view,d:r.analysis,cards:r.hole||[],toCall:r.toCall});
    const early=m.phase==='ready'&&m.d?.provisional?'<p class="note">Read from the table; PokerNow’s log has not caught up yet. Atlas checks it again when the log arrives.</p>':'';
    return early+modelBody(m);
  }
  /* ---------- Starting-hand grids ---------- */
  // Which grid the Model tray shows: 'strategy', 'mine' or 'theirs' for a solve, an opponent's id for a model's ranges.
  let gridView='';
  const gridSwitch=(options,current)=>`<div class="seg gview" role="group" aria-label="Grid">${options.map(([v,l])=>`<button data-grid="${esc(v)}" aria-pressed="${v===current}">${esc(l)}</button>`).join('')}</div>`;
  function solverGrids(v,m){
    const g=v.grid;if(!g?.strategy||!g.weights)return '';
    const view=['strategy','mine','theirs'].includes(gridView)?gridView:'strategy',mark=U.gridIndex(m.cards),hero=g.hero??(v.model?.hero==='IP'?1:0);
    const body=view==='strategy'?U.gridKey(g.actions)+U.handGrid({strategy:g.strategy,reach:g.weights[hero],actions:g.actions,mark,label:'Your strategy for every hand in your range, by starting hand'})
      :U.handGrid({weights:g.weights[view==='mine'?hero:1-hero],mark,label:view==='mine'?'Your range at this decision':'Their range at this decision'});
    return `<h4>Every hand</h4>${gridSwitch([['strategy','Your strategy'],['mine','Your range'],['theirs','Their range']],view)}${body}
      <p class="note">${view==='strategy'?'Each hand’s plays side by side; paler hands reach this point less often. Your hand is outlined.':'Darker hands are more of the range at this point, after the actions so far.'}</p>`;
  }
  function chartGrids(v,m){
    const mark=U.gridIndex(m.cards);let html='';
    if(v.grid?.strategy)html+=`<h4>The chart</h4>${U.gridKey(v.grid.actions)}${U.handGrid({strategy:v.grid.strategy,actions:v.grid.actions,mark,label:'The chart’s play for every starting hand'})}`;
    if(v.range?.weights)html+=`<h4>Their range</h4><p class="note">${esc(v.range.label[0].toUpperCase()+v.range.label.slice(1))}.</p>${U.handGrid({weights:v.range.weights,mark,label:'The range your equity was measured against'})}`;
    return html;
  }
  function rangeGrids(list,m){
    const with_=(list||[]).filter(o=>Array.isArray(o.grid));if(!with_.length)return '';
    const pick=with_.find(o=>o.id===gridView)||with_[0];
    return `${with_.length>1?gridSwitch(with_.map(o=>[o.id,o.name]),pick.id):''}${U.handGrid({weights:pick.grid,mark:U.gridIndex(m.cards),label:`${pick.name}’s estimated range, by starting hand`})}
      <p class="note">${esc(pick.name)}: darker hands are more of the range after the actions so far. Your hand is outlined.</p>`;
  }
  function modelBody(m){
    // Charts and the Simple guide explain themselves; only solver output has a strategy table and a tree.
    if(m.phase==='ready'&&m.view.method==='chart'){
      const v=m.view,d=m.d;
      return `<h3>Preflop chart</h3><p class="note">${esc(v.chart)}.</p><p class="note">${esc(v.why)}</p>
        ${Number.isFinite(v.equity)?`<div class="kv"><span>Your equity</span><b>${pct(v.equity,0)}</b></div><div class="kv"><span>Needed to call</span><b>${pct(v.needed,0)}</b></div>`:''}
        <div class="kv"><span>Effective stack</span><b>${num(Math.round(d.depth||0))} big blinds</b></div>
        ${chartGrids(v,m)}
        <p class="note">A starting chart, not a live solve for this table. Atlas never bets for you.</p>`;
    }
    if(m.phase==='ready'&&m.view.method==='simple'){
      const v=m.view,d=m.d;
      return `<h3>Simple guide</h3><p class="note">${esc(v.why)}</p>${v.note?`<p class="note">${esc(v.note)}</p>`:''}
        <div class="kv"><span>Your equity</span><b>${pct(v.equity,0)}</b><small>Against the estimated ranges below, over ${num(d.iterations)} random runouts (give or take ${pct(2*d.standardError,1)}).</small></div>
        ${d.needed>0?`<div class="kv"><span>Needed to call</span><b>${pct(d.needed,0)}</b></div>`:''}
        <h4>Estimated ranges</h4>${(d.opponents||[]).map(o=>`<div class="kv"><span>${esc(o.name)}</span><b>${pct(o.fraction,0)} of hands</b><small>${esc(U.rangeSource(o))}</small></div>`).join('')}
        ${rangeGrids(d.opponents,m)}
        <p class="note">Equity and pot odds, not a solved strategy. Atlas never bets for you.</p>`;
    }
    if(m.phase==='ready'&&m.view.method==='multiway'){
      const d=m.d,plays=d.plays||[],tones=U.gridTones(plays),best=Math.max(...plays.map(x=>x.ev)),pick=m.view.top;
      const name=x=>x.kind==='fold'?'Fold':x.kind==='check'?'Check':x.kind==='call'?'Call '+num(m.toCall??state?.toCall??0):x.kind==='allin'?'All-in '+num(x.amount):(x.kind==='raise'?'Raise to ':'Bet ')+num(x.amount);
      return `<h3>Multiway model</h3><p class="note">${esc(d.why)}</p>
        <ul class="strat"><li class="head"><span></span><span>Play</span><span class="fq" title="Chips won on average from here, against the ranges below">Avg. chips</span><span class="ev" title="The simulation's margin (one standard error)">±</span></li>${plays.map((x,j)=>`<li${x.kind===pick.kind&&(x.amount===pick.amount||!['bet','raise','allin'].includes(x.kind))?' class="pick"':''}><span class="sw tone-${tones[j]}"></span><span class="nm">${esc(name(x))}</span><span class="fq">${U.signed(Math.round(x.ev))}</span><span class="ev">${num(Math.round(x.se*10)/10)}</span></li>`).join('')}</ul>
        <p class="note">Average chips won from this point over ${num(d.iterations)} simulated deals. Facing a bet, the players who must answer fold together only as often as it needs to break even, each folding the weakest part of their range; then the hand goes to showdown. Later bets, raises by others and side pots are left out.</p>
        <div class="kv"><span>Your equity</span><b>${pct(d.equity,0)}</b><small>Against all ${num((d.opponents||[]).length)} ranges together.</small></div>
        <h4>Estimated ranges</h4>${(d.opponents||[]).map(o=>`<div class="kv"><span>${esc(o.name)}</span><b>${pct(o.fraction,0)} of hands</b><small>${esc(U.rangeSource(o))}</small></div>`).join('')}
        ${rangeGrids(d.opponents,m)}
        <p class="note">A model with stated assumptions, not a solved strategy. Atlas never bets for you.</p>`;
    }
    if(m.phase==='ready'){
      const v=m.view,r=m.d.model,rootPot=r.rootPot||state?.pot||0,gap=Number.isFinite(v.gapPercent)?`${v.gapPercent.toFixed(2)}% of the pot`:'Not reported';
      return `<h3>Strategy</h3><ul class="strat"><li class="head"><span></span><span>Line</span><span class="fq">Frequency</span><span class="ev" title="Expected chips compared with the highest-EV line. Differences inside the convergence gap show as about 0.">ΔEV</span></li>${v.choices.map(c=>`<li><span class="sw tone-${c.tone}"></span><span class="nm">${esc(c.label)}</span><span class="fq">${U.share(c.frequency)}</span><span class="ev">${U.evText(c,v,rootPot)}</span></li>`).join('')}</ul>
        <p class="note">${v.converged?'Converged after':'Stopped after'} ${num(v.iterations)} iterations, with a gap of ${gap}.</p>
        ${solverGrids(v,m)}
        <details class="more" data-detail="assumptions"><summary>${icon('next')}Assumptions</summary>
        <h4>Estimated ranges</h4>${r.ranges.map(x=>`<div class="kv"><span>${esc(x.name)}, ${esc(x.position)}</span><b>${x.source==='Manual'?'Manual':pct(x.fraction,0)+' of hands'}</b><small>${esc(U.rangeSource(x))}${x.combos?`. ${num(x.combos)} combos.`:''}</small></div>`).join('')}
        <h4>Betting tree</h4><div class="kv"><span>Bet sizes</span><b>${esc(U.sizes(r.betSizes))}</b></div><div class="kv"><span>Raise sizes</span><b>${esc(U.sizes(r.raiseSizes))}</b></div><div class="kv"><span>Rake</span><b>${num(r.rake*100)}%, cap ${num(r.rakeCap)}</b></div><div class="kv"><span>Pot at street start</span><b>${num(r.rootPot)}</b></div><div class="kv"><span>Effective stack</span><b>${num(r.effectiveStack)}</b></div>
        <h4>Convergence</h4><div class="kv"><span>Exploitability gap</span><b>${gap}</b><small>Target 0.5% of the pot. It measures convergence inside the model, not whether the ranges are right.</small></div><div class="kv"><span>Solved on</span><b>${/Mac helper/.test(m.d.engine||'')?esc(m.d.engine.slice(m.d.engine.indexOf('Mac helper'))):'This browser, one core'}</b></div><div class="kv"><span>Solve time</span><b>${((v.elapsedMs||0)/1000).toFixed(1)} s</b></div><div class="kv"><span>Tree memory</span><b>${((v.memory||0)/1048576).toFixed(1)} MB</b></div>
        <p class="note">An approximate equilibrium for these estimated ranges and bet tree, not a guaranteed best play. Atlas never bets for you.</p></details>`;
    }
    // The card above already names this spot's limit, so the tray only says what Atlas can solve.
    return `<h3>How Atlas advises</h3><p class="note"><b>Chart</b> preflop: opening, 3-bet and 4-bet ranges by seat, and a computed shove-or-fold chart at 15 big blinds or less.</p>
      <p class="note"><b>Complex</b> when two players are left after the flop: a solved strategy for the hand as the table shows it, checked against PokerNow’s log when it arrives. The flop needs the Mac helper; the turn and river also solve in the browser.</p>
      <p class="note"><b>Multiway</b> with three or more players: the expected value of each play against every opponent’s estimated range. <b>Simple</b> compares your equity with the price where nothing else can run.</p>
      <p class="note">Ranges start from each player’s seat and actions on the preflop charts, then adjust to how they have played at this table. Atlas never bets for you.</p>`;
  }
  function playerDetail(st){
    const n=U.sampleNote(st?.hands||0),shown=new Set(['vpip','pfr','threeBet']);
    return `<div class="pdetail"><p class="sample ${n.tone==='thin'?'thin':''}">${esc(n.text)}</p><dl class="mgrid">${Object.keys(A.definitions).filter(k=>!shown.has(k)).map(k=>{const v=U.metricView(A,st,k);return `<div title="${esc(v.definition)}"><dt>${esc(v.label)}</dt><dd>${v.value}<small>${esc(v.sample)}</small></dd></div>`;}).join('')}<div><dt>Net chips</dt><dd class="${(st?.net||0)<0?'net-neg':(st?.net||0)>0?'net-pos':''}">${U.signed(st?.net||0)}</dd></div></dl></div>`;
  }
  function playersTray(){
    const roster=state.players.map(p=>({live:p,st:data.players.find(q=>q.id===p.id),id:p.id,name:p.name}));
    const gone=data.players.filter(p=>!state.players.some(q=>q.id===p.id)).map(p=>({st:p,id:p.id,name:p.name}));
    if(!roster.length&&!gone.length)return `<p class="note">Players appear when they take a seat. Stats come from completed hands in PokerNow’s public log.</p>`;
    const row=x=>{const open=selected===x.id,v=k=>U.metricView(A,x.st,k).value,seat=x.live?(x.live.hero?'You':x.live.position||'Seat '+x.live.seat):'Left',n=x.st?.hands||0;
      // A player's own hand count only shows when it differs from the table's.
      return `<div class="pitem${open?' open':''}"><button class="prow" data-player="${esc(x.id)}" aria-expanded="${open}"><span class="seat">${esc(seat)}</span><span class="nm">${esc(x.name)}</span><span class="hands">${n!==data.hands?`${num(n)} ${n===1?'hand':'hands'}`:''}</span><span class="stats"><span>VPIP <b>${v('vpip')}</b></span><span>PFR <b>${v('pfr')}</b></span><span>3-bet <b>${v('threeBet')}</b></span>${x.live?`<span>${num(x.live.stack)} chips</span>`:''}</span></button>${open?playerDetail(x.st):''}</div>`;};
    return `<h3><span>At this table</span><span>${num(data.hands)} ${data.hands===1?'hand':'hands'} logged</span></h3><div class="plist">${roster.map(row).join('')}</div>${gone.length?`<h3>Left the table</h3><div class="plist">${gone.map(row).join('')}</div>`:''}
      <div class="row-actions"><button class="btn" data-act="export">Export player stats (CSV)</button></div>
      <p class="note">Completed hands only. Select a player for every measure.</p>`;
  }
  function handsTray(){
    const st=syncInfo(),showNet=prefs.reviewShield===false;
    // Results stay hidden here too while the journal's Hide results is on.
    return `<div class="status"><span class="dot ${st.tone}"></span><b>${esc(st.title)}</b><span class="detail">${esc(st.detail)}</span></div>
      <div class="row-actions"><button class="btn primary" data-act="review">Open journal</button></div>
      <h3>Recent hands</h3>
      ${recentHands.length?`<div class="hlist">${recentHands.map(h=>`<button class="hrow" data-hand="${esc(h.key)}"><span class="num">#${h.number}</span><span class="cs">${h.heroCards?.length?U.cardsInline(h.heroCards):'<span class="none">No cards</span>'}</span><span class="netv ${h.net<0?'net-neg':h.net>0?'net-pos':''}">${showNet&&h.status==='complete'&&Number.isFinite(h.net)?U.signed(h.net):''}</span><span class="meta"><span>${U.timeOnly(h.startedAt)}</span>${h.status!=='complete'?`<span>${statusWord(h)}</span>`:''}${h.review?.starred?'<span>Starred</span>':''}<span class="sr">, open in the journal</span></span></button>`).join('')}</div>`:`<p class="note">Your next hand starts the record. Cards, public actions, the board and captured decisions stay available after this tab closes.</p>`}`;
  }
  // The last day of Atlas's error log, so a problem at the table can be looked at afterwards.
  function errorRow(){
    const list=errorLog?.entries||[],day=list.filter(e=>Date.now()-e.lastAt<864e5),count=level=>day.filter(e=>e.level===level).reduce((n,e)=>n+e.count,0),errors=count('error'),warns=count('warn'),last=list.at(-1);
    const title=!errorLog?'Checking…':!errors&&!warns?'No errors in the last day':[errors?`${num(errors)} ${errors===1?'error':'errors'}`:'',warns?`${num(warns)} ${warns===1?'warning':'warnings'}`:''].filter(Boolean).join(', ')+' in the last day';
    const where=errorLog?.helperFile?' Also written to ~/Library/Logs/Atlas Helper/atlas.log on this Mac.':'';
    return `<div class="kv"><span>Error log</span><b>${esc(title)}</b><small>${last?`Latest ${U.timeOnly(last.lastAt)}: ${esc(last.message)}.`:'Atlas logs every failure here, with no cards in it.'}${where}</small></div>
      <div class="links"><button class="textbtn" data-act="errors-export" ${list.length?'':'disabled'}>Export error log (JSON)</button><button class="textbtn" data-act="errors-clear" ${list.length?'':'disabled'}>Clear error log</button></div>`;
  }
  async function loadErrors(){try{const r=await chrome.runtime.sendMessage({type:'atlas:errors'});if(r?.ok){errorLog=r.result;render();}}catch{}}
  function settingsTray(){
    const current=name=>name==='look'?(prefs.hudStyle==='atlas'?prefs.theme:'pokernow'):prefs[name];
    const seg=(name,label,options)=>`<div class="seg" role="group" aria-label="${label}">${options.map(([v,l])=>`<button data-pref="${name}" data-value="${v}" aria-pressed="${String(current(name))===String(v)}">${l}</button>`).join('')}</div>`;
    const opt=(name,value,label)=>`<option value="${value}" ${String(prefs[name])===String(value)?'selected':''}>${label}</option>`;
    return `<h3>Solver model</h3>
      <div class="field"><label for="a-oop">Out-of-position range</label><textarea id="a-oop" data-setting="oopRange" rows="1" spellcheck="false" placeholder="Estimated from earlier hands">${esc(prefs.oopRange)}</textarea></div>
      <div class="field"><label for="a-ip">In-position range</label><textarea id="a-ip" data-setting="ipRange" rows="1" spellcheck="false" placeholder="Estimated from earlier hands">${esc(prefs.ipRange)}</textarea><small>Standard notation such as AA,KK,AKs,T9s.</small></div>
      <div class="pair"><div class="field"><label for="a-bet">Bet sizes</label><input id="a-bet" type="text" data-setting="betSizes" value="${esc(prefs.betSizes)}" spellcheck="false" autocomplete="off"></div><div class="field"><label for="a-raise">Raise sizes</label><input id="a-raise" type="text" data-setting="raiseSizes" value="${esc(prefs.raiseSizes)}" spellcheck="false" autocomplete="off"></div></div>
      <div class="pair"><div class="field"><label for="a-rake">Rake %</label><input id="a-rake" type="number" min="0" max="20" step="0.5" data-setting="rake" value="${esc(prefs.rake)}"></div><div class="field"><label for="a-cap">Rake cap</label><input id="a-cap" type="number" min="0" step="1" data-setting="rakeCap" value="${esc(prefs.rakeCap)}"></div></div>
      <p class="note">Bets like 33%, 75% or a for all-in. Raises like 2.5x. More sizes mean slower solves.</p>
      <div class="kv"><span>Mac helper</span><b>${helper?(helperCurrent()?'Connected':'Update available'):helperProblem?'Needs attention':'Not installed'}</b><small>${helper?`Version ${esc(String(helper.version||'?'))}, ${num(helper.threads)} threads, up to ${num(helper.memoryGb)} GB.${helper.threads>=8?' Flop strategies and four bet sizes on the turn.':' Four bet sizes on the river; the flop uses the Simple guide.'} ${helperCurrent()?'Chrome starts it when you play; it keeps the street it solved, so a later decision on it comes at once, and starts the next street while the other player decides. It closes a minute after the last solve.':'Run helper/install.sh from this version of Atlas to update it: it then keeps the street it solved and starts the next one while the other player decides.'}`:esc(helperProblem||'Optional. It adds flop strategies and faster solves; see helper/install.sh.')}</small></div>
      <div class="kv"><span>Atlas</span><b>Version ${esc(version)}</b><small>This tab runs this version. After pressing Reload in chrome://extensions, reload the PokerNow tab to update it.</small></div>
      ${errorRow()}
      <h3>Display</h3>
      <div class="field"><span class="lbl">Look</span>${seg('look','Look',[['pokernow','PokerNow'],['paper','Paper'],['night','Night'],['system','System']])}<small>PokerNow matches the table. Paper, Night and System are the journal’s themes.</small></div>
      <div class="field"><span class="lbl">Suits</span>${seg('suits','Suits',[['two','Two-colour'],['four','Four-colour']])}</div>
      <div class="field"><span class="lbl">Text size</span>${seg('scale','Text size',[[.92,'S'],[1,'M'],[1.12,'L'],[1.25,'XL']])}</div>
      <div class="field"><span class="lbl">Placement</span>${seg('placement','Placement',[['auto','Auto'],['pinned','Pinned']])}<small>${prefs.placement==='pinned'?'Drag the header, or use its arrow keys, to move. It never covers PokerNow’s betting buttons. Auto returns it to the Atlas button.':'Auto grows the card out of the Atlas button at every table size. It never covers PokerNow’s controls, the board, your cards or the betting buttons. Drag the header to pin.'}</small></div>
      <label class="toggle"><span>Seat tags<small>VPIP and PFR under each opponent on wide windows.</small></span><input type="checkbox" data-setting="badges" ${prefs.badges?'checked':''}></label>
      <details class="more" data-detail="equity"><summary>${icon('next')}Recorded equity</summary><p class="note">Captured decisions store equity against random hands for later review. It is never used as advice.</p><div class="pair"><div class="field"><label for="a-iter">Simulations</label><select id="a-iter" data-setting="iterations">${[5000,10000,20000].map(n=>opt('iterations',n,num(n))).join('')}</select></div><div class="field"><label for="a-opp">Opponents</label><select id="a-opp" data-setting="opponents">${opt('opponents','auto','Auto')}${Array.from({length:9},(_,i)=>opt('opponents',i+1,String(i+1))).join('')}</select></div></div></details>
      <h3>Table data</h3><p class="note">${data.firstHand?`Live stats cover hands ${data.firstHand} to ${data.lastHand}. `:''}${num(entries.length)} public log entries are cached for this table. Saved hands are never cleared here.</p>
      <div class="links"><button class="textbtn" data-act="json">Export public log (JSON)</button><button class="textbtn" data-act="import">Import a PokerNow log (CSV or JSON)</button><input type="file" id="a-file" accept=".csv,.json" hidden><button class="textbtn danger" data-act="clear">${confirmReset?'Press again to reset live stats':'Reset live stats cache'}</button></div>
      <p class="msg" role="status">${esc(fileMessage)}</p>
      <details class="more" data-detail="glossary"><summary>${icon('next')}Stat definitions</summary><dl class="glossary">${Object.values(A.definitions).map(([n,d])=>`<dt>${esc(n)}</dt><dd>${esc(d)}</dd>`).join('')}</dl></details>`;
  }
  function trayHTML(m){return tray==='model'?modelTray(m):tray==='players'?playersTray():tray==='hands'?handsTray():settingsTray();}
  function panelHTML(m,narrow){
    // On narrow screens the open sheet can sit over PokerNow's board, so echo the board here.
    const board=narrow&&state?.board?.length?`<p class="boardline"><span class="lbl">Board</span><span>${U.cardsInline(state.board)}</span></p>`:'';
    // Header and dock stay pinned; everything between scrolls if the space is short, so no control is ever clipped.
    return `<section class="panel" data-key="panel"${tray?' data-tray':''} role="region" aria-label="PokerNow Atlas">${barHTML(m,narrow)}<div class="body">${board}${liveHTML(m)}${offline?'':mathHTML(m)}${tray?`<div class="tray" id="atlas-tray" role="region" aria-label="${TRAYS[tray]}" data-key="tray-${tray}">${trayHTML(m)}</div>`:''}</div>${dockHTML()}</section>`;
  }
  function tickerHTML(m){
    const h=headline(m),s=state;
    const sub=(notice?`<span>${esc(notice)}</span>`:'')+(h.method&&!h.rough?`<span>${esc(h.method)}</span>`:'')+(h.rough?'<span class="rough">Rough guide</span>':'')+(s?.hero?.active?`<span>Pot <b>${num(s.pot)}</b></span>${s.toCall>0?`<span>To call <b>${num(s.toCall)}</b></span><span>Break-even <b>${priceText()}</b></span>`:'<span>Nothing to call</span>'}`:`<span>${esc(ctxText(m)||'PokerNow Atlas')}</span>`);
    return `<div class="ticker" data-key="ticker" role="region" aria-label="PokerNow Atlas"><button class="tk-open" data-act="sheet" aria-expanded="false" aria-label="Expand Atlas: ${esc(spoken(h))}"><span class="tk-text"><span class="tk-verdict">${esc(h.text)}${h.freq?`<small>${h.freq}</small>`:''}</span><span class="tk-sub">${sub}</span></span>${m.cards.length?`<span class="hole">${U.cardsInline(m.cards)}</span>`:''}</button><button class="ib" data-act="minimize" aria-label="Minimize Atlas">${icon('minus')}</button></div>`;
  }
  /* Atlas's button at the foot of PokerNow's control column. While Atlas is minimised it shows the current play
   * beside it, the way PokerNow shows its own button tips. */
  function launchHTML(m){
    const h=headline(m),open=!!prefs.open,show=!open&&(m.phase==='ready'||m.phase==='offline');
    const small=m.phase==='ready'?[h.freq,h.rough?'rough':''].filter(Boolean).join(', '):'';
    return `<div class="launch" data-key="launch"><button class="lb" data-act="toggle" aria-expanded="${open}" aria-label="Atlas${show?': '+esc(spoken(h)):''}">${icon('globe')}</button>${show?`<span class="lread" aria-hidden="true">${esc(h.text)}${small?`<small>${esc(small)}</small>`:''}</span>`:'<span class="ltip" aria-hidden="true">Atlas</span>'}</div>`;
  }
  function pillHTML(m){
    const h=headline(m),ready=m.phase==='ready';
    const small=ready?[h.freq,h.rough?'rough':''].filter(Boolean).join(', '):'';
    return `<button class="pill" data-key="pill" data-act="expand" aria-label="Open Atlas${ready?': '+esc(spoken(h)):''}"><span>${ready?esc(h.text):'Atlas'}</span>${small?`<small>${small}</small>`:''}</button>`;
  }
  function tagsHTML(){
    if(!prefs.badges||!prefs.open||isNarrow()||!state)return '';
    // Tags label opponents only, and show the sample when it is too small to trust.
    const tags=state.players.filter(p=>!p.hero).map(p=>{const st=data.players.find(q=>q.id===p.id),r=p.el?.querySelector('.table-player-infos-ctn')?.getBoundingClientRect();if(!r||!r.width)return '';
      const vpip=U.metricView(A,st,'vpip').value,pfr=U.metricView(A,st,'pfr').value,n=st?.hands||0,count=`${n} ${n===1?'hand':'hands'}`;
      return `<button class="tag" data-player="${esc(p.id)}" style="left:${Math.round(r.left+r.width/2)}px;top:${Math.round(Math.min(innerHeight-30,r.bottom+3))}px" title="${count}" aria-label="${esc(p.name)}: VPIP ${vpip}, PFR ${pfr}, ${count}">VPIP <b>${vpip}</b> PFR <b>${pfr}</b>${n<20?`<span>${count}</span>`:''}</button>`;}).join('');
    return `<div class="tags" data-key="tags">${tags}</div>`;
  }

  /* ---------- Render + placement ---------- */
  function render(){
    if(!state||destroyed)return;
    if(archiveStatus?.pending>0){if(!pendingSince)pendingSince=Date.now();}else pendingSince=0;
    atlas.dataset.theme=prefs.hudStyle==='atlas'?theme():'pokernow';atlas.dataset.suits=prefs.suits==='four'?'four':'two';
    atlas.style.setProperty('--scale',String(Number(prefs.scale)||1));
    const narrow=isNarrow(),m=live();
    if(!narrow)sheet=false;
    autoClear(m);
    const h=headline(m),said=spoken(h);
    // Announce strategies, limits and errors. Log catch-up and "Solving" are transient, and a scope
    // message such as "No preflop strategy" is spoken once per session rather than every hand.
    if(said!==lastHeadline||pendingNotice){
      lastHeadline=said;
      const scope=m.phase==='blocked'&&m.info.tone==='scope',speak=m.phase==='ready'||m.phase==='blocked'&&m.info.tone!=='wait'&&(!scope||!announcedScope.has(m.info.title));
      if(scope)announcedScope.add(m.info.title);
      // Clearing the region between strategies makes a repeat of the same strategy a real change, so it is spoken again.
      if(speak)announce=`Atlas: ${pendingNotice&&notice?said.replace(/[.…]+$/,'')+'. '+notice:said}`;
      else announce=pendingNotice&&notice?`Atlas: ${notice}`:'';
      pendingNotice=false;
    }
    atlas.dataset.layout=narrow?'narrow':'wide';
    const launcher=hasColumn()?launchHTML(m):'';
    const surface=!prefs.open?(launcher?'':pillHTML(m)):narrow&&!sheet?tickerHTML(m):panelHTML(m,narrow);
    // The launcher comes first, so Tab moves from it into the open card.
    U.morph(atlas,launcher+surface+tagsHTML()+`<p class="sr" data-key="sr" role="status" aria-live="polite">${esc(announce)}</p>`);
    place();
  }
  /* When your turn starts, fold the tray away if it covers the board, your seat or the buttons. */
  function autoClear(m){
    const turn=m.phase!=='waiting'&&!!state?.yourTurn;
    if(turn&&!wasTurn&&(tray||sheet)){
      const panel=atlas.querySelector('.panel'),active=shadow.activeElement;
      if(panel&&!(active&&/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))){
        const r=panel.getBoundingClientRect(),box={x:r.left,y:r.top,w:r.width,h:r.height};
        // Real cover only: zones carry a 6px margin, a docked card meets PokerNow's column edge to edge, and it covers Atlas's own button by design.
        if(zones().some(z=>z.weight>=9&&z.selector!=='atlas-launch'&&overlap(box,{x:z.x+8,y:z.y+8,w:z.w-16,h:z.h-16})>0)){
          const hadFocus=!!active&&panel.contains(active);
          tray=null;sheet=false;flash('Closed so the table stays clear for your turn.');pendingNotice=true;
          if(hadFocus)focusSoon(isNarrow()?'.tk-open':'.tab');
        }
      }
    }
    if(wasTurn&&!turn){reviewAt=-1;reviewFresh=false;reviewSoon(900);}
    if(state?.handNumber&&state.handNumber!==reviewHand){reviewHand=state.handNumber;reviewSoon(1200);}
    wasTurn=turn;
  }
  async function loadReview(){
    try{
      const r=await chrome.runtime.sendMessage({type:'atlas:decisions'});if(!r?.ok)return;
      // A reload brings fresh copies of every decision: answers already received are carried over by id.
      const shown=reviewAt>=0?reviewItems[reviewAt]?.id:null,known=new Map(reviewItems.filter(i=>i.analysis).map(i=>[i.id,i.analysis]));
      reviewItems=(Array.isArray(r.result.decisions)?r.result.decisions:[]).map(i=>i.analysis||!known.has(i.id)?i:{...i,analysis:known.get(i.id)});
      reviewAt=shown?reviewItems.findIndex(i=>i.id===shown):-1;reviewFresh=true;
      render();checkReviewSoon();
    }catch(error){if(!/context invalidated/i.test(String(error?.message)))report('warn','review',String(error?.message||error));}
  }
  const reviewSoon=(ms=700)=>{clearTimeout(reviewTimer);reviewTimer=setTimeout(()=>{if(!destroyed)loadReview();},ms);};
  /* The decision on screen is worked out once you stop on it, one at a time: stepping past decisions queues
   * nothing, and the solver is never busy with a decision you have left when your turn comes. */
  const checkReviewSoon=(ms=500)=>{clearTimeout(reviewDwell);reviewDwell=setTimeout(()=>{if(!destroyed)checkReview();},ms);};
  async function checkReview(){
    const item=currentReview();
    if(!item||item.analysis||state?.yourTurn||reviewAsked.has(item.id)||destroyed||reviewBusy)return;
    reviewBusy=true;reviewAsked.add(item.id);render();let again=300;
    try{
      const r=await chrome.runtime.sendMessage({type:'atlas:decision-review',key:item.key,snapshotIndex:item.index,options:{oopRange:prefs.oopRange,ipRange:prefs.ipRange,betSizes:prefs.betSizes,raiseSizes:prefs.raiseSizes,rake:prefs.rake,rakeCap:prefs.rakeCap}});
      const result=r?.ok?r.result:{supported:false,reason:r?.error||'No answer'};
      // Your live spot had the solver: this one is checked again in a moment.
      if(!result.supported&&/^Waiting/.test(result.reason||'')){reviewAsked.delete(item.id);again=4000;}
      // The list may have been reloaded meanwhile: the answer goes to this decision in the current list too.
      else{item.analysis=result;for(const i of reviewItems)if(i.id===item.id)i.analysis=result;}
    }catch{reviewAsked.delete(item.id);again=5000;}
    // Then whichever decision is on screen now.
    finally{reviewBusy=false;render();checkReviewSoon(again);}
  }
  function stepReview(d){
    const n=reviewItems.length;if(!n)return false;
    const i=(reviewAt>=0?Math.min(reviewAt,n-1):n-1)+d;if(i<0||i>=n)return false;
    reviewAt=i>=n-1?-1:i;
    const item=currentReview(),v=U.verdictOf(item);
    announce=`Hand ${item.number}, ${item.street}${item.did?`: you ${U.didLabel(item.did,item.toCall)}`:''}${v?`, ${v.tone==='same'?'the same as Atlas':v.tone==='mix'?'part of Atlas’s mix':'Atlas would play differently'}`:''}.`;
    render();checkReviewSoon();return true;
  }
  function flash(text){notice=text;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{notice='';render();},6000);}
  /* PokerNow's own control column: sound, and for the owner pause and stop. Atlas's button joins its foot and
   * copies the look of PokerNow's buttons from their computed styles, so it follows any PokerNow theme. */
  // After a failed measurement the floating pill stands in for a few seconds, so render and place never loop.
  let columnMiss=0;
  const hasColumn=()=>{if(Date.now()-columnMiss<3000)return false;const b=document.querySelector('.top-right-buttons button');return !!b&&b.getClientRects().length>0;};
  function pnColumn(){
    const col=document.querySelector('.top-right-buttons'),btn=col?.querySelector('button');if(!btn)return null;
    const items=[...col.children].filter(e=>{const r=e.getBoundingClientRect();return r.width>4&&r.height>4;});if(!items.length)return null;
    const b=btn.getBoundingClientRect(),first=items[0].getBoundingClientRect(),last=items.at(-1).getBoundingClientRect();
    const cs=getComputedStyle(col),row=cs.display.includes('flex')&&!cs.flexDirection.startsWith('column');
    // Portrait PokerNow scales the column down; k carries that scale into borders, corners and spacing.
    const k=b.width/(btn.offsetWidth||b.width)||1,bs=getComputedStyle(btn),is=getComputedStyle(items[0]);
    const gap=(parseFloat(row?is.marginRight:is.marginBottom)||1.5)*k,w=Math.max(24,b.width),h=Math.max(24,b.height);
    return {row,w,h,x:row?first.left-gap-w:b.left,y:row?b.top:last.bottom+gap,
      look:{bc:bs.borderTopColor,bw:parseFloat(bs.borderTopWidth)*k,bbw:parseFloat(bs.borderBottomWidth)*k,r:parseFloat(bs.borderTopLeftRadius)*k,fg:bs.color,bg:bs.backgroundColor}};
  }
  function placeLauncher(c){
    placed.col=c;if(!c)return;
    const set=(k,v)=>atlas.style.setProperty(k,v);
    set('--lx',Math.round(c.x)+'px');set('--ly',Math.round(c.y)+'px');set('--lw',Math.round(c.w)+'px');set('--lh',Math.round(c.h)+'px');
    set('--pn-bc',c.look.bc);set('--pn-bg',c.look.bg);set('--pn-fg',c.look.fg);
    set('--pn-bw',c.look.bw.toFixed(2)+'px');set('--pn-bbw',c.look.bbw.toFixed(2)+'px');set('--pn-r',c.look.r.toFixed(2)+'px');
    atlas.dataset.col=c.row?'row':'column';
  }
  // PokerNow's control columns (top left and top right) and Atlas's own button are never covered.
  const ZONES=[['.game-decisions-ctn',12],['.raise-controller-form',12],['.you-player',12],['.table-cards',9],['.top-right-buttons',9],['.table-pot-size',5],['.game-infos',5],['.table-player:not(.you-player):not(.table-player-seat)',5],['.table-player-seat',1],['.top-buttons',9],['.aux-chat-bottom-buttons-ctn',2],['.chat-container',1]];
  // PokerNow floats "Your turn" and the extra-time button above its betting buttons, outside their box, so the betting
  // area is everything shown inside it. With the raise panel open the label rises by the panel's extra height; it is
  // left out then, so the card does not move while you size a bet.
  const BET_PARTS='.action-buttons,.action-signal,.suspended-action,.raise-controller-form,button';
  const visible=n=>!n.checkVisibility||n.checkVisibility({opacityProperty:true,visibilityProperty:true,checkOpacity:true,checkVisibilityCSS:true});
  function betBox(el){
    const raising=!!el.querySelector('.raise-controller-form');let a=null;
    for(const n of [el,...el.querySelectorAll(BET_PARTS)]){
      if(raising&&n.closest('.action-signal'))continue;
      const r=n.getBoundingClientRect();if(r.width<4||r.height<4||!visible(n))continue;
      a=a?{left:Math.min(a.left,r.left),top:Math.min(a.top,r.top),right:Math.max(a.right,r.right),bottom:Math.max(a.bottom,r.bottom)}:{left:r.left,top:r.top,right:r.right,bottom:r.bottom};
    }
    return a?{...a,width:a.right-a.left,height:a.bottom-a.top}:{left:0,top:0,right:0,bottom:0,width:0,height:0};
  }
  /* Before your first turn at a window size, the betting area is estimated from where PokerNow anchors it: its empty
   * container marks the bottom-right corner, and the buttons, "Your turn" and extra time take about 24 by 7.7 of
   * PokerNow's rem. Without that container, a share of the window stands in. */
  function betGuess(vw,vh){
    const r=document.querySelector('.game-decisions-ctn')?.getBoundingClientRect(),rem=parseFloat(getComputedStyle(document.documentElement).fontSize)||16;
    if(vw/vh>=.8&&r&&r.right>vw/2&&r.right<=vw+1&&r.bottom>vh/2&&r.bottom<=vh+1)return {x:r.right-24*rem-6,y:r.bottom-7.7*rem-6,w:24*rem+12,h:7.7*rem+12,weight:10,selector:'guess'};
    return vw/vh<.8?{x:0,y:vh*.84,w:vw,h:vh*.16,weight:10,selector:'guess'}:{x:vw*.55,y:vh*.8,w:vw*.45,h:vh*.2,weight:10,selector:'guess'};
  }
  let actionMemo=null;
  function zones(){
    const {vw,vh}=viewport(),list=[];
    for(const [selector,weight] of ZONES)for(const el of document.querySelectorAll(selector)){
      const r=selector==='.game-decisions-ctn'?betBox(el):el.getBoundingClientRect();if(r.width<4||r.height<4||r.bottom<=0||r.right<=0||r.left>=vw||r.top>=vh)continue;
      list.push({x:r.left-6,y:r.top-6,w:r.width+12,h:r.height+12,weight,selector});
    }
    const c=placed.col;if(c&&atlas.querySelector('.launch'))list.push({x:c.x-6,y:c.y-6,w:c.w+12,h:c.h+12,weight:9,selector:'atlas-launch'});
    // Betting controls only render on your turn. Atlas keeps the largest area they have taken at this window size, so
    // it never parks on that spot in the meantime and does not move when they appear.
    const live=list.filter(z=>z.selector==='.game-decisions-ctn'),same=actionMemo?.vw===vw&&actionMemo.vh===vh;
    if(live.length){const all=same?[...live,actionMemo]:live,x=Math.min(...all.map(r=>r.x)),y=Math.min(...all.map(r=>r.y));actionMemo={vw,vh,x,y,w:Math.max(...all.map(r=>r.x+r.w))-x,h:Math.max(...all.map(r=>r.y+r.h))-y};}
    list.push(actionMemo?.vw===vw&&actionMemo.vh===vh?{x:actionMemo.x,y:actionMemo.y,w:actionMemo.w,h:actionMemo.h,weight:12,selector:'memo'}:betGuess(vw,vh));
    return list;
  }
  const BET_ZONES=['.game-decisions-ctn','.raise-controller-form','memo','guess'];
  // The top of PokerNow's betting area across the columns x..x+W, or the window's bottom margin where it does not reach.
  const betFloor=(x,W,list,vh,m)=>list.filter(z=>BET_ZONES.includes(z.selector)&&z.x<x+W&&z.x+z.w>x).reduce((n,z)=>Math.min(n,z.y),vh-m);
  const overlap=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  function pick(cands,list,prefer){
    let best=null;
    cands.forEach((c,i)=>{const score=list.reduce((n,z)=>n+overlap(c,z)*z.weight,0)+i*60+(c.short||0)*c.w;c.score=score;if(!best||score<best.score)best=c;});
    // The previous spot is kept while it scores close to the best, but never when it touches the board, your seat,
    // the buttons or a control and the best spot does not.
    const kept=prefer&&cands.find(c=>c.key===prefer),hard=c=>list.some(z=>z.weight>=9&&overlap(c,z)>0);
    return kept&&kept.score<=best.score*1.25+1500&&(!hard(kept)||hard(best))?kept:best;
  }
  const placed={sig:'',quick:'',at:0,wide:null,narrow:null,tickerH:46,compact:null,col:null,docked:false};
  function place(force=false){
    const el=atlas.querySelector('.panel,.ticker,.pill'),launch=atlas.querySelector('.launch');if((!el&&!launch)||drag)return;
    // Layout size, not the on-screen box: while the card unfolds out of the button it is scaled down, and a placement
    // measured then would fit a smaller card than the one that lands.
    const {vw,vh}=viewport(),W=el?.offsetWidth||0,H=el?.offsetHeight||0;
    const kind=!el?'launch':el.classList.contains('pill')?'pill':el.classList.contains('ticker')?'ticker':'panel';
    const quick=[vw,vh,kind,tray||'',sheet,Math.round(W/8),Math.round(H/32),prefs.placement,JSON.stringify(prefs.pin)].join('|'),now=performance.now();
    // Reading PokerNow's layout forces a reflow, so re-measure at most about once a second
    // unless the viewport, surface or panel size changed.
    if(!force&&quick===placed.quick&&now-placed.at<900&&atlas.hasAttribute('data-placed'))return;
    if(launch){const c=pnColumn();if(!c){columnMiss=Date.now();placed.col=null;requestAnimationFrame(render);return;}placeLauncher(c);}else placed.col=null;
    // Seats count here too: a player sitting down under a docked card moves it.
    const list=zones(),sig=quick+'|'+list.filter(z=>z.weight>=5).map(z=>[z.x,z.y,z.w,z.h].map(n=>Math.round(n/24)).join(',')).join(';');
    placed.quick=quick;placed.at=now;
    if(!force&&sig===placed.sig&&atlas.hasAttribute('data-placed'))return;
    placed.sig=sig;
    if(!el){placed.docked=false;atlas.removeAttribute('data-docked');atlas.setAttribute('data-placed','');return;}
    // A card leaving Atlas's button may still be narrowed for the dock; it lands at its natural width, so that is the width to place.
    const free=kind==='panel'&&placed.docked?Math.max(W,Math.min((tray?24:20)*emPx(),vw-16)):W;
    const pos=kind==='pill'?placePill(W,H,list,vw,vh):isNarrow()?placeNarrow(kind,W,H,list,vw,vh):kind==='panel'&&dock(list,vw,vh)||placeWide(free,H,list,vw,vh);
    placed.docked=!!pos.docked;atlas.toggleAttribute('data-docked',placed.docked);if(pos.docked)atlas.style.setProperty('--dw',pos.w+'px');
    // Pins are stored against the compact card, so pinning or nudging with a tray open never saves the tall column.
    if(kind==='panel'&&!tray&&!isNarrow())placed.compact={x:pos.x,y:pos.top??Math.max(8,vh-pos.bottom-H),w:W,h:H};
    // A docked card keeps its exact x, so its right edge meets the button's even when its width is fractional.
    atlas.style.setProperty('--x',(pos.docked?pos.x:Math.round(pos.x))+'px');
    atlas.style.setProperty('--top',pos.top===undefined?'auto':Math.round(pos.top)+'px');
    atlas.style.setProperty('--bottom',pos.bottom===undefined?'auto':Math.round(pos.bottom)+'px');
    atlas.style.setProperty('--mh',Math.max(160,Math.round(pos.mh))+'px');
    atlas.setAttribute('data-placed','');
  }
  /* Auto: the open card grows out of Atlas's button at every table size. Its top-right corner sits on the button's,
   * so the button reads as expanding into the card. Beside a full table it may cover the end of a seat near the button;
   * it never covers PokerNow's controls above it, the board, your seat or the betting area (anything of weight 9 or
   * more), and taller content scrolls inside the card. */
  function dock(list,vw,vh){
    const c=placed.col,m=8;
    if(!c||prefs.placement==='pinned'&&prefs.pin)return null;
    // Measured from the button as drawn, in whole pixels, so the two corners meet exactly.
    const R=Math.round(c.x)+Math.round(c.w),y=Math.round(c.y),em=emPx();
    // The card starts under PokerNow's column, so only the column's margin would touch it, and it covers Atlas's own button by design.
    const near=z=>z.weight>=9&&z.selector!=='atlas-launch'&&z.selector!=='.top-right-buttons'&&z.x<R&&z.x+z.w>x&&z.y+z.h>y;
    // The card may narrow, down to 18em, so its left edge clears the board beside it.
    let x=R-Math.min((tray?24:20)*em,vw-16);
    const edge=list.filter(z=>near(z)&&z.y<y+200).reduce((n,z)=>Math.max(n,z.x+z.w),x);
    if(edge>x&&edge<=R-18*em)x=edge;
    if(x<m)return null;
    // A card that opened elsewhere (pinned, or no room here) keeps its place when a tray opens instead of jumping over.
    if(tray&&!placed.docked)return null;
    // The room below the button, down to the first of those; about 200px holds the header, the play and the section buttons.
    const mh=list.filter(near).reduce((n,z)=>Math.min(n,z.y),vh-m)-y;
    return mh>=200?{x,top:y,mh,w:R-x,docked:true}:null;
  }
  function placeWide(W,H,list,vw,vh){
    const m=8,clampX=x=>Math.min(Math.max(m,x),Math.max(m,vw-W-m)),clear=r=>list.every(z=>z.weight<9||overlap(r,z)===0);
    if(prefs.placement==='pinned'&&prefs.pin){
      const cw=placed.compact?.w||W,ch=placed.compact?.h||H,x=clampX(prefs.pin.fx*Math.max(0,vw-cw)),y=Math.min(Math.max(m,prefs.pin.fy*(vh-ch)),Math.max(m,vh-H-m));
      // A pinned card never covers PokerNow's betting area: where it would, the card stands on top of it instead.
      const floor=betFloor(x,W,list,vh,m);
      if(!tray)return y+H>floor?{x,bottom:vh-floor,mh:floor-m}:{x,top:y,mh:vh-y-m};
      // A pinned card's tray still never spans the board, your seat or the buttons.
      const span=freeSpan(x,W,list,vh,m);
      return span.h>=260?{x,top:span.y,mh:span.h}:trayColumn(W,list,vw,vh,x+W/2<vw/2?'left':'right');
    }
    if(!tray||!placed.wide){
      // The anchor is chosen for a fixed reference height (the taller of this card and about 19em), so it
      // stays put as the content changes from street to street, and opening a tray does not move it.
      const ref=Math.min(Math.max(placed.compact&&tray?placed.compact.h:H,19*emPx(),200),vh-2*m);
      // Side anchors slide up or down into the nearest gap between the board, seats and buttons: a gap that
      // fits the reference height if there is one, otherwise one that fits the card as it is now.
      // A side without room for the reference height is marked short by the missing height, so the choice between
      // sides does not flip when one street's card is a few lines taller than the last.
      const side=(key,x)=>{x=clampX(x);const want=(vh-ref)/2,short=Math.max(0,ref-room(x,W,list,vh,m)),y=slide(x,W,ref,want,list,vh,m);if(y!==null)return {key,x,y,w:W,h:ref};const y2=slide(x,W,H,want,list,vh,m);return {key,x,y:y2??want,w:W,h:y2===null?ref:H,short};};
      // Bottom spots stand on PokerNow's betting area wherever it reaches their columns.
      const foot=x=>betFloor(clampX(x),W,list,vh,m)-ref;
      const cands=[side('r',vw-W-m),['tr',vw-W-m,m],side('l',m),['tl',m,m],['br',vw-W-m,foot(vw-W-m)],['bl',m,foot(m)],['t',(vw-W)/2,m],['b',(vw-W)/2,vh-ref-m]].map(c=>Array.isArray(c)?{key:c[0],x:clampX(c[1]),y:Math.max(m,c[2]),w:W,h:ref}:{...c,y:Math.max(m,c.y)});
      const prior=placed.wide,best=pick(cands,list,prior?.key);
      // Keep the previous spot only while it is still clear for the card at its current height.
      const tight=r=>list.every(z=>z.weight<9||overlap(r,{x:z.x+6,y:z.y+6,w:z.w-12,h:z.h-12})===0);
      const keep=prior&&prior.key===best.key&&prior.vw===vw&&prior.vh===vh&&tight({x:best.x,y:prior.y,w:W,h:H});
      placed.wide={key:best.key,y:keep?prior.y:best.y,ref:keep?prior.ref:ref,vw,vh};
    }
    const a=placed.wide,x=['l','tl','bl'].includes(a.key)?m:['t','b'].includes(a.key)?clampX((vw-W)/2):vw-W-m;
    if(tray)return trayColumn(W,list,vw,vh,['l','tl','bl'].includes(a.key)?'left':'right');
    if(a.key.startsWith('b')){const b=Math.max(m,vh-(a.y+a.ref));return {x,bottom:b,mh:vh-b-m};}
    const y=Math.min(a.y,Math.max(m,vh-H-m));
    return {x,top:y,mh:vh-y-m};
  }
  /* Nearest y to `want` where a box of height h in column x..x+W clears every table element that matters
   * (seats, pot, board, your seat and the buttons), or null when no gap is tall enough. */
  function slide(x,W,h,want,list,vh,m){
    const blocks=list.filter(z=>z.weight>=5&&z.x<x+W&&z.x+z.w>x).map(z=>[Math.max(m,z.y),Math.min(vh-m,z.y+z.h)]).filter(([a,b])=>b>a).sort((a,b)=>a[0]-b[0]);
    const gaps=[];let cursor=m;
    for(const [a,b] of blocks){if(a-cursor>=h)gaps.push([cursor,a]);cursor=Math.max(cursor,b);}
    if(vh-m-cursor>=h)gaps.push([cursor,vh-m]);
    let best=null,dist=Infinity;
    for(const [a,b] of gaps){const y=Math.min(Math.max(want,a),b-h),d=Math.abs(y-want);if(d<dist){dist=d;best=y;}}
    return best;
  }
  /* The tallest stretch of column x..x+W that clears every table element that matters. */
  function room(x,W,list,vh,m){
    const blocks=list.filter(z=>z.weight>=5&&z.x<x+W&&z.x+z.w>x).map(z=>[Math.max(m,z.y),Math.min(vh-m,z.y+z.h)]).filter(([a,b])=>b>a).sort((a,b)=>a[0]-b[0]);
    let cursor=m,best=0;
    for(const [a,b] of blocks){best=Math.max(best,a-cursor);cursor=Math.max(cursor,b);}
    return Math.max(best,vh-m-cursor);
  }
  /* The open tray becomes a column. It takes the tallest stretch of a side that stays clear
   * of the board, your seat and the betting controls, so they remain visible and clickable. */
  function freeSpan(x,W,list,vh,m){
    const blocks=list.filter(z=>z.weight>=9&&z.x<x+W&&z.x+z.w>x).map(z=>[Math.max(m,z.y),Math.min(vh-m,z.y+z.h)]).filter(([a,b])=>b>a).sort((a,b)=>a[0]-b[0]);
    let cursor=m,best={y:m,h:0};
    for(const [a,b] of blocks){if(a-cursor>best.h)best={y:cursor,h:a-cursor};cursor=Math.max(cursor,b);}
    if(vh-m-cursor>best.h)best={y:cursor,h:vh-m-cursor};
    return best;
  }
  function trayColumn(W,list,vw,vh,preferred){
    const m=8,want=Math.min(560,vh-2*m);
    const options=[{side:'right',x:vw-W-m},{side:'left',x:m}].map(o=>{
      const span=freeSpan(o.x,W,list,vh,m),rect={x:o.x,y:span.y,w:W,h:span.h};
      const cost=list.filter(z=>z.weight<9).reduce((n,z)=>n+overlap(rect,z)*z.weight,0)+Math.max(0,want-span.h)*W*3+(o.side===preferred?0:15000);
      return {...o,span,cost};
    }).sort((a,b)=>a.cost-b.cost);
    const best=options[0];
    if(best.span.h<260)return {x:preferred==='left'?m:vw-W-m,top:m,mh:vh-2*m};
    return {x:best.x,top:best.span.y,mh:best.span.h};
  }
  function placeNarrow(kind,W,H,list,vw,vh){
    const g=6,x=Math.max(g,(vw-W)/2),tops=list.filter(z=>/top-buttons|top-right-buttons/.test(z.selector));
    // Zones already carry a 6px margin, so this sits just clear of PokerNow's controls without touching them.
    const under=tops.length?Math.max(...tops.map(z=>z.y+z.h)):null;
    if(kind==='ticker'){
      placed.tickerH=H;
      // With PokerNow's controls along the top, the bar goes under them rather than above: an expanded sheet then never covers them.
      const cands=[under!==null&&under<vh*.3?{key:'under',x,y:under}:{key:'top',x,y:g},{key:'bottom',x,y:vh-H-g}].map(c=>({...c,w:W,h:H}));
      const best=pick(cands,list,placed.narrow?.key);placed.narrow={key:best.key,y:best.y};
    }
    const a=placed.narrow||{key:'top',y:g};
    if(kind==='ticker')return a.key==='bottom'?{x,bottom:g,mh:vh-2*g}:{x,top:a.y,mh:vh-a.y-g};
    // Expanded sheet grows from the ticker's edge and stops short of your seat and the buttons when it can.
    const strong=list.filter(z=>z.weight>=12);
    if(a.key==='bottom'){
      const ceiling=Math.max(g,...strong.filter(z=>z.y+z.h<vh-placed.tickerH-g).map(z=>z.y+z.h+g)),space=vh-g-ceiling;
      return {x,bottom:g,mh:Math.min(vh-2*g,space>=220?space:Math.max(vh*.45,space))};
    }
    // The sheet stops short of your seat and the buttons whenever that still leaves a usable height; it scrolls inside.
    const floor=Math.min(vh-g,...strong.filter(z=>z.y>a.y+placed.tickerH).map(z=>z.y-g)),space=floor-a.y;
    return {x,top:a.y,mh:Math.min(vh-a.y-g,space>=220?space:Math.max(vh*.45,Math.min(300,vh-a.y-g),space))};
  }
  function placePill(W,H,list,vw,vh){
    const m=8;
    if(isNarrow()){const a=placed.narrow||{key:'top',y:6};return a.key==='bottom'?{x:vw-W-6,bottom:6,mh:H}:{x:vw-W-6,top:a.y,mh:H};}
    // Like the card, the pill stands on PokerNow's betting area rather than covering it.
    const above=(x,y)=>Math.max(m,Math.min(y,betFloor(x,W,list,vh,m)-H));
    if(prefs.placement==='pinned'&&prefs.pin){const x=Math.min(Math.max(m,prefs.pin.fx*(vw-W)),vw-W-m);return {x,top:above(x,Math.min(Math.max(m,prefs.pin.fy*(vh-H)),vh-H-m)),mh:H};}
    const cands=[['br',vw-W-m,above(vw-W-m,vh-H-m)],['r',vw-W-m,(vh-H)/2],['tr',vw-W-m,m],['l',m,(vh-H)/2],['tl',m,m],['bl',m,vh-H-m]].map(([key,x,y])=>({key,x,y,w:W,h:H}));
    const best=pick(cands,list,placed.wide?.key);return {x:best.x,top:best.y,mh:H};
  }
  // After the next frame, or 50 ms if frames are paused (a hidden or busy page), whichever comes first.
  function focusSoon(selector){let done=false;const go=()=>{if(done)return;done=true;atlas.querySelector(selector)?.focus({preventScroll:true});};requestAnimationFrame(go);setTimeout(go,50);}
  /* A docked card grows out of the button's square, from its top-right corner, and shrinks back into it. Without
   * docking, or when the system asks for less motion, it simply appears. */
  const calm=matchMedia('(prefers-reduced-motion: reduce)');
  function unfold(back=false){
    const panel=atlas.querySelector('.panel'),c=placed.col;
    if(!panel?.animate||!c||!atlas.hasAttribute('data-docked')||calm.matches)return Promise.resolve();
    // Layout size, not the on-screen box: closing during the opening animation must still shrink to the button.
    const small=`scale(${(c.w/panel.offsetWidth).toFixed(4)}, ${(c.h/panel.offsetHeight).toFixed(4)})`;
    const timing={duration:back?140:200,easing:'cubic-bezier(.2,.7,.3,1)',fill:back?'forwards':'none'};
    // A new fold replaces any earlier one still on the card, including one a busy page never started.
    for(const a of panel.getAnimations({subtree:true}))a.cancel();
    // The contents show only once the card has grown well past the button, so nothing is ever seen squashed.
    for(const part of panel.children)part.animate({opacity:back?[1,0,0]:[0,0,1],offset:[0,back?.5:.45,1]},{...timing,easing:'linear'});
    // Never wait on a stalled animation (a busy or hidden page): the card opens or closes on time regardless.
    const anim=panel.animate({transform:back?['none',small]:[small,'none']},timing);
    return Promise.race([anim.finished,new Promise(done=>setTimeout(done,timing.duration+150))]).catch(()=>{});
  }
  let folding=false;
  async function setOpen(open,focus=true){
    if(open===!!prefs.open||folding)return;
    if(!open){folding=true;await unfold(true);folding=false;if(destroyed)return;}
    prefs.open=open;if(!open)sheet=false;savePrefs();render();
    if(open)unfold();
    // A docked card covers the button, so focus moves to the card's own minimise control in the same corner.
    if(focus)focusSoon(open&&atlas.hasAttribute('data-docked')?'.panel [data-act="minimize"]':'.lb,.pill');
  }

  /* ---------- Solver, odds, recording (unchanged data contracts) ---------- */
  function getOpponents(){const active=state?.players.filter(p=>p.active&&!p.hero).length||0;return prefs.opponents==='auto'?active:Number(prefs.opponents);}
  // The public log trails the table, and on your own turn it may not change again, so a spot still waiting for it is
  // rechecked on its own for as long as the spot lasts: every 1.5 s for 30 s, then every 3 s, then every 6 s. A failure
  // that may pass (the solver busy, a message lost while the worker restarted) is retried after 2, 4, 8 then 16 s.
  let waitRetries=0,waitKey='',waitSince=0,waitLogged='';
  async function solveDecision(force=false){
    if(!state?.yourTurn||!state.hero?.active||state.hero.cards.length!==2)return;
    const key=spotKey();if(solvingKey||!force&&attemptedKey===key)return;
    // Every no-limit spot gets advice: a chart preflop, the solver where it can run, the Simple guide elsewhere.
    if(!state.supported||!/^No Limit Texas Hold'em$/i.test(state.variant)){decision={supported:false,retryable:false,reason:'No-limit Hold’em only'};decisionKey=key;attemptedKey=key;render();return;}
    solvingKey=key;attemptedKey=key;render();
    // After the flop, a Mac helper from 1.4.0 first answers at once from the street it has already solved, reading a
    // size it does not have as its closest one (it says so); the exact answer then replaces it when it is ready.
    if(helperAtLeast(1,4)&&state.board.length>=3&&!(decisionKey===key&&decision?.supported))try{
      const quick=await chrome.runtime.sendMessage({type:'atlas:solve',quick:true,state:plainState(),table:tableEntries(),options:solveOptions()});
      if(quick?.ok&&quick.result?.supported&&spotKey()===key){decision=quick.result;decisionKey=key;render();}
    }catch{}
    try{const response=await chrome.runtime.sendMessage({type:'atlas:solve',state:plainState(),table:tableEntries(),options:solveOptions()});if(!response?.ok)throw new Error(response?.error||'Solver unavailable');
      // An answer already on screen from the closest size stays there if the exact one could not be had this time.
      if(spotKey()===key&&(response.result?.supported||!(decisionKey===key&&decision?.quick))){decision=response.result;decisionKey=key;}}
    catch(error){
      if(/context invalidated/i.test(error.message)||!chrome.runtime?.id){retire();return;}
      if(!lostText(error))report('error','solve',error.message);
      if(spotKey()===key){decision={supported:false,reason:error.message};decisionKey=key;}
    }
    finally{
      solvingKey='';render();recordObservation();
      // A spot that moved on, or got its advice, starts any later wait from zero.
      if(spotKey()!==key||decision?.supported)waitKey='';
      if(spotKey()!==key)queueSolve();
      else if(decision&&!decision.supported&&decision.retryable!==false){
        const info=U.reason(decision.reason);
        if(info.tone==='wait'||info.retry){
          if(waitKey!==key){waitKey=key;waitRetries=0;waitSince=Date.now();}
          waitRetries++;
          const delay=info.tone==='wait'?(waitRetries<=20?1500:waitRetries<=40?3000:6000):Math.min(16000,1000*2**Math.min(waitRetries,4));
          // A wait that lasts is worth knowing about afterwards, once per spot.
          if(Date.now()-waitSince>30000&&waitLogged!==key){waitLogged=key;report('warn','table',`${info.title} for over 30 s on the ${STREET[state?.board?.length]||'preflop'}: ${decision.reason}`);}
          // Only a spot that is still without advice is rechecked; one that got its play meanwhile is left alone.
          setTimeout(()=>{if(!destroyed&&spotKey()===key&&!solvingKey&&!(decisionKey===key&&decision?.supported)){attemptedKey='';queueSolve();}},delay);
        }else if(['error','limit'].includes(info.tone))report('warn','advice',decision.reason);  // states such as a finished hand are not failures
      }
    }
  }
  function queueSolve(){clearTimeout(solveTimer);solveTimer=setTimeout(()=>solveDecision().catch(()=>{}),500);}
  const plainState=()=>({...state,hero:state.hero?{...state.hero,el:undefined}:null,players:state.players.map(p=>({...p,el:undefined}))});
  const solveOptions=()=>({oopRange:prefs.oopRange,ipRange:prefs.ipRange,betSizes:prefs.betSizes,raiseSizes:prefs.raiseSizes,rake:prefs.rake,rakeCap:prefs.rakeCap});
  /* A new street in a heads-up pot where the other player acts first: the Mac helper (1.3.0 or later) starts solving it
     now, while they decide, and your decision is answered from that tree when their action is in it (a check, or a
     size the tree has). Nothing is shown for it. Once per street; a street the log or the table cannot explain yet is
     tried again on a later frame. */
  let presolvedStreet='';
  function presolve(){
    if(!tableRecord?.ok||state.yourTurn||!state.hero?.active||state.hero.cards?.length!==2||state.board.length<3||!helper?.version)return;
    const left=state.players.filter(p=>p.active&&!p.folded);if(left.length!==2||!left.some(p=>p.id===state.hero.id))return;
    const key=`${state.handNumber}|${state.board.join('')}`;if(presolvedStreet===key)return;presolvedStreet=key;
    chrome.runtime.sendMessage({type:'atlas:presolve',state:plainState(),table:tableEntries(),options:solveOptions()})
      .then(r=>{if(r?.ok&&!r.result?.presolved&&/^Waiting/.test(r.result?.reason||'')&&presolvedStreet===key)presolvedStreet='';}).catch(()=>{});
  }
  function calculationKey(){if(!state)return '';return JSON.stringify([state.hero?.cards,state.board,state.players.filter(p=>!p.hero&&p.active&&p.cards.length>0).map(p=>p.cards),state.players.filter(p=>!p.active&&p.cards.length>0).map(p=>p.cards),getOpponents(),prefs.iterations,state.supported,state.hero?.active]);}
  async function calculate(){
    if(!state)return;
    const key=calculationKey(),opponents=getOpponents();
    if(key===resultKey||key===pendingKey||key===failedKey||!state.supported||state.hero?.cards.length!==2||!state.hero.active||!opponents)return;
    const visible=state.players.filter(p=>!p.hero&&p.active&&p.cards.length>0).map(p=>p.cards),known=visible.slice(0,opponents);
    const dead=[...state.players.filter(p=>!p.active&&p.cards.length>0).flatMap(p=>p.cards),...visible.slice(opponents).flat()];
    const input={hole:state.hero.cards,board:state.board,opponents,known,dead,iterations:Number(prefs.iterations)};
    // A flop caught mid-flip, or the last hand's board beside new hole cards, is not a real spot.
    // Wait for the table to settle; the next frame has a new key and is checked again.
    if(A.problem(input))return;
    pendingKey=key;
    try{
      const response=await chrome.runtime.sendMessage({type:'atlas:simulate',input});
      if(!response?.ok)throw new Error(response?.error||'No background response');
      if(key===calculationKey()){result=response.result;resultKey=key;}
    }catch(error){failedKey=key;const lost=lostText(error);if(lost)recorderError=lost;else report('warn','equity','Equity estimate unavailable: '+error.message);}
    finally{if(pendingKey===key)pendingKey='';recordObservation();}
  }
  const safeEntries=list=>list.filter(e=>e&&typeof e.msg==='string'&&e.msg.length<12000&&/^\d+$/.test(String(e.createdAt))&&!/your hand|hole cards|your cards/i.test(e.msg)).map(e=>({msg:e.msg,createdAt:String(e.createdAt)}));
  function merge(list){entries=[...new Map([...entries,...safeEntries(list)].map(e=>[e.createdAt,e])).values()].sort((a,b)=>Number(a.createdAt)-Number(b.createdAt));data=A.stats(entries);}
  async function persist(){try{await chrome.storage.local.set({[storageKey]:{version:1,entries,updatedAt:Date.now()}});}catch{fetchError='Local storage is full. Export your log to free space.';}}
  async function refreshHistory(){
    const response=await chrome.runtime.sendMessage({type:'atlas:history-list'});
    if(response?.ok){recentHands=response.result.hands;archiveStatus=response.result.status;historyLoaded=Date.now();render();}
  }
  async function recordObservation(){
    if(!state?.handNumber||destroyed)return;
    const frame={origin:location.origin,gameId:game,handNumber:state.handNumber,heroId:state.hero?.id||null,heroName:state.hero?.name||'',hole:state.hero?.cards||[],board:state.board,pot:state.pot,toCall:state.toCall,yourTurn:state.yourTurn,position:state.hero?.position||'',bigBlind:state.bigBlind,variant:state.variant,tableName:document.querySelector('.owner-table-name')?.textContent||'PokerNow table',players:state.players.map(({id,name,seat,stack,bet,folded,active,cards,position})=>({id,name,seat,stack,bet,folded,active,cards,position:position||''})),analysis:decisionKey===spotKey()&&decision?.supported?decision:null,equity:resultKey===calculationKey()&&result?{equity:result.equity,win:result.win,tie:result.tie,loss:result.loss,iterations:result.iterations}:null};
    // The table's record of the hand goes with it, so the journal and the review between turns have the hand at once;
    // verified: the tab stayed visible all hand, so no step can have been missed and PokerNow's log can wait until the
    // hand is over.
    const table=tableEntries(),verified=!!table&&!tableRecord.hidden;
    const signature=JSON.stringify(frame)+'|'+(table?.length||0)+'|'+verified;if(signature===frameSignature&&Date.now()-lastObservation<15000)return;frameSignature=signature;lastObservation=Date.now();
    try{const response=await chrome.runtime.sendMessage({type:'atlas:observe',frame,table,verified});if(!response?.ok)throw new Error(response?.error||'Recorder not available');archiveStatus=response.result;recorderError='';if(tray==='hands'&&Date.now()-historyLoaded>5000)refreshHistory().catch(()=>{});render();}
    catch(error){const lost=lostText(error);if(!lost)report('error','recorder',String(error?.message||'Recorder not available'));recorderError=lost||'Reload this tab to reconnect.';frameSignature='';render();}
  }
  async function sync(){
    if(busy||destroyed||!state?.handNumber)return;busy=true;lastAttempt=Date.now();render();
    try{const response=await chrome.runtime.sendMessage({type:'atlas:sync-table'});if(!response?.ok)throw new Error(response?.error||'Log recorder unavailable');merge(response.result.entries||[]);archiveStatus=response.result.status;fetchError=archiveStatus.logError||'';lastFetch=Date.now();await persist();}
    catch(error){const lost=lostText(error);if(lost)recorderError=lost;else{fetchError=error.message;report('warn','log',error.message);}}finally{busy=false;render();}
  }
  function download(name,content,type){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([content],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  function parseCSV(text){const rows=[];let row=[],cell='',quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(cell);cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(Boolean))rows.push(row);row=[];cell='';}else cell+=c;}if(cell||row.length){row.push(cell);rows.push(row);}const header=rows.shift()?.map(s=>s.replace(/^﻿/,'').trim().toLowerCase())||[],mi=header.indexOf('entry'),oi=header.indexOf('order'),at=header.indexOf('at');if(mi<0)throw new Error('CSV needs an entry column');return rows.map((r,i)=>({msg:r[mi],createdAt:oi>=0&&/^\d+$/.test(r[oi])?r[oi]:String((Date.parse(r[at])||i)*100+(i%100))}));}
  function exportStats(){
    const keys=Object.keys(A.definitions),csv=s=>'"'+String(s).replace(/"/g,'""')+'"',cell=(p,k)=>{const m=A.metric(p,k);return m.value===null?'':k==='af'?m.value.toFixed(2):(m.value*100).toFixed(2)+'%';};
    download(`Atlas-${game}-stats.csv`,[['Player','Hands',...keys.flatMap(k=>[A.definitions[k][0],A.definitions[k][0]+' successes',A.definitions[k][0]+' chances']),'Net chips'],...data.players.map(p=>[(/^[=+\-@\t\r]/.test(p.name)?"'"+p.name:p.name),p.hands,...keys.flatMap(k=>{const m=A.metric(p,k);return [cell(p,k),m.n,m.d];}),p.net])].map(r=>r.map(csv).join(',')).join('\r\n'),'text/csv');
  }

  /* ---------- Interaction ---------- */
  shadow.addEventListener('click',async event=>{
    const t=event.target.closest('button');if(!t||!shadow.contains(t))return;
    if(!chrome.runtime?.id){retire();return;}
    if(t.dataset.tray){const id=t.dataset.tray;tray=tray===id?null:id;if(tray==='hands')refreshHistory().catch(()=>{});if(tray==='settings')loadErrors();if(isNarrow())sheet=true;render();return;}
    if(t.dataset.player){selected=selected===t.dataset.player?null:t.dataset.player;tray='players';prefs.open=true;if(isNarrow())sheet=true;render();return;}
    if(t.dataset.hand){chrome.runtime.sendMessage({type:'atlas:open-review',hand:t.dataset.hand}).catch(()=>{});return;}
    if(t.dataset.grid!==undefined){gridView=t.dataset.grid;render();return;}
    if(t.dataset.pref==='look'){const v=t.dataset.value;if(v==='pokernow')prefs.hudStyle='pokernow';else{prefs.hudStyle='atlas';prefs.theme=v;}placed.sig='';placed.quick='';await savePrefs();render();return;}
    if(t.dataset.pref){const name=t.dataset.pref;let value=t.dataset.value;if(name==='scale')value=Number(value)||1;prefs[name]=value;if(name==='placement'&&value==='auto')prefs.pin=null;if(name==='placement'&&value==='pinned'&&!prefs.pin){const c=placed.compact,{vw,vh}=viewport();if(c)prefs.pin={fx:c.x/Math.max(1,vw-c.w),fy:c.y/Math.max(1,vh-c.h)};}placed.sig='';placed.quick='';placed.wide=null;await savePrefs();render();return;}
    switch(t.dataset.act){
      case 'minimize':setOpen(false);break;
      case 'toggle':setOpen(!prefs.open);break;
      case 'expand':prefs.open=true;savePrefs();render();focusSoon(isNarrow()?'.tk-open':'.tab');break;
      case 'review-prev':stepReview(-1);break;
      case 'review-next':stepReview(1);break;
      case 'sheet':sheet=true;render();focusSoon('[data-act="sheet-close"]');break;
      case 'sheet-close':sheet=false;tray=null;render();focusSoon('.tk-open');break;
      case 'review':chrome.runtime.sendMessage({type:'atlas:open-review'}).catch(()=>{});break;
      case 'export':exportStats();break;
      case 'json':download(`Atlas-${game}-public-log.json`,JSON.stringify(entries,null,2),'application/json');break;
      case 'errors-export':{await loadErrors();download(`Atlas-error-log-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify(errorLog?.entries||[],null,2),'application/json');break;}
      case 'errors-clear':{try{const r=await chrome.runtime.sendMessage({type:'atlas:errors-clear'});if(r?.ok)errorLog={...errorLog,entries:[]};}catch{}render();break;}
      case 'import':atlas.querySelector('#a-file')?.click();break;
      case 'clear':
        if(!confirmReset){confirmReset=true;render();setTimeout(()=>{if(confirmReset){confirmReset=false;render();}},5000);break;}
        confirmReset=false;entries=[];data=A.stats([]);await chrome.storage.local.remove(storageKey);fileMessage='Live stats cache cleared. Saved hands are untouched.';render();break;
    }
  });
  // Keys typed into Atlas fields stay inside Atlas, so they can never reach PokerNow's
  // single-key betting shortcuts.
  const editable=t=>t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable);
  for(const type of ['keydown','keyup','keypress'])shadow.addEventListener(type,event=>{if(editable(event.composedPath()[0])&&event.key!=='Escape')event.stopPropagation();});
  shadow.addEventListener('keydown',event=>{
    const grip=event.target.closest?.('[data-drag]');
    if(grip&&/^Arrow/.test(event.key)){event.preventDefault();event.stopPropagation();nudge(event.key,event.shiftKey?96:24);return;}
    // A range is one line: Enter commits it rather than adding a newline the solver cannot read.
    if(event.key==='Enter'&&event.target.matches?.('textarea[data-setting]')){event.preventDefault();event.target.blur();return;}
    if(event.key!=='Escape')return;
    event.stopPropagation();
    if(tray){const prev=tray;tray=null;render();focusSoon(`.tab[data-tray="${prev}"]`);}
    else if(sheet){sheet=false;render();focusSoon('.tk-open');}
    else if(prefs.open)setOpen(false);
  });
  /* Moving the card pins it. Positions are stored against the compact card's size, so moves made while a tray is
   * open apply to the card, and the tray column itself stays clear of the table. */
  function pinAt(x,y){
    const {vw,vh}=viewport(),c=placed.compact||{w:atlas.querySelector('.panel')?.offsetWidth||280,h:200};
    const cx=Math.min(Math.max(8,x),Math.max(8,vw-c.w-8));let cy=Math.min(Math.max(8,y),Math.max(8,vh-c.h-8));
    // A move made while a tray hides the card must not park the card, unseen, on the board, your seat or the buttons.
    if(tray){const list=zones(),r={x:cx,y:cy,w:c.w,h:c.h};if(list.some(z=>z.weight>=9&&overlap(r,z)>0))cy=slide(cx,c.w,c.h,cy,list,vh,8)??cy;}
    placed.compact={...c,x:cx,y:cy};
    prefs.placement='pinned';prefs.pin={fx:cx/Math.max(1,vw-c.w),fy:cy/Math.max(1,vh-c.h)};savePrefs();placed.sig='';placed.quick='';
  }
  function nudge(key,step){
    const panel=atlas.querySelector('.panel');if(!panel)return;
    // With a tray open the column's height position is chosen for the table, so only sideways moves apply.
    if(tray&&(key==='ArrowUp'||key==='ArrowDown'))return;
    const r=panel.getBoundingClientRect(),c=placed.compact||{x:r.left,y:r.top};
    pinAt(c.x+(key==='ArrowLeft'?-step:key==='ArrowRight'?step:0),c.y+(key==='ArrowUp'?-step:key==='ArrowDown'?step:0));render();
  }
  shadow.addEventListener('pointerdown',event=>{
    const grip=event.target.closest?.('[data-drag]'),panel=atlas.querySelector('.panel');if(!grip||!panel||event.button!==0)return;
    const r=panel.getBoundingClientRect();drag={id:event.pointerId,sx:event.clientX,sy:event.clientY,dx:event.clientX-r.left,dy:event.clientY-r.top,w:r.width,h:r.height,moved:false};
    grip.setPointerCapture(event.pointerId);event.preventDefault();
  });
  shadow.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.id)return;
    // A click with a pixel or two of jitter is still a click; only a real drag pins the card.
    if(!drag.moved){if(Math.hypot(event.clientX-drag.sx,event.clientY-drag.sy)<=5)return;drag.moved=true;atlas.setAttribute('data-dragging','');}
    const {vw,vh}=viewport();drag.x=Math.min(Math.max(8,event.clientX-drag.dx),vw-drag.w-8);drag.y=Math.min(Math.max(8,event.clientY-drag.dy),Math.max(8,vh-drag.h-8));
    atlas.style.setProperty('--x',drag.x+'px');if(!tray){atlas.style.setProperty('--top',drag.y+'px');atlas.style.setProperty('--bottom','auto');}
  });
  const endDrag=event=>{
    if(!drag||event.pointerId!==drag.id)return;atlas.removeAttribute('data-dragging');
    const d=drag;drag=null;
    // With a tray open only the horizontal move is meaningful; the card keeps its own height position.
    if(d.moved)pinAt(d.x,tray&&placed.compact?placed.compact.y:d.y);
    render();
  };
  shadow.addEventListener('pointerup',endDrag);shadow.addEventListener('pointercancel',endDrag);shadow.addEventListener('lostpointercapture',endDrag);
  shadow.addEventListener('change',async event=>{
    const el=event.target,setting=el.dataset.setting;
    if(setting){
      if(el.type==='number'){const lo=Number(el.min)||0,hi=el.max===''?Infinity:Number(el.max),v=Math.min(hi,Math.max(lo,Number(el.value)||0));el.value=String(v);prefs[setting]=v;}
      else if(setting==='oopRange'||setting==='ipRange'){const v=String(el.value).replace(/[\s,]*[\r\n]+[\s,]*/g,',').replace(/\s+/g,'').replace(/^,+|,+$/g,'');el.value=v;prefs[setting]=v;}
      else prefs[setting]=el.type==='checkbox'?el.checked:setting==='iterations'?Number(el.value):String(el.value).trim();
      await savePrefs();attemptedKey='';queueSolve();render();calculate();return;
    }
    if(el.id==='a-file'){
      try{const file=el.files[0];if(!file)return;if(file.size>15000000)throw new Error('Choose a log smaller than 15 MB');const text=await file.text();const parsed=file.name.endsWith('.json')?JSON.parse(text):parseCSV(text);const list=Array.isArray(parsed)?parsed:parsed.entries;if(!Array.isArray(list)||!safeEntries(list).length)throw new Error('No supported public log entries found');merge(list);await persist();await chrome.runtime.sendMessage({type:'atlas:record-log',entries:safeEntries(list)});fileMessage=`Imported ${num(list.length)} log entries.`;}
      catch(error){fileMessage=error.message;}
      el.value='';render();
    }
  });
  // ← and → step through your decisions between turns: not while it is your turn (PokerNow's raise controls may use
  // them), not while you type, and not on Atlas's own controls that use arrows (the drag handle, the switches).
  const typing=t=>!!t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable);
  addEventListener('keydown',event=>{
    if(destroyed||!['ArrowLeft','ArrowRight'].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    if(!prefs.open||!state||state.yourTurn||!reviewShown(live()))return;
    const target=event.composedPath()[0];
    if(typing(target)||target?.closest?.('[data-drag],.seg')&&!target.closest('.review'))return;
    if(stepReview(event.key==='ArrowLeft'?-1:1)){event.preventDefault();event.stopPropagation();}
  },true);
  chrome.runtime.onMessage.addListener(message=>{
    if(destroyed)return;
    // Retry an unsupported spot when the log moves on, but never while a solve is running or after a strategy for this exact spot.
    if(message.type==='atlas:log-update'){merge(message.entries);persist();refreshHistory().catch(()=>{});if(!state?.yourTurn)reviewSoon(1500);if(!solvingKey&&!(decisionKey===spotKey()&&decision?.supported&&!decision.provisional))attemptedKey='';queueSolve();render();}
    if(message.type==='atlas:toggle')setOpen(!prefs.open,false);
  });
  // Stay in sync with preference changes from the journal or another table tab, so a later save
  // here never overwrites them. Whether this tab's HUD is open stays per tab.
  chrome.storage.onChanged?.addListener((changes,area)=>{
    if(area!=='local'||!changes[prefsKey]?.newValue)return;
    const next=changes[prefsKey].newValue,visual=['theme','hudStyle','suits','scale','placement','pin','badges','reviewShield'].some(k=>JSON.stringify(next[k])!==JSON.stringify(prefs[k]));
    prefs={...prefs,...next,open:prefs.open};
    if(visual){placed.sig='';placed.quick='';render();}
  });
  darkQuery.addEventListener?.('change',()=>{if(prefs.theme==='system')render();});

  /* ---------- Lifecycle ---------- */
  let debounce;
  const observer=new MutationObserver(records=>{if(records.every(r=>r.target===host||host.contains(r.target)))return;clearTimeout(debounce);debounce=setTimeout(tick,140);});
  function stop(){destroyed=true;clearInterval(timer);clearTimeout(debounce);clearTimeout(solveTimer);clearTimeout(noticeTimer);observer.disconnect();}
  // Reloading or updating the extension cuts this copy off from Chrome. Say so once and go quiet,
  // instead of throwing "Extension context invalidated" on every timer.
  function retire(){if(destroyed)return;offline=true;recorderError='Reload this tab to reconnect.';render();stop();}
  // What to say when the background does not answer. A Reload of Atlas cuts this copy off ("context invalidated"):
  // the tab needs a reload. "Receiving end does not exist" while still connected means the background did not start.
  // Atlas reloads itself when that happens, so the line stays only if it keeps failing.
  function lostText(error){
    const m=String(error?.message||error||'');
    if(/context invalidated/i.test(m)||!chrome.runtime?.id)return 'Reload this tab to reconnect.';
    return /Receiving end does not exist|Could not establish connection/i.test(m)?'Atlas’s background is not running. Press Reload on Atlas in chrome://extensions, then reload this tab.':'';
  }
  /* A new hand starts a record from its first frame where only the blinds are out; until then (cards still being
     dealt) each preflop frame tries again. A hand joined part way never gets one and is left to PokerNow's log.
     Three hands in a row seen from the deal, with you dealt in, that still got no record are worth knowing about
     (PokerNow's page may have changed): the error log says why, once per tab. */
  let missedHands=0,missedTold=false;
  function followHand(){
    const T=globalThis.AtlasTableLog;if(!T||!state?.handNumber)return;
    if(tableRecord&&tableRecord.number!==state.handNumber){
      if(tableRecord.ok||tableRecord.started)missedHands=0;
      else if(tableRecord.dealt&&++missedHands>=3&&!missedTold){missedTold=true;report('info','table',`Atlas could not follow the last ${missedHands} hands from the table (${tableRecord.why}); their advice waited for PokerNow’s log`);}
      tableRecord=null;
    }
    if(!tableRecord||tableRecord.trying){
      const j=T.start(state);if(j){tableRecord=Object.assign(j,{started:true});return;}
      const preflop=!state.board.length;
      tableRecord={number:state.handNumber,ok:false,trying:preflop,dealt:!!tableRecord?.dealt||preflop&&state.hero?.cards?.length===2,why:preflop?T.why(state):tableRecord?.why||'joined after the deal'};
      return;
    }
    // A hidden tab gets fewer frames (Chrome slows its timers): the record goes on, but PokerNow's log is fetched during
    // the hand again to check it.
    if(document.hidden)tableRecord.hidden=true;
    const was=tableRecord.ok;T.advance(tableRecord,state);
    if(was&&!tableRecord.ok)report('info','table',`Atlas stopped following hand #${tableRecord.number} from the table (${tableRecord.why}); it waits for PokerNow’s log for the rest of it`);
  }
  const tableEntries=()=>tableRecord?.ok&&tableRecord.number===state?.handNumber?globalThis.AtlasTableLog.entries(tableRecord):null;
  function tick(){
    if(destroyed)return;
    if(!chrome.runtime?.id){retire();return;}
    if(gameOf()!==game){stop();host.remove();return;}
    state=AtlasAdapter.snapshot();followHand();render();recordObservation();calculate();queueSolve();presolve();
  }
  window.addEventListener('resize',()=>{placed.sig='';placed.quick='';tick();});
  window.addEventListener('scroll',()=>{if(prefs.badges&&state)render();},{passive:true});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){tick();sync();}});
  let helperProblem='';
  async function checkHelper(){try{const r=await chrome.runtime.sendMessage({type:'atlas:helper'});helper=r?.ok?r.result?.info||null:null;helperProblem=r?.ok?r.result?.problem||'':'';}catch(error){helper=null;helperProblem=lostText(error)?'Not checked: Atlas’s background is not answering.':'';}}
  async function start(){
    checkHelper();setInterval(checkHelper,60000);
    try{
      const saved=await chrome.storage.local.get([storageKey,prefsKey]),stored=saved[prefsKey]||{};
      prefs={...prefs,...stored};
      if(stored.minimalVersion!==2){prefs.badges=false;prefs.minimalVersion=2;}
      // 1.5 joined PokerNow's control column and matched PokerNow's look; 1.8.1 makes Auto grow the card out of Atlas's
      // button at every table size. Pins set against an earlier layout are cleared once so the card takes the button.
      // A look chosen since 1.5, and the open or minimised state chosen since 1.5.1, are kept.
      if(stored.uiVersion!==7){const v=stored.uiVersion;if(![4,5,6].includes(v))prefs.hudStyle='pokernow';if(![5,6].includes(v))prefs.open=true;prefs.placement='auto';prefs.pin=null;prefs.uiVersion=7;savePrefs();}
      // 1.7 makes the four-size menu official; untouched old defaults move to it once, custom sizes stay.
      if(stored.sizesVersion!==1){if((stored.betSizes??'50%, a')==='50%, a'&&(stored.raiseSizes??'2.5x')==='2.5x'){prefs.betSizes='33%, 75%, 125%, a';prefs.raiseSizes='2.5x, a';}prefs.sizesVersion=1;savePrefs();}
      if(saved[storageKey]?.entries)merge(saved[storageKey].entries);
    }catch{}
    tick();observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','disabled']});sync();
  }
  const timer=setInterval(()=>{tick();if(!document.hidden&&Date.now()-lastAttempt>(fetchError?30000:6000))sync();},2000);
  window.addEventListener('pagehide',event=>{if(event.persisted)return;stop();});
  start();
  }
})();
