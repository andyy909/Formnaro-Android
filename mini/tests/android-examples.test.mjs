import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {decodeProject,encodeProject} from '../src/model.js';
import {openTabletFnpack} from '../src/tablet-cad-fnpack.js';

const asset = name => readFile(new URL('../android/app/src/main/assets/examples/' + name, import.meta.url));

test('Card example contains one centered photographed solid and eight through holes', async () => {
  const project = decodeProject((await asset('MarkerCam-Karte.fmini')).toString());
  assert.equal(project.nodes.length, 1);
  const [card] = project.nodes;
  assert.equal(card.solid, true);
  assert.deepEqual(card.pos, [0,0,0.75]);
  assert.equal(card.size[2], 1.5);
  assert.match(card.partPhoto.url, /^data:image\/webp;base64,/);
  assert.equal(card.partPhoto.visible, true);
  const {verts,triangles} = card.mesh;
  const edges = new Map();
  for (let i=0;i<triangles.length;i+=3) {
    for(let j=0;j<3;j++){
      const a=triangles[i+j], b=triangles[i+(j+1)%3];
      const key=[Math.min(a,b),Math.max(a,b)].join('/');
      edges.set(key,(edges.get(key) || 0)+1);
    }
  }
  assert.ok([...edges.values()].every(n=>n===2));
  assert.equal(verts.length/3-edges.size+triangles.length/3, 2-2*8);
  card.partPhoto.visible=false;
  assert.deepEqual(decodeProject(encodeProject(project)),project);
});

test('Original precision vise opens through the Android FNPACK reader', async () => {
  const name='Praezisionsschraubstock.fnpack', bytes=await asset(name);
  let released=false;
  const result=await openTabletFnpack({
    fnpackRead:(_,offset,length)=>bytes.subarray(offset,offset+length),
    fnpackRelease:()=>{released=true;},
  },{sourceId:'example',size:bytes.length,name});
  assert.equal(released,true);
  assert.equal(result.project.nodes.length,38);
});
