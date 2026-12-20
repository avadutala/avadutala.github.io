import {parseFIT,buildRide,distance} from './engine.js?v=100';
const MAX_ENTRY=64*1024*1024,MAX_DIRECTORY=64*1024*1024,MAX_ARCHIVE=2*1024*1024*1024;
const finite=Number.isFinite, decoder=new TextDecoder();
const normalized=s=>String(s??'').trim().toLowerCase();
const path=s=>String(s??'').replace(/\\/g,'/').replace(/^\.\//,'').replace(/^\/+/, '');
const supported=n=>/\.(fit|gpx|tcx)(\.gz)?$/i.test(n);
export function stravaKind(type){
 const s=normalized(type).replace(/[\s_-]/g,'');
 if(['mountainbikeride','mountainbike','mtb','downhill','enduro'].includes(s))return 'MTB';
 if(['emountainbikeride','emountainbike','emtb','electricmountainbike'].includes(s))return 'eMTB';
 if(['ride','cycling','biking','bike','ebikeride','ebike'].includes(s)||!s)return 'Review';
 return 'Other';
}
export function parseCSV(text){
 const rows=[];let row=[],field='',quoted=false;
 text=text.replace(/^\uFEFF/,'');
 for(let i=0;i<text.length;i++){
  const ch=text[i];if(quoted){if(ch==='"'){if(text[i+1]==='"'){field+='"';i++;}else quoted=false;}else field+=ch;}
  else if(ch==='"'&&!field)quoted=true;
  else if(ch===','){row.push(field);field='';}
  else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field='';}
  else field+=ch;
 }
 if(quoted)throw Error('Invalid quoted CSV field.');
 if(field||row.length){row.push(field);rows.push(row);}
 return rows;
}
export function stravaMetadata(csv){
 const rows=parseCSV(csv),header=rows.shift()?.map(normalized)||[],idx=header.indexOf('filename'),type=header.indexOf('activity type'),name=header.indexOf('activity name');
 if(idx<0||type<0)return new Map();
 const result=new Map();
 for(const row of rows){const p=path(row[idx]);if(p){result.set(p,{kind:stravaKind(row[type]),name:(row[name]||'').slice(0,160)});}}
 return result;
}
async function readBlob(b){return new Uint8Array(await b.arrayBuffer());}
async function decompress(data,format,limit=MAX_ENTRY){
 const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream(format)).getReader(),chunks=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>limit)throw Error('Expanded file exceeds size limit.');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
 const out=new Uint8Array(n);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.length;}return out;
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const b of bytes)crc=crcTable[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
export async function openZip(file){
 if(file.size>MAX_ARCHIVE)throw Error('ZIP exceeds 2 GB. Extract activities on your device and import smaller batches.');
 const offset=Math.max(0,file.size-65557),tail=await readBlob(file.slice(offset)),v=new DataView(tail.buffer);let e=-1;
 for(let i=tail.length-22;i>=0;i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===tail.length){e=i;break;}
 if(e<0)throw Error('Invalid ZIP directory.');
 if(v.getUint16(e+4,true)||v.getUint16(e+6,true))throw Error('Multi-part ZIP not supported.');
 const count=v.getUint16(e+10,true),size=v.getUint32(e+12,true),start=v.getUint32(e+16,true);
 if(count===65535||size===0xffffffff||start===0xffffffff||size>MAX_DIRECTORY||start+size>offset+e)throw Error('ZIP64 or oversized directory not supported; extract archives first.');
 const directory=await readBlob(file.slice(start,start+size)),dv=new DataView(directory.buffer),entries=[];let pos=0;
 for(let i=0;i<count;i++){
  if(pos+46>size||dv.getUint32(pos,true)!==0x02014b50)throw Error('Invalid ZIP directory entry.');
  const flags=dv.getUint16(pos+8,true),method=dv.getUint16(pos+10,true),crc=dv.getUint32(pos+16,true),compressed=dv.getUint32(pos+20,true),length=dv.getUint32(pos+24,true),nl=dv.getUint16(pos+28,true),xl=dv.getUint16(pos+30,true),cl=dv.getUint16(pos+32,true),at=dv.getUint32(pos+42,true);
  if(pos+46+nl+xl+cl>size)throw Error('Truncated ZIP directory.');
  const name=path(decoder.decode(directory.slice(pos+46,pos+46+nl)));pos+=46+nl+xl+cl;
  if(!supported(name)&&!/(^|\/)activities\.csv$/i.test(name))continue;
  entries.push({name,async read(){
   if(flags&1||compressed>MAX_ENTRY||length>MAX_ENTRY||at+30>start)throw Error('Encrypted or oversized activity entry.');
   const h=new DataView((await readBlob(file.slice(at,at+30))).buffer);
   if(h.getUint32(0,true)!==0x04034b50||h.getUint16(8,true)!==method)throw Error('Invalid ZIP file header.');
   const dataAt=at+30+h.getUint16(26,true)+h.getUint16(28,true);
   if(dataAt+compressed>start)throw Error('Truncated ZIP activity.');
   let data=await readBlob(file.slice(dataAt,dataAt+compressed));
   if(method===8)data=await decompress(data,'deflate-raw',Math.min(length,MAX_ENTRY));else if(method!==0)throw Error('Unsupported ZIP compression.');
   if(data.length!==length||crc32(data)!==crc)throw Error('ZIP activity failed integrity check.');return data;
  }});
 }
 return entries;
}
const elements=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name));
const direct=(node,name)=>Array.from(node?.children||[]).find(x=>x.localName===name);
const val=(node,name)=>direct(node,name)?.textContent?.trim()||'';
const num=x=>String(x??'').trim()!==''&&finite(Number(x))?Number(x):null;
const nestedNum=(node,name)=>num(elements(node,name)[0]?.textContent);
function parseXML(bytes){
 if(typeof DOMParser==='undefined')throw Error('GPS XML import requires a browser.');
 const xml=decoder.decode(bytes);if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Unsupported XML declarations.');
 const doc=new DOMParser().parseFromString(xml,'application/xml');if(elements(doc,'parsererror').length||doc.documentElement.localName==='parsererror')throw Error('Invalid GPS XML.');
 return doc;
}
function point(t,lat,lon,alt,speed,hr,cadence,power){
 if(!finite(t)||!finite(lat)||!finite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return null;
 return {t,lat,lon,alt,speed:finite(speed)&&speed>=0&&speed<=45?speed:null,hr:finite(hr)&&hr>0?hr:null,cadence:finite(cadence)&&cadence>=0?cadence:null,power:finite(power)&&power>=0?power:null,temp:null};
}
export function parseTrack(bytes,filename,meta=null){
 const doc=parseXML(bytes),root=doc.documentElement;let p=[],kind='Review',name='',segment=0,native=false,motion=null;
 const add=(raw)=>{let prev=p.at(-1);if(!raw||prev&&raw.t<=prev.t)return;if(!prev||prev.segment!==segment||raw.t-prev.t>30||distance(prev,raw)/(raw.t-prev.t)>45){raw.breakBefore=true;raw.dist=prev?.dist??0;if(prev&&prev.segment===segment)segment++;}else raw.dist=prev.dist+distance(prev,raw);raw.segment=segment;p.push(raw);};
 if(root.localName==='gpx'){
  const tracks=elements(root,'trk');if(tracks.length!==1)throw Error('One GPS track per activity is required.');
  const track=tracks[0];kind=stravaKind(val(track,'type'));name=val(track,'name');
  native=root.getAttribute('creator')==='SyberMTB Native';
  if(native){const raw=track.getElementsByTagNameNS('https://www.avadutala.com/sybermtb/native/1','motion')[0]?.textContent;
   if(raw&&raw.length<=6000000)try{const data=JSON.parse(raw);if(Array.isArray(data)&&data.length<=43200){const v=(x,a,b)=>finite(x)&&x>=a&&x<=b?x:null,buckets=[],seen=new Set();for(const q of data){if(!q||!Number.isInteger(q.t)||q.t<946684800||q.t>4102444800||seen.has(q.t))continue;seen.add(q.t);buckets.push({t:q.t,accelCount:v(q.accelCount,0,1000)||0,gyroCount:v(q.gyroCount,0,1000)||0,totalPeak:v(q.totalPeak,0,50),dynamicPeak:v(q.dynamicPeak,0,50),rotationPeak:v(q.rotationPeak,0,10000)});}motion={buckets:buckets.sort((a,b)=>a.t-b.t),checks:[]};}}catch{}
  }
  for(const seg of elements(track,'trkseg')){segment++;for(const x of elements(seg,'trkpt')){
   const q=point(Date.parse(val(x,'time'))/1000,num(x.getAttribute('lat')),num(x.getAttribute('lon')),num(val(x,'ele')),nestedNum(x,'speed'),nestedNum(x,'hr'),nestedNum(x,'cad'),nestedNum(x,'power'));
   if(native&&q){const accuracy=nestedNum(x,'accuracy');if(finite(accuracy)&&accuracy>=0&&accuracy<=30)q.accuracy=accuracy;}
   add(q);
  }}
 }else if(root.localName==='TrainingCenterDatabase'){
  const acts=elements(root,'Activity');if(acts.length!==1)throw Error('One TCX activity per file is required.');
  const act=acts[0];kind=stravaKind(act.getAttribute('Sport'));name=val(act,'Id');
  for(const track of elements(act,'Track')){segment++;for(const x of elements(track,'Trackpoint')){const pos=direct(x,'Position'),hr=direct(x,'HeartRateBpm');add(point(Date.parse(val(x,'Time'))/1000,num(val(pos,'LatitudeDegrees')),num(val(pos,'LongitudeDegrees')),num(val(x,'AltitudeMeters')),nestedNum(x,'Speed'),num(val(hr,'Value')),num(val(x,'Cadence')),nestedNum(x,'Watts')));}}
 }else throw Error('Unsupported GPS activity XML.');
 if(p.length<2)throw Error('Activity has fewer than two timed GPS points.');
 if(meta&&meta.kind!=='Review')kind=meta.kind;
 if(motion)motion.buckets=motion.buckets.filter(x=>x.t>=Math.floor(p[0].t)-1&&x.t<=Math.ceil(p.at(-1).t)+1);
 return buildRide({id:'gps-'+p[0].t+'-'+p.at(-1).t+'-'+Math.round(p.at(-1).dist),name:meta?.name||name||filename.replace(/\.(fit|gpx|tcx)(\.gz)?$/i,''),source:native?'SyberMTB Native GPS':'GPS file import',origin:native?'phone-recorded':'manual',...(motion?.buckets.length?{phoneMotion:motion}:{}),kind,session:{dist:p.at(-1).dist,elapsed:p.at(-1).t-p[0].t},points:p});
}
export async function parseActivity(bytes,name,meta=null,archive=false){
 if(/\.gz$/i.test(name)){bytes=await decompress(bytes,'gzip');name=name.slice(0,-3);}
 let r=/\.fit$/i.test(name)?parseFIT(bytes,name):parseTrack(bytes,name,meta);
 if(meta){if(meta.kind!=='Review')r.kind=meta.kind; if(meta.name){r.name=meta.name;r.manualName=meta.name;}}
 if(archive){r.source='Strava archive';r.origin='strava-file';}
 return r;
}
export async function* importEntries(file,options={}){
 if(!file.name.toLowerCase().endsWith('.zip')){
   if(!supported(file.name)||file.size>MAX_ENTRY)throw Error('Select a FIT, GPX, TCX, gzip activity or ZIP (activity limit 64 MB).');
   yield {name:file.name,bytes:await readBlob(file),meta:null,archive:false};return;
 }
 const entries=await openZip(file),csv=entries.find(e=>/(^|\/)activities\.csv$/i.test(e.name));
 let metadata=new Map();
 if(csv)metadata=stravaMetadata(decoder.decode(await csv.read()));
 const archive=!!csv||options.strava===true;
 let n=0;
 for(const entry of entries){
  if(!supported(entry.name))continue;
  // Files in official archives live beneath activities/. Ignore photos, routes, etc.
  if(archive&&csv&&!/(^|\/)activities\//i.test(entry.name))continue;
  let meta=metadata.get(entry.name)||metadata.get(entry.name.replace(/^.*?(?=activities\/)/i,''));
  // Archives may include original files with gzip suffixes that do not match CSV exactly.
  if(!meta)meta=metadata.get(entry.name.replace(/\.gz$/i,''))||metadata.get(entry.name+'.gz');
  n++;
  if(meta?.kind==='Other'){yield {name:entry.name,skip:true};continue;}
  try{yield {name:entry.name,bytes:await entry.read(),meta,archive};}catch(e){yield {name:entry.name,error:e.message};}
 }
 if(!n)throw Error('No supported activity files found in the archive.');
}
