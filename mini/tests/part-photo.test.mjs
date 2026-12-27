import test from 'node:test';
import assert from 'node:assert/strict';
import {photoFrame,topSurface,validatePartPhoto} from '../src/part-photo.js';
import {makeNode} from '../src/engine/geometry.js';
import {emptyProject,encodeProject,decodeProject,geometryKey} from '../src/model.js';

const mesh = {verts:[-.5,-.5,.5, .5,-.5,.5, -.5,.5,.5, -.5,-.5,-.5],triangles:[0,1,2, 0,1,3, 0,2,3, 1,2,3]};
const frame = photoFrame({bounds:{x:10,y:15,width:80,height:40}}, {center:[50,-35,1],size:[80,40,2]});
const photo = {...frame,visible:true,url:'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'};
test('only existing top triangles receive UVs with SVG Y inverted',()=>{
  const {positions,uv}=topSurface(mesh,frame);
  assert.deepEqual(positions,mesh.verts.slice(0,9));
  assert.deepEqual(uv,[0,0,1,0,0,1]);
});
test('photo projection respects rotated and translated photo bounds',()=>{
  const {uv}=topSurface(mesh,{...frame,angle:90,offset:[40,0]});
  assert.ok(Math.abs(uv[0]-.75)<1e-8 && Math.abs(uv[1]-.5)<1e-8);
});
test('model roundtrip preserves surface independently of visibility, pose and geometry',()=>{
  const p=emptyProject();
  const part=makeNode('import',[0,0,1],{mesh,partPhoto:photo});
  p.nodes.push(part);
  const key=geometryKey(part);
  for(const visible of [true,false]){
    part.partPhoto={...photo,visible};
    part.rot=[25,30,45];
    part.size=[100,50,5];
    const loaded=decodeProject(encodeProject(p)).nodes[0];
    assert.deepEqual(loaded.partPhoto,part.partPhoto);
    assert.deepEqual(topSurface(loaded.mesh,loaded.partPhoto),topSurface(mesh,frame));
    assert.equal(geometryKey(loaded),key);
  }
  delete part.partPhoto;
  assert.equal(geometryKey(part),key);
});
test('rejects external image sources and invalid frames',()=>{
  for(const bad of [{url:'https://example.org/a.webp'},{angle:NaN},{extent:[0,1]},{visible:'yes'}])
    assert.throws(()=>validatePartPhoto({...photo,...bad}));
});
