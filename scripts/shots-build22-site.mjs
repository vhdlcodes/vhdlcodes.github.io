// Build22 site declutter + comprehensibility shots & interaction checks.
// Usage: npm run build && node scripts/shots-build22-site.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';
const ROOT='/home/jarvis/work/vhdlcodes-astro', DIST=join(ROOT,'dist'), SHOTS=join(ROOT,'shots');
await mkdir(SHOTS,{recursive:true});
const MIME={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.txt':'text/plain','.xml':'application/xml','.css':'text/css','.md':'text/plain','.gz':'application/gzip','.bin':'application/octet-stream','.pf_meta':'application/octet-stream','.pf_index':'application/octet-stream','.pf_fragment':'application/octet-stream'};
const server=createServer(async(req,res)=>{try{let p=decodeURIComponent(new URL(req.url,'http://x').pathname); if(p.endsWith('/'))p+='index.html';
 const d=await readFile(normalize(join(DIST,p))); res.writeHead(200,{'content-type':MIME[extname(p)]??'application/octet-stream'}); res.end(d);}
 catch{try{const d=await readFile(join(DIST,'404.html'));res.writeHead(200,{'content-type':'text/html'});res.end(d);}catch{res.writeHead(404);res.end('nf');}}});
await new Promise(r=>server.listen(0,'127.0.0.1',r)); const port=server.address().port;
const CH=join(homedir(),'.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');
const chrome=spawn(CH,['--disable-gpu','--no-sandbox','--remote-debugging-port=0','--window-size=1440,1100','about:blank'],{stdio:['ignore','pipe','pipe']});
let wsUrl=null;
await new Promise((resolve,reject)=>{let buf='';chrome.stderr.on('data',d=>{buf+=d;const m=buf.match(/DevTools listening on (ws:\S+)/);if(m){wsUrl=m[1];resolve();}});setTimeout(()=>reject(new Error('chrome timeout')),20000);});
const dbg=new URL(wsUrl).port;
const target=await (await fetch(`http://127.0.0.1:${dbg}/json/new?about:blank`,{method:'PUT'})).json();
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r=>ws.addEventListener('open',r,{once:true}));
let seq=0; const pending=new Map(); let errors=[];
ws.addEventListener('message',e=>{const m=JSON.parse(e.data);
 if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}
 if(m.method==='Runtime.exceptionThrown')errors.push(m.params?.exceptionDetails?.exception?.description??'exception');
 if(m.method==='Runtime.consoleAPICalled'&&m.params?.type==='error')errors.push('console: '+(m.params.args??[]).map(a=>a.value??'').join(' '));});
const send=(method,params={})=>new Promise(res=>{const id=++seq;pending.set(id,res);ws.send(JSON.stringify({id,method,params}));});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
await send('Page.enable'); await send('Runtime.enable');
const ev=async expr=>{const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});
 if(r.result?.exceptionDetails)throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0,400)); return r.result?.result?.value;};
const goto=async(path,wait=1500)=>{errors=[];await send('Page.navigate',{url:`http://127.0.0.1:${port}${path}`});await sleep(wait);};
const shot=async(name)=>{const r=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
 await writeFile(join(SHOTS,name),Buffer.from(r.result.data,'base64')); console.log(name,'errors',errors.length,errors.slice(0,2));};
const viewport=async(w,h,mobile=false)=>{await send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile});await sleep(500);};
const check=(name,ok,extra='')=>console.log((ok?'PASS':'FAIL'),name,extra);

// Home desktop + mobile
await viewport(1440,1100); await goto('/',1600);
check('home no h-overflow', await ev('document.documentElement.scrollWidth<=innerWidth+1'));
check('home gallery 3 visible + antenna', await ev(`document.body.innerText.includes('2.4 GHz antenna') && document.querySelectorAll('#examples .card').length===6`));
await shot('build22-home-clean.png');
await viewport(390,844,true); await goto('/',1400);
check('mobile home no h-overflow', await ev('document.documentElement.scrollWidth<=innerWidth+1'));
await shot('build22-mobile-home.png');

// Learn
await viewport(1440,1100); await goto('/learn/',1300);
check('learn 5 tracks, QAM in summary', await ev(`document.querySelectorAll('section[id]').length>=5 && document.body.innerText.includes('QAM & OFDM')`));
await ev(`window.scrollTo(0, document.getElementById('circuits').getBoundingClientRect().top+scrollY-90)`); await sleep(700);
await shot('build22-learn-clean.png');

// Lab clean + dropdown interaction
await goto('/lab/',2400);
check('lab examples=9 catalog=46', await ev(`document.querySelectorAll('#examples .ex').length===9 && document.querySelectorAll('.catalog-card').length===46`));
check('lab current on button', await ev(`document.getElementById('examples-current').textContent.length>3`), await ev(`document.getElementById('examples-current').textContent`));
check('lab catalog collapsed', await ev(`!document.getElementById('catalog-disclosure').open`));
await shot('build22-lab-clean.png');
await ev(`document.getElementById('examples-btn').click()`); await sleep(600);
check('dropdown opens, search focused', await ev(`!document.getElementById('examples-panel').hidden && document.activeElement.id==='examples-search'`));
await ev(`(()=>{const s=document.getElementById('examples-search');s.value='uart';s.dispatchEvent(new Event('input',{bubbles:true}));})()`); await sleep(300);
check('dropdown search filters to uart', await ev(`[...document.querySelectorAll('#examples .ex')].filter(b=>!b.hidden).map(b=>b.dataset.id).join(',')==='uart-echo'`));
await ev(`document.getElementById('examples-panel').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`); await sleep(200);
check('arrow down focuses item', await ev(`document.activeElement.dataset.id==='uart-echo'`));
await ev(`document.activeElement.click()`); await sleep(600);
check('select loads + closes + button updates', await ev(`document.getElementById('examples-panel').hidden && /UART/.test(document.getElementById('examples-current').textContent) && document.getElementById('editor').value.length>50`));
await ev(`(()=>{const s=document.getElementById('examples-search');s.value='';s.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('examples-btn').click();})()`); await sleep(500);
await shot('build22-lab-examples-menu.png');
await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.getElementById('examples-panel').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);

// Wireless SNR beginner + tooltip
await goto('/wireless/',1800);
await ev(`document.getElementById('jtab-5').click()`); await sleep(700);
await ev(`window.scrollTo(0, document.getElementById('jpanel-5').getBoundingClientRect().top+scrollY-90)`); await sleep(700);
check('snr story present', await ev(`/whisper/i.test(document.getElementById('jpanel-5').innerText) && /kTB/.test(document.getElementById('j5-out').textContent)`));
check('wireless info tips attached', await ev(`document.querySelectorAll('.info-tip').length>80`), await ev(`document.querySelectorAll('.info-tip').length`));
await shot('build22-snr-beginner.png');
// open tooltip on filter bandwidth slider (tap/click path)
await ev(`document.getElementById('j5-bw').scrollIntoView({block:'center'})`); await sleep(1000);
await ev(`document.getElementById('j5-bw').nextElementSibling.click()`); await sleep(600);
check('tooltip opens with plain text', await ev(`!document.getElementById('info-pop').hidden && /filter/i.test(document.getElementById('info-pop').textContent)`));
await shot('build22-tooltip-open.png');
await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
check('esc closes tooltip', await ev(`document.getElementById('info-pop').hidden`));

check('preset teach visible outside disclosure', await ev(`document.querySelector('.preset-card[data-preset="wifi-router"]').click(), document.getElementById('preset-teach').innerText.length>80`));
await ev(`document.getElementById('jtab-2').click()`); await sleep(500);
check('step2 RC fc readout', await ev(`/RC fc/.test(document.getElementById('j2-out').innerText)`), await ev(`document.getElementById('j2-out').innerText.slice(0,160)`));
// Mobile tooltip bottom sheet (tap)
await viewport(390,844,true); await goto('/wireless/',1600);
await ev(`document.getElementById('jtab-5').click()`); await sleep(600);
await ev(`document.getElementById('j5-bw').scrollIntoView({block:'center'})`); await sleep(1000);
await ev(`document.getElementById('j5-bw').nextElementSibling.click()`); await sleep(600);
check('mobile tooltip sheet open', await ev(`!document.getElementById('info-pop').hidden`));
check('mobile wireless no h-overflow', await ev('document.documentElement.scrollWidth<=innerWidth+1'));
await shot('build22-mobile-tooltip.png');

ws.close(); chrome.kill(); server.close();
