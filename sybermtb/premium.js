import {ElevationTiles,tilePosition} from './elevation-tiles.js?v=110';
// Private, local-first route planning, equipment, goals and ride intelligence.
import {distance,analyze,shortRide} from './engine.js?v=100';
import {rideAttempts,attemptHistory} from './intelligence.js?v=095';
import {restIntervals,hikeIntervals,replaySamples} from './replay.js?v=110';
import {fetchTrailWays,fetchOfficialLayer,cleanName} from './names.js?v=095';
const OK=Number.isFinite,clamp=(v,a,b)=>Math.min(b,Math.max(a,v)), clean=(v,n=100)=>String(v??'').replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,n);
const gps=p=>p&&OK(p.lat)&&OK(p.lon)&&Math.abs(p.lat)<=85&&Math.abs(p.lon)<=180;
export const uid=()=>globalThis.crypto?.randomUUID?.()??Date.now().toString(36)+Math.random().toString(36).slice(2);
const KEY='syber-premium-v1';
const metrics=new WeakMap();
export function premiumMetrics(r){if(!metrics.has(r))metrics.set(r,analyze(r));return metrics.get(r);}

export const initialProfile=()=>({version:1,bikes:[],assignments:{},setups:{},routes:[],activeRoute:null,goals:{distance:0,ascent:0},theme:'dark',area:null});
function finiteBound(v,lo,hi){return OK(v)&&v>=lo&&v<=hi?v:null;}
export function makeRoute(name,raw,source='My route',benchmark=null){
 if(!Array.isArray(raw)||raw.length<2||raw.length>35000)throw Error('Route needs 2–35,000 GPS points.');
 const points=[];let d=0;for(const x of raw){
  if(!gps(x)||x.breakBefore&&points.length)throw Error('Route has a GPS gap; choose a continuous track.');
  const prev=points.at(-1),step=prev?distance(prev,x):0;
  if(step>1500)throw Error('Route contains a gap over 1.5 km; choose a continuous route.');
  if(prev&&step<.5)continue;
  d+=step;
  points.push({lat:x.lat,lon:x.lon,alt:finiteBound(x.alt,-500,8000),d,...(OK(x.t)&&benchmark?{t:x.t}:{} )});
 }
 if(d<30||points.length<2||d>500000)throw Error('Plan a route between 30 m and 500 km.');
 return {id:uid(),name:clean(name)||'Untitled route',source:clean(source,80),points,benchmark:benchmark&&points.every((x,i)=>OK(x.t)&&(!i||x.t>points[i-1].t))?clean(benchmark,80):null,favorite:false};
}
export function routeStats(r){
 const p=r?.points||[];let gain=0,loss=0,coverage=0;
 for(let i=1;i<p.length;i++){const a=p[i-1],b=p[i],d=b.d-a.d;if(OK(a.alt)&&OK(b.alt)&&d>0){const dz=b.alt-a.alt;if(Math.abs(dz/d)<=.65){coverage+=d;if(dz>0)gain+=dz;else loss-=dz;}}}
 const length=p.at(-1)?.d||0,valid=length&&coverage/length>=.85;
 return {distance:length,ascent:valid?gain:null,descent:valid?loss:null,estimatedSeconds:length/3+(valid?gain/0.3:0),elevationCoverage:length?coverage/length:0};
}
// Estimate a route profile only via explicit public-tile lookup, not raw ride uploads.
export async function estimateRouteElevation(route,{fetcher=globalThis.fetch,decoder,progress=()=>{}}={}){
 if(route.points.at(-1).d>15000)throw Error('Estimate terrain for plans up to 15 km at a time.');
 const dense=[route.points[0]];
 for(let i=1;i<route.points.length;i++){const a=route.points[i-1],b=route.points[i],steps=Math.ceil((b.d-a.d)/20);for(let j=1;j<=steps;j++){const f=j/steps;dense.push({...b,lat:a.lat+(b.lat-a.lat)*f,lon:a.lon+(b.lon-a.lon)*f,alt:null,d:a.d+(b.d-a.d)*f});}}
 if(!dense.every(x=>tilePosition(x)))throw Error('Online elevation estimates are limited to the contiguous-US region.');
 const manager=new ElevationTiles({fetcher,decoder,allowed:()=>true}),mapped=[];
 try{for(let i=0;i<dense.length;i++){const p=dense[i];let alt=manager.sample(p);
  if(!OK(alt)){manager.observe({...p,accuracy:1});const deadline=Date.now()+15000;while(manager.jobs.size&&Date.now()<deadline)await new Promise(r=>setTimeout(r,40));alt=manager.sample(p);}
  mapped.push({...p,alt});if(i%50===0)progress(Math.round((i+1)/dense.length*100));
  if(i>=20&&mapped.filter(x=>OK(x.alt)).length===0)throw Error('Public elevation tiles are unavailable.');
 }
 const valid=mapped.filter(x=>OK(x.alt)).length/mapped.length;if(valid<.85)throw Error('Not enough public elevation coverage; original route kept.');
 const next=makeRoute(route.name,mapped,route.source+' · public terrain estimate');return {...next,id:route.id,favorite:route.favorite};
 }finally{manager.stop();}
}
export function steepRouteSections(r){
 const p=r.points,events=[];let j=1;
 for(let i=0;i<p.length-1;i++){j=Math.max(j,i+1);while(j<p.length-1&&p[j].d-p[i].d<60)j++;
  const d=p[j].d-p[i].d;if(d<40||d>100||!OK(p[i].alt)||!OK(p[j].alt))continue;
  const grade=(p[j].alt-p[i].alt)/d*100;
  if(Math.abs(grade)<12||Math.abs(grade)>45)continue;
  if(!events.length||p[i].d-events.at(-1).end>30||Math.sign(grade)!==Math.sign(events.at(-1).grade))events.push({start:p[i].d,end:p[j].d,grade});
  else {events.at(-1).end=p[j].d;if(Math.abs(grade)>Math.abs(events.at(-1).grade))events.at(-1).grade=grade;}
 }
 return events.slice(0,12);
}
export function reverseRoute(route){return makeRoute(route.name+' · reverse',route.points.slice().reverse(),route.source);}
export function appendRoute(route,leg){
 if(!route)return leg;
 const a=route.points.at(-1),b=leg.points[0],c=leg.points.at(-1),forward=distance(a,b),reverse=distance(a,c);
 // Join only genuinely adjacent endpoints; no straight-line route across missing trails.
 if(Math.min(forward,reverse)>12)throw Error('Route endpoints are not connected closely enough. Choose an adjoining mapped trail.');
 const next=reverse<forward?leg.points.slice().reverse():leg.points;
 return {...makeRoute(route.name,route.points.concat(next),route.source+' + '+leg.source),id:route.id,favorite:route.favorite};
}
function validateProfile(p){
 const base=initialProfile();if(!p||p.version!==1)return base;
 base.theme=p.theme==='light'?'light':'dark';
 base.goals={distance:finiteBound(p.goals?.distance,0,1000000)??0,ascent:finiteBound(p.goals?.ascent,0,100000)??0};
 base.bikes=(Array.isArray(p.bikes)?p.bikes:[]).slice(0,30).filter(b=>b&&typeof b.id==='string'&&typeof b.name==='string').map(b=>({id:clean(b.id,100),name:clean(b.name),type:b.type==='eMTB'?'eMTB':'MTB',base:finiteBound(b.base,0,1e8)??0,serviceAt:finiteBound(b.serviceAt,0,1e8)??0,interval:finiteBound(b.interval,0,1e7)??0,front:finiteBound(b.front,0,100),rear:finiteBound(b.rear,0,100),fork:finiteBound(b.fork,0,400),shock:finiteBound(b.shock,0,500),notes:clean(b.notes,300)}));
 if(p.assignments&&typeof p.assignments==='object')for(const [id,b] of Object.entries(p.assignments).slice(0,10000))if(base.bikes.some(x=>x.id===b))base.assignments[id]=b;
 if(p.setups&&typeof p.setups==='object')for(const [id,b] of Object.entries(p.setups).slice(0,10000)){
 if(!b||typeof b!=='object')continue;base.setups[id]={name:clean(b.name),front:finiteBound(b.front,0,100),rear:finiteBound(b.rear,0,100),fork:finiteBound(b.fork,0,400),shock:finiteBound(b.shock,0,500),notes:clean(b.notes,300)};
 }
 base.routes=[];for(const r of (Array.isArray(p.routes)?p.routes:[]).slice(0,30)){
  try{const z=makeRoute(r.name,r.points,r.source,r.benchmark);z.id=clean(r.id,100)||z.id;z.favorite=r.favorite===true;base.routes.push(z);}catch{}
 }
 base.activeRoute=base.routes.some(r=>r.id===p.activeRoute)?p.activeRoute:null;
 if(p.area&&Array.isArray(p.area.ways)&&p.area.ways.length<=200){const ways=[];for(const w of p.area.ways)try{const r=makeRoute(w.name,w.points,w.source);r.id=clean(w.id,100)||r.id;r.difficulty=clean(w.difficulty,80);r.access=clean(w.access,80);ways.push(r);}catch{}base.area={ways,stamp:finiteBound(p.area.stamp,0,1e16)??0,label:clean(p.area.label,100)};}
 return base;
}
export function readProfile(storage=globalThis.localStorage){try{return validateProfile(JSON.parse(storage?.getItem(KEY)||'null'));}catch{return initialProfile();}}
export function writeProfile(p,storage=globalThis.localStorage){
 // Keep the profile/vector map deliberately bounded below typical localStorage quota.
 const z=validateProfile(p),s=JSON.stringify(z);
 if(s.length>2200000)throw Error('Offline maps and plans exceed local storage. Remove an old area or plan.');
 storage.setItem(KEY,s);return z;
}
export const activePlan=p=>p.routes.find(r=>r.id===p.activeRoute)||null;
export function bikeDistance(b,p,rides){return b.base+rides.filter(r=>r.origin!=='demo'&&p.assignments[r.id]===b.id).reduce((n,r)=>n+(premiumMetrics(r).distance||0),0);}
export function weeklyProgress(rides,now=Date.now()){
 const day=new Date(now),delta=(day.getDay()+6)%7;day.setDate(day.getDate()-delta);day.setHours(0,0,0,0);
 const list=rides.filter(r=>r.origin!=='demo'&&r.points[0].t*1000>=day.getTime()&&r.points[0].t*1000<=now);
 return {rides:list.length,distance:list.reduce((s,r)=>s+(premiumMetrics(r).distance||0),0),ascent:list.reduce((s,r)=>s+(premiumMetrics(r).ascent||0),0)};
}
export function rideIntelligence(r,rides,groups){
 if(r.origin==='demo'||shortRide(r))return [];
 const a=premiumMetrics(r),earlier=rides.filter(x=>x.id!==r.id&&x.kind===r.kind&&x.origin!=='demo'&&!shortRide(x)&&x.points[0].t<r.points[0].t);
 const out=[];
 for(const g of groups)for(const attempt of g.attempts.filter(x=>x.rideId===r.id)){
  const h=attemptHistory(attempt,g);if(!h.latest||!h.prior.length)continue;
  const pct=100*(h.latest.elapsed-attempt.elapsed)/h.latest.elapsed;
  if(h.best?.id===attempt.id&&h.prior.every(x=>attempt.elapsed<x.attempt.elapsed-1))out.push({kind:'trail-record',name:attempt.name,seconds:Math.min(...h.prior.map(x=>x.attempt.elapsed))-attempt.elapsed,pct});
  else if(Math.abs(pct)>=3)out.push({kind:'trail-change',name:attempt.name,pct,seconds:h.latest.elapsed-attempt.elapsed});
 }
 if(earlier.length){
  if(earlier.every(x=>a.distance>premiumMetrics(x).distance+10))out.push({kind:'distance-record',value:a.distance});
  if(OK(a.ascent)&&earlier.some(x=>OK(premiumMetrics(x).ascent))&&earlier.filter(x=>OK(premiumMetrics(x).ascent)).every(x=>a.ascent>premiumMetrics(x).ascent+3))out.push({kind:'ascent-record',value:a.ascent});
  const prev=premiumMetrics(earlier.sort((a,b)=>b.points[0].t-a.points[0].t)[0]);
  if(OK(a.climbHr)&&OK(prev.climbHr)&&OK(a.vam)&&OK(prev.vam)&&prev.vam>0&&Math.abs(a.climbHr-prev.climbHr)<=5&&a.vam/prev.vam>1.05)out.push({kind:'climb-change',pct:100*(a.vam/prev.vam-1)});
 }
 return out.slice(0,4);
}
export function technicalAnalytics(r){
 const p=replaySamples(r),hikes=hikeIntervals(p),rests=restIntervals(p),sum=segments=>segments.reduce((v,x)=>v+x.end-x.start,0);
 let hD=0,hGain=0,hKnown=0,restHR=[],corners=[];
 const byTime=new Map(p.map(x=>[x.t,x]));
 let j=0;for(let i=1;i<p.length;i++){const a=p[i-1],b=p[i];while(j<hikes.length&&hikes[j].end<=a.t)j++;
  if(hikes[j]&&a.t>=hikes[j].start&&b.t<=hikes[j].end&&!b.breakBefore&&b.t-a.t<=20){hD+=Math.max(0,b.d-a.d);if(OK(a.alt)&&OK(b.alt)){hKnown++;hGain+=Math.max(0,b.alt-a.alt);}}
 }
 for(const s of rests){const a=byTime.get(s.start),b=byTime.get(s.end);if(s.end-s.start>=30&&OK(a?.hr)&&OK(b?.hr))restHR.push(a.hr-b.hr);}
 let prev=null,mid=null;for(const x of p){if(x.breakBefore||prev&&x.t-prev.t>30){prev=null;mid=null;}if(!prev){prev=x;continue;}if(distance(prev,x)<15)continue;
  if(mid){const A=distance(mid,prev),B=distance(prev,x),C=distance(mid,x);
   if(A>=15&&B>=15&&A<=45&&B<=45&&C>4&&OK(prev.speed)&&prev.speed>=1.5&&prev.speed<=18){
    const angle=Math.acos(clamp((A*A+B*B-C*C)/(2*A*B),-1,1)),turn=Math.PI-angle,area=A*B*Math.sin(angle)/2,radius=area>0?A*B*C/(4*area):Infinity;
    if(turn>=Math.PI/4&&radius>=4&&radius<=100)corners.push({speed:prev.speed,lateral:prev.speed**2/radius,t:prev.t});
   }
  }mid=prev;prev=x;
 }
 return {hikeSeconds:sum(hikes),hikeDistance:hD,hikeAscent:hKnown?hGain:null,restSeconds:sum(rests),restCount:rests.length,restHR:restHR.length?restHR.reduce((a,b)=>a+b,0)/restHR.length:null,restHRCount:restHR.length,
  corners:corners.length,cornerSpeed:corners.length?corners.reduce((a,b)=>a+b.speed,0)/corners.length:null,cornerLatG:corners.length?Math.max(...corners.map(x=>x.lateral))/9.80665:null,
  sampleCoverage:p.length>=2,hikeCoverage:p.filter(x=>OK(x.alt)&&OK(x.speed)).length>=5,cornerCoverage:p.length>=5,};
}
// Nearby search sends only a rounded geographic area. The downloaded named
// vectors are local offline geometry; they are not navigation-grade basemaps.
export function nearbyBounds(p){if(!gps(p))throw Error('Provide a valid location.');const g=.025,s=Math.floor(p.lat/g)*g,w=Math.floor(p.lon/g)*g;return [s-g,w-g,s+2*g,w+2*g].map(x=>+x.toFixed(3));}
export async function discoverTrails(p,fetcher=fetch){
 const bounds=nearbyBounds(p);const results=await Promise.allSettled([
  fetchTrailWays(bounds,fetcher),
  fetchOfficialLayer({url:'https://partnerships.nationalmap.gov/arcgis/rest/services/USGSTrails/MapServer/0',label:'USGS trails',fields:['name','namealternate'],name:'name',alt:'namealternate',where:"trailtype = 'Terra Trail' AND (name IS NOT NULL OR namealternate IS NOT NULL)"},fetcher,bounds)
 ]);
 const ways=[],seen=new Set();
 for(const result of results){if(result.status!=='fulfilled')continue;const rows=Array.isArray(result.value)?result.value.filter(w=>w.type==='way'&&w.tags?.highway):result.value.trails;
  for(const w of rows){try{
   const name=cleanName(w.tags?.name||w.tags?.official_name||w.tags?.alt_name,80);if(!name||['no','private'].includes(w.tags?.access)||w.tags?.bicycle==='no')continue;
   const points=w.geometry;if(!points?.length||points.length>5000)continue;
   const r=makeRoute(name,points,w.source||'OpenStreetMap');
   if(!r.points.some(x=>distance(p,x)<6000))continue;
   const k=name.toLowerCase()+':'+Math.round(r.points[0].lat*1000)+':'+Math.round(r.points[0].lon*1000);if(seen.has(k))continue;seen.add(k);
   r.difficulty=w.tags?.['mtb:scale']!=null?'Mapped MTB scale '+clean(w.tags['mtb:scale'],15):'Difficulty unknown';r.access=w.tags?.bicycle==='yes'||w.tags?.bicycle==='designated'?'Mapped bike access':'Check riding access';ways.push(r);
  }catch{}}
 }
 if(!ways.length&&results.every(x=>x.status==='rejected'))throw Error('Public trail map services unavailable. Try again later.');
 ways.sort((a,b)=>Math.min(distance(p,a.points[0]),distance(p,a.points.at(-1)))-Math.min(distance(p,b.points[0]),distance(p,b.points.at(-1))));
 // limit storage and map complexity while preserving actual path shape
 let count=0;const limited=[];for(const w of ways){if(limited.length>=120||count+w.points.length>8000)continue;count+=w.points.length;limited.push(w);}
 return {ways:limited,stamp:Date.now(),label:'Nearby mapped trails'};
}
export function backupPayload(rides,profile){return {format:'SyberMTB local backup',version:1,created:Date.now(),rides:structuredClone(rides.filter(r=>r.origin!=='demo')),profile:validateProfile(profile)};}
export function readBackup(text){
 if(typeof text!=='string'||text.length>80e6)throw Error('Backup exceeds 80 MB.');
 const b=JSON.parse(text);if(b.format!=='SyberMTB local backup'||b.version!==1||!Array.isArray(b.rides)||b.rides.length>5000)throw Error('Not a supported Syber Trails backup.');
 const seen=new Set();
 for(const r of b.rides){
  if(!r||typeof r.id!=='string'||!r.id||seen.has(r.id)||!['MTB','eMTB'].includes(r.kind)||!Array.isArray(r.points)||r.points.length<2||r.points.length>500000||r.origin==='demo')throw Error('Backup has an invalid ride.');
  let last=-Infinity,lastD=-Infinity;for(const p of r.points){if(!p||!OK(p.t)||p.t<=last||!OK(p.d)||p.d<lastD||p.d<0)throw Error('Backup contains invalid recorded points.');last=p.t;lastD=p.d;}
  // decoded capture snapshots are kept intact for export and undo.
  seen.add(r.id);
 }
 return {rides:b.rides,profile:validateProfile(b.profile)};
}
