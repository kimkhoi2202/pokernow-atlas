/* PokerNow Atlas: hand journal. Library, replay, notes and model checks for saved hands.
 * Talks to the background worker only through the archive:* messages. */
(() => {
  'use strict';
  const H=AtlasHistory,U=AtlasUI,{esc,num,pct,icon}=U;
  const $=id=>document.getElementById(id);
  const app=$('app'),list=$('list'),handEl=$('hand'),dialog=$('archive'),params=new URLSearchParams(location.search);
  const STREETS=['preflop','flop','turn','river'],cap=s=>String(s||'').replace(/^./,c=>c.toUpperCase());
  const streetName=n=>['Preflop',null,null,'Flop','Turn','River'][n]||'Decision';
  const statusWord=h=>h.status==='complete'?'Complete':h.status==='interrupted'?'Interrupted':'In progress';
  const narrowQuery=matchMedia('(max-width:48rem)'),darkQuery=matchMedia('(prefers-color-scheme: dark)');
  const isNarrow=()=>narrowQuery.matches;
  const fieldSizing=!!globalThis.CSS?.supports?.('field-sizing','content');
  const FILTERS={all:()=>true,starred:h=>!!h.review?.starred,unreviewed:h=>!h.review?.reviewed,lost:h=>h.status==='complete'&&h.net<0};
  const FILTER_LABEL=[['all','All'],['starred','Starred'],['unreviewed','To review'],['lost','Lost']];
  // While results are hidden, the scrubber shows a fixed stretch of unknown steps ahead instead of the real total.
  const TAIL=4;

  let hands=[],games=[],status=null,loading=true,loadError='',record=null,handError='',selected=params.get('hand')||null,step=0,filter='all',limit=300;
  let prefs={theme:'paper',suits:'two',reviewShield:true},playing=null,point=null,solving=null,solveError=null,selectSeq=0,dlgMessage='',dlgBusy='',searchTimer=0;
  let note={key:null,text:'',status:'idle',at:0},noteTimer=0,pressed=null,scrubbing=false,instant=false;
  const saveSeq=new Map(),pendingNotes=new Map();

  async function api(type,values={}){
    const response=await chrome.runtime.sendMessage({type,...values});
    if(!response?.ok)throw new Error(response?.error||'Atlas’s background worker is unavailable. Reload the extension and this page.');
    return response.result;
  }
  const title=id=>games.find(g=>g.gameId===id)?.title||id;
  const say=text=>{const el=$('live');el.textContent='';requestAnimationFrame(()=>{el.textContent=text;});};
  function banner(message,retry=false){const b=$('banner');b.hidden=!message;b.innerHTML=message?`<span>${esc(message)}</span>${retry?'<button class="btn" type="button" data-act="retry">Try again</button>':''}<button class="btn quiet" type="button" data-act="dismiss">Dismiss</button>`:'';}

  /* ---------- Preferences (shared with the HUD) ---------- */
  const theme=()=>prefs.theme==='system'?(darkQuery.matches?'night':'paper'):prefs.theme==='night'?'night':'paper';
  async function loadPrefs(){try{const p=(await chrome.storage.local.get('atlas:preferences'))['atlas:preferences']||{};prefs={theme:p.theme||'paper',suits:p.suits==='four'?'four':'two',reviewShield:p.reviewShield!==false};}catch{}applyPrefs();}
  async function savePref(patch){
    prefs={...prefs,...patch};applyPrefs();
    try{const current=(await chrome.storage.local.get('atlas:preferences'))['atlas:preferences']||{};await chrome.storage.local.set({'atlas:preferences':{...current,...patch}});}catch{}
  }
  function applyPrefs(){document.documentElement.dataset.theme=theme();document.documentElement.dataset.suits=prefs.suits;renderChrome();}

  /* ---------- Masthead ---------- */
  function syncView(s){
    if(!s)return {tone:loadError?'bad':'',text:loadError?'Archive unavailable':'Opening your archive…'};
    if(!s.connected)return {tone:'warn',text:'Cloud backup is off'};
    if(s.error)return {tone:'warn',text:'Backup needs attention'};
    if(s.pending)return {tone:'busy',text:`${num(s.pending)} ${s.pending===1?'hand':'hands'} waiting to back up`};
    return {tone:'ok',text:s.lastCloud?`Backed up ${U.ago(s.lastCloud)}`:'Archive connected'};
  }
  function renderChrome(){
    // Healthy backup is just a green dot on Archive; the words only appear when something needs attention.
    const v=syncView(status),line=$('sync-text'),archive=$('open-archive');
    $('sync-dot').className='dot '+v.tone;line.textContent=v.text;line.hidden=!['warn','busy','bad'].includes(v.tone);
    archive.setAttribute('aria-label',`Archive, ${v.text}`);archive.title=v.text;
    $('shield').setAttribute('aria-checked',String(prefs.reviewShield));
    const night=theme()==='night',t=$('theme');t.innerHTML=icon(night?'sun':'moon');t.setAttribute('aria-label',night?'Switch to the paper theme':'Switch to the night theme');t.title=t.getAttribute('aria-label');
    document.documentElement.style.setProperty('--mast',document.querySelector('.masthead').offsetHeight+'px');
  }

  /* ---------- Library ---------- */
  async function load(){
    try{const r=await api('archive:list');hands=r.hands;games=r.games;status=r.status;loadError='';banner('');}
    catch(error){loadError=error.message;banner(error.message,true);}
    loading=false;fillTables();renderChrome();renderList();
    if(selected&&hands.some(h=>h.key===selected)){if(!record||record.key!==selected)await select(selected,{initial:true});}
    else if(!record){selected=null;const first=flatOrder()[0];if(first&&!isNarrow())await select(first.key,{initial:true});else renderHand();}
  }
  function fillTables(){
    const sel=$('table-filter'),current=sel.value||params.get('game')||'',ids=[...new Set(hands.map(h=>h.gameId))];
    sel.innerHTML='<option value="">All tables</option>'+ids.map(id=>`<option value="${esc(id)}">${esc(title(id))}</option>`).join('');
    sel.value=ids.includes(current)?current:'';
    // A table filter only earns its place once there is more than one table.
    $('table-select').hidden=ids.length<2;
  }
  function base(){
    const q=$('search').value.toLowerCase().trim(),g=$('table-filter').value;
    return hands.filter(h=>(!g||h.gameId===g)&&(!q||`#${h.number} ${h.gameId} ${h.heroName} ${title(h.gameId)} ${h.review?.note||''}`.toLowerCase().includes(q)));
  }
  const visible=()=>base().filter(FILTERS[filter]);
  /* Display order: a day's hands grouped per table (multi-tabling interleaves them), newest group first.
   * The same order drives J/K and the newer/older buttons. */
  function ordered(){
    const groups=new Map();
    for(const h of visible()){const id=U.dayLabel(h.startedAt)+'|'+h.gameId;if(!groups.has(id))groups.set(id,{id,day:U.dayLabel(h.startedAt),gameId:h.gameId,items:[]});groups.get(id).items.push(h);}
    return [...groups.values()];
  }
  const flatOrder=()=>ordered().flatMap(g=>g.items);
  function rowHTML(h){
    const current=h.key===selected,finished=h.status==='complete'&&Number.isFinite(h.net);
    // While results are hidden the row shows nothing in the result column rather than a placeholder.
    const result=finished&&!prefs.reviewShield?`<span class="result ${h.net<0?'neg':h.net>0?'pos':''}">${U.signed(h.net)}</span>`:'';
    const meta=[`<span>${U.timeOnly(h.startedAt)}</span>`,h.status!=='complete'?`<span class="warn">${statusWord(h)}</span>`:'',h.review?.starred?'<span>Starred</span>':'',h.review?.reviewed?'<span>Reviewed</span>':'',h.review?.note?'<span>Note</span>':'',h.dirty&&status?.connected?'<span>Not backed up yet</span>':''].join('');
    return `<div role="listitem" data-key="${esc(h.key)}"><button type="button" class="row" data-hand="${esc(h.key)}" aria-current="${current}" tabindex="-1"><span class="num">#${h.number}</span><span class="cards">${h.heroCards?.length?U.cardsInline(h.heroCards):'<span class="none">No cards</span>'}</span>${result}<span class="meta">${meta}</span></button></div>`;
  }
  function renderList(){
    const rows=flatOrder();
    U.morph($('filters'),FILTER_LABEL.map(([id,label])=>`<button type="button" data-filter="${id}" aria-pressed="${filter===id}"${id==='lost'?' title="Uses hand results"':''}>${label}</button>`).join(''));
    $('count').textContent=!hands.length?'':rows.length===hands.length?num(hands.length):`${num(rows.length)} of ${num(hands.length)}`;
    list.setAttribute('aria-busy',String(loading));
    if(loading){list.innerHTML='<div class="skeleton"></div>'.repeat(6);return;}
    if(!hands.length){U.morph(list,`<div class="list-empty"><strong>${loadError?'Archive unavailable':'No hands yet'}</strong>${loadError?'Your saved hands could not be loaded.':'Hands appear here as soon as Atlas records them at a PokerNow table.'}</div>`);return;}
    if(!rows.length){U.morph(list,`<div class="list-empty"><strong>No hands match</strong>Try another search, table or filter.<br><button class="btn" type="button" data-act="clear-filters">Clear filters</button></div>`);return;}
    const shown=rows.slice(0,limit),groups=[];
    for(const h of shown){const id=U.dayLabel(h.startedAt)+'|'+h.gameId,g=groups.at(-1);if(g&&g.id===id)g.items.push(h);else groups.push({id,first:h.key,day:U.dayLabel(h.startedAt),gameId:h.gameId,items:[h]});}
    let html=groups.map(g=>`<section class="group" data-key="g-${esc(g.first)}" aria-label="${esc(g.day)}, ${esc(title(g.gameId))}"><h2 class="group-head"><span>${esc(g.day)}</span><span class="table">${esc(title(g.gameId))}</span></h2><div role="list">${g.items.map(rowHTML).join('')}</div></section>`).join('');
    if(rows.length>limit)html+=`<button class="btn more" type="button" data-act="more" data-key="more">Show ${num(Math.min(300,rows.length-limit))} more</button>`;
    U.morph(list,html);
    // Rows scrolled into view (J/K, arrows) stop below the sticky day/table heading instead of under it.
    list.style.scrollPaddingTop=Math.max(0,...[...list.querySelectorAll('.group-head')].slice(0,40).map(h=>h.offsetHeight))+4+'px';
    const rowsEls=[...list.querySelectorAll('.row')];(rowsEls.find(r=>r.getAttribute('aria-current')==='true')||rowsEls[0])?.setAttribute('tabindex','0');
  }

  /* ---------- Selecting a hand ---------- */
  async function select(key,{initial=false,focus=false,reveal=false}={}){
    flushNote();stop();
    const seq=++selectSeq;selected=key;point=null;solveError=null;solving=null;handError='';renderList();
    if(reveal)list.querySelector('.row[aria-current="true"]')?.scrollIntoView({block:'nearest'});
    let loaded;
    try{loaded=await api('archive:get',{key});}catch(error){if(seq===selectSeq){record=null;handError=error.message;renderHand();}return;}
    if(seq!==selectSeq)return;
    record=loaded;handError=loaded?'':'This hand is no longer in the archive.';step=loaded?snap(loaded,0):0;
    // A note's saved time only means something when there is a note; starring also bumps updatedAt.
    const unsaved=pendingNotes.get(key);
    note={key,text:unsaved??loaded?.review?.note??'',status:unsaved!==undefined?'editing':'idle',at:loaded?.review?.note?loaded.review.updatedAt||0:0};
    const url=new URL(location.href);url.searchParams.set('hand',key);
    if(isNarrow()&&!initial&&app.dataset.view!=='hand')history.pushState({view:'hand',pushed:true},'',url);else history.replaceState(isNarrow()?{...history.state,view:'hand'}:history.state,'',url);
    if(isNarrow()){app.dataset.view='hand';window.scrollTo(0,0);}
    renderHand({reset:true});
    if(unsaved!==undefined){clearTimeout(noteTimer);noteTimer=setTimeout(flushNote,450);}
    if(focus||isNarrow()&&!initial)handEl.focus({preventScroll:true});
  }
  function neighbor(direction){
    const rows=flatOrder(),i=rows.findIndex(h=>h.key===selected);if(i<0)return;
    const j=i+direction,next=rows[j];if(!next)return;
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
  function headHTML(h){
    const rows=flatOrder(),i=rows.findIndex(x=>x.key===h.key),newer=i>0,older=i>=0&&i<rows.length-1,r=h.review||{};
    const state=h.status==='complete'?'':`<span class="state">${statusWord(h)}</span>`;
    const net=!prefs.reviewShield&&h.status==='complete'&&Number.isFinite(h.net)&&h.heroName?`<span class="net ${h.net<0?'neg':h.net>0?'pos':''}">${U.signed(h.net)}</span>`:'';
    // Toggle labels stay the same; the pressed state shows in the icon and fill.
    return `<header class="hand-head"><div><button class="btn quiet back" type="button" data-act="back">${icon('back')}<span>All hands</span></button><h1 class="hand-title"><span class="hn">Hand ${h.number}</span>${h.heroCards?.length?`<span class="hc">${U.cards(h.heroCards,'s')}</span>`:''}${net}${state}</h1><p class="hand-sub">${esc(title(h.gameId))}, ${esc(U.dateTime(h.startedAt))}${h.heroName?'':'. Spectator view'}</p></div>
      <div class="hand-tools"><button class="btn" type="button" data-act="star" aria-pressed="${!!r.starred}">${icon('star')}<span>Star</span></button><button class="btn" type="button" data-act="reviewed" aria-pressed="${!!r.reviewed}">${icon(r.reviewed?'checkCircle':'circle')}<span>Reviewed</span></button><button class="btn" type="button" data-act="export" title="Download this hand as JSON">Export</button><span class="pager"><button class="btn quiet icon" type="button" data-act="newer" aria-label="Newer hand (K)" title="Newer hand (K)" ${newer?'':'disabled'}>${icon('prev')}</button><button class="btn quiet icon" type="button" data-act="older" aria-label="Older hand (J)" title="Older hand (J)" ${older?'':'disabled'}>${icon('next')}</button></span></div></header>`;
  }
  function stageHTML(h,current,rs){
    const upto=h.actions.slice(0,step+1),awarded=upto.some(a=>a.kind==='collected'),potValue=awarded?Math.max(0,...upto.map(a=>a.pot)):rs.pot;
    const d=current&&describe(current,h),atEnd=step>=lastStep(h);
    let outcome='';
    if(atEnd&&h.status==='complete'&&Number.isFinite(h.net)&&h.heroName)outcome=h.net>0?`<p class="result pos">You won ${num(h.net)} chips</p>`:h.net<0?`<p class="result neg">You lost ${num(-h.net)} chips</p>`:'<p class="result">You broke even</p>';
    else if(atEnd&&h.status==='interrupted')outcome='<p class="muted">Recording stopped before the hand finished.</p>';
    else if(atEnd&&h.status!=='complete')outcome='<p class="muted">The hand was still in progress when it was saved.</p>';
    return `<div class="stage"><h2 class="street">${esc(cap(current?.street||'preflop'))}</h2><p class="pot"><span>${awarded?'Pot awarded':'Pot'}</span><b>${num(potValue)}</b></p>
      <div class="board" role="img" aria-label="Board: ${rs.board.length?esc(rs.board.map(U.cardName).join(', ')):'no cards yet'}">${U.cards(rs.board,'l',5)}</div>
      <div class="now" aria-live="polite">${d?`<p>${describedHTML(d)}</p>`:'<p class="muted">Only a table snapshot was captured for this hand.</p>'}${outcome}</div></div>`;
  }
  function transportHTML(h,points){
    const acts=h.actions,nav=navOf(h),n=nav.length,pos=Math.max(0,nav.indexOf(step)),last=Math.max(0,n-1),shield=prefs.reviewShield,hidden=shield&&pos<last;
    // While results are hidden the track's scale depends only on where you are, never on how long the hand is.
    // During a press the scale is frozen, so the thumb stays under the pointer; it settles on release.
    const scale=hidden?(pressed?.scale||pos+TAIL):Math.max(1,last),f=p=>Math.min(1,p/scale),at=p=>(f(p)*100).toFixed(3)+'%';
    const posOf=i=>Math.max(0,nav.indexOf(snap(h,i))),reach=hidden?pos:last;
    const chapters=STREETS.map(s=>({s,i:acts.findIndex(a=>a.street===s)})).filter(c=>c.i>=0);
    const marks=[...new Set(points.map(pt=>posOf(pt.step)))].filter(p=>p<=reach).map(p=>`<i class="mark" style="left:${at(p)}" title="Captured decision, step ${p+1}"></i>`).join('');
    const currentStreet=acts[step]?.street||'preflop';
    // With results hidden the button says "Next street" even when the hand is about to end; only on the river,
    // where nothing can follow and nothing leaks, does it say "End of hand".
    const streets=chapters.filter(c=>!shield||c.i<=step).map(c=>`<button type="button" data-key="street-${c.s}" data-street="${c.s}" aria-current="${c.s===currentStreet}">${cap(c.s)}</button>`).join('')
      +(hidden?`<button type="button" data-key="next-street" data-act="next-street">${currentStreet==='river'?'End of hand':'Next street'}</button>`:'');
    const ctl=(act,label,ico,disabled,cls='')=>`<button class="ctl ${cls}" type="button" data-act="${act}" aria-label="${label}" title="${label}" ${disabled?'disabled':''}>${icon(ico)}</button>`;
    const off=n<2,atEnd=pos>=last&&!off,total=hidden?'':` of ${n}`;
    const playLabel=playing?'Pause (Space)':atEnd?'Replay from the start (Space)':'Play (Space)';
    return `<div class="transport"><div class="controls">${ctl('first','First step (Home)','first',pos===0)}${ctl('prev','Previous step (Left arrow)','prev',pos===0)}${ctl('play',playLabel,playing?'pause':atEnd?'restart':'play',off,'play')}${ctl('next','Next step (Right arrow)','next',pos>=last)}${ctl('last','Last step (End)','last',pos>=last)}</div>
      <div class="scrub${scrubbing||instant?' still':''}" id="scrubber" role="slider" tabindex="${off?-1:0}" aria-label="Replay position" aria-valuemin="1" aria-valuemax="${scale+1}" aria-valuenow="${pos+1}" aria-valuetext="Step ${pos+1}${total}" data-scale="${scale}"${off?' aria-disabled="true"':''} style="--f:${f(pos).toFixed(4)}"><div class="track"><div class="fill"></div>${marks}</div><div class="thumb"></div></div>
      <span class="step-count" id="step-count">${n?`Step ${pos+1}${total}`:'No steps'}</span>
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
  function noteHTML(h,done){
    // The prompts live in the placeholder, so the page carries no separate block of advice.
    const prompts=done?H.reviewPrompts(h):['Before you step ahead, write down the ranges you assigned and what your next action was meant to achieve.'];
    return `<section class="note" aria-labelledby="note-h"><div class="sec-head"><h2 id="note-h"><label for="note">Notes</label></h2><span class="aside${note.status==='error'?' bad':''}" id="note-status">${esc(noteStatus())}</span></div><textarea id="note" maxlength="20000" rows="6" placeholder="${esc(prompts.join('\n\n'))}">${esc(note.key===h.key?note.text:h.review?.note||'')}</textarea></section>`;
  }
  function noteStatus(){
    return note.status==='editing'?'Editing':note.status==='saving'?'Saving…':note.status==='error'?'Not saved yet, retrying':note.at?`Saved ${U.timeOnly(note.at)}`:'Saves as you type';
  }
  function setNoteStatus(){const el=$('note-status');if(el){el.textContent=noteStatus();el.classList.toggle('bad',note.status==='error');}}
  function modelHTML(h,points){
    const head=extra=>`<div class="sec-head"><h2>Model check</h2>${extra?`<span class="aside">${extra}</span>`:''}</div>`;
    if(!points.length)return `<section>${head()}<p class="fine">No decision with your cards was captured in this hand. Atlas captures one whenever it is your turn and your cards are visible.</p></section>`;
    const open=points.filter(p=>!prefs.reviewShield||p.step<=step);
    // With results hidden, the number of later decisions stays hidden too.
    if(!open.length)return `<section>${head()}<p class="fine">Step to a captured decision to check it against the model.</p></section>`;
    if(!point||!open.some(p=>p.id===point))point=([...open].reverse().find(p=>p.step<=step)||open[0]).id;
    const chosen=open.find(p=>p.id===point),nav=navOf(h);
    const rows=open.map(p=>{const s=h.snapshots[p.index],solved=p.analysisIndex>=0&&U.strategy(h.snapshots[p.analysisIndex].analysis,h.snapshots[p.analysisIndex].toCall,h.snapshots[p.analysisIndex].pot);
      return `<button type="button" class="decision" data-point="${esc(p.id)}" aria-pressed="${p.id===point}"><span class="lbl">${streetName(s.board?.length||0)}, ${s.toCall?'facing '+num(s.toCall):'no bet to call'}</span><span class="state ${solved?'solved':''}">${solving===p.id?'Solving…':solved?(solved.method==='solver'?'Solved':U.METHOD[solved.method]):'Not analyzed'}</span><span class="sub">Pot ${num(s.pot)}, step ${Math.max(0,nav.indexOf(snap(h,p.step)))+1}, ${esc(U.timeOnly(s.at))}</span></button>`;}).join('');
    return `<section>${head(prefs.reviewShield&&step<lastStep(h)?'':`${points.length} captured`)}<div class="decisions">${rows}</div>${analysisHTML(h,chosen)}</section>`;
  }
  function analysisHTML(h,p){
    const goto=`<button class="btn" type="button" data-act="goto-point">Go to this moment</button>`;
    if(solving===p.id)return `<div class="analysis" tabindex="-1"><p class="verdict">Solving…</p><div class="progress" role="progressbar" aria-label="Solving"></div><p class="fine">On this device, using only what was known at that moment.</p></div>`;
    if(solveError?.id===p.id){const i=U.reason(solveError.reason);return `<div class="analysis" tabindex="-1"><div><p class="state-title">${esc(i.title)}</p><p class="fine">${esc(i.detail)}</p></div><div class="actions">${goto}${i.tone==='scope'?'':`<button class="btn" type="button" data-act="analyze">Try again</button>`}</div></div>`;}
    const snapAt=p.analysisIndex>=0?h.snapshots[p.analysisIndex]:null,v=snapAt&&U.strategy(snapAt.analysis,snapAt.toCall,snapAt.pot);
    if(!v)return `<div class="analysis" tabindex="-1"><p class="fine">Solves this spot on this device using only what was known at that moment: no later cards, reveals or results.</p><div class="actions"><button class="btn primary" type="button" data-act="analyze">Analyze decision</button>${goto}</div></div>`;
    const m=snapAt.analysis.model||{},mixed=v.shown.length>1,f=U.freq(v.top.frequency),rootPot=m.rootPot||snapAt.pot;
    // Charts (preflop) and the Simple guide (equity against estimated ranges) are labelled and explain themselves.
    if(v.method!=='solver'){
      const a=snapAt.analysis;
      return `<div class="analysis" tabindex="-1"><p class="verdict"><span>${esc(v.top.label)}</span>${f?`<small>${f}</small>`:''}</p>${mixed?`<div class="mix" role="img" aria-label="Strategy: ${esc(v.shown.map(c=>c.label+' '+U.share(c.frequency)).join(', '))}">${v.shown.map(c=>`<i class="tone-${c.tone}" style="flex:${c.frequency.toFixed(4)} 1 0"></i>`).join('')}</div>`:''}
        <p class="fine"><b>${U.METHOD[v.method]}.</b> ${esc(v.method==='chart'?v.chart+'. '+v.why:v.why)}</p>${v.note?`<p class="fine">${esc(v.note)}</p>`:''}
        ${v.method==='simple'||v.method==='multiway'?`<details class="more" data-key="assumptions"><summary>${icon('next')}Estimated ranges</summary><div>${(a.opponents||[]).map(o=>`<div class="kv"><span>${esc(o.name)}</span><b>${pct(o.fraction,0)} of hands</b><small>${esc(U.rangeSource(o))}</small></div>`).join('')}<p class="fine">${v.method==='multiway'?`The average chips of each play over ${num(a.iterations||0)} simulated deals, with folds by minimum defence, then showdown: a model, not a solved strategy.`:`Equity and pot odds over ${num(a.iterations||0)} random runouts, not a solved strategy.`}</p></div></details>`:'<p class="fine">A starting chart, not a live solve for this table.</p>'}
        <div class="actions">${goto}<button class="btn" type="button" data-act="analyze" title="Check again with the current Settings">Check again</button></div></div>`;
    }
    const detail=`${Number.isFinite(v.gapPercent)?`Gap ${v.gapPercent.toFixed(2)}% of the pot. `:''}${v.solvedAt?`Solved ${U.dateTime(v.solvedAt)}.`:''}`;
    return `<div class="analysis" tabindex="-1"><p class="verdict"${f?` aria-label="${esc(v.top.label)}, chosen ${f} of the time"`:''}><span>${esc(v.top.label)}</span>${f?`<small>${f}</small>`:''}</p>${mixed?`<div class="mix" role="img" aria-label="Strategy: ${esc(v.shown.map(c=>c.label+' '+U.share(c.frequency)).join(', '))}">${v.shown.map(c=>`<i class="tone-${c.tone}" style="flex:${c.frequency.toFixed(4)} 1 0"></i>`).join('')}</div>`:''}
      <ul class="strat"><li><span></span><span class="th2">Line</span><span class="th2 fq">Frequency</span><span class="th2 ev" title="Expected chips compared with the highest-EV line. Differences inside the convergence gap show as about 0.">ΔEV</span></li>${v.choices.map(c=>`<li><span class="sw tone-${c.tone}"></span><span class="nm">${esc(c.label)}</span><span class="fq">${U.share(c.frequency)}</span><span class="ev">${U.evText(c,v,rootPot)}</span></li>`).join('')}</ul>
      <p class="fine${v.converged?'':' warn'}" title="${esc(detail)}">${v.converged?'Converged':'Did not converge'} after ${num(v.iterations)} iterations.${v.converged?'':' Treat it as a rough guide.'}</p>
      <details class="more" data-key="assumptions"><summary>${icon('next')}Assumptions</summary><div>${(m.ranges||[]).map(r=>`<div class="kv"><span>${esc(r.name)}, ${esc(r.position)}</span><b>${r.source==='Manual'?'Manual range':pct(r.fraction,0)+' of hands'}</b><small>${esc(U.rangeSource(r))}</small></div>`).join('')}<div class="kv"><span>Bet sizes</span><b>${esc(U.sizes(m.betSizes))}</b></div><div class="kv"><span>Raise sizes</span><b>${esc(U.sizes(m.raiseSizes))}</b></div><div class="kv"><span>Rake</span><b>${num((m.rake||0)*100)}%, cap ${num(m.rakeCap||0)}</b></div><div class="kv"><span>Pot at street start</span><b>${num(m.rootPot||0)}</b></div><div class="kv"><span>Effective stack</span><b>${num(m.effectiveStack||0)}</b></div>${detail?`<p class="fine">${esc(detail)}</p>`:''}<p class="fine">An approximate equilibrium for estimated ranges and a limited bet tree. Treat it as a study aid, not a verdict on the hand.</p></div></details>
      <div class="actions">${goto}<button class="btn" type="button" data-act="analyze" title="Solve again with the current Settings">Solve again</button></div></div>`;
  }
  function detailsHTML(h,points){
    let host=h.origin;try{host=new URL(h.origin).host;}catch{}
    const end=!prefs.reviewShield||step>=lastStep(h),open=points.filter(p=>!prefs.reviewShield||p.step<=step);
    // Random-hand equity lives here, away from the model output, and only for decisions already reached.
    const equity=open.map(p=>{const s=h.snapshots[p.index];return s?.equity?`<div class="kv"><span>Random-hand equity, ${streetName(s.board?.length||0).toLowerCase()} decision</span><b>${pct(s.equity.equity,1)}</b></div>`:'';}).join('');
    return `<section class="details"><details class="more" data-key="details-${esc(h.key)}"><summary>${icon('next')}Hand details</summary><div><div class="kv"><span>Game</span><b>${esc(h.variant||'PokerNow')}</b></div><div class="kv"><span>Players</span><b>${num(h.players.length)}</b></div><div class="kv"><span>You played as</span><b>${esc(h.heroName||'Spectator')}</b></div><div class="kv"><span>Table</span><b>${esc(title(h.gameId))}</b></div><div class="kv"><span>Table id</span><b>${esc(h.gameId)}</b></div><div class="kv"><span>Source</span><b>${esc(host)}</b></div>${end?`<div class="kv"><span>Original log lines</span><b>${num(h.rawEntries.length)}</b></div><div class="kv"><span>Captured table states</span><b>${num(h.snapshots.length)}</b></div>`:''}<div class="kv"><span>Status</span><b>${statusWord(h)}${h.interruptionReason?', '+esc(h.interruptionReason):''}</b></div>${equity}${equity?'<p class="fine">Equity against random hands was recorded live. It is not a range estimate and never a recommendation.</p>':''}<p class="fine">Separate recording perspectives stay separate. Private cards from other sessions are never merged.</p></div></details></section>`;
  }
  function emptyHTML(){
    if(handError)return `<div class="empty"><h2>This hand could not be opened</h2><p>${esc(handError)}</p><button class="btn" type="button" data-act="retry">Reload the archive</button></div>`;
    if(loadError&&!hands.length)return `<div class="empty"><h2>Archive unavailable</h2><p>Your saved hands could not be loaded.</p><button class="btn" type="button" data-act="retry">Try again</button></div>`;
    if(!hands.length&&!loading)return `<div class="empty"><h2>No hands yet</h2><p>Atlas saves every hand it sees while a PokerNow table is open, and keeps it here after the tab closes.</p><ol><li>Open a PokerNow game with Atlas installed.</li><li>Play. Hands save on this device and back up to your archive.</li><li>Come back here to replay, analyze and take notes.</li></ol><button class="btn" type="button" data-dlg-open>Restore from your cloud archive</button></div>`;
    return `<div class="empty"><h2>${loading?'Opening your archive…':'Pick a hand to review'}</h2><p>${loading?'Loading saved hands from this device.':'Choose a hand from the list. Later actions and the result stay hidden until you step to them.'}</p></div>`;
  }
  function renderHand({reset=false}={}){
    if(!record){U.morph(handEl,emptyHTML());return;}
    const h=record,last=lastStep(h);step=snap(h,Math.min(Math.max(0,step),last));
    const current=h.actions[step],rs=H.replayState(h,h.actions.length?step:-1),positions=H.seatPositions(h),points=H.decisionPoints(h),done=!prefs.reviewShield||step>=last;
    const active=document.activeElement,focused=active&&active!==handEl&&handEl.contains(active)?active:null,act=focused?.dataset?.act;
    // Switching hands jumps the scrubber into place instead of gliding across from the last hand's position:
    // the new position is committed with transitions off, then they are switched back on.
    instant=reset;
    U.morph(handEl,`<div class="sheet">${headHTML(h)}<section class="replay" aria-label="Replay">${stageHTML(h,current,rs)}${transportHTML(h,points)}${seatsHTML(h,rs,positions,current)}${movesHTML(h)}</section><aside class="notebook" aria-label="Notebook">${noteHTML(h,done)}${modelHTML(h,points)}${detailsHTML(h,points)}</aside></div>`);
    if(reset){const el=$('scrubber');if(el){void el.offsetWidth;el.classList.remove('still');}instant=false;}
    autosize();
    if(reset)handEl.scrollTop=0;
    // Keep keyboard users in place when the control they were on is disabled or replaced.
    if(focused&&(!focused.isConnected||focused.disabled))(act==='analyze'?handEl.querySelector('.analysis'):$('scrubber'))?.focus({preventScroll:true});
  }
  // Chrome sizes the notes to their content with field-sizing; older engines get the same result here.
  function autosize(){if(fieldSizing)return;const t=$('note');if(!t)return;t.style.height='auto';t.style.height=t.scrollHeight+'px';}
  function go(n){if(!record)return;step=snap(record,Math.min(Math.max(0,n),Math.max(0,record.actions.length-1)));renderHand();}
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
    const next=nav[Math.min(nav.length-1,Math.round(f*scale))];if(next!==step){step=next;renderHand();}
  }

  /* ---------- Notes and review flags ---------- */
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
  async function analyze(){
    const h=record,p=H.decisionPoints(h).find(x=>x.id===point);if(!h||!p||solving)return;
    solving=p.id;solveError=null;renderHand();
    try{
      const options=(await chrome.storage.local.get('atlas:preferences'))['atlas:preferences']||{};
      const result=await api('archive:solve',{key:h.key,snapshotIndex:p.index,options});
      if(record?.key!==h.key)return;
      if(result?.supported){h.snapshots[p.index]={...h.snapshots[p.index],analysis:result};}
      else solveError={id:p.id,reason:result?.reason||'No solution available'};
    }catch(error){if(record?.key===h.key)solveError={id:p.id,reason:error.message};}
    finally{if(solving===p.id)solving=null;if(record?.key===h.key){renderHand();say(solveError?.id===p.id?U.reason(solveError.reason).title:'Analysis ready');}}
  }
  function download(name,content){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([content],{type:'application/json'}));a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);}

  /* ---------- Archive dialog ---------- */
  function archiveHTML(){
    const s=status||{},v=syncView(status),busy=dlgBusy?' aria-disabled="true"':'',seg=(name,options)=>`<div class="seg" role="group" aria-label="${name==='theme'?'Theme':'Suit colours'}">${options.map(([value,label])=>`<button type="button" data-pref="${name}" data-value="${value}" aria-pressed="${prefs[name]===value}">${label}</button>`).join('')}</div>`;
    const detail=s.error?esc(s.error):!s.connected?'Connect your recording file to back up and restore hands.':'';
    return `<form method="dialog" class="dlg" tabindex="-1" autofocus${dlgBusy?' aria-busy="true"':''}><header><h2 id="archive-title">Archive</h2><button class="btn quiet icon" value="close" aria-label="Close">${icon('close')}</button></header>
      <div class="status-line"><span class="dot ${v.tone}"></span><b>${esc(v.text)}</b>${detail?`<span class="detail">${detail}</span>`:''}</div>
      <div><div class="kv"><span>Hands on this device</span><b>${num(s.hands||0)}</b></div>${s.tables?`<div class="kv"><span>Tables</span><b>${num(s.tables)}</b></div>`:''}<div class="kv"><span>Waiting to back up</span><b>${num(s.pending||0)}</b></div><div class="kv"><span>Last cloud backup</span><b>${s.lastCloud?esc(U.dateTime(s.lastCloud)):'Never'}</b></div>${s.recording?'<div class="kv"><span>Recording a table now</span><b>Yes</b></div>':''}</div>
      <div><div class="actions"><button class="btn primary" type="button" data-dlg="sync"${busy}>Back up now</button><button class="btn" type="button" data-dlg="restore"${busy}>Restore from cloud</button><button class="btn" type="button" data-dlg="connect"${busy}>Connect recording file…</button><button class="btn" type="button" data-dlg="export"${busy}>Export all hands</button></div>
      <p class="fine" id="dlg-msg" role="status"${dlgMessage?' style="margin-top:.75rem"':''}>${esc(dlgMessage)}</p></div>
      ${s.connected?`<label class="kv"><span>Username</span><input id="atlas-name" type="text" maxlength="40" autocomplete="off" placeholder="Khoi" value="${esc(s.name||'')}"></label>`:''}
      <p class="fine">Hands save on this device first, and uploads retry until they are backed up. Restoring keeps newer local notes.</p>
      <div class="display"><h3>Display</h3>${seg('theme',[['paper','Paper'],['night','Night'],['system','System']])}${seg('suits',[['two','Two-colour suits'],['four','Four-colour suits']])}</div></form>`;
  }
  function openArchive(){if(!dlgBusy)dlgMessage='';U.morph(dialog,archiveHTML());if(!dialog.open)dialog.showModal();}
  async function dialogAction(kind){
    if(dlgBusy)return;
    if(kind==='connect'){$('connection-file').click();return;}
    // The busy flag is part of the markup, so re-rendering the dialog keeps every action disabled until this one finishes.
    dlgBusy=kind;
    try{
      if(kind==='sync'){dlgMessage='Backing up…';U.morph(dialog,archiveHTML());status=await api('archive:sync');dlgMessage=status.error?status.error:status.pending?`${num(status.pending)} still waiting. Atlas keeps retrying.`:'Backup complete.';}
      if(kind==='restore'){dlgMessage='Restoring from your cloud archive…';U.morph(dialog,archiveHTML());const r=await api('archive:restore');status=r.status;dlgMessage=`Loaded ${num(r.restored)} hands from your cloud archive. Newer local notes were kept.`;await load();}
      if(kind==='export'){
        const keys=hands.map(h=>h.key),out=[];
        for(let i=0;i<keys.length;i++){if(i%25===0){dlgMessage=`Preparing ${num(i)} of ${num(keys.length)} hands…`;U.morph(dialog,archiveHTML());}const r=await api('archive:get',{key:keys[i]});if(r)out.push(r);}
        download(`Atlas-hands-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify({format:'pokernow-atlas-hands',version:1,exportedAt:new Date().toISOString(),hands:out},null,2));
        dlgMessage=`Exported ${num(out.length)} hands as JSON. The file can include player names, your cards and notes.`;
      }
    }catch(error){dlgMessage=error.message;}
    finally{dlgBusy='';renderChrome();if(dialog.open)U.morph(dialog,archiveHTML());}
  }

  /* ---------- Events ---------- */
  list.addEventListener('click',event=>{
    const row=event.target.closest('[data-hand]');if(row){select(row.dataset.hand,{focus:false}).catch(e=>banner(e.message));return;}
    const act=event.target.closest('[data-act]')?.dataset.act;
    if(act==='more'){limit+=300;renderList();}
    if(act==='clear-filters'){$('search').value='';$('table-filter').value='';filter='all';limit=300;renderList();}
    if(act==='retry'){loading=true;renderList();load();}
  });
  list.addEventListener('keydown',event=>{
    if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key)||!event.target.classList.contains('row'))return;
    // On wide screens Home and End belong to the replay, as its buttons advertise.
    if((event.key==='Home'||event.key==='End')&&!isNarrow())return;
    event.preventDefault();const rows=[...list.querySelectorAll('.row')],i=rows.indexOf(event.target);
    const next=rows[event.key==='Home'?0:event.key==='End'?rows.length-1:Math.min(rows.length-1,Math.max(0,i+(event.key==='ArrowDown'?1:-1)))];
    // On narrow screens the list and the hand are separate views, so arrows only move through the list; Enter opens.
    if(next&&next!==event.target){rows.forEach(r=>r.setAttribute('tabindex','-1'));next.setAttribute('tabindex','0');next.focus();if(!isNarrow())select(next.dataset.hand);}
  });
  $('filters').addEventListener('click',event=>{const b=event.target.closest('[data-filter]');if(!b)return;filter=b.dataset.filter;limit=300;renderList();if(record)renderHand();});
  $('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{limit=300;renderList();if(record)renderHand();},120);});
  $('table-filter').addEventListener('change',()=>{limit=300;renderList();if(record)renderHand();});
  $('shield').addEventListener('click',()=>{savePref({reviewShield:!prefs.reviewShield});renderList();renderHand();});
  $('theme').addEventListener('click',()=>savePref({theme:theme()==='night'?'paper':'night'}));
  $('open-archive').addEventListener('click',openArchive);
  $('banner').addEventListener('click',event=>{const act=event.target.closest('[data-act]')?.dataset.act;if(act==='dismiss')banner('');if(act==='retry'){banner('');loading=!hands.length;renderList();load();}});
  handEl.addEventListener('click',event=>{
    const t=event.target.closest('button,[data-step]');if(!t||!record&&!t.hasAttribute('data-dlg-open')&&t.dataset.act!=='retry')return;
    if(t.hasAttribute('data-dlg-open')){openArchive();return;}
    if(t.dataset.step!==undefined){stop();go(Number(t.dataset.step));return;}
    if(t.dataset.street){stop();go(record.actions.findIndex(a=>a.street===t.dataset.street));return;}
    if(t.dataset.point){point=t.dataset.point;solveError=solveError?.id===point?solveError:null;renderHand();return;}
    switch(t.dataset.act){
      case 'first':stop();go(0);break;case 'prev':stop();stepBy(-1);break;case 'next':stop();stepBy(1);break;case 'last':stop();go(lastStep(record));break;
      case 'play':togglePlay();break;
      case 'next-street':{stop();const s=record.actions.findIndex((a,i)=>i>step&&a.kind==='street');go(s>=0?s:lastStep(record));break;}
      case 'star':toggleFlag('starred');break;case 'reviewed':toggleFlag('reviewed');break;
      case 'export':download(`Atlas-${record.gameId}-hand-${record.number}.json`,JSON.stringify(record,null,2));break;
      case 'newer':neighbor(-1);break;case 'older':neighbor(1);break;
      case 'analyze':analyze();break;
      case 'goto-point':{const p=H.decisionPoints(record).find(x=>x.id===point);if(p){stop();go(Math.max(0,p.step));}break;}
      case 'back':if(history.state?.pushed)history.back();else{app.dataset.view='library';const u=new URL(location.href);u.searchParams.delete('hand');history.replaceState({view:'library'},'',u);}requestAnimationFrame(()=>list.querySelector('.row[aria-current="true"]')?.focus({preventScroll:false}));break;
      case 'retry':handError='';load();break;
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
  dialog.addEventListener('click',event=>{
    const t=event.target.closest('button');if(!t)return;
    if(t.dataset.dlg)dialogAction(t.dataset.dlg);
    if(t.dataset.pref){savePref({[t.dataset.pref]:t.dataset.value});U.morph(dialog,archiveHTML());}
  });
  dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
  dialog.addEventListener('change',async event=>{
    if(event.target.id!=='atlas-name')return;
    try{status=await api('archive:name',{name:event.target.value});dlgMessage=status.name?`Saved as ${status.name}.`:'Username cleared.';}catch(error){dlgMessage=error.message;}
    if(dialog.open)U.morph(dialog,archiveHTML());
  });
  $('connection-file').addEventListener('change',async()=>{
    const file=$('connection-file').files[0];$('connection-file').value='';if(!file)return;
    try{if(file.size>10000)throw new Error('Choose the Atlas recording connection file (a small JSON file).');const connection=JSON.parse(await file.text());status=await api('archive:connect',{connection});dlgMessage='Connected to your archive.';}
    catch(error){console.warn('Atlas connection file rejected:',error.message);dlgMessage=/small JSON/.test(error.message)?error.message:'That file is not an Atlas recording connection.';}
    renderChrome();if(dialog.open)U.morph(dialog,archiveHTML());
  });
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey||dialog.open)return;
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
  addEventListener('popstate',()=>{if(isNarrow())app.dataset.view=history.state?.view==='hand'&&record?'hand':'library';});
  // Crossing into narrow (rotation, resize, zoom) shows whichever view the address names; going wide shows both.
  narrowQuery.addEventListener('change',()=>{renderChrome();if(isNarrow())app.dataset.view=record&&new URL(location.href).searchParams.has('hand')?'hand':'library';});
  darkQuery.addEventListener('change',()=>{if(prefs.theme==='system')applyPrefs();});
  addEventListener('resize',()=>{document.documentElement.style.setProperty('--mast',document.querySelector('.masthead').offsetHeight+'px');autosize();});
  addEventListener('pagehide',flushNote);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flushNote();});
  chrome.storage.onChanged?.addListener((changes,area)=>{
    const next=area==='local'&&changes['atlas:preferences']?.newValue;if(!next)return;
    const theme=next.theme||'paper',suits=next.suits==='four'?'four':'two';
    if(theme!==prefs.theme||suits!==prefs.suits){prefs={...prefs,theme,suits};applyPrefs();}
  });

  renderChrome();renderList();renderHand();
  loadPrefs().then(load).catch(error=>{loading=false;loadError=error.message;banner(error.message,true);renderList();renderHand();});
  setInterval(()=>api('archive:status').then(s=>{status=s;renderChrome();if(dialog.open&&!dlgBusy)U.morph(dialog,archiveHTML());}).catch(()=>{}),8000);
})();
