// SyberMTB Connect IQ v0.1.10 developer packet layout.
// Timestamp is the FIT record's timestamp, not the actual individual IMU timestamp.
const ok=Number.isFinite;
const names=['seq','endms','hz','na','ng','ax','ay','az','gx','gy','gz'];
const units=['packet','ms','Hz','samples','samples','mg','mg','mg','0.1 deg/s','0.1 deg/s','0.1 deg/s'];
export function decodeWatchPacket(fields,t){
 if(!ok(t)||!names.every((n,i)=>fields['syber_'+n]?.unit===units[i]))return null;
 const get=n=>fields['syber_'+n].values,scalar=n=>get(n)[0];
 const seq=scalar('seq'),endms=scalar('endms'),hz=scalar('hz'),na=scalar('na'),ng=scalar('ng');
 if(![seq,endms,hz,na,ng].every(Number.isInteger)||seq<1||endms<0||hz<1||hz>10||na<0||ng<0||na>hz||ng>hz)return null;
 const peak=(axes,n,scale)=>{
  const [x,y,z]=axes.map(get);let count=0,value=null;
  for(let i=0;i<n;i++){if(![x[i],y[i],z[i]].every(ok))continue;count++;const v=Math.hypot(x[i],y[i],z[i])/scale;value=Math.max(value??0,v);}
  return {count,value};
 };
 const a=peak(['ax','ay','az'],na,1000),g=peak(['gx','gy','gz'],ng,10);
 if(!a.count&&!g.count)return null;
 return {t,seq,endms,hz,accelCount:a.count,gyroCount:g.count,peakG:a.value,peakRotation:g.value};
}
export class WatchMotionSummary{
 constructor(){this.last=new Map();this.packets=[];this.accelSamples=0;this.gyroSamples=0;this.peakG=null;this.rotation=null;this.packetCount=0;this.lostPackets=0;this.rates=new Set();}
 observe(packet,source=0){
  if(!packet||packet.seq<=(this.last.get(source)||0))return;
  const previous=this.last.get(source);if(previous)this.lostPackets+=Math.max(0,packet.seq-previous-1);this.last.set(source,packet.seq);
  this.packetCount++;this.rates.add(packet.hz);this.accelSamples+=packet.accelCount;this.gyroSamples+=packet.gyroCount;
  if(ok(packet.peakG))this.peakG=Math.max(this.peakG??0,packet.peakG);
  if(ok(packet.peakRotation))this.rotation=Math.max(this.rotation??0,packet.peakRotation);
  if(this.packets.length<43200)this.packets.push(packet);
 }
 result(){return this.packetCount?{version:1,accelSamples:this.accelSamples,gyroSamples:this.gyroSamples,peakG:this.peakG,peakRotation:this.rotation,packetCount:this.packetCount,sequenceGaps:this.lostPackets,rates:[...this.rates].sort((a,b)=>a-b),packets:this.packets,timestampBasis:'FIT record timestamp; approximate packet time'}:null;}
}
