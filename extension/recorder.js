(function(root){
  'use strict';
  const H=root.AtlasHistory;
  const ENDPOINT='https://frugal-mongoose-110.convex.site';
  class Recorder{
    constructor({db,chrome,fetch:fetcher=globalThis.fetch,now=()=>Date.now(),wait=ms=>new Promise(r=>setTimeout(r,ms))}){this.db=db;this.chrome=chrome;this.fetch=fetcher.bind(globalThis);this.now=now;this.wait=wait;this.lastRequest=0;this.urgentWanted=false;this.trackers={};this.closedJobs={};this.polling=false;this.syncing=false;this.lastCloud=0;this.cloudError='';this.backoff=0;this.limited=0;this.limitedAt=0;this.urgentTimes=[];this.controllers=new Map();this.flushTimer=null;this.ready=this.init();}
    // onError({level,source,message}) is set by the background worker, which keeps Atlas's error log.
    report(level,source,message){try{this.onError?.({level,source,message});}catch{}}
    /* PokerNow rate-limits its log. A 429 waits for its Retry-After, or 10, 20, 40 then 60 seconds as refusals repeat;
       other failures wait 5, 10, then 15 seconds. Any success clears the wait, and nothing ever needs a click. */
    refused(status,retryAfter){
      if(status===429){this.limited++;this.limitedAt=this.now();const told=Number(retryAfter);this.backoff=this.now()+(told>0&&told<=300?told*1000:Math.min(60000,10000*2**(this.limited-1)));}
      else{this.failures=(this.failures||0)+1;this.backoff=this.now()+Math.min(15000,5000*this.failures);}
      this.report('warn','pokernow-log',status===429?`PokerNow refused a log request as too frequent (429); retrying in ${Math.round((this.backoff-this.now())/1000)} s`:`PokerNow log unavailable (${status||'network'}); retrying in ${Math.round((this.backoff-this.now())/1000)} s`);
    }
    /* Every log request passes here: at least 0.6 s after the one before, so a poll that catches up on several hands
       does not fire them all at once, and none while a refusal's wait lasts. A refusal therefore ends the rest of the
       poll (other tables, hands still copying from a closed tab) instead of drawing a second refusal a moment later.
       Returns null when the request was not made; a regular poll's request also gives way to your turn. */
    async request(url,signal,regular=false){
      if(this.now()<this.backoff)return null;
      const gap=this.lastRequest+600-this.now();if(gap>0)await this.wait(gap);
      if(this.now()<this.backoff||signal?.aborted||regular&&this.urgentWanted)return null;
      this.lastRequest=this.now();
      return this.fetch(url,{credentials:'include',cache:'no-store',signal});
    }
    // Urgent fetches (your turn) are spaced 1.2 s apart, at most five in 15 s, and 3 s apart for ten minutes after a 429.
    urgentWait(t){
      const now=this.now(),gap=now-this.limitedAt<600000?3000:1200;this.urgentTimes=this.urgentTimes.filter(x=>now-x<15000);
      const burst=this.urgentTimes.length>=5?this.urgentTimes[0]+15000-now:0;
      return Math.max(gap-(now-t.lastPoll),burst);
    }
    async init(){const saved=await this.chrome.storage.local.get(['atlas:recorders','atlas:closed-jobs','atlas:lastCloud']);this.trackers=saved['atlas:recorders']||{};this.closedJobs=saved['atlas:closed-jobs']||{};this.lastCloud=saved['atlas:lastCloud']||0;await this.db.open();this.findMissing().catch(()=>{});}
    /* Hands whose PokerNow log never came in. Before 1.12.2 Atlas could not read the log of a hand with a dead button
       (the hand after a player busts from the blinds), so those hands kept only what the table showed. Each such hand
       from the last week, with a later hand at the same table after it, is asked for once more on the regular polls,
       two at a time through the same gate as every log request; never a table still open in a tab. */
    async findMissing(){
      const k='atlas:log-retried',tried=new Set((await this.chrome.storage.local.get(k))[k]||[]),week=this.now()-7*864e5,rows=await this.db.summary(),last=new Map();
      const table=h=>`${h.origin}|${h.gameId}|${h.heroId}`;
      for(const h of rows)last.set(table(h),Math.max(last.get(table(h))||0,h.number));
      this.missing=rows.filter(h=>h.status==='in-progress'&&h.startedAt>=week&&h.number<last.get(table(h))&&!tried.has(h.key)).slice(0,40);
    }
    async retried(h){this.missing=(this.missing||[]).filter(x=>x.key!==h.key);const k='atlas:log-retried',list=(await this.chrome.storage.local.get(k))[k]||[];await this.chrome.storage.local.set({[k]:[...list,h.key].slice(-500)});}
    // A past hand whose log never reads (a start Atlas does not know): asked for four times, then left with what the
    // table showed, and the error log says how PokerNow's log began (names left out).
    unreadable(n,entries){
      const first=H.sortEntries(entries).find(e=>/^-- starting hand/.test(e.msg))?.msg;
      this.report('warn','pokernow-log',first?`PokerNow’s log for hand #${n} begins in a way Atlas does not read (${first.replace(/"[^"]*"/g,'"…"').slice(0,140)}); Atlas stopped asking for it`:`PokerNow’s log never had hand #${n}; Atlas stopped asking for it`);
    }
    async connection(){const saved=await this.chrome.storage.local.get('atlas:cloud');if(saved['atlas:cloud']?.token)return saved['atlas:cloud'];try{const r=await this.fetch(this.chrome.runtime.getURL('.private/connection.json'));if(!r.ok)return null;const c=await r.json();if(c.endpoint!==ENDPOINT||c.deployment!=='frugal-mongoose-110'||!/^atlas_[A-Za-z0-9_-]{40,100}$/.test(c.token))return null;await this.chrome.storage.local.set({'atlas:cloud':c});return c;}catch{return null;}}
    async configure(c){if(c.endpoint!==ENDPOINT||c.deployment!=='frugal-mongoose-110'||!/^atlas_[A-Za-z0-9_-]{40,100}$/.test(c.token))throw new Error('Choose the recording connection for frugal-mongoose-110');const prior=(await this.chrome.storage.local.get('atlas:cloud'))['atlas:cloud'];await this.chrome.storage.local.set({'atlas:cloud':{version:1,endpoint:ENDPOINT,deployment:'frugal-mongoose-110',token:c.token,name:String(c.name||prior?.name||'').trim().slice(0,40)}});await this.flush();return this.status();}
    // Several people can share one archive; the name says whose recordings a hand came from.
    async setName(name){const c=await this.connection();if(!c)throw new Error('Connect your recording file first');await this.chrome.storage.local.set({'atlas:cloud':{...c,name:String(name||'').trim().slice(0,40)}});return this.status();}
    async remember(){await this.chrome.storage.local.set({'atlas:recorders':this.trackers,'atlas:closed-jobs':this.closedJobs});}
    digest(value){return crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)).then(b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join(''));}
    async save(record){let changed=false;const result=await this.db.mutate('hands',record.key,prior=>{const next=H.merge(prior?.data,record);const semantic=h=>JSON.stringify({...h,observedAt:0,updatedAt:0});if(prior&&semantic(prior.data)===semantic(next))return prior;changed=true;next.updatedAt=this.now();return {key:next.key,data:next,dirty:true,version:(prior?.version||0)+1,syncedAt:prior?.syncedAt||0};});if(changed)this.queueFlush();return result;}
    queueFlush(){clearTimeout(this.flushTimer);this.flushTimer=setTimeout(()=>this.flush().catch(()=>{}),1800);}
    /* PokerNow's log has come in for a hand Atlas also recorded from the table: the log is kept as it is, and a step
       where the two differ (table-log.js agrees) is worth knowing, once per hand. A log simply further along than the
       record is not a difference. */
    check(hand){
      if(!hand?.rawEntries?.length||!hand.tableEntries?.length||!root.AtlasTableLog)return;
      this.checked??=new Set();if(this.checked.has(hand.key))return;
      const c=root.AtlasTableLog.agrees(hand.rawEntries,hand.tableEntries,hand.heroId,hand.number);
      if(c.conflict){this.checked.add(hand.key);this.report('warn','table',`PokerNow’s log differs from Atlas’s record of the table (${c.conflict==='roster'?'the seats or stacks':'step '+(c.at+1)}) in hand #${hand.number}; the log is kept`);}
      else if(hand.status==='complete')this.checked.add(hand.key);
      if(this.checked.size>500)this.checked.delete(this.checked.values().next().value);
    }
    // table: Atlas's own record of the hand (table-log.js), saved with it; verified: the tab stayed visible all hand.
    async observe(tabId,frame,{table=null,verified=false}={}){
      await this.ready;const before=this.trackers[tabId],same=before&&before.origin===frame.origin&&before.gameId===frame.gameId&&before.heroId===frame.heroId;
      if(before&&!same)await this.close(tabId,'table changed');
      const tracker=same?before:{origin:frame.origin,gameId:frame.gameId,heroId:frame.heroId,heroName:frame.heroName,handNumber:frame.handNumber,cursor:1,pending:[],startedAt:this.now(),lastPoll:0};
      const advanced=frame.handNumber!==tracker.handNumber;
      if(advanced){for(let n=tracker.handNumber;n<frame.handNumber;n++)if(!tracker.pending.includes(n))tracker.pending.push(n);}
      tracker.handNumber=frame.handNumber;tracker.lastSeen=this.now();tracker.heroName=frame.heroName||tracker.heroName;this.trackers[tabId]=tracker;
      // A hand Atlas follows from the table in a visible tab needs nothing from PokerNow while it lasts: its log is
      // fetched once the hand is over, to check the record (poll, capture).
      tracker.tableHand=table&&verified?frame.handNumber:null;
      const signature=await this.digest(JSON.stringify({...frame,at:0,id:''}));
      if(tracker.signature!==signature){tracker.signature=signature;const snapshot={...frame,at:this.now(),id:signature};await this.save(H.fromObservation(snapshot,table));}
      else if(table&&table.length!==tracker.tableLines)await this.save(H.fromObservation({...frame,at:this.now()},table,false));
      tracker.tableLines=table?.length||0;
      const gameKey=H.gameKey(frame.origin,frame.gameId),prior=await this.db.get('games',gameKey);
      if(!prior||prior.data.status!=='recording'||this.now()-prior.data.lastSeen>15000){await this.db.put('games',{key:gameKey,data:{...(prior?.data||{}),key:gameKey,gameId:frame.gameId,origin:frame.origin,title:frame.tableName||`PokerNow · ${frame.gameId}`,heroId:frame.heroId,startedAt:prior?.data.startedAt||this.now(),lastSeen:this.now(),closedAt:null,status:'recording',updatedAt:this.now()},dirty:true,version:(prior?.version||0)+1});this.queueFlush();}
      await this.remember();if(advanced||!tracker.lastPoll)this.poll().catch(()=>{});
      return this.status(frame.gameId);
    }
    async capture(tracker,number,entries){
      const records=H.parse({origin:tracker.origin,gameId:tracker.gameId,entries,heroId:tracker.heroId,heroName:tracker.heroName,observedAt:this.now()});
      for(const record of records)this.check((await this.save(record))?.data);
      // Tell the table only when this hand's log gained entries; an unchanged fetch needs no merge or redraw.
      const sig=`${entries.length}:${Math.max(0,...entries.map(e=>Number(e.createdAt)||0))}`,logKey=`${tracker.origin}|${tracker.gameId}|${number}`;
      this.logSigs??=new Map();const fresh=!number||this.logSigs.get(logKey)!==sig;
      if(number){this.logSigs.delete(logKey);this.logSigs.set(logKey,sig);if(this.logSigs.size>60)this.logSigs.delete(this.logSigs.keys().next().value);}
      if(fresh)for(const [id,t] of Object.entries(this.trackers))if(t.origin===tracker.origin&&t.gameId===tracker.gameId)this.chrome.tabs.sendMessage(Number(id),{type:'atlas:log-update',entries}).catch(()=>{});
      // Keep pre-hand table/admin messages too, without treating them as dealt hands.
      const first=entries.findIndex(e=>/^-- starting hand/.test(e.msg));
      if(first!==-1){const ordered=H.sortEntries(entries),start=ordered.findIndex(e=>/^-- starting hand/.test(e.msg)),meta=ordered.slice(0,start);if(meta.length){const gkey=H.gameKey(tracker.origin,tracker.gameId);await this.db.mutate('games',gkey,prior=>{if(!prior)return prior;const rawMeta=H.sortEntries([...(prior.data.rawMeta||[]),...meta]);if(rawMeta.length===(prior.data.rawMeta||[]).length)return prior;return {...prior,data:{...prior.data,rawMeta,updatedAt:this.now()},dirty:true,version:(prior.version||0)+1};});}}
      return records.some(r=>r.number===number);
    }
    // urgent: your turn just started, so fetch the current hand now (at most every 1.2 s) instead of waiting for the
    // regular 5.5 s cadence that keeps Atlas under PokerNow's rate limit.
    // A regular poll still catching up on earlier hands steps aside for your turn: it stops before its next request.
    async poll({urgent=false}={}){
      await this.ready;if(urgent&&this.polling){this.urgentWanted=true;this.deferUrgent(400);return;}
      if(this.polling||this.now()<this.backoff||(!Object.keys(this.trackers).length&&!Object.keys(this.closedJobs).length&&!(this.missing?.length&&!urgent)))return;this.polling=true;
      this.urgentWanted=false;
      try{
        const seen=new Set();
        for(const [tabId,t] of Object.entries(this.trackers)){
          let tab;try{tab=await this.chrome.tabs.get(Number(tabId));}catch{await this.close(Number(tabId),'tab closed');continue;}
          if(!tab.url?.startsWith(t.origin+'/games/'+t.gameId)){await this.close(Number(tabId),'table changed');continue;}
          const source=`${t.origin}|${t.gameId}|${t.heroId}`,wait=urgent?this.urgentWait(t):5500-(this.now()-t.lastPoll);
          if(seen.has(source))continue;
          if(wait>0){if(urgent)this.deferUrgent(wait);continue;}  // too soon: an urgent fetch runs once spacing allows
          seen.add(source);t.lastPoll=this.now();if(urgent)this.urgentTimes.push(t.lastPoll);
          const numbers=[...(urgent||t.tableHand!==t.handNumber?[t.handNumber]:[]),...(urgent?[]:t.pending.slice(0,3))];if(!urgent&&t.cursor<t.handNumber&&!numbers.includes(t.cursor))numbers.push(t.cursor);
          for(const n of [...new Set(numbers)]){
            if(!this.trackers[tabId]||!urgent&&this.urgentWanted)break;const controller=new AbortController();this.controllers.set(Number(tabId),controller);const timeout=setTimeout(()=>controller.abort(),10000);
            try{
              const r=await this.request(`${t.origin}/api/games/${encodeURIComponent(t.gameId)}/log_v3?hand_number=${n}`,controller.signal,!urgent);
              if(!r)break;
              if(!r.ok){this.refused(r.status,r.headers?.get?.('retry-after'));throw new Error(`PokerNow log unavailable (${r.status})`);}
              this.limited=0;this.failures=0;
              const entries=await r.json();if(!Array.isArray(entries))throw new Error('PokerNow log format changed');
              if(controller.signal.aborted||!this.trackers[tabId])break;
              const found=await this.capture(t,n,entries);if(found&&n<t.handNumber)t.pending=t.pending.filter(p=>p!==n);if(n===t.cursor&&n<t.handNumber)t.cursor++;
              t.logError=found?'':`Hand #${n} was not available from PokerNow`;
              if(found||n>=t.handNumber){if(t.misses)delete t.misses[n];}
              else if(((t.misses||={})[n]=(t.misses[n]||0)+1)>=4){delete t.misses[n];t.pending=t.pending.filter(p=>p!==n);t.logError='';this.unreadable(n,entries);}
            }catch(error){if(error.name==='AbortError'){if(this.trackers[tabId])this.report('warn','pokernow-log','A PokerNow log request timed out after 10 s');}else{t.logError=error.message;if(!/^PokerNow log unavailable \(\d+\)$/.test(error.message)){if(error instanceof TypeError&&!/format/.test(error.message))this.refused(0);else this.report('warn','pokernow-log',error.message);}}break;}finally{clearTimeout(timeout);this.controllers.delete(Number(tabId));}
          }
        }
        // A closed tab fixes the recording cutoff. Finish copying only those past
        // hands; later actions and new hands are never added to a closed job.
        // Your turn's poll fetches only the current hand; the regular polls finish copying closed tabs.
        for(const [jobId,t] of urgent?[]:Object.entries(this.closedJobs)){
          const numbers=[...t.pending.slice(0,3)];if(t.cursor<t.handNumber&&!numbers.includes(t.cursor))numbers.push(t.cursor);
          for(const n of numbers){if(!urgent&&this.urgentWanted)break;const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);try{const r=await this.request(`${t.origin}/api/games/${encodeURIComponent(t.gameId)}/log_v3?hand_number=${n}`,controller.signal,!urgent);if(!r)break;if(!r.ok){this.refused(r.status,r.headers?.get?.('retry-after'));break;}const list=await r.json();if(!Array.isArray(list))break;await this.capture(t,n,list.filter(e=>Math.floor(Number(e.createdAt)/100)<=t.closedAt));t.pending=t.pending.filter(p=>p!==n);if(n===t.cursor)t.cursor++;}catch{break;}finally{clearTimeout(timeout);}}
          if(!t.pending.length&&t.cursor>=t.handNumber)delete this.closedJobs[jobId];
          break;
        }
        // Hands whose log never came in (findMissing): a refusal or a closed gate leaves them for a later poll; any
        // other answer (the log, or a game PokerNow no longer has) is their one more try.
        const open=new Set(Object.values(this.trackers).map(t=>`${t.origin}|${t.gameId}|${t.heroId}`));
        for(const h of urgent?[]:(this.missing||[]).filter(h=>!open.has(`${h.origin}|${h.gameId}|${h.heroId}`)).slice(0,2)){
          if(this.urgentWanted)break;const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
          try{
            const r=await this.request(`${h.origin}/api/games/${encodeURIComponent(h.gameId)}/log_v3?hand_number=${h.number}`,controller.signal,true);
            if(!r)break;
            if(r.status===429){this.refused(429,r.headers?.get?.('retry-after'));break;}
            await this.retried(h);
            const list=r.ok?await r.json():null;
            if(Array.isArray(list))await this.capture({origin:h.origin,gameId:h.gameId,heroId:h.heroId,heroName:h.heroName},h.number,list);
          }catch{break;}finally{clearTimeout(timeout);}
        }
        await this.remember();
      }finally{this.polling=false;this.queueFlush();}
    }
    deferUrgent(ms){clearTimeout(this.urgentTimer);this.urgentTimer=setTimeout(()=>this.poll({urgent:true}).catch(()=>{}),Math.max(50,ms+20));}
    async ingest({origin,gameId,entries,heroId=null,heroName=''}){await this.ready;await this.capture({origin,gameId,heroId,heroName},0,entries);return this.status(gameId);}
    async close(tabId,reason='tab closed'){
      await this.ready;const t=this.trackers[tabId];if(!t)return;this.controllers.get(Number(tabId))?.abort();delete this.trackers[tabId];const closedAt=this.now();this.closedJobs[`${t.origin}|${t.gameId}|${t.heroId}|${closedAt}`]={...t,closedAt,pending:[...new Set([t.handNumber,...t.pending])]};await this.remember();
      const handKey=H.key(t.origin,t.gameId,t.handNumber,t.heroId),row=await this.db.get('hands',handKey);if(row&&row.data.status!=='complete')await this.save({...row.data,status:'interrupted',interruptedAt:this.now(),interruptionReason:reason,updatedAt:this.now()});
      if(!Object.values(this.trackers).some(other=>other.origin===t.origin&&other.gameId===t.gameId)){const gkey=H.gameKey(t.origin,t.gameId);await this.db.mutate('games',gkey,prior=>prior?{...prior,data:{...prior.data,status:'closed',closedAt:this.now(),updatedAt:this.now()},dirty:true,version:(prior.version||0)+1}:prior);}
      this.poll().catch(()=>{});await this.flush();
    }
    async status(gameId){await this.ready;const counts=await this.db.counts(),connection=await this.connection();return {...counts,connected:!!connection,name:connection?.name||'',lastCloud:this.lastCloud,error:this.cloudError,recording:Object.values(this.trackers).some(t=>!gameId||t.gameId===gameId),backfilling:[...Object.values(this.trackers),...Object.values(this.closedJobs)].filter(t=>!gameId||t.gameId===gameId).reduce((n,t)=>n+Math.max(0,t.handNumber-t.cursor)+t.pending.filter(p=>p<t.cursor||p>=t.handNumber).length,0),logError:Object.values(this.trackers).find(t=>(!gameId||t.gameId===gameId)&&t.logError)?.logError||'',retryIn:Math.max(0,Math.ceil((this.backoff-this.now())/1000))};}
    async flush(){
      await this.ready;if(this.syncing)return;this.syncing=true;
      try{
        const c=await this.connection();if(!c){this.cloudError='Cloud connection not configured';return;}
        for(let batch=0;batch<8;batch++){
          const candidates=await this.db.pending('hands',5),games=await this.db.pending('games',10),hands=[];let bytes=JSON.stringify(games.map(g=>g.data)).length;for(const row of candidates){const size=JSON.stringify(row.data).length;if(hands.length&&bytes+size>1100000)break;hands.push(row);bytes+=size;}if(!hands.length&&!games.length)break;
          const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);let r;
          try{r=await this.fetch(ENDPOINT+'/v1/sync',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify({hands:hands.map(h=>h.data.recordedBy||!c.name?h.data:{...h.data,recordedBy:c.name}),games:games.map(g=>g.data)}),signal:controller.signal});}finally{clearTimeout(timeout);}
          if(!r.ok)throw new Error(r.status===401?'Recording key rejected. Reconnect your archive.':`Cloud sync unavailable (${r.status}); saved locally`);
          const saved=await r.json();
          for(const [store,rows,keys] of [['hands',hands,saved.acknowledged],['games',games,saved.games]])for(const row of rows)if(keys?.includes(row.key))await this.db.mutate(store,row.key,current=>current?.version===row.version?{...current,dirty:false,syncedAt:this.now()}:current);
          this.lastCloud=this.now();this.cloudError='';await this.chrome.storage.local.set({'atlas:lastCloud':this.lastCloud});
        }
      }catch(error){this.cloudError=error.name==='AbortError'?'Cloud timed out; saved locally':error.message;this.report('warn','cloud',this.cloudError);}finally{this.syncing=false;}
    }
    async restore(){
      await this.ready;const c=await this.connection();if(!c)throw new Error('Connect your recording key first');let cursor=null,count=0;
      do{const r=await this.fetch(ENDPOINT+'/v1/archive',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify({cursor})});if(!r.ok)throw new Error('Could not load the cloud archive');const page=await r.json();for(const incoming of page.hands){await this.db.mutate('hands',incoming.key,prior=>{const data=H.merge(prior?.data,incoming);return {key:incoming.key,data,dirty:prior?.dirty||false,version:prior?.version||1,syncedAt:this.now()};});count++;}for(const game of page.games||[])await this.db.mutate('games',game.key,prior=>prior?.dirty?prior:{key:game.key,data:game,dirty:false,version:prior?.version||1,syncedAt:this.now()});cursor=page.done?null:page.cursor;}while(cursor);
      return {restored:count};
    }
    async annotate(key,review){await this.ready;const row=await this.db.mutate('hands',key,prior=>{if(!prior)throw new Error('Hand not found');return {...prior,data:{...prior.data,review:{note:String(review.note??prior.data.review?.note??'').slice(0,20000),starred:review.starred??prior.data.review?.starred??false,reviewed:review.reviewed??prior.data.review?.reviewed??false,updatedAt:this.now()},updatedAt:this.now()},dirty:true,version:(prior.version||0)+1};});this.queueFlush();return row.data.review;}
  }
  root.AtlasRecorder=Recorder;
})(globalThis);
