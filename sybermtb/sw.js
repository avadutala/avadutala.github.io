const CACHE = "sybermtb-home-v112";
const ASSETS = ["./","./index.html","./app.js?v=111","./dashboard.js?v=110","./account.js?v=097","./pull-refresh.js?v=097","./recording.js?v=100","./record-ui.js?v=110","./ride-voice.js?v=110","./live-trail.js?v=110","./trail-cues.js?v=110","./elevation-tiles.js?v=110","./premium.js?v=110","./premium-ui.js?v=111","./phone-exchange.js?v=111","./cinema.js?v=110","./route-guide.js?v=110","./device-comparison.js?v=110","./archive.js?v=110","./engine.js?v=100","./garmin.js?v=093","./trail.js?v=095","./replay.js?v=110","./names.js?v=095","./intelligence.js?v=095","./sensors.js?v=100","./watch-motion.js?v=100","./fit-profile.js?v=080","./style.css?v=110","./register.js?v=080","./manifest.webmanifest","./icon-180.png","./icon-192.png","./icon-512.png","./icon-maskable-512.png"];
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
