/* MAIN-world bridge. Read only the public hand counter from PokerNow's UI props.
 * No player state, authentication, socket traffic, or cards cross this bridge. */
(() => {
  'use strict';
  function update() {
    const element=document.querySelector('.game-main-container');if(!element)return;
    const key=Object.keys(element).find(k=>k.startsWith('__reactFiber$')||k.startsWith('__reactInternalInstance$'));
    let fiber=key&&element[key];
    for(let i=0;fiber&&i<35;i++,fiber=fiber.return){
      const props=fiber.memoizedProps, number=props?.ui?.currentFrame?.gN;
      if(Number.isInteger(number)&&number>=0&&number<10000000){document.documentElement.setAttribute('data-atlas-hand-number',String(number||1));return;}
    }
  }
  update();const interval=setInterval(update,1000);
  const observer=new MutationObserver(update);observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class']});
  window.addEventListener('pagehide',event=>{if(event.persisted)return;clearInterval(interval);observer.disconnect();},{once:true});
})();
