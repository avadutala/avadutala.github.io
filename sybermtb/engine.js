import {auditFIT} from './sensors.js?v=080';
// Brand-independent ride model. All quantities use SI; presentation converts units.
const FIT_EPOCH = 631065600;
const finite = x => typeof x === 'number' && Number.isFinite(x);
const rad = x => x*Math.PI/180;
const avg = a => a.length ? a.reduce((x,y)=>x+y,0)/a.length : null;
const crc16 = bytes => {let c=0; for(const b of bytes){c^=b;for(let j=0;j<8;j++)c=(c&1)?(c>>>1)^0xa001:c>>>1;}return c;};
export function distance(a,b){if(![a.lat,a.lon,b.lat,b.lon].every(finite))return null;let t=Math.sin(rad(b.lat-a.lat)/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(rad(b.lon-a.lon)/2)**2; return 6371000*2*Math.asin(Math.sqrt(Math.min(1,t)));}
function number(dv,offset,size,type,le){let kind=type&31,x;try{
 switch(kind){case 0:case 2:case 10:case 13:if(size!==1)return null;x=dv.getUint8(offset);return x===(kind===10?0:255)?null:x;
 case 1:if(size!==1)return null;x=dv.getInt8(offset);return x===127?null:x;
 case 3:if(size!==2)return null;x=dv.getInt16(offset,le);return x===32767?null:x;
 case 4:case 11:if(size!==2)return null;x=dv.getUint16(offset,le);return x===(kind===11?0:65535)?null:x;
 case 5:if(size!==4)return null;x=dv.getInt32(offset,le);return x===2147483647?null:x;
 case 6:case 12:if(size!==4)return null;x=dv.getUint32(offset,le);return x===(kind===12?0:4294967295)?null:x;
 case 8:if(size!==4)return null;x=dv.getFloat32(offset,le);return finite(x)?x:null;
 case 9:if(size!==8)return null;x=dv.getFloat64(offset,le);return finite(x)?x:null;
 default:return null;}
}catch{return null;}}
export function classify(sport,sub){if((sport===2||sport===21)&&sub===47)return 'eMTB';if(sport===2&&[8,9].includes(sub))return 'MTB';if([2,21].includes(sport)&&[0,null,undefined,254].includes(sub))return 'Review';return 'Other';}
export function parseFIT(input,filename='Garmin activity.fit'){
 const b=input instanceof Uint8Array?input:new Uint8Array(input),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(b.length<14||![12,14].includes(b[0])||String.fromCharCode(...b.slice(8,12))!=='.FIT')throw Error('Not a supported FIT activity file.');
 const end=b[0]+v.getUint32(4,true); if(end+2>b.length)throw Error('Truncated FIT activity.');
 if(b[0]===14&&v.getUint16(12,true)!==0&&crc16(b.slice(0,12))!==v.getUint16(12,true))throw Error('FIT header checksum failed.');
 if(crc16(b.slice(0,end))!==v.getUint16(end,true))throw Error('FIT activity checksum failed.');
 let i=b[0],lastTime=null,defs={},p=[],sessions=[],fileType;
 const take=()=>{if(i>=end)throw Error('Unexpected end of FIT data.');return b[i++];};
 while(i<end){let h=take(),compressed=!!(h&128),local=compressed?(h>>5)&3:h&15;
  if(!compressed&&(h&64)){take();let arch=take();if(arch>1)throw Error('Unknown FIT byte order.');let le=arch===0;if(i+2>end)throw Error('Truncated definition.');let global=v.getUint16(i,le);i+=2;let count=take(),fields=[];for(let j=0;j<count;j++)fields.push({num:take(),size:take(),type:take()});let dev=[];if(h&32){let n=take();for(let j=0;j<n;j++){take();dev.push(take());take();}}defs[local]={global,le,fields,dev};continue;}
  const d=defs[local];if(!d)throw Error('FIT data without a message definition.');
  const f={};if(compressed){if(lastTime===null)throw Error('Missing FIT timestamp reference.');let off=h&31;let t=Math.floor(lastTime/32)*32+off;if(t<lastTime)t+=32;f[253]=lastTime=t;}
  for(const field of d.fields){if(compressed&&field.num===253&&field.size===4)continue; if(i+field.size>end)throw Error('Truncated FIT field.');f[field.num]=number(v,i,field.size,field.type,d.le);i+=field.size;}
  for(let n of d.dev){if(i+n>end)throw Error('Truncated FIT developer field.');i+=n;}
  if(f[253]!=null)lastTime=f[253];
  if(d.global===0)fileType=f[0];
  if(d.global===18)sessions.push({sport:f[5],subSport:f[6],start:f[2],elapsed:f[7]!=null?f[7]/1000:null,timer:f[8]!=null?f[8]/1000:null,dist:f[9]!=null?f[9]/100:null,ascent:f[22],avgHR:f[16],maxHR:f[17],avgSpeed:finite(f[124]??f[14])?(f[124]??f[14])/1000:null,maxSpeed:finite(f[125]??f[15])?(f[125]??f[15])/1000:null,grit:f[181],flow:f[187],jumps:f[183],descent:f[23],calories:f[11]});
  if(d.global===20&&finite(f[253])&&f[253]>=0x10000000){let a=f[78]??f[2],s=f[73]??f[6];let lat=finite(f[0])?f[0]*180/2147483648:null,lon=finite(f[1])?f[1]*180/2147483648:null;p.push({t:f[253]+FIT_EPOCH,lat:finite(lat)&&Math.abs(lat)<=90?lat:null,lon:lon,alt:finite(a)?a/5-500:null,speed:finite(s)?s/1000:null,dist:finite(f[5])?f[5]/100:null,hr:f[3]||null,cadence:f[4],power:f[7],temp:f[13],grit:f[114],flow:f[115]});}
 }
 if(fileType!=null&&fileType!==4)throw Error('This FIT file is not an activity.');
 if(sessions.length!==1)throw Error('A single-session FIT ride is needed; multisport or missing-session files are not supported yet.');
 if(p.length<2)throw Error('No usable time-series ride data found.');
 const s=sessions[0],type=classify(s.sport,s.subSport);
 p.sort((a,b)=>a.t-b.t);p=p.filter((x,i)=>i===0||x.t>p[i-1].t);if(p.length<2)throw Error('Not enough distinct timestamps.');
 return buildRide({id:'fit-'+p[0].t+'-'+p[p.length-1].t+'-'+Math.round(s.dist||0),name:filename.replace(/\.(fit|zip)$/i,'').replace(/[_-]/g,' '),source:'FIT import',kind:type,points:p,session:s,origin:'manual',sensorAudit:auditFIT(b)});
}
export function buildRide(r){
 const p=r.points;let cumulative=0;
 for(let i=0;i<p.length;i++){let x=p[i],prev=p[i-1],dt=prev?x.t-prev.t:0;let d=prev?(finite(x.dist)&&finite(prev.dist)&&x.dist>=prev.dist?x.dist-prev.dist:distance(prev,x)):0;if(x.breakBefore||!finite(d)||d<0||(dt>0&&d/dt>45))d=0;cumulative+=d;x.d=cumulative;if(!x.breakBefore&&!finite(x.speed)&&dt>0&&dt<=30)x.speed=d/dt;}
 return r;
}
// Avoid comparing incomplete recordings by default; never delete them.
export function shortRide(r){return (r.session?.elapsed??(r.points.at(-1).t-r.points[0].t))<120||(r.session?.dist??r.points.at(-1).d)<200;}
// Approximate route overlap: distance-spaced checkpoints, geographic proximity only.
// Not direction matching, and parallel nearby trails may match.
export function routeOverlap(a,b){
 const checkpoints=r=>{let out=[],last=-Infinity;for(const p of r.points){if(finite(p.lat)&&finite(p.lon)&&p.d-last>=50){out.push(p);last=p.d;}}return out;};
 const x=checkpoints(a),y=checkpoints(b);if(x.length<5||y.length<5)return null;
 const proportion=(p,q)=>100*p.filter(i=>q.some(j=>distance(i,j)<=65)).length/p.length;
 return {a:proportion(x,y),b:proportion(y,x)};
}

export function analyze(r){
 let p=r.points,s=r.session||{},modes={climb:0,descent:0,flat:0,stopped:0,unknown:0},gain=0,descent=0,ascentT=0,hrT=0,hrSum=0,climbHrT=0,climbHrSum=0,brakes=0,lastBrake=-Infinity,coasting=0,cadT=0,altT=0,signalT=0,downDistance=0,movingDistance=0;
 let elapsed=Math.max(0,p.at(-1).t-p[0].t),distanceM=s.dist??p.at(-1).d;
 // 50 m grade window suppresses small altitude fluctuations; no interpolation across long gaps.
 let j=0,k=0,q=0;const alts=p.map(x=>x.alt),smooth=p.map((x,i)=>{const v=alts.slice(Math.max(0,i-2),i+3).filter((a,j)=>finite(a)&&(x.segment==null||p[Math.max(0,i-2)+j].segment===x.segment));return v.length>=2?avg(v):x.alt;});
 for(let i=1;i<p.length;i++){
  let a=p[i-1],b=p[i],dt=b.t-a.t,dd=b.d-a.d;if(dt<=0)continue;
  if(b.breakBefore||dt>30){modes.unknown+=dt;b.mode="unknown";j=i;k=i;continue;} signalT+=dt;
  if(finite(b.hr)){hrT+=dt;hrSum+=b.hr*dt;}
  if(finite(b.cadence)){cadT+=dt;if(b.cadence===0&&b.speed>1)coasting+=dt;}
  if(finite(a.speed)&&finite(b.speed)&&a.speed>2&&b.speed-a.speed<(-1.25*dt)&&b.t-lastBrake>3){brakes++;lastBrake=b.t;}
  if(finite(smooth[i])&&finite(smooth[i-1])&&dd>0){altT+=dt;let h=smooth[i]-smooth[i-1];if(Math.abs(h)<15){if(h>0)gain+=h;else descent-=h;}}
  if((finite(b.speed)&&b.speed<0.5)||dd<0.3*dt){modes.stopped+=dt;b.mode='stopped';continue;}
  movingDistance+=dd;
  while(j<i-1&&b.d-p[j+1].d>=50)j++;
  while(k<i&&b.t-p[k].t>90)k++;
  q=Math.max(j,k);let gd=b.d-p[q].d,gh=finite(smooth[i])&&finite(smooth[q])?smooth[i]-smooth[q]:null;
  if(gd<20||!finite(gh)){modes.unknown+=dt;b.mode='unknown';continue;}
  const grade=100*gh/gd;let mode=grade>3?'climb':grade<-3?'descent':'flat';b.grade=grade;b.mode=mode;modes[mode]+=dt;
  if(mode==='climb'){ascentT+=dt;if(finite(b.hr)){climbHrT+=dt;climbHrSum+=b.hr*dt;}}
  if(mode==='descent')downDistance+=dd;
 }
 // Net elevation changes across sustained uphill sections, not a sum of all positive noise.
 let sections=[],start=null;
 function close(end){
  if(start===null)return;const a=p[start],b=p[end],rise=smooth[end]-smooth[start],length=b.d-a.d,seconds=b.t-a.t;
  if(finite(smooth[start])&&finite(smooth[end])&&length>=50&&rise>=3&&seconds>0)sections.push({distance:length,gain:rise,duration:seconds,grade:100*rise/length,start:a.d,end:b.d});
  start=null;
 }
 for(let i=1;i<p.length;i++){if(p[i].mode==='climb'){if(start===null)start=i-1;}else close(i-1);}close(p.length-1);
 const climbGain=sections.reduce((sum,x)=>sum+x.gain,0),climbSeconds=sections.reduce((sum,x)=>sum+x.duration,0);
 const incomplete=shortRide(r),vam=!incomplete&&climbSeconds?climbGain/climbSeconds*3600:null,climbHr=climbHrT>0?climbHrSum/climbHrT:null;
 const movement=signalT-modes.stopped;
 return {distance:distanceM,ascent:s.ascent??(altT>0?gain:null),ascentSource:s.ascent!=null?'Watch summary':'Smoothed altitude estimate',elapsed:s.elapsed??elapsed,timer:s.timer??null,moving:movement,avgSpeed:s.avgSpeed??(finite(s.timer)&&s.timer>0?distanceM/s.timer:elapsed>0?distanceM/elapsed:null),movingSpeed:!incomplete&&movement>0?movingDistance/movement:null,speedSource:s.avgSpeed!=null?'Watch summary':'Distance ÷ recorded time',incomplete,grit:s.grit??null,flow:s.flow??null,jumps:s.jumps??null,sections,climbGain,climbSeconds,avgHR:s.avgHR??(hrT?hrSum/hrT:null),maxHR:s.maxHR??(p.some(x=>finite(x.hr))?p.reduce((max,x)=>Math.max(max,x.hr??0),0):null),maxSpeed:s.maxSpeed??(p.some(x=>finite(x.speed))?p.reduce((max,x)=>Math.max(max,x.speed??0),0):null),modes,vam,climbHr,climbEfficiency:climbHr&&vam!=null?vam/climbHr:null,descSpeed:modes.descent>0?downDistance/modes.descent:null,brakes:signalT>0?brakes:null,coast:cadT>0?100*coasting/cadT:null,coverage:{gps:100*p.filter(x=>finite(x.lat)&&finite(x.lon)).length/p.length,hr:elapsed>0?100*hrT/elapsed:0,elev:100*p.filter(x=>finite(x.alt)).length/p.length,cadence:100*p.filter(x=>finite(x.cadence)).length/p.length,power:100*p.filter(x=>finite(x.power)).length/p.length,sampled:elapsed>0?100*signalT/elapsed:0},samples:p.length};
}
export async function extractFiles(bytes,name){
 let b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);if(!name.toLowerCase().endsWith('.zip'))return [{bytes:b,name}];
 let v=new DataView(b.buffer,b.byteOffset,b.byteLength),e=-1;for(let i=b.length-22;i>=Math.max(0,b.length-65557);i--)if(v.getUint32(i,true)===0x06054b50){e=i;break;}
 if(e<0)throw Error('Invalid ZIP archive.');let count=v.getUint16(e+10,true),pos=v.getUint32(e+16,true),out=[];if(count>1000)throw Error('ZIP has too many entries.');
 for(let i=0;i<count;i++){if(pos+46>b.length||v.getUint32(pos,true)!==0x02014b50)throw Error('Invalid ZIP directory.');let flags=v.getUint16(pos+8,true),method=v.getUint16(pos+10,true),len=v.getUint32(pos+20,true),unpack=v.getUint32(pos+24,true),nl=v.getUint16(pos+28,true),extra=v.getUint16(pos+30,true),comment=v.getUint16(pos+32,true),start=v.getUint32(pos+42,true);let entry=new TextDecoder().decode(b.slice(pos+46,pos+46+nl)).split('/').pop();pos+=46+nl+extra+comment;if(!entry.toLowerCase().endsWith('.fit'))continue;
 if(flags&1||unpack>50e6||len>50e6)throw Error('Encrypted or excessively large FIT export.');if(start+30>b.length||v.getUint32(start,true)!==0x04034b50)throw Error('Invalid ZIP file header.');let offset=start+30+v.getUint16(start+26,true)+v.getUint16(start+28,true);if(offset+len>b.length)throw Error('Truncated ZIP file.');
 let data=b.slice(offset,offset+len);if(method===8){try{const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));data=new Uint8Array(await new Response(stream).arrayBuffer());}catch{throw Error('Cannot decompress ZIP in this browser. Unzip it first, then import the FIT file.');}}else if(method!==0)throw Error('Unsupported ZIP compression.');
 if(data.length!==unpack)throw Error('ZIP entry size mismatch.');out.push({name:entry,bytes:data});}
 if(!out.length)throw Error('No FIT files found in ZIP.');return out;
}
export function demoRide(offset=0){
 const pts=[],t0=Date.UTC(2026,11,14-offset*7,16,0)/1000;let d=0;
 for(let i=0;i<=600;i++){const t=i/600,ang=t*2*Math.PI;let alt=425+500*Math.sin(Math.PI*t)**2+55*Math.sin(5*Math.PI*t)**2+15*Math.sin(15*Math.PI*t);let sp=4.8+1.4*Math.sin(t*27)-1.2*Math.sin(ang)+0.45*Math.cos(i);if(i>285&&i<310)sp=.15;sp*=1-offset*.045;d+=i?sp*10:0;pts.push({t:t0+i*10,lat:33.53+0.023*Math.sin(ang)+.005*Math.sin(3*ang),lon:-112.03+.044*(Math.cos(ang)-1)+.004*Math.cos(4*ang),alt,speed:sp,dist:d,hr:Math.round(139+19*Math.sin(ang)+7*Math.sin(t*21)+offset*2),cadence:null,power:null,temp:null});}
 return buildRide({id:'demo-'+offset,name:'Desert loop',kind:'MTB',source:'Synthetic example',origin:'demo',session:{dist:d,elapsed:6000,timer:6000,ascent:null},points:pts});
}
export const present = (n,dp=0)=>finite(n)?n.toLocaleString(undefined,{minimumFractionDigits:dp,maximumFractionDigits:dp}):'—';
