import test from 'node:test';
import assert from 'node:assert/strict';
import {markerCamPart} from '../src/marker-cam-part.js';
import {resolveCadSketch} from '../../src/cad-sketch.js';

const outer = [[10,10],[10,90],[-40,90],[-40,10]];
const hole = [[5,15],[5,20],[0,20],[0,15]];
test('rotated photo and native hole have identical metric placement', () => {
  const blob = new Blob();
  const part = markerCamPart({rings:[outer,hole], corners:outer.filter((_,i)=>i!==2)},blob);
  assert.deepEqual(part.photo.bounds,{x:-40,y:-25,width:80,height:50});
  assert.equal(part.photo.blob,blob);
  assert.deepEqual(part.sketch.elements[0].start,[-40,25]);
  assert.deepEqual(part.sketch.elements[4].start,[-35,20]);
  assert.deepEqual(part.sketch.loops.map(l=>l.role),['outer','hole']);
});
test('photo optional, reject invalid inputs and intersecting loops', () => {
  assert.equal(markerCamPart({rings:[outer]}).photo,undefined);
  assert.throws(()=>markerCamPart({rings:[outer,outer]}));
  assert.throws(()=>markerCamPart({rings:[outer]},new Blob()));
  assert.throws(()=>markerCamPart({rings:[outer,[[1,2],[3,4],[Infinity,0]]]}));
});
test('dense line profile remains editable and closed across serialization', () => {
  const ring = Array.from({length:300},(_,i) => {
    const t=i*Math.PI/150, radius=50+i%2;
    return [radius*Math.cos(t),radius*Math.sin(t)];
  });
  const {sketch} = markerCamPart({rings:[ring]});
  assert.equal(sketch.elements.length,300);
  resolveCadSketch(JSON.parse(JSON.stringify(sketch)));
  assert.throws(()=>resolveCadSketch({...sketch,elements:Array(513).fill(sketch.elements[0])}));
});

test('exposure height is editable extrusion thickness with or without a surface', () => {
  for (const objectHeightMm of [1.50, 2.2, 0.01, 12.345]) {
    for (const blob of [undefined, new Blob()]) {
      const {sketch} = markerCamPart({rings:[outer,hole], corners:[outer[0],outer[1],outer[3]], objectHeightMm},blob);
      assert.equal(resolveCadSketch(sketch).height,objectHeightMm);
      sketch.dimensions.height = '4';
      assert.equal(resolveCadSketch(sketch).height,4);
    }
  }
});
test('legacy, zero and invalid heights keep the default and warn', () => {
  for (const objectHeightMm of [undefined,0,-1,NaN,Infinity,'2+3',.001,10001]) {
    const {sketch,notes} = markerCamPart({rings:[outer],objectHeightMm});
    assert.equal(resolveCadSketch(sketch).height,3);
    assert.match(notes,/Vorgabe 3 mm/);
  }
});

// The camera can start tracing halfway along a chain of pixels, visit the
// same samples in reverse and continue along the nearby edge.
function pixelReturn(step) {
  const spur = Array.from({length:17}, (_,i) => [4+i*.05,i*step]);
  const ring = [[0,0],...spur,...spur.slice(0,-1).reverse(),[15,0],[15,10],[0,10]];
  return ring.slice(9).concat(ring.slice(0,9));
}

test('repair a pixel return across the seam and include its tip in the reported error', () => {
  const opening = [[2,2],[3,2],[3,3],[2,3]];
  const data = {rings:[pixelReturn(.01),opening], corners:[[0,0],[15,0],[0,10]], objectHeightMm:1.5};
  const original = structuredClone(data);
  const blob = new Blob();
  const {sketch,notes,photo} = markerCamPart(data,blob);
  const profile = resolveCadSketch(sketch);
  assert.deepEqual(data,original);
  assert.equal(photo.blob,blob);
  assert.deepEqual(photo.bounds,{x:-7.5,y:-5,width:15,height:10});
  assert.deepEqual(profile.size,[15,10,1.5]);
  assert.equal(profile.holes.length,1);
  assert.equal(profile.area,149);
  assert.match(notes,/Liniennäherung bis 0,1[67] mm/);
});

test('reject a chain of returns beyond the total deviation limit and real crossings in the photo', () => {
  assert.throws(() => markerCamPart({rings:[pixelReturn(.025)]}), /0,30 mm/);
  const crossing = [[0,0],[10,10],[0,10],[8,0]];
  assert.throws(() => markerCamPart({rings:[crossing]}), /MarkerCam-Aufnahme.*überschneiden/);
  const touching = [[2,2],[3,2],[3,0],[2,0]];
  assert.throws(() => markerCamPart({rings:[pixelReturn(.01),touching]}), /MarkerCam-Aufnahme.*berühren/);
});

test('ring evidence is optional, indexed and never upgrades the CAD geometry', () => {
  const rings=[outer,hole];
  const contourQuality={version:1,rings:[{index:0,status:'PROVISIONAL',evidence:'NONE'},
    {index:1,status:'SUPPORTED',evidence:'PHASE'}]};
  const result=markerCamPart({rings,contourQuality});
  assert.match(result.notes,/1 P48/);
  assert.match(result.notes,/Vorläufig · außen/);
  assert.equal(result.review,false);
  assert.equal(result.sketch.loops[1].role,'hole');
  assert.equal(markerCamPart({rings,warning:true,contourQuality}).review,true);
  assert.equal(markerCamPart({rings}).qualityNote,undefined);
  contourQuality.rings[1].index=0;
  const bad=markerCamPart({rings,contourQuality});
  assert.equal(bad.review,true);
  assert.doesNotMatch(bad.notes,/plausibel/);
  assert.equal(bad.sketch.loops[1].role,'hole');
});
