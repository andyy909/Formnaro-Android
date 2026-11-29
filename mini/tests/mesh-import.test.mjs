import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import Module from 'manifold-3d/manifold';
import {createOperations} from '../src/operations.js';import {emptyProject,createNode,encodeProject,decodeProject} from '../src/model.js';
import {prepareImportStl} from '../src/import-core/mesh-import-core.js';
const kernel=await Module({wasmBinary:fs.readFileSync(new URL(import.meta.resolve('manifold-3d/manifold.wasm')))});kernel.setup();const run=createOperations(kernel);
const broken='solid raw\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 20 0 0\nvertex 0 20 20\nendloop\nendfacet\nendsolid raw';
test('open prepared mesh can render, transform, serialize, query and export without closing its opening',async()=>{const p=await prepareImportStl(new TextEncoder().encode(broken).buffer),n=await run('import',{name:'offen.stl',prepared:p});const repair=await run('repair',n);assert.equal(repair.status,'unresolved');assert.deepEqual(repair.node,n);const project={...emptyProject(),nodes:[n]};assert.deepEqual(decodeProject(encodeProject(project)).nodes,[n]);assert.equal((await run('render',[n]))[0].data.volume,null);n.pos=[30,-4,50];n.rot=[17,23,40];n.mirror=[-1,1,1];const b=(await run('bounds',[n]))[0];assert(b.max.every(Number.isFinite));assert.equal(new DataView(await run('export',[n])).getUint32(80,true),1);const scene=await run('ai-scene',{project});assert.equal(scene.objects[0].volume,null);const report=await run('ai-query',{project,engine:'mesh',kind:'inspect',options:{id:n.id}});assert.equal(report.counts.boundary,3);});
test('automatic cleanup never changes the caller and never fills a boundary',async()=>{const input=new TextEncoder().encode(broken).buffer,copy=new Uint8Array(input).slice(),p=await prepareImportStl(input);assert.deepEqual(new Uint8Array(input),copy);assert.equal(p.report.topology.boundary,3);assert.equal(p.report.topology.selfIntersections,'not-checked');});

test('raw import rejects a non-STL binary length before allocating from the triangle count', async () => {
  const text = '{"format":"OfflineCAD","name":"' + 'a'.repeat(45) + '","x":"p","nodes":[]}';
  const buffer = new TextEncoder().encode(text).buffer;
  assert.equal(new DataView(buffer).getUint32(80, true) * 9, 16931621682);
  await assert.rejects(run('import', {name: 'Teil.ocad', buffer}), /Keine vollständige binäre oder ASCII-STL/);
});
