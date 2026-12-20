import {drawPerspective,startClip,videoSupported} from './cinema.js?v=110';
// Replay recorded GPS and timestamps. No map requests until the rider opts in.
import {routeColors,strokeRoute,colorForEdge,nameForEdge} from './names.js?v=095';
import {rideHighlights} from './sensors.js?v=100';
const ok=Number.isFinite;
export const gpsPoint=p=>ok(p.lat)&&ok(p.lon)&&Math.abs(p.lat)<=85&&Math.abs(p.lon)<=180;
export function mercator(p){let lat=p.lat*Math.PI/180;return [(p.lon+180)/360,(1-Math.asinh(Math.tan(lat))/Math.PI)/2];}
export function replaySamples(r){
 const p=r.points.map((x,recordIndex)=>({ ...x,recordIndex })).filter(x=>ok(x.t)&&gpsPoint(x));if(p.length<2)return [];
 // Unwrap longitude for rare rides crossing the antimeridian.
 let last=null;return p.map(x=>{let [mx,my]=mercator(x);if(last!==null){while(mx-last>.5)mx--;while(mx-last<-.5)mx++;}last=mx;return {...x,mx,my};});
}
export function replayAt(p,t){
 let lo=0,hi=p.length-1;
 while(lo<hi){let m=Math.ceil((lo+hi)/2);if(p[m].t<=t)lo=m;else hi=m-1;}
 const a=p[lo],b=p[lo+1],gap=b&&(b.breakBefore||b.t-a.t>30||b.recordIndex!==a.recordIndex+1);
 const f=b&&!gap&&b.t>a.t?Math.max(0,Math.min(1,(t-a.t)/(b.t-a.t))):0;
 const mix=k=>ok(a[k])&&b&&ok(b[k])&&!gap?a[k]+f*(b[k]-a[k]):(gap&&t>a.t?null:ok(a[k])?a[k]:null);
 return {index:lo,mx:a.mx+(b?f*(b.mx-a.mx):0),my:a.my+(b?f*(b.my-a.my):0),alt:mix('alt'),speed:mix('speed'),cadence:mix('cadence'),hr:mix('hr'),d:mix('d'),gap:!!(gap&&t>a.t&&t<b.t)};
}
const clamp=(x,l,h)=>Math.min(h,Math.max(l,x));
export function replayView(p,w,h){
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;for(const x of p){x0=Math.min(x0,x.mx);x1=Math.max(x1,x.mx);y0=Math.min(y0,x.my);y1=Math.max(y1,x.my);}
 let world=Math.min((w-44)/Math.max(x1-x0,.000002),(h-44)/Math.max(y1-y0,.000002));
 world=Math.max(world,1);let cx=(x0+x1)/2,cy=(y0+y1)/2;
 return {world,cx,cy,map:(x,y)=>[(x-cx)*world+w/2,(y-cy)*world+h/2]};
}
const MAP_LAYERS={topo:{path:'USGSTopo',name:'USGS Topo · The National Map'},satellite:{path:'USGSImageryOnly',name:'USGS / USDA aerial imagery'}};
function viewport(p,w,h,camera,top=0){
 const fit=replayView(p,w,Math.max(90,h-top)),world=camera?.world||fit.world,cx=camera?.cx??fit.cx,cy=camera?.cy??(fit.cy-top/(2*world));
 return {w,h,world,cx,cy,map:(x,y)=>[(x-cx)*world+w/2,(y-cy)*world+h/2]};
}
export function changeZoom(v,factor,x=v.w/2,y=v.h/2){
 const world=clamp(v.world*factor,256,256*2**20);
 return {world,cx:v.cx+(x-v.w/2)*(1/v.world-1/world),cy:clamp(v.cy+(y-v.h/2)*(1/v.world-1/world),0,1)};
}
function panView(v,dx,dy){return {world:v.world,cx:v.cx-dx/v.world,cy:clamp(v.cy-dy/v.world,0,1)};}
function worldCenter(v){return [(Math.atan(Math.sinh(Math.PI*(1-2*v.cy)))*180/Math.PI),((v.cx*360)%360+360)%360-180];}
function googleURL(v){const [lat,lon]=worldCenter(v);return 'https://www.google.com/maps/@?api=1&map_action=map&center='+encodeURIComponent(lat.toFixed(5)+','+lon.toFixed(5))+'&zoom='+clamp(Math.round(Math.log2(v.world/256)),2,20)+'&basemap=satellite';}
function mapTiles(redraw){
 const cache=new Map();
 return (c,w,h,v,layer,status)=>{
  const opt=MAP_LAYERS[layer];if(!opt){if(status)status.textContent='GPS trace · offline map';return;}
  const z=clamp(Math.round(Math.log2(v.world/256)),0,16),n=2**z,size=v.world/n;
  const x0=Math.floor((v.cx-w/2/v.world)*n),x1=Math.floor((v.cx+w/2/v.world)*n),y0=Math.max(0,Math.floor((v.cy-h/2/v.world)*n)),y1=Math.min(n-1,Math.floor((v.cy+h/2/v.world)*n));
  if((x1-x0+1)*(y1-y0+1)>36)return;
  let pending=0,loaded=0,missing=0;
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
   const wx=((x%n)+n)%n,tile=z+'/'+y+'/'+wx,key=layer+'/'+tile;let im=cache.get(key);
   if(!im){im=new Image();im.referrerPolicy='no-referrer';cache.set(key,im);im.onload=redraw;im.onerror=redraw;im.src='https://basemap.nationalmap.gov/arcgis/rest/services/'+opt.path+'/MapServer/tile/'+tile;}
   else{cache.delete(key);cache.set(key,im);}
   const [px,py]=v.map(x/n,y/n);
   if(im.complete&&im.naturalWidth){c.drawImage(im,px,py,size+.5,size+.5);loaded++;}else if(!im.complete)pending++;else missing++;
  }
  while(cache.size>100)cache.delete(cache.keys().next().value);
  if(status)status.textContent=opt.name+(pending?' · loading…':missing?' · some tiles unavailable':'')+(!loaded&&!pending?' · route still visible':'');
 };
}
function mapGestures(el,getView,setCamera,tap){
 if(!el?.addEventListener)return ()=>{};
 const active=new Map();let moved=false,down=null;const coords=e=>{const b=el.getBoundingClientRect();return {x:e.clientX-b.left,y:e.clientY-b.top};};
 const downFn=e=>{if(e.button!==undefined&&e.button!==0)return;el.setPointerCapture?.(e.pointerId);const q=coords(e);active.set(e.pointerId,q);if(active.size===1){down=q;moved=false;}else moved=true;};
 const moveFn=e=>{
  const prev=active.get(e.pointerId);if(!prev)return;
  const q=coords(e),v=getView();if(!v)return;
  if(active.size>=2){
   const other=[...active].find(([k])=>k!==e.pointerId)?.[1];if(other){const old=Math.hypot(prev.x-other.x,prev.y-other.y),next=Math.hypot(q.x-other.x,q.y-other.y),mid={x:(q.x+other.x)/2,y:(q.y+other.y)/2};if(old>8&&next>8){const z=changeZoom(v,next/old,mid.x,mid.y);setCamera(panView({...v,...z},(q.x-prev.x)/2,(q.y-prev.y)/2));}moved=true;}
  }else if(down&&Math.hypot(q.x-down.x,q.y-down.y)>4||moved){moved=true;setCamera(panView(v,q.x-prev.x,q.y-prev.y));}
  active.set(e.pointerId,q);
 };
 const upFn=e=>{if(!moved&&active.size===1&&e.type==='pointerup')tap?.(coords(e));active.delete(e.pointerId);};
 const wheel=e=>{e.preventDefault();const v=getView();if(v){const {x,y}=coords(e);setCamera(changeZoom(v,Math.exp(-clamp(e.deltaY,-150,150)*.004),x,y));}};
 for(const [name,fn] of [['pointerdown',downFn],['pointermove',moveFn],['pointerup',upFn],['pointercancel',upFn],['wheel',wheel]])el.addEventListener(name,fn,{passive:false});
 return ()=>{for(const [name,fn] of [['pointerdown',downFn],['pointermove',moveFn],['pointerup',upFn],['pointercancel',upFn],['wheel',wheel]])el.removeEventListener(name,fn);};
}
function gradeAt(p,i){
 let a=i,b=i;while(a>0&&!p[a].breakBefore&&p[i].d-p[a].d<25&&p[i].t-p[a].t<120&&p[a].t-p[a-1].t<=30&&p[a].recordIndex===p[a-1].recordIndex+1)a--;
 while(b<p.length-1&&!p[b+1].breakBefore&&p[b].d-p[i].d<25&&p[b].t-p[i].t<120&&p[b+1].t-p[b].t<=30&&p[b+1].recordIndex===p[b].recordIndex+1)b++;
 const d=p[b].d-p[a].d;return d>=20&&ok(p[a].alt)&&ok(p[b].alt)?100*(p[b].alt-p[a].alt)/d:null;
}
// Rest scenes require sustained recorded low motion; gaps and pausing the
// playback itself do not imply a rest. Detect using both distance and speed when available.
export function restIntervals(points,minSeconds=10){
 const intervals=[];let start=null,end=null;
 const finish=()=>{if(start!==null&&end-start>=minSeconds)intervals.push({start,end});start=end=null;};
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dt=b.t-a.t,dd=b.d-a.d;
  const valid=ok(dt)&&dt>0&&dt<=30&&!b.breakBefore&&(a.recordIndex==null||b.recordIndex==null||b.recordIndex===a.recordIndex+1)&&ok(dd)&&dd>=0;
  const lowSpeed=(!ok(a.speed)||a.speed<=.15)&&(!ok(b.speed)||b.speed<=.15);
  const still=valid&&lowSpeed&&dd/dt<=.15;
  if(still){if(start===null)start=a.t;end=b.t;}else finish();
 }
 finish();return intervals;
}
// A likely hike is sustained uphill movement with no evidence of pedaling.
 // Distance, speed and elevation must agree; never classify gaps or missing altitude.
export function hikeIntervals(points,minSeconds=10){
 const out=[];let start=-1,end=-1,missing=false;
 const finish=()=>{if(start>=0){const a=points[start],b=points[end],d=b.d-a.d,dt=b.t-a.t,gain=b.alt-a.alt,grade=d>0?100*gain/d:0;
  if(dt>=minSeconds&&d>=6&&gain>=.6&&grade>=(missing?8:5)&&d/dt<=(missing?1.35:1.8))out.push({start:a.t,end:b.t,grade});
 }start=end=-1;missing=false;};
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dt=b.t-a.t,dd=b.d-a.d,v=dd/dt;
  const valid=dt>0&&dt<=30&&!b.breakBefore&&(a.recordIndex==null||b.recordIndex==null||b.recordIndex===a.recordIndex+1)&&ok(a.alt)&&ok(b.alt)&&ok(dd)&&v>=.18&&v<=1.8;
  const slow=[a,b].every(q=>!ok(q.speed)||(q.speed>=.18&&q.speed<=1.8));
  const noPedal=[a,b].every(q=>!ok(q.cadence)||q.cadence<=10);
  if(valid&&slow&&noPedal){if(start<0)start=i-1;end=i;missing ||= !ok(a.cadence)||!ok(b.cadence);}else finish();
 }finish();return out;
}
export function intervalAt(intervals,t){
 let lo=0,hi=intervals.length-1;while(lo<=hi){const m=(lo+hi)>>1,r=intervals[m];if(t<r.start)hi=m-1;else if(t>r.end)lo=m+1;else return r;}return null;
}
// Stable, illustrative choices; HR recovery changes the order, never proves a real action.
export function breakPose(elapsed,duration,hr,startHR){
 const recovery=ok(hr)&&ok(startHR)&&startHR-hr>=5;
 const order=recovery?['seat','drink','snack']:['drink','seat','snack'];
 const slot=Math.floor(Math.max(0,elapsed)/9);
 return duration<20?'seat':order[slot%3];
}
export function restAt(intervals,t){
 let lo=0,hi=intervals.length-1;while(lo<=hi){const m=(lo+hi)>>1,r=intervals[m];if(t<r.start)hi=m-1;else if(t>r.end)lo=m+1;else return {elapsed:t-r.start,duration:r.end-r.start,pose:Math.floor((t-r.start)/9)%3};}return null;
}
export function smoothRider(previous,target,dt){
 const a=1-Math.exp(-Math.max(0,dt)*9),next={...target};
 for(const k of ['speed','inclination','pedal']){
  const x=target[k],y=previous?.[k];
  next[k]=ok(x)&&ok(y)?y+(x-y)*a:x;
 }
 return next;
}
// Illustrative rider driven by recorded values, never an inferred accelerometer trace.
export function riderState(s,grade){
 const speed=ok(s.speed)&&!s.gap?Math.max(0,s.speed):null,hr=ok(s.hr)&&s.hr>=30&&s.hr<=240&&!s.gap?s.hr:null;
 const inclination=ok(grade)&&!s.gap?clamp(grade,-40,40):null,recorded=ok(s.cadence)&&s.cadence>=0&&s.cadence<=220&&!s.gap;
 const cadence=recorded?s.cadence:null;
 const pedal=speed===null||speed<.35?0:recorded?cadence:(inclination!==null&&inclination<-3?0:clamp(speed*14,15,85));
 const heartColor=hr===null?'#87978f':hr<100?'#65c9f7':hr<130?'#baf86b':hr<160?'#ffc268':'#ff728b';
 return {speed,hr,inclination,cadence,pedal,heartColor,recorded,coasting:speed!==null&&speed>.5&&pedal===0};
}
function drawRider(c,w,h,p,s,g,phase,format,jump=null,rest=null,visualState=null,hike=null){
 const state=visualState||riderState(s,g),cx=w*.50,ground=h*.79,angle=-Math.atan((state.inclination??0)/100),scale=Math.min(w/205,h/185,1.45),span=Math.max(55,w*.24);
 // Transparent inset over the map; ground is highlighted, not an opaque panel.
 // Layered, stylized backdrop: not an actual terrain photograph.
 c.fillStyle='#203d3866';c.beginPath();c.moveTo(0,h*.7);for(let x=0;x<=w+4;x+=4)c.lineTo(x,h*.32+15*Math.sin(x*.021-(s.d||0)*.006)+9*Math.cos(x*.046-(s.d||0)*.004));c.lineTo(w,h);c.lineTo(0,h);c.fill();
 c.fillStyle='#284c3a88';c.beginPath();c.moveTo(0,h*.79);for(let x=0;x<=w+4;x+=4)c.lineTo(x,h*.56+13*Math.sin(x*.031-(s.d||0)*.009));c.lineTo(w,h);c.lineTo(0,h);c.fill();
 // Elevations from the actual local distance profile, with gaps omitted.
 const range=100,px=w/(range*2),dist=s.d,base=s.alt;
 const atD=d=>{let lo=0,hi=p.length-1;while(lo<hi){let m=Math.floor((lo+hi+1)/2);if(p[m].d<=d)lo=m;else hi=m-1;}const a=p[lo],b=p[lo+1];if(!b||b.breakBefore||!ok(a.alt)||!ok(b.alt)||b.t-a.t>30||b.d<=a.d||d<a.d||d>b.d)return null;return a.alt+(b.alt-a.alt)*(d-a.d)/(b.d-a.d);};
 const terrain=x=>{const tangent=ground+Math.tan(angle)*(x-cx),d=dist+(x-cx)/px,alt=ok(dist)&&ok(base)&&!s.gap?atD(d):null;
  if(alt===null)return clamp(tangent,h*.17,h*.98);
  const profile=ground-(alt-base)*px,blend=clamp((Math.abs(x-cx)-span*.65)/(span*.55),0,1);
  return clamp(tangent*(1-blend)+profile*blend,h*.17,h*.98);};
 c.fillStyle='#62563bbf';c.beginPath();c.moveTo(0,h);for(let x=0;x<=w+4;x+=4)c.lineTo(x,terrain(x));c.lineTo(w,h);c.fill();
 c.strokeStyle='#d1b886';c.lineWidth=2.2;c.beginPath();for(let x=0;x<=w+4;x+=4){const y=terrain(x);if(x===0)c.moveTo(x,y);else c.lineTo(x,y);}c.stroke();
 for(let j=0;j<45;j++){const x=(j*67.31-(dist||0)*px*.8)%w,wX=x<0?x+w:x,y=terrain(wX)+7+j%5*7;c.fillStyle=j%2?'#796a48':'#a18b5b';c.fillRect(wX,y,2+j%4,1.5);}
 const mode=s.gap||jump?'ride':phase.mode,opacity=s.gap||jump?1:phase.opacity??1;
 if(mode==='rest'&&phase.lastRest){c.save();c.globalAlpha=opacity;drawRestRider(c,w,h,ground,state,phase.lastRest,phase,angle);c.restore();return {...state,resting:true};}
 if(mode==='hike'){c.save();c.globalAlpha=opacity;drawHikeRider(c,w,h,ground,state,phase,angle);c.restore();return {...state,hiking:true};}
 c.save();c.globalAlpha=opacity;c.translate(cx,ground-(jump?Math.sin(Math.PI*jump.progress)*Math.min(h*.16,24):0));c.rotate(angle);c.scale(scale,scale);
 const line=(points,color,width)=>{c.strokeStyle=color;c.lineWidth=width;c.lineCap='round';c.lineJoin='round';c.beginPath();points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();};
 const circle=(x,y,r,fill,stroke=null,width=1)=>{c.beginPath();c.arc(x,y,r,0,Math.PI*2);if(fill){c.fillStyle=fill;c.fill();}if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke();}};
 const rear=[-57,-27],front=[57,-27],crank=[-10,-32],seat=[-26,-63],head=[35,-65],bar=[39,-80],r=25;
 // Wheels, hubs and spokes rotate in response to speed.
 for(const [x,y] of [rear,front]){circle(x,y,r+1,'#15201c','#111c19',4);circle(x,y,r-3,null,'#afc3bd',2);for(let j=0;j<8;j++){const a=phase.wheel+j*Math.PI/4;line([[x,y],[x+(r-4)*Math.cos(a),y+(r-4)*Math.sin(a)]],'#819c91',.9);}circle(x,y,3,'#cdd9ce');}
 // Original hardtail mountain-bike silhouette.
 line([rear,seat,head,crank,rear],'#23342b',7);line([rear,seat,head,crank,rear],'#baf86b',4.1);line([seat,crank],'#baf86b',4.1);
 line([head,front],'#c3d2cd',6);line([head,front],'#738b81',2);line([head,bar,[48,-80]],'#d8e0d7',3);line([[-36,-65],[-18,-65]],'#0f1b18',5);circle(...crank,7,'#223129','#a1b0a8',1);
 const grade=clamp((state.inclination??0)/18,-1,1);
 const hip=[-25+5*grade,-75+(grade<0?4*grade:grade)],shoulder=[8+10*grade,-110-5*grade],neck=[shoulder[0]+4,shoulder[1]-9];
 const bob=state.pedal>1?Math.sin(phase.pedal*2)*Math.min(1.6,state.pedal/45):0;
 hip[1]+=bob;shoulder[1]+=bob*.65;
 const foot=a=>[crank[0]+11*Math.cos(a),crank[1]+11*Math.sin(a)];
 // Two articulated segments; a continuous knee solution avoids gait snaps.
 function leg(a,far){
  const f=foot(a),dx=f[0]-hip[0],dy=f[1]-hip[1],d=Math.max(.01,Math.hypot(dx,dy)),l=29,m=30;
  const x=clamp((l*l-m*m+d*d)/(2*d),0,d),height=Math.sqrt(Math.max(0,l*l-x*x)),k=[hip[0]+dx/d*x+dy/d*height,hip[1]+dy/d*x-dx/d*height];
  line([hip,k,f],far?'#66746d':'#c6d5d1',far?7:8);line([f,[f[0]+8,f[1]]],'#20312c',5);
 }
 const a=phase.pedal;
 leg(a+Math.PI,true);line([crank,foot(a+Math.PI)],'#d3dfd9',2);line([crank,foot(a)],'#e0e8e2',2);leg(a,false);
 // Torso, bent elbows, head and helmet; heart sits on the rider's chest.
 line([hip,shoulder],'#1a2523',18);line([hip,shoulder],'#4c9bde',14);line([shoulder,[shoulder[0]+17,shoulder[1]+22],bar],'#e1a979',7);
 circle(neck[0]+4,neck[1]-5,10,'#e1a979');c.fillStyle='#f4f7ee';c.beginPath();c.ellipse(neck[0]+2,neck[1]-12,12,7,-.22,Math.PI,Math.PI*2);c.fill();line([[neck[0]-8,neck[1]-13],[neck[0]+13,neck[1]-15]],'#baf86b',3);circle(neck[0]+10,neck[1]-7,1.5,'#1c2926');
 const hx=shoulder[0]-2,hy=shoulder[1]+9;
 circle(hx,hy,13,state.heartColor+'35');c.fillStyle=state.heartColor;c.beginPath();c.moveTo(hx,hy+7);c.bezierCurveTo(hx-18,hy-4,hx-7,hy-13,hx,hy-5);c.bezierCurveTo(hx+7,hy-13,hx+18,hy-4,hx,hy+7);c.fill();
 c.restore();
 c.font='bold 10px system-ui';c.fillStyle='#f1f7ee';c.fillText(s.gap?'GPS GAP':jump?'RECORDED JUMP':state.inclination===null?'GRADE —':state.inclination>3?'CLIMBING':state.inclination<-3?'DESCENDING':'ROLLING',7,14);
 c.textAlign='right';c.fillStyle=state.heartColor;c.fillText(state.hr===null?'HR —':Math.round(state.hr)+' bpm',w-6,14);c.textAlign='left';
 return state;
}

// Original, stylized break vignette: parked bicycle + rider on foot.
function drawHikeRider(c,w,h,ground,state,phase,angle){
 const scale=Math.min(w/240,h*.75/147,1.3);
 c.save();c.translate(w*.50,ground);c.rotate(angle);c.scale(scale,scale);
 const line=(pts,color,width)=>{c.strokeStyle=color;c.lineWidth=width;c.lineCap='round';c.lineJoin='round';c.beginPath();pts.forEach(([a,b],i)=>i?c.lineTo(a,b):c.moveTo(a,b));c.stroke();};
 const circle=(x,y,r,fill,stroke=null,width=1)=>{c.beginPath();c.arc(x,y,r,0,Math.PI*2);if(fill){c.fillStyle=fill;c.fill();}if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke();}};
 const rear=[-21,-24],front=[78,-24],crank=[21,-29],seat=[9,-55],head=[62,-58],bar=[63,-72];
 for(const [x,y] of [rear,front]){circle(x,y,24,'#15201c','#111c19',3);circle(x,y,20,null,'#afc3bd',1.5);for(let j=0;j<8;j++){const a=phase.wheel+j*Math.PI/4;line([[x,y],[x+19*Math.cos(a),y+19*Math.sin(a)]],'#819c91',.9);}circle(x,y,2.8,'#cdd9ce');}
 line([rear,seat,head,crank,rear],'#baf86b',3.7);line([seat,crank],'#baf86b',3.7);line([head,front],'#c3d2cd',5);line([head,bar,[71,-72]],'#d8e0d7',3);line([[1,-57],[17,-57]],'#0f1b18',4.5);circle(...crank,6,'#223129','#a1b0a8',1);
 // Walk behind the bike, pushing at the saddle and bar; planted feet alternate.
 const gait=phase.walk??0,bob=1.8*Math.cos(gait*2),hip=[-51,-56+bob],shoulder=[-26,-101+bob],headX=-19,headY=-117+bob;
 for(const [a,far] of [[gait+Math.PI,true],[gait,false]]){
  const step=Math.cos(a),lift=Math.max(0,Math.sin(a))*11,foot=[-51+step*23,-3-lift],knee=[-43+step*14,-29-lift*.45];
  line([hip,knee,foot],far?'#74847d':'#c6d5d1',far?7:8);line([foot,[foot[0]+9,foot[1]]],'#1b2c24',5);
 }
 line([hip,shoulder],'#172a23',19);line([hip,shoulder],'#4c9bde',15);
 line([shoulder,[-2,-81+bob],seat],'#b67f5a',6);
 line([shoulder,[14,-88+bob],bar],'#e1a979',7);
 circle(headX,headY,10,'#e1a979');c.fillStyle='#edf5ea';c.beginPath();c.ellipse(headX,headY-6,12,7,-.12,Math.PI,Math.PI*2);c.fill();line([[headX-10,headY-8],[headX+12,headY-9]],'#baf86b',2.8);circle(headX+7,headY-1,1.3,'#18271f');
 circle(shoulder[0]+2,shoulder[1]+10,4,state.heartColor);
 c.restore();c.fillStyle='#eef7ec';c.font='bold 10px system-ui';c.fillText('HIKE-A-BIKE',7,14);
 c.textAlign='right';c.fillStyle=state.heartColor;c.fillText(state.hr===null?'HR —':Math.round(state.hr)+' bpm',w-6,14);c.textAlign='left';
}
function drawRestRider(c,w,h,ground,state,rest,phase,angle){
 const scale=Math.min(w/245,h*.65/125,1.25),x=w*.50,y=ground-2;
 c.save();c.translate(x,y);c.rotate(angle);c.scale(scale,scale);
 const line=(pts,color,width)=>{c.strokeStyle=color;c.lineWidth=width;c.lineCap='round';c.lineJoin='round';c.beginPath();pts.forEach(([a,b],i)=>i?c.lineTo(a,b):c.moveTo(a,b));c.stroke();};
 const circle=(a,b,r,fill,stroke=null,width=1)=>{c.beginPath();c.arc(a,b,r,0,Math.PI*2);if(fill){c.fillStyle=fill;c.fill();}if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke();}};
 // Parked bike is deliberately smaller than the rider and has a grounded kickstand.
 c.fillStyle='#14251e99';c.beginPath();c.ellipse(-49,0,68,6,0,0,Math.PI*2);c.fill();
 c.save();c.translate(-43,0);c.rotate(-.045);
 const rear=[-49,-22],front=[49,-22],crank=[-8,-26],seat=[-24,-53],head=[33,-55],bar=[37,-68];
 for(const [a,b] of [rear,front]){circle(a,b,22,'#15201c','#111c19',3);circle(a,b,18,null,'#9bb3a5',1.5);for(let j=0;j<8;j++){const q=j*Math.PI/4;line([[a,b],[a+17*Math.cos(q),b+17*Math.sin(q)]],'#6b8479',.8);}circle(a,b,2.5,'#d6e2d4');}
 line([rear,seat,head,crank,rear],'#baf86b',3.5);line([seat,crank],'#baf86b',3);line([head,front],'#c9d9d0',4);line([head,bar,[45,-68]],'#d9e4d9',2.8);line([[-32,-55],[-16,-55]],'#192620',4.5);circle(...crank,6,'#263831','#a9b9af',1);line([crank,[8,-20]],'#ccd9d0',2.5);line([crank,[-21,0]],'#8c9d92',2);
 c.restore();
 // Subtle breathing and continuous arm motion between drink/snack/rest poses.
 const cycle=Math.max(0,phase.rest??rest.elapsed),pose=phase.breakPose??'seat',f=cycle%9,blend=Math.max(0,Math.min(1,f/1.3,(9-f)/1.3)),breathe=Math.sin(cycle*2.1)*.9;
 const px=55,hip=[px,-34],shoulder=[px-3,-74+breathe],headY=-94+breathe;
 // Seat on a rock, with bent knees and feet on the recorded slope.
 c.fillStyle='#85765a';c.beginPath();c.ellipse(px-5,-13,24,17,-.10,0,Math.PI*2);c.fill();c.strokeStyle='#b39f78';c.lineWidth=1.5;c.stroke();
 c.fillStyle='#13231b88';c.beginPath();c.ellipse(px,-1,25,5,0,0,Math.PI*2);c.fill();
 line([hip,[px+17,-28],[px+25,-2]],'#8fa49c',9);line([hip,[px+29,-30],[px+39,-2]],'#c6d5d1',9);
 line([[px+25,-2],[px+34,-2]],'#1b2c24',5.5);line([[px+39,-2],[px+48,-2]],'#1b2c24',5.5);
 line([hip,shoulder],'#172a23',19);line([hip,shoulder],'#4c9bde',15);
 line([shoulder,[px-9,-49],[px+16,-30]],'#e1a979',6);
 const handRest=[px+25,-34],handDrink=[px+13,headY+7],handSnack=[px+8,headY+10],target=pose==='drink'?handDrink:pose==='snack'?handSnack:handRest;
 const hand=[handRest[0]+(target[0]-handRest[0])*blend,handRest[1]+(target[1]-handRest[1])*blend];
 line([shoulder,[px+23,-49-breathe],[...hand]],'#e1a979',6.5);
 circle(px+1,headY,10,'#e1a979');c.fillStyle='#edf5ea';c.beginPath();c.ellipse(px+1,headY-6,12,7,-.12,Math.PI,Math.PI*2);c.fill();line([[px-9,headY-8],[px+12,headY-9]],'#baf86b',2.8);circle(px+7,headY-1,1.3,'#18271f');
 // Visible bottle or snack with ordinary, illustrative gestures.
 if(pose==='drink'){line([[hand[0]+3,hand[1]+4],[hand[0]+4,hand[1]-6]],'#71c9f5',5);line([[hand[0]+4,hand[1]-6],[hand[0]+4,hand[1]-9]],'#cdf1fc',2);}
 else if(pose==='snack'){line([[hand[0]+1,hand[1]+1],[hand[0]+5,hand[1]-3]],'#f0c16c',5);}
 circle(px+1,-65+breathe,3.2,state.heartColor);
 c.restore();
 c.fillStyle='#eef7ec';c.font='bold 10px system-ui';c.fillText('REST BREAK',7,14);
 c.textAlign='right';c.fillStyle=state.heartColor;c.fillText(state.hr===null?'HR —':Math.round(state.hr)+' bpm',w-6,14);c.textAlign='left';
}
export function advanceReplayTime(t,dt,rate,events,cinematic,end){
 if(!cinematic)return Math.min(end,t+dt*rate);
 let next=Math.min(end,t+dt*rate);
 for(const e of events){
  const pre=e.kind==='jump'?2:3,post=e.kind==='jump'?Math.max(2,e.hang??0)+1:3,lo=e.t-pre,hi=e.t+post;
  if(t>=lo&&t<hi)next=Math.min(next,t+dt*Math.min(rate,e.kind==='jump'?2:10));
  else if(t<lo&&next>lo)next=lo;
 }
 return Math.min(end,next);
}
export function mountReplay(root,r,format,initial=null,ghosts=[]){
 const p=replaySamples(r);if(p.length<2)return ()=>{};
 const $=id=>root.querySelector('#'+id),el=$('replayCanvas'),profile=$('replayProfile'),play=$('replayPlay'),range=$('replaySeek'),topo=$('replayTopo'),rate=$('replayRate'),layers=$('replayLayer'),hrProfile=$('replayHRProfile'),bike=$('riderCanvas');
 if(!el||!profile||!play||!range||(!topo&&!layers)||!rate)return ()=>{};
 const start=p[0].t,end=p.at(-1).t,duration=end-start,colors=routeColors(r),demo=r.origin==='demo',events=rideHighlights(r),rests=restIntervals(p),hikes=hikeIntervals(p),motionEvents=[...rests,...hikes].sort((a,b)=>a.start-b.start),cinematic=$('replayCinematic');if(cinematic&&initial?.cinematic!=null)cinematic.checked=initial.cinematic;
 let hrLo=Infinity,hrHi=-Infinity,hrCount=0;for(const x of p)if(ok(x.hr)&&x.hr>=30&&x.hr<=240){hrLo=Math.min(hrLo,x.hr);hrHi=Math.max(hrHi,x.hr);hrCount++;}
 let t=initial?clamp(initial.t,start,end):start,playing=!!initial?.playing&&t<end,raf=0,last=0,lastDraw=0,disposed=false,layer=initial?.layer||(initial?.topoOn?'topo':'none'),camera=initial?.camera||null,view=null;if(initial?.rate)rate.value=initial.rate;let altMin=Infinity,altMax=-Infinity,altCount=0;for(const x of p)if(ok(x.alt)){altMin=Math.min(altMin,x.alt);altMax=Math.max(altMax,x.alt);altCount++;}
 let ghostId=initial?.ghostId||'',ghostTrack=[],clipStop=null,perspective=initial?.perspective||.65;const ghostSelect=$('replayGhost'),rotate=$('perspectiveAngle'),clipButton=$('replayClip');
 function updateGhost(){ghostTrack=replaySamples(ghosts.find(g=>g.id===ghostId)||{points:[]});}
 if(ghostSelect){ghostSelect.value=ghostId;ghostSelect.onchange=()=>{ghostId=ghostSelect.value;updateGhost();draw();};}updateGhost();
 if(rotate){rotate.value=String(perspective);rotate.oninput=()=>{perspective=Number(rotate.value);draw();};}
 let phase={wheel:0,pedal:.22,rest:0,mode:"ride",opacity:1,walk:0,lastRest:null,breakPose:"seat"};let visualState=null,showRider=initial?.showRider!==false;const overlay=bike?.parentElement,toggle=$('riderToggle');function overlayState(){if(overlay)overlay.hidden=!showRider;if(toggle){toggle.textContent=showRider?'Rider on':'Rider off';toggle.setAttribute?.('aria-pressed',String(showRider));}}overlayState();if(toggle)toggle.onclick=()=>{showRider=!showRider;overlayState();draw();};
 const formatTime=s=>[Math.floor(s/3600),Math.floor(s/60)%60,Math.floor(s)%60].map(v=>String(v).padStart(2,'0')).join(':');
 function setup(canvas){let w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(2,window.devicePixelRatio||1);if(!w||!h)return null;
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
 let c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);return {c,w,h};}
 const tileLayer=mapTiles(()=>{if(!disposed&&!playing)draw();});
 const setCamera=cam=>{camera=cam;draw();};
 const selectAt=at=>{if(layer==='perspective')return;let nearest=null,d=26;for(const q of p){const [x,y]=view.map(q.mx,q.my),dd=Math.hypot(x-at.x,y-at.y);if(dd<d){d=dd;nearest=q;}}if(nearest){t=nearest.t;const s=replayAt(p,t);drawBike(s,s.gap?null:gradeAt(p,s.index),0,true);draw();}};
 const unbind=mapGestures(el,()=>view,setCamera,selectAt);
 for(const [id,f] of [['mapPlus',1.6],['mapMinus',1/1.6]])if($(id))$(id).onclick=()=>{if(view)setCamera(changeZoom(view,f));};
 if($('mapFit'))$('mapFit').onclick=()=>setCamera(null);
 function useLayer(next){if(!['none','topo','satellite','perspective'].includes(next))return;layer=next;if(layers)layers.value=layer;if(topo)topo.textContent=layer==='topo'?'Hide terrain map':'Show terrain map';draw();}
 if(layers){layers.value=layer;layers.onchange=()=>useLayer(layers.value);}
 if(topo)topo.onclick=()=>useLayer(layer==='topo'?'none':'topo');
 const profileSeek=ev=>{const b=ev.currentTarget.getBoundingClientRect();t=start+clamp((ev.clientX-b.left)/b.width,0,1)*duration;draw();};
 if(profile.addEventListener)profile.addEventListener('click',profileSeek);
 if(hrProfile?.addEventListener)hrProfile.addEventListener('click',profileSeek);
 function draw(){
  if(disposed)return;
  const box=setup(el),s=replayAt(p,t);if(!box)return;const {c,w,h}=box;view=viewport(p,w,h,camera,bike&&showRider?Math.min(h*.29,145):0);const v=view;
  c.fillStyle='#182c23';c.fillRect(0,0,w,h);
  c.strokeStyle='#54735b44';c.lineWidth=1;
  for(let x=0;x<w;x+=40){c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke();}
  for(let y=0;y<h;y+=40){c.beginPath();c.moveTo(0,y);c.lineTo(w,y);c.stroke();}
  tileLayer(c,w,h,v,layer==='perspective'?'none':layer,$('replayMapStatus'));if($('googleSatellite'))$('googleSatellite').href=googleURL(v);
  const project=p=>v.map(p.mx,p.my);
  strokeRoute(c,p,project,colors,{width:layer==='none'?3.4:4.5,alpha:t===start?.94:.7,demo});
  strokeRoute(c,p,project,colors,{end:s.index,partial:s.gap?null:s,width:5,demo});
  const markerColors={climb:'#baf86b',descent:'#64c9fc',speed:'#e8f6ff',braking:'#efb16e',jump:'#ffa5dc',impact:'#f87e85'};
  for(const e of events){if(e.t<start||e.t>end)continue;const a=replayAt(p,e.t);if(a.gap)continue;const [ex,ey]=v.map(a.mx,a.my);c.beginPath();c.arc(ex,ey,4,0,2*Math.PI);c.fillStyle=markerColors[e.kind]||'#c9e5c4';c.fill();c.strokeStyle='#14251d';c.lineWidth=1.5;c.stroke();}
  let [x,y]=v.map(s.mx,s.my);
  const edge=(p[s.index+1]||p[s.index]).recordIndex,activeColor=colorForEdge(colors,edge,demo);
  c.beginPath();c.arc(x,y,13,0,2*Math.PI);c.fillStyle=activeColor+'55';c.fill();
  c.beginPath();c.arc(x,y,6,0,2*Math.PI);c.fillStyle=activeColor;c.fill();c.lineWidth=2;c.strokeStyle='#12281a';c.stroke();
  if($('replayTrail'))$('replayTrail').textContent=s.gap?'Recording gap':demo?'Sample ride':nameForEdge(colors,edge);
  const ghost=ghostTrack.length>1&&t-start<=ghostTrack.at(-1).t-ghostTrack[0].t?replayAt(ghostTrack,ghostTrack[0].t+t-start):null;
  if(ghost&&!ghost.gap){const [gx,gy]=v.map(ghost.mx,ghost.my);c.beginPath();c.arc(gx,gy,6,0,Math.PI*2);c.fillStyle='#69b9ef';c.fill();}
  if(layer==='perspective'){if(drawPerspective(c,w,h,p,s,ghost,perspective)){if($('replayMapStatus'))$('replayMapStatus').textContent='3D recorded route elevation';}else if($('replayMapStatus'))$('replayMapStatus').textContent='Elevation unavailable · GPS only';}
  const [sx,sy]=v.map(p[0].mx,p[0].my);c.fillStyle='#fff';c.font='bold 11px system-ui';if(layer!=='perspective')c.fillText('START',clamp(sx+8,4,w-48),clamp(sy-8,12,h-8));
  const b=setup(profile);
  if(b){const {c:q,w:pw,h:ph}=b;q.fillStyle='#1c3025';q.fillRect(0,0,pw,ph);
   if(altCount>=2){const min=altMin,max=Math.max(min+1,altMax),xx=x=>(x-start)/Math.max(1,duration)*pw,yy=z=>ph-7-(z-min)/(max-min)*(ph-14);
    q.strokeStyle='#7ebfe6';q.lineWidth=2;q.beginPath();let prev=null;for(const x of p){if(!ok(x.alt)){prev=null;continue;}let u=xx(x.t),v=yy(x.alt);if(!prev||x.breakBefore||x.t-prev.t>30)q.moveTo(u,v);else q.lineTo(u,v);prev=x;}q.stroke();
    q.strokeStyle='#d5f98c';q.beginPath();q.moveTo(xx(t),0);q.lineTo(xx(t),ph);q.stroke();
   }else{q.fillStyle='#a5b6a9';q.font='13px system-ui';q.fillText('Elevation unavailable',12,ph/2);}
  }
  if(hrProfile){
   const b=setup(hrProfile);if(b){const {c:q,w:pw,h:ph}=b;q.fillStyle='#1c3025';q.fillRect(0,0,pw,ph);
    if(hrCount>=2){let lo=hrLo,hi=Math.max(lo+1,hrHi),xx=x=>(x-start)/Math.max(1,duration)*pw,yy=y=>ph-6-(y-lo)/(hi-lo)*(ph-12);q.strokeStyle='#ff9b9e';q.lineWidth=2;q.beginPath();let prior=null;for(const x of p){if(!ok(x.hr)||x.hr<30||x.hr>240){prior=null;continue;}const u=xx(x.t),v=yy(x.hr);if(!prior||x.breakBefore||x.t-prior.t>30)q.moveTo(u,v);else q.lineTo(u,v);prior=x;}q.stroke();q.strokeStyle='#d5f98c';q.beginPath();q.moveTo(xx(t),0);q.lineTo(xx(t),ph);q.stroke();}
    else{q.fillStyle='#9daf9e';q.fillText('Heart rate unavailable',12,ph/2);}
   }
  }
  const g=s.gap?null:gradeAt(p,s.index);if($('replayGrade'))$('replayGrade').textContent=ok(g)?g.toFixed(1)+'%':'—';
  if(!playing)drawBike(s,g,0,true);
  range.value=duration?(t-start)/duration*1000:0;$('replayClock').textContent=formatTime(t-start)+' / '+formatTime(duration);
  $('replaySpeed').textContent=s.gap?'—':format.speed(s.speed);$('replayAltitude').textContent=s.gap?'—':format.alt(s.alt);$('replayDistance').textContent=s.gap?'—':format.dist(s.d);$('replayHR').textContent=s.gap||!ok(s.hr)?'—':Math.round(s.hr)+' bpm';
  $('replayGap').textContent=s.gap?'Recording gap — rider position held at last GPS sample.':'';
 }
 function drawBike(s,g,dt,snap=false){
  if(!bike||!showRider)return;
  const b=setup(bike);if(!b)return;
  const r=s.gap?null:restAt(rests,t),hike=s.gap?null:intervalAt(hikes,t),jump=events.find(e=>e.kind==='jump'&&ok(e.hang)&&e.hang>0&&t>=e.t&&t<=e.t+e.hang);
  const mode=s.gap||jump?'ride':r?'rest':hike?'hike':'ride';
  const target=riderState(s,hike&&(!ok(g)||g<2)?hike.grade:g);
  if(r||hike)target.pedal=0;
  if(r){const interval=intervalAt(rests,t),fresh=phase.stopStart!==interval.start;
   if(snap||fresh)phase.rest=snap?r.elapsed%27:0;else phase.rest+=dt;
   phase.stopStart=interval.start;
   const elapsed=snap?r.elapsed:phase.rest,slot=Math.floor(elapsed/9),key=interval.start+':'+slot;
   if(snap||fresh||key!==phase.poseKey){phase.poseKey=key;const initialHR=replayAt(p,interval.start).hr,finalHR=replayAt(p,interval.end).hr;
    // Vary the opening pose between longer breaks using the recorded duration and HR recovery.
    const recovery=ok(initialHR)&&ok(finalHR)&&initialHR-finalHR>=5;
    const offset=r.duration>=90&&recovery?(Math.floor(interval.start/60)%3)*9:0;
    phase.breakPose=breakPose(elapsed+offset,r.duration,snap?target.hr:finalHR,initialHR);}
  }else phase.stopStart=null;
  if(snap){phase.mode=mode;phase.opacity=1;}else if(mode!==phase.mode){phase.opacity=Math.max(0,phase.opacity-dt*5);if(phase.opacity===0)phase.mode=mode;}else phase.opacity=Math.min(1,phase.opacity+dt*5);
  visualState=snap||!visualState?smoothRider(null,target,0):smoothRider(visualState,target,dt);
  const spin=clamp((visualState.speed??0)*2.9,0,42),pedal=visualState.pedal??0;
  if(!r&&!s.gap){phase.wheel=(phase.wheel+dt*spin)%(2*Math.PI);if(hike)phase.walk=(phase.walk+dt*clamp((visualState.speed??.6)*5,2,8))%(2*Math.PI);else if(pedal>1)phase.pedal=(phase.pedal+dt*pedal*Math.PI/30)%(2*Math.PI);else{const delta=Math.atan2(Math.sin(.22-phase.pedal),Math.cos(.22-phase.pedal));phase.pedal+=delta*(1-Math.exp(-dt*4));}}
  const state=drawRider(b.c,b.w,b.h,p,s,g,phase,format,jump?{progress:(t-jump.t)/jump.hang}:null,r,visualState,hike);
  if($('riderCadence'))$('riderCadence').textContent=s.gap?'Recording gap · no motion inferred':r?'Recorded stop · '+({seat:'resting',drink:'water break',snack:'snack break'}[phase.breakPose])+' (illustrative)':hike?'Likely hike-a-bike · uphill estimate':state.recorded?'Cadence '+Math.round(state.cadence)+' rpm · recorded':state.coasting?'Illustrative coasting':'Illustrative motion';
  if($('riderHR')){$('riderHR').textContent=state.hr===null?'HR unavailable':Math.round(state.hr)+' bpm';if($('riderHR').style)$('riderHR').style.color=state.heartColor;}
 }
 function frame(now){
  if(!playing||disposed)return;
  const dt=last?Math.min(.12,Math.max(0,(now-last)/1000)):0;last=now;
  const cinematicOn=!!cinematic?.checked,playRate=Number(rate.value||60);
  let next=advanceReplayTime(t,dt,playRate,events,cinematicOn,end);
  if(cinematicOn&&playRate>5){
   // Make the first seconds of a genuine rest visible even at high playback rates.
   for(const stop of motionEvents){const visibleEnd=Math.min(stop.end,stop.start+12);if(t<stop.start&&next>stop.start){next=stop.start;break;}if(t>=stop.start&&t<visibleEnd){next=Math.min(next,t+dt*5);break;}if(stop.start>next)break;}
  }
  t=next;
  const sample=replayAt(p,t),grade=sample.gap?null:gradeAt(p,sample.index);
  // Map + full profiles cost much more than the small overlay. Draw the
  // overlay on every animation frame and throttle only the large canvases.
  drawBike(sample,grade,dt);
  if(now-lastDraw>=66||t>=end){draw();lastDraw=now;}
  if(t>=end){playing=false;play.textContent='▶ Replay';drawBike(sample,grade,0,true);return;}
  raf=requestAnimationFrame(frame);
 }
 play.onclick=()=>{if(playing){playing=false;cancelAnimationFrame(raf);play.textContent='▶ Resume';}else{if(t>=end)t=start;playing=true;last=0;play.textContent='Ⅱ Pause';raf=requestAnimationFrame(frame);}draw();};
 range.oninput=()=>{t=start+Number(range.value)/1000*duration;const s=replayAt(p,t);drawBike(s,s.gap?null:gradeAt(p,s.index),0,true);draw();};
 if(clipButton){clipButton.disabled=!videoSupported();clipButton.onclick=()=>{if(clipStop){clipStop();return;}try{
  if(layer==='topo'||layer==='satellite')useLayer('none'); // no provider tiles in exported video
  clipButton.textContent='Stop clip';if(!playing)play.onclick();
  clipStop=startClip({map:el,rider:showRider?bike:null,metrics:()=>[$('replayClock')?.textContent,$('replaySpeed')?.textContent,$('replayAltitude')?.textContent].join(' · '),done:()=>{clipStop=null;clipButton.textContent='Export 12s clip';}});
 }catch(e){clipButton.textContent='Export unavailable';clipButton.title=e.message;}};}
 $('replayReset').onclick=()=>{playing=false;cancelAnimationFrame(raf);t=start;play.textContent='▶ Play';draw();};
 function resize(){draw();}window.addEventListener('resize',resize);
 if(topo)topo.textContent=layer==='topo'?'Hide terrain map':'Show terrain map';
 if(playing){play.textContent='Ⅱ Pause';raf=requestAnimationFrame(frame);}else if(t>=end)play.textContent='▶ Replay';else if(t>start)play.textContent='▶ Resume';
 draw();
 const dispose=()=>{clipStop?.();disposed=true;playing=false;cancelAnimationFrame(raf);window.removeEventListener('resize',resize);unbind();profile.removeEventListener?.('click',profileSeek);hrProfile?.removeEventListener?.('click',profileSeek);};
 dispose.seek=at=>{if(!ok(at))return;t=clamp(at,start,end);const s=replayAt(p,t);drawBike(s,s.gap?null:gradeAt(p,s.index),0,true);draw();};
 dispose.redraw=draw;dispose.snapshot=()=>({t,playing,layer,camera,rate:rate.value,cinematic:cinematic?.checked,showRider,ghostId,perspective});
 return dispose;
}

// Geographic ride-history map. Routes are rendered locally; tile requests
// happen only if the user chooses a map layer.
export function mountHistoryMap(root,rides,openRide){
 const $=id=>root.querySelector('#'+id),el=$('historyMap'),layerSelect=$('historyLayer');
 if(!el||!layerSelect)return ()=>{};
 const routes=rides.map(r=>({r,p:replaySamples(r)})).filter(x=>x.p.length>1);
 if(!routes.length)return ()=>{};
 const all=routes.flatMap(x=>x.p),base=all[0];let camera=null,view=null,layer='none',disposed=false;
 const tileLayer=mapTiles(()=>{if(!disposed)draw();});
 function draw(){
  if(disposed)return;const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;const dpr=Math.min(2,window.devicePixelRatio||1);el.width=Math.round(w*dpr);el.height=Math.round(h*dpr);const c=el.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);
  view=viewport(all,w,h,camera);c.fillStyle='#17291f';c.fillRect(0,0,w,h);tileLayer(c,w,h,view,layer,$('historyMapStatus'));
  c.lineCap='round';c.lineJoin='round';for(const {r,p} of routes){
   c.beginPath();for(let i=0;i<p.length;i++){const [x,y]=view.map(p[i].mx,p[i].my);if(i===0||p[i].breakBefore||p[i].t-p[i-1].t>30||p[i].recordIndex!==p[i-1].recordIndex+1)c.moveTo(x,y);else c.lineTo(x,y);}
   c.strokeStyle='#8cf06755';c.lineWidth=5;c.stroke();c.strokeStyle='#baf86b';c.lineWidth=1.8;c.stroke();const [x,y]=view.map(p[0].mx,p[0].my);c.beginPath();c.arc(x,y,4,0,Math.PI*2);c.fillStyle='#f2bb76';c.fill();
  }
  if($('historyGoogle'))$('historyGoogle').href=googleURL(view);
 }
 const set=cam=>{camera=cam;draw();};
 const unbind=mapGestures(el,()=>view,set,at=>{let near=null,best=25;for(const {r,p} of routes){for(const q of p){const [x,y]=view.map(q.mx,q.my),d=Math.hypot(x-at.x,y-at.y);if(d<best){best=d;near=r;}}}if(near)openRide(near.id);});
 for(const [id,f] of [['historyPlus',1.6],['historyMinus',1/1.6]])if($(id))$(id).onclick=()=>{if(view)set(changeZoom(view,f));};
 if($('historyFit'))$('historyFit').onclick=()=>set(null);
 layerSelect.onchange=()=>{const next=layerSelect.value;if(!['none','topo','satellite','perspective'].includes(next))return;layer=next;draw();};
 window.addEventListener('resize',draw);draw();
 const dispose=()=>{disposed=true;unbind();window.removeEventListener('resize',draw);};dispose.redraw=draw;return dispose;
}
