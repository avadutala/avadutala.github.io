// Public bare-earth tiles, not a trail-grade or safety service.
// https://registry.opendata.aws/terrain-tiles/
// US 3DEP terrain data courtesy of USGS; Terrarium format by Mapzen.
// Only coarse XYZ tile numbers leave the phone. No GPS fixes or ride data.
const Z=15,N=2**Z,SIZE=256,BASE='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
const ok=Number.isFinite;
function supported(p){return p&&ok(p.lat)&&ok(p.lon)&&p.lat>=24.5&&p.lat<=49.5&&p.lon>=-125&&p.lon<=-66;}
export function tilePosition(p){if(!supported(p))return null;const r=p.lat*Math.PI/180;return {x:(p.lon+180)/360*N,y:(1-Math.asinh(Math.tan(r))/Math.PI)/2*N};}
export function terrarium(r,g,b){return r*256+g+b/256-32768;}
async function decode(blob){
 let bitmap,url;
 try{
  if(typeof createImageBitmap==='function')try{bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none'});}catch{}
  if(!bitmap){url=URL.createObjectURL(blob);bitmap=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=reject;img.src=url;});}
  if(bitmap.width!==SIZE||bitmap.height!==SIZE)throw Error('Unexpected terrain tile size.');
  const c=document.createElement('canvas');c.width=SIZE;c.height=SIZE;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0);
  const pixels=ctx.getImageData(0,0,SIZE,SIZE).data,values=new Float32Array(SIZE*SIZE);
  for(let i=0;i<values.length;i++){const j=i*4;values[i]=pixels[j+3]===255?terrarium(pixels[j],pixels[j+1],pixels[j+2]):NaN;}
  return values;
 }finally{bitmap?.close?.();if(url)URL.revokeObjectURL(url);}
}
export class ElevationTiles{
 constructor({fetcher=globalThis.fetch,decoder=decode,allowed=()=>true}={}){this.fetcher=fetcher;this.decoder=decoder;this.allowed=allowed;this.tiles=new Map();this.jobs=new Map();this.failures=new Map();this.dead=false;}
 observe(p){
  if(this.dead||!this.allowed()||globalThis.navigator?.onLine===false)return;
  const pos=tilePosition(p);if(!pos||!ok(p.accuracy)||p.accuracy>20)return;
  // Prefetch adjacent tiles only near their edges (~250m at mid-latitudes).
  const a=Math.floor(pos.x),b=Math.floor(pos.y),fx=pos.x-a,fy=pos.y-b;
  const xs=[a,...(fx<.3?[a-1]:fx>.7?[a+1]:[])],ys=[b,...(fy<.3?[b-1]:fy>.7?[b+1]:[])];
  for(const x of xs)for(const y of ys){const key=x+'/'+y;if(this.tiles.has(key)||this.jobs.has(key)||(this.failures.get(key)||0)>Date.now()||this.jobs.size>=4)continue;void this.load(x,y,key);}
 }
 async load(x,y,key){
  const controller=new AbortController();this.jobs.set(key,controller);const timeout=setTimeout(()=>controller.abort(),12000);
  try{
   const res=await this.fetcher(BASE+Z+'/'+x+'/'+y+'.png',{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
   if(!res.ok)throw Error('Elevation unavailable.');
   const values=await this.decoder(await res.blob());
   if(this.dead||controller.signal.aborted||!this.allowed()||!(values instanceof Float32Array)||values.length!==SIZE*SIZE)return;
   this.tiles.set(key,values);while(this.tiles.size>24)this.tiles.delete(this.tiles.keys().next().value);
  }catch{if(!this.dead){this.failures.set(key,Date.now()+120000);while(this.failures.size>64)this.failures.delete(this.failures.keys().next().value);}}finally{clearTimeout(timeout);this.jobs.delete(key);}
 }
 sample(p){
  if(this.dead||!this.allowed())return null;const pos=tilePosition(p);if(!pos)return null;
  // Bilinear interpolation between pixel centres, across tiles if necessary.
  const px=pos.x*SIZE-.5,py=pos.y*SIZE-.5,x=Math.floor(px),y=Math.floor(py),u=px-x,v=py-y;
  const read=(i,j)=>{const a=Math.floor(i/SIZE),b=Math.floor(j/SIZE),tile=this.tiles.get(a+'/'+b);return tile?.[(j-b*SIZE)*SIZE+i-a*SIZE];};
  const h=[read(x,y),read(x+1,y),read(x,y+1),read(x+1,y+1)];
  if(!h.every(z=>ok(z)&&z>-500&&z<6000))return null;
  return (h[0]*(1-u)+h[1]*u)*(1-v)+(h[2]*(1-u)+h[3]*u)*v;
 }
 stop(){this.dead=true;for(const c of this.jobs.values())c.abort();this.jobs.clear();this.tiles.clear();}
}
