(function(root){
  'use strict';
  const number = el => { const text=el?.querySelector('.normal-value')?.textContent || el?.textContent || ''; const n=Number(text.replace(/,/g,'').match(/-?\d+(?:\.\d+)?/)?.[0]); return Number.isFinite(n)?n:0; };
  function cards(container) { return [...(container?.querySelectorAll('.card-container.flipped:not(.rabbit-hunting-card):not(.after-padding)')||[])].map(el=>{ const v=el.querySelector('.value')?.textContent?.replace('10','T'),s=el.querySelector('.suit')?.textContent; return v&&s?v+s:null; }).filter(Boolean); }
  /* Who sits in a seat. PokerNow linked each name to the player's page (/players/ID) until 16 Nov 2026; since then the
   * name is plain text and the ID comes from Atlas's page bridge (hand-number.js) as {"seat":["ID","name"]}, used only
   * while it names the player the seat shows now. */
  const PLAYER_ID=/^[\w-]{1,64}$/;
  function seatedPlayer(el,bridge) {
    const a=el.querySelector('.table-player-name a'),seat=Number(el.className.match(/table-player-(\d+)/)?.[1]);
    if(a){const id=String(a.getAttribute('href')||'').split('/').pop();return id?{id,name:a.textContent,seat}:null;}
    const name=el.querySelector('.table-player-name-text')?.textContent,known=bridge[seat];
    return name&&Array.isArray(known)&&known[1]===name&&PLAYER_ID.test(known[0])?{id:known[0],name,seat}:null;
  }
  function snapshot(doc=document) {
    let bridge=null;try{bridge=JSON.parse(doc.documentElement?.getAttribute?.('data-atlas-seats')||'null');}catch{}
    if(!bridge||typeof bridge!=='object')bridge={};
    // A table with a seat Atlas cannot identify is not read at all (unidentified says how many of the seats), so a
    // play never comes from a table with a player missing. Empty seats (.table-player-seat) are not players.
    const seated=[...doc.querySelectorAll('.table-player:not(.table-player-seat)')].map(el=>({el,who:seatedPlayer(el,bridge)})),unidentified=seated.filter(s=>!s.who).length;
    const players=(unidentified?[]:seated).map(({el,who})=>{
      const icon=el.querySelector('.table-player-status-icon'),status=icon?.textContent||'';
      // away: seated but not dealt in (waiting for the next hand, away, standing up), by the status icon's text or class.
      return {id:who.id,name:who.name,seat:who.seat,hero:el.classList.contains('you-player'),folded:el.classList.contains('fold'),active:!!el.querySelector('.table-player-cards:not(.hide-cards) .card-container')&&!el.classList.contains('fold')&&!/Waiting|Away|In Next Hand/i.test(status),hasCards:!!el.querySelector('.table-player-cards:not(.hide-cards) .card-container'),away:/waiting|away|next hand|standing|quitting/i.test(status+' '+(icon?.className||'')),stack:number(el.querySelector('.table-player-stack'))+number(el.querySelector('.table-player-stack-prize')),bet:number(el.querySelector('.table-player-bet-value')),cards:cards(el.querySelector('.table-player-cards')),el};
    });
    const hero=players.find(p=>p.hero),board=cards(doc.querySelector('.table-cards.run-1'));
    const dealer=Number(doc.querySelector('.dealer-button-ctn')?.className.match(/dealer-position-(\d+)/)?.[1]);
    const order=players.filter(p=>p.el.querySelector('.table-player-cards:not(.hide-cards) .card-container')).sort((a,b)=>a.seat-b.seat),buttonIndex=order.findIndex(p=>p.seat===dealer);
    if(buttonIndex>=0){const rotated=[...order.slice(buttonIndex),...order.slice(0,buttonIndex)];for(let i=0;i<rotated.length;i++){rotated[i].position=rotated.length===2?(i?'BB':'BTN / SB'):i===0?'BTN':i===1?'SB':i===2?'BB':i===rotated.length-1?'CO':i===rotated.length-2&&rotated.length>5?'HJ':i===3?'UTG':`UTG+${i-3}`;}}
    const total=doc.querySelector('.table-pot-size .add-on-container:not(.hidden)'), pot=number(total||doc.querySelector('.table-pot-size .main-value'));
    const blindValues=[...doc.querySelectorAll('.blind-value .chips-value')],bigBlind=number(blindValues.at(-1)),smallBlind=blindValues.length===2?number(blindValues[0]):0;
    // Whose turn it is: PokerNow marks the player to act (you or anyone else) with decision-current.
    const turn=players.filter(p=>p.el.classList.contains('decision-current')),acting=turn.length===1?turn[0].id:null;
    const actionButtons=[...doc.querySelectorAll('.game-decisions-ctn .action-buttons button')];
    const call=actionButtons.find(b=>/\bCall\b/i.test(b.textContent)&&!b.disabled), toCall=call?number(call):Math.max(0,...players.map(p=>p.bet))-(hero?.bet||0);
    const variant=doc.querySelector('.table-game-type')?.textContent||({'NLH':"No Limit Texas Hold'em"}[doc.querySelector('.game-type-ctn')?.textContent?.trim()]||''),multiBoard=doc.querySelectorAll('.table-cards .card-container.flipped').length>board.length;
    const handNumber=Number(doc.documentElement.getAttribute('data-atlas-hand-number'))||null;
    return {players,seats:seated.length,unidentified,hero,board,pot,bigBlind,smallBlind,dealerSeat:Number.isFinite(dealer)?dealer:null,acting,handNumber,toCall:Math.max(0,Math.min(toCall,hero?.stack??toCall)),yourTurn:!!hero?.active&&hero.el.classList.contains('decision-current'),variant,supported:/^(?:No Limit|Pot Limit|Limit) Texas Hold'em$/i.test(variant)&&!multiBoard,paused:!!doc.querySelector('.table-warning-ctn')?.textContent?.match(/paused/i),playing:players.some(p=>p.active)};
  }
  root.AtlasAdapter={snapshot,number,cards};
})(globalThis);
