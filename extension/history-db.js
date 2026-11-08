(function(root){
  'use strict';
  class ArchiveDB{
    constructor(name='PokerNowAtlasArchive'){this.name=name;this.ready=null;}
    open(){return this.ready||=(new Promise((resolve,reject)=>{const req=indexedDB.open(this.name,2);req.onupgradeneeded=()=>{const db=req.result;for(const name of ['hands','games','summaries']){const s=db.objectStoreNames.contains(name)?req.transaction.objectStore(name):db.createObjectStore(name,{keyPath:'key'});if(name!=='summaries'&&!s.indexNames.contains('pending'))s.createIndex('pending','pending');} };req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);}));}
    async request(store,mode,operation){const db=await this.open();return new Promise((resolve,reject)=>{const tx=db.transaction(store,mode),req=operation(tx.objectStore(store));let value;req.onsuccess=()=>value=req.result;tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error||req.error);tx.onabort=()=>reject(tx.error||new Error('Archive write was interrupted'));});}
    get(store,key){return this.request(store,'readonly',s=>s.get(key));}
    all(store){return this.request(store,'readonly',s=>s.getAll());}
    // Every row whose key starts with prefix: one table's hands are keyed origin|gameId|number|hero.
    range(store,prefix){return this.request(store,'readonly',s=>s.getAll(IDBKeyRange.bound(prefix,prefix+'\uffff')));}
    brief(row){const h=row.data;return {key:h.key,origin:h.origin,gameId:h.gameId,number:h.number,heroId:h.heroId,heroName:h.heroName,heroCards:h.heroCards,board:h.board,variant:h.variant,status:h.status,startedAt:h.startedAt,endedAt:h.endedAt,net:h.net,pot:h.pot,review:{...h.review,note:(h.review?.note||'').slice(0,300)},dirty:row.dirty,syncedAt:row.syncedAt||0};}
    put(store,value){return this.mutate(store,value.key,()=>value);}
    async mutate(store,key,update){const db=await this.open();return new Promise((resolve,reject)=>{const tx=db.transaction(store==='hands'?['hands','summaries']:store,'readwrite'),s=tx.objectStore(store),req=s.get(key);let next;req.onsuccess=()=>{try{next=update(req.result);}catch(error){tx.abort();reject(error);return;}if(next){next.pending=next.dirty?1:0;s.put(next);if(store==='hands')tx.objectStore('summaries').put(this.brief(next));}};tx.oncomplete=()=>resolve(next);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('Archive transaction aborted'));});}
    async pending(store,limit=10){const db=await this.open();return new Promise((resolve,reject)=>{const rows=[],tx=db.transaction(store,'readonly'),req=tx.objectStore(store).index('pending').openCursor(IDBKeyRange.only(1));req.onsuccess=()=>{const c=req.result;if(c&&rows.length<limit){rows.push(c.value);c.continue();}else resolve(rows);};req.onerror=()=>reject(req.error);});}
    async summary(gameId){return (await this.all('summaries')).filter(h=>!gameId||h.gameId===gameId).sort((a,b)=>b.startedAt-a.startedAt||b.number-a.number);}
    async counts(){const db=await this.open();const count=(store,index,query)=>new Promise((resolve,reject)=>{const tx=db.transaction(store,'readonly'),s=tx.objectStore(store),req=(index?s.index(index):s).count(query);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});return {hands:await count('hands'),pending:await count('hands','pending',1),tables:await count('games')};}
  }
  if(typeof module!=='undefined')module.exports=ArchiveDB;else root.AtlasArchiveDB=ArchiveDB;
})(typeof globalThis!=='undefined'?globalThis:this);
