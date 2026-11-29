import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cadPoint} from '../../src/cad-affine.js';
import {parseCadProject} from '../../src/cad-project.js';
import {createWorkplanePartOffer, createWorkplanePartSender} from '../src/tablet-workplane-transfer.js';

const node = {id:'workplane-plate', name:'Zweilochplatte', solid:true, hidden:false, color:'#79a9ad',
  pos:[100,20,3], size:[60,30,6], rot:[0,0,90], mirror:[-1,1,1]};
const mesh = {verts:[0,0,0, .5,0,0, 0,.5,0, 0,0,.5], triangles:[0,2,1, 0,1,3, 0,3,2, 1,2,3]};

test('sends only the selected workplane body in its displayed world placement', () => {
  const offer = createWorkplanePartOffer({...node, notes:'private notes'}, mesh);
  const project = parseCadProject(offer.partText);
  assert.equal(offer.direct, true);
  assert.equal(offer.sourceId, node.id);
  assert.equal(project.nodes.length, 1);
  const [body] = project.nodes;
  assert.deepEqual(body.mesh, mesh);
  assert.deepEqual(cadPoint(body.transform, [.5,0,0]), [100,-10,3]);
  assert.equal(body.kind, 'mesh');
  assert.doesNotMatch(offer.partText, /private notes|photo/);
  assert.throws(() => createWorkplanePartOffer({...node, hidden:true}, mesh), /sichtbares Teil/);
});

test('retries the same delivery during a pending PC preview and uses a new stamp after project switch', async () => {
  const sent = [];
  let project = {opening:'opened-a'};
  let directPartTarget = {revision:'a1'};
  const bridge = {
    pcTransferConnection: async () => ({ok:true, connected:true, live:true, host:'test-pc'}),
    pcTransferLive: async () => ({ok:true, state:{project, directPartTarget, canReceiveDirectPart:true}}),
    pcTransferPart: async offer => {
      sent.push(offer);
      return sent.length === 1 ? {ok:false, error:'Quittung verloren'} : {ok:true, status:'preview'};
    },
  };
  const send = createWorkplanePartSender({bridge});
  await assert.rejects(send(node, mesh), /Quittung verloren/);
  directPartTarget = undefined;
  assert.match(await send(node, mesh), /Vorschau am PC bereit/);
  assert.strictEqual(sent[1], sent[0]);
  project = {opening:'opened-b'};
  directPartTarget = {revision:'b1'};
  await send(node, mesh);
  assert.equal(sent[2].opening, 'opened-b');
  assert.notEqual(sent[2].deliveryId, sent[0].deliveryId);
});

test('opens the connection controls without uploading for file-only pairing', async () => {
  let opened = 0;
  const send = createWorkplanePartSender({
    bridge:{pcTransferConnection:async () => ({ok:true, connected:true, live:false})},
    openConnection:async () => { opened++; },
  });
  await assert.rejects(send(node, mesh), /PC-Steuerung freigeben/);
  assert.equal(opened, 1);
});
