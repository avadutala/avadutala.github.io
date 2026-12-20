// Descriptive ride analytics. Distances in metres; times in seconds.
import {distance,shortRide,analyze} from './engine.js?v=095';
const ok=Number.isFinite;
const sum=(a,f)=>a.reduce((s,x)=>s+f(x),0);
const mean=a=>sum(a,x=>x)/a.length;
export const bands=[
 {label:'Steep descent',color:'#5078f4',min:-Infinity,max:-10},
 {label:'Descent',color:'#6bbfe9',min:-10,max:-3},
 {label:'Rolling / level',color:'#75d9a1',min:-3,max:3},
 {label:'Climb',color:'#b9ec6d',min:3,max:10},
 {label:'Steep climb',color:'#e9ae6b',min:10,max:Infinity}
];
const gps=p=>ok(p.lat)&&ok(p.lon)&&Math.abs(p.lat)<=85&&Math.abs(p.lon)<=180;
const continuous=(a,b)=>!b.breakBefore&&b.t>a.t&&b.t-a.t<=30&&b.d>=a.d;
const validHR=x=>ok(x)&&x>=30&&x<=240;

export function trailStats(r){
 const p=r.points, a=analyze(r), gradeDistance=bands.map(()=>0), segments=[];
 let known=0,total=0,blockStart=0,seg=null;
 let steepUp=null,steepDown=null;
 const sm=p.map((x,i)=>{if(!ok(x.alt))return null;let vals=[x.alt];
  for(const j of [i-1,i+1])if(p[j]&&ok(p[j].alt)&&continuous(p[Math.min(i,j)],p[Math.max(i,j)]))vals.push(p[j].alt);
  return mean(vals);
 });
 function end(){if(seg&&seg.distance>=80&&Math.abs(seg.change)>=5&&Math.abs(seg.change/seg.distance)>=.03)segments.push(seg);seg=null;}
 // Process contiguous altitude samples with a centred 60 m grade window.
 while(blockStart<p.length){
  let endIndex=blockStart;
  if(ok(sm[blockStart]))while(endIndex+1<p.length&&ok(sm[endIndex+1])&&continuous(p[endIndex],p[endIndex+1]))endIndex++;
  if(endIndex>blockStart){
   let l=blockStart,h=blockStart;
   for(let i=blockStart+1;i<=endIndex;i++){
    const x=p[i],prev=p[i-1],dd=x.d-prev.d,dt=x.t-prev.t;
    if(dd<=0||dd/dt<.3){end();continue;}
    while(l<i-1&&x.d-p[l+1].d>=30)l++;
    h=Math.max(i,h);
    while(h<endIndex&&p[h].d-x.d<30)h++;
    const length=p[h].d-p[l].d, span=p[h].t-p[l].t;
    if(length<30||span>120){end();continue;}
    const grade=100*(sm[h]-sm[l])/length;
    if(Math.abs(grade)>60){end();continue;}
    known+=dd;
    let bi=bands.findIndex((b,i)=>grade>=b.min&&(grade<b.max||i===4));
    if(bi>=0)gradeDistance[bi]+=dd;
    if(length>=50&&grade>=3)steepUp=steepUp===null?grade:Math.max(steepUp,grade);
    if(length>=50&&grade<=-3)steepDown=steepDown===null?grade:Math.min(steepDown,grade);
    const type=grade>=3?'climb':grade<=-3?'descent':'flat';
    if(type==='flat'){end();continue;}
    if(seg&&seg.type!==type)end();
    if(!seg)seg={type,start:prev.d,end:prev.d,distance:0,duration:0,change:0,hrTime:0,beats:0};
    seg.end=x.d;seg.distance+=dd;seg.duration+=dt;seg.change+=sm[i]-sm[i-1];
    if(validHR(prev.hr)&&validHR(x.hr)){seg.hrTime+=dt;seg.beats+=(prev.hr+x.hr)/2*dt/60;}
   }
  }
  end();blockStart=endIndex+1;
 }
 for(let i=1;i<p.length;i++){const d=p[i].d-p[i-1].d;if(ok(d)&&d>0)total+=d;}
 const climb=segments.filter(s=>s.type==='climb'),down=segments.filter(s=>s.type==='descent');
 const pack=(ss)=>{const d=sum(ss,s=>s.distance),t=sum(ss,s=>s.duration),v=sum(ss,s=>Math.abs(s.change)),hrTime=sum(ss,s=>s.hrTime),beats=sum(ss,s=>s.beats);
 return {distance:d,time:t,gain:v,rate:t?v/t*3600:null,speed:t?d/t:null,hr:hrTime&&hrTime/t>=.8?beats*60/hrTime:null,hrCoverage:t?hrTime/t:0,verticalPer1000Beats:t>=60&&hrTime>=.8*t&&beats>0?v/(beats*t/hrTime)*1000:null};};
 const c=pack(climb),d=pack(down);
 // Directional changes are geometry only, not a technical difficulty rating.
 let checkpoints=[],previous=null,gpsMeters=0,turns=0,turnDistance=0;
 for(let i=1;i<p.length;i++){if(continuous(p[i-1],p[i])&&gps(p[i-1])&&gps(p[i])){const dd=p[i].d-p[i-1].d;gpsMeters+=dd;}}
 for(const x of p){
  if(!gps(x)||(previous&&(x.breakBefore||x.t-previous.t>30))){checkpoints=[];}
  if(gps(x)&&(!checkpoints.length||x.d-checkpoints.at(-1).d>=45)){
   if(checkpoints.length>=2){const b=checkpoints.at(-1),a=checkpoints.at(-2);
    const heading=(u,v)=>Math.atan2((v.lon-u.lon)*Math.cos((u.lat+v.lat)*Math.PI/360),v.lat-u.lat);
    const d1=distance(a,b),d2=distance(b,x);
    if(d1>=20&&d2>=20&&d1<=100&&d2<=100){let change=Math.abs(heading(b,x)-heading(a,b));change=Math.min(change,2*Math.PI-change);turnDistance+=x.d-b.d;if(change>=Math.PI/4)turns++;}
   }
   checkpoints.push(x);
  }
  previous=x;
 }
 const enough=total>=200&&!shortRide(r), coverage=total?Math.min(1,known/total):0;
 return {bands:gradeDistance,known,total,coverage,segments,climb:c,descent:d,
  steepUp:enough?steepUp:null,steepDown:enough?steepDown:null,demand:enough&&a.distance>0&&ok(a.ascent)?a.ascent/a.distance*1000:null,
  turns:enough&&turnDistance>=200&&gpsMeters/Math.max(total,1)>=.8?turns/(turnDistance/1000):null,
  turnCoverage:total?Math.min(1,turnDistance/total):0};
}

// Checkpoints in distance order; compare both directions and report uncertainty.
function checkpoints(r){
 const p=r.points,total=p.at(-1).d,step=Math.max(45,total/700),out=[];
 let valid=0;
 for(let i=1;i<p.length;i++)if(gps(p[i-1])&&gps(p[i])&&continuous(p[i-1],p[i]))valid+=p[i].d-p[i-1].d;
 if(total<200||valid/total<.8)return [];
 for(const x of p)if(gps(x)&&(!out.length||x.d-out.at(-1).d>=step))out.push(x);
 const last=[...p].reverse().find(gps);if(last&&last!==out.at(-1))out.push(last);
 return out;
}
function ordered(x,y){
 let last=-1,count=0;
 for(let i=0;i<x.length;i++){
  const center=i/Math.max(1,x.length-1)*(y.length-1),lo=Math.max(last+1,Math.floor(center-y.length*.18),0),hi=Math.min(y.length-1,Math.ceil(center+y.length*.18));
  let best=-1,bd=65;
  for(let j=lo;j<=hi;j++){const d=distance(x[i],y[j]);if(d!==null&&d<=bd){bd=d;best=j;}}
  if(best>=0){last=best;count++;}
 }
 return count/x.length;
}
export function repeatMatch(a,b){
 if(a.id===b.id)return {status:'same-record',forward:null,reverse:null};
 if(shortRide(a)||shortRide(b))return {status:'insufficient',forward:null,reverse:null};
 const x=checkpoints(a),y=checkpoints(b);
 if(x.length<5||y.length<5)return {status:'insufficient',forward:null,reverse:null};
 const z=y.slice().reverse();
 const score=(u,v)=>Math.min(ordered(u,v),ordered(v,u));
 const forward=score(x,y),reverse=score(x,z);
 const endpoint=(u,v)=>distance(u[0],v[0])<=100&&distance(u.at(-1),v.at(-1))<=100;
 const d1=a.points.at(-1).d,d2=b.points.at(-1).d,similar=Math.min(d1,d2)/Math.max(d1,d2)>=.85;
 const f=forward>=.8&&similar&&endpoint(x,y),rev=reverse>=.8&&similar&&endpoint(x,z);
 return {status:f&&rev?'ambiguous':f?'matched':rev?'reverse':'different',forward,reverse,sameKind:a.kind===b.kind};
}
