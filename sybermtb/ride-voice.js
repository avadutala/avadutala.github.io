// Foreground voice cues and conservative, experimental motion checks. No emergency dispatch.
const ok=Number.isFinite,G=9.80665;
const PREF='syber-ride-voice-v1';
export function readVoicePrefs(storage=globalThis.localStorage){
 try{const o=JSON.parse(storage?.getItem(PREF)||'null')||{};return {voice:o.voice!==false,interval:[1,2,5].includes(o.interval)?o.interval:2,online:o.online===true,motion:o.motion===true,smart:o.smart!==false,elevation:o.elevation===true,level:['minimal','standard','detailed'].includes(o.level)?o.level:'standard',hydration:o.hydration===true};}
 catch{return {voice:true,interval:2,online:false,motion:false,smart:true,elevation:false,level:'standard',hydration:false};}
}
export function writeVoicePrefs(p,storage=globalThis.localStorage){try{storage?.setItem(PREF,JSON.stringify(p));}catch{}}
export function speedWords(speed,imperial=true){return ok(speed)&&speed>=0?Math.round(speed*(imperial?2.236936:3.6))+(imperial?' miles per hour':' kilometers per hour'):null;}
export function rideCue(speed,trail,imperial=true){
 const v=speedWords(speed,imperial);if(!v)return '';
 return trail&&speed>=.5?'Likely riding on '+trail+'. Speed '+v+'.':speed<.5?'Current speed '+v+'.':'Your current speed is '+v+'.';
}
export class SpeechCues{
 constructor({synth=globalThis.speechSynthesis,Utterance=globalThis.SpeechSynthesisUtterance,onStatus=()=>{}}={}){this.synth=synth;this.Utterance=Utterance;this.onStatus=onStatus;this.token=0;}
 supported(){return !!(this.synth&&this.Utterance);}
 voice(){const voices=this.synth?.getVoices?.()||[];return voices.find(v=>v.localService&&/^en[-_]/i.test(v.lang)&&v.default)||voices.find(v=>v.localService&&/^en[-_]/i.test(v.lang))||null;}
 speak(text,{priority=false}={}){
  if(!text)return false;
  if(!this.supported()){this.onStatus('Voice unavailable in this browser.');return false;}
  const voice=this.voice();
  if(!voice){this.onStatus('No on-device English voice available. Try Test voice after installing a phone voice.');return false;}
  if(this.synth.speaking&&!priority)return false;
  if(priority)this.synth.cancel();
  const n=++this.token,msg=new this.Utterance(text);msg.voice=voice;msg.lang=voice.lang;msg.rate=.94;
  msg.onerror=()=>{if(this.token===n)this.onStatus('Speech interrupted or unavailable. Try Test voice while stopped.');};
  msg.onend=()=>{if(this.token===n)this.onStatus('Voice ready');};
  try{this.synth.speak(msg);this.onStatus('Voice active');return true;}catch{this.onStatus('Speech unavailable');return false;}
 }
 cancel(){this.token++;try{this.synth?.cancel?.();}catch{}}
}
export class CueSchedule{
 constructor(minutes=2){this.every=minutes*60;this.last=-Infinity;this.trail=null;}
 next(point,match,imperial=true){
  const valid=point&&!point.breakBefore&&ok(point.speed)&&point.speed>=0&&point.accuracy<=25;
  if(!valid)return null;
  const name=match&&point.t>=match.t&&point.dist>=match.d&&point.t-match.t<=30&&point.dist-match.d<=70?match.name:null;
  const changed=name&&name!==this.trail&&point.t-this.last>=25;
  if(point.t-this.last<this.every&&!changed)return null;
  // Avoid repeating 0-mph messages indefinitely during breaks.
  if(point.speed<.5)return null;
  this.last=point.t;this.trail=name;
  return rideCue(point.speed,name,imperial);
 }
}
const magnitude=(obj,keys)=>obj&&keys.every(k=>ok(obj[k]))?Math.hypot(...keys.map(k=>obj[k])):null;
export function motionValues(event){
 const accel=magnitude(event.acceleration,['x','y','z']),withG=magnitude(event.accelerationIncludingGravity,['x','y','z']),gyro=magnitude(event.rotationRate,['alpha','beta','gamma']);
 return {dynamicG:accel===null?null:accel/G,totalG:withG===null?null:withG/G,rotation:gyro};
}
// Phone signal flags require concurrent dynamic acceleration and angular rotation,
// recent reliable movement, then sustained reliable GPS stop. These thresholds are
// unvalidated heuristics, not crash detection. Unknown data never count as evidence.
export class ImpactCheck{
 constructor(){this.reset();this.lastAlert=-Infinity;}
 reset(){this.gps=null;this.movingSince=null;this.highAccel=null;this.highGyro=null;this.pending=null;}
 motion(t,values){
  if(!ok(t))return;
  if(ok(values.dynamicG)&&values.dynamicG>=2.5)this.highAccel={t,value:values.dynamicG};
  if(ok(values.rotation)&&values.rotation>=160)this.highGyro={t,value:values.rotation};
  if(this.pending||t-this.lastAlert<60||!this.gps||!ok(this.gps.speed)||this.gps.speed<2||this.gps.accuracy>20||t-this.gps.t>5||t<this.gps.t-.5||this.movingSince===null||this.gps.t-this.movingSince<3)return;
  if(this.highAccel&&this.highGyro&&Math.abs(this.highAccel.t-this.highGyro.t)<=.5&&t-Math.min(this.highAccel.t,this.highGyro.t)<=.6)
   this.pending={t:Math.min(this.highAccel.t,this.highGyro.t),peakDynamicG:this.highAccel.value,peakRotation:this.highGyro.value,stopStart:null,stopD:null};
 }
 fix(p){
  if(!p||p.breakBefore||!ok(p.t)||!ok(p.speed)||!ok(p.dist)||!ok(p.accuracy)||p.accuracy>20||(this.gps&&p.t-this.gps.t>5)){this.reset();return null;}
  const prev=this.gps;this.gps=p;
  if(p.speed>=2){this.movingSince=this.movingSince??p.t;}else this.movingSince=null;
  const q=this.pending;if(!q)return null;
  const elapsed=p.t-q.t;if(elapsed<0)return null;
  if(elapsed>18){this.pending=null;return null;}
  if(p.speed>.65){q.stopStart=null;q.stopD=null;if(elapsed>6)this.pending=null;return null;}
  if(q.stopStart===null){q.stopStart=p.t;q.stopD=p.dist;}
  if(p.dist-q.stopD>5){this.pending=null;return null;}
  if(p.t-q.stopStart<6||!prev||p.t-prev.t>5)return null;
  this.lastAlert=p.t;this.pending=null;this.highAccel=this.highGyro=null;
  return {t:q.t,checkAt:p.t,peakDynamicG:q.peakDynamicG,peakRotation:q.peakRotation,status:'needs-check'};
 }
}
// Compact one-second maxima, not raw motion traces or a full-rate impact recorder.
export function addMotionSummary(draft,t,v){
 if(!ok(t)||![v.dynamicG,v.totalG,v.rotation].some(ok))return;
 const m=draft.phoneMotion??={version:1,buckets:[],checks:[]};
 const sec=Math.floor(t);let b=m.buckets.at(-1);
 if(!b||b.t!==sec){if(m.buckets.length>=43200)return;b={t:sec,accelCount:0,gyroCount:0,dynamicPeak:null,totalPeak:null,rotationPeak:null};m.buckets.push(b);}
 if(ok(v.dynamicG)){b.accelCount++;b.dynamicPeak=Math.max(b.dynamicPeak??0,v.dynamicG);}
 if(ok(v.totalG)){b.totalPeak=Math.max(b.totalPeak??0,v.totalG);if(!ok(v.dynamicG))b.accelCount++;}
 if(ok(v.rotation)){b.gyroCount++;b.rotationPeak=Math.max(b.rotationPeak??0,v.rotation);}
}
export function motionSummary(m){
 if(!m?.buckets?.length)return null;
 const peak=k=>m.buckets.reduce((a,b)=>ok(b[k])?Math.max(a??0,b[k]):a,null);
 return {seconds:m.buckets.length,accelSamples:m.buckets.reduce((a,b)=>a+b.accelCount,0),gyroSamples:m.buckets.reduce((a,b)=>a+b.gyroCount,0),dynamicPeak:peak('dynamicPeak'),totalPeak:peak('totalPeak'),rotationPeak:peak('rotationPeak'),checks:m.checks?.length||0};
}
