// Live terrain and junction *estimates*. No destination or routing instructions.
const ok=Number.isFinite,clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const nameOf=w=>String(w?.tags?.name||'').replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,100);
const norm=n=>String(n).toLowerCase().replace(/\btrail\b/g,'').replace(/[^a-z0-9]/g,'');
const gps=p=>p&&ok(p.lat)&&ok(p.lon);
function localProject(origin){
 const cy=Math.cos(origin.lat*Math.PI/180)*111195;
 return p=>[(p.lon-origin.lon)*cy,(p.lat-origin.lat)*111195];
}
const length=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function projection(p,a,b){
 const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);if(len<.1)return null;
 const f=clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(len*len),0,1),x=a[0]+f*dx,y=a[1]+f*dy;
 return {f,len,d:Math.hypot(p[0]-x,p[1]-y),u:[dx/len,dy/len],xy:[x,y]};
}
// Position at cumulative metres along a polyline.
function pathAt(xy,stations,d){
 if(d<0||d>stations.at(-1))return null;
 let i=1;while(i<stations.length-1&&stations[i]<d)i++;
 const len=stations[i]-stations[i-1];if(len<.01)return null;
 const f=clamp((d-stations[i-1])/len,0,1);
 return {xy:[xy[i-1][0]+f*(xy[i][0]-xy[i-1][0]),xy[i-1][1]+f*(xy[i][1]-xy[i-1][1])],i,f,len};
}
function recent(points,{seconds=80,metres=160,accuracy=20}={}){
 const b=points.at(-1);if(!gps(b)||!ok(b.t)||!ok(b.dist)||!ok(b.accuracy)||b.accuracy>accuracy||b.breakBefore)return [];
 let i=points.length-1;
 while(i>0){const p=points[i-1],q=points[i];if(!gps(p)||!ok(p.t)||!ok(p.dist)||!ok(p.accuracy)||p.accuracy>accuracy||q.breakBefore||q.t-p.t>8||q.t<=p.t||b.t-p.t>seconds||b.dist-p.dist>metres)break;i--;}
 return points.slice(i);
}
export function liveTerrain(points){
 const p=recent(points,{seconds:65,metres:130,accuracy:20}),b=p.at(-1);if(p.length<5)return null;
 const window=(seconds,minimum)=>{
  let i=p.length-1;while(i>0&&b.t-p[i-1].t<=seconds)i--;
  const q=p.slice(i);if(q.length<5||b.t-q[0].t<minimum)return [];
  return q;
 };
 const grade=q=>{
  if(q.length<5)return null;
  const valid=q.filter(x=>ok(x.alt)&&(!ok(x.altAccuracy)||x.altAccuracy<=18));
  if(valid.length/q.length<.85||!valid.length)return null;
  const a=valid[0],z=valid.at(-1),d=z.dist-a.dist;if(d<12||z.t-a.t<12)return null;
  // Median of end-group altitudes suppresses GPS elevation noise.
  const med=x=>{const v=x.slice().sort((a,b)=>a-b);return v[Math.floor(v.length/2)];};
  const n=Math.max(1,Math.min(3,Math.floor(valid.length/4))),start=valid.slice(0,n),end=valid.slice(-n),gain=med(end.map(x=>x.alt))-med(start.map(x=>x.alt));
  const span=med(end.map(x=>x.dist))-med(start.map(x=>x.dist));if(span<10||Math.abs(gain)<2)return null;
  const g=100*gain/span;return Math.abs(g)<=40?{grade:g,gain,duration:z.t-a.t,distance:d}:null;
 };
 const slow=window(26,18),h=grade(slow);
 if(h&&h.grade>=8&&h.gain>=2&&slow.filter(x=>ok(x.speed)&&x.speed>=.25&&x.speed<=1.65).length/slow.length>=.85&&h.distance/h.duration>=.25&&h.distance/h.duration<=1.65)return {mode:'hike',...h};
 const q=window(55,18),g=grade(q);
 if(g&&g.distance>=35&&Math.abs(g.gain)>=3&&q.filter(x=>ok(x.speed)&&x.speed>.6).length/q.length>=.8){
  if(g.grade>=6)return {mode:'climb',...g};if(g.grade<=-6)return {mode:'descent',...g};
 }
 const normal=window(18,12);
 if(normal.length&&normal.filter(x=>ok(x.speed)&&x.speed>=2).length/normal.length>=.85)return {mode:'ride',grade:g?.grade??null};
 return null;
}
// Use only downloaded public map geometry, not intersections of previous GPS tracks.
// A candidate must be a named connecting endpoint or shared vertex, not a line crossing.
// The approach follows the matched trail's polyline in the recent GPS heading.
export function approachingJunction(points,match,ways){
 const p=recent(points,{seconds:35,metres:80,accuracy:15}),tail=p.at(-1);
 if(!tail||p.length<3||!match?.name||tail.t<match.t||tail.t-match.t>30||tail.dist-match.d>70||!ok(tail.speed)||tail.speed<.7||!ways?.length)return null;
 const project=localProject(tail),origin=[0,0];
 let past=null;for(let i=p.length-2;i>=0;i--){if(tail.dist-p[i].dist>=18){past=project(p[i]);break;}}
 if(!past||Math.hypot(...past)<12)return null;
 const direction=[-past[0]/Math.hypot(...past),-past[1]/Math.hypot(...past)],current=norm(match.name),forwardLimit=clamp(tail.speed*15,40,140);
 let best=null;
 for(const way of ways){
  if(norm(nameOf(way))!==current||!Array.isArray(way.geometry)||way.geometry.length<2)continue;
  const geo=way.geometry.filter(gps),xy=geo.map(project);
  let cumulative=[0],near=null;
  for(let i=1;i<xy.length;i++){
   cumulative.push(cumulative.at(-1)+length(xy[i-1],xy[i]));const a=projection(origin,xy[i-1],xy[i]);if(!a||a.d>18)continue;
   const dot=a.u[0]*direction[0]+a.u[1]*direction[1];if(Math.abs(dot)<.68)continue;
   if(!near||a.d<near.d)near={...a,i,sign:dot>0?1:-1,at:cumulative[i-1]+a.f*a.len};
  }
  if(!near)continue;
  // Reject if the way changes direction sharply relative to the rider, and only
  // examine segments along the forward distance window.
  const route=[];
  for(let i=1;i<xy.length;i++){
   const sta=cumulative[i-1],end=cumulative[i];
   if(Math.max((sta-near.at)*near.sign,(end-near.at)*near.sign)<12||Math.min((sta-near.at)*near.sign,(end-near.at)*near.sign)>forwardLimit)continue;
   route.push({a:xy[i-1],b:xy[i],sta,end});
  }
  if(!route.length)continue;
  for(const other of ways){
   const name=nameOf(other);if(!name||norm(name)===current||other===way||!Array.isArray(other.geometry)||other.geometry.length<2)continue;
   if(way.tags?.layer!=null&&other.tags?.layer!=null&&String(way.tags.layer)!==String(other.tags.layer))continue;
   const branch=other.geometry.filter(gps);
   // First/last endpoints can attach to a segment. Internal vertices must share
   // an actual vertex with the current trail (avoid projected path crossings).
   for(let k=0;k<branch.length;k++){
    const pos=project(branch[k]);if(Math.hypot(...pos)>forwardLimit+25)continue;
    const endpoint=k===0||k===branch.length-1;
    for(const seg of route){
     const q=projection(pos,seg.a,seg.b);if(!q||q.d>(endpoint?7:2.5))continue;
     if(!endpoint&&Math.min(length(pos,seg.a),length(pos,seg.b))>2.5)continue;
     const d=(seg.sta+q.f*q.len-near.at)*near.sign;
     if(d<22||d>forwardLimit)continue;
     // Incoming direction at the junction, not a compass bearing or the
     // rider's earlier heading (which may differ around a bend).
     const at=seg.sta+q.f*q.len,entry=pathAt(xy,cumulative,at-near.sign*10);
     const inbound=entry?[q.xy[0]-entry.xy[0],q.xy[1]-entry.xy[1]]:[q.u[0]*near.sign,q.u[1]*near.sign];
     const il=Math.hypot(...inbound);if(il<2)continue;
     const sides=new Set();
     for(const sign of [-1,1]){
      if(k+sign<0||k+sign>=branch.length)continue;
      let j=k+sign,neighbor=project(branch[j]);
      while(j+sign>=0&&j+sign<branch.length&&length(pos,neighbor)<12){j+=sign;neighbor=project(branch[j]);}
      const l=length(pos,neighbor);if(l<5)continue;
      const cross=(inbound[0]*(neighbor[1]-pos[1])-inbound[1]*(neighbor[0]-pos[0]))/(il*l);
      if(Math.abs(cross)>=.28)sides.add(cross>0?'left':'right');
     }
     if(!sides.size)continue; // parallel or near-collinear connection, side uncertain
     const side=sides.size===2?'both sides':[...sides][0];
     const point=branch[k],id=Math.round(point.lat*10000)+':'+Math.round(point.lon*10000);
     if(!best||d<best.distance-12)best={id,distance:d,names:[name],branches:[{name,side}],lat:point.lat,lon:point.lon};
     else if(Math.abs(d-best.distance)<=12){
      const existing=best.branches.find(b=>b.name===name);
      if(!existing){best.names.push(name);best.branches.push({name,side});}
      else if(existing.side!==side)existing.side=null; // disagreeing source geometry: omit side
     }
    }
   }
  }
 }
 return best;
}
// Look ahead ONLY along the currently matched named trail in the GPS direction.
// Use a continuous previously recorded elevation profile or an optional public DEM.
// Never extrapolate current grade into an unmapped future route.
export function approachingTerrain(points,match,ways,{elevation=()=>null,junction=null}={}){
 const p=recent(points,{seconds:40,metres:90,accuracy:15}),tail=p.at(-1);
 if(!tail||p.length<4||!match?.name||tail.t<match.t||tail.t-match.t>30||tail.dist<match.d||tail.dist-match.d>70||!ok(tail.speed)||tail.speed<.7)return null;
 const project=localProject(tail),past=p.slice(0,-1).reverse().find(x=>tail.dist-x.dist>=22);
 if(!past)return null;const back=project(past),bl=Math.hypot(...back);if(bl<15)return null;
 const heading=[-back[0]/bl,-back[1]/bl],limit=clamp(tail.speed*15,25,140),name=norm(match.name),cy=Math.cos(tail.lat*Math.PI/180)*111195;
 const candidates=[];
 for(const way of ways||[]){
  if(norm(nameOf(way))!==name||!way.geometry?.length)continue;
  const geo=way.geometry;if(geo.length<2||!geo.every(gps))continue;
  // Skip distant paths without building a projection array.
  if(!geo.some(x=>Math.abs(x.lat-tail.lat)<.004&&Math.abs(x.lon-tail.lon)<.006))continue;
  const xy=geo.map(project),sta=[0];let near=null;
  for(let i=1;i<xy.length;i++){
   sta.push(sta.at(-1)+length(xy[i-1],xy[i]));const q=projection([0,0],xy[i-1],xy[i]);if(!q||q.d>12)continue;
   const dot=q.u[0]*heading[0]+q.u[1]*heading[1];if(Math.abs(dot)<.72)continue;
   if(!near||q.d<near.d)near={at:sta[i-1]+q.f*q.len,d:q.d,sign:dot>0?1:-1};
  }
  if(!near)continue;
  // Confirm the approach matches *along the path* rather than crossing it.
  const backSample=pathAt(xy,sta,near.at-near.sign*bl);
  if(!backSample||length(back,backSample.xy)>18)continue;
  const ahead=Math.min(near.sign===1?sta.at(-1)-near.at:near.at,junction?junction.distance-7:Infinity);
  if(ahead<70)continue;
  const historical=way.source==='Saved trail trace';
  const get=(d)=>{
   const q=pathAt(xy,sta,near.at+near.sign*d);if(!q)return null;
   const a=geo[q.i-1],b=geo[q.i];
   let h=null;
   if(historical){
    if(b.breakBefore||q.len>35||!ok(a.alt)||!ok(b.alt)||ok(a.altAccuracy)&&a.altAccuracy>12||ok(b.altAccuracy)&&b.altAccuracy>12||ok(a.t)&&ok(b.t)&&b.t-a.t>30)return null;
    h=a.alt+(b.alt-a.alt)*q.f;
   }else h=elevation({lat:tail.lat+q.xy[1]/111195,lon:tail.lon+q.xy[0]/cy});
   return ok(h)?{h,xy:q.xy}:null;
  };
  // Fixed 60m slope windows and 10m spacing suppress isolated DEM bumps.
  const grid=new Map();for(let d=-40;d<=Math.min(ahead,limit+70);d+=10)grid.set(d,get(d));
  const slope=(start,end)=>{
   const sample=[];for(let d=start;d<=end;d+=10){const v=grid.get(d);if(!v)return null;sample.push(v.h);}
   const n=sample.length,mean=sample.reduce((x,y)=>x+y,0)/n,mid=(n-1)/2;
   const den=sample.reduce((v,_,i)=>v+((i-mid)*10)**2,0),num=sample.reduce((v,h,i)=>v+(i-mid)*10*(h-mean),0);
   const grade=100*num/den,gain=sample.at(-1)-sample[0];
   if(Math.abs(grade)>45||Math.abs(gain/(end-start)*100-grade)>8)return null;
   return {grade,gain};
  };
  let event=null,usable=0;
  for(let d=10;d<=Math.min(limit,ahead-60);d+=10){
   const before=slope(d-40,d),previous=slope(d-20,d),onset=slope(d,d+20),aheadSlope=slope(d,d+60);
   if(!before||!previous||!onset||!aheadSlope)continue;
   usable++;
   const {grade,gain}=aheadSlope;
   const mode=grade>=14&&gain>=8&&onset.grade>=8&&before.grade<8&&previous.grade<9?'hike':grade>=7&&gain>=4&&onset.grade>=6&&before.grade<4&&previous.grade<6?'climb':grade<=-9&&gain<=-5&&onset.grade<=-7&&before.grade>-5&&previous.grade>-7?'descent':null;
   if(!mode)continue;
   const g=grid.get(d),end=grid.get(d+60);
   event={mode,distance:d,grade,source:historical?'saved elevation profile':'public terrain estimate',lat:tail.lat+g.xy[1]/111195,lon:tail.lon+g.xy[0]/cy,end:end.xy};
   break;
  }
  // If matching trail candidates branch, refuse to predict a particular branch.
  const probes=[40,70,100,140,180].filter(d=>d<=ahead).map(d=>pathAt(xy,sta,near.at+near.sign*d)?.xy??null);
  if(probes[0])candidates.push({event,usable,historical,probes,score:near.d+(historical?0:2)});
 }
 if(!candidates.length)return null;
 candidates.sort((a,b)=>a.score-b.score);
 const a=candidates[0];if(candidates.some(b=>b.probes.some((q,i)=>q&&a.probes[i]&&length(q,a.probes[i])>18)))return null;
 // Prefer a matching historical profile, but if it has no usable elevation,
 // allow the public DEM candidate. Disagreeing positive predictions are omitted.
 const history=candidates.filter(c=>c.historical&&c.usable>=2);
 const source=history.length?history:candidates.filter(c=>c.usable>0);
 const events=source.filter(c=>c.event).map(c=>c.event);if(!events.length)return null;
 if(source.some(c=>!c.event&&c.usable>=3))return null;
 const event=events[0];
 if(events.some(e=>e.mode!==event.mode||Math.abs(e.distance-event.distance)>30||Math.abs(e.grade-event.grade)>10))return null;
 return {...event,id:event.mode+':'+Math.round(event.lat*10000)+':'+Math.round(event.lon*10000)};
}
export class SmartCueSchedule{
 constructor(minutes=2){this.every=minutes*60;this.last=-Infinity;this.regular=-Infinity;this.trail=null;this.mode=null;this.modeTimes={};this.junctions=new Map();this.forecasts=new Map();}
 next(point,match,imperial,{terrain=null,junction=null,forecast=null}={}){
  if(!point||point.breakBefore||!ok(point.speed)||!ok(point.accuracy)||point.accuracy>25||point.speed<.25)return null;
  const t=point.t,d=point.dist,speed=Math.round(point.speed*(imperial?2.236936:3.6))+(imperial?' miles per hour':' kilometers per hour');
  const name=match&&t>=match.t&&t-match.t<=30&&d>=match.d&&d-match.d<=70?match.name:null;
  const mode=terrain?.mode;
  if(t-this.last<8)return null;
  let cue=null;
  const distanceWords=metres=>Math.max(imperial?25:10,imperial?Math.round(metres*3.28084/25)*25:Math.round(metres/10)*10)+(imperial?' feet':' meters');
  const announceForecast=()=>{
   if(!forecast||forecast.distance<8||point.speed<.7)return null;
   // Deduplicate even if the estimated start moves modestly between fixes.
   const seen=[...this.forecasts.values()].some(x=>x.mode===forecast.mode&&Math.abs(x.at-(d+forecast.distance))<90&&t-x.t<240);
   if(seen)return null;
   this.forecasts.set(forecast.id,{t,at:d+forecast.distance,mode:forecast.mode});
   if(this.forecasts.size>80)this.forecasts.delete(this.forecasts.keys().next().value);
   return (forecast.mode==='hike'?'Possible hike-a-bike section':forecast.mode==='climb'?'Climb':'Steep downhill section')+' in about '+distanceWords(forecast.distance)+'. '+(forecast.mode==='hike'?'Steep uphill. ':'')+'Estimated grade '+Math.round(Math.abs(forecast.grade))+' percent.';
  };
  if(forecast&&(!junction||forecast.distance<junction.distance-10))cue=announceForecast();
  if(!cue&&junction&&point.speed>=.7){
   const prior=this.junctions.get(junction.id);
   if(!prior||(t-prior.t>=180&&d-prior.d>=250)){
    const names=junction.branches?.slice(0,2).map(b=>b.name+(b.side?' on '+(b.side==='both sides'?'both sides':'the '+b.side):''))||junction.names.slice(0,2);
    cue='Mapped trail junction in about '+distanceWords(junction.distance)+', with '+names.join(' and ')+'. Check trail signs.';
    this.junctions.set(junction.id,{t,d});
   }
  }
  if(!cue)cue=announceForecast();
  if(!cue&&mode&&mode!==this.mode&&mode!=='ride'&&t-(this.modeTimes[mode]??-Infinity)>=100){
   const grade=ok(terrain.grade)?' Estimated grade '+Math.round(Math.abs(terrain.grade))+' percent.':'';
   cue=mode==='hike'?'Possible hike-a-bike section. Steep uphill. Speed '+speed+'.':mode==='climb'?'Sustained climb.'+grade:mode==='descent'?'Sustained descent.'+grade:null;
   if(cue){this.mode=mode;this.modeTimes[mode]=t;}
  }
  if(!cue&&mode==='ride'&&this.mode==='hike'&&t-(this.modeTimes.hike??0)>=20){cue='Back to riding speed. '+speed+'.';this.mode='ride';}
  if(!cue&&mode==='ride')this.mode='ride';
  if(!cue&&name&&name!==this.trail&&t-this.last>=20){cue='Likely on '+name+'. Speed '+speed+'.';this.trail=name;}
  // Independent interval: important cues are not allowed to reset the normal periodic timer.
  if(!cue&&t-this.regular>=this.every&&t-this.last>=8){
   const grade=mode==='climb'||mode==='descent'?' Estimated '+(mode==='climb'?'uphill':'downhill')+' grade '+Math.round(Math.abs(terrain.grade))+' percent.':mode==='hike'?' Possible hike-a-bike section.':'';
   cue=(name?'Likely on '+name+'. ':'')+'Speed '+speed+'.'+grade;
   this.regular=t;this.trail=name;
  }
  if(cue){if(this.regular===-Infinity)this.regular=t;this.last=t;}
  return cue;
 }
}
