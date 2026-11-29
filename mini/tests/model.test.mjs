import {test,before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'manifold-3d/manifold';
import {createOperations} from '../src/operations.js';
import {createNode,emptyProject,encodeProject,decodeProject,History,SHAPES,renewIds} from '../src/model.js';
import {worldManifold} from '../src/engine/geometry.js';
import {compileWorkplaneMotion,motionBinding,motionTransfer} from '../src/tablet-workplane-motion.js';
import {cadIdentity} from '../../src/cad-affine.js';
import {workplaneAssemblyTransfer,workplaneTree} from '../src/tablet-workplane-assembly.js';
let run;
before(async()=>{const kernel=await Module();kernel.setup();run=createOperations(kernel);});
function scene(nodes){return {...emptyProject(),nodes};}
test('Mini format roundtrip preserves parameters; rejects full Formnaro formats and invalid numbers',()=>{
  const n=createNode('tube');n.params.wall=2.5;const p=scene([n]);assert.deepEqual(decodeProject(encodeProject(p)),p);
  for(const bad of [{...p,format:'OfflineCAD'},{...p,version:8},{...p,nodes:[{...n,pos:[NaN,0,0]}]},{...p,nodes:[n,n]},{...p,nodes:[{...n,hidden:'false'}]}])assert.throws(()=>encodeProject(bad));
});
test('CAD palette parts retain their recipe across workplane edits and project save', async () => {
  const [{data}] = await run('render', [createNode('box')]);
  const transform = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const node = await run('import-cad-body', {
    name: 'Quader', color: '#ce963e', meshes: [{mesh: {vertices: data.verts, triangles: data.triangles}, transform}],
  });
  assert.equal(node.color, '#ce963e');
  node.cadPrimitive = {type: 'box', size: [40, 30, 10]};
  node.size = [40, 54, 10];
  node.pos = [28, -12, 5];
  const project = scene([node]);
  assert.deepEqual(decodeProject(encodeProject(project)), JSON.parse(JSON.stringify(project)));
  node.cadPrimitive.type = 'import';
  assert.throws(() => encodeProject(project), /CAD-Grundkörper/);
});
test('CAD tessellation with open edges retains its world position as a reference mesh', async () => {
  const vertices = [0,0,0, 2,0,0, 0,3,0, 0,0,4];
  const triangles = [0,2,1, 0,1,3, 0,3,2];
  const transform = [1,0,0,0, 0,1,0,0, 0,0,1,0, 5,6,7,1];
  const node = await run('import-cad-body', {
    name: 'Offenes CAD-Netz', source: 'a'.repeat(64), meshes: [{mesh: {vertices, triangles}, transform}],
  });
  const [saved] = decodeProject(encodeProject(scene([node]))).nodes;
  const [{data}] = await run('render', [saved]);
  assert.equal(data.raw, true);
  assert.equal(data.volume, null);
  assert.deepEqual(data.triangles, triangles);
  const [bounds] = await run('bounds', [saved]);
  assert.deepEqual(bounds.min,[5,6,7]);
  assert.deepEqual(bounds.max,[7,9,11]);
  await assert.rejects(run('export', [saved]), /CAD-Referenznetze/);
});
test('all twelve Mini primitives produce positive closed geometry at three qualities',async()=>{
  for(const q of [32,64,128])for(const [type]of SHAPES){const n=createNode(type,q),[{data}]=await run('render',[n]);assert(data.volume>0,type);assert(data.triangles.length>0,type);assert(data.verts.every(Number.isFinite),type);}
});
test('body minus hole produces independently expected physical volume and reimportable STL',async()=>{
  const b=createNode('box');b.size=[20,20,10];b.pos=[0,0,5];const h=createNode('box');h.size=[10,10,20];h.pos=[0,0,5];h.solid=false;
  const group=await run('group',{nodes:[b,h]});const [{data}]=await run('render',[group]);assert(Math.abs(data.volume*group.size.reduce((a,b)=>a*b)-3000)<1e-3);assert.equal(group.children.length,2);
  const buffer=await run('export',[group]);assert.equal(buffer.byteLength,84+new DataView(buffer).getUint32(80,true)*50);
  const imported=await run('import',{name:'test.stl',buffer});assert(imported.solid);const [{data:again}]=await run('render',[imported]);assert(Math.abs(again.volume*imported.size.reduce((a,b)=>a*b)-3000)<.05);
});
test('union, intersection, and disjoint intersection handling',async()=>{
  const a=createNode('box'),b=createNode('box');b.pos[0]=10;
  const u=await run('group',{nodes:[a,b],operation:'union'}),i=await run('group',{nodes:[a,b],operation:'intersection'});
  for(const[n,expected]of [[u,12000],[i,4000]]){const [{data}]=await run('render',[n]);assert(Math.abs(data.volume*n.size.reduce((a,b)=>a*b)-expected)<.01);}
  b.pos[0]=100;await assert.rejects(run('group',{nodes:[a,b],operation:'intersection'}));
});
test('ungroup restores editable sources after rotation and uniform scale',async()=>{
  const a=createNode('box'),b=createNode('cylinder');b.pos=[12,5,10];b.solid=false;const group=await run('group',{nodes:[a,b]});group.pos=[20,30,40];group.rot=[15,25,35];group.size=group.size.map(v=>v*2);
  const parts=await run('ungroup',group);assert.equal(parts[0].type,'box');assert.equal(parts[1].type,'cylinder');assert.equal(parts[1].solid,false);encodeProject(scene(parts));
  const regroup=await run('group',{nodes:parts});
  // Coplanar cut faces may acquire near-zero-volume residual triangles when
  // recomputed after rotation. Compare symmetric solid difference, not bounds
  // of those numerical slivers.
  const original=worldManifold(group),rebuilt=worldManifold(regroup),removed=original.subtract(rebuilt),added=rebuilt.subtract(original);
  try{assert(Math.abs(removed.volume())+Math.abs(added.volume())<original.volume()*1e-7);}finally{original.delete();rebuilt.delete();removed.delete();added.delete();}
});
test('ungroup scales physical corner radii with a uniformly enlarged source',async()=>{
  const a=createNode('roundbox'),b=createNode('box');a.params.edgeSize=2;b.pos=[20,0,10];const group=await run('group',{nodes:[a,b]});group.size=group.size.map(v=>v*2);const parts=await run('ungroup',group);assert.equal(parts[0].params.edgeSize,4);encodeProject(scene(parts));
});
test('ungroup preserves sheared source with baked affine geometry',async()=>{
  const a=createNode('box'),b=createNode('box');a.rot=[0,0,37];b.pos=[15,0,10];const group=await run('group',{nodes:[a,b]});group.size[0]*=2;
  const parts=await run('ungroup',group);assert.equal(parts[0].type,'import');encodeProject(scene(parts));const rebuilt=await run('group',{nodes:parts});const bds=await run('bounds',[group,rebuilt]);for(const key of ['min','max'])for(let j=0;j<3;j++)assert(Math.abs(bds[0][key][j]-bds[1][key][j])<1e-4);
});
test('STL rejects open triangles and oversized input without replacing a model',async()=>{
  const ascii=new TextEncoder().encode('solid open\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid open');await assert.rejects(run('import',{name:'open.stl',buffer:ascii.buffer}));await assert.rejects(run('import',{name:'large.stl',buffer:new ArrayBuffer(25*1024*1024+1)}));
});
test('history branching and bounded snapshots; duplicate sources get unique IDs',()=>{
  const h=new History();h.push('a');h.push('b');assert.equal(h.undo('c'),'b');assert.equal(h.redo('b'),'c');assert.equal(h.undo('c'),'b');h.push('new');assert.equal(h.redo('anything'),null);for(let i=0;i<100;i++)h.push('entry'+i);assert(h.past.length<=60);
  const root=createNode('box');root.children=[createNode('sphere')];const old=[root.id,root.children[0].id];renewIds(root);assert.notEqual(root.id,old[0]);assert.notEqual(root.children[0].id,old[1]);
});
test('cache stays bounded across repeated shape changes',async()=>{
  const n=createNode('tube');for(let i=0;i<90;i++){n.size[0]=20+i/10;await run('render',[n]);}const info=await run('info');assert(info.cacheEntries<=64);assert(info.cacheBytes<=16*1024*1024);
});

test('Mini preserves nested CAD folders and joint labels through save and load', async () => {
  const [{data}] = await run('render', [createNode('box')]);
  const parts = [{id:'base', name:'Grundplatte', folderId:'inner'}, {id:'jaw', name:'Backe', folderId:'inner'}];
  const scene = {
    nodes:parts,
    folders:[{id:'outer', name:'Schraubstock', parentId:null}, {id:'inner', name:'Spannsystem', parentId:'outer'}],
    joints:[{id:'slide', name:'Führung', kind:'prismatic', parentId:'base', childId:'jaw', value:4}],
  };
  const {folderPaths, joints} = workplaneAssemblyTransfer(scene, [parts[0]]);
  assert.equal(joints[0].childName, 'Backe');
  const node = await run('import-cad-body', {
    name:parts[0].name, source:'a'.repeat(64),
    meshes:[{mesh:{vertices:data.verts, triangles:data.triangles},
      transform:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]}],
  });
  node.cadSourceId = 'base';
  node.cadFolderPath = folderPaths.get('base');
  const project = decodeProject(encodeProject({...emptyProject(), nodes:[node], cadJoints:joints}));
  const branch = workplaneTree(project.nodes).children.get('outer').children.get('inner');
  assert.equal(branch.name, 'Spannsystem');
  assert.equal(branch.nodes[0].id, node.id);
  assert.deepEqual(project.cadJoints, joints);
  assert.throws(() => encodeProject({...project, cadJoints:[{...joints[0],kind:'unknown'}]}), /Gelenkliste/);
});

test('workplane screw motion rotates the spindle and moves the jaw together, with a saved binding', () => {
  const data = {version:3, bases:['base'], gears:[], joints:[
    {id:'spindle', name:'Spindel', kind:'revolute', parentId:'base', childId:'screw',
      parentFrame:cadIdentity(), childFrame:cadIdentity(), value:0, limits:{min:-360,max:0}},
    {id:'slide', name:'Backe', kind:'prismatic', parentId:'base', childId:'jaw',
      parentFrame:cadIdentity(), childFrame:cadIdentity(), value:0, limits:{min:0,max:3}},
  ], drives:[{id:'drive', name:'Spindelantrieb', kind:'screw', rotary:'spindle', linear:'slide', lead:3, direction:-1, phase:0}]};
  const bodies = ['base','screw','jaw'].map(id=>({id,transform:cadIdentity()}));
  assert.equal(motionTransfer(data, bodies.slice(0,2)), undefined);
  const info = motionTransfer(data,bodies);
  const nodes = bodies.map((body,i)=>({...createNode('box'), id:body.id+'-mini',pos:[100+i*5,30,17]}));
  const bindings = bodies.map((body,i)=>motionBinding(body,{...nodes[i],pos:[i*5,0,0]},nodes[i].id));
  const saved = decodeProject(encodeProject({...emptyProject(), nodes, cadMotions:[{id:info.id,data,bindings}]}));
  const solve = compileWorkplaneMotion(saved,info.id);
  const quarter = solve('spindle',-90);
  assert.ok(Math.abs(quarter.nodes[1].rot[2]+90)<1e-8);
  assert.ok(Math.abs(quarter.nodes[2].pos[2]-17.75)<1e-8);
  const opening = solve('spindle',-360);
  assert.equal(opening.cadMotions[0].data.joints[1].value,3);
  assert.ok(Math.abs(opening.nodes[2].pos[2]-20)<1e-8);
  assert.deepEqual(solve('spindle',0).nodes, saved.nodes);
  assert.throws(()=>solve('spindle',-361),/Grenzen/);
  const closed = compileWorkplaneMotion(opening, info.id)('spindle',0);
  assert.ok(Math.abs(closed.nodes[2].pos[2]-17)<1e-8);
});
