import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import Module from 'manifold-3d/manifold';
import {createOperations} from '../src/operations.js';
import {basePlate,photoAreas} from '../src/photo-relief.js';
import {topSurface,photoFace} from '../src/part-photo.js';
import {worldManifold,makeNode,meshData,matrixArray} from '../src/engine/geometry.js';
import {History,emptyProject,encodeProject,decodeProject} from '../src/model.js';
import {encodePhotoGlb} from '../../src/photo-glb.js';
import {photoExportData} from '../../src/cad-photo-export.js';
import {makePhotoProject} from '../src/tablet-photo-cad.js';

let run, board,card;
const shape={x:.5,y:.5,w:.4,d:.5,h:3,kind:'rect'};
const lift=(node,areas)=>run('photo-relief',{node,areas});
const close=(a,b,tol=1e-5)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);
const pack=node=>encodeProject({...emptyProject(),nodes:[node]});
before(async()=>{
  const kernel=await Module();kernel.setup();run=createOperations(kernel);
  card=decodeProject(readFileSync('android/app/src/main/assets/examples/MarkerCam-Karte.fmini','utf8')).nodes[0];
  const M=kernel.Manifold,outer=M.cube([1,1,1],true),hole=M.cube([.1,.2,2],true),part=M.difference(outer,hole);
  board=makeNode('import',[0,0,.8],{size:[40,20,1.6],mesh:meshData(part),
    partPhoto:{...card.partPhoto,size:[40,20],extent:[40,20],offset:[0,0]}});
  for(const s of [outer,hole,part])s.delete();
});
test('one watertight solid, through hole stays open, overlap uses higher area',async()=>{
  const n=await lift(board,[shape,{...shape,w:.2,d:.3,h:5}]);
  const m=worldManifold(n);
  try{
    assert.equal(m.status(),'NoError');
    close(m.volume(),784*1.6+(160-16)*3+(48-16)*2,.001);
    close(m.boundingBox().min[2],0);close(m.boundingBox().max[2],6.6);
    assert.equal(m.genus(),1);
  }finally{m.delete();}
  const stl=await run('export',[n]);assert.ok(stl.byteLength>84);
});
test('UV stays registered at every height, no projection on the bottom, GLB uses same faces',async()=>{
  const n=await lift(board,[shape,{...shape,kind:'oval',x:.86,w:.18,h:1}]);
  const base=n.photoRelief.base;
  const {positions:p,uv}=topSurface(n.mesh,n.partPhoto,base);
  const levels=new Set();
  for(let i=0;i<p.length;i+=3){
    close(uv[2*i/3],p[i]+.5);close(uv[2*i/3+1],p[i+1]+.5);
    assert.ok(p[i+2]>=base-.50001);levels.add(Math.round((p[i+2]+.5)*4600));
  }
  assert.deepEqual([...levels].sort(),[1600,2600,4600]);
  const data=photoExportData({...n,transform:matrixArray(n)},n.mesh,null,
    k=>photoFace(n.mesh.verts,n.mesh.triangles,k,base));
  assert.equal(data.photoFaces.filter(Boolean).length*9,p.length);
  await assert.rejects(makePhotoProject(n,()=>{}),/GLB/);
});
test('real MarkerCam example, edit or remove, undo/redo and store without losing original',async()=>{
  const history=new History(),first=pack(card);
  const n=await lift(card,[shape,{...shape,kind:'oval',x:.23,y:.15,w:.2,d:.2,h:4}]);
  const saved=pack(n);history.push(first);assert.equal(history.undo(saved),first);
  const restored=decodeProject(history.redo(first)).nodes[0];
  assert.equal(restored.partPhoto.url,card.partPhoto.url);
  assert.deepEqual(basePlate(restored).mesh,card.mesh);
  const edited=await lift(restored,[{...photoAreas(restored)[0],h:1.75}]);
  close(edited.size[2],3.25);
  const flat=await lift(edited,[]);assert.deepEqual(flat.mesh,card.mesh);
  close(flat.pos[2],card.pos[2]); assert.equal(pack(card),first);
});
test('rotated and mirrored base stays fixed across changes and Z scaling',async()=>{
  const start={...board,rot:[36,17,28],mirror:[1,-1,-1]};
  const bottom=n=>matrixArray(n).slice(12,15).map((v,i)=>v-matrixArray(n)[8+i]/2);
  const n=await lift(start,[shape]);
  bottom(n).forEach((v,i)=>close(v,bottom(start)[i]));
  n.size[2]*=2;
  close(photoAreas(n)[0].h,6);close(basePlate(n).size[2],3.2);
  const next=await lift(n,[shape]);
  bottom(next).forEach((v,i)=>close(v,bottom(n)[i]));
});
test('rejects empty material, bad input, locked nodes and corrupted saved data',async()=>{
  for(const change of [{h:NaN},{w:-1},{x:2},{d:.03,w:.02},{kind:'other'}])
    await assert.rejects(lift(board,[{...shape,...change}]));
  await assert.rejects(lift({...board,locked:true},[shape]));
  const n=await lift(board,[shape]);n.photoRelief.base=.9;
  assert.throws(()=>pack(n));
});

test('entire board, identical duplicates and exactly adjoining rectangles retain the hole',async()=>{
  const all={...shape,w:1,d:1};
  const left={...all,x:.25,w:.5},right={...left,x:.75};
  for (const list of [[all],[all,all],[left,right],[right,left]]) {
    const n=await lift(board,list);
    const m=worldManifold(decodeProject(pack(n)).nodes[0]);
    try {
      assert.equal(m.status(),'NoError');
      assert.equal(m.genus(),1);
      close(m.volume(),784*4.6,.001);
      close(m.boundingBox().min[2],0);
    } finally {m.delete();}
    assert.deepEqual((await lift(n,[])).mesh,board.mesh);
  }
});
test('100 components survive round trip, 101 rejected without mutation',async()=>{
  const areas=Array.from({length:100},(_,i)=>({
    x:.05+(i%10)*.1,y:.03+Math.floor(i/10)*.037,w:.044,d:.022,
    h:.25+i*.025,kind:i%2?'oval':'rect',
  }));
  const src=pack(board);
  const loaded=decodeProject(pack(await lift(board,areas))).nodes[0];
  const saved=photoAreas(loaded);
  assert.equal(saved.length,100);
  saved.forEach((a,i)=>close(a.h,areas[i].h));
  const m=worldManifold(loaded);
  try {assert.equal(m.genus(),1);close(m.boundingBox().max[2],4.325);}
  finally {m.delete();}
  await assert.rejects(lift(board,[...areas,shape]),/100/);
  assert.equal(pack(board),src);
});
test('0.01 mm, invalid heights, hidden and non-solid nodes, later recovery',async()=>{
  for (const h of [0,-.01,Infinity,10000,.0099])
    await assert.rejects(lift(board,[{...shape,h}]));
  for (const changes of [{hidden:true},{solid:false},{partPhoto:null}])
    await assert.rejects(lift({...board,...changes},[shape]));
  const n=await lift(board,[{...shape,h:.01}]);
  close(n.size[2],1.61);
  const m=worldManifold(n);
  try{close(m.volume(),784*1.6+144*.01,.001);}finally{m.delete();}
});
test('repeated editing and project reload do not cause vertical drift',async()=>{
  const start={...board,rot:[36,17,28],mirror:[1,-1,-1]};
  let n=start;
  for(let i=0;i<30;i++){
    const a={...shape,x:.27,y:.32,w:.23,d:.1,h:i%2?7.1:.7};
    n=decodeProject(pack(await lift(n,[a]))).nodes[0];
    const flat=basePlate(n);
    flat.pos.forEach((x,j)=>close(x,start.pos[j],1e-10));
    close(flat.size[2],1.6,1e-10);
    assert.deepEqual(flat.mesh,start.mesh);
  }
});

// Recompute signed volume using only the two serialized GLB primitives (metres, Y up).
function glbVolume(bytes,doc) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const bin=28+view.getUint32(12,true);
  let volume=0;
  for(const p of doc.meshes[0].primitives){
    const acc=doc.accessors[p.attributes.POSITION];
    const start=bin+doc.bufferViews[acc.bufferView].byteOffset;
    for(let i=0;i<acc.count;i+=3){
      const [x,y,z,u,v,w,a,b,c]=Array.from({length:9},(_,k)=>view.getFloat32(start+12*i+4*k,true)*1000);
      volume+=(x*(v*c-w*b)-y*(u*c-w*a)+z*(u*b-v*a))/6;
    }
  }
  return volume;
}

test('seeded overlapping footprints agree with an independent grid volume including the aperture',async()=>{
  let seed=950122;
  function next(n){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return Math.floor((seed/4294967296)*n);
  }
  for(let trial=0;trial<300;trial++){
    // A reference grid of 40 x 20 millimetre cells. Edges are exact cell boundaries.
    const areas=[],cells=new Float64Array(800);
    while(areas.length<12){
      const x=next(38), y=next(18), w=2+next(40-x-1), d=2+next(20-y-1);
      const h=(next(35)+1)/4;
      let filled=false;
      for(let j=y;j<y+d;j++)for(let i=x;i<x+w;i++){
        if(i>=18&&i<22&&j>=8&&j<12)continue;
        filled=true;
        const id=j*40+i;
        cells[id]=Math.max(h,cells[id]);
      }
      if(filled)areas.push({kind:'rect',x:(x+w/2)/40,y:(y+d/2)/20,w:w/40,d:d/20,h});
    }
    const original=pack(board);
    const n=await lift(board,areas);
    const photo=photoExportData({...n,transform:matrixArray(n)},n.mesh,
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'),
      k=>photoFace(n.mesh.verts,n.mesh.triangles,k,n.photoRelief.base));
    const glb=encodePhotoGlb(photo,{cleanRelief:true});
    const json=JSON.parse(new TextDecoder().decode(glb.slice(20,20+new DataView(glb.buffer).getUint32(12,true))));
    assert.equal(json.images.length,1);
    assert.equal(json.meshes[0].primitives.length,2);
    assert.ok(json.meshes[0].primitives[0].attributes.TEXCOORD_0!==undefined);
    const expected=784*1.6+cells.reduce((a,b)=>a+b,0);
    close(glbVolume(glb,json),expected,.005);
    const m=worldManifold(decodeProject(pack(n)).nodes[0]);
    try{
      close(m.volume(),expected,.005);
      assert.equal(m.genus(),1);
      close(m.boundingBox().max[2],1.6+Math.max(...cells),.00001);
    }finally{m.delete();}
    assert.equal(pack(board),original);
  }
});
