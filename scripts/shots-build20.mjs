import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';
const ROOT='/home/jarvis/work/vhdlcodes-astro', DIST=join(ROOT,'dist'), SHOTS=join(ROOT,'shots');
await mkdir(SHOTS,{recursive:true});
const MIME={'.html':'text/html','.js':'text/javascript','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.txt':'text/plain','.xml':'application/xml','.css':'text/css','.md':'text/plain','.gz':'application/gzip','.bin':'application/octet-stream'};
const server=createServer(async(req,res)=>{try{let p=decodeURIComponent(new URL(req.url,'http://x').pathname); if(p.endsWith('/'))p+='index.html';
 const d=await readFile(normalize(join(DIST,p))); res.writeHead(200,{'content-type':MIME[extname(p)]??'application/octet-stream'}); res.end(d);}
 catch{try{const d=await readFile(join(DIST,'404.html'));res.writeHead(404,{'content-type':'text/html'});res.end(d);}catch{res.writeHead(404);res.end('nf');}}});
await new Promise(r=>server.listen(0,'127.0.0.1',r)); const port=server.address().port;
const CH=join(homedir(),'.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');
const chrome=spawn(CH,['--disable-gpu','--no-sandbox','--remote-debugging-port=0','--window-size=1440,1100','about:blank'],{stdio:['ignore','pipe','pipe']});
let wsUrl=null; await new Promise((resolve,reject)=>{let buf='';chrome.stderr.on('data',d=>{buf+=d;const m=buf.match(/DevTools listening on (ws:\/\/\S+)/);if(m){wsUrl=m[1];resolve();}});setTimeout(()=>reject(new Error('chrome timeout')),20000);});
const dbg=new URL(wsUrl).port;
const target=await (await fetch(`http://127.0.0.1:${dbg}/json/new?about:blank`,{method:'PUT'})).json();
const ws=new WebSocket(target.webSocketDebuggerUrl); await new Promise(r=>ws.addEventListener('open',r,{once:true}));
let seq=0; const pending=new Map(); let errors=[];
ws.addEventListener('message',e=>{const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}
 if(m.method==='Runtime.exceptionThrown')errors.push(m.params?.exceptionDetails?.text??'exception');});
const send=(method,params={})=>new Promise(res=>{const id=++seq;pending.set(id,res);ws.send(JSON.stringify({id,method,params}));});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
await send('Page.enable'); await send('Runtime.enable');
const ev=async expr=>{const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});
 if(r.result?.exceptionDetails)throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0,400)); return r.result?.result?.value;};
const goto=async(path,wait=1400)=>{errors=[];await send('Page.navigate',{url:`http://127.0.0.1:${port}${path}`});await sleep(wait);};
const shot=async(name)=>{const r=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
 await writeFile(join(SHOTS,name),Buffer.from(r.result.data,'base64')); console.log(name,'errors',errors.length);};
const viewport=async(w,h,mobile=false)=>{await send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile});await sleep(500);};
const scrollTo=async(sel)=>{await ev(`(()=>{const e=document.querySelector('${sel}'); if(e) window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 84);})()`);await sleep(800);};

await viewport(1440,1100);
await goto('/fpga/'); await scrollTo('#fp-canvas'); await shot('build20-fpga-chip.png');
await ev(`document.querySelector('[data-zoom="clb"]').click()`); await sleep(900); await shot('build20-fpga-clb.png');
await scrollTo('#fp-lut-canvas'); await shot('build20-fpga-lut.png');
await goto('/wireless/'); await scrollTo('#res-canvas'); await sleep(600); await shot('build20-resonance-forks.png');
// detune RX antenna + 64-QAM for collapse shot
await ev(`(()=>{const set=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));};
 set('res-rx-len','150'); set('res-mod','qam64'); set('res-adv','array');})()`);
await sleep(700); await shot('build20-antenna-unified-qam.png');
// every page desktop+mobile snapshot review set
const pages=['/','/lab/','/maker/','/learn/','/pcb/','/wireless/','/fpga/','/projects/','/ips/','/processors/','/about/','/blog/','/search/','/contact/'];
const report=[];
for(const p of pages){
 await viewport(1440,1000); await goto(p,1100);
 const name=p==='/'?'home':p.replaceAll('/','');
 await shot(`build20-review-${name}-desktop.png`);
 const audit=await ev(`(()=>({overflow:document.documentElement.scrollWidth>innerWidth+2,title:document.title,h1:document.querySelector('h1')?.textContent?.trim().slice(0,60)}))()`);
 await viewport(390,844,true); await goto(p,1100); await shot(`build20-review-${name}-mobile.png`);
 const auditM=await ev(`(()=>({overflow:document.documentElement.scrollWidth>innerWidth+2}))()`);
 report.push({page:p,...audit,mobileOverflow:auditM.overflow,errors:[...errors]});
 console.log(p,JSON.stringify(report[report.length-1]));
}
await writeFile(join(SHOTS,'build20-review.json'),JSON.stringify(report,null,2));
ws.close(); chrome.kill(); server.close();
