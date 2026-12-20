import {distance,buildRide} from './engine.js?v=100';
const finite=Number.isFinite;
const MAX_POINTS=180000;
export function createDraft(kind='MTB',now=Date.now()){
 if(!['MTB','eMTB'].includes(kind))throw Error('Select a mountain bike type.');
 return {version:1,id:'phone-'+crypto.randomUUID(),kind,started:now,ended:now,paused:true,points:[],total:0,active:0,moving:0,segment:0,breakNext:true,autoPause:true};
}
export function resumeDraft(d,now=Date.now()){if(!d.paused)return;d.paused=false;d.segment++;d.breakNext=true;d.ended=now;}
export function pauseDraft(d,now=Date.now()){d.paused=true;d.breakNext=true;d.ended=now;}
export function addFix(d,fix){
 if(d.paused)return {ok:false,reason:'Paused'};
 if(d.points.length>=MAX_POINTS)return {ok:false,reason:'Recording capacity reached'};
 const c=fix.coords||{},t=fix.timestamp/1000;
 if(![c.latitude,c.longitude,c.accuracy,t].every(finite)||Math.abs(c.latitude)>90||Math.abs(c.longitude)>180||c.accuracy<=0||c.accuracy>35)return {ok:false,reason:'Waiting for an accurate GPS fix'};
 let p=d.points.at(-1);
 if(p&&t<=p.t)return {ok:false,reason:'Waiting for a fresh GPS fix'};
 if(fix.timestamp<d.started-2000)return {ok:false,reason:'Waiting for a fresh GPS fix'};
 const point={t,lat:c.latitude,lon:c.longitude,alt:finite(c.altitude)&&(!finite(c.altitudeAccuracy)||c.altitudeAccuracy<=45)?c.altitude:null,
   speed:finite(c.speed)&&c.speed>=0&&c.speed<=35?c.speed:null,accuracy:c.accuracy,altAccuracy:finite(c.altitudeAccuracy)?c.altitudeAccuracy:null,heading:finite(c.heading)?c.heading:null,hr:null,cadence:null,power:null,temp:null,segment:d.segment};
 let dt=p?t-p.t:0,delta=0,br=d.breakNext||dt>30||!p;
 if(br){if(!d.breakNext&&p){d.segment++;point.segment=d.segment;}point.breakBefore=true;point.speed=null;}
 else{
   const raw=distance(p,point);
   if(raw/dt>35)return {ok:false,reason:'GPS jump rejected'};
   // Small coordinate jitter while stationary must not inflate distance.
   const jitter=Math.min(8,Math.max(2,(p.accuracy+c.accuracy)*0.25));
   const stopped=point.speed!=null&&point.speed<0.5;
   if(raw<jitter&&(stopped||point.speed==null)){point.lat=p.lat;point.lon=p.lon;point.speed=0;}
   else delta=raw;
   if(point.speed==null)point.speed=delta/dt;
   d.active+=dt;if(delta/dt>=0.5&&point.speed>=0.5)d.moving+=dt;
 }
 d.total+=delta;point.dist=d.total;d.points.push(point);d.breakNext=false;d.ended=Math.max(d.ended,fix.timestamp);
 return {ok:true,point};
}
export function draftStats(d,now=Date.now()){
 if(!d)return {distance:0,elapsed:0,moving:0,speed:null,average:null,peak:null,gain:null};
 let gain=0,alt=null,has=false,peak=null;
 for(const p of d.points){
   if(p.breakBefore){alt=null;}
   if(finite(p.speed))peak=Math.max(peak??0,p.speed);
   if(!finite(p.alt))continue;
   if(alt===null){alt=p.alt;continue;}
   if(Math.abs(p.alt-alt)>=4){gain+=Math.max(0,p.alt-alt);alt=p.alt;has=true;}
 }
 return {distance:d.total,elapsed:Math.max(0,((d.paused?d.ended:now)-d.started)/1000),active:d.active,moving:d.moving,speed:d.paused?null:d.points.at(-1)?.speed??null,average:d.moving>0?d.total/d.moving:null,peak,gain:has?gain:null};
}
export function draftToRide(d,name=''){
 if(d.points.length<2)throw Error('At least two accurate GPS points are needed to save a ride.');
 const stats=draftStats(d),points=d.points.map(x=>({...x}));
 return buildRide({id:d.id,name:name.trim().slice(0,120)||'Phone MTB ride',kind:d.kind,source:'SyberMTB GPS',origin:'phone-recorded',recording:{segments:d.segment,gaps:points.filter(p=>p.breakBefore).length-1},...(d.phoneMotion?{phoneMotion:structuredClone(d.phoneMotion)}:{}),session:{dist:d.total,elapsed:stats.elapsed,timer:d.autoPause===false?d.active:d.moving},points});
}
function xml(s){return String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[x]));}
export function rideGPX(r){
 const pts=r.points.filter(p=>finite(p.lat)&&finite(p.lon)&&finite(p.t));
 if(!pts.length)throw Error('No GPS points to export.');
 let tracks=[],seg=[];
 for(const p of pts){if(p.breakBefore&&seg.length){tracks.push(seg.join(''));seg=[];}seg.push('<trkpt lat="'+p.lat.toFixed(7)+'" lon="'+p.lon.toFixed(7)+'">'+(finite(p.alt)?'<ele>'+p.alt.toFixed(2)+'</ele>':'')+'<time>'+new Date(p.t*1000).toISOString()+'</time></trkpt>');}
 if(seg.length)tracks.push(seg.join(''));
 return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="SyberMTB" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>'+xml(r.name)+'</name><type>'+xml(r.kind==='eMTB'?'E-Mountain Bike Ride':'Mountain Bike Ride')+'</type>'+tracks.map(t=>'<trkseg>'+t+'</trkseg>').join('')+'</trk></gpx>';
}
// Separate IndexedDB keeps compatibility with previous ride library and migrations.
export class DraftStore{
 constructor(){this.db=null;}
 async open(){
  if(this.db)return;
  this.db=await new Promise((resolve,reject)=>{const q=indexedDB.open('sybermtb-recorder-v1',1);q.onupgradeneeded=()=>q.result.createObjectStore('drafts');q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
 }
 async op(mode,fn){
  await this.open();return new Promise((resolve,reject)=>{const tx=this.db.transaction('drafts',mode),store=tx.objectStore('drafts');let result;const q=fn(store);q.onsuccess=()=>{result=q.result;};tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
 }
 get(){return this.op('readonly',s=>s.get('current'));}
 put(d){return this.op('readwrite',s=>s.put(d,'current'));}
 clear(){return this.op('readwrite',s=>s.delete('current'));}
}
