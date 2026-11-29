import {android} from './platform.js';
import {openTabletDimensionPad,closeTabletDimensionPad,usesTabletNumberPad} from './tablet-number-pad.js';

// The scale annotations use the Mini handle frame.
const cadPoint=(m,p)=>[0,1,2].map(k=>m[k]*p[0]+m[k+4]*p[1]+m[k+8]*p[2]+m[k+12]);

// Screen-space annotations of the same local CAD bounds used by corner resize.
// Label placement follows the same projected bounds as the handles.
export function createScaleDimensions({viewport,projectPoint,getPreferences,onEdit}) {
  const ns='http://www.w3.org/2000/svg',overlay=document.createElement('div');
  overlay.className='cad-scale-dimensions';overlay.hidden=true;
  const svg=document.createElementNS(ns,'svg');overlay.append(svg);
  let state=null,lastDraw=null,editing=null;
  const rows=[0,1,2].map(axis=>{
    const path=document.createElementNS(ns,'path'),label=document.createElement('div');
    label.className='cad-scale-dimension';label.dataset.axis=String(axis);
    const readout=document.createElement('span'),button=document.createElement('button'),input=document.createElement('input');
    button.type='button';button.hidden=true;
    input.type='text';input.inputMode='decimal';input.enterKeyHint='done';input.autocomplete='off';input.hidden=true;
    input.maxLength=16;
    function finish(apply,blur=false){
      if(editing?.axis!==axis)return;
      const text=input.value.trim();
      if(apply&&state?.editable&&text!==editing.initial){
        try{
          if(!/^\d+(?:[.,]\d+)?$/.test(text))throw Error('Ein Maß in Millimetern eingeben.');
          onEdit(axis,Number(text.replace(',','.')));
        }catch(error){
          if(!blur){input.setCustomValidity(error.message);input.reportValidity();return;}
        }
      }
      if(editing?.axis!==axis)return;
      editing=null;input.hidden=true;input.setCustomValidity('');button.hidden=!state?.editable;
      if(document.activeElement===input)input.blur();
    }
    button.onclick=event=>{
      if(!state?.editable)return;
      const initial=Number(state.sizes[axis].toFixed(8)).toString().replace('.',getPreferences().language==='en'?'.':',');
      if(android&&usesTabletNumberPad(event)){
        openTabletDimensionPad({anchor:button,value:initial,caption:input.getAttribute('aria-label'),accept:value=>{
          if(state?.editable)onEdit(axis,value);
        }});
        return;
      }
      editing={axis,initial};input.value=initial;button.hidden=true;input.hidden=false;input.focus();input.select();
    };
    input.oninput=()=>input.setCustomValidity('');
    input.onblur=()=>finish(true,true);
    input.onkeydown=event=>{
      if(event.key==='Enter'||event.key==='Escape'){event.preventDefault();event.stopPropagation();finish(event.key==='Enter');}
    };
    label.append(readout,button,input);
    svg.append(path);overlay.append(label);return {path,label,readout,button,input,finish};
  });
  viewport.append(overlay);
  function update(value) {state=value;draw();}
  function draw() {
    if(!state)return;
    const rect=viewport.getBoundingClientRect(),{bounds,worldMatrix,sizes,editable,axes,corner}=state;
    const corners=Array.from({length:8},(_,n)=>projectPoint(cadPoint(worldMatrix,[0,1,2].map(k=>n&(1<<k)?bounds.max[k]:bounds.min[k]))));
    const signature=JSON.stringify([corners,rect.left,rect.top,rect.width,rect.height,sizes,editable,axes,corner,getPreferences().language]);if(signature===lastDraw)return;lastDraw=signature;
    if(corners.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.z < -1||p.z > 1)){overlay.hidden=true;return;}
    overlay.hidden=false;
    const center={x:corners.reduce((s,p)=>s+p.x,0)/8,y:corners.reduce((s,p)=>s+p.y,0)/8};
    const english=getPreferences().language==='en',names=english?['Width','Depth','Height']:['Breite','Tiefe','Höhe'];
    const occupied=[];
    rows.forEach(({path,label,readout,button,input},axis)=>{
      const show=!axes||axes.includes(axis);
      label.hidden=!show;path.style.display=show?'':'none';
      if(!show)return;
      const candidates=corners.flatMap((a,n)=>{
        if(n&(1<<axis))return [];const b=corners[n|(1<<axis)],dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
        if(length<8)return [];let nx=-dy/length,ny=dx/length;
        const mx=(a.x+b.x)/2,my=(a.y+b.y)/2;if(nx*(mx-center.x)+ny*(my-center.y)<0){nx=-nx;ny=-ny;}
        const adjacent=corner&&axis<2&&(n&4)===0&&Boolean(n&(1<<(1-axis)))===(corner[1-axis]>0);
        return [{a,b,dx,dy,length,nx,ny,mx,my,adjacent,score:Math.hypot(mx-center.x,my-center.y)}];
      }).sort((a,b)=>Number(Boolean(b.adjacent))-Number(Boolean(a.adjacent))||b.score-a.score);
      const edge=candidates[0];let x,y;
      if(edge){
        const {a,b,nx,ny,dx,dy,length}=edge,ax=a.x+nx*34-rect.left,ay=a.y+ny*34-rect.top,bx=b.x+nx*34-rect.left,by=b.y+ny*34-rect.top,ux=dx/length,uy=dy/length;
        const arrow=(px,py,sign)=>`M ${px+ux*sign*7+nx*3} ${py+uy*sign*7+ny*3} L ${px} ${py} L ${px+ux*sign*7-nx*3} ${py+uy*sign*7-ny*3}`;
        path.setAttribute('d',`M ${a.x-rect.left} ${a.y-rect.top} L ${ax+nx*7} ${ay+ny*7} M ${b.x-rect.left} ${b.y-rect.top} L ${bx+nx*7} ${by+ny*7} M ${ax} ${ay} L ${bx} ${by} ${arrow(ax,ay,1)} ${arrow(bx,by,-1)}`);
        x=edge.mx+nx*65-rect.left;y=edge.my+ny*65-rect.top;
      }else{
        path.setAttribute('d','');x=Math.max(...corners.map(p=>p.x))-rect.left+76;y=center.y-rect.top+axis*44;
      }
      x=Math.max(74,Math.min(rect.width-74,x));y=Math.max(110,Math.min(rect.height-96,y));
      // Labels remain separate even for edge-on views and small objects.
      for(let attempt=0;attempt<6&&occupied.some(p=>Math.abs(x-p.x)<142&&Math.abs(y-p.y)<42);attempt++)y=y+44<=rect.height-60?y+44:y-88;
      occupied.push({x,y});label.style.left=x+'px';label.style.top=y+'px';
      label.dataset.value=String(sizes[axis]);
      button.hidden=!editable||editing?.axis===axis;
      readout.hidden=!!editable;
      input.setAttribute('aria-label',names[axis]+' (mm)');
      button.setAttribute('aria-label',names[axis]+' ändern (mm)');
      readout.textContent=button.textContent=`${'XYZ'[axis]} · ${names[axis]} ${sizes[axis].toLocaleString(english?'en-US':'de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})} mm`;
    });
  }
  return {update,draw,hide(){state=null;if(editing)rows[editing.axis].finish(false);for(const {button} of rows)closeTabletDimensionPad(button);lastDraw=null;overlay.hidden=true;},dispose(){for(const {button} of rows)closeTabletDimensionPad(button);overlay.remove();}};
}
