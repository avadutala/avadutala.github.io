import {RouteGuide,RideCoach} from './route-guide.js?v=110';
import {createDraft,resumeDraft,pauseDraft,addFix,draftStats,draftToRide,rideGPX,DraftStore} from './recording.js?v=100';
import {readVoicePrefs,writeVoicePrefs,SpeechCues,CueSchedule,ImpactCheck,motionValues,addMotionSummary} from './ride-voice.js?v=110';
import {SmartCueSchedule,liveTerrain} from './trail-cues.js?v=110';
import {LiveTrailTracker,savedTrailWays} from './live-trail.js?v=110';
export function downloadGPX(ride){
 const url=URL.createObjectURL(new Blob([rideGPX(ride)],{type:'application/gpx+xml'}));
 const a=document.createElement('a');a.href=url;a.download=(ride.name||'SyberMTB-ride').replace(/[^a-z0-9_-]+/gi,'-').slice(0,80)+'.gpx';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
const hms=s=>[Math.floor(s/3600),Math.floor(s/60)%60,Math.floor(s)%60].map(x=>String(x).padStart(2,'0')).join(':');
export function makeRecorder({root,fmt,onSave,isBusy,notify,getSavedRides=()=>[],getPlan=()=>null,imperial=()=>true}){
 let draft=null,ready=false,loading=false,saving=false,watch=null,wake=null,interval=null,lastWrite=0,lastFix=0,writeTail=Promise.resolve(),storeOK=true,status='GPS permission is requested when you start.',name='',kind='MTB',autoPause=true,wakeRequested=true;
 const store=new DraftStore(),$=id=>root.querySelector('#'+id),active=()=>!!draft&&!draft.paused;
 let voicePrefs=readVoicePrefs(),voiceStatus='Ready to test',motionStatus='Off',trailStatus='Not identified',trailTracker=null,cues=null,impact=null,motionListener=null,activeCheck=null,runToken=0,lastMotionAt=0,guide=null,coach=null,routeState=null,lastSpoken=-Infinity;
 const speech=new SpeechCues({onStatus:s=>{voiceStatus=s;renderAudioStatus();}});
 function renderAudioStatus(){
  const audio=$('voiceStatus'),motion=$('motionStatus'),trail=$('liveTrailName');
  if(audio)audio.textContent=voicePrefs.voice?voiceStatus:'Voice cues muted';
  if(motion)motion.textContent=motionStatus;
  if(trail)trail.textContent=trailStatus;
 }
 function updateVoicePrefs(){
  voicePrefs={voice:$('recordVoice')?.checked??voicePrefs.voice,interval:Number($('voiceInterval')?.value??voicePrefs.interval),online:$('liveTrailOnline')?.checked??voicePrefs.online,motion:$('motionCheck')?.checked??voicePrefs.motion,smart:$('smartVoice')?.checked??voicePrefs.smart,elevation:$('onlineElevation')?.checked??voicePrefs.elevation,level:$('voiceLevel')?.value||voicePrefs.level,hydration:$('hydrationVoice')?.checked??voicePrefs.hydration};
  writeVoicePrefs(voicePrefs);
 }
 function endLive(){
  runToken++;lastMotionAt=0;trailTracker?.stop();trailTracker=null;cues=null;impact=null;
  if(motionListener){window.removeEventListener('devicemotion',motionListener);motionListener=null;}
  speech.cancel();trailStatus='Not identified';motionStatus=voicePrefs.motion?'Paused':'Off';
 }
 function showCheck(check){
  activeCheck=check;
  const el=$('impactCheck');if(el){el.hidden=false;el.removeAttribute('hidden');}
  if(voicePrefs.voice)speech.speak('Possible impact detected. Did you fall? Are you okay?',{priority:true});
  notify('Possible impact and stop. Check your condition when safe.');
 }
 function acceptCheck(){
  if(!activeCheck)return;
  activeCheck.status='rider-dismissed';activeCheck.dismissedAt=Date.now()/1000;activeCheck=null;
  const el=$('impactCheck');if(el)el.hidden=true;
  void checkpoint(true);
 }
 function startLive(){
  const token=++runToken;guide=draft?.plannedRoute?new RouteGuide(draft.plannedRoute,draft.routeGuideSnapshot):null;routeState=null;coach=new RideCoach({level:voicePrefs.level,hydration:voicePrefs.hydration,imperial:imperial()});lastSpoken=-Infinity;cues=voicePrefs.smart?new SmartCueSchedule(voicePrefs.interval):new CueSchedule(voicePrefs.interval);impact=new ImpactCheck();
  trailTracker=new LiveTrailTracker({saved:savedTrailWays(getSavedRides()),online:voicePrefs.online,onlineElevation:voicePrefs.smart&&voicePrefs.elevation,allowed:()=>active()&&runToken===token&&voicePrefs.online,onChange:m=>{trailStatus=m?'Likely on '+m.name:'Trail not identified';renderAudioStatus();}});
  if(!voicePrefs.motion){motionStatus='Off';return;}
  // Called directly from the Start/Resume user gesture, before checkpointing.
  const Motion=globalThis.DeviceMotionEvent;
  if(!Motion){motionStatus='Motion sensors unavailable';return;}
  motionStatus='Requesting motion permission';
  let permission;
  try{permission=typeof Motion.requestPermission==='function'?Motion.requestPermission():Promise.resolve('granted');}
  catch{motionStatus='Motion permission unavailable';return;}
  Promise.resolve(permission).then(result=>{
   if(token!==runToken||!active())return;
   if(result!=='granted'){motionStatus='Motion permission denied';renderAudioStatus();return;}
   motionStatus='Waiting for motion samples';
   motionListener=e=>{
    if(!active()||token!==runToken)return;
    const v=motionValues(e),t=Date.now()/1000;
    if(![v.dynamicG,v.totalG,v.rotation].some(Number.isFinite))return;
    lastMotionAt=Date.now();addMotionSummary(draft,t,v);impact?.motion(t,v);
    if(motionStatus==='Waiting for motion samples'||motionStatus==='Waiting for fresh motion data'||motionStatus==='Acceleration / rotation incomplete'){
     motionStatus=Number.isFinite(v.dynamicG)&&Number.isFinite(v.rotation)?'Motion samples received':'Acceleration / rotation incomplete';renderAudioStatus();
    }
   };
   window.addEventListener('devicemotion',motionListener,{passive:true});renderAudioStatus();
  }).catch(()=>{if(token===runToken){motionStatus='Motion permission unavailable';renderAudioStatus();}});
 }
 function handleLive(point){
  trailTracker?.observe(draft.points);routeState=guide?.observe(point)??null;if(guide)draft.routeGuideSnapshot=guide.snapshot();
  if(point.breakBefore){impact?.reset();return;}
  const check=impact?.fix(point);
  if(check&&draft.phoneMotion){draft.phoneMotion.checks.push(check);showCheck(check);void checkpoint(true);return;}
  if(voicePrefs.voice&&!activeCheck&&!speech.synth?.speaking){
   const terrain=voicePrefs.smart?liveTerrain(draft.points):null,junction=voicePrefs.smart?trailTracker?.junction(draft.points):null;
   const forecast=voicePrefs.smart?trailTracker?.forecast(draft.points,junction):null;
   if(point.t-lastSpoken<8)return;
   const cue=cues?.next(point,trailTracker?.current,imperial(),{terrain,junction,forecast})||coach?.next({point,route:routeState,elapsed:(point.t-draft.points[0].t),gain:point.dist>=coach?.nextD?draftStats(draft).gain:null});
   if(cue){speech.speak(cue);lastSpoken=point.t;}
  }
 }
 function voiceSettings(running){
  return '<div class="card ride-audio"><div class="row wrap"><div><h2>Voice cues</h2><div class="small muted" id="voiceStatus"></div></div>'+ (running?'<button class="btn ghost" data-record="voiceMute">'+(voicePrefs.voice?'Mute':'Unmute')+'</button>':'<button class="btn ghost" data-record="voiceTest">Test voice</button>')+'</div>'+
  '<div class="live-trail"><small class="muted">Current trail</small><strong id="liveTrailName"></strong></div>'+
  (running?'':'<details class="fold audio-options"><summary>Voice &amp; motion preferences</summary><label class="check-line"><input id="recordVoice" type="checkbox" '+(voicePrefs.voice?'checked':'')+'> Spoken ride updates</label><label for="voiceLevel">Guidance detail</label><select id="voiceLevel"><option value="minimal" '+(voicePrefs.level==='minimal'?'selected':'')+'>Minimal</option><option value="standard" '+(voicePrefs.level==='standard'?'selected':'')+'>Standard</option><option value="detailed" '+(voicePrefs.level==='detailed'?'selected':'')+'>Detailed</option></select><label class="check-line"><input id="hydrationVoice" type="checkbox" '+(voicePrefs.hydration?'checked':'')+'> Optional water-break reminder every 30 minutes</label><label for="voiceInterval">Regular ride update every</label><select id="voiceInterval"><option value="1" '+(voicePrefs.interval===1?'selected':'')+'>1 minute</option><option value="2" '+(voicePrefs.interval===2?'selected':'')+'>2 minutes</option><option value="5" '+(voicePrefs.interval===5?'selected':'')+'>5 minutes</option></select><label class="check-line"><input id="smartVoice" type="checkbox" '+(voicePrefs.smart?'checked':'')+'> Smart cues: terrain ahead, trail changes &amp; junctions</label><label class="check-line"><input id="liveTrailOnline" type="checkbox" '+(voicePrefs.online?'checked':'')+'> Online trail names &amp; junctions (public maps)</label><label class="check-line"><input id="onlineElevation" type="checkbox" '+(voicePrefs.elevation?'checked':'')+'> Online terrain-ahead estimates (US)</label><p class="note">Terrain warnings look ahead using saved elevation profiles or optional public elevation tiles with online trail names enabled. Cue distances and sides are approximate; check trail signs. Online requests share coarse map areas, not the detailed ride. Terrain tiles: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">Mapzen / AWS Open Data</a>, US 3DEP data courtesy USGS. <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain credits</a>. <a href="./privacy.html">Privacy</a></p><label class="check-line"><input id="motionCheck" type="checkbox" '+(voicePrefs.motion?'checked':'')+'> Experimental impact check-in</label><p class="note">Optional phone acceleration and rotation summaries are stored locally. A possible impact followed by a stop may trigger a spoken question. Not crash detection or emergency assistance; it can miss falls or alert incorrectly.</p></details>')+
  '<p class="tiny muted" id="motionStatus"></p><p class="note">Keep this app visible and the screen awake. No voice recognition or emergency calls.</p></div>'+
  '<div class="card impact-check" id="impactCheck" '+(activeCheck?'':'hidden')+' role="status"><h2>Possible impact and stop</h2><p>Did you fall? Are you OK? Check yourself when it is safe to do so. This is an experimental alert and no assistance has been contacted.</p><button class="btn primary" data-record="impactOK">I’m OK · dismiss check</button></div>';
 }
 function setStatus(s){status=s;const n=$('recordStatus');if(n)n.textContent=(storeOK?'':'Draft storage unavailable — export before leaving. ')+s;}
 function checkpoint(force=false){
  if(!draft)return Promise.resolve();
  if(!force&&Date.now()-lastWrite<5000)return writeTail;
  lastWrite=Date.now();const snapshot=structuredClone(draft);
  writeTail=writeTail.catch(()=>{}).then(()=>store.put(snapshot)).then(()=>{storeOK=true;}).catch(()=>{storeOK=false;setStatus(status);});
  return writeTail;
 }
 async function load(){
  if(ready||loading)return;
  loading=true;
  try{draft=await store.get()||null;if(draft&&(draft.version!==1||!Array.isArray(draft.points)||!['MTB','eMTB'].includes(draft.kind)))throw Error('Invalid saved draft');
   if(draft){kind=draft.kind;autoPause=draft.autoPause!==false;pauseDraft(draft,draft.ended);activeCheck=draft.phoneMotion?.checks?.filter(x=>x.status==='needs-check').at(-1)||null;status='Recovered saved ride. Resume outdoors or save the available points.';}
  }catch{draft=null;storeOK=false;status='Local draft storage is unavailable. Enable browser storage to begin.';}
  ready=true;loading=false;
  if($('recordRoot'))mount();
 }
 async function acquireWake(){
  if(!wakeRequested||!active()||!navigator.wakeLock)return;
  try{const w=await navigator.wakeLock.request('screen');if(!active()){await w.release();return;}wake=w;w.addEventListener('release',()=>{wake=null;if(active())setStatus('Screen wake lock released; keep this screen visible to record.');});}catch{if(active())setStatus('Keep the screen awake manually; automatic wake lock unavailable.');}
 }
 function stopWatch(){
  endLive();
  if(watch!==null){navigator.geolocation.clearWatch(watch);watch=null;}
  if(interval!==null){clearInterval(interval);interval=null;}
  if(wake){const w=wake;wake=null;void w.release().catch(()=>{});}
 }
 function pause(reason='Ride paused. Resume when ready.'){
  if(!active())return;
  pauseDraft(draft);stopWatch();setStatus(reason);void checkpoint(true);if($('recordRoot'))mount();
 }
 async function start(){
  if(saving||loading||isBusy()||!ready)return;
  if(!navigator.geolocation){setStatus('Location is unavailable in this browser.');return;}
  if(document.visibilityState!=='visible'){setStatus('Open the recording screen before starting.');return;}
  kind=$('recordKind')?.value||kind;autoPause=$('recordAutoPause')?.checked??autoPause;wakeRequested=$('recordWake')?.checked??wakeRequested;
  if(!draft){if(!storeOK){setStatus('Enable local browser storage before recording.');return;}draft=createDraft(kind);draft.autoPause=autoPause;const plan=getPlan();if(plan)draft.plannedRoute=structuredClone(plan);}
  resumeDraft(draft);
  updateVoicePrefs();startLive();
  if(voicePrefs.voice)speech.speak('Voice cues enabled. Ride recording started.',{priority:true});
  await checkpoint(true);
  if(!active())return;
  if(!storeOK){pause('Cannot save a ride draft. Please enable browser storage.');return;}
  setStatus('Acquiring GPS… wait for an accurate fix.');
  try{watch=navigator.geolocation.watchPosition(pos=>{
   if(!active())return;
   const r=addFix(draft,pos);
   if(r.ok){lastFix=Date.now();handleLive(r.point);setStatus((autoPause&&r.point.speed!==null&&r.point.speed<0.5?'Stopped · moving timer paused':'GPS recording')+' · accuracy ±'+Math.round(r.point.accuracy)+' m');void checkpoint();update();}
   else if(r.reason==='Recording capacity reached')pause('Recording capacity reached. Save this ride.');
   else setStatus(r.reason);
  },err=>{if(err.code===1)pause('Location permission denied. Allow location in browser settings, then resume.');else setStatus('GPS unavailable; waiting for signal.');},{enableHighAccuracy:true,maximumAge:0,timeout:15000});}
  catch{pause('Unable to initialize location. Check browser permissions.');return;}
  lastFix=0;interval=setInterval(()=>{if(active()&&motionListener&&lastMotionAt&&Date.now()-lastMotionAt>5000){motionStatus='Waiting for fresh motion data';renderAudioStatus();}if(active()&&lastFix&&Date.now()-lastFix>30000)setStatus('GPS gap — distance across missing points will not be counted.');update();},1000);
  void acquireWake();mount();
 }
 async function finish(){
  if(!draft||saving||isBusy())return;
  name=$('recordName')?.value||name;
  if(active())pause('Recording finished. Saving your ride…');
  if(draft.points.length<2){setStatus('Need at least two GPS points. Resume recording or discard the draft.');return;}
  saving=true;mount();
  try{
   await checkpoint(true);
   const ride=draftToRide(draft,name);if(name.trim())ride.manualName=name.trim().slice(0,120);
   const ok=await onSave(ride);
   if(!ok){setStatus('Ride could not be saved to the library. Export GPX and keep the draft.');return;}
   try{await writeTail;await store.clear();}catch{notify('Ride saved; draft recovery may remain. Duplicate protection is enabled.');}
   draft=null;name='';activeCheck=null;status='Ride saved to your library.';notify('GPS ride saved.'); 
  }catch(e){setStatus(e.message);}
  finally{saving=false;if($('recordRoot'))mount();}
 }
 async function discard(){
  if(!draft||saving||!confirm('Discard this unfinished GPS recording? This does not affect saved rides.'))return;
  pause();saving=true;
  try{await writeTail;await store.clear();draft=null;name='';activeCheck=null;setStatus('Draft discarded.');}catch{setStatus('Could not remove the saved draft. Try again.');}
  finally{saving=false;mount();}
 }
 function exportDraft(){try{downloadGPX(draftToRide(draft,$('recordName')?.value||name));}catch(e){notify(e.message);}}
 function mount(){
  if(!ready){root.innerHTML='<section id="recordRoot" class="card"><h2>Ride recorder</h2><p class="note">Checking saved recording…</p></section>';void load();return;}
  const running=active(),has=!!draft,disabled=saving?'disabled':'';
  root.innerHTML='<div id="recordRoot" class="record-shell"><div class="row wrap"><div><p class="eyebrow">Phone GPS</p><h1>Record a ride</h1></div><span class="tag '+(running?'rec-live':'demo')+'">'+(running?'● RECORDING':has?'PAUSED':'GPS ready')+'</span></div><p class="sub">Record directly on this phone. No watch, Strava subscription or internet connection needed once the app is cached.</p><div class="card record-card"><div class="record-warning">Keep Syber Trails visible and the screen on. Recording pauses if the screen locks or you switch apps. Do not operate the phone while moving.</div><div class="record-time"><small class="muted">Elapsed time</small><div id="recElapsed" class="record-clock">00:00:00</div><div class="small muted">'+(autoPause?'Moving':'Active GPS time')+' <strong id="recMoving">00:00:00</strong></div></div><div class="record-metrics">'+[['recDist','Distance'],['recSpeed','Current speed'],['recAvg','Moving avg.'],['recGain','Estimated ascent'],['recPeak','Peak speed'],['recSamples','GPS points']].map(([id,label])=>'<div class="kpi"><small>'+label+'</small><div id="'+id+'" class="value">—</div></div>').join('')+'</div><div class="record-map"><canvas id="recMap" aria-label="Live GPS trace"></canvas><span class="tiny muted">Recorded GPS (green) / planned route (blue) · offline</span></div><p id="recordStatus" class="note" role="status"></p><div id="routeGuideStatus" class="small muted"></div>'+
   (!has?'<div class="record-config"><label for="recordKind">Bike type</label><select id="recordKind"><option value="MTB" '+(kind==='MTB'?'selected':'')+'>Mountain bike</option><option value="eMTB" '+(kind==='eMTB'?'selected':'')+'>Electric mountain bike</option></select><label class="check-line"><input id="recordWake" type="checkbox" '+(wakeRequested?'checked':'')+'> Keep screen awake when supported</label><label class="check-line"><input id="recordAutoPause" type="checkbox" '+(autoPause?'checked':'')+'> Auto-pause moving timer at stops (GPS estimate)</label></div>':!running?'<label class="record-name">Ride name (optional)<input id="recordName" maxlength="120" placeholder="My MTB ride"></label>':'')+
   '<div class="record-actions">'+(!has?'<button data-record="start" class="btn primary" '+disabled+'>● Start ride</button>':running?'<button data-record="pause" class="btn ghost" '+disabled+'>Ⅱ Pause</button><button data-record="finish" class="btn primary" '+disabled+'>■ Finish &amp; save</button>':'<button data-record="start" class="btn primary" '+disabled+'>▶ Resume</button><button data-record="finish" class="btn ghost" '+disabled+'>Save ride</button><button data-record="export" class="btn ghost" '+disabled+'>Export GPX</button><button data-record="discard" class="btn ghost danger" '+disabled+'>Discard draft</button>')+'</div></div>'+voiceSettings(running)+'<div class="card"><h2>Phone recording</h2><p class="note">GPS-based distance, speed and elevation are estimates. Heart rate, power, cadence and Garmin dynamics require compatible sensor data. Missing fields stay unavailable. Ride drafts and finished rides remain on this device.</p></div></div>';
  if($('recordName'))$('recordName').value=name;
  if($('recordName'))$('recordName').addEventListener('input',e=>name=e.target.value);
  for(const id of ['recordVoice','voiceInterval','liveTrailOnline','motionCheck','smartVoice','onlineElevation','voiceLevel','hydrationVoice'])$(''+id)?.addEventListener('change',()=>{updateVoicePrefs();renderAudioStatus();});
  const check=$('impactCheck');if(check&&root.querySelector('.record-card'))root.querySelector('.record-card').before?.(check);
  renderAudioStatus();setStatus(status);update();
 }
 function update(){
  if(!$('recordRoot'))return;
  const s=draftStats(draft),f=fmt();
  const values={recElapsed:hms(s.elapsed),recMoving:hms(autoPause?s.moving:s.active??0),recDist:f.dist(s.distance),recSpeed:f.speed(s.speed),recAvg:f.speed(s.average),recGain:f.elev(s.gain),recPeak:f.speed(s.peak),recSamples:String(draft?.points.length||0)};
  for(const [id,v] of Object.entries(values)){const el=$(id);if(el)el.textContent=v;}
  const rg=$('routeGuideStatus'),plan=draft?.plannedRoute||(!draft?getPlan():null);
  if(rg)rg.textContent=plan?'Planned route: '+plan.name+(routeState?.status==='off-route'?' · Possible route deviation':Number.isFinite(routeState?.remaining)?' · '+f.dist(routeState.remaining)+' remaining':' · Waiting for route match'):'No route selected · ride freely or plan one in Explore.';
  draw();
 }
 function draw(){
  const el=$('recMap');if(!el)return;const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;
  const ratio=Math.min(2,window.devicePixelRatio||1);el.width=w*ratio;el.height=h*ratio;const c=el.getContext('2d');c.scale(ratio,ratio);c.fillStyle='#111c17';c.fillRect(0,0,w,h);c.strokeStyle='#23372d';c.lineWidth=1;
  for(let x=20;x<w;x+=32){c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke();}
  for(let y=20;y<h;y+=32){c.beginPath();c.moveTo(0,y);c.lineTo(w,y);c.stroke();}
  const p=draft?.points||[],plan=draft?.plannedRoute||(!draft?getPlan():null),planned=plan?.points||[];if(!p.length&&!planned.length){c.fillStyle='#9db0a5';c.textAlign='center';c.font='14px system-ui';c.fillText('Route appears after the first GPS fix',w/2,h/2);return;}
  const cos=Math.cos((p[0]||planned[0]).lat*Math.PI/180);let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
  const xy=p.map(a=>[a.lon*cos,-a.lat]),planXY=planned.map(a=>[a.lon*cos,-a.lat]);for(const [x,y] of [...xy,...planXY]){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
  const scale=Math.min((w-40)/Math.max(x1-x0,0.0001),(h-40)/Math.max(y1-y0,0.0001)),project=([x,y])=>[w/2+(x-(x0+x1)/2)*scale,h/2+(y-(y0+y1)/2)*scale];
  if(planXY.length>1){c.beginPath();c.strokeStyle='#6bb9ec';c.lineWidth=3;planXY.forEach((a,i)=>{const [x,y]=project(a);i?c.lineTo(x,y):c.moveTo(x,y);});c.stroke();}
  if(!xy.length)return;
  c.beginPath();c.lineWidth=3;c.lineCap='round';c.lineJoin='round';c.strokeStyle='#baf86b';
  xy.forEach((a,i)=>{const [x,y]=project(a);if(!i||p[i].breakBefore)c.moveTo(x,y);else c.lineTo(x,y);});c.stroke();
  const [x,y]=project(xy.at(-1));c.beginPath();c.arc(x,y,5,0,2*Math.PI);c.fillStyle='#baf86b';c.fill();
 }
 return {mount,active,pause,update,action:async action=>{if(action==='start')await start();else if(action==='pause')pause();else if(action==='finish')await finish();else if(action==='discard')await discard();else if(action==='export')exportDraft();else if(action==='voiceTest'){updateVoicePrefs();speech.speak('Syber Trails voice check. You are ready to ride.',{priority:true});}else if(action==='voiceMute'){voicePrefs.voice=!voicePrefs.voice;writeVoicePrefs(voicePrefs);if(!voicePrefs.voice)speech.cancel();else speech.speak('Voice cues enabled.',{priority:true});mount();}else if(action==='impactOK')acceptCheck();},exportGPX:downloadGPX};
}
