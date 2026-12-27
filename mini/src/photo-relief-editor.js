import {photoAreas,basePlate} from './photo-relief.js';
import './photo-relief.css';

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
const mm=v=>Number(v.toFixed(3)).toString().replace('.',',');
const between=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2,w:Math.abs(a.x-b.x),d:Math.abs(a.y-b.y)});
const handles=a=>[-1,1].flatMap(i=>[-1,1].map(j=>({x:a.x+i*a.w/2,y:a.y+j*a.d/2})));
const inside=(a,p)=>{
  const x=Math.abs(p.x-a.x)*2/a.w,y=Math.abs(p.y-a.y)*2/a.d;
  return a.kind==='oval'?x*x+y*y<=1:Math.max(x,y)<=1;
};
export async function editPhotoRelief(node,save) {
  const img=new Image();
  img.src=node.partPhoto.url;
  await img.decode();
  const plate=basePlate(node), [W,D,T]=plate.size;
  const dialog=document.createElement('dialog');
  dialog.className='photo-lift';
  dialog.setAttribute('aria-label','Foto anheben');
  dialog.innerHTML=`
    <div class="lift-head"><strong>Foto anheben</strong><span>Platine · ${mm(W)} × ${mm(D)} × ${mm(T)} mm</span>
      <button data-id="cancel">Abbrechen</button><button data-id="save" class="primary">Übernehmen</button></div>
    <div class="lift-content">
      <div class="lift-board">
        <canvas aria-label="Fotobereich aufziehen"></canvas>
        <div class="lift-tools"><button data-id="rect">Rechteck</button><button data-id="oval">Oval</button>
          <button data-id="pan">Verschieben</button><button data-id="minus" aria-label="Verkleinern">−</button>
          <button data-id="plus" aria-label="Vergrößern">+</button><button data-id="fit">Einpassen</button></div>
      </div>
      <section>
        <strong>Aufbauten</strong>
        <select aria-label="Bereich auswählen" data-id="areas"></select>
        <label>Höhe über Platine (mm)<input data-id="h" inputmode="decimal" value="2"></label>
        <div class="lift-pair"><label>Breite (mm)<input data-id="w" inputmode="decimal"></label>
          <label>Tiefe (mm)<input data-id="d" inputmode="decimal"></label></div>
        <div class="lift-pair"><button data-id="copy">Duplizieren</button><button data-id="remove">Entfernen</button></div>
        <output data-id="summary"></output>
        <div data-id="hint" role="status"></div>
      </section>
    </div>`;
  document.body.append(dialog);
  const el=id=>dialog.querySelector('[data-id="'+id+'"]');
  const canvas=dialog.querySelector('canvas'),ctx=canvas.getContext('2d');
  const areas=photoAreas(node);
  let current=areas.length-1,tool='rect',zoom=1,px=0,py=0,drag=null,wait=false;
  const selected=()=>areas[current];
  const hint='Auf dem Foto einen Rahmen aufziehen. Bereich antippen, verschieben oder an den Ecken ändern. Höhen zählen ab der Platine. Bei Überlappung gilt die höhere Fläche.';
  function message(text='') {
    el('hint').textContent=text||hint;
    el('hint').classList.toggle('error',!!text);
  }
  function frame() {
    const {width:vw,height:vh}=canvas.getBoundingClientRect();
    const scale=Math.min((vw-32)/W,(vh-32)/D)*zoom;
    const w=scale*W,d=scale*D;
    px=clamp(px,-Math.max(0,(w-vw)/2+16),Math.max(0,(w-vw)/2+16));
    py=clamp(py,-Math.max(0,(d-vh)/2+16),Math.max(0,(d-vh)/2+16));
    return {vw,vh,w,d,l:(vw-w)/2+px,t:(vh-d)/2+py};
  }
  function draw() {
    const {vw,vh,w,d,l,t}=frame();
    if(vw<35||vh<35)return;
    const ratio=Math.min(3,devicePixelRatio);
    const cw=Math.round(vw*ratio),ch=Math.round(vh*ratio);
    if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch;}
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,vw,vh);
    ctx.save();
    ctx.beginPath();ctx.rect(l,t,w,d);ctx.clip();
    // Inverse of part-photo.js, using the original metric frame even after resizing.
    const {size,offset,extent,angle}=node.partPhoto;
    ctx.translate(l+w/2,t+d/2);
    ctx.scale(w/size[0],d/size[1]);
    ctx.translate(-offset[0],-offset[1]);
    ctx.rotate(angle*Math.PI/180);
    ctx.drawImage(img,-extent[0]/2,-extent[1]/2,...extent);
    ctx.restore();
    for(const [i,a] of areas.entries()){
      const x=l+w*a.x,y=t+d*a.y,hw=w*a.w/2,hd=d*a.d/2;
      ctx.beginPath();
      if(a.kind==='oval')ctx.ellipse(x,y,hw,hd,0,0,2*Math.PI);
      else ctx.rect(x-hw,y-hd,2*hw,2*hd);
      ctx.fillStyle=i===current?'#1ad9db33':'#ffb25022';ctx.fill();
      ctx.strokeStyle='#142333';ctx.lineWidth=4;ctx.stroke();
      ctx.strokeStyle=i===current?'#6cffff':'#ffb250';ctx.lineWidth=2;ctx.stroke();
      ctx.font='bold 13px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      const text=(i+1)+(hw>40?' · '+mm(a.h)+' mm':'');
      ctx.lineWidth=3;ctx.strokeStyle='#121d27';ctx.strokeText(text,x,y);
      ctx.fillStyle='white';ctx.fillText(text,x,y);
      if(i===current)for(const p of handles(a)){
        ctx.beginPath();ctx.arc(l+w*p.x,t+d*p.y,5,0,2*Math.PI);ctx.fill();ctx.lineWidth=2;ctx.stroke();
      }
    }
  }
  function refresh() {
    const a=selected();
    el('areas').replaceChildren(...areas.map((r,i)=>new Option((i+1)+' · '+(r.kind==='oval'?'Oval':'Rechteck')+' · '+mm(r.h)+' mm',i)));
    if(!a)el('areas').add(new Option('Bereich aufziehen',''));
    else el('areas').value=String(current);
    el('areas').disabled=!a;
    el('w').value=a?mm(a.w*W):'';el('d').value=a?mm(a.d*D):'';
    if(a)el('h').value=mm(a.h);
    for(const id of ['w','d','copy','remove'])el(id).disabled=!a;
    el('save').disabled=!areas.length&&!node.photoRelief;
    el('summary').textContent='Gesamthöhe '+mm(T+Math.max(0,...areas.map(r=>r.h)))+' mm';
    for(const k of ['rect','oval','pan'])el(k).setAttribute('aria-pressed',String(tool===k));
    message();draw();
  }
  const value=k=>Number(el(k).value.trim().replace(',','.'));
  function field(k) {
    const v=value(k),a=selected(),limit=k==='h'?10000-T:k==='w'?W:D;
    if(v<.01 || !Number.isFinite(v) || v>limit+.000001) {
      message('Wert von 0,01 bis '+mm(limit)+' mm eingeben.');return false;
    }
    if(a){
      a[k]=v/({h:1,w:W,d:D}[k]);
      a.x=clamp(a.x,a.w/2,1-a.w/2);a.y=clamp(a.y,a.d/2,1-a.d/2);
    }
    refresh();return true;
  }
  for(const k of ['h','w','d']){
    el(k).onchange=()=>field(k);
    el(k).onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();el(k).blur();}};
  }
  el('areas').onchange=()=>{current=Number(el('areas').value);refresh();};
  for(const k of ['rect','oval','pan'])el(k).onclick=()=>{tool=k;refresh();};
  function zoomBy(factor) {
    const next=clamp(zoom*factor,1,16);
    px*=next/zoom;py*=next/zoom;zoom=next;draw();
  }
  el('plus').onclick=()=>zoomBy(1.5);
  el('minus').onclick=()=>zoomBy(1/1.5);
  el('fit').onclick=()=>{px=py=0;zoom=1;draw();};
  canvas.onwheel=e=>{e.preventDefault();zoomBy(e.deltaY<0?1.2:1/1.2);};
  el('remove').onclick=()=>{areas.splice(current,1);current=Math.min(current,areas.length-1);refresh();};
  el('copy').onclick=()=>{
    if(areas.length>=100)return message('Maximal 100 Bereiche.');
    const a=selected(),step=a.w+.02;
    const x=a.x+step+a.w/2<=1?a.x+step:Math.max(a.w/2,a.x-step);
    current=areas.push({...a,x})-1;tool='rect';refresh();
  };
  function point(e,clip=true){
    const r=canvas.getBoundingClientRect(),{l,t,w,d}=frame();
    const x=(e.clientX-r.left-l)/w,y=(e.clientY-r.top-t)/d;
    return clip?{x:clamp(x,0,1),y:clamp(y,0,1)}:{x,y};
  }
  canvas.onpointerdown=e=>{
    if(drag||wait||e.button!==0||!e.isPrimary&&e.pointerType==="touch")return;
    const p=point(e,false),a=selected(),{w,d}=frame();
    const before={current,areas:structuredClone(areas)};
    let action='pan',start=p;
    if(tool!=='pan'){
      const hit=areas.findLastIndex(r=>inside(r,p));
      const corner=a?handles(a).map(q=>Math.hypot((q.x-p.x)*w,(q.y-p.y)*d)):[];
      const closest=Math.min(...corner);
      if(closest<15 && (!inside(a,p)||closest<Math.min(12,a.w*w*.33,a.d*d*.33))){
        start=handles(a)[3-corner.indexOf(closest)];action='size';
      }else if(hit>=0){current=hit;action='move';}
      else {
        if(p.x<0||p.y<0||p.x>1||p.y>1)return;
        if(areas.length>=100)return message('Maximal 100 Bereiche.');
        const h=value('h');
        if(!(h>=.01&&h<=10000-T))return message('Eine gültige Höhe eingeben.');
        current=areas.push({...between(p,p),kind:tool,h})-1;action='size';
      }
    }
    drag={id:e.pointerId,action,start,before,initial:{...selected()},cx:e.clientX,cy:e.clientY,px,py};
    canvas.setPointerCapture(e.pointerId);draw();
  };
  // Coalesce pen and touch input so large photographs redraw at most once per frame.
  let frameRequest=0;
  canvas.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const p=point(e),a=selected(),{action,start,initial}=drag;
    if(action==='pan'){px=drag.px+e.clientX-drag.cx;py=drag.py+e.clientY-drag.cy;}
    if(action==='move'){
      a.x=clamp(initial.x+p.x-start.x,a.w/2,1-a.w/2);
      a.y=clamp(initial.y+p.y-start.y,a.d/2,1-a.d/2);
    }
    if(action==='size')Object.assign(a,between(start,p));
    if(!frameRequest)frameRequest=requestAnimationFrame(()=>{frameRequest=0;draw();});
  };
  function end(e,cancel){
    if(!drag||drag.id!==e.pointerId)return;
    if(!cancel)canvas.onpointermove(e);
    const a=selected(),{w,d}=frame();
    if(cancel||drag.action==='size'&&(a.w*w<4||a.d*d<4||a.w*W<.01||a.d*D<.01)){
      areas.splice(0,areas.length,...drag.before.areas);current=drag.before.current;
    }
    drag=null;refresh();
  }
  canvas.onpointerup=e=>end(e,false);
  canvas.onpointercancel=canvas.onlostpointercapture=e=>end(e,true);
  const observer=new ResizeObserver(draw);
  dialog.oncancel=e=>{if(wait)e.preventDefault();};
  el('cancel').onclick=()=>dialog.close();
  el('save').onclick=async()=>{
    if(wait||drag)return;
    if(selected()&&['w','d','h'].some(k=>!Number.isFinite(value(k))||value(k)<.01||value(k)>({w:W,d:D,h:10000-T}[k])+.0005))
      return message('Bitte Maße und Höhe prüfen.');
    wait=true;dialog.inert=true;message('Berechne Aufbauten …');
    try{await save(areas);dialog.close();}
    catch(error){message(error.message);}
    finally{wait=false;dialog.inert=false;}
  };
  dialog.onclose=()=>{cancelAnimationFrame(frameRequest);observer.disconnect();dialog.remove();};
  dialog.showModal();observer.observe(canvas);refresh();
}
