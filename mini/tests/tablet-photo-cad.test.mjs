import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {cadSketchRecipe, resolveCadSketch} from '../../src/cad-sketch.js';
import {createCadProject, serializeCadProject} from '../../src/cad-project.js';
import {photoPackage, photoOfferText, receivePhotoPart} from '../../src/cad-photo-package.js';
import {makeNode} from '../src/engine/geometry.js';
import {recoverPhotoSketch, makePhotoProject} from '../src/tablet-photo-cad.js';

// Each triangle owns its vertices, just as a tessellator may split face seams.
// The cut-out occupies half the width and depth of the normalized plate.
function plate() {
  const verts = [], triangles = [];
  const corners = [[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]];
  const xy = [...corners,...corners.map(([x,y]) => [x/2,y/2])];
  function face(a,b,c) {
    for (const i of [a,b,c]) {
      triangles.push(verts.length/3);
      verts.push(...xy[i%8],i < 8 ? .5 : -.5);
    }
  }
  for (let a=0; a<4; a++) {
    const b = (a+1)%4;
    for (const [i,j,k] of [[a,b+4,a+4],[a,b,b+4]]) {
      face(i,j,k);
      face(k+8,j+8,i+8);
    }
    for (const [i,j] of [[a,b],[b+4,a+4]]) {
      face(i,i+8,j+8);
      face(i,j+8,j);
    }
  }
  return makeNode('import',[10,-4,1],{
    mesh:{verts,triangles}, size:[80,40,2], name:'Lochplatte',
    partPhoto:{offset:[1,-2],size:[80,40],extent:[83,43],angle:12,visible:true,
      url:'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'},
  });
}

test('legacy prism recovers only the exterior and opening, with editable metric thickness', () => {
  const part = plate(), original = structuredClone(part);
  const sketch = recoverPhotoSketch(part);
  assert.deepEqual(part,original);
  assert.equal(sketch.elements.length,8);
  assert.deepEqual(sketch.loops.map(loop => [loop.role,loop.elements.length]),[['outer',4],['hole',4]]);
  const profile = resolveCadSketch(sketch);
  assert.deepEqual(profile.size,[80,40,2]);
  assert.equal(profile.area,2400);
  assert.equal(profile.holes.length,1);
  sketch.dimensions.height = '3.5';
  assert.equal(resolveCadSketch(sketch).height,3.5);
});

test('rejects intermediate heights, inconsistent caps, duplicate top faces and sloping walls', () => {
  for (const mutate of [
    mesh => { mesh.verts[2] = .25; },
    mesh => { mesh.triangles.splice(3,3); },
    mesh => { mesh.triangles.push(0,1,2); },
    mesh => { mesh.triangles.splice(12,3,0,1,3); },
  ]) {
    const part = plate();
    mutate(part.mesh);
    assert.throws(() => recoverPhotoSketch(part), /keine ebene Extrusion/);
  }
});

test('legacy recovery rejects a boundary over the 512-line profile limit', () => {
  const part = plate();
  const verts = [], triangles = [];
  for (let i=0; i<513; i++) {
    const a = i * 2 * Math.PI / 513;
    const x = .5*Math.cos(a), y = .5*Math.sin(a);
    verts.push(x,y,.5, x,y,-.5);
    const p = i*2, q = (p+2) % 1026;
    if (i > 0 && i < 512) triangles.push(0,p,q, 1,q+1,p+1);
    triangles.push(p,p+1,q+1, p,q+1,q);
  }
  part.mesh = {verts,triangles};
  assert.throws(() => recoverPhotoSketch(part), /keine ebene Extrusion/);
});

// Exercise the tablet-worker protocol and the real FNPACK codec with an inert
// cache block. Kernel meshing is independent of the transport contract.
function preview(action,{sketch}) {
  assert.equal(action,'preview');
  const body = {
    id:'preview', name:'Skizze', kind:'cad', source:'native', solid:true,
    recipe:cadSketchRecipe(sketch),
    transform:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1],
    brep:{format:'OpenCascade-BRep', data:'SketchImportFixtureBRep', triangulation:false},
    stats:{bounds:{min:[-40,-20,0],max:[40,20,2]}, volume:4800, solids:1},
  };
  return {target:body.id,text:serializeCadProject(createCadProject({nodes:[body]}))};
}

test('CAD photo package keeps the sketch, through-hole, image frame and rotated tablet placement', async () => {
  const part = plate();
  part.rot = [0,0,90];
  const project = await makePhotoProject(part,preview);
  const received = await receivePhotoPart(photoOfferText(photoPackage(project)),part.id);
  assert.equal(received.name,part.name);
  assert.equal(received.source,'native');
  assert.equal(received.recipe.type,'sketch');
  assert.deepEqual(received.partPhoto,part.partPhoto);
  assert.equal(resolveCadSketch(received.recipe.sketch).holes.length,1);
  const point = new Vector3(40,20,2).applyMatrix4({elements:received.transform});
  assert.ok(point.distanceTo(new Vector3(-10,36,2)) < 1e-8);
});

test('the CAD handoff requires a native solid at the preview target', async () => {
  await assert.rejects(makePhotoProject(plate(), (...args) => ({...preview(...args),target:'missing'})),
    /Kein nativer CAD-Körper/);
});

import {plateDrawing,plateGeometry} from '../src/tablet-plate-drawing.js';
import {actualCssScale} from '../src/tablet-drawing-viewer.js';

test('photo plate drawing attaches all measurements directly to straight dimension lines',()=>{
 const part=plate();
 const svg=plateDrawing(part);
 assert.match(svg,/data-paper-scale="2"/);
 assert.doesNotMatch(svg,/>Nr\.|>X<|>Y<|<table|>1<|>2</);
 for(const length of [80,40,2,20,10])assert.ok(svg.includes('>'+length+',00</text>'),length);
 assert.equal(svg.match(/>\d+,\d{2}<\/text>/g).length,7);
 assert.deepEqual(plateGeometry(part).holes.map(h=>[h.x,h.y,h.width,h.height]),[[20,10,40,20]]);
 part.size=[40,80,2];assert.equal(plateGeometry(part).w,80);
});
test('1:1 respects local pixel calibration at different display densities, WebView and paper scales',()=>{
 for(const factor of [.97,1,1.04])for(const zoom of [1,1.25])for(const scale of [.5,1,2,5])for(const dpr of [1,2.125,3]){
  const cm=266/25.4*factor,unit=actualCssScale(cm,dpr,zoom,scale);
  assert.ok(Math.abs(unit*zoom*dpr*scale*85.72-cm*85.72)<1e-8);
 }
 assert.throws(()=>actualCssScale(NaN,1,1,1));
});
