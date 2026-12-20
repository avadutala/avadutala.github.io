// Live names are matched locally to public geometry; only rounded geographic boxes leave the phone.
import {trailBounds,matchTrailNames,fetchOfficialLayer,fetchTrailWays,cleanName,NAMING_VERSION} from './names.js?v=095';
import {approachingJunction,approachingTerrain} from './trail-cues.js?v=110';
import {ElevationTiles} from './elevation-tiles.js?v=110';
const ok=Number.isFinite;
const USGS={url:'https://partnerships.nationalmap.gov/arcgis/rest/services/USGSTrails/MapServer/0',label:'USGS trails',fields:['name','namealternate'],name:'name',alt:'namealternate',where:"trailtype = 'Terra Trail' AND (name IS NOT NULL OR namealternate IS NOT NULL)"};
const AZ=[
 {url:'https://services3.arcgis.com/0OPQIK59PJJqLK0A/ArcGIS/rest/services/Trails_Final/FeatureServer/0',label:'Maricopa County trail GIS',fields:['TrailName','NAME','ParkName'],name:'TrailName',park:'ParkName'},
 {url:'https://maps.phoenix.gov/pub/rest/services/Public/Trails_PRD/MapServer/0',label:'Phoenix trail GIS',fields:['TRAIL_NAME','PRESERVE_NAME','PROPERTY_NAME'],name:'TRAIL_NAME',park:'PRESERVE_NAME'}
];
export function recentTrailWindow(points){
 const last=points.at(-1);if(!last||!ok(last.dist)||!ok(last.accuracy)||last.accuracy>20)return null;
 let i=points.length-1;
 while(i>0){
  const a=points[i-1],b=points[i];
  if(b.breakBefore||!ok(a.dist)||!ok(a.t)||b.t-a.t>15||last.t-a.t>150||last.dist-a.dist>300||!ok(a.accuracy)||a.accuracy>25)break;
  i--;
 }
 const first=points[i];if(last.dist-first.dist<75||points.length-i<5)return null;
 return {points:points.slice(i).map(p=>({...p,d:p.dist-first.dist}))};
}
// Past rides provide an entirely offline geometry source, not a claim of verified current trail identity.
export function savedTrailWays(rides){
 const result=[];
 for(const r of rides.slice(0,60)){
  if(r.origin==='demo'||r.trailMatch?.version!==NAMING_VERSION)continue;
  for(const s of r.trailMatch.segments||[]){
   const name=r.trailMatch.names?.find(n=>n.key===s.key)?.name;
   if(!name||s.end-s.start<2||result.length>=500)continue;
   const geometry=r.points.slice(s.start,s.end+1).filter(p=>ok(p.lat)&&ok(p.lon));
   if(geometry.length>=3)result.push({tags:{name},geometry,source:'Saved trail trace'});
  }
 }
 return result;
}
export function currentTrail(window,ways){
 if(!window||!ways.length)return null;
 const m=matchTrailNames(window,ways),tail=window.points.at(-1);
 const s=m.segments.at(-1);if(!s)return null;
 const a=window.points[s.start],b=window.points[s.end],n=m.names.find(x=>x.key===s.key);
 if(!a||!b||!n||b.d-a.d<70||tail.d-b.d>32||tail.t-b.t>12||m.coverage<.5)return null;
 return {name:cleanName(n.name,100),source:n.source,t:tail.t,d:tail.dist};
}
export class LiveTrailTracker{
 constructor({saved=[],online=false,onlineElevation=false,fetcher=globalThis.fetch,onChange=()=>{},allowed=()=>true}={}){
  this.saved=saved;this.online=online;this.fetcher=fetcher;this.onChange=onChange;this.allowed=allowed;this.catalog=[];this.lastLocal=-Infinity;this.lastNetwork=-Infinity;this.latest=null;this.current=null;this.dead=false;this.cache=new Map();this.controller=null;this.nextJunction=null;this.junctionAt=-Infinity;this.nextForecast=null;this.forecastAt=-Infinity;
  this.elevation=online&&onlineElevation?new ElevationTiles({fetcher,allowed:()=>!this.dead&&this.allowed()}):null;
 }
 setMatch(candidate){
  if(this.current?.name!==candidate?.name){this.nextJunction=null;this.junctionAt=-Infinity;this.nextForecast=null;this.forecastAt=-Infinity;}
  this.current=candidate;
  this.onChange(candidate);
 }
 observe(points){
  if(this.dead)return;
  const tail=points.at(-1);if(!tail)return;this.latest=points;this.elevation?.observe(tail);
  if(tail.breakBefore){this.current=null;this.nextJunction=null;this.junctionAt=-Infinity;this.nextForecast=null;this.forecastAt=-Infinity;this.lastLocal=-Infinity;this.lastNetwork=-Infinity;this.onChange(null);return;}
  if(tail.t-this.lastLocal<12)return;this.lastLocal=tail.t;
  const w=recentTrailWindow(points);
  if(!w)this.setMatch(null);else this.setMatch(currentTrail(w,[...this.saved,...(this.online&&this.allowed()?this.catalog:[])]));
  if(!this.online||!this.allowed()||globalThis.navigator?.onLine===false||this.controller||tail.t-this.lastNetwork<120)return;
  // Prefetch a rounded map area as soon as reliable recent fixes exist.
  const area=w||{points:points.slice(-10).filter(p=>ok(p.accuracy)&&p.accuracy<=20)};const b=trailBounds(area);if(!b)return;const key=b.join(',');
  if(this.cache.has(key)&&Date.now()-this.cache.get(key)<30*60*1000)return;
  this.lastNetwork=tail.t;this.controller=new AbortController();this.cache.set(key,Date.now());
  void this.load(b,this.controller);
 }
 async load(b,controller){
  const time=setTimeout(()=>controller.abort(),18000),request=(url,opts={})=>this.fetcher(url,{...opts,signal:controller.signal});
  try{
   const phoenix=b[0]>32.9&&b[2]<34.2&&b[1]>-113.3&&b[3]<-111;
   const layers=phoenix?[...AZ,USGS]:[USGS];
   const results=await Promise.allSettled(layers.map(l=>fetchOfficialLayer(l,request,b)));
   let ways=results.flatMap(r=>r.status==='fulfilled'?r.value.trails:[]);
   if(!this.dead&&this.allowed()&&!controller.signal.aborted&&!currentTrail(recentTrailWindow(this.latest||[]),ways)){
    try{const osm=await fetchTrailWays(b,request);ways=ways.concat(osm.filter(e=>e.type==='way'&&Array.isArray(e.geometry)&&e.tags?.highway));}catch{}
   }
   if(this.dead||!this.allowed()||controller.signal.aborted)return;
   // A fresh result for the latest window, not a stale result from where the request began.
   this.catalog=ways.slice(0,3000);this.nextJunction=null;this.junctionAt=-Infinity;this.nextForecast=null;this.forecastAt=-Infinity;
   const latest=this.latest;if(latest)this.setMatch(currentTrail(recentTrailWindow(latest),[...this.saved,...this.catalog]));
   if(!ways.length)this.cache.delete(b.join(','));
  }catch{this.cache.delete(b.join(','));}finally{clearTimeout(time);if(this.controller===controller)this.controller=null;}
 }
 junction(points){
  if(this.dead||!this.online||!this.allowed()||!this.current||!this.catalog.length)return null;
  const p=points.at(-1);if(!p||p.breakBefore||!ok(p.accuracy)||p.accuracy>15||p.t<this.current.t||p.t-this.current.t>30||p.dist-this.current.d>70)return null;
  if(p.t-this.junctionAt>=3){this.junctionAt=p.t;const j=approachingJunction(points,this.current,this.catalog);this.nextJunction=j?{...j,atD:p.dist}:null;}
  const j=this.nextJunction;if(!j)return null;const d=j.distance-(p.dist-j.atD);
  return d>=22?{...j,distance:d}:null;
 }
 forecast(points,junction=null){
  if(this.dead||!this.current)return null;
  const p=points.at(-1);if(!p||p.breakBefore||!ok(p.accuracy)||p.accuracy>15||p.t<this.current.t||p.t-this.current.t>30||p.dist-this.current.d>70)return null;
  if(p.t-this.forecastAt>=4){
   this.forecastAt=p.t;
   const ways=[...this.saved,...(this.online&&this.allowed()&&this.elevation?this.catalog:[])];
   const f=approachingTerrain(points,this.current,ways,{elevation:x=>this.elevation?.sample(x)??null,junction});
   this.nextForecast=f?{...f,atD:p.dist}:null;
  }
  const f=this.nextForecast;if(!f)return null;const d=f.distance-(p.dist-f.atD);
  return d>=8&&(!junction||d+60<junction.distance)?{...f,distance:d}:null;
 }
 stop(){this.dead=true;this.controller?.abort();this.controller=null;this.current=null;this.elevation?.stop();}

}
