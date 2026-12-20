// Named trail matching: regional and US nationwide official geometry, then OpenStreetMap.
// Only public map-area requests; the detailed GPS track is matched locally.
const ok=Number.isFinite,valid=p=>ok(p.lat)&&ok(p.lon)&&Math.abs(p.lat)<=85&&Math.abs(p.lon)<=180;
const GRID=.02, areaCache=new Map(), CACHE_MS=24*60*60*1000;
const OSM=['https://overpass.private.coffee/api/interpreter','https://overpass-api.de/api/interpreter'];
const USGS='https://partnerships.nationalmap.gov/arcgis/rest/services/USGSTrails/MapServer/0';
const CENSUS='https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/';
const NPS='https://mapservices.nps.gov/arcgis/rest/services/NationalDatasets/NPS_Public_Trails_Geographic/MapServer/0';
const BLM='https://gis.blm.gov/natl/rest/services/recreation/BLM_Natl_Recreation/MapServer/7';
const USFS='https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_TrailNFSPublishWithDataStatus_01/MapServer/0';
const PEORIA='https://gis.peoriaaz.gov/arcgis/rest/services/CD/PublicTrails/FeatureServer/3';
const COUNTY='https://services3.arcgis.com/0OPQIK59PJJqLK0A/ArcGIS/rest/services/Trails_Final/FeatureServer/0';
const PHOENIX='https://maps.phoenix.gov/pub/rest/services/Public/Trails_PRD/MapServer/0';
const PARKS='https://services.arcgis.com/ykpntM6e3tHvzKRJ/ArcGIS/rest/services/PRKs_Recreation/FeatureServer/3';
export const NAMING_VERSION=5;
export const cleanName=(v,n=160)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,n):'';
const useful=s=>!!s&&!/^(?:unknown|unnamed|n\/a|none|null|no name|trail|path|track|not named)$/i.test(s);
export function usefulGarminName(name){
 const s=cleanName(name);return useful(s)&&!/^(?:mountain bik(?:e|ing)|mtb|e-?mtb|cycling|bike ride|activity|ride|garmin activity|downhill biking|e-bike mountain biking)$/i.test(s)&&!/^(?:garmin[_ -]?(?:mtb|activity)|\d{5,}|fit[_ -])/i.test(s);
}
export function rideTitle(r,preference='trail'){
 const manual=cleanName(r.manualName),garmin=cleanName(r.garminName),trail=cleanName(r.trailMatch?.title),location=cleanName(r.trailMatch?.location);
 const kind=r.kind==='eMTB'?'E-MTB':'MTB',date=Number.isFinite(r.points?.[0]?.t)?new Date(r.points[0].t*1000).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'Undated';
 if(r.origin==='demo')return {name:r.name,source:'Demo'};
 if(manual)return {name:manual,source:'Custom'};
 const choices={trail:[[trail,'Mapped trails'],[usefulGarminName(garmin)?garmin:'','Garmin Connect'],[location,'Mapped location']],garmin:[[usefulGarminName(garmin)?garmin:'','Garmin Connect'],[trail,'Mapped trails'],[location,'Mapped location']],location:[[location,'Mapped location'],[trail,'Mapped trails'],[usefulGarminName(garmin)?garmin:'','Garmin Connect']]};
 for(const [name,source] of (choices[preference]||choices.trail))if(name)return {name,source};
 return {name:kind+' ride · '+date,source:'Date fallback'};
}
export function trailBounds(r){
 const p=r.points.filter(valid);if(p.length<5)return null;
 let s=90,n=-90,w=180,e=-180;for(const x of p){s=Math.min(s,x.lat);n=Math.max(n,x.lat);w=Math.min(w,x.lon);e=Math.max(e,x.lon);}

 return [Math.max(-85,Math.floor((s-.002)/GRID)*GRID),Math.max(-180,Math.floor((w-.002)/GRID)*GRID),Math.min(85,Math.ceil((n+.002)/GRID)*GRID),Math.min(180,Math.ceil((e+.002)/GRID)*GRID)].map(x=>+x.toFixed(3));
}
function sameArea(b,box){return b[2]>=box[0]&&b[0]<=box[2]&&b[3]>=box[1]&&b[1]<=box[3];}
// Compact loops need one query. Longer rides use coarse public map tiles along the
// track rather than fetching an enormous rectangular area.
export function lookupAreas(r,b=trailBounds(r)){
 if(!b)return [];
 if(b[2]-b[0]<=.18&&b[3]-b[1]<=.22)return [b];
 const tiles=new Map(),g=.1;
 for(const p of r.points.filter(valid)){
  const s=Math.max(-85,Math.floor((p.lat-.002)/g)*g),n=Math.min(85,Math.floor((p.lat+.002)/g)*g);
  const w=Math.max(-180,Math.floor((p.lon-.002)/g)*g),e=Math.min(180,Math.floor((p.lon+.002)/g)*g);
  for(let y=s;y<=n+.000001;y+=g)for(let x=w;x<=e+.000001;x+=g){
   const box=[y,x,Math.min(85,y+g),Math.min(180,x+g)].map(v=>+v.toFixed(3)),k=box.join(',');
   const t=tiles.get(k)||{box,count:0};t.count++;tiles.set(k,t);
  }
 }
 return [...tiles.values()].sort((a,b)=>b.count-a.count).slice(0,24).map(t=>t.box);
}
const phoenixArea=[32.9,-113.2,34.15,-111.1];
const knownPark=(s)=>useful(s)&&!/^maricopa (county|trail)$/i.test(s);
async function cached(key,fn){
 const old=areaCache.get(key);if(old&&Date.now()-old.at<CACHE_MS)return old.promise;
 const promise=fn();areaCache.set(key,{at:Date.now(),promise});try{return await promise;}catch(e){areaCache.delete(key);throw e;}
}
async function readResponse(r,source){
 if(!r.ok)throw Error(source+' unavailable (HTTP '+r.status+').');
 const body=await r.text();if(body.length>12e6)throw Error(source+' returned too much map data.');
 try{return JSON.parse(body);}catch{
  if(/^\s*<\?xml|^\s*<osm(?:\s|>)/i.test(body))return {xml:body};
  throw Error(source+' returned a non-map response.');
 }
}
// Parse valid OSM XML in addition to JSON; reject XML/HTML service error documents.
export function decodeOSM(body,parser=globalThis.DOMParser){
 if(Array.isArray(body?.elements)&&!body.remark)return body.elements;
 if(body?.xml&&parser){
  const doc=new parser().parseFromString(body.xml,'application/xml');
  if(doc.querySelector('parsererror, remark, error')||doc.documentElement?.localName!=='osm')throw Error('OpenStreetMap service returned an incomplete response.');
  const tags=n=>Object.fromEntries([...n.querySelectorAll(':scope > tag')].map(t=>[t.getAttribute('k'),t.getAttribute('v')]));
  const point=n=>({lat:n.hasAttribute('lat')?Number(n.getAttribute('lat')):null,lon:n.hasAttribute('lon')?Number(n.getAttribute('lon')):null});
  return [...doc.documentElement.children].filter(n=>['node','way','relation'].includes(n.localName)).map(n=>{
   const e={type:n.localName,id:n.getAttribute('id'),tags:tags(n)};
   if(e.type==='node')Object.assign(e,point(n));
   if(e.type==='way')e.geometry=[...n.querySelectorAll(':scope > nd[lat][lon]')].map(point);
   if(e.type==='relation')e.members=[...n.querySelectorAll(':scope > member')].map(m=>({type:m.getAttribute('type'),role:m.getAttribute('role'),geometry:[...m.querySelectorAll(':scope > nd[lat][lon]')].map(point)}));
   return e;
  });
 }
 throw Error('OpenStreetMap returned no usable map data. Try again later.');
}
export async function fetchTrailWays(bounds,fetcher=fetch){
 if(!bounds)throw Error('GPS area unavailable or too large for automatic trail lookup.');
 // POST avoids query-string truncation/rewrites, and explicit JSON is requested.
 const b=bounds.join(','),query='[out:json][timeout:25];(way["highway"~"^(path|track|cycleway|bridleway|footway)$"]["name"]('+b+');way["highway"~"^(path|track|cycleway|bridleway|footway)$"]["official_name"]('+b+');way["highway"~"^(path|track|cycleway|bridleway|footway)$"]["alt_name"]('+b+');relation["route"~"^(mtb|bicycle|hiking)$"]["name"]('+b+');way["leisure"~"^(park|nature_reserve)$"]["name"]('+b+');way["boundary"="protected_area"]["name"]('+b+');relation["leisure"~"^(park|nature_reserve)$"]["name"]('+b+');relation["boundary"="protected_area"]["name"]('+b+');node["place"~"^(city|town|village|suburb|hamlet)$"]["name"]('+b+'););out geom;';
 let last;
 for(const endpoint of OSM){
  try{
   const res=await fetcher(endpoint,{method:'POST',body:new URLSearchParams({data:query}),headers:{Accept:'application/json, application/xml'},signal:AbortSignal.timeout(35000),credentials:'omit',referrerPolicy:'origin'});
   return decodeOSM(await readResponse(res,'OpenStreetMap'));
  }catch(e){last=e;}
 }
 throw last||Error('OpenStreetMap unavailable.');
}
// ArcGIS geographic query. For Arizona public data, request the coarse quarter-degree map tiles, never a recorded track.
export function regionalBounds(b){const g=.25;return [Math.floor(b[0]/g)*g,Math.floor(b[1]/g)*g,Math.ceil(b[2]/g)*g,Math.ceil(b[3]/g)*g];}
export async function fetchOfficialLayer(config,fetcher=fetch,region=null){
 const params={where:config.where||'1=1',outFields:config.fields.join(','),returnGeometry:'true',outSR:'4326',returnZ:'false',returnM:'false',geometryPrecision:'6',f:'json'};
 if(config.area)params.maxAllowableOffset='0.0003';
 if(region)Object.assign(params,{geometry:[region[1],region[0],region[3],region[2]].join(','),geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects'});
 const url=config.url+'/query?'+new URLSearchParams(params);
 const data=await readResponse(await fetcher(url,{signal:AbortSignal.timeout(25000),credentials:'omit',referrerPolicy:'no-referrer'}),config.label);
 if(!Array.isArray(data.features)||data.error||data.exceededTransferLimit)throw Error(config.label+' returned incomplete map data.');
 return decodeOfficial(data,config);
}
export function decodeOfficial(data,config){
 const trails=[],areas=[];
 for(const f of data.features||[]){
  const a=f.attributes||{},primary=cleanName(a[config.name]||a.NAME),name=useful(primary)?primary:cleanName(a[config.alt]),location=cleanName(a[config.park]||a.PROPERTY_NAME);
  const arr=f.geometry?.paths||f.geometry?.rings||[];
  if(config.area){
   const rings=arr.map(path=>path.map(x=>({lon:x[0],lat:x[1]})).filter(valid)).filter(a=>a.length>=4);
   if(knownPark(name)&&rings.length)areas.push({name:name+(config.state&&stateAbbr[a.STATE]?', '+stateAbbr[a.STATE]:''),rings,source:config.label,evenOdd:true});
   continue;
  }
  for(const path of arr){
   const geometry=path.map(x=>({lon:x[0],lat:x[1]})).filter(valid);
   if(geometry.length<2)continue;
   if(useful(name))trails.push({tags:{name},geometry,location:knownPark(location)?location:null,source:config.label,official:true});
  }
 }
 return {trails,areas,places:[],source:config.label};
}
const stateAbbr=Object.fromEntries('01 AL,02 AK,04 AZ,05 AR,06 CA,08 CO,09 CT,10 DE,11 DC,12 FL,13 GA,15 HI,16 ID,17 IL,18 IN,19 IA,20 KS,21 KY,22 LA,23 ME,24 MD,25 MA,26 MI,27 MN,28 MS,29 MO,30 MT,31 NE,32 NV,33 NH,34 NJ,35 NM,36 NY,37 NC,38 ND,39 OH,40 OK,41 OR,42 PA,44 RI,45 SC,46 SD,47 TN,48 TX,49 UT,50 VT,51 VA,53 WA,54 WV,55 WI,56 WY'.split(',').map(v=>v.split(' ')));
const censusLayers=[
 {url:CENSUS+'tigerWMS_Current/MapServer/28',label:'U.S. Census Bureau incorporated places',fields:['NAME','STATE'],name:'NAME',area:true,state:true},
 {url:CENSUS+'State_County/MapServer/1',label:'U.S. Census Bureau county boundaries',fields:['NAME','STATE'],name:'NAME',area:true,state:true}
];
const nationalLayers=[
 {url:USGS,label:'USGS National Map trails',fields:['name','namealternate'],name:'name',alt:'namealternate',where:"trailtype = 'Terra Trail' AND (name IS NOT NULL OR namealternate IS NOT NULL)"},
 {url:USFS,label:'USDA Forest Service trails',fields:['TRAIL_NAME'],name:'TRAIL_NAME',where:'TRAIL_NAME IS NOT NULL'},
 {url:NPS,label:'National Park Service public trails',fields:['TRLNAME','TRLALTNAME','UNITNAME'],name:'TRLNAME',alt:'TRLALTNAME',park:'UNITNAME',where:'TRLNAME IS NOT NULL OR TRLALTNAME IS NOT NULL'},
 {url:BLM,label:'BLM publicly managed trails',fields:['ROUTE_PRMRY_NM'],name:'ROUTE_PRMRY_NM',where:'ROUTE_PRMRY_NM IS NOT NULL'}
];
const layers=[
 {url:PEORIA,label:'County Trail System (City of Peoria GIS)',fields:['TrailName','ParkName'],name:'TrailName',park:'ParkName'},
 {url:COUNTY,label:'Maricopa County Parks trail GIS',fields:['TrailName','NAME','ParkName'],name:'TrailName',park:'ParkName'},
 {url:PHOENIX,label:'City of Phoenix Parks and Recreation GIS',fields:['TRAIL_NAME','PRESERVE_NAME','PROPERTY_NAME'],name:'TRAIL_NAME',park:'PRESERVE_NAME'},
 {url:PARKS,label:'Maricopa County park boundaries',fields:['ParkName'],name:'ParkName',area:true}
];
const normalize=s=>s.toLowerCase().replace(/\btrail\b/g,'').replace(/[^a-z0-9]/g,'');
function osmCatalog(elements){
 const trails=[],areas=[],places=[];
 for(const e of elements){
  const name=cleanName(e.tags?.name||e.tags?.official_name||e.tags?.alt_name?.split(';')[0]);if(!useful(name))continue;
  if(e.type==='node'&&e.tags?.place&&valid(e)){places.push({name,lat:e.lat,lon:e.lon,kind:e.tags.place,source:'OpenStreetMap'});continue;}
  const isArea=e.tags?.boundary==='protected_area'||['park','nature_reserve'].includes(e.tags?.leisure);
  if(isArea){
   let rings=e.type==='way'?[e.geometry]:(e.members||[]).filter(m=>m.role==='outer').map(m=>m.geometry);
   rings=rings.filter(a=>a?.length>=4&&valid(a[0])&&valid(a.at(-1))&&Math.hypot(a[0].lat-a.at(-1).lat,a[0].lon-a.at(-1).lon)<.00002);
   if(rings.length)areas.push({name,rings,source:'OpenStreetMap'});continue;
  }
  if(e.type==='way'&&e.geometry?.length>1)trails.push({...e,tags:{...e.tags,name},source:'OpenStreetMap'});
  if(e.type==='relation'&&e.tags?.route)for(const m of e.members||[])if(m.type==='way'&&m.geometry?.length>1)trails.push({tags:{name},geometry:m.geometry,source:'OpenStreetMap route relation',relation:true});
 }
 return {trails,areas,places,source:'OpenStreetMap'};
}
function inRing(p,ring){let c=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){
 const a=ring[i],b=ring[j];if((a.lat>p.lat)!==(b.lat>p.lat)&&p.lon<(b.lon-a.lon)*(p.lat-a.lat)/(b.lat-a.lat)+a.lon)c=!c;
 }return c;}
function locationMatch(r,catalog){
 const p=r.points.filter(valid),step=Math.max(1,Math.ceil(p.length/160)),sample=p.filter((_,i)=>i%step===0);if(sample.length<5)return null;
 const ranked=(catalog.areas||[]).map(a=>({name:a.name,share:sample.filter(x=>(a.evenOdd?a.rings.reduce((n,r)=>n+(inRing(x,r)?1:0),0)%2===1:a.rings.some(r=>inRing(x,r)))).length/sample.length,source:a.source})).sort((a,b)=>b.share-a.share);
 if(ranked[0]?.share>=.55&&(!ranked[1]||ranked[0].share-ranked[1].share>=.15||ranked[0].name===ranked[1].name))return {name:ranked[0].name,source:ranked[0].source,kind:'area'};
 const avg={lat:sample.reduce((n,p)=>n+p.lat,0)/sample.length,lon:sample.reduce((n,p)=>n+p.lon,0)/sample.length};
 const near=(catalog.places||[]).map(x=>({...x,km:111.195*Math.hypot(x.lat-avg.lat,(x.lon-avg.lon)*Math.cos(avg.lat*Math.PI/180))})).filter(x=>x.km<({city:7,town:5,suburb:3,village:3,hamlet:1.5}[x.kind]||0)).sort((a,b)=>a.km-b.km);
 return near.length?{name:'Near '+near[0].name,source:near[0].source,kind:'nearby locality'}:null;
}
export function matchTrailNames(r,ways){
 const bounds=trailBounds(r);if(!bounds)return {names:[],coverage:0,title:null,location:null};
 const lat0=(bounds[0]+bounds[2])/2,lon0=(bounds[1]+bounds[3])/2,m=111195,k=m*Math.cos(lat0*Math.PI/180);
 const project=p=>[(p.lon-lon0)*k,(p.lat-lat0)*m],cells=new Map(),cell=80;
 const key=(x,y)=>x+','+y;
 for(const way of ways){
  const name=cleanName(way.tags?.name);if(!useful(name)||!Array.isArray(way.geometry))continue;
  for(let i=1;i<way.geometry.length;i++){
   const a=way.geometry[i-1],b=way.geometry[i];if(!valid(a)||!valid(b))continue;
   // Skip geometry outside padded ride area before building the local grid.
   if(Math.max(a.lat,b.lat)<bounds[0]-.003||Math.min(a.lat,b.lat)>bounds[2]+.003||Math.max(a.lon,b.lon)<bounds[1]-.003||Math.min(a.lon,b.lon)>bounds[3]+.003)continue;
   const [ax,ay]=project(a),[bx,by]=project(b),dx=bx-ax,dy=by-ay,len=Math.hypot(dx,dy);if(len<1||len>5000)continue;
   const seg={name,norm:normalize(name)||name.toLowerCase(),ax,ay,dx,dy,len,location:way.location,source:way.source||'OpenStreetMap',relation:!!way.relation};
   for(let x=Math.floor((Math.min(ax,bx)-34)/cell);x<=Math.floor((Math.max(ax,bx)+34)/cell);x++)for(let y=Math.floor((Math.min(ay,by)-34)/cell);y<=Math.floor((Math.max(ay,by)+34)/cell);y++){
    const id=key(x,y);if(!cells.has(id))cells.set(id,[]);cells.get(id).push(seg);
   }
  }
 }
 let votes=new Map(),parks=new Map(),total=0,covered=0,prior=null,priorIdx=-1;const runs=[];
 for(let idx=0;idx<r.points.length;idx++){
  const x=r.points[idx];
  if(!valid(x)){prior=null;priorIdx=-1;continue;}if(!prior){prior=x;priorIdx=idx;continue;}
  const dd=x.d-prior.d,dt=x.t-prior.t;
  if(x.breakBefore||!ok(dd)||!ok(dt)||dt<=0||dt>30||dd<0||dd>150){prior=x;priorIdx=idx;continue;}if(dd<18)continue;
  const [ax,ay]=project(prior),[bx,by]=project(x),dx=bx-ax,dy=by-ay,length=Math.hypot(dx,dy),start=priorIdx;prior=x;priorIdx=idx;
  if(length<8||length>150)continue;
  const px=(ax+bx)/2,py=(ay+by)/2;total+=dd;
  const candidates=cells.get(key(Math.floor(px/cell),Math.floor(py/cell)))||[],near=new Map();
  for(const s of candidates){
   if(Math.abs((dx*s.dx+dy*s.dy)/(length*s.len))<.65)continue;
   const f=Math.max(0,Math.min(1,((px-s.ax)*s.dx+(py-s.ay)*s.dy)/(s.len*s.len)));
   const d=Math.hypot(px-s.ax-f*s.dx,py-s.ay-f*s.dy);
   if(d<=32){const score=d+(s.relation?8:0);if(score<(near.get(s.norm)?.score??Infinity))near.set(s.norm,{...s,d,score});}
  }
  const scored=[...near.values()].sort((a,b)=>a.score-b.score);
  if(!scored.length||(scored.length>1&&scored[1].score-scored[0].score<6))continue;
  const s=scored[0];covered+=dd;const previous=runs.at(-1);
  if(previous?.key===s.norm&&previous.end===start)previous.end=idx;
  else runs.push({start,end:idx,key:s.norm});
  const v=votes.get(s.norm)||{key:s.norm,name:s.name,metres:0,source:s.source,park:s.location};v.metres+=dd;votes.set(s.norm,v);
  if(s.location)parks.set(s.location,(parks.get(s.location)||0)+dd);
 }
 const rideDistance=Math.max(total,r.points.at(-1)?.d||0),names=[...votes.values()].filter(x=>x.metres>=70).sort((a,b)=>b.metres-a.metres).slice(0,20).map(x=>({...x,share:x.metres/Math.max(1,rideDistance)}));
 const namesKeys=new Set(names.map(x=>x.key)),segments=runs.filter(x=>namesKeys.has(x.key));
 const coverage=rideDistance?names.reduce((n,x)=>n+x.metres,0)/rideDistance:0;
 const selected=names.filter(x=>x.metres>=300&&x.share>=.08).slice(0,3);
 const rankedParks=[...parks].sort((a,b)=>b[1]-a[1]),park=rankedParks[0];
 const location=park&&park[1]/Math.max(1,rideDistance)>=.3&&(!rankedParks[1]||(park[1]-rankedParks[1][1])/rideDistance>=.12)?park[0]:null;
 const selectedCoverage=selected.reduce((s,x)=>s+x.share,0);
 const title=coverage>=.30&&selectedCoverage>=.28?cleanName((location?location+' — ':'')+selected.map(x=>x.name).join(' + '),160):null;
 return {names,segments,coverage,title,location,source:names[0]?.source||'OpenStreetMap',checked:Date.now(),version:NAMING_VERSION};
}
export function fuseMatches(r,candidates){
 const ordered=candidates.filter(x=>x?.names?.length&&x?.segments?.length).sort((a,b)=>b.coverage-a.coverage);
 if(!ordered.length)return null;
 const edges=new Array(r.points.length).fill(null),meta=new Map();
 for(const m of ordered){
  const lookup=new Map(m.names.map(n=>[n.key,n]));
  for(const seg of m.segments){
   const n=lookup.get(seg.key);if(!n)continue;
   if(!meta.has(n.key))meta.set(n.key,n);
   for(let j=seg.start+1;j<=seg.end&&j<edges.length;j++)if(!edges[j])edges[j]=n.key;
  }
 }
 const amounts=new Map(),segments=[];
 for(let j=1;j<edges.length;j++){
  const key=edges[j];if(!key)continue;
  const d=r.points[j].d-r.points[j-1].d;if(!Number.isFinite(d)||d<0)continue;
  amounts.set(key,(amounts.get(key)||0)+d);
  if(segments.at(-1)?.key===key&&segments.at(-1).end===j-1)segments.at(-1).end=j;
  else segments.push({key,start:j-1,end:j});
 }
 const distance=Math.max(1,r.points.at(-1).d),names=[...amounts].filter(([,m])=>m>=70).sort((a,b)=>b[1]-a[1]).slice(0,20).map(([key,metres])=>({...meta.get(key),metres,share:metres/distance}));
 const validKeys=new Set(names.map(n=>n.key)),coverage=names.reduce((n,x)=>n+x.share,0),selected=names.filter(n=>n.metres>=300&&n.share>=.08).slice(0,3);
 const location=ordered.find(x=>x.location)?.location||null;
 const title=coverage>=.30&&selected.reduce((n,x)=>n+x.share,0)>=.28?cleanName((location?location+' — ':'')+selected.map(n=>n.name).join(' + ')):null;
 return {...ordered[0],names,segments:segments.filter(x=>validKeys.has(x.key)),coverage,title,location,source:names[0]?.source||null,checked:Date.now(),version:NAMING_VERSION};
}
export async function identifyRide(r,fetcher=fetch,notify=()=>{}){
 const bounds=trailBounds(r);if(!bounds)throw Error('Not enough GPS for automatic trail lookup.');
 const areas=lookupAreas(r,bounds);
 let best=null,place=null,success=0,errors=[],combined=[],candidates=[];
 const absorb=cat=>{
  const candidate=matchTrailNames(r,cat.trails);if(candidate.names.length)candidates.push(candidate);
  if(candidate.names.length&&(!best||candidate.coverage>best.coverage+.03))best=candidate;
  combined.push(...cat.trails);
  const loc=locationMatch(r,cat);
  if(loc&&(!place||place.kind==='nearby locality'&&loc.kind==='area'))place=loc;
 };
 async function loadLayer(config,boxes,regional=false){
  const catalog={trails:[],areas:[],places:[]},seen=new Set();
  for(const b of boxes){
   const region=regional?regionalBounds(b):b,key='arcgis:'+config.url+':'+region.join(',');
   if(seen.has(key))continue;seen.add(key);
   try{
    const cat=await cached(key,()=>fetchOfficialLayer(config,fetcher,region));success++;
    catalog.trails.push(...cat.trails);catalog.areas.push(...cat.areas);
   }catch(e){errors.push(config.label+' unavailable');}
  }
  absorb(catalog);
 }
 const local=areas.filter(b=>sameArea(b,phoenixArea));
 if(local.length){
  notify('Checking official Arizona trail maps…');
  for(const config of layers){
   await loadLayer(config,local,true);
   if(best?.coverage>=.94&&best.title&&best.location)break;
  }
 }
 if(!best||best.coverage<.94||!best.title){
  notify('Checking USGS nationwide trail maps…');
  await loadLayer(nationalLayers[0],areas);
 }
 if(!best||best.coverage<.92||!best.title){
  notify('Checking USDA Forest Service trails…');
  await loadLayer(nationalLayers[1],areas);
 }
 if(!best||best.coverage<.92){
  notify('Checking National Park Service and BLM trail maps…');
  await Promise.all([loadLayer(nationalLayers[2],areas),loadLayer(nationalLayers[3],areas)]);
 }
 // Even a good official trail match can lack a place name. OSM contributes
 // independent named trail paths, park boundaries and nearby towns nationwide.
 if(!best||best.coverage<.94||!best.title||(!best.location&&!place)){
  notify('Checking OpenStreetMap trails and locations…');
  const catalog={trails:[],areas:[],places:[]};
  for(const b of areas){
   try{
    const cat=await cached('osm:'+b.join(','),async()=>osmCatalog(await fetchTrailWays(b,fetcher)));success++;
    catalog.trails.push(...cat.trails);catalog.areas.push(...cat.areas);catalog.places.push(...cat.places);
   }catch(e){errors.push(e.message);}
  }
  absorb(catalog);
 }
 // Named county/city boundaries provide a location fallback, even without
 // a mapped trail or an available OpenStreetMap server. Not a trail match.
 if(!best?.location&&!place){
  notify('Checking U.S. Census place boundaries…');
  for(const config of censusLayers){
   await loadLayer(config,areas);
   if(place)break;
  }
 }
 // Independent sources may cover different parts of the same route. Match the
 // union only if it improves coverage, while still rejecting ambiguous paths.
 if(combined.length&&(!best||best.coverage<.85)){
  const merged=matchTrailNames(r,combined);
  if(merged.names.length&&(!best||merged.coverage>best.coverage+.05))best=merged;
 }
 const fused=fuseMatches(r,candidates);
 if(fused&&(!best||fused.coverage>best.coverage+.015))best=fused;
 if(!success)throw Error('No map service responded. Your original Garmin or date title is retained; try again later.');
 best??={names:[],segments:[],coverage:0,title:null,location:null,source:null,version:NAMING_VERSION,checked:Date.now()};
 if(!best.location&&place){best.location=place.name;best.locationSource=place.source;best.locationKind=place.kind;}
 if(best.location&&best.title&&!best.title.startsWith(best.location))best.title=cleanName(best.location+' — '+best.title);
 if(best.location&&!best.locationSource)best.locationSource=best.source;
 best.retryable=errors.length>0&&best.coverage<.90;best.partial=best.retryable||areas.length>=24;
 best.warning=best.partial?'Some map coverage may be incomplete; retry to improve detection.':'';
 return best;
}

// Assign route colors only to accepted geometry matches. Keys are normalized
// trail names; deterministic colors, unique within a ride (up to 20 trails).
export const UNMATCHED_COLOR='#87978f';
const palette=['#baf86b','#53cbff','#f8ae56','#dd8aff','#ff718c','#4be0c0','#ffe15b','#8eabff','#fa8dd9','#f18453','#48b6a0','#b1a5fa','#85d46c','#e7bd83','#ef7274','#6fd3ff','#c0dc39','#f3b1ff','#70df93','#ffd38f'];
function colorHash(s){let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return h>>>0;}
export function routeColors(r){
 const match=r.trailMatch,colors=new Map(),legend=[],used=new Set(),edges=new Uint8Array(r.points.length);
 if(![4,NAMING_VERSION].includes(match?.version)||!Array.isArray(match.segments))return {edges,legend,colors,coverage:0};
 const names=(match.names||[]).filter(x=>x.key&&useful(x.name)).slice(0,palette.length).sort((a,b)=>a.key.localeCompare(b.key));
 for(const n of names){
  let i=colorHash(n.key)%palette.length;while(used.has(i))i=(i+1)%palette.length;used.add(i);
  const entry={...n,color:palette[i],code:i+1};colors.set(n.key,entry);legend.push(entry);
 }
 for(const seg of match.segments){
  const entry=colors.get(seg.key);if(!entry||!Number.isInteger(seg.start)||!Number.isInteger(seg.end)||seg.start<0||seg.end>=edges.length||seg.start>=seg.end)continue;
  edges.fill(entry.code,seg.start+1,seg.end+1);
 }
 legend.sort((a,b)=>b.metres-a.metres);
 return {edges,legend,colors,coverage:match.coverage||0};
}
export function colorForEdge(data,index,demo=false){return palette[data.edges[index]-1]||(demo?'#baf86b':UNMATCHED_COLOR);}
export function nameForEdge(data,index){return data.legend.find(x=>x.code===data.edges[index])?.name||'Unidentified section';}
// Efficiently group consecutive segments of the same color into single strokes.
export function strokeRoute(ctx,points,project,data,{end=points.length-1,partial=null,width=4,demo=false,outline=true,alpha=1}={}){
 if(points.length<2)return;
 ctx.save();ctx.globalAlpha=alpha;ctx.lineCap='round';ctx.lineJoin='round';
 const walk=(colored)=>{
  let active=null;
  const flush=()=>{if(active!==null)ctx.stroke();active=null;};
  const line=(a,b,color)=>{
   if(color!==active){flush();ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=colored?width:width+4;ctx.moveTo(...project(a));active=color;}
   ctx.lineTo(...project(b));
  };
  for(let i=1;i<=Math.min(end,points.length-1);i++){
   const a=points[i-1],b=points[i];if(b.breakBefore||b.recordIndex!==a.recordIndex+1||b.t-a.t>30||b.t<a.t){flush();continue;}
   line(a,b,colored?colorForEdge(data,b.recordIndex,demo):'#102019');
  }
  if(partial&&end<points.length-1&&!points[end+1].breakBefore&&points[end+1].recordIndex===points[end].recordIndex+1&&points[end+1].t-points[end].t<=30){
   line(points[end],partial,colored?colorForEdge(data,points[end+1].recordIndex,demo):'#102019');
  }
  flush();
 };
 if(outline)walk(false);walk(true);ctx.restore();
}
