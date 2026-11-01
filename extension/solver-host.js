/* Offscreen document: computation stays on this device in a disposable worker. */
let worker=null,pending=null;
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message.type!=='solver:run'||sender.id!==chrome.runtime.id)return;
  if(pending){respond({ok:false,error:'Another solve is running. Try again shortly.'});return;}
  worker=new Worker('solver-worker.js',{type:'module'});
  const finish=response=>{clearTimeout(pending?.timer);worker?.terminate();worker=null;pending=null;respond(response);};
  pending={timer:setTimeout(()=>finish({ok:false,error:'Solve exceeded 25 seconds. Narrow the ranges or tree.'}),25000)};
  worker.onmessage=e=>finish(e.data);
  worker.onerror=e=>finish({ok:false,error:e.message||'Solver worker failed'});
  worker.postMessage({input:message.input});return true;
});
