// Local FIT inventory and replay highlights. Raw measurements are not sent off-device.
import {FIT_PROFILE} from './fit-profile.js?v=080';
import {decodeWatchPacket,WatchMotionSummary} from './watch-motion.js?v=100';
export const SENSOR_VERSION=2;
const EPOCH=631065600,ok=Number.isFinite;
const crc16=bytes=>{let c=0;for(const b of bytes){c^=b;for(let j=0;j<8;j++)c=(c&1)?(c>>>1)^0xa001:c>>>1;}return c;};
const width={0:1,1:1,2:1,3:2,4:2,5:4,6:4,7:1,8:4,9:8,10:1,11:2,12:4,13:1,14:8,15:8,16:8};
function decode(v,off,size,base,le){
 const k=base&31,w=width[k];if(!w||size%w)return [];
 if(k===7){let str='';for(let i=0;i<size;i++){const a=v.getUint8(off+i);if(!a)break;str+=String.fromCharCode(a);}return str?[str]:[];}
 const out=[];
 for(let i=0;i<size;i+=w){
  let x=null,p=off+i;
  if(k===0||k===2||k===10||k===13){let a=v.getUint8(p);x=a===(k===10?0:255)?null:a;}
  else if(k===1){let a=v.getInt8(p);x=a===127?null:a;}
  else if(k===3){let a=v.getInt16(p,le);x=a===32767?null:a;}
  else if(k===4||k===11){let a=v.getUint16(p,le);x=a===(k===11?0:65535)?null:a;}
  else if(k===5){let a=v.getInt32(p,le);x=a===2147483647?null:a;}
  else if(k===6||k===12){let a=v.getUint32(p,le);x=a===(k===12?0:4294967295)?null:a;}
  else if(k===8||k===9){let a=k===8?v.getFloat32(p,le):v.getFloat64(p,le);x=ok(a)?a:null;}
  else if(k===14||k===15||k===16){let a=k===14?v.getBigInt64(p,le):v.getBigUint64(p,le);x=a===(k===14?9223372036854775807n:k===16?0n:18446744073709551615n)?null:a.toString();}
  out.push(x);
 }
 return out;
}
const valid=x=>x!==null&&x!==undefined,has=x=>x?.some(valid),n=(f,k)=>{const a=f[k]?.[0];return ok(a)?a:null;};
function addField(g,key,values,t,meta={}){
 let f=g.fields[key];if(!f)f=g.fields[key]={key,name:meta.name||'Field '+key,unit:meta.unit||'',present:0,validMessages:0,values:0,validValues:0,first:null,last:null};
 f.present++;f.values+=values.length;let count=values.filter(valid).length;f.validValues+=count;if(count){f.validMessages++;if(ok(t)){f.first=f.first===null?t:Math.min(f.first,t);f.last=f.last===null?t:Math.max(f.last,t);}}
}
function recordSignal(s,key,t,yes){if(!yes)return;let a=s[key];if(!a)a=s[key]={count:0,first:null,last:null};a.count++;if(ok(t)){a.first=a.first===null?t:Math.min(a.first,t);a.last=a.last===null?t:Math.max(a.last,t);}}
function addMotion(m,key,f,t){
 const candidates=key==='accelerometer'?[[5,6,7,1,'g'],[8,9,10,1000,'g'],[2,3,4,1,'counts']]:[[5,6,7,1,'deg/s'],[2,3,4,1,'counts']];
 let selected=candidates.find(a=>a.slice(0,3).every(i=>has(f[i])));
 if(!selected)return;
 let [a,b,c,scale,unit]=selected,X=f[a],Y=f[b],Z=f[c],offset=f[1]||[],ms=n(f,0)??0;
 let entry=m[key]??=( {samples:0,timedSamples:0,first:null,last:null,calibratedSamples:0,peak:null,unit:null,dtSum:0,dtCount:0,lastT:null,impacts:[]} );
 for(let i=0;i<Math.min(X.length,Y.length,Z.length);i++){
  if(![X[i],Y[i],Z[i]].every(ok))continue;entry.samples++;
  let tt=ok(t)&&ok(offset[i])?t+(ms+offset[i])/1000:null;
  if(ok(tt)){entry.timedSamples++;entry.first=entry.first===null?tt:Math.min(entry.first,tt);entry.last=entry.last===null?tt:Math.max(entry.last,tt);if(entry.lastT!==null&&tt>entry.lastT&&tt-entry.lastT<=.2){entry.dtSum+=tt-entry.lastT;entry.dtCount++;}entry.lastT=tt;}
  if(unit==='counts')continue;entry.calibratedSamples++;entry.unit=unit;const mag=Math.hypot(X[i],Y[i],Z[i])/scale;entry.peak=entry.peak===null?mag:Math.max(entry.peak,mag);
  // Motion candidates are NOT detected falls or jumps. Require timestamped
  // calibrated data; merge clusters within 2 seconds. No emergency action.
  if(key==='accelerometer'&&ok(tt)&&mag>=3&&entry.impacts.length<150){let prev=entry.impacts.at(-1);if(prev&&tt-prev.t<2){if(mag>prev.magnitude){prev.t=tt;prev.magnitude=mag;}}else entry.impacts.push({t:tt,magnitude:mag});}
 }
}
export function auditFIT(input){
 const b=input instanceof Uint8Array?input:new Uint8Array(input),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(b.length<14||![12,14].includes(b[0])||String.fromCharCode(...b.slice(8,12))!=='.FIT')throw Error('Not a supported FIT file.');
 const end=b[0]+v.getUint32(4,true);if(end+2>b.length)throw Error('Truncated FIT file.');if(crc16(b.slice(0,end))!==v.getUint16(end,true))throw Error('FIT checksum failed.');
 const watchMotion=new WatchMotionSummary();
 let i=b[0],lastTime=null,defs={},groups={},signals={},motion={},jumps=[],developer={},count=0,first=null,last=null;
 const take=()=>{if(i>=end)throw Error('Truncated FIT data.');return b[i++];};
 while(i<end){
  const h=take(),compressed=!!(h&128),local=compressed?(h>>5)&3:h&15;
  if(!compressed&&(h&64)){
   take();const arch=take();if(arch>1||i+2>end)throw Error('Invalid FIT definition.');const le=arch===0,g=v.getUint16(i,le);i+=2;const size=take(),fields=[],dev=[];
   for(let j=0;j<size;j++)fields.push({num:take(),size:take(),type:take()});
   if(h&32){const dn=take();for(let j=0;j<dn;j++)dev.push({num:take(),size:take(),index:take()});}
   defs[local]={g,le,fields,dev};continue;
  }
  const d=defs[local];if(!d)throw Error('FIT message missing definition.');
  const f={};if(compressed){if(lastTime===null)throw Error('FIT compressed timestamp missing reference.');let t=Math.floor(lastTime/32)*32+(h&31);if(t<lastTime)t+=32;f[253]=[t];}
  for(const q of d.fields){if(compressed&&q.num===253&&q.size===4)continue;if(i+q.size>end)throw Error('Truncated FIT field.');f[q.num]=decode(v,i,q.size,q.type,d.le);i+=q.size;}
  const t0=n(f,253);if(t0!==null)lastTime=t0;const t=t0!==null&&t0>=0x10000000?t0+EPOCH:null;
  const profile=FIT_PROFILE[d.g];let g=groups[d.g]??={id:d.g,name:profile?.name||'Unknown message #'+d.g,count:0,first:null,last:null,fields:{}};g.count++;count++;
  if(t!==null){g.first=g.first===null?t:Math.min(g.first,t);g.last=g.last===null?t:Math.max(g.last,t);}
  for(const [k,values] of Object.entries(f)){const meta=profile?.fields?.[k];addField(g,k,values,t,{name:meta?.[0]||'Unknown field #'+k,unit:meta?.[1]||''});}
  if(d.g===206){const index=n(f,0),num=n(f,1),base=n(f,2);if(index!==null&&num!==null&&base!==null)developer[index+':'+num]={base,name:String(f[3]?.[0]||'Developer field '+num).slice(0,100),unit:String(f[8]?.[0]||'').slice(0,40)};}
  const packets={};
  for(const q of d.dev){if(i+q.size>end)throw Error('Truncated FIT developer field.');const key='dev '+q.index+':'+q.num,m=developer[q.index+':'+q.num];if(m){
   const values=decode(v,i,q.size,m.base,d.le);addField(g,key,values,t,m);
   if(d.g===20&&m.name.startsWith('syber_'))(packets[q.index]??={})[m.name]={unit:m.unit,values};
  }else{addField(g,key,[],t,{name:'Developer field '+q.num});g.fields[key].unresolved=true;}i+=q.size;}
  for(const [source,packet] of Object.entries(packets))watchMotion.observe(decodeWatchPacket(packet,t),source);
  if(d.g===20){
   if(t!==null){first=first===null?t:Math.min(first,t);last=last===null?t:Math.max(last,t);}
   const sig={gps:has(f[0])&&has(f[1]),elevation:has(f[78])||has(f[2]),speed:has(f[73])||has(f[6]),distance:has(f[5]),heartRate:has(f[3]),cadence:has(f[4]),power:has(f[7]),temperature:has(f[13]),grit:has(f[114]),flow:has(f[115])};
   for(const [k,yes] of Object.entries(sig))recordSignal(signals,k,t,yes);
  }else if(d.g===160){
   recordSignal(signals,'gpsMetadata',t,[1,2,3,4,5,6,7].some(k=>has(f[k])));recordSignal(signals,'gpsMetadataElevation',t,has(f[3]));recordSignal(signals,'gpsMetadataSpeed',t,has(f[4]));recordSignal(signals,'gpsHeading',t,has(f[5]));recordSignal(signals,'gpsVelocity',t,has(f[7]));
  }else if(d.g===164||d.g===165)addMotion(motion,d.g===165?'accelerometer':'gyroscope',f,t);
  else if(d.g===208)recordSignal(signals,'magnetometer',t,[2,3,4].every(k=>has(f[k]))||[5,6,7].every(k=>has(f[k])));
  else if(d.g===209)recordSignal(signals,'barometer',t,has(f[2]));
  else if(d.g===285&&t!==null){jumps.push({t,distance:n(f,0),height:n(f,1),rotations:n(f,2),hang:n(f,3),score:n(f,4),lat:n(f,5)===null?null:n(f,5)*180/2147483648,lon:n(f,6)===null?null:n(f,6)*180/2147483648,speed:n(f,8)===null?null:n(f,8)/1000});}
 }
 const rec=groups[20]?.count||0;
 for(const a of Object.values(signals)){a.rate=a.first!==null&&a.last>a.first?(a.count-1)/(a.last-a.first):null;}
 for(const [k,a] of Object.entries(motion)){a.rate=a.dtCount&&a.dtSum>0?a.dtCount/a.dtSum:null;
  // One-second records cannot resolve a transient impact. Still list sensor
  // coverage, but show motion candidates only from >=20 Hz calibrated streams.
  if(!(a.rate>=20&&a.calibratedSamples>=40))a.impacts=[];delete a.lastT;delete a.dtSum;delete a.dtCount;
 }
 jumps=jumps.filter(j=>first!==null&&j.t>=first&&j.t<=last).sort((a,b)=>a.t-b.t);
 return {version:SENSOR_VERSION,bytes:b.byteLength,count,recordCount:rec,start:first,end:last,signals,motion,jumps,syberMotion:watchMotion.result(),groups:Object.values(groups).map(g=>({...g,fields:Object.values(g.fields)})).sort((a,b)=>a.id-b.id),fieldCount:Object.values(groups).reduce((x,g)=>x+Object.keys(g.fields).length,0)};
}
export const SIGNALS=[
 ['gps','GPS position',20],['elevation','Elevation',20],['speed','Recorded speed',20],['distance','Distance',20],['heartRate','Heart rate',20],['cadence','Cadence',20],['power','Power',20],['temperature','Temperature',20],['grit','Garmin Grit',20],['flow','Garmin Flow',20],
 ['gpsMetadata','GPS metadata',160],['gpsMetadataElevation','GPS metadata elevation',160],['gpsMetadataSpeed','GPS metadata speed',160],['gpsHeading','GPS heading',160],['gpsVelocity','GPS velocity',160],['magnetometer','Magnetometer',208],['barometer','Raw barometer',209]
];
export function sensorRows(a){
 if(!a)return [];
 const rows=SIGNALS.map(([key,name,msg])=>{const s=a.signals[key],den=a.groups.find(x=>x.id===msg)?.count||0;return {key,name,available:!!s?.count,count:s?.count||0,rate:s?.rate??null,coverage:den&&s?s.count/den:0,unit:'records'};});
 for(const key of ['accelerometer','gyroscope']){const s=a.motion[key];rows.push({key,name:key==='accelerometer'?'Raw accelerometer XYZ':'Raw gyroscope XYZ',available:!!s?.samples,count:s?.samples||0,rate:s?.rate??null,coverage:null,unit:'samples'});}
 rows.push({key:'jumps',name:'Timestamped Garmin jumps',available:a.jumps.length>0,count:a.jumps.length,rate:null,coverage:null,unit:'events'});
 return rows;
}
export function rideHighlights(r){
 const p=r.points||[],events=[];if(p.length<2||r.origin==='demo'||p.at(-1).t-p[0].t<120||p.at(-1).d-p[0].d<200)return events;
 let climb=null,desc=null,brake=null,fast=null,lo=0;
 for(let i=1;i<p.length;i++){
  const a=p[i-1],b=p[i],dt=b.t-a.t,dd=b.d-a.d;
  if(!ok(dt)||dt<=0||dt>15||!ok(dd)||dd<0||dd>dt*45){lo=i;continue;}
  if(ok(b.speed)&&b.speed>=0&&b.speed<=35&&(!fast||b.speed>fast.value))fast={kind:'speed',label:'Peak speed',t:b.t,value:b.speed};
  if(dt<=5&&ok(a.speed)&&ok(b.speed)&&a.speed>=3&&b.speed>=0){const dec=(a.speed-b.speed)/dt;if(dec>=1.25&&dec<=18&&(!brake||dec>brake.value))brake={kind:'braking',label:'Strongest estimated deceleration',t:b.t,value:dec};}
  while(lo<i-1&&b.d-p[lo+1].d>=50)lo++;
  const prev=p[lo],span=b.d-prev.d;
  if(span>=45&&span<=100&&b.t-prev.t<=90&&b.t>prev.t&&ok(b.alt)&&ok(prev.alt)){
   const grade=100*(b.alt-prev.alt)/span;if(Math.abs(grade)<=45){
    if(grade>=3&&(!climb||grade>climb.value))climb={kind:'climb',label:'Steepest estimated climb',t:b.t,value:grade};
    if(grade<=-3&&ok(b.speed)&&(!desc||b.speed>desc.value))desc={kind:'descent',label:'Fastest downhill sample',t:b.t,value:b.speed,grade};
   }
  }
 }
 events.push(...[climb,desc,fast,brake].filter(Boolean));
 for(const j of r.sensorAudit?.jumps||[])if(j.t>=p[0].t&&j.t<=p.at(-1).t)events.push({kind:'jump',label:'Garmin-recorded jump',...j});
 for(const j of r.sensorAudit?.motion?.accelerometer?.impacts||[])if(j.t>=p[0].t&&j.t<=p.at(-1).t)events.push({kind:'impact',label:'Possible motion impact (not a fall)',...j});
 return events.sort((a,b)=>a.t-b.t);
}
