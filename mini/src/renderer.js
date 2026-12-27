import * as THREE from 'three';
import {topSurface} from './part-photo.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {TransformControls} from 'three/addons/controls/TransformControls.js';
import {matrixArray} from './engine/geometry.js';
import {placementOnSurface,rectangleHits} from './placement.js';
import {createPartHandles} from './part-handles.js';
import {installTouchNavigation} from './touch-navigation.js';
import {gestureDefaults} from './gesture-settings.js';
import {createTabletAlignMarkers} from './tablet-align-markers.js';
import {combinedBounds} from './transform-tools.js';
import {cadIdentity} from '../../src/cad-affine.js';
import {createMoveDimensions} from '../../src/cad-move-dimensions.js';
import {openTabletDimensionPad,closeTabletDimensionPad,usesTabletNumberPad} from './tablet-number-pad.js';
import '../../src/cad-move-dimensions.css';
export function createViewport(host,{select,selectMany,transformStart,transformEnd,transformCancel,placed,placementChanged,measured,onGesture,onAlign,options=()=>({snap:1,align:true})}){
  const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'low-power'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setClearColor('#edf0f1');renderer.outputColorSpace=THREE.SRGBColorSpace;
  host.prepend(renderer.domElement);const canvas=renderer.domElement;canvas.setAttribute('aria-label','3D-Modell');
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(38,1,.1,20000);camera.up.set(0,0,1);camera.position.set(175,-220,190);
  const orbit=new OrbitControls(camera,canvas);orbit.target.set(0,0,10);orbit.mouseButtons={LEFT:null,MIDDLE:THREE.MOUSE.PAN,RIGHT:THREE.MOUSE.ROTATE};orbit.screenSpacePanning=true;orbit.minDistance=5;orbit.maxDistance=15000;
  scene.add(new THREE.HemisphereLight('#ffffff','#9eacbb',2.8));const key=new THREE.DirectionalLight('#ffffff',3);key.position.set(80,-60,160);scene.add(key);
  const grid=new THREE.GridHelper(200,40,'#bac6cd','#d1d9dd');grid.rotation.x=Math.PI/2;grid.position.z=-.04;scene.add(grid);
  const border=new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-100,-100,0],[100,-100,0],[100,100,0],[-100,100,0]].map(p=>new THREE.Vector3(...p))),new THREE.LineBasicMaterial({color:'#aebfc7'}));scene.add(border);
  const axes=new THREE.AxesHelper(18);axes.position.set(-100,-100,0);scene.add(axes);
  const objects=new Map(),raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2(),proxy=new THREE.Object3D();scene.add(proxy);
  const gizmo=new TransformControls(camera,canvas);gizmo.setTranslationSnap(1);gizmo.setRotationSnap(Math.PI/36);gizmo.setSize(.85);scene.add(gizmo.getHelper());
  const marquee=document.createElement('div');marquee.className='selection-rectangle';marquee.hidden=true;host.append(marquee);
  let selected=new Set(),nodes=[],enabled=true,dragging=false,originals=[],startMatrix=new THREE.Matrix4(),gesture=null,placement=null,frames=0,suppressClick=null,partHandles,measurement=null;
  let inputType=null,alignment=null,shownAlignment=null;
  let moveMeasurement=null,moveEpoch=0;
  const markers=onAlign&&createTabletAlignMarkers({viewport:host,projectPoint,onAlign,navigate,id:'mesh-align-markers',margins:{side:24,top:64,bottom:36}});
  const moveDimensions=options().touchUI?createMoveDimensions({
    viewport:host,projectPoint,getPreferences:()=>({language:document.documentElement.lang.toLowerCase().split('-')[0]}),
    onEdit:editMoveDimension,closeEditor:closeTabletDimensionPad,retainMs:0,
    openEditor(event,params){
      if(!usesTabletNumberPad(event))return false;
      openTabletDimensionPad({...params,signed:true});
      return true;
    },
  }):null;
  function draw(){
    frames++;partHandles?.update();renderer.render(scene,camera);
    moveDimensions?.draw();
    if(markers){
      const next=enabled&&!gesture&&!dragging&&!placement&&!measurement&&!partHandles?.active()?alignment:null;
      if(next!==shownAlignment){shownAlignment=next;if(next)markers.set(next.bounds,next.plans);else markers.hide();}
      else if(next)markers.draw();
    }
  }
  function setTheme(dark){
    renderer.setClearColor(dark?'#151f28':'#edf0f1');
    grid.material.color.set(dark?'#7894a4':'#ffffff');
    border.material.color.set(dark?'#5f7b8b':'#aebfc7');
    draw();
  }
  function ray(event){const r=canvas.getBoundingClientRect();pointer.set((event.clientX-r.left)/r.width*2-1,-(event.clientY-r.top)/r.height*2+1);raycaster.setFromCamera(pointer,camera);return raycaster;}
  function hit(event,exclude=new Set(),bodiesOnly=false){return ray(event).intersectObjects([...objects].filter(([id,item])=>!exclude.has(id)&&item.mesh.visible&&(!bodiesOnly||nodes.find(n=>n.id===id)?.solid)).map(([,item])=>item.mesh),false)[0];}
  function restore(){for(const n of nodes){const item=objects.get(n.id);if(item){item.mesh.visible=!n.hidden;item.mesh.matrix.fromArray(matrixArray(n));item.mesh.matrix.decompose(item.mesh.position,item.mesh.quaternion,item.mesh.scale);item.mesh.updateMatrixWorld(true);item.box?.update();}}}
  function clearMoveMeasurement(){
    moveEpoch++;
    moveMeasurement=null;
    moveDimensions?.hide();
  }
  function startMoveMeasurement(ids){
    clearMoveMeasurement();
    if(!moveDimensions)return;
    const gap=44*camera.position.distanceTo(orbit.target)*Math.tan(THREE.MathUtils.degToRad(camera.fov)/2)/Math.max(1,canvas.clientHeight);
    const targets=[...ids];
    moveMeasurement={ids:targets,bounds:combinedBounds(bounds(targets)),planeMatrix:cadIdentity(),gap:Math.max(2,gap),delta:null};
  }
  function measureMove(delta){
    if(!moveMeasurement)return;
    moveMeasurement.delta=delta;
    if(Math.abs(delta[0])+Math.abs(delta[1])>1e-7)moveDimensions.update(moveMeasurement);
    else moveDimensions.hide();
  }
  function finishMove(result){
    const completed=moveMeasurement;
    clearMoveMeasurement();
    const committed=transformEnd(result);
    if(!completed?.delta||Math.abs(completed.delta[0])+Math.abs(completed.delta[1])<=1e-7)return;
    // The commit cancels the live gesture before updating the scene.
    const epoch=moveEpoch;
    void Promise.resolve(committed).then(ok=>{
      if(ok&&moveEpoch===epoch)moveDimensions.update({...completed,editable:true});
    });
  }
  async function editMoveDimension(data,axis,value){
    if(moveDimensions.retained()!==data||!enabled||gesture||dragging)return;
    const adjustment=value-data.delta[axis];
    if(!Number.isFinite(adjustment)||Math.abs(adjustment)<1e-8)return;
    const targets=data.ids.map(id=>nodes.find(node=>node.id===id));
    if(targets.some(node=>!node||node.locked||node.hidden))return;
    const result=targets.map(({id,pos,rot})=>{
      const next=[...pos];
      next[axis]+=adjustment;
      return {id,pos:next,rot:[...rot]};
    });
    transformStart();
    const committed=transformEnd(result);
    const epoch=moveEpoch;
    const ok=await committed;
    if(moveEpoch!==epoch)return;
    const delta=[...data.delta];
    if(ok)delta[axis]=value;
    moveDimensions.update({...data,delta});
  }
  orbit.addEventListener('change',draw);gizmo.addEventListener('change',draw);
  gizmo.addEventListener('dragging-changed',event=>{dragging=event.value;orbit.enabled=!dragging;});
  gizmo.addEventListener('mouseDown',()=>{
    originals=[...selected].map(id=>({id,matrix:objects.get(id).mesh.matrix.clone()}));
    if(gizmo.mode==='translate')startMoveMeasurement(selected);else clearMoveMeasurement();
    proxy.updateMatrixWorld();startMatrix.copy(proxy.matrixWorld).invert();transformStart();
  });
  gizmo.addEventListener('objectChange',()=>{
    if(!dragging)return;
    if(gizmo.mode==='scale'){
      const node=nodes.find(n=>n.id===originals[0]?.id);
      if(!node)return;
      proxy.scale.fromArray(proxy.scale.toArray().map((value,i)=>Math.max(.01/node.size[i],Math.min(10000/node.size[i],value))));
    }
    proxy.updateMatrixWorld();const delta=proxy.matrixWorld.clone().multiply(startMatrix);
    for(const {id,matrix}of originals){const item=objects.get(id);if(item){item.mesh.matrix.copy(delta).multiply(matrix);item.mesh.matrix.decompose(item.mesh.position,item.mesh.quaternion,item.mesh.scale);item.mesh.updateMatrixWorld();item.box?.update();}}
    measureMove(delta.elements.slice(12,15));draw();
  });
  function changes(ids,scaling=false){
    return ids.map(id=>{
      const mesh=objects.get(id).mesh,node=nodes.find(n=>n.id===id);
      const position=new THREE.Vector3(),rotation=new THREE.Quaternion(),size=new THREE.Vector3();
      mesh.matrix.clone().scale(new THREE.Vector3(...(node.mirror??[1,1,1]))).decompose(position,rotation,size);
      const e=new THREE.Euler().setFromQuaternion(rotation,'ZYX');
      const result={id,pos:position.toArray(),rot:[e.x,e.y,e.z].map(v=>v*180/Math.PI)};
      if(scaling)result.size=size.toArray().map(v=>Math.max(.01,Math.min(10000,v)));
      return result;
    });
  }
  gizmo.addEventListener('mouseUp',()=>{if(!originals.length)return;const result=changes(originals.map(o=>o.id),gizmo.mode==='scale');originals=[];finishMove(result);});
  function removePhoto(item) {
    if (!item.photo) return;
    item.mesh.remove(item.photo);
    item.photo.geometry.dispose();
    item.photo.material.map.dispose();
    item.photo.material.dispose();
    item.photo = item.photoKey = null;
  }
  function syncPhoto(item,node) {
    const p = node.partPhoto;
    if (!p) return removePhoto(item);
    const key = JSON.stringify([p.offset,p.extent,p.size,p.angle,node.photoRelief?.base]);
    if (item.photo && (item.photoKey !== key || item.photoUrl !== p.url)) removePhoto(item);
    if (!item.photo && p.visible && node.solid) {
      const {positions,uv} = topSurface(item.data,p,node.photoRelief?.base);
      if (!positions.length) return;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
      if (node.photoRelief) {
        // Use the photograph at full brightness on top. Dim only projected vertical edges.
        const colors=new Float32Array(positions.length).fill(1);
        for(let i=0;i<positions.length;i+=9) {
          const z=positions[i+2];
          if (Math.abs(positions[i+5]-z)>1e-6 || Math.abs(positions[i+8]-z)>1e-6)
            colors.fill(.48,i,i+9);
        }
        geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
      }
      const texture = new THREE.TextureLoader().load(p.url, () => {
        if (item.photo?.material.map === texture) {
          item.photo.material.visible = true;
          draw();
        }
      });
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy());
      const material = new THREE.MeshBasicMaterial({map:texture, visible:false,vertexColors:!!node.photoRelief,
        alphaTest:.35, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1,
        toneMapped:false, side:THREE.DoubleSide});
      item.photo = new THREE.Mesh(geometry,material);
      item.photoKey = key;
      item.photoUrl = p.url;
      item.mesh.add(item.photo);
    }
    if (item.photo) item.photo.visible = p.visible && node.solid;
  }
  function dispose(item){removePhoto(item);scene.remove(item.mesh);item.mesh.geometry.dispose();item.mesh.material.dispose();item.edges.geometry.dispose();item.edges.material.dispose();if(item.box){scene.remove(item.box);item.box.dispose();}}
  function bufferGeometry(data){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(data.verts,3));g.setIndex(data.triangles);g.computeVertexNormals();g.computeBoundingBox();return g;}
  function sync(nextNodes,geometryData){
    nodes=nextNodes;const ids=new Set(nodes.map(n=>n.id));for(const[id,item]of objects)if(!ids.has(id)){dispose(item);objects.delete(id);}
    for(const node of nodes){
      let item=objects.get(node.id),data=geometryData.get(node.id);if(!data)continue;
      if(!item||item.data!==data){
        if(item)dispose(item);const geometry=bufferGeometry(data),material=new THREE.MeshStandardMaterial({color:node.color,roughness:.75,metalness:0,flatShading:true,side:THREE.DoubleSide});
        const mesh=new THREE.Mesh(geometry,material);mesh.userData.id=node.id;mesh.rotation.order='ZYX';mesh.matrixAutoUpdate=false;
        const edges=new THREE.LineSegments(new THREE.EdgesGeometry(geometry,28),new THREE.LineBasicMaterial({color:'#344c60',transparent:true,opacity:.28}));mesh.add(edges);scene.add(mesh);item={mesh,edges,data};objects.set(node.id,item);
      }
      syncPhoto(item,node);
      item.mesh.material.color.set(node.solid?node.color:'#7293a8');item.mesh.material.transparent=!node.solid;item.mesh.material.opacity=node.solid?1:.33;item.mesh.material.depthWrite=node.solid;
    }restore();updateSelection(selected,nodes);draw();
  }
  function updateSelection(ids,nextNodes=nodes){
    const next=new Set(ids);
    if(next.size!==selected.size||[...next].some(id=>!selected.has(id)))clearMoveMeasurement();
    selected=next;nodes=nextNodes;
    for(const[id,item]of objects){if(item.box){scene.remove(item.box);item.box.dispose();item.box=null;}if(selected.has(id)&&item.mesh.visible){item.box=new THREE.BoxHelper(item.mesh,'#e4754c');scene.add(item.box);}}
    updateGizmo();draw();
  }
  function updateGizmo(){
    const settings=options(),mouse=inputType==='mouse';
    const eligible=nodes.filter(n=>selected.has(n.id)&&!n.locked&&!n.hidden&&objects.has(n.id));
    const scaling=gizmo.mode==='scale';
    if((settings.touchUI?!mouse:settings.touchMode==='view'||settings.multiSelect)||measurement||placement||gesture||alignment||!eligible.length||eligible.length!==selected.size||(scaling&&eligible.length!==1)){
      gizmo.detach();return;
    }
    const bounds=new THREE.Box3();for(const n of eligible)bounds.union(new THREE.Box3().setFromObject(objects.get(n.id).mesh));
    bounds.getCenter(proxy.position);proxy.rotation.set(0,0,0);proxy.scale.set(1,1,1);
    if(scaling)proxy.rotation.set(...eligible[0].rot.map(v=>v*Math.PI/180),'ZYX');
    proxy.updateMatrixWorld();gizmo.attach(proxy);
  }
  function updateInput(event){
    if(!options().touchUI||event.pointerType===inputType||!['mouse','pen','touch'].includes(event.pointerType)||gesture||dragging||partHandles?.active())return;
    inputType=event.pointerType;updateGizmo();draw();
  }
  function additive(event){
    return event.shiftKey||event.ctrlKey||event.metaKey||(event.pointerType!=='mouse'&&options().multiSelect);
  }
  function surfaceAt(event,exclude=new Set()){
    const target=hit(event,exclude,true);
    if(target){
      const mesh=target.object,normal=target.face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld)).normalize(),origin=new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
      origin.addScaledVector(normal,target.point.clone().sub(origin).dot(normal));
      let tangent=new THREE.Vector3(1,0,0).transformDirection(mesh.matrixWorld);tangent.addScaledVector(normal,-tangent.dot(normal));if(tangent.lengthSq()<1e-8)tangent=new THREE.Vector3(0,1,0).transformDirection(mesh.matrixWorld);
      return {point:target.point.toArray(),normal:normal.toArray(),origin:origin.toArray(),tangent:tangent.normalize().toArray(),targetId:mesh.userData.id};
    }
    const point=ray(event).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,0,1),0),new THREE.Vector3());
    return point?{point:point.toArray(),normal:[0,0,1],origin:[0,0,0],tangent:[1,0,0],targetId:null}:null;
  }
  function cancelPlacement(){
    if(!placement)return false;const {ghost,marker}=placement;scene.remove(ghost,marker);ghost.traverse(object=>{object.geometry?.dispose();object.material?.dispose();});marker.geometry.dispose();marker.material.dispose();placement=null;canvas.style.cursor='';restore();updateSelection(selected);placementChanged?.(false);return true;
  }
  function beginPlacement(node,data,{existing=false,click=false,members=null}={}){
    cancelInteraction();const material=n=>new THREE.MeshStandardMaterial({color:n.solid?n.color:'#7293a8',transparent:true,opacity:n.solid ? .58 : .25,depthWrite:false,flatShading:true,side:THREE.DoubleSide});
    const ghost=members?new THREE.Group():new THREE.Mesh(bufferGeometry(data),material(node));
    if(members){const inverse=new THREE.Matrix4().fromArray(matrixArray(node)).invert();for(const part of members){const mesh=new THREE.Mesh(bufferGeometry(part.data),material(part.node));mesh.matrixAutoUpdate=false;mesh.matrix.multiplyMatrices(inverse,new THREE.Matrix4().fromArray(matrixArray(part.node)));ghost.add(mesh);}}
    ghost.matrixAutoUpdate=false;ghost.visible=false;
    const marker=new THREE.Mesh(new THREE.RingGeometry(2.3,2.8,24),new THREE.MeshBasicMaterial({color:'#277d86',side:THREE.DoubleSide,depthTest:false}));marker.visible=false;marker.renderOrder=20;scene.add(ghost,marker);
    placement={node:structuredClone(node),data,existing,click,ghost,marker,result:null,exclude:new Set(existing?[node.id]:[])};
    if(existing){objects.get(node.id).mesh.visible=false;objects.get(node.id).box&&(objects.get(node.id).box.visible=false);}gizmo.detach();canvas.style.cursor='crosshair';placementChanged?.(true);draw();
  }
  function updatePlacement(event){
    if(!placement)return null;const p=placement,surface=surfaceAt(event,p.exclude);p.result=null;
    if(surface){
      let result=placementOnSurface(p.node,p.data,surface,options());
      // A snapped anchor must still land on the actual finite mesh surface.
      if(surface.targetId&&options().snap>0){
        const n=new THREE.Vector3(...surface.normal),anchor=new THREE.Vector3(...result.anchor);raycaster.set(anchor.clone().addScaledVector(n,.002),n.clone().negate());const hits=raycaster.intersectObject(objects.get(surface.targetId).mesh,false);
        if(!hits.some(h=>h.distance<.004))result=placementOnSurface(p.node,p.data,surface,{...options(),snap:0});
      }
      p.result={...result,id:p.node.id};p.ghost.matrix.fromArray(matrixArray({...p.node,pos:result.pos,rot:result.rot}));p.ghost.updateMatrixWorld(true);p.marker.position.fromArray(result.anchor).addScaledVector(new THREE.Vector3(...result.normal),.04);p.marker.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),new THREE.Vector3(...result.normal));
    }p.ghost.visible=!!p.result;p.marker.visible=!!p.result;draw();return p.result;
  }
  function finishPlacement(){const p=placement,result=p?.result?{node:{...p.node,pos:[...p.result.pos],rot:[...p.result.rot]},existing:p.existing,targetId:p.result.targetId}:null;cancelPlacement();return result;}
  function cancelInteraction(){
    clearMoveMeasurement();
    let changed=stopMeasurement();changed=!!partHandles?.cancel()||changed;changed=cancelPlacement()||changed;if(gesture){const id=gesture.pointerId;gesture=null;marquee.hidden=true;restore();if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);changed=true;}
    if(originals.length){originals=[];gizmo.reset();gizmo.dragging=false;dragging=false;restore();changed=true;}
    suppressClick=null;
    orbit.enabled=true;gizmo.enabled=enabled;updateSelection(selected);return changed;
  }
  function projectedRect(item){
    const box=item.mesh.geometry.boundingBox,points=[];for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z])points.push(new THREE.Vector3(x,y,z).applyMatrix4(item.mesh.matrixWorld).project(camera));
    if(points.every(p=>p.z>1||p.z< -1))return null;const r=canvas.getBoundingClientRect(),xs=points.map(p=>r.left+(p.x+1)*r.width/2),ys=points.map(p=>r.top+(1-p.y)*r.height/2);return {left:Math.min(...xs),right:Math.max(...xs),top:Math.min(...ys),bottom:Math.max(...ys)};
  }
  function touchPivot(){
    const visible=[...objects.values()].filter(item=>item.mesh.visible);
    const chosen=visible.filter(item=>selected.has(item.mesh.userData.id));
    const bounds=new THREE.Box3();
    for(const item of chosen.length?chosen:visible)bounds.expandByObject(item.mesh);
    return bounds.isEmpty()?orbit.target:bounds.getCenter(new THREE.Vector3());
  }
  function selectionFrame(points, commit = false, additive = true) {
    marquee.hidden = !points || commit;
    if (!points) return false;
    const [a, b] = points;
    const rect = {
      left: Math.min(a.x, b.x), right: Math.max(a.x, b.x),
      top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y),
    };
    if (commit) {
      const ids = [...objects].filter(([, item]) => {
        const projected = item.mesh.visible && projectedRect(item);
        return projected && rectangleHits(rect, projected);
      }).map(([id]) => id);
      selectMany(ids, additive);
      return true;
    }
    const r = canvas.getBoundingClientRect();
    Object.assign(marquee.style, {
      left: rect.left - r.left + 'px', top: rect.top - r.top + 'px',
      width: rect.right - rect.left + 'px', height: rect.bottom - rect.top + 'px',
    });
    return false;
  }

  function focusFace({x, y}) {
    const target = hit({clientX: x, clientY: y});
    if (!target?.face) return false;
    cancelInteraction();
    const mesh = target.object;
    const normal = target.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld));
    const face = new THREE.Box3();
    const vertex = new THREE.Vector3();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, target.point);
    const positions = mesh.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      vertex.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      if (Math.abs(plane.distanceToPoint(vertex)) < .01) face.expandByPoint(vertex);
    }
    face.expandByPoint(target.point).getCenter(orbit.target);
    plane.projectPoint(orbit.target, orbit.target);
    if (normal.dot(camera.position.clone().sub(target.point)) < 0) normal.negate();
    const halfFov = Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.min(1, camera.aspect));
    const distance = THREE.MathUtils.clamp(face.getSize(vertex).length() * .65 / Math.tan(halfFov), orbit.minDistance, orbit.maxDistance);
    camera.position.copy(orbit.target).addScaledVector(normal, distance);
    orbit.update();
    draw();
    return true;
  }

  let precisionCursor;
  function precisionSelect(point, commit = false) {
    if (precisionCursor) precisionCursor.hidden = !point || commit;
    if (!point) return false;
    const r = canvas.getBoundingClientRect();
    const x = THREE.MathUtils.clamp(point.x, r.left + 10, r.right - 10);
    const y = THREE.MathUtils.clamp(point.y + (point.y - r.top > 65 ? -52 : 52), r.top + 10, r.bottom - 10);
    const id = hit({clientX: x, clientY: y})?.object.userData.id;
    if (commit) {
      if (id) select(id, false);
      return !!id;
    }
    if (!precisionCursor) {
      precisionCursor = document.createElement('span');
      precisionCursor.className = 'touch-precision-cursor';
      precisionCursor.setAttribute('aria-hidden', 'true');
      host.append(precisionCursor);
    }
    precisionCursor.style.left = x - r.left + 'px';
    precisionCursor.style.top = y - r.top + 'px';
    precisionCursor.classList.toggle('hit', !!id);
    precisionCursor.hidden = false;
    return false;
  }

  installTouchNavigation({
    canvas, camera, orbit, mode: () => options().touchMode, enabled: () => enabled,
    cancel: () => {cancelInteraction();transformCancel?.();}, draw, pivot: touchPivot,
    settings: () => options().gestureSettings ?? gestureDefaults,
    shortcuts: () => !!options().touchUI && !placement && !measurement,
    multiSelect: () => options().multiSelect,
    focus: focusFace, precise: precisionSelect, rectangle: selectionFrame, onGesture,
  });
  host.addEventListener('pointerover',updateInput);
  canvas.addEventListener('pointerdown',event=>{
    updateInput(event);
    if(event.button===1&&enabled)event.preventDefault();
    if(event.button!==0||!enabled||gesture)return;
    if(measurement){event.preventDefault();event.stopImmediatePropagation();pickMeasure(event);suppressClick=event.pointerId;return;}
    if(placement?.click){event.preventDefault();event.stopImmediatePropagation();updatePlacement(event);const result=finishPlacement();if(result)placed?.(result);suppressClick=event.pointerId;return;}
    const object=hit(event),id=object?.object.userData.id,add=additive(event);
    // Shift-click must select the part even if a handle covers that pixel.
    const toggleOnRelease=(event.pointerType==='touch'||event.pointerType==='pen')&&add&&!!id;
    if(add&&id&&!toggleOnRelease){event.preventDefault();event.stopImmediatePropagation();select(id,true);suppressClick=event.pointerId;return;}
    if(gizmo.object&&gizmo.enabled){ray(event);gizmo.pointerHover({x:pointer.x,y:pointer.y,button:event.button});if(gizmo.axis)return;}
    if(id&&!toggleOnRelease&&!selected.has(id))select(id,false);
    const ids=[...selected],movable=id&&!toggleOnRelease&&ids.length&&ids.every(i=>nodes.some(n=>n.id===i&&!n.locked&&!n.hidden));
    gesture={pointerId:event.pointerId,start:{x:event.clientX,y:event.clientY},id,kind:id?'move':'marquee',movable,toggleOnRelease,active:false,ids,plane:object?new THREE.Plane(new THREE.Vector3(0,0,1),-object.point.z):null,anchor:object?.point.clone(),matrices:ids.filter(i=>objects.has(i)).map(i=>({id:i,matrix:objects.get(i).mesh.matrix.clone()}))};
    event.preventDefault();event.stopImmediatePropagation();canvas.setPointerCapture(event.pointerId);suppressClick=null;
  },true);
  canvas.addEventListener('pointermove',event=>{
    if(placement?.click){updatePlacement(event);return;}
    const g=gesture;if(g?.pointerId!==event.pointerId)return;event.preventDefault();event.stopImmediatePropagation();
    if(!g.active&&Math.hypot(event.clientX-g.start.x,event.clientY-g.start.y)<4)return;
    if(!g.active){
      g.active=true;gizmo.detach();gizmo.enabled=false;orbit.enabled=false;
      if(g.kind==='move'&&g.movable){startMoveMeasurement(g.ids);transformStart();}
      else clearMoveMeasurement();
    }
    if(g.kind==='marquee'){
      selectionFrame([g.start,{x:event.clientX,y:event.clientY}]);
    }else if(g.movable){
      const point=ray(event).ray.intersectPlane(g.plane,new THREE.Vector3());if(!point)return;const delta=point.sub(g.anchor),snap=options().snap;
      if(snap>0){delta.x=Math.round(delta.x/snap)*snap;delta.y=Math.round(delta.y/snap)*snap;}delta.z=0;
      for(const {id,matrix}of g.matrices){const item=objects.get(id);item.mesh.matrix.copy(matrix);item.mesh.matrix.elements[12]+=delta.x;item.mesh.matrix.elements[13]+=delta.y;item.mesh.matrix.decompose(item.mesh.position,item.mesh.quaternion,item.mesh.scale);item.mesh.updateMatrixWorld(true);item.box?.update();}
      measureMove(delta.toArray());draw();
    }
  },true);
  canvas.addEventListener('pointerup',event=>{
    if(suppressClick===event.pointerId){suppressClick=null;event.stopImmediatePropagation();return;}
    const g=gesture;if(g?.pointerId!==event.pointerId)return;gesture=null;event.preventDefault();event.stopImmediatePropagation();marquee.hidden=true;if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);orbit.enabled=true;gizmo.enabled=enabled;
    if(g.active&&g.kind==='marquee'){
      selectionFrame([g.start,{x:event.clientX,y:event.clientY}],true,additive(event));
    }else if(g.active&&g.movable)finishMove(changes(g.ids));else if(!g.active)select(g.id,g.toggleOnRelease);
    updateSelection(selected);draw();
  },true);
  canvas.addEventListener('pointercancel',event=>{if(!gesture||gesture.pointerId===event.pointerId){cancelInteraction();transformCancel?.();}});canvas.addEventListener('lostpointercapture',event=>{if(gesture?.pointerId===event.pointerId){cancelInteraction();transformCancel?.();}});canvas.addEventListener('contextmenu',event=>event.preventDefault());
  window.addEventListener('blur',()=>{cancelInteraction();transformCancel?.();});
  function navigate(event){
    if(!enabled||partHandles.active())return;
    event.preventDefault();event.stopPropagation();
    const init={bubbles:true,cancelable:true,clientX:event.clientX,clientY:event.clientY,button:event.button,buttons:event.buttons,shiftKey:event.shiftKey,ctrlKey:event.ctrlKey,altKey:event.altKey,metaKey:event.metaKey};
    if(event.type==='wheel')canvas.dispatchEvent(new WheelEvent('wheel',{...init,deltaX:event.deltaX,deltaY:event.deltaY,deltaMode:event.deltaMode}));
    else canvas.dispatchEvent(new PointerEvent('pointerdown',{...init,pointerId:event.pointerId,pointerType:event.pointerType,isPrimary:event.isPrimary}));
  }
  partHandles=createPartHandles({host,camera,scene,getNodes:()=>nodes.filter(n=>selected.has(n.id)),available:()=>enabled&&(inputType==='mouse'||options().touchMode!=='view'&&!options().multiSelect)&&!alignment&&!measurement&&!placement&&!gesture&&!dragging,options,draw,
    navigate,
    onStart(){clearMoveMeasurement();gizmo.detach();gizmo.enabled=false;orbit.enabled=false;transformStart();},
    onPreview(preview){for(const n of preview){const item=objects.get(n.id);item.mesh.matrix.fromArray(matrixArray(n));item.mesh.matrix.decompose(item.mesh.position,item.mesh.quaternion,item.mesh.scale);item.mesh.updateMatrixWorld(true);item.box?.update();}},
    onEnd(result){orbit.enabled=true;gizmo.enabled=enabled;transformEnd(result.map(n=>({id:n.id,pos:n.pos,rot:n.rot,size:n.size})));},
    onCancel(){restore();orbit.enabled=true;gizmo.enabled=enabled;transformCancel?.();updateSelection(selected);},
  });
  const resize=new ResizeObserver(()=>{const {width,height}=host.getBoundingClientRect();if(!width||!height)return;camera.aspect=width/height;camera.updateProjectionMatrix();renderer.setSize(width,height);draw();});resize.observe(host);
  function fit(view){
    const b=new THREE.Box3();for(const item of objects.values())if(item.mesh.visible)b.union(new THREE.Box3().setFromObject(item.mesh));if(b.isEmpty())b.setFromCenterAndSize(new THREE.Vector3(0,0,10),new THREE.Vector3(90,90,30));
    const center=b.getCenter(new THREE.Vector3()),size=b.getSize(new THREE.Vector3());
    const top = view === 'top' || view === 'scan';
    const direction = top ? new THREE.Vector3(0,-.001,1).normalize() : new THREE.Vector3(1,-1.4,1.15).normalize();
    let distance = Math.max(70,size.length()*1.65);
    if (view === 'scan' || nodes.filter(n => n.partPhoto && !n.hidden).length > 1) {
      // Project the whole bounding box onto the camera axes. The sidebar can
      // make the viewport narrower than half its height on a portrait tablet.
      const {width,height} = host.getBoundingClientRect();
      const aspect = width && height ? width / height : camera.aspect;
      const right = direction.clone().cross(camera.up).normalize();
      const up = right.clone().cross(direction);
      const half = axis => (Math.abs(axis.x)*size.x + Math.abs(axis.y)*size.y + Math.abs(axis.z)*size.z)/2;
      const visible = Math.max(half(right)/aspect,half(up));
      distance = Math.max(70, half(direction) + visible*1.25/Math.tan(camera.fov*Math.PI/360));
    }
    orbit.target.copy(center);
    camera.position.copy(center).addScaledVector(direction,distance);
    camera.far=Math.max(20000,distance*10);
    camera.updateProjectionMatrix();
    orbit.update();draw();
  }
  function bounds(ids){
    return ids.map(id=>{const item=objects.get(id);if(!item)throw Error('Teilgrenzen fehlen.');const box=new THREE.Box3(),v=new THREE.Vector3();for(let i=0;i<item.data.verts.length;i+=3)box.expandByPoint(v.fromArray(item.data.verts,i).applyMatrix4(item.mesh.matrixWorld));return {id,min:box.min.toArray(),max:box.max.toArray()};});
  }
  function stopMeasurement(){
    if(!measurement)return false;for(const object of measurement.visuals){scene.remove(object);object.geometry.dispose();object.material.dispose();}measurement=null;canvas.style.cursor='';measured?.(null);return true;
  }
  function beginMeasurement(){cancelInteraction();measurement={points:[],visuals:[]};gizmo.detach();canvas.style.cursor='crosshair';measured?.([]);partHandles.update();draw();}
  function pickMeasure(event){
    if(measurement.points.length===2){stopMeasurement();measurement={points:[],visuals:[]};}
    const target=hit(event),v=new THREE.Vector3();let point,id=null,snapped=false;
    if(target){point=target.point.clone();id=target.object.userData.id;const positions=target.object.geometry.getAttribute('position');let best=9;
      // Snap to the picked triangle's real vertices in screen space, independent of zoom.
      for(const index of [target.face.a,target.face.b,target.face.c]){v.fromBufferAttribute(positions,index).applyMatrix4(target.object.matrixWorld);const screen=screenPoint(v.toArray()),distance=Math.hypot(screen.x-event.clientX,screen.y-event.clientY);if(distance<best){best=distance;point=v.clone();snapped=true;}}
    }else{point=ray(event).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,0,1),0),new THREE.Vector3());if(point&&options().snap>0){point.x=Math.round(point.x/options().snap)*options().snap;point.y=Math.round(point.y/options().snap)*options().snap;}}
    if(!point)return;measurement.points.push({id,point:point.toArray(),snapped});
    const marker=new THREE.Mesh(new THREE.SphereGeometry(Math.max(.25,camera.position.distanceTo(point)*.003),12,8),new THREE.MeshBasicMaterial({color:'#167a91',depthTest:false}));marker.position.copy(point);marker.renderOrder=50;scene.add(marker);measurement.visuals.push(marker);
    if(measurement.points.length===2){const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(measurement.points.map(p=>new THREE.Vector3(...p.point))),new THREE.LineBasicMaterial({color:'#167a91',depthTest:false}));line.renderOrder=49;scene.add(line);measurement.visuals.push(line);}
    measured?.(structuredClone(measurement.points));draw();
  }
  function thumbnail(ids){
    const preview=new THREE.Scene(),view=new THREE.PerspectiveCamera(38,256/192,.01,20000),materials=[],box=new THREE.Box3();view.up.set(0,0,1);
    preview.add(new THREE.HemisphereLight('#ffffff','#9eacbb',2.8));const light=new THREE.DirectionalLight('#ffffff',3);light.position.set(80,-60,160);preview.add(light);
    for(const id of ids){const item=objects.get(id);if(!item||!item.mesh.visible)continue;const material=item.mesh.material.clone(),mesh=new THREE.Mesh(item.mesh.geometry,material);materials.push(material);mesh.matrixAutoUpdate=false;mesh.matrix.copy(item.mesh.matrixWorld);mesh.updateMatrixWorld(true);preview.add(mesh);box.union(new THREE.Box3().setFromObject(mesh));}
    if(box.isEmpty())throw Error('Bitte mindestens ein sichtbares Teil speichern.');
    const center=box.getCenter(new THREE.Vector3()),radius=box.getSize(new THREE.Vector3()).length()/2,distance=Math.max(1,radius/Math.sin(19*Math.PI/180)*1.18);view.position.copy(center).addScaledVector(new THREE.Vector3(1,-1.4,1.15).normalize(),distance);view.lookAt(center);view.far=Math.max(20000,distance*10);view.updateProjectionMatrix();
    const target=new THREE.WebGLRenderTarget(256,192),previous=renderer.getRenderTarget(),viewport=renderer.getViewport(new THREE.Vector4()),scissor=renderer.getScissor(new THREE.Vector4()),scissorTest=renderer.getScissorTest(),color=renderer.getClearColor(new THREE.Color()),alpha=renderer.getClearAlpha();
    target.texture.colorSpace=THREE.SRGBColorSpace;
    try{renderer.setRenderTarget(target);renderer.setScissorTest(false);renderer.setClearColor('#edf0f1',1);renderer.render(preview,view);const pixels=new Uint8Array(256*192*4);renderer.readRenderTargetPixels(target,0,0,256,192,pixels);const output=document.createElement('canvas');output.width=256;output.height=192;const ctx=output.getContext('2d'),image=ctx.createImageData(256,192);for(let y=0;y<192;y++)image.data.set(pixels.subarray((191-y)*256*4,(192-y)*256*4),y*256*4);ctx.putImageData(image,0,0);return output.toDataURL('image/png');}
    finally{renderer.setRenderTarget(previous);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);renderer.setClearColor(color,alpha);target.dispose();materials.forEach(m=>m.dispose());draw();}
  }
  function projectPoint(pos){const p=new THREE.Vector3(...pos).project(camera),r=canvas.getBoundingClientRect();return {x:r.left+(p.x+1)*r.width/2,y:r.top+(1-p.y)*r.height/2,z:p.z};}
  function screenPoint(pos){const {x,y}=projectPoint(pos);return {x:Math.round(x),y:Math.round(y)};}
  return {sync,selection:updateSelection,fit,bounds,thumbnail,setTheme,beginMeasurement,beginPlacement,updatePlacement,finishPlacement,cancelInteraction,interacting:()=>!!measurement||!!gesture||!!placement||!!originals.length||partHandles.active(),
    setAlignment(value){if(!value&&!alignment)return;alignment=value;updateGizmo();draw();},
    mode:mode=>{cancelInteraction();gizmo.setMode(mode);gizmo.setSpace(mode==='scale'?'local':'world');updateGizmo();draw();},enabled:value=>{enabled=value;gizmo.enabled=value;canvas.style.pointerEvents=value?'':'none';draw();},snap:value=>gizmo.setTranslationSnap(value||null),draw,point:screenPoint,
    handlePoint(){const g=gizmo.getHelper().children.find(x=>x.isTransformControlsGizmo),handle=g?.gizmo.translate.children.find(x=>x.name==='X');return handle?screenPoint(new THREE.Box3().setFromObject(handle).getCenter(new THREE.Vector3()).toArray()):null;},
    placement:()=>placement?{node:structuredClone(placement.node),result:placement.result?structuredClone(placement.result):null,existing:placement.existing}:null,
    previewImage:()=>{draw();return canvas.toDataURL('image/png');},
    rect:id=>objects.has(id)?projectedRect(objects.get(id)):null,
    stats:()=>({frames,objects:objects.size,geometries:renderer.info.memory.geometries,drawCalls:renderer.info.render.calls,view:{position:camera.position.toArray(),target:orbit.target.toArray(),quaternion:camera.quaternion.toArray(),distance:camera.position.distanceTo(orbit.target)}}),
  };
}
