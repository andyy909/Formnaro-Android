import './tablet-sketchbook.css';
import {closeTabletDimensionPad, openTabletDimensionPad} from './tablet-number-pad.js';
import {createPaperStroke, paperLimit, roundPaperPoint, snapPaperPoint, translatePaperStroke} from './tablet-sketchbook-geometry.js';
import {compactSketchQuery} from './tablet-sketch-compact.js';

const maxPages=32, maxPoints=4096, maxBytes=2*1024*1024;
const coordLimit=paperLimit;
const preferencesKey='formnaro-sketchbook-grid-v1';
const presets=[5,10,20,50];
const toolNames={
  pen:'Stift',select:'Auswahl',line:'Linie',rectangle:'Rechteck',circle:'Kreis',arc:'Bogen',point:'Punkt',erase:'Radieren',
};
const geometricTools=new Set(['line','rectangle','circle','arc','point']);
const acceptableSpacing=value=>Number.isFinite(value)&&value>=0.5&&value<=1000;
const formatSpacing=new Intl.NumberFormat('de-DE',{maximumFractionDigits:1});
function readPreferences(){
  let values;
  try{values=JSON.parse(localStorage.getItem(preferencesKey));}catch{}
  return {
    spacing:acceptableSpacing(values?.spacing)?values.spacing:20,
    gridVisible:values?.gridVisible!==false,
    gridSnap:values?.gridSnap===true,
    pointSnap:values?.pointSnap===true,
  };
}
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const isPoint=value=>Array.isArray(value)&&value.length===2&&value.every(n=>Number.isFinite(n)&&Math.abs(n)<=coordLimit);
const size=value=>Number.isInteger(value)&&value>0&&value<=1024;
const vector=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
const shortText=value=>typeof value==='string'&&value.length>0&&value.length<=200;
const notebookId=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value);

function validatePicture(picture){
  const {image,width,height,view,project}=picture??{};
  if(!size(width)||!size(height)||typeof image!=='string'||image.length>270000||
    !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)||
    !['orthographic','perspective'].includes(view?.projection)||!Number.isFinite(view.zoom)||view.zoom<=0||
    ![view.position,view.up,view.target].every(vector)||
    ![project?.opening,project?.revision,project?.name].every(shortText))
    throw Error('Die aufgenommene PC-Ansicht ist ungültig.');
  return {image,width,height,view,project};
}

function readBook(text) {
  if(!text)return {version:1,page:0,pages:[[]]};
  const book=JSON.parse(text);
  if(book.version!==1||(book.origin!==undefined&&!notebookId(book.origin))||
    !Array.isArray(book.pages)||!book.pages.length||book.pages.length>maxPages||
    !Number.isInteger(book.page)||book.page<0||book.page>=book.pages.length||
    !book.pages.every(page=>Array.isArray(page)&&page.every(stroke=>
      Array.isArray(stroke)&&stroke.length>0&&stroke.length<=maxPoints&&stroke.every(isPoint))))
    throw Error('Der gespeicherte Skizzenblock ist beschädigt.');
  if(book.pictures!==undefined){
    if(!book.pictures||typeof book.pictures!=='object'||Array.isArray(book.pictures))
      throw Error('Die Bildseiten im Skizzenblock sind beschädigt.');
    for(const [index,picture] of Object.entries(book.pictures)){
      if(!/^(0|[1-9][0-9]*)$/.test(index)||Number(index)>=book.pages.length)
        throw Error('Eine PC-Ansicht gehört zu keiner gültigen Seite.');
      validatePicture(picture);
    }
  }
  return book;
}

function nearStroke(points,[x,y],radius) {
  let previous=points[0];
  const limit=radius*radius;
  for(const next of points){
    const dx=next[0]-previous[0],dy=next[1]-previous[1];
    const t=clamp(((x-previous[0])*dx+(y-previous[1])*dy)/(dx*dx+dy*dy||1),0,1);
    if((x-previous[0]-t*dx)**2+(y-previous[1]-t*dy)**2<=limit)return true;
    previous=next;
  }
  return false;
}

export function createTabletSketchbook({bridge,openCadSketch,fingerDrawingMode=()=>'auto'}) {
  const dialog=document.createElement('dialog');
  dialog.id='tablet-sketchbook-dialog';
  dialog.setAttribute('aria-labelledby','tablet-sketchbook-title');
  dialog.innerHTML=
    '<canvas aria-label="Zeichenfläche des Skizzenblocks" tabindex="0"></canvas>'+
    '<header class="sketchbook-header">'+
      '<div class="sketchbook-document"><h2 id="tablet-sketchbook-title">Skizzenblock</h2>'+
        '<label>Seite <select data-book="pages"></select></label>'+
        '<button type="button" data-book="new">Neue Seite</button>'+
        (openCadSketch?'<button type="button" data-book="cad">2D-CAD-Skizze</button>':'')+
        '<button type="button" data-book="send" hidden>Seite an PC senden</button></div>'+
      '<button type="button" class="sketchbook-close" data-book="close" title="Schließen" aria-label="Schließen">'+
        '<span>Schließen</span><b aria-hidden="true">×</b></button>'+
      '<div class="sketchbook-tools" role="toolbar" aria-label="Zeichenwerkzeuge">'+
        Object.entries(toolNames).map(([name,label])=>'<button type="button" data-book="'+name+'" aria-pressed="'+(name==='pen')+'">'+label+'</button>').join('')+
        '<button type="button" data-book="delete" disabled>Löschen</button>'+
        '<button type="button" data-book="undo" title="Rückgängig">↶ <span>Rückgängig</span></button>'+
        '<button type="button" data-book="redo" title="Wiederholen">↷ <span>Wiederholen</span></button>'+
        '<button type="button" data-book="fit">Ansicht zurücksetzen</button>'+
      '</div>'+
      '<details class="sketchbook-grid" data-book="grid-menu"><summary>Raster und Fang</summary>'+
        '<div class="sketchbook-grid-options">'+
          '<label><input type="checkbox" data-book="grid-visible"> Raster anzeigen</label>'+
          '<label><input type="checkbox" data-book="grid-snap"> Rasterfang</label>'+
          '<label><input type="checkbox" data-book="point-snap"> Punktfang</label>'+
          '<div role="group" aria-label="Rasterabstand">'+
            presets.map(value=>'<button type="button" data-spacing="'+value+'" aria-pressed="false">'+value+'</button>').join('')+
            '<button type="button" data-book="grid-custom">Eigener Abstand</button></div>'+
        '</div></details>'+
    '</header>'+
    '<footer><span data-book="hint"></span><span data-book="status" role="status"></span></footer>';
  document.body.append(dialog);
  const field=name=>dialog.querySelector('[data-book="'+name+'"]');
  const canvas=dialog.querySelector('canvas'),ctx=canvas.getContext('2d');
  const history=new Map(),redoHistory=new Map(),touches=new Map();
  const compact=matchMedia(compactSketchQuery);
  const preferences=readPreferences();
  let book,interaction,selected=-1,tool='pen',pending=[],hover;
  let penHoverAt=-Infinity;
  let saveTask=Promise.resolve(),saveId=0,sending=false;
  let transform={x:0,y:0,scale:1},width=1,height=1,dpr=1,displayedImage;
  const current=()=>book.pages[book.page];
  const picture=page=>book?.pictures?.[page];
  const center=(background=picture(book?.page))=>{
    transform={x:width/2,y:height/2,scale:background?
      Math.min(1,width/background.width,height/background.height):1};
  };
  const toPaper=({x,y})=>roundPaperPoint([
    clamp((x-transform.x)/transform.scale,-coordLimit,coordLimit),
    clamp((y-transform.y)/transform.scale,-coordLimit,coordLimit),
  ]);
  const snap=(point,exclude)=>snapPaperPoint(point,preferences,current(),10/transform.scale,exclude);
  function point(event){
    const rect=canvas.getBoundingClientRect();
    return {x:event.clientX-rect.left-canvas.clientLeft,y:event.clientY-rect.top-canvas.clientTop};
  }
  function path(points){
    ctx.beginPath();
    if(points.length===1){
      ctx.arc(...points[0],1.15,0,2*Math.PI);
      ctx.fill();
      return;
    }
    ctx.moveTo(...points[0]);
    for(const p of points.slice(1))ctx.lineTo(...p);
    ctx.stroke();
  }
  function drawGrid(){
    if(!preferences.gridVisible)return;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    let spacing=preferences.spacing*transform.scale;
    while(spacing<8)spacing*=2;
    const dark=document.documentElement.dataset.theme==='dark';
    ctx.lineWidth=1;
    ctx.strokeStyle=dark?'#9dbdce38':'#658ca344';
    ctx.beginPath();
    const offset=(origin,step)=>((origin%step)+step)%step;
    for(let x=offset(transform.x,spacing);x<width;x+=spacing){
      const px=Math.round(x*dpr)/dpr;
      ctx.moveTo(px,0);ctx.lineTo(px,height);
    }
    for(let y=offset(transform.y,spacing);y<height;y+=spacing){
      const py=Math.round(y*dpr)/dpr;
      ctx.moveTo(0,py);ctx.lineTo(width,py);
    }
    ctx.stroke();
    ctx.strokeStyle=dark?'#c8e4f66e':'#31798a77';
    ctx.beginPath();
    if(transform.x>=0&&transform.x<width){
      ctx.moveTo(transform.x,0);ctx.lineTo(transform.x,height);
    }
    if(transform.y>=0&&transform.y<height){
      ctx.moveTo(0,transform.y);ctx.lineTo(width,transform.y);
    }
    ctx.stroke();
  }
  function drawMarker(point,size){
    ctx.beginPath();
    ctx.arc(...point,size/transform.scale,0,2*Math.PI);
    ctx.fill();
  }
  function draw(){
    if(!book||!dialog.open)return;
    const background=picture(book.page);
    if(displayedImage!==background?.image){
      displayedImage=background?.image;
      canvas.style.backgroundImage=background?'url("'+background.image+'")':'';
    }
    if(background){
      const width=background.width*transform.scale,height=background.height*transform.scale;
      canvas.style.backgroundSize=width+'px '+height+'px';
      canvas.style.backgroundPosition=(transform.x-width/2)+'px '+(transform.y-height/2)+'px';
    }
    ctx.resetTransform();
    ctx.clearRect(0,0,canvas.width,canvas.height);
    drawGrid();
    ctx.setTransform(dpr*transform.scale,0,0,dpr*transform.scale,dpr*transform.x,dpr*transform.y);
    const dark=document.documentElement.dataset.theme==='dark';
    const color=background?'#fa467e':dark?'#dceefa':'#274554';
    const highlight=dark?'#77d9ec':'#047e99';
    ctx.lineWidth=2.3;
    ctx.lineCap=ctx.lineJoin='round';
    current().forEach((stroke,index)=>{
      if(interaction?.removed?.has(index)||(index===selected&&interaction?.mode==='select'&&interaction.points))return;
      ctx.strokeStyle=ctx.fillStyle=index===selected?highlight:color;
      path(stroke);
    });
    const preview=interaction?.points??hover?.stroke;
    if(preview?.length){
      ctx.strokeStyle=ctx.fillStyle=interaction?.mode==='pen'?color:highlight;
      path(preview);
    }
    ctx.fillStyle=highlight;
    for(const anchor of pending)drawMarker(anchor,3);
    const found=interaction?.snap??hover?.snap;
    if(found?.kind)drawMarker(found.point,4);
  }
  function resize(){
    if(!canvas.clientWidth||!canvas.clientHeight)return;
    const nextWidth=canvas.clientWidth,nextHeight=canvas.clientHeight;
    transform.x+=(nextWidth-width)/2;
    transform.y+=(nextHeight-height)/2;
    width=nextWidth;height=nextHeight;
    dpr=Math.min(window.devicePixelRatio||1,2);
    canvas.width=Math.round(width*dpr);
    canvas.height=Math.round(height*dpr);
    draw();
  }
  new ResizeObserver(resize).observe(canvas);
  function serialized(next){
    const text=JSON.stringify(next);
    if(new TextEncoder().encode(text).length>maxBytes)throw Error('Skizzenblock ist voll. Radieren schafft Platz.');
    return text;
  }
  function persist(text){
    const id=++saveId;
    field('status').textContent='Speichert …';
    saveTask=saveTask.then(async()=>{
      if(id!==saveId)return;
      try{
        const result=await bridge.sketchbookWrite(text);
        if(!result.ok)throw Error(result.error);
        if(id===saveId)field('status').textContent='Lokal gesichert';
      }catch(error){
        if(id===saveId)field('status').textContent=error.message||'Sicherung fehlgeschlagen.';
      }
    });
  }
  function updateHint(){
    const background=picture(book.page);
    let hint=background?'PC-Aufnahme · '+background.project.name:
      'Mit dem S Pen zeichnen. Mit zwei Fingern verschieben und zoomen.';
    if(pending.length&&tool==='arc')hint=pending.length===1?'Punkt auf dem Bogen wählen.':'Bogenendpunkt wählen.';
    else if(pending.length)hint='Zweiten Punkt wählen.';
    else if(tool==='arc')hint='Startpunkt des Bogens wählen.';
    else if(tool==='select')hint='Strich antippen oder verschieben.';
    field('hint').textContent=hint;
  }
  function controls(){
    field('pages').replaceChildren(...book.pages.map((_,i)=>new Option(
      'Seite '+(i+1)+(picture(i)?' · '+picture(i).project.name:''),String(i))));
    field('pages').value=String(book.page);
    updateHint();
    field('new').disabled=book.pages.length>=maxPages;
    field('undo').disabled=!history.get(book.page)?.length;
    field('redo').disabled=!redoHistory.get(book.page)?.length;
    field('delete').disabled=selected<0;
    field('send').hidden=!bridge.pcTransferSendNote;
    field('send').disabled=sending||!(current().length||picture(book.page));
    for(const name of Object.keys(toolNames))field(name).setAttribute('aria-pressed',String(name===tool));
  }
  function accept(next,undo){
    try{
      const text=serialized(next);
      if(undo){
        const past=history.get(book.page)??[];
        past.push(current());
        if(past.length>32)past.shift();
        history.set(book.page,past);
        redoHistory.delete(book.page);
      }
      book=next;
      controls();
      draw();
      persist(text);
      return true;
    }catch(error){field('status').textContent=error.message;return false;}
  }
  function edit(strokes,undo=true){
    const pages=[...book.pages];
    pages[book.page]=strokes;
    return accept({...book,pages},undo);
  }
  const reset=()=>{
    interaction=null;
    hover=null;
    pending=[];
    selected=-1;
    touches.clear();
  };
  const selectPage=page=>{reset();if(accept({...book,page},false)){center();draw();}};
  field('pages').onchange=()=>selectPage(Number(field('pages').value));
  field('new').onclick=()=>{
    if(book.pages.length>=maxPages)return;
    reset();if(accept({...book,page:book.pages.length,pages:[...book.pages,[]]},false)){center();draw();}
  };
  for(const name of Object.keys(toolNames)){
    field(name).onclick=()=>{
      if(name===tool)return;
      reset();
      tool=name;
      controls();
      draw();
    };
  }
  field('delete').onclick=()=>{
    if(selected<0)return;
    const index=selected;
    reset();
    edit(current().filter((_,i)=>i!==index));
  };
  function restoreHistory(from,to){
    const stack=from.get(book.page);
    if(!stack?.length)return;
    reset();
    const previous=stack.pop();
    const destination=to.get(book.page)??[];
    destination.push(current());
    to.set(book.page,destination);
    if(!edit(previous,false)){
      stack.push(previous);
      destination.pop();
    }
  }
  field('undo').onclick=()=>restoreHistory(history,redoHistory);
  field('redo').onclick=()=>restoreHistory(redoHistory,history);
  field('fit').onclick=()=>{center();draw();};
  const toggles={
    'grid-visible':'gridVisible','grid-snap':'gridSnap','point-snap':'pointSnap',
  };
  const spacingButtons=[...dialog.querySelectorAll('[data-spacing]')];
  function refreshGrid(){
    for(const [name,key] of Object.entries(toggles))field(name).checked=preferences[key];
    for(const button of spacingButtons)button.setAttribute('aria-pressed',String(Number(button.dataset.spacing)===preferences.spacing));
    field('grid-custom').textContent='Eigener Abstand · '+formatSpacing.format(preferences.spacing);
  }
  function saveGrid(){
    hover=null;
    try{localStorage.setItem(preferencesKey,JSON.stringify(preferences));}catch{}
    refreshGrid();
    draw();
  }
  function setSpacing(value){
    if(!acceptableSpacing(value))throw Error('Rasterabstand zwischen 0,5 und 1.000 eingeben.');
    preferences.spacing=Math.round(value*10)/10;
    saveGrid();
  }
  for(const [name,key] of Object.entries(toggles)){
    field(name).onchange=()=>{preferences[key]=field(name).checked;saveGrid();};
  }
  for(const button of spacingButtons)button.onclick=()=>setSpacing(Number(button.dataset.spacing));
  field('grid-custom').onclick=()=>openTabletDimensionPad({
    anchor:field('grid-custom'),value:String(preferences.spacing),caption:'Rasterabstand im Skizzenblock',accept:setSpacing,
  });
  field('grid-menu').ontoggle=()=>{if(!field('grid-menu').open)closeTabletDimensionPad(field('grid-custom'));};
  refreshGrid();
  field('send').onclick=async()=>{
    if(sending)return;
    const page=book.page,strokes=current(),background=picture(page)??null;
    sending=true;
    controls();
    try{
      const connected=await bridge.pcTransferLive();
      if(!connected.ok)throw Error(connected.error);
      const opening=connected.state?.project?.opening;
      if(!opening)throw Error('Zuerst ein CAD-Projekt am PC öffnen.');
      if(!book.origin&&!accept({...book,origin:crypto.randomUUID()},false))throw Error(field('status').textContent);
      await saveTask;
      const saved=await bridge.sketchbookRead();
      const disk=saved.ok&&saved.text?readBook(saved.text):null;
      if(disk?.origin!==book.origin||JSON.stringify(disk.pages[page])!==JSON.stringify(strokes)||
        JSON.stringify(disk.pictures?.[page]??null)!==JSON.stringify(background))
        throw Error('Den Skizzenblock zuerst lokal sichern.');
      const note={version:1,page:page+1,origin:book.origin,strokes,picture:background};
      const result=await bridge.pcTransferSendNote({opening,note});
      if(!result.ok)throw Error(result.error);
      field('status').textContent=result.duplicate?'Seite ist bereits am PC gespeichert.':'Seite am PC gespeichert.';
    }catch(error){field('status').textContent=error.message;}
    finally{sending=false;controls();}
  };
  field('close').onclick=()=>dialog.close();
  if(openCadSketch)field('cad').onclick=async()=>{
    const button=field('cad');
    button.disabled=true;
    try{
      await openCadSketch();
      if(dialog.open)dialog.close();
    }catch(error){field('status').textContent=error.message;}
    finally{button.disabled=false;}
  };
  dialog.addEventListener('close',()=>{
    reset();
    field('grid-menu').open=false;
    closeTabletDimensionPad(field('grid-custom'));
  });
  dialog.addEventListener('cancel',event=>{
    if(!pending.length&&!field('grid-menu').open)return;
    event.preventDefault();
    reset();
    field('grid-menu').open=false;
    controls();
    draw();
  });
  canvas.addEventListener('keydown',event=>{
    const key=event.key.toLowerCase();
    if(key==='delete'&&selected>=0){event.preventDefault();field('delete').click();}
    if((event.ctrlKey||event.metaKey)&&(key==='z'||key==='y')){
      event.preventDefault();
      field(key==='y'||event.shiftKey?'redo':'undo').click();
    }
  });
  function previewGeometry(anchors,end){
    const points=[...anchors,end];
    if(tool==='arc'&&points.length<3)return points;
    return createPaperStroke(tool,points);
  }
  function takeContact(event){
    const p=toPaper(point(event));
    if(interaction.removed){
      current().forEach((stroke,i)=>{if(nearStroke(stroke,p,13/transform.scale))interaction.removed.add(i);});
      return;
    }
    if(interaction.mode==='select'){
      if(selected<0)return;
      const offset=p.map((n,i)=>n-interaction.origin[i]);
      if(!interaction.points&&Math.hypot(...offset)*transform.scale<3)return;
      const stroke=current()[selected],anchor=stroke[0];
      const found=snap(anchor.map((n,i)=>n+offset[i]),selected);
      interaction.points=translatePaperStroke(stroke,found.point.map((n,i)=>n-anchor[i]));
      interaction.snap=found;
      return;
    }
    if(interaction.mode==='pen'){
      const points=interaction.points,last=points.at(-1);
      if(points.length<maxPoints&&(!last||Math.hypot(p[0]-last[0],p[1]-last[1])*transform.scale>0.75))points.push(p);
      return;
    }
    interaction.snap=snap(p);
    interaction.points=previewGeometry(interaction.anchors,interaction.snap.point);
  }
  function pair(){
    if(touches.size!==2)return null;
    const [one,two]=touches.values();
    return {x:(one.x+two.x)/2,y:(one.y+two.y)/2,distance:Math.hypot(one.x-two.x,one.y-two.y)};
  }
  canvas.addEventListener('pointerdown',event=>{
    if(event.pointerType==='touch'){
      event.preventDefault();
      if(interaction&&interaction.pointerType!=='touch')return;
      touches.set(event.pointerId,point(event));
      canvas.setPointerCapture(event.pointerId);
      if(touches.size>1){
        if(interaction){
          selected=interaction.originalSelection;
          interaction=null;
          controls();
          draw();
        }
        return;
      }
      const mode=fingerDrawingMode();
      if(!compact.matches||mode==='off'||(mode==='auto'&&performance.now()-penHoverAt<450))return;
    }
    if(event.pointerType==='pen'){
      penHoverAt=performance.now();
      if(interaction?.pointerType==='touch'){
        selected=interaction.originalSelection;
        interaction=null;
        controls();
      }
    }
    if(interaction||event.button!==0)return;
    event.preventDefault();
    canvas.focus({preventScroll:true});
    const p=toPaper(point(event));
    const originalSelection=selected;
    hover=null;
    if(tool==='select'){
      selected=current().findLastIndex(stroke=>nearStroke(stroke,p,10/transform.scale));
      controls();
      if(selected<0&&event.pointerType!=='touch'){draw();return;}
      interaction={id:event.pointerId,mode:tool,origin:p};
    }else if(tool==='erase'){
      interaction={id:event.pointerId,mode:tool,removed:new Set()};
    }else if(tool==='pen'){
      interaction={id:event.pointerId,mode:tool,points:[]};
    }else{
      const anchors=tool==='arc'||tool==='point'?pending:(pending.length?pending:[snap(p).point]);
      interaction={id:event.pointerId,mode:tool,origin:p,anchors};
    }
    interaction.pointerType=event.pointerType;
    interaction.originalSelection=originalSelection;
    canvas.setPointerCapture(event.pointerId);
    takeContact(event);
    draw();
  });
  canvas.addEventListener('pointermove',event=>{
    if(event.pointerType==='pen')penHoverAt=performance.now();
    if(interaction?.id===event.pointerId){
      if(touches.has(event.pointerId))touches.set(event.pointerId,point(event));
      takeContact(event);
      draw();
    }else if(touches.has(event.pointerId)){
      const before=pair();
      touches.set(event.pointerId,point(event));
      const after=pair();
      if(!interaction&&before?.distance>4&&after?.distance>4){
        const scale=clamp(transform.scale*after.distance/before.distance,0.25,6);
        const ratio=scale/transform.scale;
        transform={x:after.x-(before.x-transform.x)*ratio,y:after.y-(before.y-transform.y)*ratio,scale};
        hover=null;
        draw();
      }
    }else if(!interaction&&event.pointerType!=='touch'&&geometricTools.has(tool)){
      const found=snap(toPaper(point(event)));
      hover={snap:found,stroke:pending.length?previewGeometry(pending,found.point):null};
      if(preferences.gridSnap||preferences.pointSnap||pending.length)draw();
    }
  });
  canvas.addEventListener('pointerleave',event=>{
    if(event.pointerType==='pen')penHoverAt=-Infinity;
    if(hover){hover=null;draw();}
  });
  function finishGeometry(change){
    const p=change.snap.point;
    if(change.mode==='arc'){
      const same=pending.some(point=>point[0]===p[0]&&point[1]===p[1]);
      if(!same&&pending.length<2)pending=[...pending,p];
      else if(change.points?.length&&!same){
        pending=[];
        edit([...current(),change.points]);
      }else if(pending.length===2){
        field('status').textContent='Für den Bogen einen anderen Endpunkt wählen.';
      }
    }else if(change.points?.length){
      pending=[];
      edit([...current(),change.points]);
    }else if(!pending.length){
      pending=change.anchors;
    }
    updateHint();
  }
  function finish(event,commit){
    touches.delete(event.pointerId);
    if(event.pointerId!==interaction?.id)return;
    if(commit)takeContact(event);
    const change=interaction;
    interaction=null;
    if(!commit&&change.mode==='select'){
      selected=change.originalSelection;
      controls();
    }
    if(commit){
      if(change.removed?.size)edit(current().filter((_,i)=>!change.removed.has(i)));
      else if(change.mode==='select'&&change.points?.some((p,i)=>p[0]!==current()[selected][i][0]||p[1]!==current()[selected][i][1])){
        edit(current().map((stroke,index)=>index===selected?change.points:stroke));
      }else if(change.mode==='pen'&&change.points.length)edit([...current(),change.points]);
      else if(geometricTools.has(change.mode))finishGeometry(change);
    }
    draw();
  }
  canvas.addEventListener('pointerup',event=>finish(event,true));
  canvas.addEventListener('pointercancel',event=>finish(event,false));
  canvas.addEventListener('lostpointercapture',event=>finish(event,false));
  return {
    async open(snapshot){
      if(!book){
        const result=await bridge.sketchbookRead();
        if(!result.ok)throw Error(result.error);
        book=readBook(result.text);
      }
      if(snapshot){
        if(book.pages.length>=maxPages)throw Error('Der Skizzenblock hat bereits 32 Seiten.');
        const background=validatePicture(snapshot),image=new Image();
        image.src=background.image;
        await image.decode();
        if(image.naturalWidth!==background.width||image.naturalHeight!==background.height)
          throw Error('Die Abmessungen des PC-Bildes stimmen nicht.');
        const page=book.pages.length;
        if(!accept({...book,page,pages:[...book.pages,[]],pictures:{...book.pictures,[page]:background}},false))
          throw Error(field('status').textContent);
      }
      if(!dialog.open){dialog.showModal();resize();}
      reset();center();controls();draw();
    },
  };
}
