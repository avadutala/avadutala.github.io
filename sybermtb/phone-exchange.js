// Private, explicitly exported summary/track exchange — not a cloud sync or
// full-fidelity backup. No credentials or embedded original FIT payloads.
import {buildRide,distance as geoDistance} from './engine.js?v=100';
const F=Number.isFinite,limit=80_000_000,clamp=(v,a,b)=>F(v)&&v>=a&&v<=b?v:null;
const text=(s,n=120)=>String(s??'').replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,n);
const validPosition=p=>p&&F(p.t)&&p.t>946684800&&p.t<4102444800&&F(p.lat)&&Math.abs(p.lat)<=90&&F(p.lon)&&Math.abs(p.lon)<=180;
function buckets(points,raw){
 if(!Array.isArray(raw))return null;
 const seen=new Set(),out=[];
 for(const q of raw.slice(0,43200)){if(!q||!Number.isInteger(q.t)||q.t<points[0].t-1||q.t>points.at(-1).t+1||seen.has(q.t))continue;seen.add(q.t);
  out.push({t:q.t,accelCount:Math.floor(clamp(q.accelCount,0,1000)??0),gyroCount:Math.floor(clamp(q.gyroCount,0,1000)??0),totalPeak:clamp(q.totalPeak,0,50),dynamicPeak:clamp(q.dynamicPeak,0,50),rotationPeak:clamp(q.rotationPeak,0,10000)});}
 return out.sort((a,b)=>a.t-b.t);
}
export function createPhoneExchange(rides){
 const output=[];let skipped=0;
 for(const r of rides){
  if(!r||r.origin==='demo'||!['MTB','eMTB'].includes(r.kind))continue;
  const p=[],src=r.points;let dist=0,last=null,gap=true;
  if(!Array.isArray(src)||src.length>150000){skipped++;continue;}
  for(const x of src){
   if(!validPosition(x)||last&&x.t<=last.t){gap=true;continue;}
   const step=last?geoDistance(last,x):0,dt=last?x.t-last.t:0,br=gap||!!x.breakBefore||!last||dt>30||dt>0&&step/dt>35;
   if(!br){const d=F(x.d)&&F(last.d)&&x.d>=last.d?x.d-last.d:step;dist+=d/dt<=35?d:step;}
   p.push({t:x.t,lat:x.lat,lon:x.lon,alt:clamp(x.alt,-500,9000),speed:clamp(x.speed,0,35),accuracy:clamp(x.accuracy,0,100)??-1,distance:dist,breakBefore:br,heartRate:clamp(x.hr,20,250),cadence:clamp(x.cadence,0,250),power:clamp(x.power,0,3000)});last=x;gap=false;
  }
  if(p.length<2||dist>1e7){skipped++;continue;}
  output.push({id:text(r.id,200),title:text(r.manualName||r.trailMatch?.title||r.name)||'Ride',kind:r.kind,source:text(r.combined||r.captureSources?'Combined phone / watch':r.source)||'Web ride',points:p,motion:buckets(p,r.phoneMotion?.buckets)});
 }
 if(output.length>5000)throw Error('Export up to 5,000 rides per exchange.');
 const payload={format:'SyberMTB ride exchange',version:1,sender:'web',rides:output};
 const json=JSON.stringify(payload);if(new TextEncoder().encode(json).byteLength>limit)throw Error('Exchange is larger than 80 MB. Use individual GPX exports.');
 return {json,count:output.length,skipped};
}
export function readIPhoneExchange(json){
 if(typeof json!=='string'||json.length>limit)throw Error('Ride transfer exceeds 80 MB.');
 const file=JSON.parse(json);if(file?.format!=='SyberMTB ride exchange'||file.version!==1||file.sender!=='iphone'||!Array.isArray(file.rides)||file.rides.length>5000)throw Error('Choose an iPhone ride exchange exported by Syber Trails.');
 const seen=new Set(),rides=[];
 for(const r of file.rides){
  if(!r||typeof r.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.id)||seen.has(r.id.toLowerCase())||!['MTB','eMTB'].includes(r.kind)||r.source!=='Phone GPS'||!Array.isArray(r.points)||r.points.length<2||r.points.length>150000)throw Error('Invalid native ride entry.');
  seen.add(r.id.toLowerCase());let last=null,offset=0;const points=[];
  for(const p of r.points){
   if(!validPosition(p)||typeof p.breakBefore!=='boolean'||!F(p.distance)||p.distance<0||p.distance>1e7||last&&(p.t<=last.t||p.distance<last.distance))throw Error('Invalid ride points in iPhone transfer.');
   const dt=last?p.t-last.t:0,step=last?geoDistance(last,p):0,br=!last||p.breakBefore||dt>30||dt>0&&step/dt>35;
   if(!br){const delta=p.distance-last.distance;offset+=delta/dt<=35?delta:step;}
   points.push({t:p.t,lat:p.lat,lon:p.lon,alt:clamp(p.alt,-500,9000),speed:clamp(p.speed,0,35),accuracy:clamp(p.accuracy,0,100),hr:clamp(p.heartRate,20,250),cadence:clamp(p.cadence,0,250),power:clamp(p.power,0,3000),dist:offset,breakBefore:br});last=p;
  }
  const motion=buckets(points,r.motion);
  rides.push(buildRide({id:'native-'+r.id.toLowerCase(),name:text(r.title)||'SyberMTB phone ride',kind:r.kind,source:'SyberMTB Native GPS',origin:'phone-recorded',points,session:{dist:offset,elapsed:points.at(-1).t-points[0].t},...(motion?.length?{phoneMotion:{buckets:motion,checks:[]}}:{})}));
 }
 return rides;
}
