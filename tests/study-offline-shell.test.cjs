const test=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {createContext,runInContext}=require('node:vm');
const root=resolve(__dirname,'..');
const routes=JSON.parse(readFileSync(resolve(root,'vercel.json'),'utf8')).routes;
const origin='https://learnbot.example',scope=origin+'/study/';
const titleOf=html=>(/<title>([^<]*)<\/title>/.exec(html)||[])[1];
// Serve a path the way vercel.json does: the first matching route wins.
function serve(url){
 const path=new URL(url).pathname;
 for(const r of routes){
  const m=new RegExp('^'+r.src+'$').exec(path);if(!m)continue;
  if(r.status)return {status:r.status,body:''};
  const dest=r.dest.replace(/\$(\d)/g,(_,i)=>m[i]);
  return {status:200,body:readFileSync(resolve(root,'.'+dest),'utf8')};
 }
 return {status:404,body:''};
}
function loadWorker(){
 const store=new Map(),listeners={};let online=true;
 const fetch=async req=>{if(!online)throw new TypeError('Failed to fetch');return serve(typeof req==='string'?req:req.url)};
 const cache={async addAll(urls){for(const u of urls)store.set(u,await fetch(u))}};
 const caches={open:async()=>cache,keys:async()=>[],delete:async()=>true,match:async req=>store.get(typeof req==='string'?req:req.url)};
 const self={registration:{scope},clients:{claim:async()=>{}},addEventListener:(type,fn)=>{listeners[type]=fn}};
 runInContext(readFileSync(resolve(root,'study/sw.js'),'utf8'),createContext({self,caches,fetch,URL,Promise}));
 async function emit(type,request){let p;listeners[type]({request,waitUntil:x=>{p=x},respondWith:x=>{p=x}});return p}
 return {store,emit,offline(){online=false}};
}
test('study offline shell is the study page, not the landing page',async()=>{
 const studyTitle=titleOf(readFileSync(resolve(root,'study/index.html'),'utf8')),landingTitle=titleOf(readFileSync(resolve(root,'index.html'),'utf8'));
 assert.notEqual(studyTitle,landingTitle);
 const sw=loadWorker();await sw.emit('install');sw.offline();
 const res=await sw.emit('fetch',{method:'GET',mode:'navigate',url:scope});
 assert.ok(res,'an offline reload of /study/ should get a cached page');
 assert.equal(titleOf(res.body),studyTitle);
 for(const [url,cached] of sw.store)assert.notEqual(titleOf(cached.body),landingTitle,url+' should not cache the landing page');
});
