// Optional trail naming from OpenStreetMap. Fetch only a coarse area, match GPS locally.
const ok=Number.isFinite,valid=p=>ok(p.lat)&&ok(p.lon)&&Math.abs(p.lat)<=85&&Math.abs(p.lon)<=180;
const GRID=.02; // coarse area bounds, not a rider's track
export function trailBounds(r){
 const p=r.points.filter(valid);if(p.length<5)return null;
 let s=90,n=-90,w=180,e=-180;
 for(const x of p){s=Math.min(s,x.lat);n=Math.max(n,x.lat);w=Math.min(w,x.lon);e=Math.max(e,x.lon);}
 if(n-s>.18||e-w>.22)return null;
 return [Math.max(-85,Math.floor((s-.002)/GRID)*GRID),Math.max(-180,Math.floor((w-.002)/GRID)*GRID),Math.min(85,Math.ceil((n+.002)/GRID)*GRID),Math.min(180,Math.ceil((e+.002)/GRID)*GRID)].map(x=>+x.toFixed(3));
}
export async function fetchTrailWays(bounds){
 if(!bounds)throw Error('GPS area unavailable or too large for automatic trail lookup.');
 const query='[out:json][timeout:20];way["highway"~"^(path|track|cycleway|bridleway|footway)$"]["name"]('+bounds.join(',')+');out geom;';
 const res=await fetch('https://overpass.private.coffee/api/interpreter?data='+encodeURIComponent(query),{signal:AbortSignal.timeout(30000),credentials:'omit',referrerPolicy:'origin'});
 if(!res.ok)throw Error('Trail map service unavailable ('+res.status+'). Try later.');
 const data=await res.json();
 if(!Array.isArray(data.elements)||data.remark)throw Error('Trail map service returned incomplete data. Try later.');
 return data.elements;
}
export function matchTrailNames(r,ways){
 const bounds=trailBounds(r);if(!bounds)return {names:[],coverage:0,title:null};
 const lat0=(bounds[0]+bounds[2])/2,lon0=(bounds[1]+bounds[3])/2,m=111195,k=m*Math.cos(lat0*Math.PI/180);
 const project=p=>[(p.lon-lon0)*k,(p.lat-lat0)*m],cells=new Map(),cell=80;
 const key=(x,y)=>x+','+y;
 for(const way of ways){
  const name=typeof way.tags?.name==='string'?way.tags.name.trim().slice(0,120):'';
  if(!name||!Array.isArray(way.geometry))continue;
  for(let i=1;i<way.geometry.length;i++){
   const a=way.geometry[i-1],b=way.geometry[i];if(!valid(a)||!valid(b))continue;
   const [ax,ay]=project(a),[bx,by]=project(b),dx=bx-ax,dy=by-ay,len=Math.hypot(dx,dy);
   if(len<1||len>5000)continue;
   const seg={name,ax,ay,dx,dy,len};
   for(let x=Math.floor((Math.min(ax,bx)-30)/cell);x<=Math.floor((Math.max(ax,bx)+30)/cell);x++)
    for(let y=Math.floor((Math.min(ay,by)-30)/cell);y<=Math.floor((Math.max(ay,by)+30)/cell);y++){
     const id=key(x,y);if(!cells.has(id))cells.set(id,[]);cells.get(id).push(seg);
    }
  }
 }
 let votes=new Map(),total=0,covered=0,prior=null;
 for(const x of r.points){
  if(!valid(x)){prior=null;continue;}
  if(!prior){prior=x;continue;}
  const dd=x.d-prior.d,dt=x.t-prior.t;
  if(dt<=0||dt>30||dd<0||dd>150){prior=x;continue;}
  if(dd<20)continue;
  const [ax,ay]=project(prior),[bx,by]=project(x),dx=bx-ax,dy=by-ay,length=Math.hypot(dx,dy);prior=x;
  if(length<8||length>150)continue;
  const px=(ax+bx)/2,py=(ay+by)/2;total+=dd;
  const candidates=cells.get(key(Math.floor(px/cell),Math.floor(py/cell)))||[],near=new Map();
  for(const s of candidates){
   let angle=Math.abs((dx*s.dx+dy*s.dy)/(length*s.len));if(angle<.65)continue;
   let f=Math.max(0,Math.min(1,((px-s.ax)*s.dx+(py-s.ay)*s.dy)/(s.len*s.len)));
   let d=Math.hypot(px-s.ax-f*s.dx,py-s.ay-f*s.dy);
   if(d<=28&&d<(near.get(s.name)??Infinity))near.set(s.name,d);
  }
  const scored=[...near].sort((a,b)=>a[1]-b[1]);
  if(!scored.length||(scored.length>1&&scored[1][1]-scored[0][1]<7))continue;
  const name=scored[0][0];covered+=dd;votes.set(name,(votes.get(name)||0)+dd);
 }
 const rideDistance=Math.max(total,r.points.at(-1)?.d||0),names=[...votes].filter(x=>x[1]>=180).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([name,metres])=>({name,metres,share:metres/Math.max(1,rideDistance)}));
 const coverage=rideDistance?covered/rideDistance:0;
 // Only change the display title with sustained matching evidence.
 const selected=names.filter(x=>x.metres>=350&&x.share>=.12).slice(0,2);
 const title=selected.length&&selected.reduce((s,x)=>s+x.share,0)>=.35?selected.map(x=>x.name).join(' + '):null;
 return {names,coverage,title,source:'OpenStreetMap',checked:Date.now()};
}
