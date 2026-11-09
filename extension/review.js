/* PokerNow Atlas: hand journal. Your games, a replay of each hand, Atlas's view of your decisions, and notes.
 * Talks to the background worker only through the archive:* messages. */
(() => {
  'use strict';
  const H=AtlasHistory,U=AtlasUI,{esc,num,pct,icon}=U;
  const $=id=>document.getElementById(id);
  const app=$('app'),list=$('list'),handEl=$('hand'),settingsEl=$('settings'),params=new URLSearchParams(location.search);
  const STREETS=['preflop','flop','turn','river'],cap=s=>String(s||'').replace(/^./,c=>c.toUpperCase());
  const streetName=n=>['Preflop',null,null,'Flop','Turn','River'][n]||'Decision';
  const statusWord=h=>h.status==='complete'?'Complete':h.status==='interrupted'?'Interrupted':'In progress';
  const narrowQuery=matchMedia('(max-width:48rem)'),darkQuery=matchMedia('(prefers-color-scheme: dark)');
  const isNarrow=()=>narrowQuery.matches;
  const fieldSizing=!!globalThis.CSS?.supports?.('field-sizing','content');
  const FILTERS={all:()=>true,starred:h=>!!h.review?.starred,lost:h=>h.status==='complete'&&h.net<0};
  const FILTER_LABEL=[['all','All'],['starred','Starred'],['lost','Lost']];
  // While results are hidden, the scrubber shows a fixed stretch of unknown steps ahead instead of the real total.
  const TAIL=4;
  // A game is one sitting at one PokerNow table. The same table more than three hours later starts a new game.
  const SITTING_GAP=3*3600e3;
  const VERDICT={same:'Matches Atlas',mix:'In Atlas’s mix',differs:'Differs from Atlas'};

  let hands=[],games=[],status=null,loading=true,loadError='',record=null,handError='',selected=params.get('hand')||null,step=0,filter='all',limit=300;
  let prefs={theme:'paper',suits:'two',reviewShield:true,iterations:10000,opponents:'auto'},playing=null,point=null,solving=null,solveError=null,selectSeq=0,backupMsg='',backupBusy='',searchTimer=0;
  let note={key:null,text:'',status:'idle',at:0},noteTimer=0,pressed=null,scrubbing=false,instant=false,retryTimer=0,retryDelay=2000;
  // opened: the games shown expanded. asked: per decision, the attempts so far, the earliest next one, and whether it is settled.
  // shut: games closed by hand while searching or filtering, forgotten when the search or filter changes.
  const saveSeq=new Map(),pendingNotes=new Map(),opened=new Set(),shut=new Set(),asked=new Map();
  let sittingCache={src:null,list:[],of:new Map()};

  async function api(type,values={}){
    const response=await chrome.runtime.sendMessage({type,...values});
    if(!response?.ok)throw new Error(response?.error||'Atlas’s background worker is unavailable. Reload the extension and this page.');
    return response.result;
  }
  const say=text=>{const el=$('live');el.textContent='';requestAnimationFrame(()=>{el.textContent=text;});};
  function banner(message){const b=$('banner');b.hidden=!message;b.innerHTML=message?`<span>${esc(message)}</span><button class="btn quiet" type="button" data-act="dismiss">Dismiss</button>`:'';}

  /* ---------- Preferences (shared with the HUD) ---------- */
  const theme=()=>prefs.theme==='system'?(darkQuery.matches?'night':'paper'):prefs.theme==='night'?'night':'paper';
  // Recorded equity: how many random runouts each captured decision gets, and against how many opponents.
  const equityPrefs=p=>({iterations:[5000,10000,20000].includes(Number(p.iterations))?Number(p.iterations):10000,opponents:/^(auto|[1-9])$/.test(String(p.opponents??''))?String(p.opponents):'auto'});
  async function loadPrefs(){try{const p=(await chrome.storage.local.get('atlas:preferences'))['atlas:preferences']||{};prefs={theme:p.theme||'paper',suits:p.suits==='four'?'four':'two',reviewShield:p.reviewShield!==false,...equityPrefs(p)};}catch{}applyPrefs();}
  async function savePref(patch){
    prefs={...prefs,...patch};applyPrefs();
    try{const current=(await chrome.storage.local.get('atlas:preferences'))['atlas:preferences']||{};await chrome.storage.local.set({'atlas:preferences':{...current,...patch}});}catch{}
  }
  // A theme change repaints at once: transitions are off for the two frames it takes.
  function applyPrefs(){
    const root=document.documentElement,next=theme();
    if(root.dataset.theme!==next){root.classList.add('theming');requestAnimationFrame(()=>requestAnimationFrame(()=>root.classList.remove('theming')));}
    root.dataset.theme=next;root.dataset.suits=prefs.suits;renderChrome();
  }

  /* ---------- Masthead ---------- */
  function syncView(s){
    if(!s)return {tone:loadError?'bad':'',text:loadError?'Archive unavailable':'Opening your archive…'};
    if(!s.connected)return {tone:'warn',text:'Cloud backup is off'};
    if(s.error)return {tone:'warn',text:'Backup needs attention'};
    if(s.pending)return {tone:'busy',text:`${num(s.pending)} ${s.pending===1?'hand':'hands'} waiting to back up`};
    return {tone:'ok',text:s.lastCloud?`Backed up ${U.ago(s.lastCloud)}`:'Archive connected'};
  }
  function renderChrome(){
    // Healthy backup is just a green dot on Settings; the words only appear when something needs attention.
    const v=syncView(status),line=$('sync-text'),link=$('open-settings');
    $('sync-dot').className='dot '+v.tone;line.textContent=v.text;line.hidden=!['warn','busy','bad'].includes(v.tone);
    link.setAttribute('aria-label',`Settings, ${v.text}`);link.title=v.text;
    $('shield').setAttribute('aria-checked',String(prefs.reviewShield));
    document.documentElement.style.setProperty('--mast',document.querySelector('.masthead').offsetHeight+'px');
  }

  /* ---------- Games ---------- */
  // PokerNow tables have no names of their own, so a game is named by when it started unless a real name was read.
  const realName=id=>{const t=String(games.find(g=>g.gameId===id)?.title||'').trim();return !t||t==='PokerNow table'||t.startsWith('PokerNow \u00b7 ')?'':t;};
  function sittings(){
    if(sittingCache.src===hands)return sittingCache;
    const tables=new Map(),out=[],of=new Map();
    for(const h of hands){const id=h.origin+'|'+h.gameId;if(!tables.has(id))tables.set(id,[]);tables.get(id).push(h);}
    for(const rows of tables.values()){
      let cur=null;
      for(const h of [...rows].sort((a,b)=>(a.startedAt||0)-(b.startedAt||0)||a.number-b.number)){
        const t=h.startedAt||0;
        if(!cur||t-cur.last>SITTING_GAP){cur={id:h.key,gameId:h.gameId,start:t,last:t,items:[]};out.push(cur);}
        cur.items.push(h);cur.last=Math.max(cur.last,t);of.set(h.key,cur);
      }
    }
    for(const s of out){s.items.reverse();s.name=realName(s.gameId)||`Game at ${U.timeOnly(s.start)}`;}
    out.sort((a,b)=>b.last-a.last);
    // Two tables started in the same minute on the same day get the table's code to tell them apart.
    const seen=new Map();for(const s of out){const k=s.name+'|'+U.dayLabel(s.start);seen.set(k,(seen.get(k)||0)+1);}
    out.forEach((s,i)=>{s.index=i;s.twin=seen.get(s.name+'|'+U.dayLabel(s.start))>1;});
    return sittingCache={src:hands,list:out,of};
  }
  const sittingOf=key=>sittings().of.get(key);
  const openGameOf=key=>{const s=sittingOf(key);if(s){opened.add(s.id);shut.delete(s.id);}};
  function matches(h){
    if(!FILTERS[filter](h))return false;
    const q=$('search').value.toLowerCase().trim();if(!q)return true;
    return `#${h.number} ${h.heroName} ${sittingOf(h.key)?.name||''} ${h.review?.note||''}`.toLowerCase().includes(q);
  }
  // While searching or filtering, every game with a match starts open.
  const narrowing=()=>filter!=='all'||!!$('search').value.trim();
  const isOpen=s=>narrowing()?!shut.has(s.id):opened.has(s.id);
  const shownGames=()=>sittings().list.map(s=>({s,items:s.items.filter(matches)})).filter(g=>g.items.length);
  /* Display order: newest game first, newest hand first. The same order drives J/K and the newer/older buttons,
   * through collapsed games too. */
  const flatOrder=()=>shownGames().flatMap(g=>g.items);

  /* ---------- Library ---------- */
  async function load(){
    try{const r=await api('archive:list');hands=r.hands;games=r.games;status=r.status;loadError='';retryDelay=2000;banner('');}
    catch(error){
      // The worker may still be starting: try again on its own, a little later each time.
      loadError=error.message;banner('Your saved hands could not be loaded yet. Atlas keeps trying.');
      clearTimeout(retryTimer);retryTimer=setTimeout(load,retryDelay);retryDelay=Math.min(30000,retryDelay*2);
    }
    loading=false;renderChrome();
    if(!selected&&params.get('game'))selected=hands.find(h=>h.gameId===params.get('game'))?.key||null;
    if(selected&&hands.some(h=>h.key===selected)){openGameOf(selected);renderList();if(!record||record.key!==selected)await select(selected,{initial:true});return;}
    if(!record){
      selected=null;const first=flatOrder()[0];
      if(first){openGameOf(first.key);if(!isNarrow()){await select(first.key,{initial:true});return;}}
      renderList();renderHand();return;
    }
    renderList();
  }
  function rowHTML(h){
    const current=h.key===selected,show=!prefs.reviewShield,finished=h.status==='complete'&&Number.isFinite(h.net);
    // While results are hidden the row shows no result and no board: how far a hand went is a result too.
    const result=finished&&show?`<span class="result ${h.net<0?'neg':h.net>0?'pos':''}">${U.signed(h.net)}</span>`:'';
    const meta=[show&&h.board?.length?`<span class="board-ci">${U.cardsInline(h.board)}</span>`:'',`<span>${U.timeOnly(h.startedAt)}</span>`,h.status!=='complete'?`<span class="warn">${statusWord(h)}</span>`:'',h.review?.starred?'<span>Starred</span>':'',h.review?.note?'<span>Note</span>':'',h.dirty&&status?.connected?'<span>Not backed up yet</span>':''].join('');
    return `<div role="listitem" data-key="${esc(h.key)}"><button type="button" class="row" data-hand="${esc(h.key)}" aria-current="${current}" tabindex="-1"><span class="num">#${h.number}</span><span class="cards">${h.heroCards?.length?U.cardsInline(h.heroCards):'<span class="none">No cards</span>'}</span>${result}<span class="meta">${meta}</span></button></div>`;
  }
  function gameHTML(s,items,rows,open){
    const id=`game-${s.index}`,named=realName(s.gameId),n=s.items.length;
    const done=s.items.filter(h=>h.status==='complete'&&Number.isFinite(h.net)),net=done.reduce((t,h)=>t+h.net,0);
    const result=!prefs.reviewShield&&done.length?`<span class="game-net ${net<0?'neg':net>0?'pos':''}">${U.signed(net)}</span>`:'';
    const count=items.length<n?`${num(items.length)} of ${num(n)} hands`:`${num(n)} ${n===1?'hand':'hands'}`;
    const sub=`${U.dayLabel(s.start)}${named?`, ${U.timeOnly(s.start)}`:''}, ${count}${s.twin?`, table ${s.gameId.slice(-5)}`:''}`;
    return `<section class="game" data-key="g-${esc(s.id)}" aria-labelledby="${id}-name"><h2 class="game-head"><button type="button" class="game-toggle" data-game="${esc(s.id)}" aria-expanded="${open}" aria-controls="${id}-hands" tabindex="-1">${icon('next')}<span class="game-name" id="${id}-name"${named?` title="${esc(named)}"`:''}>${esc(s.name)}</span>${result}<span class="game-sub">${esc(sub)}</span></button></h2><div role="list" id="${id}-hands" aria-labelledby="${id}-name"${open?'':' hidden'}>${rows.map(rowHTML).join('')}</div></section>`;
  }
  function renderList(){
    const groups=shownGames(),total=groups.reduce((t,g)=>t+g.items.length,0);
    U.morph($('filters'),FILTER_LABEL.map(([id,label])=>`<button type="button" data-filter="${id}" aria-pressed="${filter===id}"${id==='lost'?' title="Uses hand results"':''}>${label}</button>`).join(''));
    $('count').textContent=!hands.length?'':total===hands.length?num(hands.length):`${num(total)} of ${num(hands.length)}`;
    list.setAttribute('aria-busy',String(loading));
    if(loading){list.innerHTML='<div class="skeleton"></div>'.repeat(6);return;}
    if(!hands.length){U.morph(list,`<div class="list-empty"><strong>${loadError?'Opening your archive…':'No hands yet'}</strong>${loadError?'Atlas keeps trying to load your saved hands.':'Hands appear here as soon as Atlas records them at a PokerNow table.'}</div>`);return;}
    if(!groups.length){U.morph(list,`<div class="list-empty"><strong>No hands match</strong>Try another search or filter.<br><button class="btn" type="button" data-act="clear-filters">Clear filters</button></div>`);return;}
    let budget=limit,cut=0,html='';
    for(const {s,items} of groups){
      const open=isOpen(s),rows=open?items.slice(0,Math.max(0,budget)):[];
      if(open){budget-=rows.length;cut+=items.length-rows.length;}
      html+=gameHTML(s,items,rows,open);
    }
    if(cut>0)html+=`<button class="btn more" type="button" data-act="more" data-key="more">Show ${num(Math.min(300,cut))} more</button>`;
    const active=document.activeElement,focused=list.contains(active)&&active.matches('.row,.game-toggle')?active:null;
    U.morph(list,html);
    // Rows scrolled into view (J/K, arrows) stop below the sticky game heading instead of under it.
    list.style.scrollPaddingTop=Math.max(0,...[...list.querySelectorAll('.game-head')].slice(0,40).map(h=>h.offsetHeight))+4+'px';
    // One tab stop for the whole list: the focused item, else the current hand, else the first game.
    const items=[...list.querySelectorAll('.row,.game-toggle')];
    const stop=(focused?.isConnected&&focused)||list.querySelector('.row[aria-current="true"]')||items[0];
    stop?.setAttribute('tabindex','0');
  }

  /* ---------- Selecting a hand ---------- */
  async function select(key,{initial=false,focus=false,reveal=false}={}){
    flushNote();stop();
    const seq=++selectSeq;selected=key;point=null;solveError=null;handError='';openGameOf(key);renderList();
    if(reveal)list.querySelector('.row[aria-current="true"]')?.scrollIntoView({block:'nearest'});
    let loaded;
    try{loaded=await api('archive:get',{key});}catch(error){if(seq===selectSeq){record=null;handError=error.message;renderHand();}return;}
    if(seq!==selectSeq)return;
    // With results hidden a hand opens at its first step; otherwise at its end, with the whole board and the result.
    record=loaded;handError=loaded?'':'This hand is no longer in the archive.';step=loaded?(prefs.reviewShield?snap(loaded,0):lastStep(loaded)):0;
    // A note's saved time only means something when there is a note; starring also bumps updatedAt.
    const unsaved=pendingNotes.get(key);
    note={key,text:unsaved??loaded?.review?.note??'',status:unsaved!==undefined?'editing':'idle',at:loaded?.review?.note?loaded.review.updatedAt||0:0};
    const url=new URL(location.href);url.searchParams.set('hand',key);url.searchParams.delete('game');
    if(inSettings())history.replaceState(history.state,'',url);
    else if(isNarrow()&&!initial&&app.dataset.view!=='hand')history.pushState({view:'hand',pushed:true},'',url);else history.replaceState(isNarrow()?{...history.state,view:'hand'}:history.state,'',url);
    if(isNarrow()&&!inSettings()){app.dataset.view='hand';window.scrollTo(0,0);}
    renderHand({reset:true});
    if(unsaved!==undefined){clearTimeout(noteTimer);noteTimer=setTimeout(flushNote,450);}
    if(!inSettings()&&(focus||isNarrow()&&!initial))handEl.focus({preventScroll:true});
  }
  function neighbor(direction){
    const rows=flatOrder(),i=rows.findIndex(h=>h.key===selected);if(i<0)return;
    const next=rows[i+direction];if(!next)return;
    openGameOf(next.key);
    // Make sure the target row is rendered before it is revealed.
    shut.delete(sittingOf(next.key)?.id);
    const j=rows.filter(h=>isOpen(sittingOf(h.key))).indexOf(next);
    if(j>=limit)limit=Math.ceil((j+1)/300)*300;
    select(next.key,{reveal:true});
  }
  /* Replay steps are the hand's real events; log bookkeeping such as joins and stack lists is skipped. */
  const navOf=h=>h.actions.reduce((steps,a,i)=>{if(a.kind!=='info')steps.push(i);return steps;},[]);
  function snap(h,i){const nav=navOf(h);let best=nav[0]??0;for(const n of nav){if(n<=i)best=n;else break;}return best;}
  const lastStep=h=>navOf(h).at(-1)??0;
  function stepBy(delta){if(!record)return;const nav=navOf(record),pos=Math.max(0,nav.indexOf(step));go(nav[Math.min(nav.length-1,Math.max(0,pos+delta))]??0);}

  /* ---------- Replay ---------- */
  const VERBS={folds:['fold','folds'],checks:['check','checks'],calls:['call','calls'],bets:['bet','bets'],'raises to':['raise to','raises to'],'posts a small blind of':['post the small blind','posts the small blind'],'posts a big blind of':['post the big blind','posts the big blind'],'posts an ante of':['post an ante','posts an ante'],'posts a dead blind of':['post a dead blind','posts a dead blind'],collected:['collect','collects'],shows:['show','shows']};
  function describe(a,h){
    const hero=!!a.playerId&&a.playerId===h.heroId,who=a.playerId?(hero?'You':a.name):'';
    if(a.kind==='start')return {who:'',what:`Hand ${h.number} starts`};
    if(a.kind==='end')return {who:'',what:'Hand complete'};
    if(a.kind==='street')return {who:'',what:`The ${a.street} is dealt`};
    if(a.kind==='returned')return {who,what:`${hero?'get':'gets'} ${num(a.amount)} back, uncalled`};
    const v=VERBS[a.kind];
    if(v){const verb=v[hero?0:1];if(a.kind==='shows')return {who,what:verb,cards:H.cards(a.msg.replace(/^".*?"/,''))};return {who,what:verb+(a.amount&&!['folds','checks'].includes(a.kind)?' '+num(a.amount):'')};}
    return {who:'',what:a.msg.replace(/"(.*?) @ [^"]+"/g,'$1')};
  }
  // Plain-text form for labels; shown cards are spelled out by name.
  const sentence=d=>`${d.who?d.who+' ':''}${d.what}${d.cards?.length?' '+d.cards.map(U.cardName).join(', '):''}`;
  const describedHTML=d=>`${d.who?`<b>${esc(d.who)}</b> `:''}${esc(d.what)}${d.cards?.length?` <span class="board-inline">${U.cardsInline(d.cards)}</span>`:''}`;
  function blindsOf(h){
    const sb=h.actions.find(a=>a.kind==='posts a small blind of')?.amount,bb=h.actions.find(a=>a.kind==='posts a big blind of')?.amount;
    return bb?`${sb?num(sb)+'/':''}${num(bb)}`:'';
  }
  function headHTML(h){
    const rows=flatOrder(),i=rows.findIndex(x=>x.key===h.key),newer=i>0,older=i>=0&&i<rows.length-1,r=h.review||{};
    const state=h.status==='complete'?'':`<span class="state">${statusWord(h)}</span>`;
    const net=!prefs.reviewShield&&h.status==='complete'&&Number.isFinite(h.net)&&h.heroName?`<span class="net ${h.net<0?'neg':h.net>0?'pos':''}">${U.signed(h.net)}</span>`:'';
    const named=realName(h.gameId),blinds=blindsOf(h),players=h.players?.length||0;
    const sub=[`${named?named+', ':''}${U.dateTime(h.startedAt)}`,[players?`${num(players)} ${players===1?'player':'players'}`:'',blinds?`blinds ${blinds}`:''].filter(Boolean).join(', '),h.heroName?'':'Spectator view'].filter(Boolean).join('. ')+'.';
    return `<header class="hand-head"><div><button class="btn quiet back" type="button" data-act="back">${icon('back')}<span>All hands</span></button><h1 class="hand-title"><span class="hn">Hand ${h.number}</span>${h.heroCards?.length?`<span class="hc">${U.cards(h.heroCards,'s')}</span>`:''}${net}${state}</h1><p class="hand-sub">${esc(sub)}</p></div>
      <div class="hand-tools"><button class="btn" type="button" data-act="star" aria-pressed="${!!r.starred}">${icon('star')}<span>Star</span></button><span class="pager"><button class="btn quiet icon" type="button" data-act="newer" aria-label="Newer hand (K)" title="Newer hand (K)" ${newer?'':'disabled'}>${icon('prev')}</button><button class="btn quiet icon" type="button" data-act="older" aria-label="Older hand (J)" title="Older hand (J)" ${older?'':'disabled'}>${icon('next')}</button></span></div></header>`;
  }
  function stageHTML(h,current,rs){
    const upto=h.actions.slice(0,step+1),awarded=upto.some(a=>a.kind==='collected'),potValue=awarded?Math.max(0,...upto.map(a=>a.pot)):rs.pot;
    const d=current&&describe(current,h),atEnd=step>=lastStep(h);
    let outcome='';
    if(atEnd&&h.status==='complete'&&Number.isFinite(h.net)&&h.heroName)outcome=h.net>0?`<p class="result pos">You won ${num(h.net)} chips</p>`:h.net<0?`<p class="result neg">You lost ${num(-h.net)} chips</p>`:'<p class="result">You broke even</p>';
    else if(atEnd&&h.status==='interrupted')outcome='<p class="muted">Recording stopped before the hand finished.</p>';
    else if(atEnd&&h.source==='table')outcome='<p class="muted">Recorded from the table; PokerNow’s log of this hand has not come in yet, so there is no result.</p>';
    else if(atEnd&&h.status!=='complete')outcome='<p class="muted">The hand was still in progress when it was saved.</p>';
    // Cards not dealt yet are outlined slots, so an empty board never looks like missing cards.
    const boardLabel=rs.board.length?rs.board.map(U.cardName).join(', '):'no cards dealt yet';
    return `<div class="stage"><h2 class="street">${esc(cap(current?.street||'preflop'))}</h2><p class="pot"><span>${awarded?'Pot awarded':'Pot'}</span><b>${num(potValue)}</b></p>
      <div class="board" role="img" aria-label="Board: ${esc(boardLabel)}">${U.cards(rs.board,'l',5)}</div>
      <div class="now" aria-live="polite">${d?`<p>${describedHTML(d)}</p>`:'<p class="muted">Only a table snapshot was captured for this hand.</p>'}${outcome}</div></div>`;
  }
  function transportHTML(h,items){
    const acts=h.actions,nav=navOf(h),n=nav.length,pos=Math.max(0,nav.indexOf(step)),last=Math.max(0,n-1),shield=prefs.reviewShield,hidden=shield&&pos<last;
    // While results are hidden the track's scale depends only on where you are, never on how long the hand is.
    // During a press the scale is frozen, so the thumb stays under the pointer; it settles on release.
    const scale=hidden?(pressed?.scale||pos+TAIL):Math.max(1,last),f=p=>Math.min(1,p/scale),at=p=>(f(p)*100).toFixed(3)+'%';
    const posOf=i=>Math.max(0,nav.indexOf(snap(h,i))),reach=hidden?pos:last;
    const chapters=STREETS.map(s=>({s,i:acts.findIndex(a=>a.street===s)})).filter(c=>c.i>=0);
    const marks=[...new Set(items.map(it=>posOf(it.step)))].filter(p=>p<=reach).map(p=>`<i class="mark" style="left:${at(p)}" title="Your decision, step ${p+1}"></i>`).join('');
    const currentStreet=acts[step]?.street||'preflop',atEnd=pos>=last&&n>1;
    // With results hidden the next button says "Next street" even when the hand is about to end; only on the river,
    // where nothing can follow and nothing leaks, does it say "End of hand".
    const streets=chapters.filter(c=>!shield||c.i<=step).map(c=>`<button type="button" data-key="street-${c.s}" data-street="${c.s}" aria-current="${c.s===currentStreet&&!(atEnd&&!shield)}">${cap(c.s)}</button>`).join('')
      +(hidden?`<button type="button" data-key="next-street" data-act="next-street">${currentStreet==='river'?'End of hand':'Next street'}</button>`:!shield&&n>1?`<button type="button" data-key="end" data-act="end" aria-current="${atEnd}">End of hand</button>`:'');
    const ctl=(act,label,ico,disabled,cls='')=>`<button class="ctl ${cls}" type="button" data-act="${act}" aria-label="${label}" title="${label}" ${disabled?'disabled':''}>${icon(ico)}</button>`;
    const off=n<2,total=hidden?'':` of ${n}`;
    const playLabel=playing?'Pause (Space)':atEnd?'Replay from the start (Space)':'Play (Space)';
    return `<div class="transport"><div class="controls">${ctl('prev','Previous step (Left arrow)','prev',pos===0)}${ctl('play',playLabel,playing?'pause':atEnd?'restart':'play',off,'play')}${ctl('next','Next step (Right arrow)','next',pos>=last)}</div>
      <div class="scrub${scrubbing||instant?' still':''}" id="scrubber" role="slider" tabindex="${off?-1:0}" aria-label="Replay position" aria-valuemin="1" aria-valuemax="${scale+1}" aria-valuenow="${pos+1}" aria-valuetext="Step ${pos+1}${total}" data-scale="${scale}"${off?' aria-disabled="true"':''} style="--f:${f(pos).toFixed(4)}"><div class="track"><div class="fill"></div>${marks}</div><div class="thumb"></div></div>
      <div class="streets" role="group" aria-label="Jump to street">${streets}</div></div>`;
  }
  const LAST={folds:'folded',checks:'checked',calls:'called',bets:'bet','raises to':'raised','posts a small blind of':'small blind','posts a big blind of':'big blind','posts an ante of':'ante','posts a dead blind of':'dead blind'};
  function seatsHTML(h,rs,positions,current){
    // Only a player's own action highlights their seat; the hand-start line names the dealer but nobody is acting.
    const showAll=!prefs.reviewShield,actor=current&&!['start','end','street','info'].includes(current.kind)?rs.actor:null;
    const rows=rs.players.map(p=>{
      const hero=p.id===h.heroId,final=h.players.find(q=>q.id===p.id)?.cards||[];
      const cards=hero&&h.heroCards?.length?h.heroCards:p.shown.length?p.shown:showAll&&final.length?final:[];
      const last=p.folded?'folded':LAST[p.lastKind]||'',inline=cards.length?U.cardsInline(cards):'';
      return `<div class="seat${p.folded?' folded':''}${actor&&actor===p.id?' acting':''}" role="row"><span class="pos" role="cell">${esc(positions[p.id]||'Seat '+p.seat)}</span><span class="who" role="cell"><b>${esc(p.name)}</b>${hero?'<span>(you)</span>':''}${last?`<span>${esc(last)}</span>`:''}${inline?`<span class="cards-inline">${inline}</span>`:''}</span><span class="num-col" role="cell">${num(p.stack)}</span><span class="num-col" role="cell">${p.streetBet?num(p.streetBet):''}</span><span class="cards cards-col" role="cell">${inline}</span></div>`;
    }).join('');
    const head='<div class="th" role="row"><span role="columnheader">Seat</span><span role="columnheader">Player</span><span class="num-col" role="columnheader">Stack</span><span class="num-col" role="columnheader">Bet</span><span class="num-col cards-col" role="columnheader">Cards</span></div>';
    return `<section aria-labelledby="seats-h"><div class="sec-head"><h2 id="seats-h">Seats</h2></div>${rows?`<div class="seats" role="table" aria-labelledby="seats-h">${head}${rows}</div>`:'<p class="fine">No player list was captured for this hand.</p>'}</section>`;
  }
  function movesHTML(h){
    const acts=h.actions,last=lastStep(h),until=prefs.reviewShield?step:last;let html='',street=null;
    acts.slice(0,until+1).forEach((a,i)=>{
      if(a.kind==='info')return;
      if(a.street!==street){street=a.street;if(a.kind!=='street'||i===0)html+=`<div class="st"><span>${esc(cap(street))}</span><span></span><span></span></div>`;}
      if(a.kind==='street'){html+=`<button type="button" class="move st" data-step="${i}" aria-current="${i===step}" aria-label="${esc(cap(a.street))}: ${esc(a.board.map(U.cardName).join(', '))}. Pot ${num(a.pot)}"><span>${esc(cap(a.street))} <span class="board-inline">${U.cardsInline(a.board)}</span></span><span></span><span class="num-col pot-after">${num(a.pot)}</span></button>`;return;}
      const d=describe(a,h),amount=a.amount&&['calls','bets','raises to','collected','returned'].includes(a.kind)?num(a.amount):'';
      html+=`<button type="button" class="move${a.playerId?'':' info'}" data-step="${i}" aria-current="${i===step}" aria-label="${esc(sentence(d))}. Pot ${num(a.pot)}"><span class="what">${describedHTML(d)}</span><span class="num-col">${amount}</span><span class="num-col pot-after">${num(a.pot)}</span></button>`;
    });
    // No count: how much is left would hint at how far the hand went.
    const more=prefs.reviewShield&&step<last;
    return `<section aria-labelledby="moves-h"><div class="sec-head"><h2 id="moves-h">Action</h2></div><div class="moves" id="moves"><div class="th" aria-hidden="true"><span></span><span class="num-col">Amount</span><span class="num-col">Pot</span></div>${html||'<p class="fine">No public actions were recorded.</p>'}</div>${more?'<p class="fog">Later actions are hidden.</p>':''}</section>`;
  }

  /* ---------- Your decisions ---------- */
  // With results hidden, a decision appears once the replay reaches it, and what you did there once it reaches that.
  const shownItems=h=>H.reviewItems(h).filter(it=>!prefs.reviewShield||it.step<=step);
  const didShown=it=>!!it.did&&(!prefs.reviewShield||it.did.step<=step);
  function chosenOf(items){
    return (point&&items.find(it=>it.point===point))||[...items].reverse().find(it=>it.step<=step)||items[0]||null;
  }
  function decisionsHTML(h){
    const head='<div class="sec-head"><h2 id="dec-h">Your decisions</h2></div>',all=H.reviewItems(h);
    if(!all.length)return `<section aria-labelledby="dec-h">${head}<p class="fine">No decision of yours was captured in this hand. Atlas captures one whenever it is your turn and your cards are visible.</p></section>`;
    const items=shownItems(h);
    // With results hidden, the number of later decisions stays hidden too.
    if(!items.length)return `<section aria-labelledby="dec-h">${head}<p class="fine">Step to your first decision to see Atlas’s play.</p></section>`;
    const chosen=chosenOf(items);
    const rows=items.map(it=>{
      const view=it.analysis?.supported?U.strategy(it.analysis,it.toCall,it.pot):null,v=didShown(it)&&view?U.verdictOf(it):null;
      const r=!view&&(solveError?.id===it.id?U.reason(solveError.reason):it.analysis?U.reason(it.analysis.reason):null);
      const state=solving===it.id?'Working out…':v?VERDICT[v.tone]:view?U.METHOD[view.method]:r?(r.tone==='wait'?'Waiting':'No advice'):'';
      return `<button type="button" class="decision" data-point="${esc(it.point)}" aria-pressed="${it===chosen}"><span class="lbl">${esc(cap(it.street))}, ${it.toCall?'facing '+num(it.toCall):'no bet to call'}</span><span class="state${v?' v-'+v.tone:''}">${esc(state)}</span><span class="sub">Pot ${num(it.pot)}, ${esc(U.timeOnly(it.at))}</span></button>`;
    }).join('');
    return `<section aria-labelledby="dec-h">${head}<div class="decisions">${rows}</div>${analysisHTML(chosen)}</section>`;
  }
  function analysisHTML(it){
    const view=it.analysis?.supported?U.strategy(it.analysis,it.toCall,it.pot):null,v=didShown(it)&&view?U.verdictOf(it):null;
    const you=didShown(it)?`<p class="you${v?' v-'+v.tone:''}">${esc(U.youVsAtlas(it,view,v))}</p>`:'';
    if(solving===it.id)return `<div class="analysis" tabindex="-1"><p class="verdict quiet">Working this spot out…</p><div class="progress" role="progressbar" aria-label="Working this spot out"></div><p class="fine">On this device, using only what was known at that moment: no later cards, reveals or results.</p>${you}</div>`;
    if(!view){
      const r=solveError?.id===it.id?U.reason(solveError.reason):it.analysis?U.reason(it.analysis.reason):null;
      if(r&&r.tone!=='wait')return `<div class="analysis" tabindex="-1"><div><p class="state-title">${esc(r.title)}</p><p class="fine">${esc(r.detail)}</p></div>${you}</div>`;
      return `<div class="analysis" tabindex="-1"><p class="verdict quiet">Waiting to work this spot out</p><p class="fine">Atlas works out one decision at a time, on this device, and your live spot always comes first.</p>${you}</div>`;
    }
    const a=it.analysis,m=a.model||{},mixed=view.shown.length>1,f=U.freq(view.top.frequency),rootPot=m.rootPot||it.pot;
    const again=`<button class="btn" type="button" data-act="analyze" title="Work this spot out again with the current Settings">${view.method==='solver'?'Solve again':'Check again'}</button>`;
    // The play's colour, as on the card: green when solved, yellow for an estimate (U.playKind).
    const kind=U.playKind(view),verdict=`<p class="verdict ${kind}"${f?` aria-label="${esc(view.top.label)}, chosen ${f} of the time"`:''}><span>${esc(view.top.label)}</span>${f?`<small>${f}</small>`:''}</p>${mixed?`<div class="mix" role="img" aria-label="Strategy: ${esc(view.shown.map(c=>c.label+' '+U.share(c.frequency)).join(', '))}">${view.shown.map(c=>`<i class="tone-${c.tone}" style="flex:${c.frequency.toFixed(4)} 1 0"></i>`).join('')}</div>`:''}`;
    // Charts (preflop), the Simple guide and the multiway model are labelled and explain themselves.
    if(view.method!=='solver'){
      const ranges=view.method==='simple'||view.method==='multiway'?`${(a.opponents||[]).map(o=>`<div class="kv"><span>${esc(o.name)}</span><b>${pct(o.fraction,0)} of hands</b><small>${esc(U.rangeSource(o))}</small></div>`).join('')}<p class="fine">${view.method==='multiway'?`The average chips of each play over ${num(a.iterations||0)} simulated deals, with folds by minimum defence, then showdown: a model, not a solved strategy.`:`Equity and pot odds over ${num(a.iterations||0)} random runouts, not a solved strategy.`}</p>`:'<p class="fine">A starting chart, not a live solve for this table.</p>';
      return `<div class="analysis" tabindex="-1">${verdict}${you}<p class="fine"><b class="${kind}">${U.METHOD[view.method]}.</b> ${esc(view.method==='chart'?view.chart+'. '+view.why:view.why)}</p>${view.note?`<p class="fine">${esc(view.note)}</p>`:''}
        <details class="more" data-key="assumptions"><summary>${icon('next')}${view.method==='chart'?'About the chart':'Estimated ranges'}</summary><div>${ranges}<div class="actions">${again}</div></div></details></div>`;
    }
    const detail=`${Number.isFinite(view.gapPercent)?`Gap ${view.gapPercent.toFixed(2)}% of the pot. `:''}${view.solvedAt?`Solved ${U.dateTime(view.solvedAt)}.`:''}`;
    return `<div class="analysis" tabindex="-1">${verdict}${you}
      <ul class="strat"><li><span></span><span class="th2">Line</span><span class="th2 fq">Frequency</span><span class="th2 ev" title="Expected chips compared with the highest-EV line. Differences inside the convergence gap show as about 0.">ΔEV</span></li>${view.choices.map(c=>`<li><span class="sw tone-${c.tone}"></span><span class="nm">${esc(c.label)}</span><span class="fq">${U.share(c.frequency)}</span><span class="ev">${U.evText(c,view,rootPot)}</span></li>`).join('')}</ul>
      <p class="fine${view.converged?'':' warn'}" title="${esc(detail)}"><b class="${kind}">Complex.</b> ${view.converged?'Converged':'Did not converge'} after ${num(view.iterations)} iterations.${view.converged?'':' Treat it as a rough guide.'}</p>${view.replayed?`<p class="fine">${esc(view.replayed)} ${esc(U.REPLAYED_WHY)}</p>`:''}${view.held?`<p class="fine">${esc(view.held)}</p>`:''}
      <details class="more" data-key="assumptions"><summary>${icon('next')}Assumptions</summary><div>${(m.ranges||[]).map(r=>`<div class="kv"><span>${esc(r.name)}, ${esc(r.position)}</span><b>${r.source==='Manual'?'Manual range':pct(r.fraction,0)+' of hands'}</b><small>${esc(U.rangeSource(r))}</small></div>`).join('')}<div class="kv"><span>Bet sizes</span><b>${esc(U.sizes(m.betSizes))}</b></div><div class="kv"><span>Raise sizes</span><b>${esc(U.sizes(m.raiseSizes))}</b></div><div class="kv"><span>Rake</span><b>${num((m.rake||0)*100)}%, cap ${num(m.rakeCap||0)}</b></div><div class="kv"><span>Pot at street start</span><b>${num(m.rootPot||0)}</b></div><div class="kv"><span>Effective stack</span><b>${num(m.effectiveStack||0)}</b></div>${detail?`<p class="fine">${esc(detail)}</p>`:''}<p class="fine">An approximate equilibrium for estimated ranges and a limited bet tree. Treat it as a study aid, not a verdict on the hand.</p><div class="actions">${again}</div></div></details></div>`;
  }
  /* The decisions of the hand you are looking at are worked out on their own, one at a time, the one you are on
   * first: no button to press. A spot waiting for the solver (your live spot comes first) is asked again a few
   * seconds later; a failure is retried once. */
  function autoAnalyze(){
    if(!record||solving||document.hidden||inSettings()||isNarrow()&&app.dataset.view!=='hand')return;
    const items=shownItems(record),chosen=items.length?chosenOf(items):null;
    const ready=it=>{if(it.analysis)return false;const a=asked.get(it.id)||{tries:0,at:0};return !a.settled&&a.tries<2&&Date.now()>=a.at;};
    const it=[chosen,...items].find(x=>x&&ready(x));if(!it)return;
    asked.set(it.id,{tries:(asked.get(it.id)?.tries||0)+1,at:0});analyze(it);
  }
  const later=(it,ms,tries)=>{asked.set(it.id,{tries,at:Date.now()+ms});setTimeout(()=>{if(record?.key===it.key&&!solving)renderHand();},ms+50);};
  async function analyze(it){
    const h=record;if(!h||!it||solving)return;
    solving=it.id;solveError=null;renderHand();let again=null;
    try{
      const p=H.decisionPoints(h).find(x=>x.id===it.point);if(!p)throw new Error('This decision is no longer in the hand');
      const options=(await chrome.storage.local.get('atlas:preferences'))['atlas:preferences']||{};
      const result=await api('archive:solve',{key:h.key,snapshotIndex:p.index,options});
      if(result?.supported)h.snapshots[p.index]={...h.snapshots[p.index],analysis:result};
      else{
        solveError={id:it.id,reason:result?.reason||'No advice for this spot'};
        // Waiting for the solver is not a failure: ask again shortly, as often as it takes. Anything else is final.
        if(U.reason(solveError.reason).tone==='wait')again=()=>later(it,4000,0);else asked.set(it.id,{tries:2,at:0,settled:true});
      }
    }catch(error){solveError={id:it.id,reason:error.message};const tries=asked.get(it.id)?.tries||1;again=()=>later(it,8000,tries);}
    finally{
      if(solving===it.id)solving=null;
      again?.();
      // Only the decision on screen is announced; the others fill in quietly.
      if(record===h){renderHand();const items=shownItems(h);if(items.length&&chosenOf(items)?.id===it.id)say(solveError?.id===it.id?U.reason(solveError.reason).title:'Atlas’s play is ready');}
    }
  }

  function noteHTML(h){
    return `<section class="note" aria-labelledby="note-h"><div class="sec-head"><h2 id="note-h"><label for="note">Notes</label></h2><span class="aside${note.status==='error'?' bad':''}" id="note-status">${esc(noteStatus())}</span></div><textarea id="note" maxlength="20000" rows="4" placeholder="What you were thinking, and what you would do next time">${esc(note.key===h.key?note.text:h.review?.note||'')}</textarea></section>`;
  }
  function noteStatus(){
    return note.status==='editing'?'Editing':note.status==='saving'?'Saving…':note.status==='error'?'Not saved yet, retrying':note.at?`Saved ${U.timeOnly(note.at)}`:'Saves as you type';
  }
  function setNoteStatus(){const el=$('note-status');if(el){el.textContent=noteStatus();el.classList.toggle('bad',note.status==='error');}}
  function detailsHTML(h){
    const points=H.decisionPoints(h).filter(p=>!prefs.reviewShield||p.step<=step);
    // Random-hand equity lives here, away from Atlas's play, and only for decisions already reached.
    const equity=points.map(p=>{const s=h.snapshots[p.index];return s?.equity?`<div class="kv"><span>Random-hand equity, ${streetName(s.board?.length||0).toLowerCase()} decision</span><b>${pct(s.equity.equity,1)}</b></div>`:'';}).join('');
    return `<section class="details"><details class="more" data-key="details-${esc(h.key)}"><summary>${icon('next')}Hand details</summary><div><div class="kv"><span>Game</span><b>${esc(h.variant||'PokerNow')}</b></div><div class="kv"><span>You played as</span><b>${esc(h.heroName||'Spectator')}</b></div><div class="kv"><span>PokerNow table</span><b>${esc(h.gameId)}</b></div><div class="kv"><span>Status</span><b>${statusWord(h)}${h.interruptionReason?', '+esc(h.interruptionReason):''}</b></div>${equity}${equity?'<p class="fine">Equity against random hands was recorded live. It is not a range estimate and never a recommendation.</p>':''}<p class="fine">Separate recording perspectives stay separate. Private cards from other sessions are never merged.</p><div class="actions"><button class="btn" type="button" data-act="export" title="Download this hand as JSON">Export this hand</button></div></div></details></section>`;
  }
  function emptyHTML(){
    if(handError)return `<div class="empty"><h2>This hand could not be opened</h2><p>${esc(handError)} Pick another hand from the list.</p></div>`;
    if(loadError&&!hands.length)return `<div class="empty"><h2>Opening your archive…</h2><p>Your saved hands could not be loaded yet. Atlas keeps trying on its own.</p></div>`;
    if(!hands.length&&!loading)return `<div class="empty"><h2>No hands yet</h2><p>Atlas saves every hand it sees while a PokerNow table is open, and keeps it here after the tab closes.</p><ol><li>Open a PokerNow game with Atlas installed.</li><li>Play. Hands save on this device and back up to your archive.</li><li>Come back here to replay them and see Atlas’s play for your decisions.</li></ol><button class="btn" type="button" data-open-settings>Restore from your cloud archive</button></div>`;
    return `<div class="empty"><h2>${loading?'Opening your archive…':'Pick a hand to review'}</h2><p>${loading?'Loading saved hands from this device.':prefs.reviewShield?'Choose a hand from the list. Later actions and the result stay hidden until you step to them.':'Choose a hand from the list.'}</p></div>`;
  }
  function renderHand({reset=false}={}){
    if(!record){U.morph(handEl,emptyHTML());return;}
    const h=record,last=lastStep(h);step=snap(h,Math.min(Math.max(0,step),last));
    const current=h.actions[step],rs=H.replayState(h,h.actions.length?step:-1),positions=H.seatPositions(h),items=shownItems(h);
    const active=document.activeElement,focused=active&&active!==handEl&&handEl.contains(active)?active:null;
    // Switching hands jumps the scrubber into place instead of gliding across from the last hand's position:
    // the new position is committed with transitions off, then they are switched back on.
    instant=reset;
    U.morph(handEl,`<div class="sheet">${headHTML(h)}<section class="replay" aria-label="Replay">${stageHTML(h,current,rs)}${transportHTML(h,items)}${seatsHTML(h,rs,positions,current)}${movesHTML(h)}</section><aside class="notebook" aria-label="Notebook">${decisionsHTML(h)}${noteHTML(h)}${detailsHTML(h)}</aside></div>`);
    if(reset){const el=$('scrubber');if(el){void el.offsetWidth;el.classList.remove('still');}instant=false;}
    autosize();
    if(reset)handEl.scrollTop=0;
    // Keep keyboard users in place when the control they were on is disabled or replaced.
    if(focused&&(!focused.isConnected||focused.disabled))(focused.dataset?.act==='analyze'?handEl.querySelector('.analysis'):$('scrubber'))?.focus({preventScroll:true});
    queueMicrotask(autoAnalyze);
  }
  // Chrome sizes the notes to their content with field-sizing; older engines get the same result here.
  function autosize(){if(fieldSizing)return;const t=$('note');if(!t)return;t.style.height='auto';t.style.height=t.scrollHeight+'px';}
  // Moving through the replay lets the chosen decision follow it again.
  function go(n){if(!record)return;point=null;step=snap(record,Math.min(Math.max(0,n),Math.max(0,record.actions.length-1)));renderHand();}
  function stop(){if(playing){clearInterval(playing);playing=null;return true;}return false;}
  function togglePlay(){
    if(!record||navOf(record).length<2)return;if(playing){stop();renderHand();return;}
    if(step>=lastStep(record))step=snap(record,0);
    playing=setInterval(()=>{if(!record||step>=lastStep(record)){stop();renderHand();}else stepBy(1);},900);renderHand();
  }
  function scrubTo(clientX){
    const el=$('scrubber');if(!el||!record)return;const nav=navOf(record);if(nav.length<2)return;
    const t=el.querySelector('.track').getBoundingClientRect(),f=Math.min(1,Math.max(0,(clientX-t.left)/Math.max(1,t.width)));
    const scale=pressed?.scale||Number(el.dataset.scale||nav.length-1);
    const next=nav[Math.min(nav.length-1,Math.round(f*scale))];if(next!==step){point=null;step=next;renderHand();}
  }

  /* ---------- Notes and stars ---------- */
  function scheduleNote(){note.text=$('note').value;note.status='editing';pendingNotes.set(note.key,note.text);setNoteStatus();autosize();clearTimeout(noteTimer);noteTimer=setTimeout(flushNote,450);}
  function flushNote(){clearTimeout(noteTimer);if(note.status==='editing'&&note.key)saveNote(note.key,note.text);}
  function applyReview(key,review){
    const brief=hands.find(h=>h.key===key);if(brief){brief.review={...review,note:String(review.note||'').slice(0,300)};brief.dirty=true;}
    if(record?.key===key)record.review=review;renderList();
  }
  /* Notes and flags keep separate save counters, so one never strands the other's status. Unsaved note text is held
   * per hand until a save succeeds, and retried even after you move to another hand. */
  async function saveNote(key,text){
    pendingNotes.set(key,text);
    const id=key+':note',seq=(saveSeq.get(id)||0)+1;saveSeq.set(id,seq);
    if(note.key===key){note.status='saving';setNoteStatus();}
    try{
      const review=await api('archive:annotate',{key,review:{note:text}});
      if(pendingNotes.get(key)===text)pendingNotes.delete(key);
      applyReview(key,review);
      if(saveSeq.get(id)!==seq||note.key!==key)return;
      note.at=review.updatedAt;
      // Text typed while this save was in flight stays "editing" and goes out with the next save.
      if(note.status==='saving'&&note.text===text){note.status='idle';say('Note saved');}
      else if(note.text!==text){note.status='editing';clearTimeout(noteTimer);noteTimer=setTimeout(flushNote,450);}
      setNoteStatus();
    }catch{
      if(note.key===key&&saveSeq.get(id)===seq){note.status='error';setNoteStatus();say('Note not saved yet. Retrying.');}
      setTimeout(()=>{const text=pendingNotes.get(key);if(text===undefined||note.key===key&&note.status==='editing')return;saveNote(key,note.key===key?note.text:text);},4000);
    }
  }
  async function saveFlag(key,patch){
    const id=key+':flags',seq=(saveSeq.get(id)||0)+1;saveSeq.set(id,seq);
    try{const review=await api('archive:annotate',{key,review:patch});if(saveSeq.get(id)!==seq)return;applyReview(key,review);if(record?.key===key)renderHand();}
    catch(error){banner(error.message);if(record?.key===key){record.review={...record.review,...Object.fromEntries(Object.entries(patch).map(([k,v])=>[k,!v]))};renderHand();}}
  }
  function toggleFlag(flag){if(!record)return;const value=!record.review?.[flag];record.review={...record.review,[flag]:value};renderHand();saveFlag(record.key,{[flag]:value});}
  function download(name,content){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([content],{type:'application/json'}));a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);}

  /* ---------- Settings ----------
   * One page for everything that is not about a hand: backup, display, the Mac helper, recorded equity, each table's
   * public log, the error log, stat definitions and the version. The card at the table keeps only what you change
   * while playing: the solver model and how the card looks. */
  const inSettings=()=>app.dataset.view==='settings';
  const TABLE_PREFIX='atlas:table:';
  let helperState={checked:false,info:null,problem:''},errorLog=null,speedLog=null,tables=null,tableMsg='',importInto='',confirmKey='',confirmTimer=0;
  // The open dropdown, the option the keyboard or pointer is on, and whether it opens upwards.
  let pick={name:'',active:'',up:false};
  const helperCurrent=()=>{const [a=0,b=0]=String(helperState.info?.version||'0').split('.').map(Number);return a>1||a===1&&b>=4;};
  const today=()=>new Date().toISOString().slice(0,10);
  const section=(id,title,intro,body)=>`<section class="set" aria-labelledby="set-${id}"><div class="set-intro"><h2 id="set-${id}">${title}</h2>${intro?`<p>${intro}</p>`:''}</div><div class="set-body">${body}</div></section>`;
  const segment=(name,label,options,current)=>`<div class="seg" role="group" aria-label="${label}">${options.map(([value,text])=>`<button type="button" data-pref="${name}" data-value="${value}" aria-pressed="${String(current)===String(value)}">${text}</button>`).join('')}</div>`;
  const line=(label,control,id='')=>`<div class="set-row"><span class="set-label"${id?` id="${id}"`:''}>${label}</span>${control}</div>`;
  // A destructive action asks for a second press within five seconds.
  function confirmed(key){
    clearTimeout(confirmTimer);
    if(confirmKey===key){confirmKey='';return true;}
    confirmKey=key;confirmTimer=setTimeout(()=>{confirmKey='';renderSettings();},5000);renderSettings();say('Press again to confirm.');return false;
  }

  /* Atlas's own dropdown: a button that opens a list. Arrow keys, Home, End and Page keys move through it, a letter
   * or digit jumps to the next option starting with it, Enter or Space chooses, Escape closes it and Tab moves on.
   * Its open state is part of the markup, so a background re-render never closes it. */
  function pickOptions(name){
    if(name==='opponents')return [['auto','Auto'],...Array.from({length:9},(_,i)=>[String(i+1),String(i+1)])];
    if(name==='import')return importGames().map(g=>[g.key,gameLabel(g)]);
    return [];
  }
  const pickValue=name=>name==='opponents'?prefs.opponents:name==='import'?(importInto||importGames()[0]?.key||''):'';
  function pickHTML(name,labelId){
    const options=pickOptions(name),value=pickValue(name),open=pick.name===name;
    const current=options.find(([v])=>String(v)===String(value))||options[0];if(!current)return '';
    const active=open?pick.active:String(current[0]),activeIndex=options.findIndex(([v])=>String(v)===active);
    return `<div class="pick" data-pick="${name}"><button type="button" class="pick-btn" id="pick-${name}" aria-haspopup="listbox" aria-expanded="${open}" aria-controls="pick-${name}-list" aria-labelledby="${labelId} pick-${name}"><span class="pick-value">${esc(current[1])}</span>${icon('collapse')}</button>`+
      `<ul class="pick-list" id="pick-${name}-list" role="listbox" tabindex="-1" aria-labelledby="${labelId}"${open?` aria-activedescendant="pick-${name}-${Math.max(0,activeIndex)}"${pick.up?' data-up':''}`:' hidden'}>${options.map(([v,text],i)=>`<li class="pick-opt" id="pick-${name}-${i}" role="option" data-value="${esc(String(v))}" aria-selected="${String(v)===String(current[0])}"${open&&i===activeIndex?' data-active':''}>${icon('check')}<span>${esc(text)}</span></li>`).join('')}</ul></div>`;
  }
  function openPick(name){
    const options=pickOptions(name);if(!options.length)return;
    const value=String(pickValue(name));
    pick={name,active:options.some(([v])=>String(v)===value)?value:String(options[0][0]),up:false};renderSettings();
    const listEl=$(`pick-${name}-list`),button=$(`pick-${name}`);if(!listEl||!button)return;
    // It opens upwards only when it would run off the bottom of the window and there is more room above.
    const r=listEl.getBoundingClientRect(),b=button.getBoundingClientRect();
    if(r.bottom>innerHeight-8&&b.top>innerHeight-b.bottom){pick.up=true;renderSettings();}
    listEl.focus({preventScroll:true});revealActive();
  }
  function closePick(refocus){const name=pick.name;if(!name)return;pick={name:'',active:'',up:false};renderSettings();if(refocus)$(`pick-${name}`)?.focus({preventScroll:true});}
  function revealActive(){settingsEl.querySelector('.pick-opt[data-active]')?.scrollIntoView({block:'nearest'});}
  async function choosePick(name,value){
    pick={name:'',active:'',up:false};
    if(name==='opponents')savePref({opponents:value});
    if(name==='import'){importInto=value;tableMsg='';}
    renderSettings();$(`pick-${name}`)?.focus({preventScroll:true});
  }

  /* Tables: each PokerNow table's public log, kept for its live stats, and the archive's tables to import into. */
  const importGames=()=>[...games].filter(g=>g?.key&&g.gameId).sort((a,b)=>(b.lastSeen||b.startedAt||0)-(a.lastSeen||a.startedAt||0));
  const startOf=id=>games.filter(g=>g.gameId===id).map(g=>g.startedAt||0).filter(Boolean).sort((a,b)=>a-b)[0]||tables?.find(t=>t.id===id)?.start||0;
  // A table is named the way the hand list names its games: by its real name, else by when it started.
  function tableName(id){const t=startOf(id),name=realName(id);return name||(t?`Game at ${U.timeOnly(t)}`:`Table ${id.slice(-5)}`);}
  function gameLabel(g){const t=startOf(g.gameId);return t?`${tableName(g.gameId)} (${U.dayLabel(t)})`:tableName(g.gameId);}
  function tableSummary(id,value){
    const entries=Array.isArray(value?.entries)?value.entries:[];let first=0,last=0,start=0;
    for(const e of entries){
      const m=/^-- starting hand #(\d+)/.exec(e?.msg||'');if(m){const n=Number(m[1]);if(!first||n<first)first=n;if(n>last)last=n;}
      const t=Number(e?.createdAt)/100;if(t>0&&(!start||t<start))start=t;
    }
    return {id,count:entries.length,first,last,start};
  }
  async function loadTables(){
    try{
      const all=chrome.storage.local.getKeys?null:await chrome.storage.local.get(null);
      const keys=(all?Object.keys(all):await chrome.storage.local.getKeys()).filter(k=>k.startsWith(TABLE_PREFIX));
      const got=all||(keys.length?await chrome.storage.local.get(keys):{});
      tables=keys.map(k=>tableSummary(k.slice(TABLE_PREFIX.length),got[k])).sort((a,b)=>b.start-a.start);
    }catch(error){tables=tables||[];tableMsg='Table data could not be read: '+error.message;}
  }
  async function loadErrors(){try{errorLog=await api('atlas:errors');}catch{errorLog=errorLog||{entries:[]};}}
  async function loadSpeed(){try{const v=(await chrome.storage.local.get('atlas:speed'))['atlas:speed'];speedLog=Array.isArray(v)?v:[];}catch{speedLog=speedLog||[];}}
  async function loadHelper(){
    try{const r=await api('atlas:helper');helperState={checked:true,info:r?.info||null,problem:r?.problem||''};}
    catch{helperState={checked:true,info:null,problem:'Not checked: Atlas’s background is not answering.'};}
  }
  async function refreshSettings(){
    await Promise.all([loadHelper(),loadErrors(),loadSpeed(),loadTables(),api('archive:status').then(s=>{status=s;renderChrome();},()=>{})]);
    if(inSettings())renderSettings();
  }

  function backupHTML(){
    const s=status||{},v=syncView(status),busy=backupBusy?' aria-disabled="true"':'';
    const detail=s.error?esc(s.error):!s.connected?'Connect your recording file to back up and restore hands.':'';
    return `<div class="status-line"><span class="dot ${v.tone}"></span><b>${esc(v.text)}</b>${detail?`<span class="detail">${detail}</span>`:''}</div>
      <div><div class="kv"><span>Hands on this device</span><b>${num(s.hands||0)}</b></div>${s.tables?`<div class="kv"><span>Tables</span><b>${num(s.tables)}</b></div>`:''}<div class="kv"><span>Waiting to back up</span><b>${num(s.pending||0)}</b></div><div class="kv"><span>Last cloud backup</span><b>${s.lastCloud?esc(U.dateTime(s.lastCloud)):'Never'}</b></div>${s.recording?'<div class="kv"><span>Recording a table now</span><b>Yes</b></div>':''}</div>
      ${s.connected?`<div class="field"><label for="atlas-name">Username</label><input id="atlas-name" type="text" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Khoi" value="${esc(s.name||'')}"></div>`:''}
      <div class="actions">${s.connected?`<button class="btn primary" type="button" data-set="sync"${busy}>Back up now</button><button class="btn" type="button" data-set="restore"${busy}>Restore from cloud</button>`:''}${!s.connected||s.error?`<button class="btn${s.connected?'':' primary'}" type="button" data-set="connect"${busy}>Connect recording file…</button>`:''}<button class="btn" type="button" data-set="export"${busy}>Export all hands</button></div>
      ${backupMsg?`<p class="fine" role="status">${esc(backupMsg)}</p>`:''}`;
  }
  function helperHTML(){
    const h=helperState.info,current=helperCurrent();
    const title=!helperState.checked?'Checking…':h?(current?'Connected':'Update available'):helperState.problem?'Needs attention':'Not installed';
    const tone=!helperState.checked?'':h?(current?'ok':'warn'):helperState.problem?'bad':'';
    const facts=h?`Version ${esc(String(h.version||'?'))}, ${num(h.threads)} threads, up to ${num(h.memoryGb)} GB`:'';
    const note=!helperState.checked?'':h?(current?'Chrome starts it when you play, and it closes a minute after the last solve.':'Run helper/install.sh from this version of Atlas to update it.'):helperState.problem?esc(helperState.problem):'Optional. It adds flop strategies and faster solves. Install it with helper/install.sh.';
    return `<div class="status-line"><span class="dot ${tone}"></span><b>${title}</b>${facts?`<span class="detail">${facts}</span>`:''}</div>${note?`<p class="fine">${note}</p>`:''}`;
  }
  // Speed: from the card's speed log, the typical (median) and slowest wait for a play on each street.
  function speedHTML(){
    if(!speedLog)return '<p class="fine">Reading…</p>';
    if(!speedLog.length)return '<p class="fine">No decisions timed yet. Each decision you face at a table shows up here.</p>';
    const recent=speedLog.slice(-100),sec=ms=>ms===null||ms===undefined?'–':(ms/1000).toFixed(1)+' s';
    const median=list=>{const s=[...list].sort((a,b)=>a-b);return s.length?s[Math.floor((s.length-1)/2)]:null;};
    const rows=['Preflop','Flop','Turn','River'].map(street=>{
      const all=recent.filter(e=>e.street===street),got=all.filter(e=>Number.isFinite(e.firstMs)).map(e=>e.firstMs);if(!all.length)return '';
      return `<tr><th scope="row">${street}</th><td>${sec(median(got))}</td><td>${sec(got.length?Math.max(...got):null)}</td><td>${num(all.length)}${all.length>got.length?` <span class="muted">(${num(all.length-got.length)} with no play)</span>`:''}</td></tr>`;}).join('');
    const latest=speedLog.slice(-25).reverse().map(e=>`<li><time>${esc(U.dateTime(e.at))}</time><span class="msg">${esc(AtlasLog.speedLine(e))}</span></li>`).join('');
    return `<table class="speed"><thead><tr><th scope="col">Street</th><th scope="col">Typical</th><th scope="col">Slowest</th><th scope="col">Decisions</th></tr></thead><tbody>${rows}</tbody></table>
      <details class="more"><summary>${icon('next')}Latest decisions</summary><ol class="log">${latest}</ol></details>`;
  }
  function tablesHTML(){
    if(!tables)return '<p class="fine">Reading…</p>';
    const rows=tables.map(t=>{const sure=confirmKey==='table:'+t.id,t0=startOf(t.id);return `<li class="tbl" data-key="tbl-${esc(t.id)}"><div class="tbl-main"><b>${esc(tableName(t.id))}</b><span>${[t0?U.dayLabel(t0):'',`${num(t.count)} log ${t.count===1?'entry':'entries'}`,t.first?`hands ${num(t.first)} to ${num(t.last)}`:''].filter(Boolean).join(', ')}</span></div><div class="tbl-acts"><button class="btn quiet" type="button" data-table-export="${esc(t.id)}">Export</button><button class="btn quiet${sure?' danger':''}" type="button" data-table-reset="${esc(t.id)}">${sure?'Press again to reset':'Reset'}</button></div></li>`;}).join('');
    const choices=pickOptions('import');
    return `${tables.length?`<ul class="tbls">${rows}</ul>`:'<p class="fine">No table’s log is kept yet. It fills in while you play.</p>'}
      ${choices.length?`<div class="set-row"><span class="set-label" id="lbl-import">Import a PokerNow log into</span><div class="set-ctl">${pickHTML('import','lbl-import')}<button class="btn" type="button" data-set="import">${icon('upload')}Choose file…</button></div></div>`:''}
      ${tableMsg?`<p class="fine" role="status">${esc(tableMsg)}</p>`:''}`;
  }
  function errorsHTML(){
    const list=errorLog?.entries||[],day=list.filter(e=>Date.now()-e.lastAt<864e5),count=level=>day.filter(e=>e.level===level).reduce((n,e)=>n+(e.count||1),0),errors=count('error'),warns=count('warn');
    const title=!errorLog?'Checking…':!errors&&!warns?'No errors in the last day':[errors?`${num(errors)} ${errors===1?'error':'errors'}`:'',warns?`${num(warns)} ${warns===1?'warning':'warnings'}`:''].filter(Boolean).join(', ')+' in the last day';
    const tone=!errorLog?'':errors?'bad':warns?'warn':'ok',recent=list.slice(-25).reverse(),sure=confirmKey==='errors';
    const items=recent.map(e=>`<li><time>${esc(U.dateTime(e.lastAt))}</time><span class="msg">${e.level==='error'?'<b>Error.</b> ':''}${esc(e.message)}${e.count>1?` <span class="muted">(${num(e.count)} times)</span>`:''}</span></li>`).join('');
    return `<div class="status-line"><span class="dot ${tone}"></span><b>${esc(title)}</b></div>
      ${recent.length?`<details class="more"><summary>${icon('next')}Latest entries</summary><ol class="log">${items}</ol></details>`:''}
      <div class="actions"><button class="btn" type="button" data-set="errors-export"${list.length?'':' disabled'}>Export error log</button><button class="btn${sure?' danger':''}" type="button" data-set="errors-clear"${list.length?'':' disabled'}>${sure?'Press again to clear':'Clear'}</button></div>
      <p class="fine">${errorLog?.helperFile?'Also written to ~/Library/Logs/Atlas Helper/atlas.log on this Mac. ':''}It never contains cards.</p>`;
  }
  function settingsHTML(){
    const version=chrome.runtime.getManifest?.().version||'';
    const glossary=`<dl class="glossary">${Object.values(PokerAtlas.definitions).map(([n,d])=>`<div><dt>${esc(n)}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl>`;
    return `<div class="set-page"><header class="set-head"><button class="btn quiet set-back" type="button" data-set="hands">${icon('back')}Hands</button><h1 id="settings-title">Settings</h1></header>
      ${section('backup','Backup','Hands save on this device, then back up to your cloud archive on their own.',backupHTML())}
      ${section('display','Display','How the journal looks. The card follows it unless its look is PokerNow.',line('Theme',segment('theme','Theme',[['paper','Paper'],['night','Night'],['system','System']],prefs.theme))+line('Suits',segment('suits','Suits',[['two','Two-colour'],['four','Four-colour']],prefs.suits)))}
      ${section('helper','Mac helper','Solves flops and bigger trees on this Mac.',helperHTML())}
      ${section('speed','Speed',`How long Atlas took to show its play, from when your turn showed, over your last 100 decisions.${errorLog?.helperFile?' Every decision is also written to atlas.log on this Mac.':''}`,speedHTML())}
      ${section('equity','Recorded equity','Your equity against random hands, saved with each decision for review. Never used as advice.',line('Simulations',segment('iterations','Simulations',[[5000,'5,000'],[10000,'10,000'],[20000,'20,000']],prefs.iterations))+line('Opponents',pickHTML('opponents','lbl-opponents'),'lbl-opponents')+'<p class="fine">Auto counts the players still in the hand.</p>')}
      ${section('tables','Table data','PokerNow’s public log for each table, used for its live stats. Resetting one never touches saved hands.',tablesHTML())}
      ${section('errors','Error log','Every failure Atlas runs into, so a problem at the table can be checked later.',errorsHTML())}
      ${section('stats','Stat definitions','How each stat in the card’s player list is counted.',glossary)}
      ${section('about','About','',`<div class="kv"><span>Atlas</span><b>Version ${esc(version)}</b></div><p class="fine">After pressing Reload in chrome://extensions, reload your PokerNow tabs so they run this version.</p>`)}</div>`;
  }
  function renderSettings(){if(inSettings())U.morph(settingsEl,settingsHTML());}
  function setView(view){
    app.dataset.view=view;const on=view==='settings';
    $('workspace').hidden=on;settingsEl.hidden=!on;$('shield').hidden=on;
    if(on)$('open-settings').setAttribute('aria-current','page');else $('open-settings').removeAttribute('aria-current');
  }
  function openSettings({push=true}={}){
    if(!inSettings()){flushNote();stop();}
    setView('settings');
    const u=new URL(location.href);u.searchParams.set('view','settings');
    if(push&&history.state?.view!=='settings')history.pushState({view:'settings',pushed:true},'',u);else history.replaceState({...history.state,view:'settings'},'',u);
    renderSettings();settingsEl.scrollTop=0;window.scrollTo(0,0);settingsEl.focus({preventScroll:true});refreshSettings();
  }
  function leaveSettings(view){
    pick={name:'',active:'',up:false};confirmKey='';setView(view);renderList();renderHand();
    const target=view==='hand'?handEl:list.querySelector('.row[aria-current="true"]')||$('search');
    target?.focus({preventScroll:true});autoAnalyze();
  }
  function closeSettings(){
    if(history.state?.view==='settings'&&history.state.pushed){history.back();return;}
    const u=new URL(location.href);u.searchParams.delete('view');
    const view=isNarrow()&&record&&u.searchParams.has('hand')?'hand':'library';
    history.replaceState({view},'',u);leaveSettings(view);
  }
  async function settingsAction(kind){
    if(kind==='hands'){closeSettings();return;}
    if(kind==='import'){$('log-file').click();return;}
    if(kind==='errors-export'){await loadErrors();download(`Atlas-error-log-${today()}.json`,JSON.stringify(errorLog?.entries||[],null,2));return;}
    if(kind==='errors-clear'){
      if(!confirmed('errors'))return;
      try{await api('atlas:errors-clear');errorLog={...errorLog,entries:[]};say('Error log cleared.');}catch(error){banner(error.message);}
      renderSettings();return;
    }
    if(backupBusy)return;
    if(kind==='connect'){$('connection-file').click();return;}
    // The busy flag is part of the markup, so re-rendering keeps every backup action disabled until this one finishes.
    backupBusy=kind;
    try{
      if(kind==='sync'){backupMsg='Backing up…';renderSettings();status=await api('archive:sync');backupMsg=status.error?status.error:status.pending?`${num(status.pending)} still waiting. Atlas keeps retrying.`:'Backup complete.';}
      if(kind==='restore'){backupMsg='Restoring from your cloud archive…';renderSettings();const r=await api('archive:restore');status=r.status;backupMsg=`Loaded ${num(r.restored)} hands from your cloud archive. Newer local notes were kept.`;await load();}
      if(kind==='export'){
        const keys=hands.map(h=>h.key),out=[];
        for(let i=0;i<keys.length;i++){if(i%25===0){backupMsg=`Preparing ${num(i)} of ${num(keys.length)} hands…`;renderSettings();}const r=await api('archive:get',{key:keys[i]});if(r)out.push(r);}
        download(`Atlas-hands-${today()}.json`,JSON.stringify({format:'pokernow-atlas-hands',version:1,exportedAt:new Date().toISOString(),hands:out},null,2));
        backupMsg=`Exported ${num(out.length)} hands as JSON. The file can include player names, your cards and notes.`;
      }
    }catch(error){backupMsg=error.message;}
    finally{backupBusy='';renderChrome();renderSettings();}
  }
  async function exportTable(id){
    try{const k=TABLE_PREFIX+id,v=(await chrome.storage.local.get(k))[k];download(`Atlas-${id}-public-log.json`,JSON.stringify(v?.entries||[],null,2));}
    catch(error){tableMsg=error.message;renderSettings();}
  }
  async function resetTable(id){
    if(!confirmed('table:'+id))return;
    try{await chrome.storage.local.remove(TABLE_PREFIX+id);tableMsg=`Live stats for ${tableName(id)} were reset. Saved hands are untouched.`;}catch(error){tableMsg=error.message;}
    await loadTables();renderSettings();
  }
  // A PokerNow log file goes into the chosen table's saved hands and its live stats.
  async function importLog(file){
    const g=importGames().find(x=>x.key===pickValue('import'));if(!g)return;
    tableMsg='Importing…';renderSettings();
    try{
      if(file.size>15000000)throw new Error('Choose a log smaller than 15 MB.');
      const entries=H.parseLogFile(await file.text(),file.name);
      await api('archive:import',{game:g.key,entries});
      const k=TABLE_PREFIX+g.gameId,prior=(await chrome.storage.local.get(k))[k]?.entries||[];
      const merged=[...new Map([...prior,...entries].map(e=>[e.createdAt,e])).values()].sort((a,b)=>Number(a.createdAt)-Number(b.createdAt));
      await chrome.storage.local.set({[k]:{version:1,entries:merged,updatedAt:Date.now()}});
      tableMsg=`Imported ${num(entries.length)} log entries into ${gameLabel(g)}.`;
      await Promise.all([loadTables(),load()]);
    }catch(error){tableMsg=error instanceof SyntaxError?'That file is not a PokerNow log.':error.message;}
    renderSettings();
  }

  /* ---------- Events ---------- */
  function toggleGame(id,open){
    const set=narrowing()?shut:opened,closed=narrowing();
    // While searching, the set holds closed games; otherwise open ones.
    const wantOpen=open??(closed?set.has(id):!set.has(id));
    if(wantOpen===closed)set.delete(id);else set.add(id);
    renderList();
  }
  list.addEventListener('click',event=>{
    const row=event.target.closest('[data-hand]');if(row){select(row.dataset.hand,{focus:false}).catch(e=>banner(e.message));return;}
    const game=event.target.closest('[data-game]');if(game){toggleGame(game.dataset.game);return;}
    const act=event.target.closest('[data-act]')?.dataset.act;
    if(act==='more'){limit+=300;renderList();}
    if(act==='clear-filters'){$('search').value='';filter='all';limit=300;shut.clear();renderList();}
  });
  list.addEventListener('keydown',event=>{
    const t=event.target;if(!t.matches?.('.row,.game-toggle'))return;
    // A game's heading opens with → and closes with ←, like a tree.
    if(t.classList.contains('game-toggle')&&(event.key==='ArrowRight'||event.key==='ArrowLeft')){event.preventDefault();toggleGame(t.dataset.game,event.key==='ArrowRight');return;}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
    // On wide screens Home and End belong to the replay, as its keys advertise.
    if((event.key==='Home'||event.key==='End')&&!isNarrow())return;
    event.preventDefault();const items=[...list.querySelectorAll('.row,.game-toggle')].filter(e=>e.getClientRects().length),i=items.indexOf(t);
    const next=items[event.key==='Home'?0:event.key==='End'?items.length-1:Math.min(items.length-1,Math.max(0,i+(event.key==='ArrowDown'?1:-1)))];
    // On narrow screens the list and the hand are separate views, so arrows only move through the list; Enter opens.
    if(next&&next!==t){items.forEach(r=>r.setAttribute('tabindex','-1'));next.setAttribute('tabindex','0');next.focus();if(!isNarrow()&&next.classList.contains('row'))select(next.dataset.hand);}
  });
  $('filters').addEventListener('click',event=>{const b=event.target.closest('[data-filter]');if(!b)return;filter=b.dataset.filter;limit=300;shut.clear();renderList();if(record)renderHand();});
  $('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{limit=300;shut.clear();renderList();if(record)renderHand();},120);});
  $('shield').addEventListener('click',()=>{savePref({reviewShield:!prefs.reviewShield});renderList();renderHand();});
  // Settings opens in place; a modified click (new tab or window) is left to the browser.
  $('open-settings').addEventListener('click',event=>{if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();if(!inSettings())openSettings();});
  document.querySelector('.brand').addEventListener('click',event=>{if(!inSettings()||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();closeSettings();});
  $('banner').addEventListener('click',event=>{if(event.target.closest('[data-act]')?.dataset.act==='dismiss')banner('');});
  handEl.addEventListener('click',event=>{
    const t=event.target.closest('button,[data-step]');if(!t||!record&&!t.hasAttribute('data-open-settings'))return;
    if(t.hasAttribute('data-open-settings')){openSettings();return;}
    if(t.dataset.step!==undefined){stop();go(Number(t.dataset.step));return;}
    if(t.dataset.street){stop();go(record.actions.findIndex(a=>a.street===t.dataset.street));return;}
    // Choosing a decision takes the replay to that moment.
    if(t.dataset.point){stop();const it=H.reviewItems(record).find(x=>x.point===t.dataset.point);if(it){step=snap(record,Math.max(0,it.step));point=it.point;renderHand();}return;}
    switch(t.dataset.act){
      case 'prev':stop();stepBy(-1);break;case 'next':stop();stepBy(1);break;
      case 'play':togglePlay();break;
      case 'next-street':{stop();const s=record.actions.findIndex((a,i)=>i>step&&a.kind==='street');go(s>=0?s:lastStep(record));break;}
      case 'end':stop();go(lastStep(record));break;
      case 'star':toggleFlag('starred');break;
      case 'export':download(`Atlas-${record.gameId}-hand-${record.number}.json`,JSON.stringify(record,null,2));break;
      case 'newer':neighbor(-1);break;case 'older':neighbor(1);break;
      case 'analyze':{const items=shownItems(record),it=items.length?chosenOf(items):null;if(it)analyze(it);break;}
      case 'back':if(history.state?.pushed)history.back();else{app.dataset.view='library';const u=new URL(location.href);u.searchParams.delete('hand');history.replaceState({view:'library'},'',u);}requestAnimationFrame(()=>list.querySelector('.row[aria-current="true"]')?.focus({preventScroll:false}));break;
    }
  });
  handEl.addEventListener('input',event=>{if(event.target.id==='note')scheduleNote();});
  handEl.addEventListener('focusout',event=>{if(event.target.id==='note')flushNote();});
  /* Scrubber. Mouse: a click glides to the step and a drag follows the pointer. Touch and pen: a vertical swipe
   * scrolls the page as usual, a horizontal swipe scrubs, and a tap jumps. */
  handEl.addEventListener('pointerdown',event=>{
    const el=event.target.closest('#scrubber');if(!el||event.button!==0||!record||el.getAttribute('aria-disabled')==='true')return;
    const wasPlaying=stop(),mouse=event.pointerType==='mouse';
    pressed={id:event.pointerId,x:event.clientX,y:event.clientY,mouse,scale:Number(el.dataset.scale)||1};
    if(mouse){event.preventDefault();el.setPointerCapture(event.pointerId);el.focus({preventScroll:true});scrubTo(event.clientX);}
    if(wasPlaying)renderHand();
  });
  handEl.addEventListener('pointermove',event=>{
    if(!pressed||event.pointerId!==pressed.id)return;
    const dx=Math.abs(event.clientX-pressed.x),dy=Math.abs(event.clientY-pressed.y);
    if(!scrubbing){
      if(pressed.mouse?dx<3:dx<6&&dy<6)return;
      if(!pressed.mouse){if(dy>=dx){pressed=null;return;}$('scrubber')?.setPointerCapture(event.pointerId);}
      scrubbing=true;renderHand();
    }
    scrubTo(event.clientX);
  });
  const release=event=>{
    if(!pressed||event.pointerId!==pressed.id)return;
    const tap=event.type==='pointerup'&&!pressed.mouse&&!scrubbing,frozen=pressed.mouse||scrubbing;
    if(tap)scrubTo(event.clientX);
    pressed=null;
    if(frozen){scrubbing=false;renderHand();}
  };
  handEl.addEventListener('pointerup',release);handEl.addEventListener('pointercancel',release);
  handEl.addEventListener('keydown',event=>{
    if(event.target.id!=='scrubber'||!record||event.metaKey||event.ctrlKey||event.altKey)return;
    const by={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1,PageUp:5,PageDown:-5}[event.key];
    if(by){event.preventDefault();stop();stepBy(by);}
    else if(event.key==='Home'){event.preventDefault();stop();go(0);}
    else if(event.key==='End'){event.preventDefault();stop();go(lastStep(record));}
    else if(event.key===' '){event.preventDefault();togglePlay();}
  });
  settingsEl.addEventListener('click',event=>{
    const opt=event.target.closest('.pick-opt');if(opt){choosePick(opt.closest('[data-pick]').dataset.pick,opt.dataset.value);return;}
    const t=event.target.closest('button');if(!t||t.disabled)return;
    if(t.classList.contains('pick-btn')){const name=t.closest('[data-pick]').dataset.pick;if(pick.name===name)closePick(true);else openPick(name);return;}
    if(t.dataset.pref){const name=t.dataset.pref;savePref({[name]:name==='iterations'?Number(t.dataset.value):t.dataset.value});renderSettings();return;}
    if(t.dataset.tableExport){exportTable(t.dataset.tableExport);return;}
    if(t.dataset.tableReset){resetTable(t.dataset.tableReset);return;}
    if(t.dataset.set)settingsAction(t.dataset.set);
  });
  settingsEl.addEventListener('keydown',event=>{
    const button=event.target.closest?.('.pick-btn');
    if(button&&(event.key==='ArrowDown'||event.key==='ArrowUp')){event.preventDefault();openPick(button.closest('[data-pick]').dataset.pick);return;}
    if(!pick.name||!event.target.closest?.('.pick-list'))return;
    const name=pick.name,options=pickOptions(name),i=Math.max(0,options.findIndex(([v])=>String(v)===pick.active));
    const move=j=>{pick.active=String(options[Math.max(0,Math.min(options.length-1,j))][0]);renderSettings();revealActive();};
    switch(event.key){
      case 'ArrowDown':event.preventDefault();move(i+1);break;
      case 'ArrowUp':event.preventDefault();if(event.altKey)choosePick(name,pick.active);else move(i-1);break;
      case 'Home':event.preventDefault();move(0);break;
      case 'End':event.preventDefault();move(options.length-1);break;
      case 'PageDown':event.preventDefault();move(i+5);break;
      case 'PageUp':event.preventDefault();move(i-5);break;
      case 'Enter':case ' ':event.preventDefault();choosePick(name,pick.active);break;
      case 'Escape':event.preventDefault();closePick(true);break;
      // Focus goes back to the dropdown's button, and Tab then moves on from there.
      case 'Tab':closePick(true);break;
      default:
        if(event.key.length===1&&!event.metaKey&&!event.ctrlKey&&!event.altKey){
          const k=event.key.toLowerCase(),n=options.length;
          for(let s=1;s<=n;s++){const o=options[(i+s)%n];if(String(o[1]).toLowerCase().startsWith(k)){move((i+s)%n);break;}}
        }
    }
  });
  settingsEl.addEventListener('pointermove',event=>{const o=event.target.closest?.('.pick-opt');if(o&&pick.name&&o.dataset.value!==pick.active){pick.active=o.dataset.value;renderSettings();}});
  // A press anywhere outside the open dropdown closes it, and so does focus moving elsewhere.
  document.addEventListener('pointerdown',event=>{if(pick.name&&!event.target.closest?.(`[data-pick="${pick.name}"]`))closePick(false);},true);
  settingsEl.addEventListener('focusout',event=>{const to=event.relatedTarget;if(pick.name&&to&&!to.closest?.(`[data-pick="${pick.name}"]`))closePick(false);});
  settingsEl.addEventListener('change',async event=>{
    if(event.target.id!=='atlas-name')return;
    try{status=await api('archive:name',{name:event.target.value});backupMsg=status.name?`Saved as ${status.name}.`:'Username cleared.';}catch(error){backupMsg=error.message;}
    renderSettings();
  });
  $('connection-file').addEventListener('change',async()=>{
    const file=$('connection-file').files[0];$('connection-file').value='';if(!file)return;
    try{if(file.size>10000)throw new Error('Choose the Atlas recording connection file (a small JSON file).');const connection=JSON.parse(await file.text());status=await api('archive:connect',{connection});backupMsg='Connected to your archive.';}
    catch(error){console.warn('Atlas connection file rejected:',error.message);backupMsg=/small JSON/.test(error.message)?error.message:'That file is not an Atlas recording connection.';}
    renderChrome();renderSettings();
  });
  $('log-file').addEventListener('change',()=>{const file=$('log-file').files[0];$('log-file').value='';if(file)importLog(file);});
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey||inSettings())return;
    const t=event.target,typing=/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable;
    if(event.key==='/'&&!typing){event.preventDefault();$('search').focus();return;}
    // Shortcuts work everywhere outside text fields, including after clicking a hand in the list.
    if(typing||!record)return;
    // On narrow screens the replay keys only apply while the hand view is showing; on a list row, Space opens the hand.
    if(isNarrow()&&app.dataset.view!=='hand')return;
    if(event.key==='ArrowRight'){event.preventDefault();stop();stepBy(1);}
    else if(event.key==='ArrowLeft'){event.preventDefault();stop();stepBy(-1);}
    else if(event.key==='Home'){event.preventDefault();stop();go(0);}
    else if(event.key==='End'){event.preventDefault();stop();go(lastStep(record));}
    else if(event.key==='j'||event.key==='J')neighbor(1);
    else if(event.key==='k'||event.key==='K')neighbor(-1);
    else if(event.key===' '&&(t===document.body||t===handEl||t.classList?.contains('row'))){event.preventDefault();togglePlay();}
  });
  addEventListener('popstate',()=>{
    const v=history.state?.view;
    if(v==='settings'||new URL(location.href).searchParams.get('view')==='settings'){if(!inSettings())openSettings({push:false});return;}
    const view=isNarrow()&&v==='hand'&&record?'hand':'library';
    if(inSettings()){leaveSettings(view);return;}
    if(isNarrow()){app.dataset.view=view;if(view==='hand')autoAnalyze();}
  });
  // Crossing into narrow (rotation, resize, zoom) shows whichever view the address names; going wide shows both.
  narrowQuery.addEventListener('change',()=>{renderChrome();if(isNarrow()&&!inSettings())app.dataset.view=record&&new URL(location.href).searchParams.has('hand')?'hand':'library';});
  darkQuery.addEventListener('change',()=>{if(prefs.theme==='system')applyPrefs();});
  addEventListener('resize',()=>{document.documentElement.style.setProperty('--mast',document.querySelector('.masthead').offsetHeight+'px');autosize();});
  addEventListener('pagehide',flushNote);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flushNote();else autoAnalyze();});
  chrome.storage.onChanged?.addListener((changes,area)=>{
    if(area!=='local')return;
    const next=changes['atlas:preferences']?.newValue;
    if(next){
      const theme=next.theme||'paper',suits=next.suits==='four'?'four':'two',eq=equityPrefs(next);
      if(theme!==prefs.theme||suits!==prefs.suits){prefs={...prefs,theme,suits};applyPrefs();}
      if(eq.iterations!==prefs.iterations||eq.opponents!==prefs.opponents){prefs={...prefs,...eq};renderSettings();}
    }
    if(changes['atlas:speed']?.newValue&&speedLog){speedLog=changes['atlas:speed'].newValue;renderSettings();}
    // A table tab saving its public log, or another journal tab importing or resetting one.
    const changed=Object.keys(changes).filter(k=>k.startsWith(TABLE_PREFIX));
    if(tables&&changed.length){
      for(const k of changed){const id=k.slice(TABLE_PREFIX.length),value=changes[k].newValue;tables=tables.filter(t=>t.id!==id);if(value)tables.push(tableSummary(id,value));}
      tables.sort((a,b)=>b.start-a.start);renderSettings();
    }
  });

  // Settings can be the first thing shown: from the card's All settings link or Chrome's Options for Atlas.
  if(params.get('view')==='settings'){setView('settings');history.replaceState({view:'settings'},'',location.href);renderSettings();refreshSettings();}
  renderChrome();renderList();renderHand();
  loadPrefs().then(load).catch(error=>{loading=false;loadError=error.message;banner('Your saved hands could not be loaded yet. Atlas keeps trying.');renderList();renderHand();clearTimeout(retryTimer);retryTimer=setTimeout(load,retryDelay);});
  setInterval(()=>api('archive:status').then(s=>{status=s;renderChrome();if(!backupBusy)renderSettings();}).catch(()=>{}),8000);
  // The helper and the error log are checked again each minute while Settings is open.
  setInterval(()=>{if(inSettings()&&!document.hidden)Promise.all([loadHelper(),loadErrors()]).then(renderSettings);},60000);
})();
