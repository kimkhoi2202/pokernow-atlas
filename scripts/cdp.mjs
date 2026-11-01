/* Minimal Chrome DevTools Protocol driver for local UI checks. No dependencies.
 * Launches a separate Chrome (default: Chrome for Testing from the Puppeteer cache, or
 * CHROME_PATH) with a throwaway profile, so the user's browser and data are never touched. */
import {spawn} from 'node:child_process';
import {mkdtemp, rm, writeFile, readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir, homedir} from 'node:os';
import path from 'node:path';

export async function findChrome(){
  if(process.env.CHROME_PATH)return process.env.CHROME_PATH;
  const cache=path.join(homedir(),'.cache/puppeteer/chrome');
  if(existsSync(cache)){
    for(const build of (await readdir(cache)).sort().reverse()){
      for(const rel of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing','chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing','chrome-linux64/chrome','chrome-win64/chrome.exe']){
        const full=path.join(cache,build,rel);if(existsSync(full))return full;
      }
    }
  }
  for(const p of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'])if(existsSync(p))return p;
  throw new Error('No Chrome found. Set CHROME_PATH.');
}

class Connection{
  constructor(ws){this.ws=ws;this.seq=0;this.pending=new Map();this.handlers=new Map();ws.addEventListener('message',e=>this.receive(JSON.parse(e.data)));}
  receive(msg){
    if(msg.id){const p=this.pending.get(msg.id);if(!p)return;this.pending.delete(msg.id);msg.error?p.reject(new Error(`${p.method}: ${msg.error.message} ${msg.error.data||''}`)):p.resolve(msg.result);return;}
    for(const f of this.handlers.get((msg.sessionId||'')+':'+msg.method)||[])f(msg.params);
  }
  send(method,params={},sessionId){const id=++this.seq;this.ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));return new Promise((resolve,reject)=>this.pending.set(id,{resolve,reject,method}));}
  on(method,fn,sessionId=''){const key=sessionId+':'+method;if(!this.handlers.has(key))this.handlers.set(key,[]);this.handlers.get(key).push(fn);return ()=>this.handlers.set(key,this.handlers.get(key).filter(f=>f!==fn));}
}

export class Page{
  constructor(conn,sessionId,targetId){this.conn=conn;this.sessionId=sessionId;this.targetId=targetId;this.errors=[];this.logs=[];}
  send(method,params){return this.conn.send(method,params,this.sessionId);}
  once(method,timeout=30000){return new Promise((resolve,reject)=>{const off=this.conn.on(method,p=>{off();clearTimeout(t);resolve(p);},this.sessionId);const t=setTimeout(()=>{off();reject(new Error('Timed out waiting for '+method));},timeout);});}
  async goto(url){const loaded=this.once('Page.loadEventFired');await this.send('Page.navigate',{url});await loaded;}
  async viewport(width,height,{dpr=1,mobile=false}={}){await this.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile,screenWidth:width,screenHeight:height});}
  async clearViewport(){await this.send('Emulation.clearDeviceMetricsOverride');}
  async fontSize(px){await this.send('Page.setFontSizes',{fontSizes:{standard:px,fixed:Math.round(px*.8125)}});}
  async media(features){await this.send('Emulation.setEmulatedMedia',{features});}
  async eval(expression){
    const r=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
    if(r.exceptionDetails)throw new Error('Page evaluation failed: '+(r.exceptionDetails.exception?.description||r.exceptionDetails.text));
    return r.result.value;
  }
  async waitFor(expression,{timeout=30000,interval=150}={}){
    const end=Date.now()+timeout;let last;
    while(Date.now()<end){try{last=await this.eval(expression);if(last)return last;}catch(e){last=e.message;}await sleep(interval);}
    throw new Error(`Timed out waiting for: ${expression.slice(0,140)} (last: ${JSON.stringify(last)?.slice(0,200)})`);
  }
  async screenshot(file,{full=false}={}){
    let clip;
    if(full){const m=await this.send('Page.getLayoutMetrics');const s=m.cssContentSize||m.contentSize;clip={x:0,y:0,width:Math.ceil(s.width),height:Math.ceil(s.height),scale:1};}
    const r=await this.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:full,...(clip?{clip}:{})});
    await writeFile(file,Buffer.from(r.data,'base64'));return file;
  }
  async close(){try{await this.conn.send('Target.closeTarget',{targetId:this.targetId});}catch{}}
  async mouse(type,x,y,extra={}){await this.send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1,...extra});}
  async clickAt(x,y){await this.mouse('mouseMoved',x,y);await this.mouse('mousePressed',x,y);await this.mouse('mouseReleased',x,y);}
  async key(key,{code=key,text,modifiers=0}={}){
    const keyCode=key.length===1?key.toUpperCase().charCodeAt(0):{Escape:27,Enter:13,ArrowLeft:37,ArrowRight:39,ArrowUp:38,ArrowDown:40,Tab:9,Space:32,Home:36,End:35}[key]||0;
    await this.send('Input.dispatchKeyEvent',{type:text?'keyDown':'rawKeyDown',key,code,windowsVirtualKeyCode:keyCode,text,modifiers});
    await this.send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:keyCode,modifiers});
  }
  async type(text){for(const ch of text)await this.send('Input.dispatchKeyEvent',{type:'keyDown',text:ch,key:ch,unmodifiedText:ch}),await this.send('Input.dispatchKeyEvent',{type:'keyUp',key:ch});}
}

export async function launch({headless=true,args=[]}={}){
  const chrome=await findChrome(),profile=await mkdtemp(path.join(tmpdir(),'atlas-ui-'));
  const proc=spawn(chrome,[`--user-data-dir=${profile}`,'--remote-debugging-port=0','--no-first-run','--no-default-browser-check','--disable-sync','--disable-background-networking','--disable-component-update','--disable-features=Translate,MediaRouter','--hide-scrollbars','--mute-audio',...(headless?['--headless=new']:[]),...args,'about:blank'],{stdio:['ignore','ignore','pipe']});
  const ws=await new Promise((resolve,reject)=>{let buf='';const t=setTimeout(()=>reject(new Error('Chrome did not start')),30000);proc.stderr.on('data',d=>{buf+=d;const m=buf.match(/DevTools listening on (ws:\/\/\S+)/);if(m){clearTimeout(t);resolve(m[1]);}});proc.on('exit',c=>{clearTimeout(t);reject(new Error('Chrome exited: '+c+'\n'+buf.slice(-800)));});});
  const socket=new WebSocket(ws);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  const conn=new Connection(socket);
  return {
    chrome,conn,
    async page(){
      const {targetId}=await conn.send('Target.createTarget',{url:'about:blank'});
      const {sessionId}=await conn.send('Target.attachToTarget',{targetId,flatten:true});
      const page=new Page(conn,sessionId,targetId);
      conn.on('Runtime.exceptionThrown',p=>page.errors.push(p.exceptionDetails?.exception?.description||p.exceptionDetails?.text),sessionId);
      conn.on('Runtime.consoleAPICalled',p=>{const text=p.args.map(a=>a.value??a.description??'').join(' ');page.logs.push(`${p.type}: ${text}`);if(p.type==='error')page.errors.push(text);},sessionId);
      await page.send('Page.enable');await page.send('Runtime.enable');
      return page;
    },
    async close(){try{await conn.send('Browser.close');}catch{}try{proc.kill();}catch{}await sleep(300);await rm(profile,{recursive:true,force:true}).catch(()=>{});}
  };
}
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
