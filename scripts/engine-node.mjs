// Runs Verilog through the site's own simulation engine, in Node (tests only).
import { readFileSync } from 'node:fs';
const dir = new URL('../public/engine/', import.meta.url).pathname;
globalThis.self ??= globalThis; globalThis.WorkerGlobalScope ??= function(){}; globalThis.location ??= {href:'file://'+dir};
const mods={}, wasm={};
async function stage(name, files, args){
  mods[name] ??= (await import(dir+name+'.mjs')).default;
  wasm[name] ??= await WebAssembly.compile(readFileSync(dir+name+'.wasm'));
  const out=[],err=[];
  const rt=await mods[name]({instantiateWasm:(im,cb)=>{WebAssembly.instantiate(wasm[name],im).then(i=>cb(i));return{}},locateFile:p=>dir+p,print:t=>out.push(t),printErr:t=>err.push(t)});
  rt.FS.mkdirTree('/work');rt.FS.mkdirTree('/.engine');
  for(const [p,d] of Object.entries(files)) rt.FS.writeFile(p,d);
  rt.FS.chdir('/work'); let code=0;
  try{code=rt.callMain(args)??0}catch(e){if(typeof e?.status==='number')code=e.status;else throw e}
  return{code,out:out.join('\n'),err:err.join('\n'),rt};
}
const conf=(top)=>['basedir:/work','module:system.vpi','module:v2005_math.vpi','module:v2009.vpi','-t:dll','flag:DLL=vvp.tgt','generation:2012','generation:no-specify','out:/.engine/program.vvp','iwidth:32','widthcap:65536','functor:cprop','functor:nodangle','root:'+top,''].join('\n');
export async function simulate(src, top, files={}, args=[]){
  const pp=await stage('ivlpp',{'/work/a.v':src,'/.engine/flags':'D:__ICARUS__=1\n'},['-F','/.engine/flags','-L','-o','/.engine/p.v','/work/a.v']);
  if(pp.code) return {ok:false,log:pp.err+pp.out};
  const cc=await stage('ivl',{'/.engine/p.v':new Uint8Array(pp.rt.FS.readFile('/.engine/p.v')),'/.engine/engine.conf':conf(top)},['-C/.engine/engine.conf','--','/.engine/p.v']);
  if(cc.code||!cc.rt.FS.analyzePath('/.engine/program.vvp').exists) return {ok:false,log:cc.err+cc.out};
  const r=await stage('vvp',{...files,'/.engine/program.vvp':new Uint8Array(cc.rt.FS.readFile('/.engine/program.vvp'))},['/.engine/program.vvp',...args]);
  const read=(p)=>r.rt.FS.analyzePath(p).exists?new TextDecoder().decode(r.rt.FS.readFile(p)):null;
  return{ok:r.code===0,out:r.out,log:cc.err+r.err,read};
}
