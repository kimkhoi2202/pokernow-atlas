/* Development harness only: the real archive, recorder and solver code with a local,
 * simulated Chrome/cloud transport. Never part of the extension package's runtime. */
(() => {
  const params=new URLSearchParams(location.search),stress=Math.min(3000,Math.max(0,Number(params.get('stress'))||0));
  const listeners=[],db=new AtlasArchiveDB(stress?'PokerNowAtlasPreviewStress':'PokerNowAtlasPreviewArchive');
  const store={};let tableUrl=location.origin+'/games/atlas-preview';
  const cloudKey=stress?'atlas:preview-stress-cloud':'atlas:preview-cloud',token='atlas_'+'p'.repeat(43),cloudEndpoint='https://frugal-mongoose-110.convex.site';
  const storageKey=k=>stress&&/^atlas:(recorders|closed-jobs|lastCloud|cloud)$/.test(k)?'stress:'+k:k;
  // Simulated cloud archive in its own IndexedDB (no localStorage quota limits).
  let cloudDB;
  const cloud=()=>cloudDB||=new Promise((resolve,reject)=>{const r=indexedDB.open(cloudKey,1);r.onupgradeneeded=()=>{for(const n of ['hands','games'])r.result.createObjectStore(n,{keyPath:'key'});};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  async function cloudOp(store,mode,fn){const db=await cloud();return new Promise((resolve,reject)=>{const tx=db.transaction(store,mode),req=fn(tx.objectStore(store));let value;if(req)req.onsuccess=()=>value=req.result;tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error);});}
  const changeListeners=[];
  // Like Chrome: get(null) and getKeys() cover every key, and set and remove both tell onChanged listeners.
  const allKeys=()=>[...new Set([...Object.keys(store),...Object.keys(localStorage)])].filter(k=>/^atlas:/.test(k));
  const read=k=>store[storageKey(k)]??JSON.parse(localStorage.getItem(storageKey(k))||'null');
  const mock={storage:{local:{
      get:async keys=>Object.fromEntries((keys==null?allKeys():typeof keys==='string'?[keys]:keys).map(k=>[k,read(k)]).filter(([,v])=>v!==null)),
      getKeys:async()=>allKeys(),
      set:async values=>{const changes={};for(const [k,v] of Object.entries(values)){changes[k]={newValue:v};store[storageKey(k)]=v;try{localStorage.setItem(storageKey(k),JSON.stringify(v));}catch{}}changeListeners.forEach(f=>f(changes,'local'));},
      remove:async keys=>{const changes={};for(const k of [].concat(keys)){changes[k]={oldValue:read(k)};delete store[storageKey(k)];localStorage.removeItem(storageKey(k));}changeListeners.forEach(f=>f(changes,'local'));}},
      onChanged:{addListener:f=>changeListeners.push(f)}},
    runtime:{id:'atlas-preview',getURL:path=>location.origin+'/extension/'+path,getManifest:()=>({version:window.__atlasVersion||''}),onMessage:{addListener:f=>listeners.push(f)}},
    tabs:{get:async()=>({url:tableUrl}),sendMessage:async(id,msg)=>{for(const f of listeners)f(msg);}}};
  async function transport(url,options={}){
    if(String(url).includes('.private/'))return new Response(null,{status:404});
    if(String(url).startsWith(cloudEndpoint)){
      const body=JSON.parse(options.body||'{}');
      if(String(url).endsWith('/v1/archive'))return Response.json({hands:await cloudOp('hands','readonly',s=>s.getAll()),games:await cloudOp('games','readonly',s=>s.getAll()),done:true,cursor:null});
      await cloudOp('hands','readwrite',s=>{for(const h of body.hands)s.put(h);});await cloudOp('games','readwrite',s=>{for(const g of body.games)s.put(g);});
      return Response.json({acknowledged:body.hands.map(h=>h.key),games:body.games.map(g=>g.key),savedAt:Date.now()});
    }
    return fetch(url,options);
  }
  // Same contract and 25-second guard as solver-host.js, without an offscreen document.
  window.runAtlasSolver=async prepared=>{
    if(!prepared.supported)return prepared;
    const result=await new Promise((resolve,reject)=>{
      const worker=new Worker('/extension/solver-worker.js',{type:'module'});
      const timer=setTimeout(()=>{worker.terminate();reject(new Error('Solve exceeded 25 seconds. Narrow the ranges or tree.'));},25000);
      worker.onmessage=e=>{clearTimeout(timer);worker.terminate();e.data.ok?resolve(e.data.result):reject(new Error(e.data.error));};
      worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(new Error(e.message||'Solver worker failed'));};
      worker.postMessage({input:prepared.input});
    });
    return {...result,supported:true,model:prepared.model,solvedAt:Date.now()};
  };
  const recorder=new AtlasRecorder({db,chrome:mock,fetch:transport});
  const origin=location.origin,heroId='yBVkcZtgdn',heroName='Atlas Test';
  const ready=(async()=>{
    await recorder.ready;
    await mock.storage.local.set({'atlas:cloud':{version:1,deployment:'frugal-mongoose-110',endpoint:cloudEndpoint,token}});
    if(stress){if(!(await db.counts()).hands)await seedStress(stress);}
    else{
      const logs=[...await (await fetch('/tests/preview/session.json')).json(),...await (await fetch('/tests/hand5-complete.json')).json()];await recorder.ingest({origin,gameId:'atlas-preview',entries:logs,heroId,heroName});
      // Captured decisions for hand #5's turn and river, as the live HUD would have recorded them
      // (your cards, board, pot and a random-hand equity estimate). No solver output is pre-filled.
      const decision=(board,createdAt)=>{const sim=PokerAtlas.simulate({hole:['Qh','5h'],board,opponents:1,iterations:5000});return {origin,gameId:'atlas-preview',handNumber:5,heroId,heroName,hole:['Qh','5h'],board,pot:40,toCall:0,yourTurn:true,position:'BTN / SB',bigBlind:20,variant:"No Limit Texas Hold'em",tableName:'Owner: Atlas Test',players:[{id:heroId,name:heroName,seat:1,stack:1980,bet:0,folded:false,active:true,cards:['Qh','5h'],position:'BTN / SB'},{id:'lYoq2R_pgH',name:'River Test',seat:2,stack:1980,bet:0,folded:false,active:true,cards:[],position:'BB'}],analysis:null,equity:{equity:sim.equity,win:sim.win,tie:sim.tie,loss:sim.loss,iterations:sim.iterations},at:Math.floor(createdAt/100)+400,id:'fixture-hand5-'+board.length};};
      const prior=await db.get('hands',AtlasHistory.key(origin,'atlas-preview',5,heroId));
      if(!prior?.data.snapshots?.length)for(const frame of [decision(['8h','9d','8s','Jd'],179284874782400),decision(['8h','9d','8s','Jd','Ah'],179284877403800)])await recorder.save(AtlasHistory.fromObservation(frame));
    }
    await recorder.flush();
  })();
  recorder.onError=entry=>AtlasLog.record(entry);
  async function handle(message){await ready;const type=message.type;
    // Atlas's error log, as the background worker keeps it (no helper file here).
    if(type==='atlas:log'){const e=message.entry||{};await AtlasLog.record({level:e.level,source:'table'+(e.source?' · '+e.source:''),message:e.message,detail:e.detail});return true;}
    if(type==='atlas:speed')return !!(await AtlasLog.speed(message.entry||{}));
    if(type==='atlas:errors')return {entries:await AtlasLog.entries(),helperFile:false};
    if(type==='atlas:errors-clear'){await AtlasLog.clear();return {entries:[]};}
    // The HUD's review of your decisions, as background.js answers it.
    if(type==='atlas:decisions'){const items=[],recent=(await db.summary('atlas-preview')).filter(h=>h.heroId===heroId).slice(0,25).reverse();for(const h of recent){const record=(await db.get('hands',h.key))?.data;if(record)items.push(...AtlasHistory.reviewItems(record));}return {decisions:items.slice(-60)};}
    if(type==='atlas:decision-review'){const record=(await db.get('hands',message.key))?.data;if(!record)throw new Error('Hand not found');return solveAtlasDecision(recorder,{record,snapshotIndex:Number(message.snapshotIndex),options:message.options||{},hud:true});}
    if(type==='atlas:simulate')return PokerAtlas.simulate(message.input);
    if(type==='atlas:observe'){tableUrl=message.frame.origin+'/games/'+message.frame.gameId;return recorder.observe(1,message.frame);}
    // QA hook: window.__solveDelay holds the next full solve back (a slow solve for a spot you then leave).
    if(type==='atlas:solve'&&window.__solveDelay&&!message.quick&&!message.interim){const d=window.__solveDelay;window.__solveDelay=0;await new Promise(r=>setTimeout(r,d));}
    if(type==='atlas:solve')return solveAtlasDecision(recorder,{source:{origin,gameId:'atlas-preview'},tracker:recorder.trackers[1],state:message.state,options:message.options,table:message.table||null,quick:message.quick===true,interim:message.interim===true,waitPresolve:message.waitPresolve===true});
    if(type==='atlas:presolve')return presolveAtlasDecision(recorder,{source:{origin,gameId:'atlas-preview'},tracker:recorder.trackers[1],state:message.state,options:message.options,table:message.table||null});
    if(type==='atlas:sync-table'){await recorder.poll({urgent:!!message.urgent});const rows=(await db.all('hands')).filter(r=>r.data.gameId==='atlas-preview');return {entries:rows.flatMap(r=>r.data.rawEntries),status:await recorder.status('atlas-preview')};}
    if(type==='atlas:record-log')return recorder.ingest({origin,gameId:'atlas-preview',entries:message.entries,heroId,heroName});
    if(type==='atlas:history-list')return {hands:(await db.summary('atlas-preview')).slice(0,30),status:await recorder.status('atlas-preview')};
    if(type==='atlas:open-review'){window.open('/extension/review.html?'+(message.view==='settings'?'view=settings&':'')+'game=atlas-preview'+(message.hand?'&hand='+encodeURIComponent(message.hand):''),'_blank');return {opened:true};}
    // No Mac helper in the fixture unless a check sets one.
    if(type==='atlas:helper')return {info:window.__atlasHelper||null,problem:''};
    if(type==='archive:list')return {hands:await db.summary(message.gameId||null),games:(await db.all('games')).map(g=>g.data),status:await recorder.status()};
    if(type==='archive:get')return (await db.get('hands',message.key))?.data||null;
    // QA hook: window.__annotateDelay simulates a slow (waking) background worker.
    if(type==='archive:annotate'){if(window.__annotateDelay)await new Promise(r=>setTimeout(r,window.__annotateDelay));return recorder.annotate(message.key,message.review||{});}
    if(type==='archive:status')return recorder.status();
    if(type==='archive:sync'){await recorder.flush();return recorder.status();}
    if(type==='archive:restore')return {...await recorder.restore(),status:await recorder.status()};
    if(type==='archive:solve'){const record=(await db.get('hands',message.key))?.data;if(!record)throw new Error('Hand not found');return solveAtlasDecision(recorder,{record,snapshotIndex:message.snapshotIndex,options:message.options});}
    if(type==='archive:connect')return recorder.configure(message.connection);
    if(type==='archive:import'){const g=(await db.get('games',String(message.game||'')))?.data;if(!g)throw new Error('Choose a table to import into');const entries=Array.isArray(message.entries)?AtlasHistory.safeEntries(message.entries):[];if(!entries.length)throw new Error('No supported public log entries found');return recorder.ingest({origin:g.origin,gameId:g.gameId,entries,heroId:g.heroId||null});}
    throw new Error('Preview operation unavailable');
  }
  mock.runtime.sendMessage=async message=>{try{return {ok:true,result:await handle(message)};}catch(error){return {ok:false,error:error.message};}};
  window.chrome=mock;
  window.__atlasPreview={recorder,db,ready,forcePoll:async()=>{for(const t of Object.values(recorder.trackers))t.lastPoll=0;await recorder.poll();}};

  /* ---- Stress library: many varied, internally consistent hands from a seeded simulator ---- */
  async function seedStress(count){
    let seed=20261024;const rng=()=>((seed=(seed*1664525+1013904223)>>>0)/4294967296),pick=a=>a[Math.floor(rng()*a.length)];
    const tables=[
      {gameId:'pglStressHomeGame01',title:'Owner: Atlas Test'},
      {gameId:'pglStressLongTitle02',title:'Thursday Night Home Game — Deep-Stacked Practice Table With An Unusually Long Name That Keeps On Going'},
      {gameId:'pglStressHighStakes3',title:'Owner: Maximilian-Alexander Featherstonehaugh'}];
    const cast=[{id:'lYoq2R_pgH',name:'River Test'},{id:'Xq9LongNm1',name:'ThisIsAnExtremelyLongPokerNowNicknameWithoutAnySpacesAtAll'},{id:'Kx2Ana88aa',name:'Ana Lucía Domínguez-Ferreira'},{id:'Pz3Bob7777',name:'Bob'},{id:'Qw4Chen555',name:'陈小龙 (Chen)'},{id:'Rt5Dee0000',name:'Dee'}];
    const ranks='23456789TJQKA',suits='cdhs',glyph={c:'♣',d:'♦',h:'♥',s:'♠'},text=c=>(c[0]==='T'?'10':c[0])+glyph[c[1]];
    let clock=Date.now()-count*95000;
    for(const t of tables)await db.put('games',{key:AtlasHistory.gameKey(origin,t.gameId),data:{key:AtlasHistory.gameKey(origin,t.gameId),gameId:t.gameId,origin,title:t.title,heroId,startedAt:clock,lastSeen:clock,closedAt:clock,status:'closed',updatedAt:clock},dirty:false,version:1});
    const numbers={};
    for(let i=0;i<count;i++){
      const table=tables[i%7===0?1:i%5===0?2:0],deep=table.gameId.endsWith('3'),bb=deep?50000:20,n=numbers[table.gameId]=(numbers[table.gameId]||0)+1;
      const others=[...cast].sort(()=>rng()-.5).slice(0,1+Math.floor(rng()*(i%4===0?5:2)));
      const seats=[{id:heroId,name:heroName},...others].map((p,s)=>({...p,seat:s+1,stack:deep?Math.round((200+rng()*400))*bb:Math.round(1500+rng()*1500),invested:0,bet:0,folded:false}));
      const deck=[];for(const r of ranks)for(const s of suits)deck.push(r+s);for(let k=deck.length-1;k>0;k--){const j=Math.floor(rng()*(k+1));[deck[k],deck[j]]=[deck[j],deck[k]];}
      seats.forEach(p=>p.hole=[deck.pop(),deck.pop()]);
      const lines=[],dealer=seats[i%seats.length],tag=p=>`"${p.name} @ ${p.id}"`;let pot=0,ended=false;
      lines.push(`-- starting hand #${n} (id: stress${i}) No Limit Texas Hold'em (dealer: ${tag(dealer)}) --`);
      lines.push('Player stacks: '+seats.map(p=>`#${p.seat} ${tag(p)} (${p.stack})`).join(' | '));
      const order=[...seats.slice(seats.indexOf(dealer)+1),...seats.slice(0,seats.indexOf(dealer)+1)],heads=seats.length===2;
      const sb=heads?dealer:order[0],bigb=heads?order[0]:order[1];
      const put=(p,to)=>{const add=Math.min(p.stack,to-p.bet);p.stack-=add;p.invested+=add;p.bet+=add;pot+=add;};
      put(sb,bb/2);lines.push(`${tag(sb)} posts a small blind of ${bb/2}`);put(bigb,bb);lines.push(`${tag(bigb)} posts a big blind of ${bb}`);
      const alive=()=>seats.filter(p=>!p.folded);
      function round(first,facing){
        let high=facing,raises=0,toAct=[...first].filter(p=>!p.folded&&p.stack>0),acted=new Set();
        for(let guard=0;guard<40&&toAct.length;guard++){
          const p=toAct.shift();if(p.folded||p.stack<=0)continue;if(alive().length<2)return;
          const owe=high-p.bet,roll=rng();
          if(owe>0){
            if(roll<.38&&!(p.id===heroId&&i%9===0)){p.folded=true;lines.push(`${tag(p)} folds`);}
            else if(roll<.86||raises>=3){put(p,high);lines.push(`${tag(p)} calls ${p.bet}`);}
            else{const to=Math.min(p.bet+p.stack,Math.round(high*2.5));put(p,to);high=p.bet;raises++;lines.push(`${tag(p)} raises to ${p.bet}`);toAct=[...first.slice(first.indexOf(p)+1),...first.slice(0,first.indexOf(p))].filter(x=>!x.folded&&x!==p);}
          }else{
            if(roll<.55||raises>=3){lines.push(`${tag(p)} checks`);}
            else{const to=Math.max(bb,Math.round(Math.max(pot,bb*2)*(rng()<.5?.5:.75)));put(p,p.bet+Math.min(p.stack,to));high=p.bet;raises++;lines.push(`${tag(p)} ${facing===0&&raises===1?'bets':'raises to'} ${p.bet}`);toAct=[...first.slice(first.indexOf(p)+1),...first.slice(0,first.indexOf(p))].filter(x=>!x.folded&&x!==p);}
          }
          acted.add(p.id);
        }
      }
      round(heads?[dealer,order[0]]:[...order.slice(2),...order.slice(0,2)],bb);
      const board=[];
      for(const [street,cardsDealt] of [['Flop',3],['Turn',1],['River',1]]){
        if(alive().length<2)break;
        seats.forEach(p=>p.bet=0);
        const prior=board.map(text);for(let k=0;k<cardsDealt;k++)board.push(deck.pop());
        lines.push(street==='Flop'?`Flop:  [${board.map(text).join(', ')}]`:`${street}: ${prior.join(', ')} [${text(board.at(-1))}]`);
        round(order.filter(p=>!p.folded),0);
      }
      const left=alive();
      if(i%31===13){ended=false;}
      else if(left.length===1){
        const w=left[0],top=Math.max(...seats.filter(p=>p!==w).map(p=>p.invested)),extra=w.invested-top;
        if(extra>0){lines.push(`Uncalled bet of ${extra} returned to ${tag(w)}`);pot-=extra;w.invested-=extra;}
        lines.push(`${tag(w)} collected ${pot} from pot`);ended=true;
      }else{
        const score=p=>PokerAtlas.evaluate([...p.hole,...board].map(PokerAtlas.card)),best=Math.max(...left.map(score)),winners=left.filter(p=>score(p)===best);
        left.forEach(p=>lines.push(`${tag(p)} shows a ${p.hole.map(text).join(', ')}.`));
        const share=Math.floor(pot/winners.length);winners.forEach(p=>lines.push(`${tag(p)} collected ${share} from pot`));ended=true;
      }
      if(ended)lines.push(`-- ending hand #${n} --`);
      const base=clock*100;clock+=60000+Math.floor(rng()*50000);
      const entries=lines.map((msg,k)=>({msg,createdAt:String(base+k*997)}));
      await recorder.ingest({origin,gameId:table.gameId,entries,heroId,heroName});
      const key=AtlasHistory.key(origin,table.gameId,n,heroId),hero=seats[0];
      await db.mutate('hands',key,prior=>{
        if(!prior)return prior;
        const record=prior.data,firstPost=record.actions.find(a=>a.heroAction&&a.board.length>=3)||record.actions.find(a=>a.heroAction);
        const snapshots=[];
        if(firstPost&&i%3!==2){
          // Table state just before your first decision, rebuilt from the log itself.
          const step=record.actions.indexOf(firstPost)-1,st=AtlasHistory.replayState(record,step),me=st.players.find(p=>p.id===heroId);
          const toCall=Math.max(0,Math.max(...st.players.map(p=>p.streetBet))-(me?.streetBet||0)),live=st.players.filter(p=>!p.folded);
          const sim=PokerAtlas.simulate({hole:hero.hole,board:st.board,opponents:Math.max(1,live.length-1),iterations:2000,seed:i+1});
          const positions=AtlasHistory.seatPositions(record);
          snapshots.push({id:'stress-snap-'+i,at:firstPost.at-1,origin,gameId:table.gameId,handNumber:n,heroId,heroName,hole:hero.hole,board:st.board,pot:st.pot,toCall,yourTurn:true,position:positions[heroId]||'',bigBlind:bb,variant:"No Limit Texas Hold'em",tableName:table.title,players:st.players.map(p=>({id:p.id,name:p.name,seat:p.seat,stack:p.stack,bet:p.streetBet,folded:p.folded,active:!p.folded,cards:p.id===heroId?hero.hole:[],position:positions[p.id]||''})),analysis:null,equity:{equity:sim.equity,win:sim.win,tie:sim.tie,loss:sim.loss,iterations:sim.iterations}});
        }
        const review={note:i%6===0?'Stress note: was the river bet sized for value or as a bluff? I should have considered the turn check-back more carefully before committing. '.repeat(i%12===0?3:1).trim():'',starred:i%8===0,reviewed:i%3===0,updatedAt:i%6===0||i%8===0||i%3===0?clock:0};
        const data=AtlasHistory.derive({...record,heroCards:hero.hole,snapshots,review,status:ended?record.status:i%2?'interrupted':'in-progress'});
        return {...prior,data,dirty:false,syncedAt:clock};
      });
    }
  }

  const banner=document.createElement('div');banner.dataset.fixture='';banner.textContent=stress?'LOCAL PREVIEW · Simulated stress library · Simulated cloud transport':'LOCAL PREVIEW · Simulated cloud transport';banner.style.cssText='position:fixed;bottom:6px;left:50%;transform:translateX(-50%);z-index:2147483647;font:600 10px/1.2 ui-monospace,Menlo,monospace;letter-spacing:.06em;color:#fff;background:#7a1fa2;padding:4px 9px;border-radius:5px;pointer-events:none;opacity:.92';
  (document.body?document.body.append(banner):addEventListener('DOMContentLoaded',()=>document.body.append(banner)));
})();
