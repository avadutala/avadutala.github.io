// Replay recorded GPS and timestamps. No map requests until the rider opts in.
import {routeColors,strokeRoute,colorForEdge,nameForEdge} from './names.js?v=062';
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
 const a=p[lo],b=p[lo+1],gap=b&&(b.t-a.t>30||b.recordIndex!==a.recordIndex+1);
 const f=b&&!gap&&b.t>a.t?Math.max(0,Math.min(1,(t-a.t)/(b.t-a.t))):0;
 const mix=k=>ok(a[k])&&b&&ok(b[k])&&!gap?a[k]+f*(b[k]-a[k]):(gap&&t>a.t?null:ok(a[k])?a[k]:null);
 return {index:lo,mx:a.mx+(b?f*(b.mx-a.mx):0),my:a.my+(b?f*(b.my-a.my):0),alt:mix('alt'),speed:mix('speed'),hr:mix('hr'),d:mix('d'),gap:!!(gap&&t>a.t&&t<b.t)};
}
const clamp=(x,l,h)=>Math.min(h,Math.max(l,x));
export function replayView(p,w,h){
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;for(const x of p){x0=Math.min(x0,x.mx);x1=Math.max(x1,x.mx);y0=Math.min(y0,x.my);y1=Math.max(y1,x.my);}
 let world=Math.min((w-44)/Math.max(x1-x0,.000002),(h-44)/Math.max(y1-y0,.000002));
 world=Math.max(world,1);let cx=(x0+x1)/2,cy=(y0+y1)/2;
 return {world,cx,cy,map:(x,y)=>[(x-cx)*world+w/2,(y-cy)*world+h/2]};
}
export function mountReplay(root,r,format,initial=null){
 const p=replaySamples(r);if(p.length<2)return ()=>{};
 const $=id=>root.querySelector('#'+id),el=$('replayCanvas'),profile=$('replayProfile'),play=$('replayPlay'),range=$('replaySeek'),topo=$('replayTopo'),rate=$('replayRate');
 if(!el||!profile||!play||!range||!topo||!rate)return ()=>{};
 const start=p[0].t,end=p.at(-1).t,duration=end-start,colors=routeColors(r),demo=r.origin==='demo';
 let t=initial?clamp(initial.t,start,end):start,playing=!!initial?.playing&&t<end,raf=0,last=0,lastDraw=0,disposed=false,topoOn=!!initial?.topoOn,tiles=new Map(),tileErrors=0,view=null;if(initial?.rate)rate.value=initial.rate;let altMin=Infinity,altMax=-Infinity,altCount=0;for(const x of p)if(ok(x.alt)){altMin=Math.min(altMin,x.alt);altMax=Math.max(altMax,x.alt);altCount++;}
 const formatTime=s=>[Math.floor(s/3600),Math.floor(s/60)%60,Math.floor(s)%60].map(v=>String(v).padStart(2,'0')).join(':');
 function setup(canvas){let w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(2,window.devicePixelRatio||1);if(!w||!h)return null;
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
 let c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);return {c,w,h};}
 function tileLayer(c,w,h,v){
  const z=clamp(Math.round(Math.log2(v.world/256)),2,16),n=2**z,size=v.world/n;
  const x0=Math.floor((v.cx-w/2/v.world)*n),x1=Math.floor((v.cx+w/2/v.world)*n),y0=Math.max(0,Math.floor((v.cy-h/2/v.world)*n)),y1=Math.min(n-1,Math.floor((v.cy+h/2/v.world)*n));
  if((x1-x0+1)*(y1-y0+1)>36)return;
  let pending=0,loaded=0;
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
   let wx=((x%n)+n)%n,key=z+'/'+y+'/'+wx,im=tiles.get(key);
   if(!im){
    im=new Image();im.referrerPolicy='no-referrer';tiles.set(key,im);
    im.onload=()=>{if(!disposed&&topoOn&&!playing)draw();};im.onerror=()=>{tileErrors++;if(!disposed&&topoOn&&!playing)draw();};
    im.src='https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/'+key;
   }
   const [px,py]=v.map(x/n,y/n);
   if(im.complete&&im.naturalWidth){c.drawImage(im,px,py,size+.5,size+.5);loaded++;}
   else if(!im.complete)pending++;
  }
  $('replayMapStatus').textContent=pending?'Loading USGS terrain…':loaded?'USGS Topo · The National Map'+(tileErrors?' · Some tiles unavailable':''):'Terrain unavailable; GPS route still works.';
 }
 function draw(){
  if(disposed)return;
  const box=setup(el),s=replayAt(p,t);if(!box)return;const {c,w,h}=box;if(!view||view.w!==w||view.h!==h)view={w,h,...replayView(p,w,h)};const v=view;
  c.fillStyle='#182c23';c.fillRect(0,0,w,h);
  c.strokeStyle='#54735b44';c.lineWidth=1;
  for(let x=0;x<w;x+=40){c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke();}
  for(let y=0;y<h;y+=40){c.beginPath();c.moveTo(0,y);c.lineTo(w,y);c.stroke();}
  if(topoOn)tileLayer(c,w,h,v);
  const project=p=>v.map(p.mx,p.my);
  strokeRoute(c,p,project,colors,{width:3.4,alpha:t===start?.94:.62,demo});
  strokeRoute(c,p,project,colors,{end:s.index,partial:s.gap?null:s,width:5,demo});
  let [x,y]=v.map(s.mx,s.my);
  const edge=(p[s.index+1]||p[s.index]).recordIndex,activeColor=colorForEdge(colors,edge,demo);
  c.beginPath();c.arc(x,y,13,0,2*Math.PI);c.fillStyle=activeColor+'55';c.fill();
  c.beginPath();c.arc(x,y,6,0,2*Math.PI);c.fillStyle=activeColor;c.fill();c.lineWidth=2;c.strokeStyle='#12281a';c.stroke();
  if($('replayTrail'))$('replayTrail').textContent=s.gap?'Recording gap':demo?'Sample ride':nameForEdge(colors,edge);
  const [sx,sy]=v.map(p[0].mx,p[0].my);c.fillStyle='#fff';c.font='bold 11px system-ui';c.fillText('START',clamp(sx+8,4,w-48),clamp(sy-8,12,h-8));
  const b=setup(profile);
  if(b){const {c:q,w:pw,h:ph}=b;q.fillStyle='#1c3025';q.fillRect(0,0,pw,ph);
   if(altCount>=2){const min=altMin,max=Math.max(min+1,altMax),xx=x=>(x-start)/Math.max(1,duration)*pw,yy=z=>ph-7-(z-min)/(max-min)*(ph-14);
    q.strokeStyle='#7ebfe6';q.lineWidth=2;q.beginPath();let prev=null;for(const x of p){if(!ok(x.alt)){prev=null;continue;}let u=xx(x.t),v=yy(x.alt);if(!prev||x.t-prev.t>30)q.moveTo(u,v);else q.lineTo(u,v);prev=x;}q.stroke();
    q.strokeStyle='#d5f98c';q.beginPath();q.moveTo(xx(t),0);q.lineTo(xx(t),ph);q.stroke();
   }else{q.fillStyle='#a5b6a9';q.font='13px system-ui';q.fillText('Elevation unavailable',12,ph/2);}
  }
  range.value=duration?(t-start)/duration*1000:0;$('replayClock').textContent=formatTime(t-start)+' / '+formatTime(duration);
  $('replaySpeed').textContent=s.gap?'—':format.speed(s.speed);$('replayAltitude').textContent=s.gap?'—':format.alt(s.alt);$('replayDistance').textContent=s.gap?'—':format.dist(s.d);$('replayHR').textContent=s.gap||!ok(s.hr)?'—':Math.round(s.hr)+' bpm';
  $('replayGap').textContent=s.gap?'Recording gap — rider position held at last GPS sample.':'';
 }
 function frame(now){if(!playing||disposed)return;if(last)t=Math.min(end,t+Math.min(.15,(now-last)/1000)*Number(rate.value||60));last=now;if(now-lastDraw>=32||t>=end){draw();lastDraw=now;}if(t>=end){playing=false;play.textContent='▶ Replay';return;}raf=requestAnimationFrame(frame);}
 play.onclick=()=>{if(playing){playing=false;cancelAnimationFrame(raf);play.textContent='▶ Resume';}else{if(t>=end)t=start;playing=true;last=0;play.textContent='Ⅱ Pause';raf=requestAnimationFrame(frame);}draw();};
 range.oninput=()=>{t=start+Number(range.value)/1000*duration;draw();};
 $('replayReset').onclick=()=>{playing=false;cancelAnimationFrame(raf);t=start;play.textContent='▶ Play';draw();};
 topo.onclick=()=>{if(!topoOn&&!confirm('Load USGS topographic map tiles? The map provider receives requests indicating the displayed ride area. Your FIT file is not uploaded.'))return;topoOn=!topoOn;topo.textContent=topoOn?'Hide terrain map':'Show terrain map';$('replayMapStatus').textContent=topoOn?'Loading USGS terrain…':'Offline GPS trace · no basemap';draw();};
 function resize(){draw();}window.addEventListener('resize',resize);
 topo.textContent=topoOn?'Hide terrain map':'Show terrain map';
 if(playing){play.textContent='Ⅱ Pause';raf=requestAnimationFrame(frame);}else if(t>=end)play.textContent='▶ Replay';else if(t>start)play.textContent='▶ Resume';
 draw();
 const dispose=()=>{disposed=true;playing=false;cancelAnimationFrame(raf);window.removeEventListener('resize',resize);};
 dispose.snapshot=()=>({t,playing,topoOn,rate:rate.value});
 return dispose;
}
