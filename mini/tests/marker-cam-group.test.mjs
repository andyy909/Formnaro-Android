import test from 'node:test';
import assert from 'node:assert/strict';
import {markerCamGroup, commitMarkerCamGroup} from '../src/marker-cam-group.js';
import {resolveCadSketch} from '../../src/cad-sketch.js';

function piece(number, x, y, {photo = true, hole = false, rotated = false} = {}) {
  const p = (a,b) => rotated ? [x-b,y+a] : [x+a,y+b];
  const rect = (w,h) => [p(-w,-h),p(w,-h),p(w,h),p(-w,h)];
  const data = {number, format:'MarkerCamPart1', objectHeightMm:number*.5, rings:[rect(5,3)]};
  if (hole) data.rings.push(rect(2,1));
  if (photo) {
    data.corners = [p(-6,-4),p(6,-4),p(-6,4)];
    data.blob = new Blob(['surface ' + number], {type:'image/webp'});
  }
  return data;
}

test('five separate sketch profiles keep height, openings, offset, number and individual image', async () => {
  const items = markerCamGroup([piece(1,42,0),piece(2,0,0),piece(3,21,21,{hole:true}),piece(4,0,42),piece(5,42,42)]);
  assert.deepEqual(items.map(p => p.offset), [[21,21],[-21,21],[0,0],[-21,-21],[21,-21]]);
  assert.equal(items[2].sketch.loops[1].role,'hole');
  assert.equal(items[1].sketch.loops.length,1);
  for (const [i,part] of items.entries()) {
    assert.equal(await part.photo.blob.text(), 'surface ' + (i+1));
    assert.equal(part.name, 'MarkerCam-Teil ' + (i+1));
    assert.equal(Number(part.sketch.dimensions.height), (i+1)*.5);
    resolveCadSketch(part.sketch);
  }
  items[2].photo.visible = false;
  assert.deepEqual(items.map(i => i.photo.visible), [true,true,false,true,true]);
});

test('one material point maps to the same CAD position across different image margins', () => {
  const a = piece(5,0,0), b = piece(2,30,18);
  a.corners = [[-7,-4],[6,-4],[-7,6]];
  const [x,y] = markerCamGroup([a,b]);
  const world = item => item.offset.map((v,i) => v+item.sketch.elements[0].start[i]);
  assert.deepEqual(world(y).map((v,i)=>v-world(x)[i]),[30,-18]);
  assert.deepEqual(markerCamGroup([b]).map(item => item.number), [2]);
  assert.equal(markerCamGroup([piece(2,2,4,{photo:false})])[0].photo,undefined);
});

test('orientation, rejected duplicates, incomplete or corrupt batch', () => {
  const a = piece(1,0,0,{rotated:true}), b = piece(2,-10,20,{rotated:true});
  assert.deepEqual(markerCamGroup([a,b]).map(item => item.offset),[[-10,5],[10,-5]]);
  for (const bad of [[],[a,a],[a,piece(2,10,10)],[a,{...b,blob:undefined}],[a,{...b,rings:[[]]}],
    [{...a,number:0}],[a,{...b,format:'other'}]])
    assert.throws(() => markerCamGroup(bad));
});

test('source photos use separate keys, cleanup touches only new drafts on rollback', async () => {
  const items = markerCamGroup([piece(4,20,20),piece(2,10,20)]);
  const drafts = new Map([['earlier','data']]), photos = new Map();
  const storage = {setItem:(k,v)=>drafts.set(k,JSON.parse(v)),removeItem:k=>drafts.delete(k)};
  const put = async (k,v) => v ? photos.set(k,v) : photos.delete(k);
  await assert.rejects(commitMarkerCamGroup(items, async () => { throw Error('project'); }, storage, put),/project/);
  assert.deepEqual([...drafts],[['earlier','data']]);
  assert.equal(photos.size,0);
  let commits = 0;
  await commitMarkerCamGroup(items, async () => { commits++; }, storage, put);
  assert.equal(commits,1);
  assert.equal(photos.size,2);
  for (const [key,photo] of photos) {
    assert.equal(photo.draftId,drafts.get(key).photoDraftId);
    assert.equal('MarkerCam-Teil '+(await photo.blob.text()).slice(-1),drafts.get(key).name);
  }
});
