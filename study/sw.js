'use strict';
const CACHE_PREFIX='learnbot-study-', CACHE=CACHE_PREFIX+'shell-v3';
const ASSETS=['./','./index.html','./style.css','./paper.css','./app.js','./engine.js','./manifest.webmanifest','./icons/learnbot-192.png','./icons/learnbot-512.png'].map(p=>new URL(p,self.registration.scope).href);
const SHELL=new URL('./index.html',self.registration.scope).href;
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(CACHE_PREFIX)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 const r=e.request;if(r.method!=='GET'||!ASSETS.includes(r.url))return;
 if(r.mode==='navigate'){e.respondWith(fetch(r).catch(()=>caches.match(SHELL)));return}
 e.respondWith(caches.match(r).then(cached=>cached||fetch(r)));
});
