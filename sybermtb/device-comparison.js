// Compare two independent recordings by recorded timestamps, not by matching their index.
// Separate evidence; no fall confirmation, averaging sensors, or synthetic heart-rate values.
import {distance} from './engine.js?v=100';
import {motionSummary} from './ride-voice.js?v=110';
const ok=Number.isFinite;
const gps=p=>p&&ok(p.lat)&&ok(p.lon)&&ok(p.t);
const median=a=>{if(!a.length)return null;const b=a.slice().sort((x,y)=>x-y),m=Math.floor(b.length/2);return b.length%2?b[m]:(b[m-1]+b[m])/2;};
const bounds=r=>[r.points[0]?.t,r.points.at(-1)?.t];
const phone=r=>r.origin==='phone-recorded';
const fit=r=>!phone(r)&&!r.captureSources&&!!r.sensorAudit;
export function compareDeviceCaptures(a,b){
 if(!a||!b||!((phone(a)&&fit(b))||(phone(b)&&fit(a))))return null;
 const [mobile,other]=phone(a)?[a,b]:[b,a];
 if(!mobile.points?.length||!other.points?.length)return null;
 const [m0,m1]=bounds(mobile),[w0,w1]=bounds(other);
 const start=Math.max(m0,w0),end=Math.min(m1,w1),overlap=end-start;
 if(!ok(overlap)||overlap<60)return null;
 const p=mobile.points,q=other.points,sep=[],speed=[],alt=[];let j=0,last=-Infinity;
 for(const x of p){
  if(!gps(x)||x.breakBefore||x.t<start||x.t>end||x.t-last<5||x.accuracy>25)continue;
  while(j+1<q.length&&Math.abs(q[j+1].t-x.t)<=Math.abs(q[j].t-x.t))j++;
  const y=q[j];if(!gps(y)||y.breakBefore||Math.abs(x.t-y.t)>2.5)continue;
  last=x.t;const dd=distance(x,y);if(!ok(dd))continue;
  sep.push(dd);if(ok(x.speed)&&ok(y.speed))speed.push(Math.abs(x.speed-y.speed));if(ok(x.alt)&&ok(y.alt))alt.push(Math.abs(x.alt-y.alt));
 }
 const gpsMedian=median(sep),fraction=overlap/Math.max(1,m1-m0,w1-w0),coverage=sep.length/Math.max(1,Math.floor(overlap/5));
 if(sep.length<10||coverage<.4||gpsMedian>50||sep.filter(x=>x<=65).length/sep.length<.8)return null;
 const audit=other.sensorAudit,acc=audit.motion?.accelerometer,gyro=audit.motion?.gyroscope;
 const watch=audit.syberMotion;let packetSummary=null;
 if(watch){const {packets,...summary}=watch;packetSummary=summary;
  const mobileBins=new Map((mobile.phoneMotion?.buckets||[]).map(x=>[x.t,x]));
  packetSummary.overlappingMotionPackets=(packets||[]).filter(p=>{for(let k=-1;k<=1;k++)if(mobileBins.has(Math.floor(p.t)+k))return true;return false;}).length;
 }
 return {version:1,phoneId:mobile.id,fitId:other.id,overlap,overlapFraction:fraction,matched:sep.length,gpsMedian,medianSpeedDifference:median(speed),medianElevationDifference:median(alt),phoneMotion:motionSummary(mobile.phoneMotion),fitMotion:{accelSamples:acc?.samples||0,gyroSamples:gyro?.samples||0,peakG:acc?.unit==='g'?acc.peak:null,rotation:gyro?.unit==='deg/s'?gyro.peak:null,packetSummary},fitHR:audit.signals?.heartRate?.count||0};
}
export function attachComparison(existing,incoming){
 const match=compareDeviceCaptures(existing,incoming);
 // Only a strong near-complete overlap is suitable for automatic deduplication.
 if(!match||match.overlapFraction<.85)return false;
 existing.deviceComparison=match;
 if(phone(incoming)&&incoming.phoneMotion)existing.phoneMotion=structuredClone(incoming.phoneMotion);
 return true;
}

// A stricter match is required to auto-combine than to display a comparison.
// Prefer one canonical track. Preserve both decoded captures and every original
// recorded sample separately, rather than summing ride distance or fabricating data.
export function strongDeviceMatch(a,b){
 if(!a||!b||a.unpairedWith?.includes(b.id)||b.unpairedWith?.includes(a.id)||a.captureSources||b.captureSources||!['MTB','eMTB'].includes(a.kind)||a.kind!==b.kind)return null;
 const v=compareDeviceCaptures(a,b);if(!v||v.overlap<120||v.overlapFraction<.85||v.gpsMedian>25||v.matched<20)return null;
 const [m,n]=phone(a)?[a,b]:[b,a];
 const aD=m.points.at(-1).d-m.points[0].d,bD=n.points.at(-1).d-n.points[0].d;
 if(!ok(aD)||!ok(bD)||Math.min(aD,bD)<120)return null;
 // Ensure the two tracks agree over the outing, not just the majority at a car park.
 const [m0,m1]=bounds(m),[w0,w1]=bounds(n),start=Math.max(m0,w0),end=Math.min(m1,w1);
 const q=n.points;let j=0,good=0,total=0,moving=0;
 for(const x of m.points){
  if(!gps(x)||x.t<start||x.t>end||x.breakBefore||!ok(x.speed)||x.speed<1||x.accuracy>25)continue;
  while(j+1<q.length&&Math.abs(q[j+1].t-x.t)<=Math.abs(q[j].t-x.t))j++;
  const y=q[j];if(!gps(y)||Math.abs(y.t-x.t)>2.5)continue;
  total++;if(distance(x,y)<=50)good++;
  if(ok(y.speed)&&y.speed>=.5)moving++;
 }
 if(total<12||good/total<.9||moving/total<.75)return null;
 return v;
}
export function uniqueDeviceMatch(ride,candidates){
 const matches=candidates.filter(x=>x.id!==ride.id).map(x=>({ride:x,evidence:strongDeviceMatch(ride,x)})).filter(x=>x.evidence);
 return matches.length===1?matches[0]:null;
}
function snapshot(r){
 // Decoded capture, not binary FIT; omit derived merged metadata to avoid recursion.
 const {captureSources,deviceComparison,combined, ...original}=r;
 return structuredClone(original);
}
function validTrackSeconds(r){
 let s=0;for(let i=1;i<r.points.length;i++){const a=r.points[i-1],b=r.points[i],dt=b.t-a.t;if(gps(a)&&gps(b)&&!b.breakBefore&&dt>0&&dt<=30)s+=dt;}
 return s;
}
const watchFields=['hr','cadence','power','temp','grit','flow'];
function annotateWatchSamples(points,watch){
 let j=0,matched=0,counts={};const used=new Set();
 for(const w of watch.points){
  if(!ok(w.t)||!watchFields.some(k=>ok(w[k])))continue;
  while(j+1<points.length&&Math.abs(points[j+1].t-w.t)<=Math.abs(points[j].t-w.t))j++;
  const p=points[j];if(used.has(j)||p.breakBefore||Math.abs(p.t-w.t)>2.5||!gps(p)||!gps(w)||distance(p,w)>50)continue;
  let added=false;
  for(const key of watchFields)if(ok(w[key])&&!ok(p[key])){p[key]=w[key];counts[key]=(counts[key]||0)+1;added=true;}
  if(added){p.watchSampleAt=w.t;used.add(j);matched++;}
 }
 return {matched,counts};
}
function motionCheckEvidence(mobile,fitRide){
 const packets=fitRide.sensorAudit?.syberMotion?.packets||[];
 return (mobile.phoneMotion?.checks||[]).slice(-100).map(c=>{
  const nearby=packets.filter(p=>ok(p.t)&&Math.abs(p.t-c.t)<=2);
  const max=k=>nearby.reduce((v,p)=>ok(p[k])?Math.max(v??0,p[k]):v,null);
  return {t:c.t,phoneDynamicG:c.peakDynamicG??null,phoneRotation:c.peakRotation??null,watchG:max('peakG'),watchRotation:max('peakRotation'),nearbyPackets:nearby.length,status:c.status};
 });
}
// Compare peak magnitudes only when both devices actually recorded motion near
// that second. These are descriptive associations, not calibrated sensor fusion.
function pairedMotion(mobile,fitRide){
 const phoneBuckets=mobile.phoneMotion?.buckets||[],watchPackets=fitRide.sensorAudit?.syberMotion?.packets||[];
 if(!phoneBuckets.length||!watchPackets.length)return null;
 const phoneMap=new Map(phoneBuckets.map(p=>[p.t,p])),seen=new Set(),accel=[],gyro=[];
 for(const w of watchPackets){
  const t=Math.floor(w.t);if(seen.has(t))continue;
  const p=phoneMap.get(t);if(!p)continue;seen.add(t);
  if(ok(w.peakG)&&ok(p.totalPeak))accel.push([p.totalPeak,w.peakG]);
  if(ok(w.peakRotation)&&ok(p.rotationPeak))gyro.push([p.rotationPeak,w.peakRotation]);
 }
 const correlation=pairs=>{
  if(pairs.length<20)return null;
  const n=pairs.length,mx=pairs.reduce((v,p)=>v+p[0],0)/n,my=pairs.reduce((v,p)=>v+p[1],0)/n;
  let xx=0,yy=0,xy=0;for(const [x,y] of pairs){xx+=(x-mx)**2;yy+=(y-my)**2;xy+=(x-mx)*(y-my);}
  return xx>1e-10&&yy>1e-10?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null;
 };
 return {matchedSeconds:seen.size,accelPairs:accel.length,gyroPairs:gyro.length,accelCorrelation:correlation(accel),gyroCorrelation:correlation(gyro)};
}
export function combineDeviceCaptures(existing,incoming,evidence=strongDeviceMatch(existing,incoming)){
 if(!evidence)return null;
 const mobile=phone(existing)?existing:incoming,fitRide=phone(existing)?incoming:existing;
 // Phone is the route master when it records the full outing comparably; if its
 // GPS has gaps or the watch covers materially more, use the watch route intact.
 const phoneSeconds=validTrackSeconds(mobile),fitSeconds=validTrackSeconds(fitRide);
 const primary=phoneSeconds>=.95*fitSeconds?mobile:fitRide;
 const points=structuredClone(primary.points);
 const overlay=primary===mobile?annotateWatchSamples(points,fitRide):{matched:0,counts:{}};
 const session=structuredClone(primary.session||{});
 // Garmin-only native metrics are scope-labeled, never reconstructed.
 if(primary===mobile)for(const k of ['grit','flow','jumps'])if(ok(fitRide.session?.[k]))session[k]=fitRide.session[k];
 const name=existing.manualName||incoming.manualName;
 const result={...primary,id:existing.id,origin:'combined',source:'Phone + FIT device',points,session,
  captureSources:{phone:snapshot(mobile),fit:snapshot(fitRide)},
  combined:{version:1,primary:primary===mobile?'phone':'fit',sourceIds:[mobile.id,fitRide.id],phoneTrackSeconds:phoneSeconds,fitTrackSeconds:fitSeconds,overlay,watchScope:{start:fitRide.points[0].t,end:fitRide.points.at(-1).t},checks:motionCheckEvidence(mobile,fitRide),motion:pairedMotion(mobile,fitRide)},
  phoneMotion:mobile.phoneMotion?structuredClone(mobile.phoneMotion):null,sensorAudit:structuredClone(fitRide.sensorAudit),
  deviceComparison:evidence};
 if(name)result.manualName=name;else delete result.manualName;
 if(primary.trailMatch)result.trailMatch=structuredClone(primary.trailMatch);else delete result.trailMatch;
 if(fitRide.garminActivityId)result.garminActivityId=fitRide.garminActivityId;
 if(fitRide.garminName)result.garminName=fitRide.garminName;
 return result;
}
export function captureContains(r,id){return r.id===id||r.captureSources?.phone?.id===id||r.captureSources?.fit?.id===id;}
