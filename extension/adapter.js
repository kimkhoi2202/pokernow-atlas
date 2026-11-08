(function(root){
  'use strict';
  const number = el => { const text=el?.querySelector('.normal-value')?.textContent || el?.textContent || ''; const n=Number(text.replace(/,/g,'').match(/-?\d+(?:\.\d+)?/)?.[0]); return Number.isFinite(n)?n:0; };
  function cards(container) { return [...(container?.querySelectorAll('.card-container.flipped:not(.rabbit-hunting-card):not(.after-padding)')||[])].map(el=>{ const v=el.querySelector('.value')?.textContent?.replace('10','T'),s=el.querySelector('.suit')?.textContent; return v&&s?v+s:null; }).filter(Boolean); }
  function snapshot(doc=document) {
    const players=[...doc.querySelectorAll('.table-player:not(.table-player-seat)')].filter(el=>el.querySelector('.table-player-name a')).map(el=>{
      const a=el.querySelector('.table-player-name a'),icon=el.querySelector('.table-player-status-icon'),status=icon?.textContent||'';
      // away: seated but not dealt in (waiting for the next hand, away, standing up), by the status icon's text or class.
      return {id:a.getAttribute('href').split('/').pop(),name:a.textContent,seat:Number(el.className.match(/table-player-(\d+)/)?.[1]),hero:el.classList.contains('you-player'),folded:el.classList.contains('fold'),active:!!el.querySelector('.table-player-cards:not(.hide-cards) .card-container')&&!el.classList.contains('fold')&&!/Waiting|Away|In Next Hand/i.test(status),hasCards:!!el.querySelector('.table-player-cards:not(.hide-cards) .card-container'),away:/waiting|away|next hand|standing|quitting/i.test(status+' '+(icon?.className||'')),stack:number(el.querySelector('.table-player-stack'))+number(el.querySelector('.table-player-stack-prize')),bet:number(el.querySelector('.table-player-bet-value')),cards:cards(el.querySelector('.table-player-cards')),el};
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
    return {players,hero,board,pot,bigBlind,smallBlind,dealerSeat:Number.isFinite(dealer)?dealer:null,acting,handNumber,toCall:Math.max(0,Math.min(toCall,hero?.stack??toCall)),yourTurn:!!hero?.active&&hero.el.classList.contains('decision-current'),variant,supported:/^(?:No Limit|Pot Limit|Limit) Texas Hold'em$/i.test(variant)&&!multiBoard,paused:!!doc.querySelector('.table-warning-ctn')?.textContent?.match(/paused/i),playing:players.some(p=>p.active)};
  }
  root.AtlasAdapter={snapshot,number,cards};
})(globalThis);
