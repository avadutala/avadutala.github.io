// 3-D-style perspective of the recorded GPS/elevation line, not a surveyed terrain mesh.
const ok=Number.isFinite;
export function perspectiveProject(points,w,h,angle=.65){
 const p=points.filter(x=>ok(x.mx)&&ok(x.my)&&ok(x.alt));if(p.length<2)return null;
 let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity,zmin=Infinity,zmax=-Infinity;
 for(const v of p){xmin=Math.min(xmin,v.mx);xmax=Math.max(xmax,v.mx);ymin=Math.min(ymin,v.my);ymax=Math.max(ymax,v.my);zmin=Math.min(zmin,v.alt);zmax=Math.max(zmax,v.alt);}
 const cx=(xmin+xmax)/2,cy=(ymin+ymax)/2,cos=Math.cos(angle),sin=Math.sin(angle),span=Math.max(xmax-xmin,ymax-ymin,1e-7),scale=Math.min(w*.70,h*1.05)/span,zscale=Math.min(1.0,h*.25/Math.max(1,zmax-zmin));
 return (q,ground=false)=>{if(!ok(q.mx)||!ok(q.my)||(!ground&&!ok(q.alt)))return null;const x=(q.mx-cx)*scale,y=(q.my-cy)*scale;return [w/2+x*cos-y*sin,h*.59+(x*sin+y*cos)*.48-(ground?0:(q.alt-zmin)*zscale)];};
}
export function drawPerspective(c,w,h,points,current,ghost,angle=.65){
 const project=perspectiveProject(points,w,h,angle);if(!project)return false;
 c.fillStyle='#14251e';c.fillRect(0,0,w,h);c.lineWidth=1;
 // Ground projection plus rising vertical reference lines makes altitude legible
 // without fabricating off-track terrain.
 let prev=null;
 const line=(ground,color,width)=>{c.beginPath();c.strokeStyle=color;c.lineWidth=width;prev=null;for(const p of points){const q=project(p,ground);if(!q){prev=null;continue;}if(!prev||p.breakBefore||p.t-prev.t>30||p.recordIndex!==prev.recordIndex+1)c.moveTo(...q);else c.lineTo(...q);prev=p;}c.stroke();};
 line(true,'#577264',2);c.strokeStyle='#48644f';let last=-Infinity;
 for(const p of points)if(p.d-last>Math.max(60,points.at(-1).d/30)){const a=project(p,true),b=project(p);if(a&&b){c.beginPath();c.moveTo(...a);c.lineTo(...b);c.stroke();last=p.d;}}
 line(false,'#bbf86b',3.5);
 for(const [p,col] of [[ghost,'#69b9ef'],[current,'#f7ffec']])if(p&&!p.gap){const a=project(p);if(a){c.beginPath();c.arc(...a,5,0,Math.PI*2);c.fillStyle=col;c.fill();}}
 c.fillStyle='#a3bca9';c.font='12px system-ui';c.fillText('Recorded elevation perspective · not a terrain model',12,20);
 return true;
}
export function videoSupported(){return typeof globalThis.MediaRecorder==='function'&&typeof globalThis.HTMLCanvasElement?.prototype?.captureStream==='function';}
export function startClip({map,rider,metrics,done,seconds=12}){
 if(!videoSupported())throw Error('This browser cannot export replay video. Use the shareable PNG ride card instead.');
 const canvas=document.createElement('canvas');canvas.width=960;canvas.height=720;const c=canvas.getContext('2d');
 const stream=canvas.captureStream(24),mime=['video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>MediaRecorder.isTypeSupported?.(t));
 let recorder;try{recorder=mime?new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:2500000}):new MediaRecorder(stream);}catch(e){stream.getTracks().forEach(t=>t.stop());throw e;}
 const chunks=[];let timer,deadline,stopped=false;
 const frame=()=>{c.fillStyle='#102019';c.fillRect(0,0,960,720);c.fillStyle='#bbf86b';c.font='bold 30px system-ui';c.fillText('Syber Trails · Ride replay',28,42);c.drawImage(map,20,65,920,485);if(rider&&rider.width&&rider.height)c.drawImage(rider,625,365,295,185);c.fillStyle='#f3f8f1';c.font='24px system-ui';c.fillText(metrics().slice(0,100),30,626,900);c.font='17px system-ui';c.fillText('Recorded GPS / illustrative rider',30,672);};
 const stop=()=>{if(stopped)return;stopped=true;clearInterval(timer);clearTimeout(deadline);if(recorder.state!=='inactive')recorder.stop();};
 recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onerror=()=>stop();
 recorder.onstop=()=>{clearInterval(timer);clearTimeout(deadline);stream.getTracks().forEach(t=>t.stop());if(chunks.length){const type=recorder.mimeType||mime||'video/webm',b=new Blob(chunks,{type}),url=URL.createObjectURL(b),a=document.createElement('a');a.href=url;a.download='Syber-Trails-replay.'+(type.includes('mp4')?'mp4':'webm');a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}done?.(chunks.length>0);};
 try{frame();recorder.start();timer=setInterval(frame,1000/24);deadline=setTimeout(stop,seconds*1000);}catch(e){stream.getTracks().forEach(t=>t.stop());clearInterval(timer);clearTimeout(deadline);throw e;}
 return stop;
}
