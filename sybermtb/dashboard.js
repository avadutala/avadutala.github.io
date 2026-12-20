// Local presentation preferences only; never changes the ride data or units.
export const METRICS=[
 ['heart','Average heart rate'],['maxSpeed','Peak speed'],['moving','Moving time'],
 ['stopped','Recorded stopped time'],['climbRate','Climbing rate'],['descentSpeed','Descent speed'],
 ['grit','Garmin grit'],['flow','Garmin flow'],['jumps','Garmin jumps'],
 ['brakes','Deceleration events'],['coast','Coasting estimate']
];
export const PANELS=[['replay','Inline ride replay'],['elevation','Elevation profile'],['composition','Ride composition'],['trails','Individual trail performance'],['fingerprint','Performance fingerprint'],['sensors','Sensor inspector']];
const defaults={mobile:{metrics:[],panels:['replay']},desktop:{metrics:['heart','maxSpeed'],panels:['replay','elevation','composition']}};
export function interfaceMode({userAgent='',platform='',maxTouchPoints=0,uaMobile=false,narrow=false}={}){
 // Do not make a desktop computer a GPS recorder just because its window is narrow.
 const portable=!!uaMobile||/iPhone|iPod|iPad|Android|Mobile|Windows Phone/i.test(userAgent)||(platform==='MacIntel'&&maxTouchPoints>1);
 return {mobile:portable||!!narrow,canRecord:portable};
}
export function normalizePreferences(value,layout='mobile'){
 const base=defaults[layout]||defaults.mobile;
 const pick=(items,options,fallback)=>Array.isArray(items)?options.map(([id])=>id).filter(id=>items.includes(id)):[...fallback];
 return {metrics:pick(value?.metrics,METRICS,base.metrics),panels:pick(value?.panels,PANELS,base.panels)};
}
export const prefKey=layout=>'syber-dashboard-preferences-v1-'+layout;
export function readPreferences(storage,layout){try{return normalizePreferences(JSON.parse(storage.getItem(prefKey(layout))),layout);}catch{return normalizePreferences(null,layout);}}
export function writePreferences(storage,layout,prefs){const value=normalizePreferences(prefs,layout);try{storage.setItem(prefKey(layout),JSON.stringify(value));}catch{}return value;}
export function navItems(mobile,canRecord){
 return mobile?[['Home','⌂','Home'],['Explore','⌁','Explore'],...(canRecord?[['Record','◉','Record']]:[]),['Rides','▤','History'],['More','◉','Profile']]:
 [['Home','⌂','Dashboard'],['Rides','▤','Ride library'],['Analysis','◫','Ride analysis'],['Replay','▷','Ride replay'],['Explore','⌁','Explore'],['Trails','⌁','Trails'],['More','◉','Profile'],['Compare','≋','Compare'],['Trends','↗','Trends'],['Sources','⚙','Settings']];
}
