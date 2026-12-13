/* Žvyrkelis – programėlės ir žemėlapio talpykla (veikia ir be ryšio peržiūrėtose vietose) */
const APP='zv-app-v19',TILES='zv-tiles-v1',MAXT=3000;
const SHELL=['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png','icon-maskable.png',
 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'];
const TILE_HOSTS=/(^|\.)tile\.openstreetmap\.org$|(^|\.)opentopomap\.org$|(^|\.)arcgisonline\.com$/;
const STATIC_HOSTS=/^(cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/;
self.addEventListener('install',e=>{e.waitUntil(caches.open(APP).then(c=>Promise.all(SHELL.map(u=>c.add(u).catch(()=>{})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==APP&&k!==TILES).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
let puts=0;
async function trim(){const c=await caches.open(TILES);const ks=await c.keys();for(let i=0;i<ks.length-MAXT;i++)await c.delete(ks[i])}
self.addEventListener('fetch',e=>{
 const r=e.request;if(r.method!=='GET')return;
 const u=new URL(r.url);
 if(u.origin===location.origin){
  /* programėlė: pirma tinklas (kad gautum naujausią versiją), be ryšio – talpykla */
  e.respondWith(fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(APP).then(c=>c.put(r,cp))}return res}).catch(()=>caches.match(r,{ignoreSearch:true}).then(m=>m||caches.match('index.html'))));
  return;
 }
 if(STATIC_HOSTS.test(u.hostname)){
  e.respondWith(caches.match(r).then(m=>m||fetch(r).then(res=>{if(res.ok||res.type==='opaque'){const cp=res.clone();caches.open(APP).then(c=>c.put(r,cp))}return res})));
  return;
 }
 if(TILE_HOSTS.test(u.hostname)){
  e.respondWith(caches.open(TILES).then(c=>c.match(r).then(m=>{
   if(m)return m;
   return fetch(r).then(res=>{if(res.ok&&res.type!=='opaque'){c.put(r,res.clone());if(++puts%100===0)trim()}return res});
  })));
 }
 /* maršrutų, paieškos, orų ir Google užklausos eina tiesiai į tinklą */
});
