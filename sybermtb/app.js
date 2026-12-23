import {makePremiumUI} from './premium-ui.js?v=111';
import {loadAccount,storeAccount,beginAccount,readReturn,completeAccount,accountRides,accountFIT,endAccount,saveRenewal} from './account.js?v=097';
import {sensorRows,SENSOR_VERSION,rideHighlights} from './sensors.js?v=100';
import {rideAttempts,groupTrails,attemptHistory,attemptRide,fingerprint} from './intelligence.js?v=095';
import {trailStats,bands,repeatMatch} from './trail.js?v=095';
import {mountReplay,replaySamples,mountHistoryMap} from './replay.js?v=110';
import {trailBounds,identifyRide,NAMING_VERSION,rideTitle,cleanName,routeColors,UNMATCHED_COLOR} from './names.js?v=095';
import {POLL_MS,validRelay,validCode,loadConnection,persistConnection,listActivities,listActivityPage,downloadActivity} from './garmin.js?v=093';
import {parseFIT,extractFiles,analyze,demoRide,present,buildRide,shortRide,routeOverlap} from './engine.js?v=100';
import {importEntries,parseActivity} from './archive.js?v=110';
import {motionSummary} from './ride-voice.js?v=110';
import {compareDeviceCaptures,attachComparison,strongDeviceMatch,uniqueDeviceMatch,combineDeviceCaptures,captureContains} from './device-comparison.js?v=110';
import {makeRecorder,downloadGPX} from './record-ui.js?v=110';
import {installPullRefresh} from './pull-refresh.js?v=097';
import {interfaceMode,readPreferences,writePreferences,normalizePreferences,METRICS,PANELS,navItems} from './dashboard.js?v=110';
const accountReturn=readReturn();
const $=q=>document.querySelector(q),main=$('#main'),fileInput=$('#files'),demo=[demoRide(),demoRide(1)];let rides=[],page='Home',selected=null,reviewRide=null,units=readUnits(),db,storageOK=true;
function readUnits(){try{return localStorage.getItem('syber-units')||'imperial';}catch{return 'imperial';}}
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=t=>new Date(t*1000).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
const dist=x=>present(x==null?null:x/(units==='imperial'?1609.344:1000),1),du=()=>units==='imperial'?'mi':'km';
const elev=x=>present(x==null?null:x*(units==='imperial'?3.28084:1)),eu=()=>units==='imperial'?'ft':'m';
const speed=x=>present(x==null?null:x*(units==='imperial'?2.236936:3.6),1),su=()=>units==='imperial'?'mph':'km/h';
const time=x=>x==null?'—':Math.floor(x/3600)+':'+String(Math.floor(x/60)%60).padStart(2,'0');
const label=r=>r.origin==='demo'?'Demo data':r.kind==='eMTB'?'E-MTB':'MTB';
const modeColors={climb:'#c0ed73',descent:'#6bbfe9',flat:'#75d9a1',stopped:'#e9ac6b',unknown:'#52635b'};
const modeNames={climb:'Climbing',descent:'Descending',flat:'Cruising',stopped:'Stopped',unknown:'Unclassified'};
function getLayout(){return interfaceMode({userAgent:navigator.userAgent||'',platform:navigator.platform||'',maxTouchPoints:navigator.maxTouchPoints||0,uaMobile:navigator.userAgentData?.mobile,narrow:window.matchMedia?.('(max-width: 720px)').matches||false});}
let layout=getLayout(),dashboardPrefs=readPreferences(globalThis.localStorage,layout.mobile?'mobile':'desktop'),customizing=false,rideSearch='';
const layoutName=()=>layout.mobile?'mobile':'desktop';
function nav(){
 document.body?.classList?.toggle('mobile-layout',layout.mobile);document.body?.classList?.toggle('desktop-layout',!layout.mobile);document.body?.classList?.toggle('record-capable',layout.canRecord);
 const mobileActive=['Trails'].includes(page)?'Explore':['Compare','Trends','Sources','Sensors','Analysis','Replay','More','Customize'].includes(page)?'More':page,deskActive=page==='Sensors'?'Sources':page==='Customize'?'Home':page;
 for(const [target,list,active] of [['#desktopNav',navItems(false,false),deskActive],['#mobileNav',navItems(true,layout.canRecord),mobileActive]])$(target).innerHTML=list.map(([n,i,label])=>'<button data-page="'+n+'" class="'+(n===active?'active':'')+'" aria-current="'+(n===active?'page':'false')+'"><span class="navicon" aria-hidden="true">'+i+'</span><span>'+label+'</span></button>').join('');
}
function all(){return rides.length?rides:demo;}
const localViews=[];
const localView=()=>localViews.at(-1);
function current(){return all().find(r=>r.id===([...localViews].reverse().find(v=>v.type==='ride'||v.type==='replay')?.id||selected))||all()[0];}
function openLocal(type,id){const prev=localView();if(type==='sensor'&&id)auditRideId=id;if(prev?.type===type){prev.id=id;}else localViews.push({type,id,scroll:window.scrollY||0});render();window.scrollTo(0,0);}
function backLocal(){const prev=localViews.pop();render();if(prev)window.scrollTo(0,prev.scroll);}
function openRide(id){if(all().some(r=>r.id===id))openLocal('ride',id);}

function kpi(title,val,unit){return '<div class="kpi"><small>'+title+'</small><div class="value">'+val+' <span class="unit">'+unit+'</span></div></div>'}
function title(ey,heading,sub){return '<p class="eyebrow">'+ey+'</p><h1>'+heading+'</h1><p class="sub">'+sub+'</p>'}
function startDB(){return new Promise((resolve,reject)=>{let r=indexedDB.open('sybermtb-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('rides',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function transact(type,work){return new Promise((resolve,reject)=>{const tx=db.transaction('rides',type),store=tx.objectStore('rides');let val;try{const q=work(store);q.onsuccess=()=>val=q.result;q.onerror=()=>reject(q.error);}catch(e){reject(e)}tx.oncomplete=()=>resolve(val);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
async function save(r){if(storageOK){try{await transact('readwrite',s=>s.put(r));}catch{storageOK=false;toast('Storage unavailable. Ride is available for this session only.');}}rides.push(r);rides.sort((a,b)=>b.points[0].t-a.points[0].t);}
// Both source captures live inside one logical ride. Persist before replacing
// the in-memory library so a failed write cannot silently discard a recording.
async function combineIncoming(r){
 if(!storageOK||r.captureSources||rides.some(x=>captureContains(x,r.id)))return null;
 const pair=uniqueDeviceMatch(r,rides);if(!pair)return null;
 const old=pair.ride;
 // Also require uniqueness from the other side.
 if(uniqueDeviceMatch(old,[...rides,r])?.ride.id!==r.id)return null;
 const merged=combineDeviceCaptures(old,r,pair.evidence);if(!merged)return null;
 await transact('readwrite',s=>s.put(merged));
 rides=rides.map(x=>x.id===old.id?merged:x).sort((a,b)=>b.points[0].t-a.points[0].t);
 selected=merged.id;
 return merged;
}
async function combineExisting(){
 if(!storageOK)return 0;
 let count=0;
 // Older releases may already contain two separate entries. Only unambiguous
 // matches are joined; an atomic transaction retains both snapshots.
 for(const mobile of rides.filter(r=>r.origin==='phone-recorded'&&!r.captureSources)){
  if(!rides.includes(mobile))continue;
  const p=uniqueDeviceMatch(mobile,rides);if(!p||uniqueDeviceMatch(p.ride,rides)?.ride.id!==mobile.id)continue;
  const merged=combineDeviceCaptures(mobile,p.ride,p.evidence);if(!merged)continue;
  try{
   await new Promise((resolve,reject)=>{const tx=db.transaction('rides','readwrite'),st=tx.objectStore('rides');
    tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error||Error('Could not combine captures.'));
    st.put(merged);st.delete(p.ride.id);
   });
  }catch{continue;}
  if(selected===p.ride.id)selected=merged.id;
  rides=rides.filter(x=>x.id!==p.ride.id).map(x=>x.id===mobile.id?merged:x).sort((a,b)=>b.points[0].t-a.points[0].t);
  count++;
 }
 return count;
}
function scheduleAfterRecording(){setTimeout(async()=>{if(recorder.active()||importBusy||syncBusy||!navigator.onLine||document.visibilityState!=='visible')return;try{if(garminAccount)await syncAccount({manual:true});if(connection)await syncGarmin({manual:true,stay:true});}catch{}},15000);}

function toast(msg){const el=$('#toast');el.textContent=msg;el.style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.style.display='none',6000);}
function go(p,id){if(p==='Record'&&!layout.canRecord){toast('Ride recording is available on mobile devices.');p='Home';}if(page==='Record'&&p!=='Record'&&recorder.active())recorder.pause('Paused when you left the recorder. Resume to continue.');localViews.length=0;trailGroupId=null;trailAttemptId=null;page=p;if(id)selected=id;render();window.scrollTo(0,0);}
let disposeReplay=()=>{},replayMounted=false,replayRideId=null,replayState=null,historyMounted=false,disposeHistory=()=>{},trailGroupId=null,trailAttemptId=null,detailRide=null,groupsCache=[],groupsRefs=[];
function getGroups(){
 if(groupsRefs.length!==rides.length||rides.some((r,i)=>groupsRefs[i]?.r!==r||groupsRefs[i]?.m!==r.trailMatch)){
  groupsRefs=rides.map(r=>({r,m:r.trailMatch}));groupsCache=groupTrails(rides);
 }
 return groupsCache;
}
function findAttempt(id){for(const g of getGroups()){const a=g.attempts.find(x=>x.id===id);if(a)return {g,a};}return null;}
function openTrailAttempt(id){const item=findAttempt(id);if(!item)return;openLocal('trail',id);}
const preciseTime=s=>Number.isFinite(s)?Math.floor(s/60)+'m '+String(Math.floor(s%60)).padStart(2,'0')+'s':'—';

function render(){
 const view=localView();const rid=view?.type==='trail'?'attempt:'+view.id:['ride','replay'].includes(view?.type)?current().id:!view&&['Home','Replay','Analysis'].includes(page)?current().id:null;
 if(rid&&replayRideId===rid&&disposeReplay.snapshot)replayState={...disposeReplay.snapshot(),rideId:rid};else if(replayState?.rideId!==rid)replayState=null;
 disposeReplay();disposeReplay=()=>{};replayMounted=false;replayRideId=null;disposeHistory();disposeHistory=()=>{};historyMounted=false;detailRide=null;
 document.documentElement?.classList?.toggle('pull-refresh-home',layout.mobile&&page==='Home'&&!view);
 nav();
 if(view){
  if(view.type==='trail'){const item=findAttempt(view.id);if(item){trailGroupId=item.g.id;trailAttemptId=item.a.id;trailExplorer();}else main.innerHTML='<div class="empty">This trail is no longer available.</div>';}
  else if(view.type==='ride')analysisPage();
  else if(view.type==='replay')replayPage();
  else if(view.type==='sensor'){sensorInspector();}
  else if(view.type==='customize')customizePage();
  main.innerHTML='<div class="local-detail-bar"><button class="btn ghost" data-action="localBack">← Back</button></div>'+main.innerHTML;
 }else if(page==='Home')home();else if(page==='Analysis')analysisPage();else if(page==='Replay')replayPage();else if(page==='More')premium.profilePage();else if(page==='Explore')premium.explore();else if(page==='Customize')customizePage();else if(page==='Rides')rideList();else if(page==='Trails')trailExplorer();else if(page==='Compare')compare();else if(page==='Sources')sources();else if(page==='Sensors')sensorInspector();else if(page==='Trends')trends();else if(page==='Record')recorder.mount();
 requestAnimationFrame(drawAll);queueNaming();
}
function latestMeta(r){return r.origin==='demo'?'Sample ride · illustrative data':date(r.points[0].t)+' · '+escape(r.source)+' · '+escape(r.kind);}
function metricData(a){
 return {heart:['Avg heart rate',present(a.avgHR),'bpm'],maxSpeed:['Peak speed',speed(a.maxSpeed),su()],moving:['Moving time',time(a.moving),'h:mm'],stopped:['Recorded stops',time(a.modes.stopped),'h:mm'],climbRate:['Climb rate',elev(a.vam),eu()+'/h'],descentSpeed:['Descent speed',speed(a.descSpeed),su()],grit:['Garmin grit',present(a.grit,1),''],flow:['Garmin flow',present(a.flow,2),''],jumps:['Garmin jumps',present(a.jumps),''],brakes:['Deceleration events',present(a.brakes),''],coast:['Coasting estimate',present(a.coast),'%']};
}
function keyMetrics(a){
 const simple=[['Distance',dist(a.distance),du()],['Elevation gain',elev(a.ascent),eu()],['Ride duration',time(a.elapsed),'h:mm'],['Avg speed',speed(a.avgSpeed),su()]];
 const optional=metricData(a);
 return simple.concat(dashboardPrefs.metrics.map(id=>optional[id]).filter(Boolean)).map(([l,v,u],i)=>'<div class="overview-stat'+(i===0?' stat-emphasis':'')+'"><span>'+l+'</span><strong>'+v+' <small>'+u+'</small></strong></div>').join('');
}
function elevationCard(){return '<section class="card dash-panel"><h2>Elevation profile</h2><div class="tiny muted">Altitude ('+eu()+')</div><canvas id="elevation" class="profile" aria-label="Elevation versus distance"></canvas></section>';}
function compositionCard(a){const total=Object.values(a.modes).reduce((s,t)=>s+t,0)||1;return '<section class="card dash-panel"><h2>Ride composition</h2><div class="bar">'+Object.entries(a.modes).map(([k,v])=>'<div style="width:'+100*v/total+'%;background:'+modeColors[k]+'"></div>').join('')+'</div><div class="composition-list">'+Object.entries(a.modes).filter(([,v])=>v>0).map(([k,v])=>'<div class="row"><span><i class="dot" style="background:'+modeColors[k]+'"></i> '+modeNames[k]+'</span><b>'+Math.round(100*v/total)+'%</b></div>').join('')+'</div></section>';}
function routePreview(r){
 const p=replaySamples(r);return '<section class="card route-preview"><div class="row"><div><h2>Ride replay</h2><p class="small muted">'+(p.length>1?'Explore your route and rider animation':'No GPS track recorded')+'</p></div>'+(p.length>1?'<button class="btn primary" data-action="localReplay">▷ Play</button>':'')+'</div>'+(p.length>1?'<canvas id="homeRoute" aria-label="Recorded GPS route preview"></canvas>':'')+'</section>';
}
function home(){
 const r=current(),a=analyze(r),demoMode=r.origin==='demo',pins=new Set(dashboardPrefs.panels);
 const intro='<div class="dashboard-heading"><div><p class="eyebrow">'+(demoMode?'Get started':r.id===rides[0]?.id?'Latest ride':'Ride summary')+'</p><h1>'+escape(rideName(r))+'</h1><div class="ride-meta">'+latestMeta(r)+'</div></div><div class="dashboard-tools">'+(connection||garminAccount?'<button class="btn ghost home-sync-button" data-action="homeSync" aria-label="Sync new rides" '+(homeRefreshing||syncBusy?'disabled':'')+'>↻ Sync</button>':'')+'<button class="btn ghost customize-button" data-action="localCustomize">⚙ Customize</button></div></div>';
 const selector=rides.length>1?'<label class="dashboard-selector"><span class="tiny muted">Selected ride</span><select id="homeRide" aria-label="Select ride">'+opts(rides,r.id)+'</select></label>':'';
 const start=demoMode?'<section class="card start-card"><div><h2>Your rides start here</h2><p class="small muted">Import a ride'+(layout.canRecord?' or record with your phone':' to explore your own data')+'.</p></div><div class="controls">'+(layout.canRecord?'<button class="btn primary" data-page="Record">● Record</button>':'')+'<button class="btn '+(layout.canRecord?'ghost':'primary')+'" data-import>Import ride</button></div></section>':'';
 const quick='<div class="dashboard-actions"><button class="btn ghost" data-action="localAnalysis">Full ride analysis ›</button><button class="btn ghost" data-page="Rides">Ride library ›</button></div>';
 const summary='<section class="card overview-summary"><div class="row"><h2>At a glance</h2>'+(a.incomplete?'<span class="tag demo">Short recording</span>':'')+'</div><div class="overview-stats">'+keyMetrics(a)+'</div></section>';
 const route=pins.has('replay')?inlineReplay(r,true):routePreview(r);
 const panels=[pins.has('elevation')?elevationCard():'',pins.has('composition')?compositionCard(a):'',pins.has('trails')?rideTrailPanel(r):'',pins.has('fingerprint')?fingerprintPanel(r):'',pins.has('sensors')?sensorCard(r):''].filter(Boolean);
 main.innerHTML='<div class="dashboard">'+intro+selector+start+summary+premium.insight(r)+'<div class="dashboard-main-row'+(panels.length?' has-sidepanels':'')+'">'+route+(panels.length?'<div class="dashboard-panels">'+panels.join('')+'</div>':'')+'</div>'+quick+'</div>';
}
function replayPage(){const r=current();main.innerHTML='<div class="detail-heading">'+(!localView()?'<button class="btn ghost" data-page="Home">← Summary</button>':'')+'<h1>Ride replay</h1><p class="ride-meta">'+escape(rideName(r))+' · '+latestMeta(r)+'</p></div>'+inlineReplay(r,layout.mobile);}
function customizePage(){
 const option=(type,items,selected)=>items.map(([id,label])=>'<label class="dash-option"><span>'+escape(label)+'</span><input type="checkbox" data-dash-option="'+type+'" value="'+id+'" '+(selected.includes(id)?'checked':'')+'></label>').join('');
 main.innerHTML=(!localView()?'<button class="btn ghost" data-page="Home">← Dashboard</button>':'')+'<h1>Customize home</h1><p class="sub">Choose what appears on your '+(layout.mobile?'mobile':'desktop')+' dashboard. Core ride metrics stay visible. Selections are saved on this device.</p><div class="card customize-card"><h2>Additional metrics</h2>'+option('metrics',METRICS,dashboardPrefs.metrics)+'</div><div class="card customize-card"><h2>Additional cards</h2>'+option('panels',PANELS,dashboardPrefs.panels)+'</div><div class="controls custom-actions"><button class="btn primary" '+(localView()?'data-action="localBack"':'data-page="Home"')+'>Done</button><button class="btn ghost" data-action="resetDashboard">Reset defaults</button></div>';
}
function morePage(){const entries=[['Analysis','◫','Ride analysis','Detailed metrics for the selected ride'],['Replay','▷','Ride replay','Map and animated rider'],['Compare','≋','Compare rides','Side-by-side performance'],['Trends','↗','Trends','Progress over time'],['Customize','⚙','Customize home','Choose additional metrics'],['Sources','⊕','Sources & settings','Imports, connections and preferences'],['Sensors','☷','Sensor inspector','Original activity field inventory']];main.innerHTML='<h1>More</h1><div class="card menu-list">'+entries.map(([p,i,label,sub])=>'<button data-page="'+p+'"><span class="menu-icon" aria-hidden="true">'+i+'</span><span><strong>'+label+'</strong><small>'+sub+'</small></span><span class="chevron">›</span></button>').join('')+'</div>';}
function drawHomeRoute(r){
 const el=$('#homeRoute'),box=canvas(el);if(!box)return;const {c,w,h}=box,p=replaySamples(r);if(p.length<2)return;
 let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;for(const q of p){x0=Math.min(x0,q.mx);x1=Math.max(x1,q.mx);y0=Math.min(y0,q.my);y1=Math.max(y1,q.my);}
 const scale=Math.min((w-38)/Math.max(1e-8,x1-x0),(h-34)/Math.max(1e-8,y1-y0)),mx=(x0+x1)/2,my=(y0+y1)/2,project=q=>[w/2+(q.mx-mx)*scale,h/2+(q.my-my)*scale];
 c.strokeStyle='#31493e';c.lineWidth=1;for(let x=20;x<w;x+=28){c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke();}for(let y=20;y<h;y+=28){c.beginPath();c.moveTo(0,y);c.lineTo(w,y);c.stroke();}
 c.lineJoin='round';c.lineCap='round';c.strokeStyle='#baf86b';c.lineWidth=3;c.beginPath();p.forEach((q,i)=>{const [x,y]=project(q);if(!i||q.breakBefore||q.t-p[i-1].t>30||q.recordIndex!==p[i-1].recordIndex+1)c.moveTo(x,y);else c.lineTo(x,y);});c.stroke();
 for(const [q,color] of [[p[0],'#baf86b'],[p.at(-1),'#e9f3ec']]){const [x,y]=project(q);c.fillStyle=color;c.beginPath();c.arc(x,y,4,0,Math.PI*2);c.fill();}
}
function watchEvidenceCard(r){
 const w=r.sensorAudit?.syberMotion;if(!w)return '';
 return '<div class="card"><h2>Syber Trails watch motion</h2><div class="kpis">'+kpi('Acceleration samples',w.accelSamples.toLocaleString(),'')+kpi('Rotation samples',w.gyroSamples.toLocaleString(),'')+kpi('Peak acceleration',present(w.peakG,2),'g')+kpi('Peak rotation',present(w.peakRotation,1),'°/s')+kpi('Recorded packet rate',w.rates.join(', '),'Hz')+kpi('Packet sequence gaps',w.sequenceGaps,'')+'</div><p class="note">Decoded from recorded compatible FIT developer packets. The FIT record timestamp is an approximation of packet time. Up to 10 Hz watch sampling may miss brief impacts; it is not a validated incident detector.</p></div>';
}
function motionEvidenceCard(r){
 const m=motionSummary(r.phoneMotion),checks=r.phoneMotion?.checks||[];
 if(!m)return '';
 return '<div class="card"><h2>Phone motion samples</h2><div class="kpis">'+kpi('Acceleration samples',m.accelSamples.toLocaleString(),'')+kpi('Rotation samples',m.gyroSamples.toLocaleString(),'')+kpi('Peak dynamic acceleration',present(m.dynamicPeak,2),'g')+kpi('Peak acceleration incl. gravity',present(m.totalPeak,2),'g')+kpi('Peak rotation',present(m.rotationPeak,1),'°/s')+kpi('Possible impact check-ins',m.checks,'')+'</div><p class="note">One-second peak summaries from available phone sensors; not calibrated crash measurements. Motion depends on phone mounting and handling. A check-in does not establish a fall.</p>'+checks.slice(-20).map(c=>'<div class="row"><span>'+new Date(c.checkAt*1000).toLocaleTimeString()+' · Possible impact + stop</span><span class="tag">'+(c.status==='rider-dismissed'?'Dismissed':'Not dismissed')+'</span></div>').join('')+'</div>';
}
function deviceEvidenceCard(v){
 if(!v)return '';
 const m=v.phoneMotion,f=v.fitMotion||{},w=f.packetSummary;
 return '<div class="card"><h2>Phone &amp; FIT device comparison</h2><p class="small muted">Overlapping recorded times and nearby GPS positions · source measurements kept separate.</p><div class="kpis">'+kpi('Overlapping time',time(v.overlap),'h:mm')+kpi('Aligned GPS samples',v.matched,'')+kpi('Median GPS separation',elev(v.gpsMedian),eu())+kpi('Median speed difference',speed(v.medianSpeedDifference),su())+kpi('Median elevation difference',elev(v.medianElevationDifference),eu())+kpi('FIT heart rate records',v.fitHR,'')+'</div><div class="rule"></div><p class="small"><strong>Phone motion:</strong> '+(m?m.accelSamples.toLocaleString()+' acceleration · '+m.gyroSamples.toLocaleString()+' rotation samples · '+m.checks+' experimental check-ins':'No optional phone motion samples')+'</p><p class="small"><strong>FIT motion:</strong> '+(f.accelSamples||f.gyroSamples?f.accelSamples.toLocaleString()+' acceleration · '+f.gyroSamples.toLocaleString()+' rotation samples':'No decoded standard FIT motion samples')+'</p>'+(w?'<p class="small"><strong>Compatible watch packets:</strong> '+w.packetCount.toLocaleString()+' packets · '+w.accelSamples.toLocaleString()+' acceleration · '+w.gyroSamples.toLocaleString()+' rotation samples · '+w.overlappingMotionPackets.toLocaleString()+' packets near phone motion timestamps</p>':'')+'<p class="note">Nearest recorded samples within 2.5 seconds; no time shifting, sensor blending or fall confirmation. Phone and wrist accelerometers observe different motion. FIT developer fields remain available in the sensor inventory.</p></div>';
}
function combinedCaptureCard(r){
 const c=r.combined,b=r.captureSources;if(!c||!b)return '';
 const watch=b.fit,phone=b.phone,a=analyze(r);
 const count=k=>c.primary==='fit'?watch.points.filter(p=>Number.isFinite(p[k])).length:(c.overlay.counts[k]||0);
 const rows=[['Watch heart rate records',count('hr')],['Watch cadence records',count('cadence')],['Watch power records',count('power')]];
 const data='<div class="kpis">'+kpi('Climb heart rate',present(a.climbHr),'bpm')+kpi('Avg heart rate',present(a.avgHR),'bpm')+rows.map(([n,v])=>kpi(n,v,'')).join('')+'</div>';
 const m=c.motion;
 const joint=m?'<div class="card"><h3>Co-recorded motion</h3><div class="kpis">'+kpi('Matching motion seconds',m.matchedSeconds,'')+kpi('Acceleration peak correlation',present(m.accelCorrelation,2),'')+kpi('Rotation peak correlation',present(m.gyroCorrelation,2),'')+'</div><p class="note">Correlation of same-second peak magnitudes when both devices reported values (minimum 20 pairs). Watch packet times are approximate; phone placement and wrist motion differ. An association is not evidence of a crash.</p></div>':'';
 const checks=(c.checks||[]).map(x=>'<div class="card"><strong>'+new Date(x.t*1000).toLocaleTimeString()+' · Possible phone impact</strong><p class="small muted">Phone dynamic acceleration '+present(x.phoneDynamicG,2)+' g · rotation '+present(x.phoneRotation,1)+' °/s</p><p class="small">Watch nearby packet peak (includes gravity): '+present(x.watchG,2)+' g · rotation '+present(x.watchRotation,1)+' °/s · '+x.nearbyPackets+' packets within ±2 seconds</p></div>').join('');
 return '<div class="card"><h2>Combined outing</h2><p class="small muted">Two recordings · counted once. Route, distance and time use '+(c.primary==='phone'?'phone GPS':'the FIT device')+'. Native Garmin dynamics describe the watch recording. Both original decoded tracks and motion summaries remain in this ride.</p>'+data+'<p class="note">'+(c.primary==='phone'?'Actual watch samples matched within 2.5 seconds and nearby GPS position; missing measurements remain unavailable.':'Watch samples retained at their original times.')+' Phone and watch motion use independent measurements with imperfect timing; nearby peaks do not establish a fall.</p>'+joint+checks+'<div class="controls"><button class="btn ghost" data-action="exportPhoneCapture">Export phone GPX</button><button class="btn ghost" data-action="exportFITCapture">Export FIT-device GPX</button><button class="btn ghost" data-action="exportCombinedEvidence">Export combined source data (JSON)</button><button class="btn ghost" data-action="separateCaptures">Separate recordings</button></div></div>';
}
async function separateCaptures(r){
 if(!r.captureSources||!storageOK||syncBusy||importBusy)return;
 if(!confirm('Separate this combined outing into the two original decoded recordings? They will count as two rides again.'))return;
 const {phone,fit}=structuredClone(r.captureSources);
 phone.unpairedWith=[...new Set([...(phone.unpairedWith||[]),fit.id])];fit.unpairedWith=[...new Set([...(fit.unpairedWith||[]),phone.id])];
 if(r.manualName)(r.combined.primary==='phone'?phone:fit).manualName=r.manualName;
 if(rides.some(x=>x.id!==r.id&&(x.id===phone.id||x.id===fit.id))){toast('One recording already exists. No changes made.');return;}
 try{await new Promise((resolve,reject)=>{const tx=db.transaction('rides','readwrite'),st=tx.objectStore('rides');tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error||Error('Unable to separate captures'));st.delete(r.id);st.put(phone);st.put(fit);});}
 catch{toast('Could not save separate captures. Combined ride was retained.');return;}
 rides=rides.filter(x=>x.id!==r.id).concat(phone,fit).sort((a,b)=>b.points[0].t-a.points[0].t);
 selected=phone.id;for(const v of localViews)if(v.id===r.id)v.id=phone.id;render();toast('Original recordings restored.');
}
function exportCombinedEvidence(r){
 if(!r.captureSources)return;
 const blob=new Blob([JSON.stringify({captureSources:r.captureSources,combined:r.combined,deviceComparison:r.deviceComparison})],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='SyberMTB_combined_capture.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function analysisPage(){const r=current(),a=analyze(r),demoMode=r.origin==='demo',local=!!localView();
 const core='<section class="card overview-summary"><h2>Ride summary</h2><div class="overview-stats">'+[['Distance',dist(a.distance),du()],['Elevation gain',elev(a.ascent),eu()],['Duration',time(a.elapsed),'h:mm'],['Avg speed',speed(a.avgSpeed),su()],['Avg heart rate',present(a.avgHR),'bpm']].map(([n,v,u])=>'<div class="overview-stat"><span>'+n+'</span><strong>'+v+' <small>'+u+'</small></strong></div>').join('')+'</div></section>';
 const dynamic=(a.grit!=null||a.flow!=null?'<div class="grid3">'+metric('Grit',present(a.grit,1),'','Recorded Garmin difficulty score.')+metric('Flow',present(a.flow,2),'','Recorded Garmin flow score; lower is smoother.')+metric('Jumps',present(a.jumps),'','Only shown when recorded.')+'</div><div class="grid2"><div class="card"><h2>Grit profile</h2><canvas id="grit" class="profile"></canvas></div><div class="card"><h2>Flow profile</h2><canvas id="flow" class="profile"></canvas></div></div>':'');
 const extra='<div class="grid3">'+metric('Deceleration events',present(a.brakes),'events','Speed drops estimated from samples; not direct brake measurements.')+metric('Coasting estimate',present(a.coast),'%','Zero cadence while moving, when cadence is available.')+metric('Recorded samples',present(a.samples),'points','Actual data points; not all sensors record every second.')+'</div>';
 const sensor='<h2 class="section-title">Sensor coverage</h2><div class="grid2"><div class="card">'+coverage('GPS',a.coverage.gps)+coverage('Elevation',a.coverage.elev)+coverage('Heart rate',a.coverage.hr)+coverage('Cadence',a.coverage.cadence)+coverage('Power',a.coverage.power)+coverage('Time coverage',a.coverage.sampled)+'</div><div class="card"><h2>Heart rate profile</h2><div class="tiny muted">Heart rate (bpm)</div><canvas id="heart" class="profile" aria-label="Heart rate versus distance"></canvas><p class="note">These are descriptive experimental metrics, not validated coaching or safety advice. No jump or roughness values are invented when raw motion data is absent.</p></div></div>'+sensorCard(r);
 main.innerHTML='<div class="detail-heading"><h1>'+escape(rideName(r))+'</h1><p class="ride-meta">'+latestMeta(r)+'</p></div>'+
 (!local&&rides.length>1?'<div class="ride-selector"><label for="homeRide">Current ride</label><select id="homeRide">'+opts(rides,r.id)+'</select></div>':'')+
 (a.incomplete?'<p class="note">Short recording — excluded from comparisons.</p>':'')+core+
 '<div class="controls"><button class="btn primary" data-action="localReplay">▷ Replay ride</button>'+(!demoMode?'<button class="btn ghost" data-action="exportRideGPX">Export GPX</button>':'')+'</div>'+
 premium.insight(r)+'<div class="grid2">'+elevationCard()+compositionCard(a)+'</div>'+rideTrailPanel(r)+detailFold('Advanced movement analytics',premium.technical(r),'analysis-movement')+detailFold('Equipment & sharing',premium.assignment(r),'analysis-equipment')+
 (!demoMode?detailFold('Ride name & trail matching',trailNameCard(r),'analysis-name')+detailFold('Performance fingerprint',fingerprintPanel(r),'analysis-fingerprint'):'')+
 detailFold('Terrain & segment details',trailPanels(r),'analysis-terrain')+
 (dynamic?detailFold('Garmin MTB dynamics',dynamic,'analysis-dynamics'):'')+
 detailFold('Additional ride metrics','<div class="card"><div class="kpis">'+kpi('Peak speed',speed(a.maxSpeed),su())+kpi('Est. moving speed',speed(a.movingSpeed),su())+kpi('Est. moving time',time(a.moving),'h:mm')+'</div><p class="note">'+escape(a.ascentSource)+' · '+(a.timer!==null?'Recorded timer '+time(a.timer):'Timer not available')+'</p></div>'+extra,'analysis-extra')+
 detailFold('Heart rate & sensor coverage',sensor,'analysis-sensors')+detailFold('Phone motion &amp; impact check-ins',motionEvidenceCard(r),'analysis-phone-motion')+detailFold('Watch motion samples',watchEvidenceCard(r),'analysis-watch-motion')+detailFold('Combined device analytics',combinedCaptureCard(r)+deviceEvidenceCard(r.deviceComparison),'analysis-device');
}
function metric(name,value,unit,desc){return '<div class="card metric"><h3>'+name+'</h3><div class="value">'+value+' <span class="unit">'+unit+'</span></div><div class="tiny muted">'+desc+'</div></div>'}
function coverage(name,n){return '<div class="coverage"><label>'+name+'</label><div class="track"><b style="width:'+Math.round(n)+'%"></b></div><span>'+Math.round(n)+'%</span></div>'}
function rideList(){
 const rr=all().filter(r=>!rideSearch||[rideName(r),r.kind,r.source,date(r.points[0].t)].join(' ').toLowerCase().includes(rideSearch.toLowerCase()));
 main.innerHTML='<div class="dashboard-heading"><div><h1>Ride library</h1><p class="ride-meta">'+(rides.length?rides.length+' saved rides':'Sample rides · no real activities yet')+'</p></div><button class="btn primary" data-import>＋ Import</button></div><label class="search-wrap"><span class="tiny muted">Find a ride</span><input id="rideSearch" type="search" value="'+escape(rideSearch)+'" placeholder="Search by ride, trail or date"></label><div class="ride-list">'+rr.map(r=>{const a=analyze(r);return '<div class="row tile"><button class="ride-button" style="background:none;border:0;padding:0" data-open="'+escape(r.id)+'"><div class="ride-left"><div class="bike-box" aria-hidden="true">⌁</div><div><strong>'+escape(rideName(r))+'</strong><div class="small muted">'+date(r.points[0].t)+' · '+label(r)+(a.incomplete?' · Short recording':'')+'</div></div></div><div class="right"><strong>'+dist(a.distance)+' '+du()+'</strong><div class="tiny muted">'+elev(a.ascent)+' '+eu()+' ↑</div></div></button>'+(r.origin!=='demo'?'<button class="btn ghost danger" data-delete="'+escape(r.id)+'" aria-label="Delete ride">×</button>':'')+'</div>';}).join('')+(rr.length?'':'<div class="empty">No matching rides.</div>')+'</div><details class="fold"><summary>Library tools &amp; trail names</summary>'+sensorCard()+bulkNameCard()+'</details>';
}
let compareA='',compareB='';
function compare(){
 let rr=all().filter(r=>!shortRide(r));compareA=rr.some(r=>r.id===compareA)?compareA:rr[0]?.id;compareB=rr.some(r=>r.id===compareB)?compareB:rr[1]?.id;const a=rr.find(r=>r.id===compareA),b=rr.find(r=>r.id===compareB);
 const selects='<div class="controls compare-selects"><select id="compareA" aria-label="First ride">'+opts(rr,compareA)+'</select><select id="compareB" aria-label="Second ride">'+opts(rr,compareB)+'</select></div>';
 const chart='<div class="card"><h2>Elevation profiles</h2><div class="tiny muted">Altitude ('+eu()+')</div><canvas id="compareChart" class="profile" aria-label="Comparison profile"></canvas><div class="legend"><span><i class="dot" style="background:var(--accent)"></i>First ride</span><span><i class="dot" style="background:var(--blue)"></i>Second ride</span></div><p class="note">Distance-aligned only; this does not match trail sections.</p></div>';
 const simple=(a,b)=>{let x=analyze(a),y=analyze(b);return '<div class="card compare-simple"><div class="compare-caption"><span></span><b>First ride</b><b>Second ride</b></div>'+[['Distance',dist(x.distance)+' '+du(),dist(y.distance)+' '+du()],['Elevation gain',elev(x.ascent)+' '+eu(),elev(y.ascent)+' '+eu()],['Duration',time(x.elapsed),time(y.elapsed)],['Average speed',speed(x.avgSpeed)+' '+su(),speed(y.avgSpeed)+' '+su()]].map(([n,u,v])=>'<div class="compare-caption"><span>'+n+'</span><strong>'+u+'</strong><strong>'+v+'</strong></div>').join('')+'</div>';};
 main.innerHTML='<h1>Compare rides</h1>'+(rr.length<2?'<div class="empty">Import at least two rides to compare.</div>':selects+(a&&b?simple(a,b)+(chart+detailFold('Paired device evidence',deviceEvidenceCard(compareDeviceCaptures(a,b)),'compare-device')+detailFold('Detailed comparison',comparison(a,b),'compare-details')):''));
}
function opts(rr,id){return rr.map(r=>'<option value="'+escape(r.id)+'" '+(r.id===id?'selected':'')+'>'+escape(rideName(r)+' · '+date(r.points[0].t))+'</option>').join('')}
function comparison(a,b){let x=analyze(a),y=analyze(b),overlap=routeOverlap(a,b);return repeatPanel(a,b)+(overlap?'<div class="card"><h2>Route proximity</h2><div class="kpis">'+kpi('First near second',present(overlap.a),'%')+kpi('Second near first',present(overlap.b),'%')+'</div><p class="note">50 m checkpoints within 65 m of the other ride. Not directional or exact trail matches; adjacent trails may overlap.</p></div>':'')+'<div class="card">'+[['Distance',dist(x.distance)+' '+du(),dist(y.distance)+' '+du()],['Ascent',elev(x.ascent)+' '+eu(),elev(y.ascent)+' '+eu()],['Elapsed time',time(x.elapsed),time(y.elapsed)],['Mean HR',present(x.avgHR)+' bpm',present(y.avgHR)+' bpm'],['Climbing rate',present(x.vam)+' m/h',present(y.vam)+' m/h'],['Garmin Grit',present(x.grit,1),present(y.grit,1)],['Garmin Flow',present(x.flow,2),present(y.flow,2)],['Est. moving time',time(x.moving),time(y.moving)],['Descent speed',speed(x.descSpeed)+' '+su(),speed(y.descSpeed)+' '+su()]].map(([k,v,w])=>'<div style="margin:15px 0"><div class="small muted" style="margin-bottom:6px">'+k+'</div><div class="comparison"><div><strong>'+v+'</strong></div><div><strong>'+w+'</strong></div></div></div>').join('')+'</div>'}
function accountCard(){
 const connected=!!garminAccount,verified=connected&&garminAccount.lastSuccess>0;
 const disabled=syncBusy||importBusy||accountConnecting?'disabled':'';
 return '<div class="card garmin-sync"><div class="row wrap"><div><h2>Garmin Connect</h2><p class="small muted">Account sign-in · private integration pilot</p></div><span class="tag '+(verified?'':'demo')+'">'+(verified?'Connected':connected?'Checking connection':accountConnecting?'Connecting…':'Not connected')+'</span></div><div class="rule"></div>'+
 (connected?'<p class="small muted">New mountain biking rides sync when Syber Trails is open. '+(garminAccount.trusted?'Trusted-device sign-in renews automatically. ':garminAccount.remember?'Remembered sign-in will renew when supported by the Worker. ':'Temporary sign-in. ')+'Last check: '+(garminAccount.lastSuccess?escape(new Date(garminAccount.lastSuccess).toLocaleString()):'Not yet checked')+'</p><div class="controls sync-buttons"><button class="btn primary" data-action="accountSync" '+disabled+'>'+(accountBusy?'Syncing…':'Sync new rides')+'</button><button class="btn ghost" data-action="accountSignOut" '+disabled+'>Sign out</button><button class="btn ghost danger" data-action="accountDisconnect" '+disabled+'>Disconnect Garmin</button></div><p class="note">Signing out stops sync on this browser. Disconnect removes Garmin authorization and the server inbox. Your previously saved local rides remain here until you delete them.</p>':
 '<p class="small muted">Sign in on Garmin’s website to authorize activity sharing. No relay URL, Garmin API key or pairing code required. Invited pilot testers may need the separate pilot access code once to authorize.</p><label class="check-line"><input type="checkbox" id="rememberGarminAccount" checked> Stay connected on this trusted device</label><p class="tiny muted">Renews after successful syncs; reconnect after 90 days without a successful sync or if access is revoked.</p><button class="btn primary" data-action="accountConnect" '+disabled+'>Connect with Garmin</button>')+
 '<p id="accountStatus" class="note" role="status">'+escape(accountStatus||'New rides only. Use Personal history import or FIT/ZIP import for earlier rides.')+'</p><a class="small" href="./privacy.html">Privacy policy</a> · <a class="small" href="https://connect.garmin.com/app/settings/accountInformation" target="_blank" rel="noopener noreferrer">Manage Garmin permissions</a></div>';
}
function garminCard(){
 const connected=!!connection, verified=connected&&connection.lastSuccess>0;
 return '<div class="card garmin-sync"><div class="row wrap"><div><h2>Personal history import</h2><p class="small muted">Advanced · your own private Garmin Personal API relay</p></div><span class="tag '+(verified?'':'demo')+'">'+(verified?'Connected':syncBusy?'Checking…':'Not connected')+'</span></div><div class="rule"></div>'+
 (connected?'<p class="small muted">Auto-sync at launch and every 15 minutes while Syber Trails is open. Last check: '+(connection.lastSuccess?escape(new Date(connection.lastSuccess).toLocaleString()):'Not yet checked')+'</p><div class="controls sync-buttons"><button class="btn primary" data-action="sync" '+(syncBusy?'disabled':'')+'>'+(syncBusy?'Syncing…':'Sync now')+'</button><button class="btn ghost" data-action="disconnect">Disconnect</button></div><div class="controls sync-buttons"><button class="btn ghost" data-action="syncHistory" '+(syncBusy?'disabled':'')+'>Import all previous MTB rides</button>'+(historyBusy?'<button class="btn ghost" data-action="stopHistory" '+(historyStop?'disabled':'')+'>Stop import</button>':'')+'</div><p class="small muted">Personal account only. Keep Syber Trails open; already imported rides are skipped. You can stop or retry without losing saved rides.</p>':
 '<p class="small muted">Connect your own private Garmin relay. Your Garmin Personal API key stays in the relay’s encrypted secret settings, not in this app.</p><div class="sync-fields"><label for="relayURL">Private relay URL</label><input id="relayURL" type="url" placeholder="https://your-relay.your-name.workers.dev" autocapitalize="off" spellcheck="false" autocomplete="off"><label for="pairCode">Private pairing code</label><input id="pairCode" type="password" placeholder="Your separate relay pairing code" autocomplete="off"><label class="check-line"><input type="checkbox" id="rememberPair"> Remember connection for auto-sync on future launches</label><p class="note">The pairing code grants access to your MTB activity data and is saved in browser storage if remembered. Use only your own relay. Do not enter your Garmin API key here.</p></div><button class="btn primary" data-action="connect" '+(syncBusy?'disabled':'')+'>Connect &amp; sync</button>')+
 '<p id="garminStatus" class="note" role="status">'+escape(syncStatus||'Personal test only. Sync requires Garmin Connect and an internet connection; no background sync when the app is closed.')+'</p></div>';
}
function fold(label,content,open=false,key=''){return '<details class="fold" '+(key?'data-fold="'+key+'" ':'')+(open?'open':'')+'><summary>'+label+'</summary>'+content+'</details>';}
const openSourceFolds=new Set();
function detailFold(label,content,key){return content?fold(label,content,openSourceFolds.has(key),key):'';}
function sources(){
 const connected=!!garminAccount;
 const importCard='<div class="card"><div class="row"><div><h2>Activity files</h2><p class="small muted">FIT, GPX, TCX, gzip and ZIP</p></div><button class="btn primary" data-import>Import</button></div></div>';
 const prefs='<div class="card settings-list"><div class="row"><div><strong>Home dashboard</strong><p class="small muted">Select metrics and cards</p></div><button class="btn ghost" data-action="localCustomize">Customize</button></div><div class="rule"></div><div class="row"><div><strong>Display units</strong><div class="small muted">Distance, ascent and speed</div></div><button class="btn ghost" data-action="units">'+(units==='imperial'?'mi / ft':'km / m')+'</button></div><div class="rule"></div><div class="row"><div><strong>Automatic trail lookup</strong><div class="small muted">'+(trailPermission==='yes'?'Enabled':trailPermission==='no'?'Paused':'Permission required')+'</div></div><button class="btn ghost" data-action="trailPermission">'+(trailPermission==='yes'?'Pause':'Allow')+'</button></div></div>';
 const install='<div class="card"><p class="small muted">On iPhone, open in Safari, choose Share → Add to Home Screen. App files may be cached after the first online visit. Ride recording requires a visible mobile app.</p></div>';
 const storage='<div class="card"><div class="row"><div><strong>Local storage</strong><div class="small muted">'+(storageOK?'Saved in this browser':'Session only')+' · '+rides.length+' rides</div></div><button class="btn ghost danger" data-action="clear">Clear rides</button></div><p class="note">Rides are local to each browser or installed web app. Keep original activity files; clearing browser data may delete local rides. This is not a cross-device cloud library.</p><a href="./privacy.html" class="small">Privacy policy</a></div>';
 main.innerHTML='<div class="detail-heading"><h1>Sources & settings</h1><p class="sub">Import and manage your local ride data.</p></div>'+importCard+fold('Strava archive import',stravaCard(),openSourceFolds.has('strava'),'strava')+fold('Garmin Connect'+(connected?' · Connected':''),accountCard(),openSourceFolds.has('garmin')||!!garminAccount||!!accountStatus,'garmin')+fold('Advanced · personal Garmin history'+(connection?' · Connected':''),garminCard(),openSourceFolds.has('personal-garmin')||!!connection||!!syncStatus,'personal-garmin')+prefs+fold('Sensor inspector',sensorCard(),openSourceFolds.has('sensors'),'sensors')+(layout.canRecord?fold('Install on iPhone',install,false,'install'):'')+fold('Storage & privacy',storage,openSourceFolds.has('storage'),'storage')+'<p class="note">No paid integrations enabled. Strava supports user-exported archives; Garmin uses the existing personal relay or invited account pilot.</p>';
}
function stravaCard(){return '<div class="card strava-card"><div class="row wrap"><div><h2>Strava</h2><p class="small muted">Historical rides · no paid membership required</p></div><span class="tag">Archive import</span></div><div class="rule"></div><p class="small">In Strava, open Settings → My Account → Download your account → Get Started → Request download. Download the ZIP from the email, then select it here. All supported activity files are read locally. Other sports are skipped.</p><div class="controls"><a class="btn ghost" href="https://www.strava.com/settings" target="_blank" rel="noopener noreferrer">Open Strava settings ↗</a><button class="btn primary" data-action="stravaImport">Import Strava archive</button></div><label for="stravaGeneric" class="small muted">Generic cycling activities</label><select id="stravaGeneric"><option value="review">Ask before importing each unclassified ride</option><option value="skip">Skip unclassified cycling</option><option value="MTB">Mark all unclassified cycling as MTB (only if appropriate)</option><option value="eMTB">Mark all unclassified cycling as e-MTB (only if appropriate)</option></select><p class="note">Direct account sign-in and new ride auto-sync are not enabled. Strava requires a developer subscription and permission for permanent combined ride analytics. Record new rides directly in Syber Trails for free, or import individual GPX/FIT files.</p><a class="small" href="https://support.strava.com/en-us/articles/15401919-how-do-i-export-my-strava-data" target="_blank" rel="noopener noreferrer">Strava export instructions</a></div>';}
function source(icon,name,desc){return '<div class="card source-card"><div class="source-icon">'+icon+'</div><div class="source-copy"><strong>'+name+'</strong><p class="small muted">'+desc+'</p><span class="tag demo">Not connected</span></div></div>';}
function canvas(el){if(!el)return null;const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return null;const dpr=Math.min(2,window.devicePixelRatio||1);el.width=w*dpr;el.height=h*dpr;const c=el.getContext('2d');c.scale(dpr,dpr);return {c,w,h};}
function message(c,w,h,t){c.fillStyle='#9db0a5';c.font='14px system-ui';c.textAlign='center';c.fillText(t,w/2,h/2);}
function routeLegend(r){
 if(r.origin==='demo')return '';
 const {legend,coverage}=routeColors(r);
 return '<div class="trail-route-legend" aria-label="Trail colors">'+legend.map(x=>'<div class="route-legend-item"><i style="background:'+x.color+'"></i><span>'+escape(x.name)+'</span><strong>'+dist(x.metres)+' '+du()+'</strong></div>').join('')+
 (coverage<.999?'<div class="route-legend-item neutral"><i style="background:'+UNMATCHED_COLOR+'"></i><span>'+ (legend.length?'Unidentified sections':needsNaming(r)?'Trail names pending':'Unidentified trail')+'</span><strong>'+ (legend.length?present((1-Math.min(1,coverage))*100)+'%':'')+'</strong></div>':'')+'</div>';
}
function drawChart(el,r,field,other=null){const box=canvas(el);if(!box)return;const {c,w,h}=box;let lines=[r,...(other?[other]:[])];let data=lines.map(r=>r.points.filter(x=>Number.isFinite(x[field])&&Number.isFinite(x.d)).map(x=>[x.d,x[field]*(field==='alt'&&units==='imperial'?3.28084:1)]));let vals=data.flat();if(vals.length<2){message(c,w,h,'Data unavailable');return;}let min=vals.reduce((s,x)=>Math.min(s,x[1]),Infinity),max=vals.reduce((s,x)=>Math.max(s,x[1]),-Infinity);max=Math.max(min+1,max);let length=vals.reduce((s,x)=>Math.max(s,x[0]),1),pad={l:45,r:10,t:14,b:28},pw=w-pad.l-pad.r,ph=h-pad.t-pad.b;
 let x=v=>pad.l+v/length*pw,y=v=>pad.t+(max-v)/(max-min)*ph;c.font='11px system-ui';c.textAlign='right';for(let i=0;i<=3;i++){let v=max-(max-min)*i/3,yy=y(v);c.strokeStyle='#31463a';c.lineWidth=1;c.beginPath();c.moveTo(pad.l,yy);c.lineTo(w-pad.r,yy);c.stroke();c.fillStyle='#9db0a5';c.fillText(Math.round(v),pad.l-5,yy+4);}
 for(let i=0;i<=3;i++){c.textAlign=i===0?'left':i===3?'right':'center';let v=length*i/3;c.fillText(dist(v)+' '+du(),x(v),h-9);}
 data.forEach((p,i)=>{if(p.length<2)return;c.beginPath();p.forEach(([a,b],j)=>j?c.lineTo(x(a),y(b)):c.moveTo(x(a),y(b)));c.strokeStyle=i?'#75c7f6':field==='hr'?'#e9ac6b':'#bbf86b';c.lineWidth=2.4;c.lineJoin='round';c.stroke();});}
function drawAll(){
 if(page==='Explore'&&!localView())premium.draw();
 if(page==='Record'&&!localView()){recorder.update();return;}
 const r=detailRide||current();
 if($('#replayCanvas')||$('#homeRoute')){
  if(!replayMounted&&$('#replayCanvas')&&replaySamples(r).length>=2){
   replayMounted=true;replayRideId=r.id;disposeReplay=mountReplay(main,r,{speed:x=>Number.isFinite(x)?speed(x)+' '+su():'—',alt:x=>Number.isFinite(x)?elev(x)+' '+eu():'—',dist:x=>Number.isFinite(x)?dist(x)+' '+du():'—'},replayState,ghostCandidates(r));replayState=null;
  }
  if($('#homeRoute'))drawHomeRoute(r);
 }
 if($('#elevation')||$('#heart')||$('#grit')||$('#flow')){drawChart($('#elevation'),r,'alt');drawChart($('#heart'),r,'hr');drawChart($('#grit'),r,'grit');drawChart($('#flow'),r,'flow');}
 if(!detailRide&&!historyMounted&&$('#historyMap')&&rides.length){historyMounted=true;disposeHistory=mountHistoryMap(main,rides,id=>openRide(id));}
 if(page==='Compare'){let a=all().find(r=>r.id===compareA),b=all().find(r=>r.id===compareB);if(a&&b)drawChart($('#compareChart'),a,'alt',b);}
}
let importBusy=false, syncBusy=false, historyBusy=false,historyStop=false,syncStatus='', connection=loadConnection(), lastAttempt=0, generation=0;
let garminAccount=loadAccount(),accountStatus='',accountBusy=false,accountConnecting=false,accountLastAttempt=0,homeRefreshing=false;
let stravaImportMode=false, genericChoice='review',importStop=false;
const premium=makePremiumUI({root:main,getRides:()=>rides,getCurrent:current,getGroups,format:()=>({dist:x=>dist(x)+' '+du(),speed:x=>speed(x)+' '+su(),elev:x=>elev(x)+' '+eu()}),imperial:()=>units==='imperial',go,render,notify:toast,canRecord:()=>layout.canRecord,restoreRides:async incoming=>{if(syncBusy||importBusy||recorder.active()||!storageOK)throw Error('Finish current operation and enable local storage before restoring.');importBusy=true;try{let n=0;for(const r of incoming){if(rides.some(x=>captureContains(x,r.id)||captureContains(r,x.id))||sameRide(r))continue;await transact('readwrite',s=>s.put(r));rides.push(r);n++;}rides.sort((a,b)=>b.points[0].t-a.points[0].t);await combineExisting();return n;}finally{importBusy=false;}}});
const recorder=makeRecorder({root:main,getSavedRides:()=>rides,getPlan:premium.active,imperial:()=>units==='imperial',fmt:()=>({dist:x=>dist(x)+' '+du(),speed:x=>speed(x)+' '+su(),elev:x=>elev(x)+' '+eu()}),isBusy:()=>importBusy||syncBusy||accountConnecting,notify:toast,onSave:async r=>{
 if(!storageOK)return false;
 try{const merged=await combineIncoming(r);if(merged){scheduleAfterRecording();queueNaming();return true;}}catch{return false;}
 const old=sameRide(r);if(old&&storageOK){
  if(attachComparison(old,r)){try{await transact('readwrite',st=>st.put(old));}catch{return false;}}
  selected=old.id;scheduleAfterRecording();return true;
 }
 if(!storageOK)return false;
 // Save the draft to the existing library before deleting the recovery copy.
 try{await transact('readwrite',st=>st.put(r));}catch{return false;}
 rides.push(r);rides.sort((a,b)=>b.points[0].t-a.points[0].t);selected=r.id;scheduleAfterRecording();queueNaming();return true;
}});

async function importFiles(files,options={}){
 if(importBusy||syncBusy||recorder.active()){toast('Pause recording or wait for the current import/sync.');return;}
 importBusy=true;importStop=false;let inserted=0,skipped=0,audited=0,paired=0,failed=0,firstError='',processed=0;
 const status=()=>{const el=$('#importProgress');if(el)el.textContent=processed+' activities checked · '+inserted+' imported · '+skipped+' skipped · '+failed+' issues';};
 const error=e=>{failed++;if(!firstError)firstError=String(e).slice(0,180);};
 main.insertAdjacentHTML?.('afterbegin','<div id="importProgressBox" class="card import-progress"><div id="importProgress" role="status">Reading selected files…</div><button class="btn ghost" data-action="stopImport">Stop after current activity</button></div>');
 try{
  fileLoop:for(const f of files){
   try{
    for await(const entry of importEntries(f,{strava:options.strava})){
     if(importStop)break fileLoop;
     processed++;
     try{
      if(entry.skip){skipped++;continue;}if(entry.error)throw Error(entry.error);
      let r=await parseActivity(entry.bytes,entry.name,entry.meta,entry.archive);
      if(r.kind==='Other'){skipped++;continue;}
      if(r.kind==='Review'){
       const choice=options.generic&&options.generic!=='review'?options.generic:await askReview(r);
       if(choice==='skip'){skipped++;continue;}r.kind=choice;
      }
      const merged=await combineIncoming(r);if(merged){paired++;continue;}
      const existing=sameRide(r);
      if(existing){if(r.sensorAudit&&!hasAudit(existing)){await updateAudit(existing,r);audited++;}else skipped++;continue;}
      if(!storageOK&&entry.archive)throw Error('Local storage unavailable. Archive import stopped.');
      await save(r);selected=r.id;inserted++;
      if(!storageOK&&entry.archive){error('Local storage unavailable; stopped archive import. Export original files and retry.');break fileLoop;}
     }catch(e){error(e.message);}
     finally{status();if(processed%8===0)await new Promise(resolve=>setTimeout(resolve,0));}
    }
   }catch(e){error(f.name+': '+e.message);}
  }
 }finally{importBusy=false;fileInput.value='';stravaImportMode=false;genericChoice='review';if(inserted)selected=rides[0].id;render();toast((importStop?'Import stopped · ':'')+inserted+' imported · '+audited+' sensor audits updated'+(paired?' · '+paired+' phone/watch outing(s) combined':'')+' · '+skipped+' skipped'+(failed?' · '+failed+' issue(s): '+firstError:''));}
}
function sameRide(r){return rides.find(x=>{
 if(captureContains(x,r.id))return true;
 if(x.captureSources)return false;
 const cross=(x.origin==='phone-recorded')!==(r.origin==='phone-recorded');if(cross)return false;
 return Math.abs(x.points[0].t-r.points[0].t)<8&&Math.abs((x.session?.dist??x.points.at(-1).d)-(r.session?.dist??r.points.at(-1).d))<40;
 });}
async function syncGarmin({manual=false,stay=false,history=false}={}){
 if(!connection||importBusy||syncBusy)return;
 if(!navigator.onLine){if(manual)toast('No internet connection.');return;}
 if(history&&!storageOK){toast('Local storage is unavailable. History import requires persistent storage.');return;}
 if(!manual&&(document.visibilityState!=='visible'||Date.now()-lastAttempt<POLL_MS))return;
 const cfg=connection,gen=generation;syncBusy=true;historyBusy=history;historyStop=false;lastAttempt=Date.now();
 const status=msg=>{syncStatus=msg;const el=$('#garminStatus');if(el)el.textContent=msg;};
 status(history?'Scanning Garmin ride history…':'Checking Garmin Connect…');if(page==='Sources'||page==='Sensors')render();
 let added=0,skipped=0,renamed=0,audited=0,paired=0,failures=[],scanned=0,eligible=0,complete=false,rateLimited=false,verified=false,offset=0;
 const seenPages=new Set();
 try{
   pages: while(true){
   if(gen!==generation||history&&historyStop)break;
   let list,next=null;
   if(history){
     const result=await listActivityPage(cfg,offset);
     if(seenPages.has(result.pageTag)&&result.scanned){failures.push('Garmin repeated a history page; stopped safely.');break;}
     seenPages.add(result.pageTag);scanned+=result.scanned;list=result.activities;next=result.next;
   }else list=await listActivities(cfg);
   verified=true;eligible+=list.length;
   if(gen!==generation)return;
   for(const a of list){
     if(gen!==generation||history&&historyStop)break pages;
     if(history)status('History: '+scanned+' cycling entries scanned · '+added+' new · '+skipped+' existing');
     if(history&&!storageOK){failures.push('Local storage unavailable; stopped history import.');break pages;}
     const stored=rides.find(r=>r.garminActivityId===a.id);
     if(stored&&hasAudit(stored)){if(a.name&&stored.garminName!==a.name){stored.garminName=a.name;renamed++;if(storageOK)try{await transact('readwrite',s=>s.put(stored));}catch{storageOK=false;}}skipped++;continue;}
     try{
       const f=await downloadActivity(cfg,a);
       if(gen!==generation||history&&historyStop)break pages;
       let found=false;
       for(const entry of await extractFiles(f.bytes,f.name)){
         if(gen!==generation||history&&historyStop)break;
         const r=parseFIT(entry.bytes,entry.name);
         if(!['MTB','eMTB','Review'].includes(r.kind))continue;
         if(r.kind==='Review')r.kind=a.type;
         r.garminActivityId=a.id;r.origin='garmin-sync';r.source='Garmin Connect';if(a.name)r.garminName=a.name;
         const merged=stored?null:await combineIncoming(r);
         if(merged){paired++;found=true;break;}
         const existing=stored||sameRide(r);
         if(existing){if(!hasAudit(existing)){existing.sensorAudit=r.sensorAudit;audited++;}existing.garminActivityId=a.id;if(a.name&&existing.garminName!==a.name){existing.garminName=a.name;renamed++;}if(storageOK)try{await transact('readwrite',s=>s.put(existing));}catch{storageOK=false;}skipped++;}
         else{await save(r);added++;}
         found=true;break;
       }
       if(!found)failures.push('Activity '+a.date+' did not contain a supported MTB FIT file.');
     }catch(e){failures.push(e.message);if(e.message.toLowerCase().includes('rate limit')){rateLimited=true;break pages;}}
     if(history)await new Promise(resolve=>setTimeout(resolve,1000));
   }

   if(gen!==generation||history&&historyStop)break;
   if(history&&!storageOK){failures.push('Local storage unavailable; stopped history import.');break;}
   if(!history||next===null){complete=true;break;}
   offset=next;
   status('History: '+scanned+' cycling entries scanned · '+added+' new · '+skipped+' existing');
   await new Promise(resolve=>setTimeout(resolve,500));
   }
 }catch(e){if(gen===generation){failures.push(e.message);if(e.message.toLowerCase().includes('rate limit'))rateLimited=true;}}
 finally{
   syncBusy=false;historyBusy=false;
   if(gen===generation){lastAttempt=Date.now();
     if(verified){cfg.lastSuccess=Date.now();if(!persistConnection(cfg))failures.push('Connection could not be remembered.');}
     const summary=added+' new ride'+(added===1?'':'s')+' · '+skipped+' already imported'+(renamed?' · '+renamed+' Garmin names updated':'')+(audited?' · '+audited+' sensor audits updated':'')+(paired?' · '+paired+' phone/watch outing(s) combined':'');
     syncStatus=history?(complete?'History scan complete: ':historyStop?'History import stopped: ':rateLimited?'Garmin rate limit reached. Try again later: ':'History import incomplete: ')+scanned+' cycling entries scanned · '+summary:summary;
     if(!eligible&&complete)syncStatus=history?'History scan complete. No explicitly labelled MTB rides found.':'Connected. No explicitly labelled MTB rides found in recent Garmin cycling activity.';
     if(failures.length)syncStatus+=' · '+failures.length+' issue(s): '+failures[0];
     if(added&&manual&&!stay&&!history){if(page==='Home'&&!localView())selected=rides[0].id;render();}else if(page==='Sources'||page==='Sensors'||added||renamed||audited||paired)render();else queueNaming();
     if(manual||added)toast(syncStatus);
   }
 }
}
async function connectGarmin(){
 if(syncBusy||importBusy)return;
 const url=validRelay($('#relayURL')?.value),code=$('#pairCode')?.value.trim(),remember=$('#rememberPair')?.checked;
 if(!url||!validCode(code)){toast('Enter your HTTPS workers.dev URL and private pairing code (at least 24 characters).');return;}
 connection={url,code,remember,lastSuccess:0};generation++;lastAttempt=0;
 await syncGarmin({manual:true});
 if(connection&&connection.lastSuccess===0){connection=null;persistConnection(null);if(page==='Sources')render();}
}
function disconnectGarmin(){
 generation++;connection=null;persistConnection(null);lastAttempt=0;syncStatus='Disconnected. Saved rides remain on this device.';render();
}
async function accountConnect(){
 if(syncBusy||importBusy||accountConnecting)return;
 accountConnecting=true;
 try{const url=await beginAccount($('#rememberGarminAccount')?.checked===true);accountStatus='Continue on Garmin’s website.';window.location.assign(url);}
 catch{accountStatus='Unable to start sign-in. Use a browser that allows session storage.';accountConnecting=false;render();toast(accountStatus);}
}
async function receiveAccount(){
 if(!accountReturn)return;
 page='Sources';accountConnecting=true;accountStatus='Completing Garmin authorization…';render();
 try{const {account,remember}=await completeAccount(accountReturn);garminAccount=account;const saved=storeAccount(account,remember);accountStatus=saved?'Garmin sign-in complete. Checking new rides…':'Garmin sign-in complete. Browser storage unavailable; connection is session-only.';}
 catch(e){accountStatus=e.message;toast(accountStatus);}
 finally{accountConnecting=false;render();}
}
async function syncAccount({manual=false}={}){
 if(!garminAccount||syncBusy||importBusy||accountConnecting)return;
 if(!navigator.onLine){if(manual)toast('No internet connection.');return;}
 if(!manual&&(document.visibilityState!=='visible'||Date.now()-accountLastAttempt<POLL_MS))return;
 if(!storageOK){accountStatus='Local ride storage is unavailable. New rides have not been imported.';if(page==='Sources')render();if(manual)toast(accountStatus);return;}
 const cfg=garminAccount;let added=0,skipped=0,paired=0,errors=[],cursor='',pending=0,failed=0,delivery=true;
 syncBusy=true;accountBusy=true;accountLastAttempt=Date.now();accountStatus='Checking new Garmin rides…';if(page==='Sources')render();
 try{
   do{
     const inbox=await accountRides(cfg,cursor);if(inbox.session)saveRenewal(cfg,inbox.session);pending=inbox.pending;failed=inbox.failed;delivery=inbox.delivery;cfg.lastSuccess=Date.now();
     for(const a of inbox.activities){
       if(!storageOK)throw Error('Local storage unavailable; stopped importing.');
       if(rides.some(r=>r.garminActivityId===a.id&&hasAudit(r))){skipped++;continue;}
       try{
         const file=await accountFIT(cfg,a),r=parseFIT(file.bytes,file.name);
         if(!['MTB','eMTB','Review'].includes(r.kind))throw Error('Ride did not contain an eligible MTB FIT.');
         if(r.kind==='Review')r.kind=a.type;
         r.garminActivityId=a.id;r.origin='garmin-account';r.source='Garmin Connect';if(a.name)r.garminName=a.name;
         const merged=await combineIncoming(r);
         if(merged){paired++;continue;}
         const old=rides.find(x=>x.garminActivityId===a.id)||sameRide(r);
         if(old){
           // Preserve local/manual and personal-relay rides. Only enrich missing sensor audit and ID, as before.
           if(!old.garminActivityId)old.garminActivityId=a.id;
           if(!hasAudit(old))await updateAudit(old,r);
           else if(storageOK)try{await transact('readwrite',s=>s.put(old));}catch{storageOK=false;}
           skipped++;continue;
         }
         await save(r);added++;
         if(!storageOK)throw Error('Local ride storage is unavailable.');
       }catch(e){if(e.status===401||e.status===409||!storageOK)throw e;errors.push(e.message);}
     }
     cursor=inbox.next;
   }while(cursor!==null);
   accountStatus=(delivery?'': 'New ride delivery is paused. ')+(added||skipped||paired?added+' new ride'+(added===1?'':'s')+' · '+skipped+' already imported'+(paired?' · '+paired+' phone/watch outing(s) combined':''):'Connected. No new MTB rides in your private inbox.')+(pending?' · '+pending+' awaiting processing':'')+(failed?' · '+failed+' file(s) unavailable':'')+(errors.length?' · '+errors.length+' import issue(s): '+errors[0]:'');
 }catch(e){
   if(e.status===401){garminAccount=null;storeAccount(null,false);accountStatus='Garmin sign-in expired or access was withdrawn. Reconnect once. Saved local rides are unchanged.';}
   else{cfg.lastSuccess=0;accountStatus=(added?added+' new ride(s) imported. ':'')+e.message;}
 }finally{syncBusy=false;accountBusy=false;accountLastAttempt=Date.now();if(page==='Sources'||page==='Sensors'||added||paired)render();else queueNaming();if(manual||added||paired)toast(accountStatus);}
}
async function accountEnd(disconnect){
 if(!garminAccount||syncBusy||importBusy||accountConnecting)return;
 if(disconnect&&!confirm('Disconnect Garmin everywhere and delete the private server inbox? Saved local rides remain on this device.'))return;
 accountConnecting=true;accountStatus=disconnect?'Disconnecting Garmin…':'Signing out…';render();
 try{await endAccount(garminAccount,disconnect);garminAccount=null;storeAccount(null,false);accountStatus=disconnect?'Garmin disconnected and server inbox removed. Saved local rides remain.':'Signed out on this browser. Garmin authorization remains active.';}
 catch(e){if(e.status===401){garminAccount=null;storeAccount(null,false);accountStatus='Session expired. To revoke Garmin authorization, use Manage Garmin permissions.';}else accountStatus=e.message;}
 finally{accountConnecting=false;render();toast(accountStatus);}
}
async function syncHome(){
 if(homeRefreshing||syncBusy||importBusy||accountConnecting||recorder.active()){toast('A ride recording or import/sync is already in progress.');return;}
 if(!navigator.onLine){toast('No internet connection. Pull again when online.');return;}
 if(!connection&&!garminAccount){toast('Connect Garmin in '+(layout.mobile?'More → Sources & settings':'Settings')+' to sync rides.');return;}
 homeRefreshing=true;
 const count=rides.length;
 try{
  if(garminAccount)await syncAccount({manual:true});
  if(connection)await syncGarmin({manual:true,stay:true});
  if(page==='Home'&&rides.length>count)selected=rides[0]?.id;
 }finally{homeRefreshing=false;if(page==='Home')render();}
}
async function pollConnections(){if(homeRefreshing||accountConnecting||recorder.active())return;await syncAccount();if(!homeRefreshing)await syncGarmin();}
function askReview(r){return new Promise(resolve=>{const dialog=$('#review');$('#reviewText').textContent=r.name+' · '+date(r.points[0].t);dialog.returnValue='skip';dialog.addEventListener('close',()=>resolve(dialog.returnValue||'skip'),{once:true});dialog.showModal();});}
async function deleteRide(id){if(syncBusy||importBusy){toast('Wait for the active import or sync to finish.');return;}if(!confirm(rides.find(r=>r.id===id)?.captureSources?'Delete this combined outing and both decoded recordings from this browser?':'Delete this imported ride from this browser?'))return;if(storageOK)try{await transact('readwrite',s=>s.delete(id));}catch{toast('Could not delete saved ride.');return;}rides=rides.filter(r=>r.id!==id);selected=null;render();}
document.addEventListener('click',async e=>{let b=e.target.closest('button');if(!b)return;if(b.dataset.premium){await premium.handle(b.dataset.premium,b);return;}if(b.dataset.action==='homeSync'){await syncHome();return;}if(b.dataset.action==='resetDashboard'){dashboardPrefs=writePreferences(globalThis.localStorage,layoutName(),normalizePreferences(null,layoutName()));render();return;}if(b.dataset.record){if(!layout.canRecord)return;await recorder.action(b.dataset.record);return;}if(b.dataset.action==='stravaImport'){if(importBusy||syncBusy||recorder.active()){toast('Pause recording or wait for the current import/sync.');return;}stravaImportMode=true;genericChoice=$('#stravaGeneric')?.value||'review';fileInput.click();return;}if(b.dataset.action==='stopImport'){importStop=true;b.disabled=true;return;}if(b.dataset.action==='separateCaptures'){await separateCaptures(current());return;}if(b.dataset.action==='exportCombinedEvidence'){exportCombinedEvidence(current());return;}if(b.dataset.action==='exportPhoneCapture'||b.dataset.action==='exportFITCapture'){try{const r=current().captureSources?.[b.dataset.action==='exportPhoneCapture'?'phone':'fit'];if(r)downloadGPX(r);}catch(e){toast(e.message);}return;}if(b.dataset.action==='exportRideGPX'){try{downloadGPX(current());}catch(e){toast(e.message);}return;}if(b.dataset.page){if(b.dataset.page==='Trails'){trailGroupId=null;trailAttemptId=null;}go(b.dataset.page);}else if(b.dataset.trailattempt)openTrailAttempt(b.dataset.trailattempt);else if(b.dataset.trailgroup){const g=getGroups().find(x=>x.id===b.dataset.trailgroup);if(g)openTrailAttempt(g.latest.id);}else if(b.dataset.action==='sensorInspector'){if(b.dataset.auditride)auditRideId=b.dataset.auditride;if(page==='Sensors'&&!localView())render();else openLocal('sensor',b.dataset.auditride||auditRideId);}else if(b.dataset.action==='auditSync'){if(garminAccount)await syncAccount({manual:true});else if(connection)await syncGarmin({manual:true,stay:true});else toast('Connect Garmin from Sources & settings first.');}else if(b.dataset.action==='exportSensorAudit')exportSensorAudit();else if(b.dataset.highlighttime)disposeReplay.seek?.(Number(b.dataset.highlighttime));else if(b.dataset.action==='localBack'){backLocal();}else if(b.dataset.action==='localCustomize'){openLocal('customize');}else if(b.dataset.action==='localAnalysis'){openRide(current().id);}else if(b.dataset.action==='localReplay'){openLocal('replay',current().id);}else if(b.dataset.action==='rename')void renameRide(current());else if(b.dataset.action==='resetName')void resetRideName(current());else if(b.dataset.action==='trailPermission')toggleTrailPermission();else if(b.id==='importTop'||b.hasAttribute('data-import')){if(recorder.active()){toast('Pause recording before importing.');return;}stravaImportMode=false;genericChoice='review';fileInput.click();}else if(b.dataset.open)openRide(b.dataset.open);else if(b.dataset.delete)deleteRide(b.dataset.delete);else if(b.dataset.action==='accountConnect')await accountConnect();else if(b.dataset.action==='accountSync')await syncAccount({manual:true});else if(b.dataset.action==='accountSignOut')await accountEnd(false);else if(b.dataset.action==='accountDisconnect')await accountEnd(true);else if(b.dataset.action==='connect')await connectGarmin();else if(b.dataset.action==='sync')await syncGarmin({manual:true});else if(b.dataset.action==='syncHistory')await syncGarmin({manual:true,stay:true,history:true});else if(b.dataset.action==='stopHistory'){historyStop=true;b.disabled=true;const el=$('#garminStatus');if(el)el.textContent='Stopping after the current request…';}else if(b.dataset.action==='disconnect')disconnectGarmin();else if(b.dataset.action==='units'){units=units==='imperial'?'metric':'imperial';try{localStorage.setItem('syber-units',units);}catch{}render();}else if(b.dataset.action==='clear'&&!syncBusy&&!importBusy&&confirm('Clear all imported rides from this browser?')){if(storageOK)try{await transact('readwrite',s=>s.clear());}catch{toast('Could not clear stored rides.');return;}rides=[];selected=null;render();}});
document.addEventListener('input',e=>{if(e.target.id!=='rideSearch')return;rideSearch=e.target.value;const caret=e.target.selectionStart;const old=e.target;rideList();const next=$('#rideSearch');next?.focus?.();try{next?.setSelectionRange(caret,caret);}catch{} });
document.addEventListener('change',e=>{if(premium.onChange(e))return;if(e.target.dataset?.dashOption){const group=e.target.dataset.dashOption;if(['metrics','panels'].includes(group)){const items=new Set(dashboardPrefs[group]);e.target.checked?items.add(e.target.value):items.delete(e.target.value);dashboardPrefs=writePreferences(globalThis.localStorage,layoutName(),{...dashboardPrefs,[group]:[...items]});}return;}if(e.target.id==='rideSearch'){rideSearch=e.target.value.trim();render();return;}if(e.target===fileInput)importFiles([...fileInput.files],{strava:stravaImportMode,generic:genericChoice});else if(e.target.id==='auditRide'){auditRideId=e.target.value;render();}else if(e.target.id==='homeRide'){selected=e.target.value;render();}else if(e.target.id==='namePreference'){namePreference=e.target.value;try{localStorage.setItem('syber-name-priority',namePreference);}catch{}render();}else if(e.target.id==='trendKind'){trendKind=e.target.value;render();}else if(e.target.id==='compareA'){compareA=e.target.value;render();}else if(e.target.id==='compareB'){compareB=e.target.value;render();}});

document.addEventListener('toggle',e=>{const key=e.target?.dataset?.fold;if(key){if(e.target.open)openSourceFolds.add(key);else openSourceFolds.delete(key);}if(e.target.open)requestAnimationFrame(()=>{drawAll();disposeReplay.redraw?.();disposeHistory.redraw?.();});},true);
function rideName(r){return rideTitle(r,namePreference).name;}
function nameSource(r){return rideTitle(r,namePreference).source;}
let namePreference='trail',namingBusy=false,lastNameAttempt=0,namingStatus='',namingRideId='',trendKind='MTB',namingTimer=0;
const nameAttempts=new Map(),retryMS=15*60*1000;let trailPermission=null;
try{const saved=localStorage.getItem('syber-trail-permission-v2');trailPermission=saved==='yes'||saved==='no'?saved:(localStorage.getItem('syber-auto-trails')==='yes'?'yes':null);const p=localStorage.getItem('syber-name-priority');if(['trail','garmin','location'].includes(p))namePreference=p;}catch{}
const namingConsent='Syber Trails automatically names your rides using public GIS map data. Rounded map areas are requested from USGS, USDA, National Park Service, BLM, Census, regional GIS and OpenStreetMap. Your detailed GPS trace, FIT files, heart rate and Garmin credentials stay on your device. You can pause lookup in Sources.';
function preferenceControl(){return '<label class="tiny muted" for="namePreference">Ride title priority</label><select id="namePreference" aria-label="Ride title priority">'+[['trail','Mapped trail / park first'],['garmin','Garmin Connect name first'],['location','Park / location first']].map(([v,l])=>'<option value="'+v+'" '+(v===namePreference?'selected':'')+'>'+l+'</option>').join('')+'</select>';}
function savePermission(v){trailPermission=v;try{localStorage.setItem('syber-trail-permission-v2',v);}catch{}}
function toggleTrailPermission(){if(trailPermission==='yes'){savePermission('no');clearTimeout(namingTimer);}else if(confirm(namingConsent)){savePermission('yes');nameAttempts.clear();}render();}
function needsNaming(r){return r.origin!=='demo'&&!!trailBounds(r)&&(r.trailMatch?.version!==NAMING_VERSION||!Array.isArray(r.trailMatch?.segments)||r.trailMatch.retryable);}
function readyAt(r){return Math.max(nameAttempts.get(r.id)||0,r.trailMatch?.version===NAMING_VERSION&&r.trailMatch.retryable?(r.trailMatch.checked||0)+retryMS:0);}
function namingProgress(){const gps=rides.filter(r=>trailBounds(r)),done=gps.filter(r=>!needsNaming(r)),matched=gps.filter(r=>r.trailMatch?.title||r.trailMatch?.location);return {total:gps.length,done:done.length,matched:matched.length};}
function bulkNameCard(){
 if(!rides.length)return '';
 const p=namingProgress(),pc=p.total?Math.round(p.done/p.total*100):100;
 return '<div class="card bulk-names"><div class="row"><h2>Automatic trail names</h2><span class="tag">'+(trailPermission==='no'?'Paused':namingBusy?'Matching…':p.done<p.total?'Updating':'Up to date')+'</span></div><div class="small muted">'+p.matched+' of '+p.total+' GPS rides have a mapped trail or location</div><div class="bar name-progress"><div style="width:'+pc+'%;background:var(--accent)"></div></div><div class="tiny muted">'+p.done+' / '+p.total+' checked · '+(trailPermission==='no'?'Enable in Sources':!navigator.onLine?'Waiting for connection':namingBusy?escape(namingStatus):p.done<p.total?'Processing in the background while open':'All eligible rides checked')+'</div><div class="name-settings">'+preferenceControl()+'</div></div>';
}
function queueNaming(){
 clearTimeout(namingTimer);
 if(namingBusy||syncBusy||importBusy||recorder.active()||document.visibilityState!=='visible'||!navigator.onLine||trailPermission==='no')return;
 const pending=[current(),...rides].filter(needsNaming);
 if(!pending.length)return;
 if(trailPermission===null){
  namingTimer=setTimeout(()=>{if(trailPermission!==null||document.visibilityState!=='visible')return;savePermission(confirm(namingConsent)?'yes':'no');render();},250);return;
 }
 const now=Date.now(),r=pending.find(r=>readyAt(r)<=now);
 if(!r){const earliest=Math.min(...pending.map(readyAt));namingTimer=setTimeout(queueNaming,Math.max(1000,earliest-now));return;}
 namingTimer=setTimeout(()=>identifyCurrent(r),Math.max(50,10050-(now-lastNameAttempt)));
}
async function renameRide(r){
 if(r.origin==='demo')return;const v=prompt('Custom ride name (maintained even after automatic updates):',rideName(r));if(v===null)return;const name=cleanName(v);if(!name){toast('Enter a nonempty ride name.');return;}r.manualName=name;await persistName(r);render();
}
async function resetRideName(r){if(!r.manualName)return;delete r.manualName;await persistName(r);render();}
async function persistName(r){if(storageOK)try{await transact('readwrite',st=>st.put(r));}catch{toast('Name could not be saved permanently.');}}
function trailNameCard(r){
 if(r.origin==='demo')return '';
 const result=r.trailMatch;
 return '<div class="card trail-name"><div class="row"><div><h2>Detected trails &amp; ride name</h2><div class="tiny muted">Title source: '+escape(nameSource(r))+'</div></div><span class="tag">'+(trailPermission==='no'?'Lookup paused':namingBusy&&namingRideId===r.id?'Matching…':needsNaming(r)?'Automatic lookup':'Checked')+'</span></div>'+
 (result?.location?'<div class="trail-location"><strong>'+escape(result.location)+'</strong><div class="tiny muted">'+escape(result.locationSource||result.source||'Mapped location')+'</div></div>':'')+
 (result?.names?.length?'<div class="trail-list">'+result.names.map(x=>'<div class="row"><div><strong><i class="dot" style="background:'+(routeColors(r).colors.get(x.key)?.color||UNMATCHED_COLOR)+'"></i> '+escape(x.name)+'</strong><div class="tiny muted">'+escape(x.source||result.source||'OpenStreetMap')+'</div></div><span>'+dist(x.metres)+' '+du()+' · '+present(x.share*100)+'%</span></div>').join('')+'</div>':'')+
 (result?'<p class="note">Matched GPS distance: '+present(result.coverage*100)+'%. '+escape(result.warning||'Nearby paths may be ambiguous; unmapped sections remain unnamed.')+'</p>':'<p class="note">Match your recorded route to named public trail geometry, not just the nearest trailhead.</p>')+
 (r.garminName?'<div class="tiny muted">Garmin Connect: '+escape(r.garminName)+'</div>':'')+
 '<div class="tiny muted">Original file: '+escape(r.name)+'</div><div class="name-settings">'+preferenceControl()+'</div>'+
 '<div class="controls"><button class="btn ghost" data-action="rename">Rename manually</button>'+(r.manualName?'<button class="btn ghost" data-action="resetName">Use automatic title</button>':'')+'</div><p class="tiny muted">'+escape(namingRideId===r.id?namingStatus:namingBusy?'Identifying another ride…':'')+'</p><div class="tiny muted">Map data: USGS, USDA Forest Service, NPS, BLM, U.S. Census Bureau, regional public GIS and © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a> · ODbL</div></div>';
}
async function identifyCurrent(r){
 if(trailPermission!=='yes'||namingBusy||syncBusy||importBusy||!rides.includes(r)||!navigator.onLine||document.visibilityState!=='visible'||!needsNaming(r)){queueNaming();return;}
 namingBusy=true;namingRideId=r.id;lastNameAttempt=Date.now();nameAttempts.set(r.id,lastNameAttempt+retryMS);
 namingStatus='Looking up named trails…';if(['Home','Rides'].includes(page))render();
 try{
  const result=await identifyRide(r,fetch,x=>{namingStatus=x;if(['Home','Rides'].includes(page))render();});
  if(!rides.includes(r))return;
  // Preserve an older reliable title when a provider fails; retry missing
  // colors automatically instead of overwriting it with a worse result.
  if(!result.partial||!r.trailMatch?.title||result.title){
   if(r.trailMatch?.segments?.length&&r.trailMatch.coverage>result.coverage+.08&&result.partial){
    r.trailMatch={...r.trailMatch,version:NAMING_VERSION,retryable:true,checked:Date.now(),warning:'A map provider was unavailable; retained the earlier match.'};
   }else r.trailMatch=result;
  }
  await persistName(r);
  namingStatus=r.trailMatch.title||r.trailMatch.location?'Trail information updated.':'No confident trail match; Garmin or location/date title retained.';
 }catch(e){namingStatus='Map lookup unavailable; will retry automatically.';}
 finally{namingBusy=false;if(['Home','Rides','Trends','Sources','Trails'].includes(page))render();else queueNaming();}
}
function signed(n){return Number.isFinite(n)?(n>0?'+':'')+present(n,1):'—';}
function trailPanels(r){
 const a=trailStats(r),c=a.climb,d=a.descent,fmt=(x)=>Number.isFinite(x)?present(x,1):'—';
 const demand=a.demand===null?'—':present(a.demand*(units==='imperial'?1.609344*3.28084:1));
 const gradeLabels=['< −10%','−10 to −3%','−3 to +3%','+3 to +10%','≥ +10%'];
 return '<h2 class="section-title">Trail signature</h2><div class="grid3">'+metric('Elevation demand',demand,eu()+'/'+du(),'Recorded ascent per '+du()+' of ride.')+metric('Steepest climb',fmt(a.steepUp),'%','Highest estimated grade over at least 50 m.')+metric('Steepest descent',fmt(a.steepDown),'%','Lowest estimated grade over at least 50 m.')+metric('Direction changes',fmt(a.turns===null?null:a.turns*(units==='imperial'?1.609344:1)),'/'+du(),'GPS turns of 45° or more across ~45 m checkpoints; not a trail difficulty rating.')+metric('Sustained climbs',present(a.segments.filter(x=>x.type==='climb').length),'sections','≥80 m, ≥5 m net elevation rise, ≥3% average gradient.')+metric('Sustained descents',present(a.segments.filter(x=>x.type==='descent').length),'sections','Same thresholds applied downhill.')+'</div>'+
 '<div class="card"><h2>Grade distribution</h2><div class="tiny muted">'+present(a.coverage*100)+'% of tracked distance has usable gradient</div><div class="bar grade-bar">'+a.bands.map((v,i)=>'<div style="width:'+100*v/Math.max(1,a.total)+'%;background:'+bands[i].color+'"></div>').join('')+'<div style="width:'+100*Math.max(0,a.total-a.known)/Math.max(1,a.total)+'%;background:#52635b"></div></div>'+
 '<div class="grade-rows">'+a.bands.map((v,i)=>'<div class="row"><div><i class="dot" style="background:'+bands[i].color+'"></i> '+bands[i].label+' <span class="tiny muted">'+gradeLabels[i]+'</span></div><strong>'+dist(v)+' '+du()+' · '+present(v/Math.max(1,a.total)*100)+'%</strong></div>').join('')+'<div class="row muted"><span>Unclassified / gaps</span><strong>'+dist(Math.max(0,a.total-a.known))+' '+du()+'</strong></div></div><p class="note">Estimated from smoothed altitude and distance. Trail surface, rocks, obstacles and jump difficulty cannot be determined from GPS alone.</p></div>'+
 '<h2 class="section-title">Climbing &amp; descending</h2><div class="grid2"><div class="card"><h2>Uphill</h2><div class="kpis">'+kpi('Climbing distance',dist(c.distance),du())+kpi('Climbing time',time(c.time),'h:mm')+kpi('Ascent rate',present(c.rate),'m/h')+kpi('Mean climb HR',present(c.hr),'bpm')+kpi('Gain per 1,000 beats',elev(c.verticalPer1000Beats),eu())+kpi('Climb speed',speed(c.speed),su())+'</div><p class="note">Gain/1,000 heartbeats is descriptive, not physiological efficiency. Requires ≥80% climb HR coverage; compare similar rides only.</p></div><div class="card"><h2>Downhill</h2><div class="kpis">'+kpi('Descending distance',dist(d.distance),du())+kpi('Descending time',time(d.time),'h:mm')+kpi('Net descent',elev(d.gain),eu())+kpi('Mean descent speed',speed(d.speed),su())+'</div><p class="note">Recorded performance, not a speed target.</p></div></div>'+
 (a.segments.length?'<div class="card trail-segments"><h2>Major trail sections</h2><div class="tiny muted">Largest net elevation changes</div>'+a.segments.slice().sort((x,y)=>Math.abs(y.change)-Math.abs(x.change)).slice(0,8).map(x=>'<div class="segment-row"><div><strong style="color:'+(x.type==='climb'?'var(--accent)':'var(--blue)')+'">'+(x.type==='climb'?'↗ Climb':'↘ Descent')+'</strong><div class="tiny muted">At '+dist(x.start)+' '+du()+' · '+dist(x.distance)+' '+du()+'</div></div><div><strong>'+signed(100*x.change/x.distance)+'%</strong><div class="tiny muted">'+(x.change>0?'+':'−')+elev(Math.abs(x.change))+' '+eu()+'</div></div><div class="right"><strong>'+speed(x.distance/x.duration)+' '+su()+'</strong><div class="tiny muted">'+Math.round(x.duration/60)+' min</div></div></div>').join('')+'</div>':'');
}
function repeatPanel(a,b){
 const m=repeatMatch(a,b),labels={'matched':'Same-direction route candidate','reverse':'Reverse-direction route','ambiguous':'Direction uncertain','different':'Different or partial routes','insufficient':'Not enough GPS data','same-record':'Same recording'};
 return '<div class="card"><h2>Repeat-route analysis</h2><strong>'+labels[m.status]+'</strong><div class="kpis">'+kpi('Ordered forward match',m.forward===null?'—':present(m.forward*100),'%')+kpi('Ordered reverse match',m.reverse===null?'—':present(m.reverse*100),'%')+'</div><p class="note">Uses ordered GPS checkpoints within 65 m, matching endpoints and similar distance. Nearby parallel trails can match; this is not exact trail identification.</p>'+
 (m.status==='matched'&&m.sameKind?'<p class="note">Elapsed-time difference (second minus first): <strong>'+signed((analyze(b).elapsed-analyze(a).elapsed)/60)+' min</strong>. Differences may reflect stops, conditions and bike setup.</p>':m.status==='matched'?'<p class="note">Bike categories differ; performance difference is not shown.</p>':'')+'</div>';
}
function trends(){
 const rr=rides.filter(r=>r.kind===trendKind&&!shortRide(r)).slice().sort((a,b)=>a.points[0].t-b.points[0].t);
 const items=rr.map(r=>({r,a:analyze(r)})),last=items.slice(-12).map(x=>({...x,t:trailStats(x.r)})),total=items.reduce((s,x)=>s+x.a.distance,0),gain=items.reduce((s,x)=>s+(x.a.ascent??0),0);
 let repeats=[];if(rr.length>1){const recent=rr.at(-1);for(const old of rr.slice(-13,-1).reverse()){const m=repeatMatch(old,recent);if(m.status==='matched'){repeats.push({old,m});if(repeats.length===5)break;}}}
 main.innerHTML='<h1>Progress over time</h1>'+'<div class="controls"><select id="trendKind" aria-label="Bike category"><option value="MTB" '+(trendKind==='MTB'?'selected':'')+'>Mountain bike</option><option value="eMTB" '+(trendKind==='eMTB'?'selected':'')+'>E-MTB</option></select></div>'+
 (!items.length?'<div class="empty">Import or sync complete '+trendKind+' rides to see your trends.</div>':'<div class="card"><div class="kpis">'+kpi('Complete rides',present(items.length),'')+kpi('Total distance',dist(total),du())+kpi('Known ascent',elev(gain),eu())+kpi('Latest ride',date(rr.at(-1).points[0].t),'')+'</div></div><h2 class="section-title">Latest '+last.length+' rides</h2><div class="card"><h2>Distance &amp; climbing</h2>'+
 last.map(x=>'<div class="trend-row"><button class="trend-link" data-open="'+escape(x.r.id)+'">'+escape(rideName(x.r))+' <span>'+date(x.r.points[0].t)+'</span></button><div class="trend-bars"><div><span style="width:'+100*x.a.distance/Math.max(1,...last.map(z=>z.a.distance))+'%"></span></div><strong>'+dist(x.a.distance)+' '+du()+'</strong><div><span style="background:var(--blue);width:'+100*(x.a.ascent??0)/Math.max(1,...last.map(z=>z.a.ascent??0))+'%"></span></div><strong>'+elev(x.a.ascent)+' '+eu()+'</strong></div><div class="tiny muted">Climb rate '+present(x.t.climb.rate)+' m/h · climb HR '+present(x.t.climb.hr)+' bpm</div></div>').join('')+'</div>'+
 '<details class="fold" data-fold="trends-repeats" '+(openSourceFolds.has('trends-repeats')?'open':'')+'><summary>Repeat-route history</summary>'+'<div class="card"><h2>'+escape(rideName(rr.at(-1)))+'</h2><p class="tiny muted">Recent ride compared with up to 12 earlier rides of the same bike category.</p>'+(repeats.length?repeats.map(({old,m})=>'<div class="row segment-row"><div><strong>'+escape(rideName(old))+'</strong><div class="tiny muted">'+date(old.points[0].t)+' · '+present(m.forward*100)+'% ordered match</div></div><div class="right"><strong>'+signed((analyze(rr.at(-1)).elapsed-analyze(old).elapsed)/60)+' min</strong><div class="tiny muted">Latest minus earlier</div></div></div>').join(''):'<p class="note">No confident repeat-route candidates yet.</p>')+'</div>'+'</details>');
}
function rideTrailPanel(r){
 const groups=getGroups(),attempts=groups.flatMap(g=>g.attempts.filter(a=>a.rideId===r.id)).sort((a,b)=>a.start-b.start);
 if(r.origin==='demo')return '';
 if(!attempts.length)return '<div class="card"><h2>Individual trail performance</h2><p class="note">Named trail statistics appear automatically once map matching finds a usable section.</p></div>';
 const rows=attempts.map(a=>'<button class="trail-performance" data-trailattempt="'+escape(a.id)+'"><div class="trail-performance-title"><i class="dot" style="background:'+a.color+'"></i><strong>'+escape(a.name)+'</strong><span>›</span></div><div class="trail-performance-grid"><div><small>Distance</small><b>'+dist(a.metres)+' '+du()+'</b></div><div><small>Matched time</small><b>'+preciseTime(a.seconds)+'</b></div><div><small>Avg speed</small><b>'+speed(a.avgSpeed)+' '+su()+'</b></div></div></button>').join('');
 return '<h2 class="section-title">Individual trail performance</h2><div class="trail-performance-list">'+rows+'</div><p class="note">Tap a traversal for its map, recorded data and comparable personal history. Only matched parts count towards these metrics.</p>';
}
function fingerprintPanel(r){
 if(r.origin==='demo')return '';
 const f=fingerprint(r,getGroups()),vf=x=>Number.isFinite(x)?present(x,1):'—';
 const metrics=[['Climbing',vf(Number.isFinite(f.climbing)?f.climbing*(units==='imperial'?3.28084:1):null),eu()+'/h','Sustained ascent rate'],['Endurance',time(f.endurance),'h:mm','Recorded moving duration'],['Technicality',vf(Number.isFinite(f.technical)?f.technical*(units==='imperial'?1.609344:1):null),'turns/'+du(),'GPS direction changes, not trail difficulty'],['Flow',vf(f.flow),'% CV','Moving-speed variation; not a skill score'],['Efficiency',elev(f.efficiency),eu()+'/1k beats','Gain per 1,000 recorded climb heartbeats'],['Progression',f.progression===null?'—':signed(f.progression),'%','Mean elapsed-time change vs '+f.comparisons+' eligible prior trail traversals']];
 return '<h2 class="section-title">MTB performance fingerprint</h2><div class="grid3 fingerprint">'+metrics.map(([l,v,u,d])=>metric(l,v,u,d)).join('')+'</div><p class="note">Descriptive metrics, not a composite rider rating. Conditions and route differences affect results.</p>';
}
function trailExplorer(){
 const groups=getGroups(),g=localView()?.type==='trail'?groups.find(x=>x.id===trailGroupId):null,a=g?.attempts.find(x=>x.id===trailAttemptId);
 if(g&&a){
  detailRide=attemptRide(a);const h=attemptHistory(a,g);
  const delta=h.delta===null?'No comparable earlier traversal':signed(h.delta/60)+' min vs previous comparable traversal';
  const history=g.attempts.slice().reverse().map(b=>{const comp=b.id===a.id?'Selected':h.prior.some(x=>x.attempt.id===b.id)?'Same direction & route':b.date>a.date?'Later ride':'Different or incomplete route';return '<button class="history-attempt" data-trailattempt="'+escape(b.id)+'"><div><strong>'+date(b.date)+'</strong><div class="tiny muted">'+escape(comp)+' · '+escape(b.kind)+'</div></div><div class="right"><strong>'+preciseTime(b.elapsed)+'</strong><div class="tiny muted">'+dist(b.metres)+' '+du()+'</div></div></button>';}).join('');
  main.innerHTML=title('Trail detail',escape(a.name),escape(g.place||a.source||'Mapped trail')+' · '+date(a.date))+
  '<div class="card"><h2>Traversal metrics</h2><div class="kpis summary-kpis">'+kpi('Matched distance',dist(a.metres),du())+kpi('Elapsed time',preciseTime(a.elapsed),'')+kpi('Avg speed',speed(a.avgSpeed),su())+kpi('Avg HR',present(a.avgHR),'bpm')+kpi('Est. ascent',elev(a.gain),eu())+kpi('Recorded stop time',preciseTime(a.stopped),'')+'</div><p class="note">GPS match coverage '+present(a.matchCoverage*100)+'% of the traversal span. Estimated metrics use matched, recorded intervals.</p></div>'+inlineReplay(detailRide)+
  '<div class="card"><h2>Personal trail history</h2><div class="kpis">'+kpi('Comparable earlier rides',h.prior.length,'')+kpi('Best comparable time',h.best?preciseTime(h.best.elapsed):'—','')+'</div><p class="note">'+escape(delta)+'. Records compare same bike type, direction, endpoints and similar GPS geometry only; partial or ambiguous traversals are excluded.</p>'+history+'</div><button class="btn ghost" data-open="'+escape(a.rideId)+'">Open complete ride</button>';
  return;
 }
 trailGroupId=null;trailAttemptId=null;
 const total=groups.reduce((n,g)=>n+g.metres,0),visits=groups.reduce((n,g)=>n+g.attempts.length,0);
 main.innerHTML='<h1>My Trail Explorer</h1>'+
 '<div class="card"><div class="kpis summary-kpis">'+kpi('Named trails',groups.length,'')+kpi('Traversals',visits,'')+kpi('Named distance',dist(total),du())+kpi('GPS rides',rides.filter(r=>replaySamples(r).length>1).length,'')+'</div></div>'+
 '<h2 class="section-title">All named trails</h2>'+(groups.length?groups.map(g=>{const h=attemptHistory(g.latest,g);return '<button class="trail-group" data-trailgroup="'+escape(g.id)+'"><div><strong>'+escape(g.name)+'</strong><div class="tiny muted">'+escape(g.place||'Mapped trail')+' · '+g.rides+' rides · '+g.attempts.length+' traversals</div></div><div class="right"><strong>'+dist(g.metres)+' '+du()+'</strong><div class="tiny muted">'+(h.best?'Comparable best '+preciseTime(h.best.elapsed):'No comparable record yet')+'</div></div></button>';}).join(''):'<div class="empty">No identified trails yet. Saved rides are checked automatically when online.</div>')+(rides.length?detailFold('Ride history map','<div class="card"><div class="row replay-head"><div><h2>Ride history map</h2><div class="tiny muted">Overlaid GPS routes · tap a route to open its ride</div></div><select id="historyLayer" aria-label="History map layer"><option value="none">GPS only</option><option value="topo">Terrain</option><option value="satellite">Satellite / aerial</option></select></div><div class="replay-map"><canvas id="historyMap" aria-label="Geographic map of all rides"></canvas><div class="map-caption" id="historyMapStatus">GPS trace · offline map</div><div class="map-zoom"><button id="historyPlus" class="btn ghost" aria-label="Zoom in">+</button><button id="historyMinus" class="btn ghost" aria-label="Zoom out">−</button><button id="historyFit" class="btn ghost map-fit">Fit</button></div></div><div class="map-tools"><span>Pinch or drag · terrain/aerial loads external tiles</span><a id="historyGoogle" href="https://www.google.com/maps/" target="_blank" rel="noopener noreferrer">Google satellite ↗</a></div></div>','history-map'):'');
}
let auditRideId=null;
function hasAudit(r){return r.sensorAudit?.version===SENSOR_VERSION;}
async function updateAudit(existing,incoming){
 existing.sensorAudit=incoming.sensorAudit;
 if(storageOK)try{await transact('readwrite',s=>s.put(existing));}catch{storageOK=false;}
}
function sensorCard(r=null){
 const complete=rides.filter(hasAudit).length,a=r&&hasAudit(r)?r.sensorAudit:null;
 const status=r&&r.origin!=='demo'?(a?a.recordCount.toLocaleString()+' samples · '+a.fieldCount+' FIT field definitions': 'Original FIT needed for full sensor inspection'):complete+' of '+rides.length+' saved rides with original FIT audit';
 return '<section class="card sensor-card"><div class="row wrap"><div><h2>Sensor data inspector</h2><p class="small muted">'+status+'</p></div><button class="btn ghost" data-action="sensorInspector" '+(r?'data-auditride="'+escape(r.id)+'"':'')+'>Inspect sensors →</button></div>'+(a?'<div class="sensor-chips">'+[['Raw acceleration',a.motion.accelerometer?.samples],['Raw gyroscope',a.motion.gyroscope?.samples],['Garmin jump events',a.jumps.length]].map(([k,v])=>'<span class="tag '+(v?'':'demo')+'">'+k+': '+(v?'Recorded':'Not available')+'</span>').join('')+'</div>':'')+'</section>';
}
function exportSensorAudit(){
 const report={exportedAt:new Date().toISOString(),version:SENSOR_VERSION,rides:rides.map(r=>({name:rideName(r),start:new Date(r.points[0].t*1000).toISOString(),audit:r.sensorAudit??null}))};
 // Export only the inventory and timed jump/impact candidates, not full GPS traces.
 const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='SyberMTB_sensor_audit.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function sensorInspector(){
 const rr=rides,scanned=rr.filter(hasAudit),r=rr.find(x=>x.id===auditRideId)||rr[0],a=r&&hasAudit(r)?r.sensorAudit:null;
 main.innerHTML=title('Ride data','Sensor inspector','Inspect the original FIT fields, sample counts and missing sensors without guessing.')+
 '<div class="card"><div class="kpis">'+kpi('Inspected',scanned.length+'/'+rr.length,'rides')+kpi('FIT records',scanned.reduce((n,x)=>n+x.sensorAudit.recordCount,0).toLocaleString(),'samples')+'</div><p class="note">Existing rides are upgraded in place the next time the original FIT is synced or reimported. New rides sync automatically when connected. Use Personal history import or original FIT/ZIP files for older rides. Your names, trail matches and saved history are preserved.</p><div class="controls"><button class="btn primary" data-action="auditSync" '+(syncBusy?'disabled':'')+'>'+(syncBusy?'Inspecting Garmin…':connection||garminAccount?'Sync &amp; inspect recent rides':'Connect Garmin')+'</button><button class="btn ghost" data-import>Import original FIT / ZIP</button>'+(scanned.length?'<button class="btn ghost" data-action="exportSensorAudit">Export audit JSON</button>':'')+'</div><p class="note">'+escape(syncStatus)+'</p></div>'+
 (rr.length?'<div class="card"><h2>Ride inventory</h2><div class="sensor-history">'+rr.map(x=>'<button class="sensor-history-row" data-action="sensorInspector" data-auditride="'+escape(x.id)+'"><span><strong>'+escape(rideName(x))+'</strong><small>'+date(x.points[0].t)+'</small></span><span class="tag '+(hasAudit(x)?'':'demo')+'">'+(hasAudit(x)?x.sensorAudit.recordCount.toLocaleString()+' samples':'Pending')+'</span></button>').join('')+'</div></div><div class="card"><label for="auditRide">Inspect ride</label><select id="auditRide" class="audit-select">'+opts(rr,r.id)+'</select>'+(a?'<div class="sensor-chips"><span class="tag">'+a.count.toLocaleString()+' FIT messages</span><span class="tag">'+a.groups.length+' message types</span><span class="tag">'+a.fieldCount+' fields</span></div>':'<p class="note">Not inspected yet. Sync or reimport the original file; absent data cannot be recovered from the saved summary.</p>')+'</div>':'<div class="card">Import or sync a real ride to start inspecting sensors.</div>')+
 (a?'<div class="card"><h2>Signal inventory</h2><p class="note">Rates use recorded timestamps or valid motion sample offsets. Coverage is the valid-message percentage of that message type; missing does not mean the watch lacks the hardware.</p><div class="sensor-grid">'+sensorRows(a).map(x=>'<div class="sensor-item"><div class="row wrap"><strong>'+escape(x.name)+'</strong><span class="tag '+(x.available?'':'demo')+'">'+(x.available?'Recorded':'Not available')+'</span></div><small>'+ (x.available?x.count.toLocaleString()+' '+x.unit+(x.rate!=null?' · '+x.rate.toFixed(2)+' Hz':'')+(x.coverage!=null?' · '+Math.round(x.coverage*100)+'% valid':''):'No valid matching data')+'</small></div>').join('')+'</div></div>'+
 '<div class="card"><h2>Motion and jumps</h2>'+['accelerometer','gyroscope'].map(k=>{const m=a.motion[k];return '<p class="small"><strong>'+k[0].toUpperCase()+k.slice(1)+':</strong> '+(m?.samples?m.samples.toLocaleString()+' XYZ samples · '+m.calibratedSamples.toLocaleString()+' calibrated'+(m.peak!=null?' · peak magnitude '+m.peak.toFixed(2)+' '+escape(m.unit):''):'No valid XYZ samples in standard FIT messages')+'</p>';}).join('')+'<p class="small"><strong>Garmin jump events:</strong> '+(a.jumps.length?a.jumps.length+' timestamped events':'Not available (not evidence of zero jumps)')+'</p><p class="small"><strong>Possible motion impacts:</strong> '+(a.motion.accelerometer?.impacts?.length?a.motion.accelerometer.impacts.length+' high-magnitude clusters, not confirmed falls':'No qualified impact candidates; requires calibrated time-resolved acceleration ≥20 Hz')+'</p><p class="note">Garmin Incident Detection is not reconstructed here. Peak acceleration includes gravity and wrist movement; impact candidates are experimental and must never be interpreted as confirmed falls.</p></div>'+
 '<div class="card"><h2>Complete FIT field inventory</h2><p class="note">Expand any message type. Unknown identifiers are retained as numbers. The inspector counts valid values (including arrays), rather than storing raw streams or inferring unknown labels.</p>'+a.groups.map(g=>'<details class="fit-message"><summary><b>'+escape(g.name)+' <span class="muted">#'+g.id+'</span></b><span>'+g.count.toLocaleString()+' messages · '+g.fields.length+' fields</span></summary><div class="fit-fields">'+g.fields.map(f=>'<div><span><b>'+escape(f.name)+'</b><small>Field '+escape(f.key)+(f.unit?' · '+escape(f.unit):'')+'</small></span><span>'+ (f.unresolved?'Encoding unknown':f.validValues.toLocaleString()+' valid values')+'<small>'+f.present.toLocaleString()+' present · '+f.validMessages.toLocaleString()+' valid messages</small></span></div>').join('')+'</div></details>').join('')+'</div>':'');
}
function highlightPanel(r){
 const events=rideHighlights(r);
 const detail=e=>e.kind==='climb'?e.value.toFixed(1)+'% grade':e.kind==='speed'||e.kind==='descent'?speed(e.value)+' '+su():e.kind==='braking'?e.value.toFixed(2)+' m/s²':Number.isFinite(e.magnitude)?e.magnitude.toFixed(2)+' g':'';
 return '<div class="replay-highlights"><div class="row wrap"><h3>Ride highlights</h3><label class="check-line"><input id="replayCinematic" type="checkbox" checked> Cinematic slow-down</label></div>'+(events.length?'<div class="highlight-grid">'+events.map(e=>'<button class="highlight-chip '+e.kind+'" data-highlighttime="'+e.t+'"><strong>'+escape(e.label)+'</strong><span>'+preciseTime(e.t-r.points[0].t)+' · '+escape(e.kind==='jump'?[Number.isFinite(e.distance)?e.distance.toFixed(1)+' m jump':null,Number.isFinite(e.hang)?e.hang.toFixed(2)+' s airtime':null].filter(Boolean).join(' · ')||'Recorded event':detail(e))+'</span></button>').join('')+'</div>':'<p class="note">No eligible ride highlights for this short or sample recording.</p>')+'<p class="note">Tap a highlight to seek. Grade and deceleration are estimates from ride samples, not measured impact or braking. Jumps are shown only when recorded by Garmin.</p></div>';
}
const ghostCache=new WeakMap();
function ghostCandidates(r){if(r.origin==='demo'||!r.points?.length)return [];const cached=ghostCache.get(r);if(cached?.count===rides.length)return cached.list;const list=rides.filter(x=>x.id!==r.id&&x.kind===r.kind&&x.points[0].t<r.points[0].t&&x.origin!=='demo').slice(0,25).filter(x=>repeatMatch(r,x).status==='matched').slice(0,6);ghostCache.set(r,{count:rides.length,list});return list;}
function inlineReplay(r,compact=layout.mobile){
 if(replaySamples(r).length<2)return '<div class="card"><h2>Ride map</h2><p class="note">GPS track unavailable for this recording.</p></div>';
 return '<section class="card replay-card inline-replay'+(compact?' compact-replay':'')+'" aria-label="Ride map and playback"><div class="row replay-head"><div><h2>Ride map &amp; replay</h2><div class="tiny muted">Recorded GPS · color by trail</div></div><select id="replayLayer" aria-label="Map view"><option value="none">GPS only</option><option value="topo">Terrain</option><option value="satellite">Satellite / aerial</option><option value="perspective">3D route</option></select></div>'+
 '<div class="replay-map"><canvas id="replayCanvas" aria-label="Animated GPS route colored by trail"></canvas><div class="ride-map-legend"><details '+(compact?'':'open')+'><summary>Trail colors</summary>'+ (routeLegend(r)||'<p class="tiny muted">Sample route</p>') +'</details></div><div class="terrain-corner"><canvas id="riderCanvas" aria-label="Illustrated rider on the scrolling elevation profile"></canvas><span id="riderCadence"></span></div><button id="riderToggle" class="btn ghost rider-toggle" aria-pressed="true">Rider on</button><div class="map-caption" id="replayMapStatus">GPS trace · offline map</div><div class="map-zoom"><button class="btn ghost" id="mapPlus" aria-label="Zoom in">+</button><button class="btn ghost" id="mapMinus" aria-label="Zoom out">−</button><button class="btn ghost map-fit" id="mapFit" aria-label="Fit entire route">Fit</button></div></div><div class="map-tools"><span>Tap route to seek · terrain/aerial loads external tiles</span><a id="googleSatellite" href="https://www.google.com/maps/" target="_blank" rel="noopener noreferrer">Open Google satellite ↗</a></div>'+
 '<div class="replay-controls"><button class="btn primary" id="replayPlay">▶ Play</button><button class="btn ghost" id="replayReset">↺ Reset</button><select id="replayRate" aria-label="Playback speed"><option value="1">1×</option><option value="5">5×</option><option value="15">15×</option><option value="30">30×</option><option value="60" selected>60×</option><option value="120">120×</option><option value="240">240×</option></select></div>'+
 '<input id="replaySeek" aria-label="Ride timeline" type="range" min="0" max="1000" value="0"><div class="replay-time-row"><div id="replayTrail" class="replay-trail-current"></div><div id="replayClock" class="replay-clock">00:00 / 00:00</div></div>'+
 '<div class="kpis replay-kpis">'+[['HR','Heart rate'],['Speed','Speed'],['Altitude','Elevation'],['Distance','Distance'],['Grade','Grade']].map(([k,label])=>'<div class="kpi live-kpi live-'+k.toLowerCase()+'"><small>'+label+'</small><div class="value" id="replay'+k+'">—</div></div>').join('')+'</div><p class="note" id="replayGap"></p>'+
 '<details class="replay-details fold" data-fold="replay-details" '+(openSourceFolds.has('replay-details')?'open':'')+'><summary>Playback details & highlights</summary><div class="controls"><label class="small">Ghost rider<select id="replayGhost"><option value="">Off</option>'+ghostCandidates(r).map(g=>'<option value="'+escape(g.id)+'">'+escape(date(g.points[0].t)+' · '+rideName(g))+'</option>').join('')+'</select></label><label class="small">3D rotation<input id="perspectiveAngle" type="range" min="0" max="6.28" step=".05" value=".65"></label><button id="replayClip" class="btn ghost" type="button">Export 12s clip</button></div><p class="tiny muted">Ghost compares eligible earlier same-direction rides at equal elapsed time. 3D view uses recorded elevation only. Video export requires browser support.</p>'+'<div class="hr-legend" aria-label="Heart rate color legend"><span>Heart color (bpm):</span><span><i style="background:#65c9f7"></i> &lt;100</span><span><i style="background:#baf86b"></i> 100–129</span><span><i style="background:#ffc268"></i> 130–159</span><span><i style="background:#ff728b"></i> 160+</span></div><p class="note">The rider and terrain are illustrations driven by available ride data. Slow uphill movement without recorded pedaling may indicate hike-a-bike. Stops and break activities are illustrative; the app cannot directly observe dismounting, drinking or eating.</p>'+highlightPanel(r)+
 '<div class="profile-pair"><div><div class="tiny muted">Elevation · tap to seek</div><canvas id="replayProfile" aria-label="Elevation during playback"></canvas></div><div><div class="tiny muted">Heart rate · tap to seek</div><canvas id="replayHRProfile" aria-label="Heart rate during playback"></canvas></div></div>'+'</details></section>';
}

window.addEventListener('resize',()=>{const before=layout,after=getLayout();layout=after;if(before.mobile!==after.mobile||before.canRecord!==after.canRecord){dashboardPrefs=readPreferences(globalThis.localStorage,layoutName());if(page==='Record'&&!layout.canRecord)go('Home');else render();}else requestAnimationFrame(drawAll);});try{db=await startDB();rides=await transact('readonly',s=>s.getAll());rides.sort((a,b)=>b.points[0].t-a.points[0].t);await combineExisting();}catch{storageOK=false;}render();
if(Array.isArray(window.__SYBER_IMPORT)){const incoming=window.__SYBER_IMPORT;delete window.__SYBER_IMPORT;try{await importFiles(incoming.map(f=>new File([Uint8Array.from(atob(f.b64),x=>x.charCodeAt(0))],f.name)));}catch(e){toast('Could not read selected files: '+e.message);}}

if(accountReturn)await receiveAccount();
installPullRefresh({root:main,indicator:$('#pullRefresh'),enabled:()=>layout.mobile&&page==='Home'&&!localView(),atTop:()=>(window.scrollY||0)<=1,onRefresh:syncHome});
if(connection||garminAccount)void pollConnections();
window.addEventListener('online',()=>{void pollConnections();queueNaming();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){void pollConnections();queueNaming();}else if(recorder.active())recorder.pause('Recording paused because this app was hidden. Resume to continue.');});
window.addEventListener('pagehide',()=>recorder.pause('Recording interrupted. Resume after reopening.'));
setInterval(()=>void pollConnections(),60000);
