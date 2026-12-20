const CACHE = "sybermtb-home-v093";
const ASSETS = ["./","./index.html","./app.js?v=093","./engine.js?v=080","./garmin.js?v=093","./trail.js?v=080","./replay.js?v=080","./names.js?v=080","./intelligence.js?v=080","./sensors.js?v=080","./fit-profile.js?v=080","./style.css?v=080","./register.js?v=080","./manifest.webmanifest","./icon-180.png","./icon-192.png","./icon-512.png"];
const URLS = new Set(ASSETS.map(a=>new URL(a,self.registration.scope).href));
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS.map(a=>new Request(new URL(a,self.registration.scope),{cache:"reload"})))).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("sybermtb-home-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
  const req=event.request;
  if(req.mode==="navigate"&&new URL(req.url).origin===self.location.origin&&new URL(req.url).pathname===new URL("./",self.registration.scope).pathname){event.respondWith(fetch(req,{cache:"no-cache"}).catch(()=>caches.open(CACHE).then(c=>c.match(new URL("./",self.registration.scope).href))));return;}
  if(req.method!=="GET"||!URLS.has(req.url))return;
  event.respondWith(caches.open(CACHE).then(async cache=>{
    const found=await cache.match(req);
    return found||fetch(req);
  }));
});
