const CACHE = "sybermtb-home-v06";
const ASSETS = ["./","./index.html","./app.js","./engine.js","./garmin.js","./trail.js","./replay.js","./names.js","./style.css","./register.js","./manifest.webmanifest","./icon-180.png","./icon-192.png","./icon-512.png"];
const URLS = new Set(ASSETS.map(a=>new URL(a,self.registration.scope).href));
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("sybermtb-home-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
  const req=event.request;
  if(req.method!=="GET"||!URLS.has(req.url))return;
  event.respondWith(caches.open(CACHE).then(async cache=>{
    const found=await cache.match(req);
    return found||fetch(req);
  }));
});
