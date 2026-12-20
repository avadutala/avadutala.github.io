import {createDraft,resumeDraft,pauseDraft,addFix,draftStats,draftToRide,rideGPX,DraftStore} from './recording.js?v=095';
export function downloadGPX(ride){
 const url=URL.createObjectURL(new Blob([rideGPX(ride)],{type:'application/gpx+xml'}));
 const a=document.createElement('a');a.href=url;a.download=(ride.name||'SyberMTB-ride').replace(/[^a-z0-9_-]+/gi,'-').slice(0,80)+'.gpx';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
const hms=s=>[Math.floor(s/3600),Math.floor(s/60)%60,Math.floor(s)%60].map(x=>String(x).padStart(2,'0')).join(':');
export function makeRecorder({root,fmt,onSave,isBusy,notify}){
 let draft=null,ready=false,loading=false,saving=false,watch=null,wake=null,interval=null,lastWrite=0,lastFix=0,writeTail=Promise.resolve(),storeOK=true,status='GPS permission is requested when you start.',name='',kind='MTB',autoPause=true,wakeRequested=true;
 const store=new DraftStore(),$=id=>root.querySelector('#'+id),active=()=>!!draft&&!draft.paused;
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
   if(draft){kind=draft.kind;autoPause=draft.autoPause!==false;pauseDraft(draft,draft.ended);status='Recovered saved ride. Resume outdoors or save the available points.';}
  }catch{draft=null;storeOK=false;status='Local draft storage is unavailable. Enable browser storage to begin.';}
  ready=true;loading=false;
  if($('recordRoot'))mount();
 }
 async function acquireWake(){
  if(!wakeRequested||!active()||!navigator.wakeLock)return;
  try{const w=await navigator.wakeLock.request('screen');if(!active()){await w.release();return;}wake=w;w.addEventListener('release',()=>{wake=null;if(active())setStatus('Screen wake lock released; keep this screen visible to record.');});}catch{if(active())setStatus('Keep the screen awake manually; automatic wake lock unavailable.');}
 }
 function stopWatch(){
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
  if(!draft){if(!storeOK){setStatus('Enable local browser storage before recording.');return;}draft=createDraft(kind);draft.autoPause=autoPause;}
  resumeDraft(draft);
  await checkpoint(true);
  if(!active())return;
  if(!storeOK){pause('Cannot save a ride draft. Please enable browser storage.');return;}
  setStatus('Acquiring GPS… wait for an accurate fix.');
  try{watch=navigator.geolocation.watchPosition(pos=>{
   if(!active())return;
   const r=addFix(draft,pos);
   if(r.ok){lastFix=Date.now();setStatus((autoPause&&r.point.speed!==null&&r.point.speed<0.5?'Stopped · moving timer paused':'GPS recording')+' · accuracy ±'+Math.round(r.point.accuracy)+' m');void checkpoint();update();}
   else if(r.reason==='Recording capacity reached')pause('Recording capacity reached. Save this ride.');
   else setStatus(r.reason);
  },err=>{if(err.code===1)pause('Location permission denied. Allow location in browser settings, then resume.');else setStatus('GPS unavailable; waiting for signal.');},{enableHighAccuracy:true,maximumAge:0,timeout:15000});}
  catch{pause('Unable to initialize location. Check browser permissions.');return;}
  lastFix=0;interval=setInterval(()=>{if(active()&&lastFix&&Date.now()-lastFix>30000)setStatus('GPS gap — distance across missing points will not be counted.');update();},1000);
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
   draft=null;name='';status='Ride saved to your library.';notify('GPS ride saved.'); 
  }catch(e){setStatus(e.message);}
  finally{saving=false;if($('recordRoot'))mount();}
 }
 async function discard(){
  if(!draft||saving||!confirm('Discard this unfinished GPS recording? This does not affect saved rides.'))return;
  pause();saving=true;
  try{await writeTail;await store.clear();draft=null;name='';setStatus('Draft discarded.');}catch{setStatus('Could not remove the saved draft. Try again.');}
  finally{saving=false;mount();}
 }
 function exportDraft(){try{downloadGPX(draftToRide(draft,$('recordName')?.value||name));}catch(e){notify(e.message);}}
 function mount(){
  if(!ready){root.innerHTML='<section id="recordRoot" class="card"><h2>Ride recorder</h2><p class="note">Checking saved recording…</p></section>';void load();return;}
  const running=active(),has=!!draft,disabled=saving?'disabled':'';
  root.innerHTML='<div id="recordRoot" class="record-shell"><div class="row wrap"><div><p class="eyebrow">Phone GPS</p><h1>Record a ride</h1></div><span class="tag '+(running?'rec-live':'demo')+'">'+(running?'● RECORDING':has?'PAUSED':'GPS ready')+'</span></div><p class="sub">Record directly on this phone. No watch, Strava subscription or internet connection needed once the app is cached.</p><div class="card record-card"><div class="record-warning">Keep SyberMTB visible and the screen on. Recording pauses if the screen locks or you switch apps. Do not operate the phone while moving.</div><div class="record-time"><small class="muted">Elapsed time</small><div id="recElapsed" class="record-clock">00:00:00</div><div class="small muted">'+(autoPause?'Moving':'Active GPS time')+' <strong id="recMoving">00:00:00</strong></div></div><div class="record-metrics">'+[['recDist','Distance'],['recSpeed','Current speed'],['recAvg','Moving avg.'],['recGain','Estimated ascent'],['recPeak','Peak speed'],['recSamples','GPS points']].map(([id,label])=>'<div class="kpi"><small>'+label+'</small><div id="'+id+'" class="value">—</div></div>').join('')+'</div><div class="record-map"><canvas id="recMap" aria-label="Live GPS trace"></canvas><span class="tiny muted">Offline route trace · gaps are not joined</span></div><p id="recordStatus" class="note" role="status"></p>'+
   (!has?'<div class="record-config"><label for="recordKind">Bike type</label><select id="recordKind"><option value="MTB" '+(kind==='MTB'?'selected':'')+'>Mountain bike</option><option value="eMTB" '+(kind==='eMTB'?'selected':'')+'>Electric mountain bike</option></select><label class="check-line"><input id="recordWake" type="checkbox" '+(wakeRequested?'checked':'')+'> Keep screen awake when supported</label><label class="check-line"><input id="recordAutoPause" type="checkbox" '+(autoPause?'checked':'')+'> Auto-pause moving timer at stops (GPS estimate)</label></div>':!running?'<label class="record-name">Ride name (optional)<input id="recordName" maxlength="120" placeholder="My MTB ride"></label>':'')+
   '<div class="record-actions">'+(!has?'<button data-record="start" class="btn primary" '+disabled+'>● Start ride</button>':running?'<button data-record="pause" class="btn ghost" '+disabled+'>Ⅱ Pause</button><button data-record="finish" class="btn primary" '+disabled+'>■ Finish &amp; save</button>':'<button data-record="start" class="btn primary" '+disabled+'>▶ Resume</button><button data-record="finish" class="btn ghost" '+disabled+'>Save ride</button><button data-record="export" class="btn ghost" '+disabled+'>Export GPX</button><button data-record="discard" class="btn ghost danger" '+disabled+'>Discard draft</button>')+'</div></div><div class="card"><h2>Phone recording</h2><p class="note">GPS-based distance, speed and elevation are estimates. Heart rate, power, cadence and Garmin dynamics require compatible sensor data. Missing fields stay unavailable. Ride drafts and finished rides remain on this device.</p></div></div>';
  if($('recordName'))$('recordName').value=name;
  if($('recordName'))$('recordName').addEventListener('input',e=>name=e.target.value);
  setStatus(status);update();
 }
 function update(){
  if(!$('recordRoot'))return;
  const s=draftStats(draft),f=fmt();
  const values={recElapsed:hms(s.elapsed),recMoving:hms(autoPause?s.moving:s.active??0),recDist:f.dist(s.distance),recSpeed:f.speed(s.speed),recAvg:f.speed(s.average),recGain:f.elev(s.gain),recPeak:f.speed(s.peak),recSamples:String(draft?.points.length||0)};
  for(const [id,v] of Object.entries(values)){const el=$(id);if(el)el.textContent=v;}
  draw();
 }
 function draw(){
  const el=$('recMap');if(!el)return;const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;
  const ratio=Math.min(2,window.devicePixelRatio||1);el.width=w*ratio;el.height=h*ratio;const c=el.getContext('2d');c.scale(ratio,ratio);c.fillStyle='#111c17';c.fillRect(0,0,w,h);c.strokeStyle='#23372d';c.lineWidth=1;
  for(let x=20;x<w;x+=32){c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke();}
  for(let y=20;y<h;y+=32){c.beginPath();c.moveTo(0,y);c.lineTo(w,y);c.stroke();}
  const p=draft?.points||[];if(!p.length){c.fillStyle='#9db0a5';c.textAlign='center';c.font='14px system-ui';c.fillText('Route appears after the first GPS fix',w/2,h/2);return;}
  const cos=Math.cos(p[0].lat*Math.PI/180);let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
  const xy=p.map(a=>[a.lon*cos,-a.lat]);for(const [x,y] of xy){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
  const scale=Math.min((w-40)/Math.max(x1-x0,0.0001),(h-40)/Math.max(y1-y0,0.0001)),project=([x,y])=>[w/2+(x-(x0+x1)/2)*scale,h/2+(y-(y0+y1)/2)*scale];
  c.beginPath();c.lineWidth=3;c.lineCap='round';c.lineJoin='round';c.strokeStyle='#baf86b';
  xy.forEach((a,i)=>{const [x,y]=project(a);if(!i||p[i].breakBefore)c.moveTo(x,y);else c.lineTo(x,y);});c.stroke();
  const [x,y]=project(xy.at(-1));c.beginPath();c.arc(x,y,5,0,2*Math.PI);c.fillStyle='#baf86b';c.fill();
 }
 return {mount,active,pause,update,action:async action=>{if(action==='start')await start();else if(action==='pause')pause();else if(action==='finish')await finish();else if(action==='discard')await discard();else if(action==='export')exportDraft();},exportGPX:downloadGPX};
}
