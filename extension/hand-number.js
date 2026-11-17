/* MAIN-world bridge. Reads two public things from PokerNow's UI props: the hand counter, and the player ID of each
 * occupied seat. PokerNow printed that ID in the link on every player's name until 16 Nov 2026; its table now shows
 * names as plain text. It is the ID PokerNow's public log gives each player ("Name @ ID").
 * No other player state, authentication, socket traffic, or cards cross this bridge. */
(() => {
  'use strict';
  const fiberOf=element=>{const key=Object.keys(element).find(k=>k.startsWith('__reactFiber$')||k.startsWith('__reactInternalInstance$'));return key?element[key]:null;};
  function handNumber() {
    const element=document.querySelector('.game-main-container');if(!element)return;
    let fiber=fiberOf(element);
    for(let i=0;fiber&&i<35;i++,fiber=fiber.return){
      const props=fiber.memoizedProps, number=props?.ui?.currentFrame?.gN;
      if(Number.isInteger(number)&&number>=0&&number<10000000){document.documentElement.setAttribute('data-atlas-hand-number',String(number||1));return;}
    }
  }
  /* Who sits where, as {"seat":["player ID","name"]}. A seat is listed only when the props that carry its ID name the
   * player the page shows in it: React keeps two copies of a component's props and the one an element points at can be
   * a render behind, so both are tried, and a seat that just changed hands never keeps the last player's ID. */
  let written='{}';
  function seats() {
    const map={};
    for(const element of document.querySelectorAll('.table-player:not(.table-player-seat)')){
      const seat=element.className.match(/table-player-(\d+)/)?.[1],shown=element.querySelector('.table-player-name-text')?.textContent;
      if(!seat||!shown)continue;
      let fiber=fiberOf(element);
      search:for(let i=0;fiber&&i<4;i++,fiber=fiber.return)for(const copy of [fiber,fiber.alternate]){
        const player=copy?.memoizedProps?.player;
        if(player&&typeof player.id==='string'&&/^[\w-]{1,64}$/.test(player.id)&&player.name===shown){map[seat]=[player.id,shown];break search;}
      }
    }
    const text=JSON.stringify(map);
    if(text!==written){written=text;document.documentElement.setAttribute('data-atlas-seats',text);}
  }
  function update() {try{handNumber();}catch{}try{seats();}catch{}}
  update();const interval=setInterval(update,1000);
  const observer=new MutationObserver(update);observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class']});
  window.addEventListener('pagehide',event=>{if(event.persisted)return;clearInterval(interval);observer.disconnect();},{once:true});
})();
