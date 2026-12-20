// Trail traversals and comparisons, derived only from recorded GPS and matched intervals.
import {distance} from './engine.js?v=100';
import {trailStats} from './trail.js?v=095';
import {routeColors,NAMING_VERSION} from './names.js?v=095';
const ok=Number.isFinite,gps=p=>p&&ok(p.lat)&&ok(p.lon),mean=(v)=>v.length?v.reduce((a,b)=>a+b,0)/v.length:null;
function edgeOK(a,b){return !!a&&!!b&&ok(a.t)&&ok(b.t)&&!b.breakBefore&&b.t>a.t&&b.t-a.t<=30&&ok(a.d)&&ok(b.d)&&b.d>=a.d;}
export function sectionStats(points,start=0,end=points.length-1,include=null){
 let metres=0,seconds=0,stopped=0,hrSeconds=0,hrTotal=0,speedSeconds=0,speedSum=0,speed2=0,altMetres=0,gain=0,loss=0,validSeconds=0;
 const smooth=i=>{const p=points[i];if(!ok(p.alt))return null;const v=[p.alt];for(const j of [i-1,i+1])if(points[j]&&ok(points[j].alt)&&edgeOK(points[Math.min(i,j)],points[Math.max(i,j)]))v.push(points[j].alt);return mean(v)};
 for(let i=start+1;i<=end;i++){
  if(include&&!include(i))continue;
  const a=points[i-1],b=points[i];if(!edgeOK(a,b))continue;
  const dt=b.t-a.t,d=b.d-a.d;seconds+=dt;metres+=d;validSeconds+=dt;
  if(d/dt<.3||(ok(b.speed)&&b.speed<.5))stopped+=dt;
  if(ok(b.hr)&&b.hr>=30&&b.hr<=240){hrSeconds+=dt;hrTotal+=b.hr*dt;}
  const v=ok(b.speed)?b.speed:d/dt;
  if(v>=.5&&v<=30){speedSeconds+=dt;speedSum+=v*dt;speed2+=v*v*dt;}
  const za=smooth(i-1),zb=smooth(i);if(ok(za)&&ok(zb)&&d>0){const dz=zb-za;if(Math.abs(dz)<15){altMetres+=d;if(dz>0)gain+=dz;else loss-=dz;}}
 }
 const elapsed=Math.max(0,points[end].t-points[start].t),avgSpeed=seconds?metres/seconds:null,vmean=speedSeconds?speedSum/speedSeconds:0;
 return {metres,seconds,elapsed,stopped,avgSpeed,avgHR:hrSeconds>=.70*seconds&&hrSeconds>0?hrTotal/hrSeconds:null,
  gain:altMetres>=.7*metres&&metres>0?gain:null,loss:altMetres>=.7*metres&&metres>0?loss:null,
  speedCV:speedSeconds>=.7*Math.max(1,seconds-stopped)&&vmean>0?Math.sqrt(Math.max(0,speed2/speedSeconds-vmean*vmean))/vmean:null,
  recordingCoverage:elapsed?validSeconds/elapsed:0};
}
export function rideAttempts(r){
 if(r.origin==='demo'||![4,NAMING_VERSION].includes(r.trailMatch?.version)||!Array.isArray(r.trailMatch.segments))return [];
 const {colors}=routeColors(r),p=r.points,runs=r.trailMatch.segments.filter(s=>colors.has(s.key)&&Number.isInteger(s.start)&&Number.isInteger(s.end)&&s.start>=0&&s.end<p.length&&s.end>s.start).sort((a,b)=>a.start-b.start),merged=[];
 for(const s of runs){
  const old=merged.at(-1),gap=old?p[s.start].d-p[old.end].d:Infinity,dt=old?p[s.start].t-p[old.end].t:Infinity;
  // Only bridge brief unmatched gaps on the same trail. Their time/distance
  // stay outside attributed metrics; coverage is recorded for PR eligibility.
  if(old&&old.key===s.key&&gap>=0&&gap<=80&&dt>=0&&dt<=90){old.end=s.end;old.runs.push(s);}
  else merged.push({key:s.key,start:s.start,end:s.end,runs:[s]});
 }
 return merged.map(m=>{
  const entry=colors.get(m.key),included=new Set();for(const run of m.runs)for(let i=run.start+1;i<=run.end;i++)included.add(i);
  const st=sectionStats(p,m.start,m.end,i=>included.has(i)),span=p[m.end].d-p[m.start].d;
  const mid=p[Math.floor((m.start+m.end)/2)],c=span?Math.min(1,st.metres/span):0;
  return {...m,...st,id:r.id+':'+m.start,rideId:r.id,ride:r,name:entry.name,color:entry.color,source:entry.source,place:entry.park||r.trailMatch.location||'',date:p[m.start].t,kind:r.kind,span,matchCoverage:c,mid:{lat:mid.lat,lon:mid.lon}};
 }).filter(a=>a.metres>=70&&a.seconds>0);
}
function checkpoints(a){
 const pts=a.ride.points.slice(a.start,a.end+1).filter(gps),step=Math.max(22,a.span/160),out=[];
 for(const p of pts)if(!out.length||p.d-out.at(-1).d>=step)out.push(p);
 if(pts.at(-1)!==out.at(-1))out.push(pts.at(-1));
 return out;
}
function ordered(a,b){let last=-1,hit=0;for(let i=0;i<a.length;i++){let best=-1,d0=40,center=i/Math.max(1,a.length-1)*(b.length-1);for(let j=Math.max(last+1,Math.floor(center-b.length*.20),0);j<=Math.min(b.length-1,Math.ceil(center+b.length*.20));j++){let d=distance(a[i],b[j]);if(d!==null&&d<=d0){best=j;d0=d;}}if(best>=0){last=best;hit++;}}return hit/a.length;}
export function compareAttempts(a,b){
 if(!a||!b||a.id===b.id||a.key!==b.key||a.kind!==b.kind||Math.min(a.span,b.span)<150||Math.min(a.matchCoverage,b.matchCoverage)<.85||Math.min(a.recordingCoverage,b.recordingCoverage)<.85||Math.min(a.span,b.span)/Math.max(a.span,b.span)<.85)return {status:'different'};
 const p=checkpoints(a),q=checkpoints(b);if(p.length<5||q.length<5)return {status:'insufficient'};
 const score=(x,y)=>distance(x[0],y[0])<=60&&distance(x.at(-1),y.at(-1))<=60?Math.min(ordered(x,y),ordered(y,x)):0;
 const f=score(p,q),rev=score(p,q.slice().reverse());
 const status=f>=.8&&rev>=.8?'ambiguous':f>=.8?'matched':rev>=.8?'reverse':'different';
 return {status,forward:f,reverse:rev,seconds:status==='matched'?a.elapsed-b.elapsed:null};
}
export function groupTrails(rides){
 const groups=[];
 const attempts=rides.flatMap(rideAttempts).sort((a,b)=>a.date-b.date);
 for(const a of attempts){
  let group=groups.find(g=>g.key===a.key&&distance(g.mid,a.mid)<=7000);
  if(!group){group={id:a.id,name:a.name,key:a.key,place:a.place,mid:a.mid,attempts:[]};groups.push(group);}
  group.attempts.push(a);
 }
 return groups.map(g=>({...g,metres:g.attempts.reduce((n,a)=>n+a.metres,0),rides:new Set(g.attempts.map(a=>a.rideId)).size,latest:g.attempts.at(-1)})).sort((a,b)=>b.metres-a.metres);
}
export function attemptHistory(a,group){
 const prior=group.attempts.filter(b=>b.date<a.date&&b.rideId!==a.rideId).map(b=>({attempt:b,match:compareAttempts(a,b)})).filter(x=>x.match.status==='matched').sort((x,y)=>y.attempt.date-x.attempt.date);
 const best=prior.length?[a,...prior.map(x=>x.attempt)].sort((x,y)=>x.elapsed-y.elapsed)[0]:null;
 return {prior,best,latest:prior[0]?.attempt||null,delta:prior.length?a.elapsed-prior[0].attempt.elapsed:null};
}
export function attemptRide(a){
 const r=a.ride,p=r.points.slice(a.start,a.end+1).map(x=>({...x,d:x.d-r.points[a.start].d})),start=a.start;
 const names=[r.trailMatch.names.find(n=>n.key===a.key)].filter(Boolean).map(n=>({...n,metres:a.metres,share:a.matchCoverage}));
 return {...r,id:'attempt:'+a.id,name:a.name,points:p,session:{dist:a.span,elapsed:a.elapsed,ascent:a.gain},trailMatch:{version:NAMING_VERSION,names,segments:a.runs.map(s=>({key:s.key,start:s.start-start,end:s.end-start})),coverage:a.matchCoverage,title:a.name,location:a.place}};
}
export function fingerprint(r,groups=[]){
 const a=trailStats(r),all=sectionStats(r.points),attempts=groups.flatMap(g=>g.attempts.filter(x=>x.rideId===r.id).map(x=>attemptHistory(x,g))).filter(x=>x.delta!==null);
 const deltas=attempts.map(x=>100*x.delta/x.latest.elapsed).filter(ok);
 return {climbing:a.climb.rate,endurance:Math.max(0,all.seconds-all.stopped),technical:a.turns,flow:all.speedCV===null?null:100*all.speedCV,efficiency:a.climb.verticalPer1000Beats,progression:mean(deltas),comparisons:deltas.length};
}
