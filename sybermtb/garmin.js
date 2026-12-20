// Browser-to-relay protocol. Only the limited read-only pairing code is used here.
export const POLL_MS=15*60*1000;
const STORAGE='syber-garmin-relay-v1';
export function validRelay(value){
 try{
   const u=new URL(String(value).trim());
   if(u.protocol!=='https:'||!/^([a-z0-9-]+\.){2}workers\.dev$/i.test(u.hostname)||u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null;
   return u.origin;
 }catch{return null;}
}
export function validCode(value){return typeof value==='string'&&value.length>=24&&value.length<=128&&!/[^\x21-\x7e]/.test(value);}
export function loadConnection(storage){
 try{storage??=globalThis.localStorage;const v=JSON.parse(storage.getItem(STORAGE)||'null');if(v&&validRelay(v.url)&&validCode(v.code))return {url:validRelay(v.url),code:v.code,remember:true,lastSuccess:Number(v.lastSuccess)||0};}catch{}
 return null;
}
export function persistConnection(conf,storage){
 try{storage??=globalThis.localStorage;if(conf?.remember){storage.setItem(STORAGE,JSON.stringify({url:conf.url,code:conf.code,lastSuccess:conf.lastSuccess||0}));}else{storage.removeItem(STORAGE);}return true;}catch{return false;}
}
function errorFor(status,body){if(status===401)return 'Pairing code rejected. Check your connection settings.';if(status===429)return 'Garmin rate limit reached. Try later.';return typeof body?.error==='string'&&body.error.length<180?body.error:'Relay request failed (HTTP '+status+').';}
async function request(conf,path,ticket,fetcher=fetch){
 const url=validRelay(conf.url);
 if(!url||!validCode(conf.code))throw Error('Connection details are invalid.');
 const headers={Authorization:'Bearer '+conf.code};if(ticket)headers['X-SyberMTB-Ticket']=ticket;
 let r;try{r=await fetcher(url+path,{method:'GET',headers,credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(90000)});}catch{throw Error('Could not reach your private relay. Check its URL and internet connection.');}
 if(!r.ok){let error;try{error=await r.json();}catch{}throw Error(errorFor(r.status,error));}
 return r;
}
export async function listActivities(conf,fetcher=fetch){
 const r=await request(conf,'/v1/activities',null,fetcher),data=await r.json();
 if(data.version!==1||!Array.isArray(data.activities)||data.activities.length>15)throw Error('Unexpected relay response. Check the relay version.');
 return data.activities.filter(x=>x&&typeof x.id==='string'&&/^\d{1,20}$/.test(x.id)&&['MTB','eMTB'].includes(x.type)&&typeof x.ticket==='string'&&x.ticket.length<=600).map(x=>({id:x.id,type:x.type,ticket:x.ticket,date:/^\d{4}-\d{2}-\d{2}$/.test(x.date)?x.date:'undated',name:typeof x.name==='string'?x.name.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,160):''}));
}
export async function listActivityPage(conf,offset=0,fetcher=fetch){
 if(!Number.isSafeInteger(offset)||offset<0||offset%30!==0||offset>9999990)throw Error('Invalid history page.');
 const r=await request(conf,'/v1/history?offset='+offset,null,fetcher),data=await r.json();
 if(data.version!==1||data.offset!==offset||!Number.isInteger(data.scanned)||data.scanned<0||data.scanned>30||
    data.next!==(data.scanned===30?offset+30:null)||!Array.isArray(data.activities)||data.activities.length>data.scanned||
    typeof data.pageTag!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(data.pageTag))throw Error('Unexpected history response. Check the relay version.');
 const activities=data.activities.map(x=>{
  if(!x||typeof x.id!=='string'||!/^\d{1,20}$/.test(x.id)||!['MTB','eMTB'].includes(x.type)||typeof x.ticket!=='string'||x.ticket.length>600)throw Error('Invalid history activity.');
  return {id:x.id,type:x.type,ticket:x.ticket,date:/^\d{4}-\d{2}-\d{2}$/.test(x.date)?x.date:'undated',name:typeof x.name==='string'?x.name.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,160):''};
 });
 return {scanned:data.scanned,next:data.next,pageTag:data.pageTag,activities};
}
export async function downloadActivity(conf,a,fetcher=fetch){
 if(!/^\d{1,20}$/.test(a.id)||!a.ticket)throw Error('Invalid activity authorization.');
 const r=await request(conf,'/v1/activity/'+a.id,a.ticket,fetcher);
 // Bound memory even if upstream omitted Content-Length.
 if(!r.body)throw Error('Empty activity response.');
 const rd=r.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await rd.read();if(done)break;size+=value.byteLength;if(size>60e6){await rd.cancel();throw Error('Activity exceeds the 60 MB limit.');}chunks.push(value);}}finally{rd.releaseLock();}
 const b=new Uint8Array(size);let off=0;for(const x of chunks){b.set(x,off);off+=x.byteLength;}
 const fit=b.length>14&&b[8]===46&&b[9]===70&&b[10]===73&&b[11]===84;
 const zip=b.length>22&&b[0]===80&&b[1]===75&&b[2]===3&&b[3]===4;
 if(!fit&&!zip)throw Error('Garmin response was not an original FIT or ZIP.');
 return {bytes:b,name:'Garmin_MTB_'+a.date+'_'+a.id+(fit?'.fit':'.zip')};
}
