/* Lossless hand records and replay, shared by the recorder and review page. */
(function(root){
  'use strict';
  const engine=typeof module!=='undefined'?require('./engine.js'):root.PokerAtlas;
  const time=stamp=>Math.floor(Number(stamp)/100);
  const sortEntries=entries=>[...new Map(entries.filter(e=>e&&typeof e.msg==='string'&&/^\d+$/.test(String(e.createdAt))).map(e=>[String(e.createdAt),{msg:e.msg,createdAt:String(e.createdAt)}])).values()].sort((a,b)=>Number(a.createdAt)-Number(b.createdAt));
  const cards=text=>[...String(text).matchAll(/(10|[2-9TJQKA])([cdhs♣♦♥♠])/g)].map(m=>(m[1]==='10'?'T':m[1])+({'♣':'c','♦':'d','♥':'h','♠':'s'}[m[2]]||m[2]));
  const who=text=>{const m=text.match(/"(.*?) @ ([^"\s]+)"/);return m?{id:m[2],name:m[1]}:null;};
  const key=(origin,gameId,number,heroId)=>`${origin}|${gameId}|${number}|${heroId||'spectator'}`;
  const gameKey=(origin,gameId)=>`${origin}|${gameId}`;
  /* A hand starts at PokerNow's "-- starting hand #N (id: …) <game> (dealer: "…") --". The dealer part is optional:
     with a dead button (the empty seat of a player who busted) PokerNow names no dealer, and a line Atlas has not
     seen before still starts the hand rather than losing it. */
  const START=/^-- starting hand #(\d+) \(id: ([^)]+)\)\s*(.*?)\s*(?:\((?:dealer: ".*"|[^()"]*)\)\s*)?(?:--\s*)?$/;
  function parse({origin,gameId,entries,heroId=null,heroName='',observedAt=Date.now()}){
    const groups=[];let hand=null;
    for(const entry of sortEntries(entries)){
      const start=entry.msg.match(START);
      if(start){hand={schemaVersion:1,key:key(origin,gameId,Number(start[1]),heroId),origin,gameId,number:Number(start[1]),handId:start[2],variant:start[3].trim(),heroId,heroName,heroCards:[],board:[],status:'in-progress',startedAt:time(entry.createdAt),endedAt:null,observedAt,updatedAt:observedAt,rawEntries:[],snapshots:[],review:{note:'',starred:false,reviewed:false,updatedAt:0}};groups.push(hand);}
      if(hand)hand.rawEntries.push(entry);
    }
    return groups.map(derive);
  }
  /* A hand reads PokerNow's log when it has it, and until then Atlas's own record of the table (tableEntries, from
     table-log.js). The record never mixes into rawEntries, so PokerNow's log stays exactly as PokerNow wrote it; a hand
     read from the record has no result until the log arrives. */
  function derive(record){
    const players=Object.create(null),actions=[];let street='preflop',board=[],pot=0,largestPot=0,complete=false;
    const source=(record.rawEntries||[]).length?'pokernow':(record.tableEntries||[]).length?'table':'';
    for(const e of sortEntries(source==='table'?record.tableEntries:record.rawEntries||[])){
      const msg=e.msg,person=who(msg);let m,kind='info',amount=null;
      if(/^Player stacks:/.test(msg))for(const match of msg.matchAll(/#(\d+) "(.*?) @ ([^"]+)" \(([\d.,]+)\)/g))players[match[3]]={id:match[3],name:match[2],seat:Number(match[1]),startStack:Number(match[4].replace(/,/g,'')),invested:0,collected:0,streetBet:0,folded:false,cards:[]};
      if((m=msg.match(/^(Flop|Turn|River):/i))){street=m[1].toLowerCase();board=cards(msg);kind='street';for(const p of Object.values(players))p.streetBet=0;}
      const p=person&&players[person.id];
      if((m=msg.match(/^".*? @ [^"]+" (folds|checks|calls|bets|raises to|posts a small blind of|posts a big blind of|posts an ante of|posts a dead blind of)\b(?: ([\d.]+))?/))){
        kind=m[1];amount=Number(m[2]||0);
        if(p){if(['calls','bets','raises to'].includes(kind)){const added=Math.max(0,amount-p.streetBet);p.invested+=added;pot+=added;p.streetBet=amount;}else if(kind.includes('blind of')||kind.includes('ante of')){p.invested+=amount;pot+=amount;if(!kind.includes('dead blind')&&!kind.includes('ante'))p.streetBet+=amount;}if(kind==='folds')p.folded=true;}
      }
      if((m=msg.match(/^Uncalled bet of ([\d.]+) returned/))){kind='returned';amount=Number(m[1]);if(p){p.invested-=amount;p.streetBet=Math.max(0,p.streetBet-amount);}pot-=amount;}
      if((m=msg.match(/ collected ([\d.]+) from/))){kind='collected';amount=Number(m[1]);if(p)p.collected+=amount;pot-=amount;}
      if(/ shows /i.test(msg)){kind='shows';if(p)p.cards=[...new Set([...p.cards,...cards(msg.replace(/^".*?"/,''))])];}
      if(/^-- starting hand/.test(msg))kind='start';
      if(/^-- ending hand/.test(msg)){kind='end';complete=true;}
      largestPot=Math.max(largestPot,pot);
      actions.push({id:String(e.createdAt),at:time(e.createdAt),street,kind,amount,playerId:person?.id||null,name:person?.name||'',msg,board:[...board],pot:Math.max(0,pot),heroAction:!!record.heroId&&person?.id===record.heroId&&['checks','folds','calls','bets','raises to'].includes(kind)});
    }
    const fromTable=source==='table';
    const roster=Object.values(players).map(p=>({...p,net:fromTable?null:p.collected-p.invested,endStack:fromTable?null:p.startStack-p.invested+p.collected}));
    const latest=record.snapshots?.at(-1);if(latest?.board?.length>board.length)board=[...latest.board];
    const hero=roster.find(p=>p.id===record.heroId),knownHero=hero?.cards?.length?hero.cards:record.heroCards||[];
    return {...record,players:roster,actions,board,source,status:complete?'complete':record.status==='interrupted'?'interrupted':'in-progress',endedAt:complete?actions.at(-1)?.at:null,heroName:record.heroName||hero?.name||'',heroCards:knownHero,net:hero?hero.net:null,pot:largestPot,rawEntries:sortEntries(record.rawEntries||[]),tableEntries:sortEntries(record.tableEntries||[])};
  }
  function merge(prior,incoming){
    if(!prior)return derive(incoming);
    const snapshots=[...new Map([...(prior.snapshots||[]),...(incoming.snapshots||[])].map(s=>[s.id,s])).values()].sort((a,b)=>a.at-b.at);
    const merged={...prior,...incoming,heroCards:(prior.heroCards?.length||0)>=(incoming.heroCards?.length||0)?prior.heroCards||[]:incoming.heroCards,rawEntries:sortEntries([...(prior.rawEntries||[]),...(incoming.rawEntries||[])]),snapshots,
      // The table's record only grows during a hand; the longer one is the later.
      tableEntries:(incoming.tableEntries?.length||0)>=(prior.tableEntries?.length||0)?incoming.tableEntries||[]:prior.tableEntries,startedAt:Math.min(prior.startedAt||Infinity,incoming.startedAt||Infinity),review:(prior.review?.updatedAt||0)>(incoming.review?.updatedAt||0)?prior.review:incoming.review||prior.review,status:prior.status==='complete'?'complete':prior.status==='interrupted'&&incoming.updatedAt<=prior.updatedAt?'interrupted':incoming.status,updatedAt:Math.max(prior.updatedAt||0,incoming.updatedAt||0)};
    return derive(merged);
  }
  function fromObservation(frame,table=null,snapshot=true){
    return derive({schemaVersion:1,key:key(frame.origin,frame.gameId,frame.handNumber,frame.heroId),origin:frame.origin,gameId:frame.gameId,number:frame.handNumber,handId:frame.handId||'',variant:frame.variant,heroId:frame.heroId,heroName:frame.heroName,heroCards:frame.hole||[],board:frame.board||[],status:'in-progress',startedAt:frame.at,endedAt:null,observedAt:frame.at,updatedAt:frame.at,rawEntries:[],tableEntries:table||[],snapshots:snapshot?[frame]:[],review:{note:'',starred:false,reviewed:false,updatedAt:0}});
  }
  function reviewPrompts(record){
    const prompts=[],heroActions=record.actions.filter(a=>a.heroAction&&!['start','end','info','shows','collected'].includes(a.kind));
    if(record.status!=='complete')prompts.push('This hand is incomplete. Review the recorded decisions without assuming a final result.');
    if(!record.heroCards?.length)prompts.push('Your hole cards were not captured. Public actions and revealed cards are still available.');
    if(heroActions.some(a=>a.street==='preflop'&&a.kind==='calls')&&!heroActions.some(a=>a.street==='preflop'&&a.kind==='raises to'))prompts.push('You entered preflop with a call. What was your plan for the players and position behind you?');
    const decision=record.snapshots?.find(s=>s.yourTurn&&s.toCall>0&&s.equity&&s.equity.equity<s.toCall/(s.pot+s.toCall));
    if(decision)prompts.push('At one captured decision, random-hand equity was below the immediate call price. Review the action, opponent ranges, and future betting before judging the decision.');
    if(record.net<0)prompts.push('Separate the result from the decision: what range did you assign, and what did you expect your action to accomplish?');
    if(!prompts.length)prompts.push('Choose one decision to review. Record your range estimate, position, sizing, and what you would change next time.');
    return prompts;
  }
  /* Table state after replay step `step`: stacks, street bets, folds and public reveals only.
   * Later actions are never read, so a paused replay cannot leak what happens next. */
  function replayState(record,step){
    const actions=record?.actions||[],upto=Math.max(-1,Math.min(actions.length-1,Number.isInteger(step)?step:-1));
    const seats=new Map((record?.players||[]).map(p=>[p.id,{id:p.id,name:p.name,seat:p.seat,startStack:p.startStack,stack:p.startStack,invested:0,streetBet:0,collected:0,folded:false,shown:[],lastKind:'',lastAmount:null}]));
    for(let i=0;i<=upto;i++){
      const a=actions[i],p=a.playerId?seats.get(a.playerId):null;
      if(a.kind==='street')for(const q of seats.values()){q.streetBet=0;q.lastKind='';q.lastAmount=null;}
      if(!p)continue;
      if(['calls','bets','raises to'].includes(a.kind)){p.invested+=Math.max(0,a.amount-p.streetBet);p.streetBet=a.amount;}
      else if(a.kind.includes('blind of')){p.invested+=a.amount;if(!a.kind.includes('dead blind'))p.streetBet+=a.amount;}
      else if(a.kind.includes('ante of'))p.invested+=a.amount;
      else if(a.kind==='returned'){p.invested-=a.amount;p.streetBet=Math.max(0,p.streetBet-a.amount);}
      else if(a.kind==='collected')p.collected+=a.amount;
      else if(a.kind==='shows')p.shown=[...new Set([...p.shown,...cards(a.msg.replace(/^".*?"/,''))])];
      if(a.kind==='folds')p.folded=true;
      if(['folds','checks','calls','bets','raises to'].includes(a.kind)||a.kind.includes('blind of')||a.kind.includes('ante of')){p.lastKind=a.kind;p.lastAmount=a.amount;}
    }
    for(const p of seats.values())p.stack=p.startStack-p.invested+p.collected;
    const current=upto>=0?actions[upto]:null;
    return {step:upto,street:current?.street||'preflop',board:current?[...current.board]:[],pot:current?.pot||0,actor:current?.playerId||null,players:[...seats.values()].sort((a,b)=>a.seat-b.seat)};
  }
  /* Who sits where in the order of play: ring is everyone dealt in, in seat order from the button.
     The button is the dealer named in the hand's first line. In a tournament, a player who busts from the blinds
     leaves the next two hands one short (PokerNow's dead button rule):
     - The next hand has no small blind ("Dead Small Blind"), so the big blind sits next to the button.
     - The hand after has the button on the empty seat and names no dealer. The player just before the small blind
       acts last, in the button's place.
     bbAt: the big blind's place in ring (2, or 1 with a dead small blind or heads-up).
     preflop: the order of play before the flop, from the player after the big blind.
     postflop: the order after the flop, from the player after the button, the button last. */
  function seating(hand){
    const seats=[...(hand?.players||[])].sort((a,b)=>a.seat-b.seat),n=seats.length;if(n<2)return null;
    const acts=hand.actions||derive(hand).actions,start=acts.find(a=>a.kind==='start')?.msg||'';
    const poster=kind=>acts.find(a=>a.kind===kind)?.playerId||null,sb=poster('posts a small blind of'),bb=poster('posts a big blind of');
    const named=start.match(/dealer: ".*? @ ([^"]+)"/)?.[1];
    let d=named?seats.findIndex(p=>p.id===named):-1;const dead=d<0;
    if(dead){
      const first=seats.findIndex(p=>p.id===(sb||bb));if(first<0)return null;
      d=n===2&&sb?first:(first-1+n)%n;
    }
    const ring=[...seats.slice(d),...seats.slice(0,d)],at=ring.findIndex(p=>p.id===bb);
    const bbAt=at===1||at===2&&n>2?at:n===2?1:2;
    return {ring,n,dead,bbAt,preflop:[...ring.slice(bbAt+1),...ring.slice(0,bbAt+1)],postflop:[...ring.slice(1),ring[0]]};
  }
  // A seat's name from its place in the ring: the button, the blinds, then UTG and on; the last two before the
  // button are the cutoff and (six or more players) the hijack.
  const positionName=(i,n,bbAt=n===2?1:2)=>n===2?(i?'BB':'BTN/SB'):i===0?'BTN':i===bbAt?'BB':i<bbAt?'SB':i===n-1?'CO':i===n-2&&n>5?'HJ':i===bbAt+1?'UTG':`UTG+${i-bbAt-1}`;
  function seatPositions(record){
    const s=seating(record),labels={};if(!s)return labels;
    s.ring.forEach((p,i)=>{labels[p.id]=positionName(i,s.n,s.bbAt);});
    return labels;
  }
  /* Captured decisions grouped into one entry per distinct spot (street, pot, price).
   * `index` is the most recent snapshot of that spot; `analysisIndex` the latest one solved. */
  function decisionPoints(record){
    const actions=record?.actions||[],points=new Map();
    (record?.snapshots||[]).forEach((s,index)=>{
      if(!s?.yourTurn||s.hole?.length!==2)return;
      const id=[s.board?.length||0,s.pot,s.toCall].join('|');
      let step=-1;for(let i=0;i<actions.length;i++)if(actions[i].at<=s.at)step=i;
      const point=points.get(id)||{id,at:s.at,step,index,analysisIndex:-1};
      point.index=index;if(s.analysis)point.analysisIndex=index;points.set(id,point);
    });
    return [...points.values()].sort((a,b)=>a.at-b.at);
  }
  /* The HUD's review of your decisions: one entry per distinct spot you faced, with the advice saved for it (if any)
   * and what you actually did there. Your action is the one you took on that street when the pot stood where it
   * stood at your turn, which does not depend on PokerNow's clock agreeing with this computer's. */
  const STREET_OF=['preflop','preflop','preflop','flop','turn','river'],ACTED=['folds','checks','calls','bets','raises to'];
  function reviewItems(record){
    const actions=record?.actions||[];
    return decisionPoints(record).map(p=>{
      const s=record.snapshots[p.index],solved=p.analysisIndex>=0?record.snapshots[p.analysisIndex]:null,street=STREET_OF[s.board?.length||0]||'preflop';
      let pot=0,did=null;
      for(let i=0;i<actions.length;i++){const x=actions[i];
        if(x.heroAction&&x.street===street&&ACTED.includes(x.kind)&&Math.abs(pot-s.pot)<.011){did={kind:x.kind,amount:x.amount,allin:/all in/i.test(x.msg||''),step:i};break;}
        pot=x.pot;
      }
      // point and step tie the entry to the journal's replay: the decision's id and the last action before it.
      return {id:record.key+'#'+p.id,key:record.key,number:record.number,point:p.id,step:p.step,index:solved?p.analysisIndex:p.index,street,position:s.position||'',
        hole:s.hole,board:s.board||[],pot:s.pot,toCall:s.toCall||0,at:s.at,analysis:solved?.analysis||null,did};
    });
  }
  /* A PokerNow log file (PokerNow's CSV download with entry, at and order columns, or Atlas's JSON export) as log
     entries, for importing on the journal's Settings page. Lines about your own cards are left out. */
  const safeEntries=list=>list.filter(e=>e&&typeof e.msg==='string'&&e.msg.length<12000&&/^\d+$/.test(String(e.createdAt))&&!/your hand|hole cards|your cards/i.test(e.msg)).map(e=>({msg:e.msg,createdAt:String(e.createdAt)}));
function parseCSV(text){const rows=[];let row=[],cell='',quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(cell);cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(Boolean))rows.push(row);row=[];cell='';}else cell+=c;}if(cell||row.length){row.push(cell);rows.push(row);}const header=rows.shift()?.map(s=>s.replace(/^﻿/,'').trim().toLowerCase())||[],mi=header.indexOf('entry'),oi=header.indexOf('order'),at=header.indexOf('at');if(mi<0)throw new Error('CSV needs an entry column');return rows.map((r,i)=>({msg:r[mi],createdAt:oi>=0&&/^\d+$/.test(r[oi])?r[oi]:String((Date.parse(r[at])||i)*100+(i%100))}));}
  function parseLogFile(text,name=''){
    const parsed=/\.json$/i.test(name)?JSON.parse(text):parseCSV(text),list=Array.isArray(parsed)?parsed:parsed?.entries;
    const safe=Array.isArray(list)?safeEntries(list):[];
    if(!safe.length)throw new Error('No supported public log entries found');
    return safe;
  }
  const api={parse,derive,merge,fromObservation,key,gameKey,cards,sortEntries,reviewPrompts,replayState,seating,positionName,seatPositions,decisionPoints,reviewItems,parseLogFile,safeEntries};
  if(typeof module!=='undefined')module.exports=api;else root.AtlasHistory=api;
})(typeof globalThis!=='undefined'?globalThis:this);
