// Route progress along a deliberately selected route, not turn-by-turn navigation.
const ok=Number.isFinite,clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export class RouteGuide{
 constructor(route,snapshot=null){this.route=route;this.at=null;this.start=null;this.lastD=0;this.off=0;this.on=0;this.status='searching';this.finished=false;this.last=null;this.segment=0;this.continuous=true;if(snapshot&&ok(snapshot.at)&&snapshot.at>=0&&snapshot.at<=route.points.at(-1).d){this.at=snapshot.at;this.lastD=snapshot.lastD||0;this.start=snapshot.start||null;this.status='searching';this.finished=!!snapshot.finished;this.continuous=false;}}
 snapshot(){return {at:this.at,lastD:this.lastD,start:this.start,finished:this.finished};}
 observe(p){
  if(p.breakBefore&&this.start)this.continuous=false;
  if(!this.route?.points?.length||!ok(p.lat)||!ok(p.lon)||!ok(p.accuracy)||p.accuracy>25||p.breakBefore)return this.last=null;
  const track=this.route.points,cy=111195*Math.cos(p.lat*Math.PI/180),proj=q=>[(q.lon-p.lon)*cy,(q.lat-p.lat)*111195];
  let nearest=null;const travelled=this.lastD===null?0:Math.max(0,p.dist-this.lastD),hi=this.at===null?Math.min(200,track.at(-1).d):this.at+Math.min(350,Math.max(90,travelled+60)),lo=this.at===null?0:Math.max(0,this.at-60);
  // Never jump to a distant part of a loop when routes cross.
  for(let i=1;i<track.length;i++){const a=track[i-1],b=track[i];if(b.d<lo||a.d>hi)continue;
   const A=proj(a),B=proj(b),dx=B[0]-A[0],dy=B[1]-A[1],dd=dx*dx+dy*dy;if(dd<.01)continue;
   const f=clamp(-(A[0]*dx+A[1]*dy)/dd,0,1),sep=Math.hypot(A[0]+f*dx,A[1]+f*dy),d=a.d+f*(b.d-a.d);
   if(!nearest||sep<nearest.sep-1||Math.abs(nearest.sep-sep)<1&&Math.abs(d-(this.at??0))<Math.abs(nearest.d-(this.at??0)))nearest={sep,d,i,f,referenceTime:ok(a.t)&&ok(b.t)?a.t+f*(b.t-a.t):null};
  }
  if(!nearest||nearest.sep>Math.max(45,2.2*p.accuracy)){this.off++;this.on=0;if(this.off>=3){this.status='off-route';this.continuous=false;}return this.last={status:this.status,remaining:null};}
  if(nearest.sep>25){this.off=0;this.on=0;return this.last={status:'uncertain',remaining:null};}
  this.off=0;this.on++;if(this.on<2&&this.status!=='on-route')return this.last={status:this.status,remaining:null};
  if(this.at!==null&&nearest.d<this.at-35)this.continuous=false;this.status='on-route';this.lastD=p.dist;this.at=nearest.d;this.segment=nearest.i;
  if(this.start===null)this.start={t:p.t,referenceTime:nearest.referenceTime,d:nearest.d};
  const remaining=Math.max(0,track.at(-1).d-nearest.d);
  // A comparison requires recorded times, start near route beginning and
  // continuous on-route progress. It's a descriptive elapsed-time estimate.
  if(!this.finished&&remaining<=20&&this.start.d<40&&p.t-this.start.t>=60)this.finished=true;
  const ref=nearest.referenceTime!==null&&this.start.referenceTime!==null?nearest.referenceTime-this.start.referenceTime:null;
  const delta=ref>60?p.t-this.start.t-ref:null;
  return this.last={status:'on-route',remaining,at:nearest.d,finished:this.finished,delta:this.continuous&&this.start.d<30?delta:null};
 }
}
export class RideCoach{
 constructor({level='standard',hydration=false,imperial=true}={}){this.level=level;this.hydration=hydration;this.unit=imperial;this.nextD=imperial?5*1609.344:5000;this.step=this.nextD;this.nextWater=1800;this.lastRoute=null;this.lastRemain=null;this.done=false;}
 next({point,route,elapsed,gain}){
  if(!point||!ok(point.speed)||point.speed<.3)return null;
  if(route?.status==='off-route'&&this.lastRoute!=='off-route'){this.lastRoute='off-route';return 'You may have left your planned route. Check the map when safe.';}
  if(route?.status==='on-route'&&this.lastRoute==='off-route'){this.lastRoute='on-route';return 'Likely back on your planned route.';}
  if(route?.status==='on-route')this.lastRoute='on-route';
  if(route?.finished&&!this.done){this.done=true;return 'You have reached the end of your planned route.'+(this.level==='detailed'&&ok(route.delta)&&Math.abs(route.delta)>10?' Approximately '+Math.round(Math.abs(route.delta))+' seconds '+(route.delta<0?'quicker':'longer')+' than your reference recording.':'');}
  if(this.hydration&&elapsed>=this.nextWater){this.nextWater=(Math.floor(elapsed/1800)+1)*1800;return 'Consider taking a water break when it is safe.';}
  if(this.level==='minimal')return null;
  if(point.dist>=this.nextD){const d=point.dist/(this.unit?1609.344:1000);this.nextD=(Math.floor(point.dist/this.step)+1)*this.step;
   return 'You have completed '+d.toFixed(1)+' '+(this.unit?'miles':'kilometers')+(ok(gain)?', with an estimated '+Math.round(gain*(this.unit?3.28084:1))+' '+(this.unit?'feet':'meters')+' of climbing':'')+'.';}
  if(this.level==='detailed'&&ok(route?.remaining)&&route.remaining>50){
   const thresholds=this.unit?[2*1609.344,1609.344,805,200]:[2000,1000,500,200];
   const next=thresholds.slice().reverse().find(x=>route.remaining<=x&&(!this.lastRemain||x<this.lastRemain));
   if(next){this.lastRemain=next;return 'Approximately '+(this.unit?(route.remaining>=805?(route.remaining/1609.344).toFixed(1)+' miles':Math.round(route.remaining*3.28084/50)*50+' feet'):(route.remaining>=1000?(route.remaining/1000).toFixed(1)+' kilometers':Math.round(route.remaining/20)*20+' meters'))+' remaining on your planned route.';}
  }
  return null;
 }
}
