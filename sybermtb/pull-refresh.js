// Touch-only, top-of-Home refresh. Keep map gestures and normal scrolling independent.
export const RELEASE_DISTANCE=90;
export function pullDistance(dx,dy){
 if(dy<=0||Math.abs(dx)>dy*.75)return 0;
 return Math.min(110,dy*.6/(1+dy/620));
}
export function installPullRefresh({root,indicator,enabled,atTop,onRefresh}){
 if(!root?.addEventListener||!indicator)return ()=>{};
 let gesture=null,refreshing=false;
 const paint=(offset,label)=>{
  root.style.transform=offset?'translateY('+offset+'px)':'';
  indicator.hidden=!label;
  if(label){indicator.textContent=label;indicator.classList?.toggle('refreshing',refreshing);}
 };
 const reset=()=>{gesture=null;root.classList?.remove('pulling');paint(0,refreshing?'Syncing rides…':'');};
 const start=e=>{
  if(refreshing||!enabled()||!atTop()||e.touches.length!==1||e.target?.closest?.('button,input,select,textarea,a,summary,canvas,.replay-map,[role="button"],[data-no-pull]'))return;
  const t=e.touches[0];gesture={x:t.clientX,y:t.clientY,armed:false,locked:false};
 };
 const move=e=>{
  if(!gesture)return;
  if(!enabled()||!atTop()||e.touches.length!==1){reset();return;}
  const t=e.touches[0],dx=t.clientX-gesture.x,dy=t.clientY-gesture.y;
  if(!gesture.locked){if(Math.abs(dx)>9&&Math.abs(dx)>dy*.75||dy<-6){reset();return;}if(dy<7)return;gesture.locked=true;}
  const offset=pullDistance(dx,dy);
  if(offset&&e.cancelable)e.preventDefault();
  gesture.armed=offset>0&&dy>=RELEASE_DISTANCE;
  root.classList?.add('pulling');paint(offset,offset?(gesture.armed?'Release to sync':'Pull to sync'):'');
 };
 const end=async()=>{
  if(!gesture)return;
  const run=gesture.armed&&enabled();reset();
  if(!run||refreshing)return;
  refreshing=true;paint(0,'Syncing rides…');
  try{await onRefresh();}finally{refreshing=false;reset();}
 };
 root.addEventListener('touchstart',start,{passive:true});
 root.addEventListener('touchmove',move,{passive:false});
 root.addEventListener('touchend',end);
 root.addEventListener('touchcancel',reset);
 return ()=>{root.removeEventListener('touchstart',start);root.removeEventListener('touchmove',move);root.removeEventListener('touchend',end);root.removeEventListener('touchcancel',reset);reset();};
}
