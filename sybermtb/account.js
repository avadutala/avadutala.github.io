// Account connection for invited SyberMTB pilot users. Garmin credentials never reach this client.
export const ACCOUNT_ORIGIN='https://sybermtb-garmin.avadutala.workers.dev';
const SESSION='syber-garmin-account-v1', PENDING='syber-garmin-account-pending-v1';
const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const b64url=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const digest=async x=>b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))));
export function loadAccount(local,session){
 for(const [supplied,name] of [[local,'localStorage'],[session,'sessionStorage']]){
  try{const storage=supplied??globalThis[name];const a=JSON.parse(storage.getItem(SESSION)||'null');if(valid(a?.token)&&Number.isFinite(a.expires)&&a.expires>Date.now())return {token:a.token,expires:a.expires,lastSuccess:0,remember:name==='localStorage',trusted:a.trusted===true};if(a)storage.removeItem(SESSION);}catch{}
 }
 return null;
}
export function storeAccount(account,remember,local,session){
 try{local??=globalThis.localStorage;session??=globalThis.sessionStorage;local?.removeItem(SESSION);session?.removeItem(SESSION);if(account){const storage=remember?local:session;storage.setItem(SESSION,JSON.stringify({token:account.token,expires:account.expires,trusted:account.trusted===true}));}return true;}catch{return false;}
}
export async function beginAccount(remember,storage=globalThis.sessionStorage){
 const verifier=b64url(crypto.getRandomValues(new Uint8Array(32))),challenge=await digest(verifier);
 // No verifier in navigation URL, only a SHA-256 challenge.
 storage.setItem(PENDING,JSON.stringify({verifier,remember:!!remember,until:Date.now()+15*60*1000}));
 return ACCOUNT_ORIGIN+'/garmin/app/connect?challenge='+challenge;
}
export function readReturn(location=globalThis.location,history=globalThis.history){
 const raw=location?.hash||'';if(!/^#garmin-(handoff|result)=/.test(raw))return null;
 // Strip the return fragment before any other UI or network activity.
 try{history.replaceState(null,'',location.pathname+location.search);}catch{}
 const p=new URLSearchParams(raw.slice(1));
 if(p.has('garmin-handoff'))return {code:p.get('garmin-handoff')};
 return {result:p.get('garmin-result')};
}
class AccountError extends Error{constructor(message,status=0){super(message);this.status=status;}}
async function api(path,{account,body,method='GET',fetcher=fetch}={}){
 let r;try{const headers={};if(account){if(!valid(account.token))throw Error('invalid session');headers.Authorization='Bearer '+account.token;}if(body)headers['Content-Type']='application/json';r=await fetcher(ACCOUNT_ORIGIN+'/garmin/app/'+path,{method,headers,...(body?{body:JSON.stringify(body)}:{}),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(90000)});}catch{throw new AccountError('Could not reach the Garmin account service. Retry when online.');}
 if(!r.ok){let body;try{body=await r.json();}catch{}throw new AccountError(typeof body?.error==='string'&&body.error.length<180?body.error:'Garmin account request failed (HTTP '+r.status+').',r.status);}
 return r;
}
export async function completeAccount(result,storage=globalThis.sessionStorage,fetcher=fetch){
 let pending;try{pending=JSON.parse(storage.getItem(PENDING)||'null');storage.removeItem(PENDING);}catch{}
 if(result?.result)throw new AccountError(result.result==='permission'?'Activity access was not granted.':'Garmin sign-in was cancelled.');
 if(!valid(result?.code)||!valid(pending?.verifier)||pending.until<Date.now()||typeof pending.remember!=='boolean')throw new AccountError('This sign-in was not started in this browser. Open Syber Trails in the same browser and connect again.');
 const r=await api('exchange',{method:'POST',body:{code:result.code,verifier:pending.verifier,remember:pending.remember},fetcher}),data=await r.json();
 if(data.version!==1||!valid(data.session)||!Number.isFinite(data.expires)||data.expires<=Date.now())throw new AccountError('Invalid sign-in response. Try again.');
 return {account:{token:data.session,expires:data.expires,lastSuccess:0,remember:pending.remember,trusted:data.trusted===true},remember:pending.remember};
}
export async function accountRides(account,after='',fetcher=fetch){
 if(after&&!/^\d{1,20}$/.test(after))throw Error('Invalid ride page.');
 const params=new URLSearchParams();if(after)params.set('after',after);if(account.remember)params.set('remember','1');
 const r=await api('rides'+(params.size?'?'+params.toString():''),{account,fetcher}),d=await r.json();
 if(d.version!==1||!Array.isArray(d.activities)||d.activities.length>100||!Number.isSafeInteger(d.pending)||d.pending<0||!Number.isSafeInteger(d.failed)||d.failed<0||typeof d.delivery!=='boolean')throw Error('Unexpected Garmin account response.');
 let prev=after;
 const activities=d.activities.map(a=>{if(!a||typeof a.id!=='string'||!/^\d{1,20}$/.test(a.id)||a.id<=prev||!['MTB','eMTB'].includes(a.type)||!/^\d{4}-\d{2}-\d{2}$/.test(a.date)||typeof a.name!=='string'||a.name.length>160)throw Error('Invalid Garmin ride metadata.');prev=a.id;return a;});
 if(d.next!==null&&(activities.length!==100||d.next!==prev||d.next===after))throw Error('Unexpected Garmin ride page.');
 // Older Worker releases omit renewal fields; continue importing without
 // assuming renewal succeeded. Never treat a malformed expiry as renewal.
 const session=typeof d.trusted==='boolean'&&Number.isSafeInteger(d.sessionExpires)&&d.sessionExpires>Date.now()&&d.sessionExpires<=Date.now()+91*86400000?{trusted:d.trusted,expires:d.sessionExpires}:null;
 return {activities,next:d.next,pending:d.pending,failed:d.failed,delivery:d.delivery,session};
}
export async function accountFIT(account,activity,fetcher=fetch){
 if(!/^\d{1,20}$/.test(activity.id))throw Error('Invalid ride identifier.');
 const r=await api('file/'+activity.id,{account,fetcher});
 if(!r.body)throw Error('Empty FIT response.');
 const reader=r.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>25*1024*1024){await reader.cancel();throw Error('FIT file is too large.');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.byteLength;}
 if(size<14||bytes[8]!==46||bytes[9]!==70||bytes[10]!==73||bytes[11]!==84)throw Error('Garmin did not return an original FIT file.');
 return {bytes,name:'Garmin_MTB_'+activity.date+'_'+activity.id+'.fit'};
}
export async function endAccount(account,disconnect,fetcher=fetch){
 const r=await api(disconnect?'disconnect':'sign-out',{method:'POST',account,fetcher}),d=await r.json();
 if(d.version!==1||d[disconnect?'disconnected':'signedOut']!==true)throw Error('Unable to confirm Garmin connection change.');
}

// Update only the same remembered credential, not one replaced or signed out
// by another tab. In-memory timestamps should reflect a confirmed server renewal.
export function saveRenewal(account,session,storage=globalThis.localStorage){
 if(!account?.remember||session?.trusted!==true||!Number.isSafeInteger(session.expires)||session.expires<=Date.now()||session.expires>Date.now()+91*86400000)return false;
 account.expires=Math.max(account.expires,session.expires);account.trusted=true;
 try{const existing=JSON.parse(storage.getItem(SESSION)||'null');if(existing?.token!==account.token)return false;
 if(existing.trusted===true&&existing.expires>=account.expires)return true;
 storage.setItem(SESSION,JSON.stringify({token:account.token,expires:Math.max(Number.isFinite(existing.expires)?existing.expires:0,account.expires),trusted:true}));return true;
 }catch{return false;}
}
