import {trailStats,bands,repeatMatch} from './trail.js?v=061';
import {mountReplay,replaySamples} from './replay.js?v=061';
import {trailBounds,identifyRide,NAMING_VERSION,rideTitle,cleanName} from './names.js?v=061';
import {POLL_MS,validRelay,validCode,loadConnection,persistConnection,listActivities,downloadActivity} from './garmin.js?v=061';
import {parseFIT,extractFiles,analyze,demoRide,present,buildRide,shortRide,routeOverlap} from './engine.js?v=061';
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
const tabs=[['Home','⌂'],['Rides','♧'],['Compare','≋'],['Trends','↗'],['Sources','⊕']];
function nav(){for(const target of ['#desktopNav','#mobileNav'])$(target).innerHTML=tabs.map(([n,i])=>'<button data-page="'+n+'" class="'+(n===page?'active':'')+'" aria-current="'+(n===page?'page':'false')+'"><span class="navicon">'+i+'</span>'+n+'</button>').join('');}
function all(){return rides.length?rides:demo;}
function current(){return all().find(r=>r.id===selected)||all()[0];}
function kpi(title,val,unit){return '<div class="kpi"><small>'+title+'</small><div class="value">'+val+' <span class="unit">'+unit+'</span></div></div>'}
function title(ey,heading,sub){return '<p class="eyebrow">'+ey+'</p><h1>'+heading+'</h1><p class="sub">'+sub+'</p>'}
function startDB(){return new Promise((resolve,reject)=>{let r=indexedDB.open('sybermtb-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('rides',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function transact(type,work){return new Promise((resolve,reject)=>{const tx=db.transaction('rides',type),store=tx.objectStore('rides');let val;try{const q=work(store);q.onsuccess=()=>val=q.result;q.onerror=()=>reject(q.error);}catch(e){reject(e)}tx.oncomplete=()=>resolve(val);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
async function save(r){if(storageOK){try{await transact('readwrite',s=>s.put(r));}catch{storageOK=false;toast('Storage unavailable. Ride is available for this session only.');}}rides.push(r);rides.sort((a,b)=>b.points[0].t-a.points[0].t);}
function toast(msg){const el=$('#toast');el.textContent=msg;el.style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.style.display='none',6000);}
function go(p,id){page=p;if(id)selected=id;render();window.scrollTo(0,0);}
let disposeReplay=()=>{},replayMounted=false;
function render(){disposeReplay();disposeReplay=()=>{};replayMounted=false;nav();if(page==='Home')home();if(page==='Rides')rideList();if(page==='Compare')compare();if(page==='Sources')sources();if(page==='Trends')trends();if(page==='Replay')replay();requestAnimationFrame(drawAll);if(autoNames||batchActive)queueNaming();}
function home(){const r=current(),a=analyze(r),demoMode=r.origin==='demo';
main.innerHTML=title('Ride overview',escape(rideName(r)),demoMode?'Explore this synthetic example, or import an original Garmin FIT file to see your own ride.':date(r.points[0].t)+' · '+escape(r.source)+' · '+escape(r.kind))+
(demoMode?'<div class="card onboard"><strong>Ready for your first ride?</strong><p class="sub">Import your original Garmin ZIP or FIT file. The sample below is fictional; imported rides stay on your device.</p><button class="btn primary" data-import>Import my rides</button></div>':'')+(a.incomplete?'<div class="card note">Short recording — retained, but excluded from ride comparisons.</div>':'')+trailNameCard(r)+'<div class="hero"><div class="card hero-route"><div class="row"><div><h2>Route trace</h2><div class="tiny muted">GPS geometry · no basemap</div></div><span class="tag '+(demoMode?'demo':'')+'">'+label(r)+'</span></div><canvas id="route" aria-label="Ride GPS route"></canvas><button class="btn primary replay-launch" data-action="replay">▶ Animated ride replay</button></div><div class="card"><div class="row"><h2>Ride summary</h2><span class="tiny muted">'+date(r.points[0].t)+'</span></div><div class="kpis">'+kpi('Distance',dist(a.distance),du())+kpi('Elevation gain',elev(a.ascent),eu())+kpi('Elapsed time',time(a.elapsed),'h:mm')+kpi('Average HR',present(a.avgHR),'bpm')+'</div><div class="note">'+escape(a.ascentSource)+' · '+(a.timer!==null?'Watch timer '+time(a.timer):'Timer not available')+'</div></div></div>'+
'<div class="grid2"><div class="card"><h2>Elevation &amp; terrain</h2><div class="tiny muted">Altitude ('+eu()+')</div><canvas id="elevation" class="profile" aria-label="Elevation versus distance"></canvas><div class="note">Smoothed gradient separates climbs, descents and cruising; GPS and altitude errors may affect segments.</div></div><div class="card"><h2>Ride composition</h2><div class="bar">'+Object.entries(a.modes).map(([k,v])=>'<div style="width:'+100*v/(Object.values(a.modes).reduce((s,t)=>s+t,0)||1)+'%;background:'+modeColors[k]+'"></div>').join('')+'</div><div class="legend">'+Object.entries(a.modes).map(([k,v])=>'<span><i class="dot" style="background:'+modeColors[k]+'"></i>'+modeNames[k]+' '+Math.round(100*v/(Object.values(a.modes).reduce((s,t)=>s+t,0)||1))+'%</span>').join('')+'</div><div class="kpis">'+kpi(a.speedSource==='Watch summary'?'Recorded avg. speed':'Estimated avg. speed',speed(a.avgSpeed),su())+kpi('Peak speed',speed(a.maxSpeed),su())+kpi('Est. moving speed',speed(a.movingSpeed),su())+kpi('Est. moving time',time(a.moving),'h:mm')+'</div></div></div>'+
(a.grit!=null||a.flow!=null?'<h2 class="section-title">Garmin MTB dynamics</h2><div class="grid3">'+metric('Grit',present(a.grit,1),'','Recorded Garmin difficulty score.')+metric('Flow',present(a.flow,2),'','Recorded Garmin flow score; lower is smoother.')+metric('Jumps',present(a.jumps),'','Only shown when recorded.')+'</div><div class="grid2"><div class="card"><h2>Grit profile</h2><canvas id="grit" class="profile"></canvas></div><div class="card"><h2>Flow profile</h2><canvas id="flow" class="profile"></canvas></div></div>':'')+
trailPanels(r)+'<h2 class="section-title">Additional ride metrics</h2><div class="grid3">'+metric('Deceleration events',present(a.brakes),'events','Speed drops estimated from samples; not direct brake measurements.')+metric('Coasting estimate',present(a.coast),'%','Zero cadence while moving, when cadence is available.')+metric('Recorded samples',present(a.samples),'points','Actual data points; not all sensors record every second.')+'</div>'+
'<h2 class="section-title">Sensor coverage</h2><div class="grid2"><div class="card">'+coverage('GPS',a.coverage.gps)+coverage('Elevation',a.coverage.elev)+coverage('Heart rate',a.coverage.hr)+coverage('Cadence',a.coverage.cadence)+coverage('Power',a.coverage.power)+coverage('Time coverage',a.coverage.sampled)+'</div><div class="card"><h2>Heart rate profile</h2><div class="tiny muted">Heart rate (bpm)</div><canvas id="heart" class="profile" aria-label="Heart rate versus distance"></canvas><p class="note">These are descriptive experimental metrics, not validated coaching or safety advice. No jump or roughness values are invented when raw motion data is absent.</p></div></div>';
}
function metric(name,value,unit,desc){return '<div class="card metric"><h3>'+name+'</h3><div class="value">'+value+' <span class="unit">'+unit+'</span></div><div class="tiny muted">'+desc+'</div></div>'}
function coverage(name,n){return '<div class="coverage"><label>'+name+'</label><div class="track"><b style="width:'+Math.round(n)+'%"></b></div><span>'+Math.round(n)+'%</span></div>'}
function rideList(){main.innerHTML=title('Ride history','Your rides',rides.length?'Imported activities are stored only in this browser.':'No real activities imported yet. Two synthetic rides are shown for testing.')+'<div class="controls"><button class="btn primary" data-import>＋ Import FIT or ZIP</button><button class="btn ghost" data-action="units">'+(units==='imperial'?'Units: mi / ft':'Units: km / m')+'</button></div>'+bulkNameCard()+all().map(r=>{let a=analyze(r);return '<div class="row tile"><button class="ride-button" style="background:none;border:0;padding:0" data-open="'+escape(r.id)+'"><div class="ride-left"><div class="bike-box">♧</div><div><strong>'+escape(rideName(r))+'</strong><div class="small muted">'+date(r.points[0].t)+' · '+label(r)+' · '+escape(nameSource(r))+(a.incomplete?' · Short recording':'')+'</div></div></div><div class="right"><strong>'+dist(a.distance)+' '+du()+'</strong><div class="tiny muted">'+elev(a.ascent)+' '+eu()+' ↑</div></div></button>'+(r.origin!=='demo'?'<button class="btn ghost danger" data-delete="'+escape(r.id)+'" aria-label="Delete ride">×</button>':'')+'</div>'}).join('');}
let compareA='',compareB='';
function compare(){let rr=all().filter(r=>!shortRide(r));compareA=rr.some(r=>r.id===compareA)?compareA:rr[0]?.id;compareB=rr.some(r=>r.id===compareB)?compareB:rr[1]?.id;let a=rr.find(r=>r.id===compareA),b=rr.find(r=>r.id===compareB);main.innerHTML=title('Side by side','Compare rides','Select two rides of the same route and bike type for a meaningful comparison.')+(rr.length<2?'<div class="empty">Import at least two rides to compare.</div>':'<div class="controls"><select id="compareA" aria-label="First ride">'+opts(rr,compareA)+'</select><select id="compareB" aria-label="Second ride">'+opts(rr,compareB)+'</select></div>'+(a&&b?'<div class="card"><h2>Elevation profiles</h2><div class="tiny muted">Altitude ('+eu()+')</div><canvas id="compareChart" class="profile" aria-label="Comparison profile"></canvas><div class="legend"><span><i class="dot" style="background:var(--accent)"></i>First ride</span><span><i class="dot" style="background:var(--blue)"></i>Second ride</span></div><p class="note">Distance-aligned only; this does not match trail sections.</p></div><h2 class="section-title">Ride metrics</h2>'+comparison(a,b):''));}
function opts(rr,id){return rr.map(r=>'<option value="'+escape(r.id)+'" '+(r.id===id?'selected':'')+'>'+escape(rideName(r)+' · '+date(r.points[0].t))+'</option>').join('')}
function comparison(a,b){let x=analyze(a),y=analyze(b),overlap=routeOverlap(a,b);return repeatPanel(a,b)+(overlap?'<div class="card"><h2>Route proximity</h2><div class="kpis">'+kpi('First near second',present(overlap.a),'%')+kpi('Second near first',present(overlap.b),'%')+'</div><p class="note">50 m checkpoints within 65 m of the other ride. Not directional or exact trail matches; adjacent trails may overlap.</p></div>':'')+'<div class="card">'+[['Distance',dist(x.distance)+' '+du(),dist(y.distance)+' '+du()],['Ascent',elev(x.ascent)+' '+eu(),elev(y.ascent)+' '+eu()],['Elapsed time',time(x.elapsed),time(y.elapsed)],['Mean HR',present(x.avgHR)+' bpm',present(y.avgHR)+' bpm'],['Climbing rate',present(x.vam)+' m/h',present(y.vam)+' m/h'],['Garmin Grit',present(x.grit,1),present(y.grit,1)],['Garmin Flow',present(x.flow,2),present(y.flow,2)],['Est. moving time',time(x.moving),time(y.moving)],['Descent speed',speed(x.descSpeed)+' '+su(),speed(y.descSpeed)+' '+su()]].map(([k,v,w])=>'<div style="margin:15px 0"><div class="small muted" style="margin-bottom:6px">'+k+'</div><div class="comparison"><div><strong>'+v+'</strong></div><div><strong>'+w+'</strong></div></div></div>').join('')+'</div>'}
function garminCard(){
 const connected=!!connection, verified=connected&&connection.lastSuccess>0;
 return '<div class="card garmin-sync"><div class="row wrap"><div><h2>Garmin Connect</h2><p class="small muted">Personal sync · Instinct 2X and other Garmin devices</p></div><span class="tag '+(verified?'':'demo')+'">'+(verified?'Connected':syncBusy?'Checking…':'Not connected')+'</span></div><div class="rule"></div>'+
 (connected?'<p class="small muted">Auto-sync at launch and every 15 minutes while SyberMTB is open. Last check: '+(connection.lastSuccess?escape(new Date(connection.lastSuccess).toLocaleString()):'Not yet checked')+'</p><div class="controls sync-buttons"><button class="btn primary" data-action="sync" '+(syncBusy?'disabled':'')+'>'+(syncBusy?'Syncing…':'Sync now')+'</button><button class="btn ghost" data-action="disconnect">Disconnect</button></div>':
 '<p class="small muted">Connect your own private Garmin relay. Your Garmin Personal API key stays in the relay’s encrypted secret settings, not in this app.</p><div class="sync-fields"><label for="relayURL">Private relay URL</label><input id="relayURL" type="url" placeholder="https://your-relay.your-name.workers.dev" autocapitalize="off" spellcheck="false" autocomplete="off"><label for="pairCode">Private pairing code</label><input id="pairCode" type="password" placeholder="Your separate relay pairing code" autocomplete="off"><label class="check-line"><input type="checkbox" id="rememberPair"> Remember connection for auto-sync on future launches</label><p class="note">The pairing code grants access to your MTB activity data and is saved in browser storage if remembered. Use only your own relay. Do not enter your Garmin API key here.</p></div><button class="btn primary" data-action="connect" '+(syncBusy?'disabled':'')+'>Connect &amp; sync</button>')+
 '<p class="note" role="status">'+escape(syncStatus||'Personal test only. Sync requires Garmin Connect and an internet connection; no background sync when the app is closed.')+'</p></div>';
}
function sources(){main.innerHTML=title('Data connections','Sources & settings','Import rides privately, then view your history offline.')+'<div class="card"><h2>Install on iPhone</h2><p class="small muted">Open this page in Safari, choose Share, then Add to Home Screen. Enable Open as Web App and tap Add. Reopen from the new SyberMTB icon and import your rides there.</p><div class="note" id="offlineStatus">App files are cached after the first successful online visit, if supported. Your saved ride history remains device-local.</div></div>'+
'<div class="card"><div class="row"><div><h2>Garmin FIT import</h2><p class="small muted">Import original files exported from Garmin Connect.</p></div><span class="tag">Available</span></div><div class="rule"></div><button class="btn primary" data-import>＋ Import FIT or ZIP</button> <a class="small" href="https://connect.garmin.com/" target="_blank" rel="noopener">Open Garmin Connect</a><div class="note">Manually imported files are decoded locally on this device. Your optional personal Garmin relay retrieves original files directly from Garmin.</div></div>'+
'<h2 class="section-title">Automatic sync integrations</h2>'+garminCard()+'<div class="sources-grid">'+source('♥','Apple Health','Native iOS HealthKit permission and workout import planned.')+source('F','Google / Fitbit','Supported cloud authorization and cycling activity filtering planned.')+source('W','Wear OS / Android','Cloud integrations or a companion bridge, depending on device.')+'</div>'+
'<h2 class="section-title">Preferences</h2><div class="card"><div class="row"><div><strong>Display units</strong><div class="small muted">Distance, ascent and speed</div></div><button class="btn ghost" data-action="units">'+(units==='imperial'?'mi / ft':'km / m')+'</button></div><div class="rule"></div><div class="row"><div><strong>Local storage</strong><div class="small muted">'+(storageOK?'Saved in this browser':'Session only')+' · '+rides.length+' imported rides</div></div><button class="btn ghost danger" data-action="clear">Clear rides</button></div><p class="note">This is an installable web app, not an App Store binary. Its local storage can be cleared by iOS; keep your original FIT/ZIP files. The public website contains no Garmin keys or ride files. If connected, the personal relay streams files from Garmin; ride history is stored on your device.</p></div>';}
function source(icon,name,desc){return '<div class="card source-card"><div class="source-icon">'+icon+'</div><div class="source-copy"><strong>'+name+'</strong><p class="small muted">'+desc+'</p><span class="tag demo">Not connected</span></div></div>';}
function canvas(el){if(!el)return null;const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return null;const dpr=Math.min(2,window.devicePixelRatio||1);el.width=w*dpr;el.height=h*dpr;const c=el.getContext('2d');c.scale(dpr,dpr);return {c,w,h};}
function message(c,w,h,t){c.fillStyle='#9db0a5';c.font='14px system-ui';c.textAlign='center';c.fillText(t,w/2,h/2);}
function drawRoute(el,r){const box=canvas(el);if(!box)return;const {c,w,h}=box,p=r.points.filter(x=>Number.isFinite(x.lat)&&Number.isFinite(x.lon));if(p.length<2){message(c,w,h,'GPS unavailable');return;}const lat0=p[0].lat,lon0=p[0].lon,cos=Math.cos(lat0*Math.PI/180),xy=p.map(x=>[(x.lon-lon0)*cos,x.lat-lat0]),xs=xy.map(x=>x[0]),ys=xy.map(x=>x[1]);let loX=xs.reduce((a,b)=>Math.min(a,b),Infinity),hiX=xs.reduce((a,b)=>Math.max(a,b),-Infinity),loY=ys.reduce((a,b)=>Math.min(a,b),Infinity),hiY=ys.reduce((a,b)=>Math.max(a,b),-Infinity),scale=Math.min((w-52)/Math.max(hiX-loX,.00001),(h-46)/Math.max(hiY-loY,.00001)),map=([x,y])=>[(x-(loX+hiX)/2)*scale+w/2,h/2-(y-(loY+hiY)/2)*scale];
 c.strokeStyle='#45624a55';c.lineWidth=1;for(let x=0;x<w;x+=35){c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke();}for(let y=0;y<h;y+=35){c.beginPath();c.moveTo(0,y);c.lineTo(w,y);c.stroke();}c.lineJoin='round';c.lineCap='round';c.beginPath();xy.forEach((p,i)=>{let [x,y]=map(p);i?c.lineTo(x,y):c.moveTo(x,y)});c.strokeStyle='#a1d87522';c.lineWidth=10;c.stroke();c.strokeStyle='#bbf86b';c.lineWidth=3;c.stroke();for(const [idx,col] of [[0,'#fcfff0'],[xy.length-1,'#f3b16a']]){let [x,y]=map(xy[idx]);c.beginPath();c.arc(x,y,5,0,Math.PI*2);c.fillStyle=col;c.fill();c.strokeStyle='#15221e';c.lineWidth=2;c.stroke();}
}
function drawChart(el,r,field,other=null){const box=canvas(el);if(!box)return;const {c,w,h}=box;let lines=[r,...(other?[other]:[])];let data=lines.map(r=>r.points.filter(x=>Number.isFinite(x[field])&&Number.isFinite(x.d)).map(x=>[x.d,x[field]*(field==='alt'&&units==='imperial'?3.28084:1)]));let vals=data.flat();if(vals.length<2){message(c,w,h,'Data unavailable');return;}let min=vals.reduce((s,x)=>Math.min(s,x[1]),Infinity),max=vals.reduce((s,x)=>Math.max(s,x[1]),-Infinity);max=Math.max(min+1,max);let length=vals.reduce((s,x)=>Math.max(s,x[0]),1),pad={l:45,r:10,t:14,b:28},pw=w-pad.l-pad.r,ph=h-pad.t-pad.b;
 let x=v=>pad.l+v/length*pw,y=v=>pad.t+(max-v)/(max-min)*ph;c.font='11px system-ui';c.textAlign='right';for(let i=0;i<=3;i++){let v=max-(max-min)*i/3,yy=y(v);c.strokeStyle='#31463a';c.lineWidth=1;c.beginPath();c.moveTo(pad.l,yy);c.lineTo(w-pad.r,yy);c.stroke();c.fillStyle='#9db0a5';c.fillText(Math.round(v),pad.l-5,yy+4);}
 for(let i=0;i<=3;i++){c.textAlign=i===0?'left':i===3?'right':'center';let v=length*i/3;c.fillText(dist(v)+' '+du(),x(v),h-9);}
 data.forEach((p,i)=>{if(p.length<2)return;c.beginPath();p.forEach(([a,b],j)=>j?c.lineTo(x(a),y(b)):c.moveTo(x(a),y(b)));c.strokeStyle=i?'#75c7f6':field==='hr'?'#e9ac6b':'#bbf86b';c.lineWidth=2.4;c.lineJoin='round';c.stroke();});}
function drawAll(){let r=current();if(page==='Replay'&&!replayMounted){replayMounted=true;disposeReplay=mountReplay(main,r,{speed:x=>Number.isFinite(x)?speed(x)+' '+su():'—',alt:x=>Number.isFinite(x)?elev(x)+' '+eu():'—',dist:x=>Number.isFinite(x)?dist(x)+' '+du():'—'});}if(page==='Home'){drawRoute($('#route'),r);drawChart($('#elevation'),r,'alt');drawChart($('#heart'),r,'hr');drawChart($('#grit'),r,'grit');drawChart($('#flow'),r,'flow');}if(page==='Compare'){let a=all().find(r=>r.id===compareA),b=all().find(r=>r.id===compareB);if(a&&b)drawChart($('#compareChart'),a,'alt',b);}}
let importBusy=false, syncBusy=false, syncStatus='', connection=loadConnection(), lastAttempt=0, generation=0;
async function importFiles(files){if(importBusy||syncBusy){toast('A sync or import is in progress. Try again shortly.');return;}importBusy=true;let inserted=0,skipped=0,errors=[];for(const f of files){try{if(f.size>60e6)throw Error('File too large (60 MB limit).');for(let entry of await extractFiles(await f.arrayBuffer(),f.name)){let r=parseFIT(entry.bytes,entry.name);if(r.kind==='Other'){skipped++;continue;}if(rides.some(x=>x.id===r.id||Math.abs(x.points[0].t-r.points[0].t)<8&&Math.abs((x.session?.dist??x.points.at(-1).d)-(r.session?.dist??r.points.at(-1).d))<40)){skipped++;continue;}if(r.kind==='Review'){let choice=await askReview(r);if(choice==='skip'){skipped++;continue;}r.kind=choice;}await save(r);selected=r.id;inserted++;}}catch(e){errors.push(f.name+': '+e.message);}}
 importBusy=false;fileInput.value='';if(inserted)selected=rides[0].id;go(inserted?'Home':page);toast(inserted+' imported · '+skipped+' skipped'+(errors.length?' · '+errors.join(' | '):''));}
function sameRide(r){return rides.find(x=>x.id===r.id||Math.abs(x.points[0].t-r.points[0].t)<8&&Math.abs((x.session?.dist??x.points.at(-1).d)-(r.session?.dist??r.points.at(-1).d))<40);}
async function syncGarmin({manual=false,stay=false}={}){
 if(!connection||importBusy||syncBusy)return;
 if(!navigator.onLine){if(manual)toast('No internet connection.');return;}
 if(!manual&&(document.visibilityState!=='visible'||Date.now()-lastAttempt<POLL_MS))return;
 const cfg=connection,gen=generation; syncBusy=true;lastAttempt=Date.now();syncStatus='Checking Garmin Connect…';if(page==='Sources')render();
 let added=0, skipped=0, renamed=0, failures=[];
 try{
   const list=await listActivities(cfg);
   if(gen!==generation)return;
   for(const a of list){
     if(gen!==generation)break;
     const stored=rides.find(r=>r.garminActivityId===a.id);
     if(stored){if(a.name&&stored.garminName!==a.name){stored.garminName=a.name;renamed++;if(storageOK)try{await transact('readwrite',s=>s.put(stored));}catch{storageOK=false;}}skipped++;continue;}
     try{
       const f=await downloadActivity(cfg,a);
       if(gen!==generation)break;
       let found=false;
       for(const entry of await extractFiles(f.bytes,f.name)){
         if(gen!==generation)break;
         const r=parseFIT(entry.bytes,entry.name);
         if(!['MTB','eMTB','Review'].includes(r.kind))continue;
         if(r.kind==='Review')r.kind=a.type;
         r.garminActivityId=a.id;r.origin='garmin-sync';r.source='Garmin Connect';if(a.name)r.garminName=a.name;
         const existing=sameRide(r);
         if(existing){existing.garminActivityId=a.id;if(a.name&&existing.garminName!==a.name){existing.garminName=a.name;renamed++;}if(storageOK)try{await transact('readwrite',s=>s.put(existing));}catch{storageOK=false;}skipped++;}
         else{await save(r);added++;}
         found=true;break;
       }
       if(!found)failures.push('Activity '+a.date+' did not contain a supported MTB FIT file.');
     }catch(e){failures.push(e.message);if(e.message.includes('rate limit'))break;}
   }
   if(gen!==generation)return;
   cfg.lastSuccess=Date.now();if(!persistConnection(cfg))failures.push('Connection could not be remembered.');
   syncStatus=added+' new ride'+(added===1?'':'s')+' · '+skipped+' already imported'+(renamed?' · '+renamed+' Garmin names updated':'')+(failures.length?' · '+failures.length+' failed: '+failures[0]:'');
   if(!list.length)syncStatus='Connected. No explicitly labelled MTB rides found in recent Garmin cycling activity.';
   if(added){if(page!=='Replay'||manual){if(!stay)selected=rides[0].id;if(manual&&!stay)go('Home');else render();}}else if(renamed&&page!=='Replay')render();
 }catch(e){if(gen===generation)syncStatus=e.message;}
 finally{syncBusy=false;if(gen===generation){if(page==='Sources')render();else if(autoNames||batchActive)queueNaming();if(manual||added)toast(syncStatus);}}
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
function askReview(r){return new Promise(resolve=>{const dialog=$('#review');$('#reviewText').textContent=r.name+' · '+date(r.points[0].t);dialog.returnValue='skip';dialog.addEventListener('close',()=>resolve(dialog.returnValue||'skip'),{once:true});dialog.showModal();});}
async function deleteRide(id){if(syncBusy||importBusy){toast('Wait for the active import or sync to finish.');return;}if(!confirm('Delete this imported ride from this browser?'))return;if(storageOK)try{await transact('readwrite',s=>s.delete(id));}catch{toast('Could not delete saved ride.');return;}rides=rides.filter(r=>r.id!==id);selected=null;render();}
document.addEventListener('click',async e=>{let b=e.target.closest('button');if(!b)return;if(b.dataset.page)go(b.dataset.page);else if(b.dataset.action==='replay')go('Replay');else if(b.dataset.action==='identify')void identifyCurrent(true);else if(b.dataset.action==='bulkNames')void beginBulkNaming();else if(b.dataset.action==='stopNames'){batchActive=false;batchStatus='Stopped. Existing names are kept.';render();}else if(b.dataset.action==='rename')void renameRide(current());else if(b.dataset.action==='resetName')void resetRideName(current());else if(b.dataset.action==='autoNames')toggleAutoNames();else if(b.id==='importTop'||b.hasAttribute('data-import'))fileInput.click();else if(b.dataset.open)go('Home',b.dataset.open);else if(b.dataset.delete)deleteRide(b.dataset.delete);else if(b.dataset.action==='connect')await connectGarmin();else if(b.dataset.action==='sync')await syncGarmin({manual:true});else if(b.dataset.action==='disconnect')disconnectGarmin();else if(b.dataset.action==='units'){units=units==='imperial'?'metric':'imperial';try{localStorage.setItem('syber-units',units);}catch{}render();}else if(b.dataset.action==='clear'&&!syncBusy&&!importBusy&&confirm('Clear all imported rides from this browser?')){if(storageOK)try{await transact('readwrite',s=>s.clear());}catch{toast('Could not clear stored rides.');return;}rides=[];selected=null;render();}});
document.addEventListener('change',e=>{if(e.target===fileInput)importFiles([...fileInput.files]);else if(e.target.id==='namePreference'){namePreference=e.target.value;try{localStorage.setItem('syber-name-priority',namePreference);}catch{}render();}else if(e.target.id==='trendKind'){trendKind=e.target.value;render();}else if(e.target.id==='compareA'){compareA=e.target.value;render();}else if(e.target.id==='compareB'){compareB=e.target.value;render();}});

function rideName(r){return rideTitle(r,namePreference).name;}
function nameSource(r){return rideTitle(r,namePreference).source;}
let namePreference='trail',batchActive=false,batchTotal=0,batchDone=0,batchFound=0,batchFailed=0,batchStatus='',autoNames=false,namingBusy=false,lastNameAttempt=0,namingStatus='',namingRideId='',trendKind='MTB';const nameAttempts=new Set();let namingTimer=0;
try{autoNames=localStorage.getItem('syber-auto-trails')==='yes';const p=localStorage.getItem('syber-name-priority');if(['trail','garmin','location'].includes(p))namePreference=p;}catch{}
const namingConsent='To identify trails, SyberMTB requests public GIS map data (coarse regional map areas from official regional GIS, USGS, USDA, U.S. Census Bureau or OpenStreetMap). It compares your GPS track on your device. No activity file, detailed GPS trace, health data, or Garmin key is sent to map providers.';
function preferenceControl(){return '<label class="tiny muted" for="namePreference">Ride title priority</label><select id="namePreference" aria-label="Ride title priority">'+[['trail','Mapped trail / park first'],['garmin','Garmin Connect name first'],['location','Park / location first']].map(([v,l])=>'<option value="'+v+'" '+(v===namePreference?'selected':'')+'>'+l+'</option>').join('')+'</select>';}
function bulkNameCard(){
 if(!rides.length)return '';
 const found=rides.filter(r=>nameSource(r)!=='Date fallback').length;
 return '<div class="card bulk-names"><h2>Ride names</h2><div class="tiny muted">'+found+' of '+rides.length+' rides have a mapped, Garmin or custom title.</div><div class="name-settings">'+preferenceControl()+'</div><div class="controls"><button class="btn primary" data-action="bulkNames" '+(batchActive?'disabled':'')+'>Identify &amp; name all rides</button><button class="btn ghost" data-action="autoNames">Auto: '+(autoNames?'On':'Off')+'</button>'+(batchActive?'<button class="btn ghost" data-action="stopNames">Stop after current ride</button>':'')+'</div>'+(batchActive?'<div class="bar"><div style="width:'+100*batchDone/Math.max(1,batchTotal)+'%;background:var(--accent)"></div></div>':'')+'<p class="note">'+escape(batchStatus||'Uses the best available trail, park or Garmin name. Original filenames are retained in ride details.')+'</p></div>';
}
function toggleAutoNames(){
 if(!autoNames&&!confirm('Automatically identify and name synced rides? '+namingConsent))return;
 autoNames=!autoNames;try{localStorage.setItem('syber-auto-trails',autoNames?'yes':'no');}catch{}render();
}
async function beginBulkNaming(){
 if(batchActive||namingBusy)return;
 if(!navigator.onLine){toast('Connect to the internet to identify mapped trails.');return;}
 if(!confirm('Identify and name all saved rides? '+namingConsent))return;
 nameAttempts.clear();batchActive=true;batchDone=batchFound=batchFailed=0;
 batchTotal=rides.filter(r=>trailBounds(r)).length;batchStatus='Preparing '+batchTotal+' GPS rides…';render();
 // Normal Garmin metadata is obtained by the existing authorized sync.
 if(connection&&!syncBusy&&!importBusy){await syncGarmin({manual:true,stay:true});if(!batchActive)return;batchTotal=rides.filter(r=>trailBounds(r)).length;render();}
 if(!batchTotal){batchActive=false;batchStatus='No usable GPS records; Garmin or date titles are still available.';render();}
}
function queueNaming(){
 clearTimeout(namingTimer);if(namingBusy||syncBusy||importBusy||(!autoNames&&!batchActive)||document.visibilityState!=='visible'||!navigator.onLine||!['Home','Rides','Trends'].includes(page))return;
 const eligible=r=>r.origin!=='demo'&&trailBounds(r)&&!nameAttempts.has(r.id)&&(batchActive||r.trailMatch?.version!==NAMING_VERSION);
 const rr=[current(),...rides].filter(eligible);
 if(!rr.length){
  if(batchActive){batchActive=false;batchStatus='Finished: '+batchFound+' mapped rides · '+batchFailed+' lookup failures · '+(batchDone-batchFound-batchFailed)+' without a confident map match. Garmin or date titles remain available.';render();}
  return;
 }
 if(!batchActive&&nameAttempts.size>=12)return;
 namingTimer=setTimeout(()=>{if((autoNames||batchActive)&&document.visibilityState==='visible'&&navigator.onLine&&['Home','Rides','Trends'].includes(page))void identifyCurrent(false,rr[0]);},Math.max(50,10050-(Date.now()-lastNameAttempt)));
}
async function renameRide(r){
 if(r.origin==='demo')return;const v=prompt('Custom ride name (maintained even after automatic updates):',rideName(r));if(v===null)return;const name=cleanName(v);if(!name){toast('Enter a nonempty ride name.');return;}r.manualName=name;await persistName(r);render();
}
async function resetRideName(r){if(!r.manualName)return;delete r.manualName;await persistName(r);render();}
async function persistName(r){if(storageOK)try{await transact('readwrite',st=>st.put(r));}catch{toast('Name could not be saved permanently.');}}
function trailNameCard(r){
 if(r.origin==='demo')return '';
 const result=r.trailMatch;
 return '<div class="card trail-name"><div class="row"><div><h2>Detected trails &amp; ride name</h2><div class="tiny muted">Title source: '+escape(nameSource(r))+'</div></div><button class="btn ghost" data-action="autoNames">Auto: '+(autoNames?'On':'Off')+'</button></div>'+
 (result?.location?'<div class="trail-location"><strong>'+escape(result.location)+'</strong><div class="tiny muted">'+escape(result.locationSource||result.source||'Mapped location')+'</div></div>':'')+
 (result?.names?.length?'<div class="trail-list">'+result.names.map(x=>'<div class="row"><div><strong>'+escape(x.name)+'</strong><div class="tiny muted">'+escape(x.source||result.source||'OpenStreetMap')+'</div></div><span>'+dist(x.metres)+' '+du()+' · '+present(x.share*100)+'%</span></div>').join('')+'</div>':'')+
 (result?'<p class="note">Matched GPS distance: '+present(result.coverage*100)+'%. '+escape(result.warning||'Nearby paths may be ambiguous; unmapped sections remain unnamed.')+'</p>':'<p class="note">Match your recorded route to named public trail geometry, not just the nearest trailhead.</p>')+
 (r.garminName?'<div class="tiny muted">Garmin Connect: '+escape(r.garminName)+'</div>':'')+
 '<div class="tiny muted">Original file: '+escape(r.name)+'</div><div class="name-settings">'+preferenceControl()+'</div>'+
 '<div class="controls"><button class="btn primary" data-action="identify" '+(namingBusy||!trailBounds(r)?'disabled':'')+'>'+(namingBusy?'Identifying…':result?'Check again':'Identify trails')+'</button><button class="btn ghost" data-action="rename">Rename manually</button>'+(r.manualName?'<button class="btn ghost" data-action="resetName">Use automatic title</button>':'')+'<button class="btn ghost" data-page="Rides">Name all rides</button></div><p class="tiny muted">'+escape(namingRideId===r.id?namingStatus:namingBusy?'Identifying another ride…':'')+'</p><div class="tiny muted">Map data: USGS, USDA Forest Service, U.S. Census Bureau, regional public GIS and © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a> · ODbL</div></div>';
}
async function identifyCurrent(manual,r=current()){
 if(r.origin==='demo'||namingBusy||syncBusy||importBusy||!rides.includes(r)||!manual&&(nameAttempts.has(r.id)||!navigator.onLine))return;
 if(!manual&&!autoNames&&!batchActive)return;
 if(!trailBounds(r)){if(manual)toast('Not enough GPS for automatic trail lookup.');return;}
 if(manual&&!autoNames&&!batchActive&&!confirm('Identify named trails? '+namingConsent))return;
 if(Date.now()-lastNameAttempt<2000){if(manual)toast('Please wait a few seconds.');return;}
 const inBatch=batchActive;
 namingBusy=true;namingRideId=r.id;nameAttempts.add(r.id);lastNameAttempt=Date.now();namingStatus='Looking up named trails…';if(page==='Home'||page==='Rides')render();
 try{
  const result=await identifyRide(r,fetch,x=>{namingStatus=x;if(inBatch)batchStatus='Ride '+(batchDone+1)+' of '+batchTotal+' · '+x;if(['Home','Rides'].includes(page))render();});
  if(!rides.includes(r))return;
  // Never downgrade a previous confident result due to a partial service response.
  if(!result.partial||!r.trailMatch?.title||result.title)r.trailMatch=result;
  await persistName(r);
  const mapped=!!(r.trailMatch.title||r.trailMatch.location);
  if(inBatch&&mapped)batchFound++;
  namingStatus=mapped?'Matched mapped trails or location.':'No confident match; Garmin or date title retained.';
 }catch(e){if(inBatch)batchFailed++;namingStatus=e.message||'Map lookup unavailable.';if(manual)toast(namingStatus);}
 finally{if(inBatch){batchDone++;if(batchActive)batchStatus='Processed '+batchDone+' of '+batchTotal+' · '+batchFound+' mapped · '+batchFailed+' lookup failures';}namingBusy=false;if(['Home','Rides','Trends'].includes(page))render();else queueNaming();}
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
 main.innerHTML=title('Ride history','Progress over time','Review your own complete rides by bike category.')+'<div class="controls"><select id="trendKind" aria-label="Bike category"><option value="MTB" '+(trendKind==='MTB'?'selected':'')+'>Mountain bike</option><option value="eMTB" '+(trendKind==='eMTB'?'selected':'')+'>E-MTB</option></select></div>'+
 (!items.length?'<div class="empty">Import or sync complete '+trendKind+' rides to see your trends.</div>':'<div class="card"><div class="kpis">'+kpi('Complete rides',present(items.length),'')+kpi('Total distance',dist(total),du())+kpi('Known ascent',elev(gain),eu())+kpi('Latest ride',date(rr.at(-1).points[0].t),'')+'</div></div><h2 class="section-title">Latest '+last.length+' rides</h2><div class="card"><h2>Distance &amp; climbing</h2>'+
 last.map(x=>'<div class="trend-row"><button class="trend-link" data-open="'+escape(x.r.id)+'">'+escape(rideName(x.r))+' <span>'+date(x.r.points[0].t)+'</span></button><div class="trend-bars"><div><span style="width:'+100*x.a.distance/Math.max(1,...last.map(z=>z.a.distance))+'%"></span></div><strong>'+dist(x.a.distance)+' '+du()+'</strong><div><span style="background:var(--blue);width:'+100*(x.a.ascent??0)/Math.max(1,...last.map(z=>z.a.ascent??0))+'%"></span></div><strong>'+elev(x.a.ascent)+' '+eu()+'</strong></div><div class="tiny muted">Climb rate '+present(x.t.climb.rate)+' m/h · climb HR '+present(x.t.climb.hr)+' bpm</div></div>').join('')+'</div>'+
 '<h2 class="section-title">Repeat-route history</h2><div class="card"><h2>'+escape(rideName(rr.at(-1)))+'</h2><p class="tiny muted">Recent ride compared with up to 12 earlier rides of the same bike category.</p>'+(repeats.length?repeats.map(({old,m})=>'<div class="row segment-row"><div><strong>'+escape(rideName(old))+'</strong><div class="tiny muted">'+date(old.points[0].t)+' · '+present(m.forward*100)+'% ordered match</div></div><div class="right"><strong>'+signed((analyze(rr.at(-1)).elapsed-analyze(old).elapsed)/60)+' min</strong><div class="tiny muted">Latest minus earlier</div></div></div>').join(''):'<p class="note">No confident repeat-route candidates yet.</p>')+'</div>');
}
function replay(){
 const r=current();main.innerHTML=title('Ride replay',escape(rideName(r)),date(r.points[0].t)+' · Recorded GPS timeline')+'<button class="btn ghost replay-back" data-page="Home">← Ride overview</button>'+
 (replaySamples(r).length<2?'<div class="empty">No GPS track available for this ride.</div>':'<div class="card replay-card"><div class="row replay-head"><h2>Animated route</h2><button class="btn ghost" id="replayTopo">Show terrain map</button></div><div class="replay-map"><canvas id="replayCanvas" aria-label="Animated GPS route"></canvas><div class="map-caption" id="replayMapStatus">Offline GPS trace · no basemap</div></div><div class="replay-controls"><button class="btn primary" id="replayPlay">▶ Play</button><button class="btn ghost" id="replayReset">↺ Reset</button><select id="replayRate" aria-label="Playback speed"><option value="15">15×</option><option value="30">30×</option><option value="60" selected>60×</option><option value="120">120×</option><option value="240">240×</option></select></div><input id="replaySeek" aria-label="Ride timeline" type="range" min="0" max="1000" value="0"><div id="replayClock" class="replay-clock">00:00 / 00:00</div><canvas id="replayProfile" aria-label="Elevation during playback"></canvas><div class="kpis replay-kpis">'+['Speed','Altitude','Distance','HR'].map(k=>'<div class="kpi"><small>'+k+'</small><div class="value" id="replay'+k+'">—</div></div>').join('')+'</div><p class="note" id="replayGap"></p><p class="note">USGS terrain is optional and primarily useful in the United States. Map tiles require internet; your recorded route and replay work offline. GPS gaps are not animated as measured movement.</p></div>');
}

window.addEventListener('resize',()=>requestAnimationFrame(drawAll));try{db=await startDB();rides=await transact('readonly',s=>s.getAll());rides.sort((a,b)=>b.points[0].t-a.points[0].t);}catch{storageOK=false;}render();
if(Array.isArray(window.__SYBER_IMPORT)){const incoming=window.__SYBER_IMPORT;delete window.__SYBER_IMPORT;try{await importFiles(incoming.map(f=>new File([Uint8Array.from(atob(f.b64),x=>x.charCodeAt(0))],f.name)));}catch(e){toast('Could not read selected files: '+e.message);}}

if(connection)void syncGarmin();
window.addEventListener('online',()=>{void syncGarmin();if(autoNames||batchActive)queueNaming();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){void syncGarmin();if(autoNames||batchActive)queueNaming();}});
setInterval(()=>void syncGarmin(),60000);
