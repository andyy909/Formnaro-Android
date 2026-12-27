import test from 'node:test';
import assert from 'node:assert/strict';
import loadOCCT from 'replicad-opencascadejs';
import { createCadProject, serializeCadProject } from '../../src/cad-project.js';
import { addCadDrawingDetailView, cadDrawingViewFrame, createCadDrawingSheet } from '../../src/cad-drawing-data.js';
import { createCadService } from '../../src/cad-service.js';
import { attachCadSketchToFaceNative } from '../../src/cad-sketch-attachment-native.js';
import { createTabletCadProjectFiles } from '../src/tablet-cad-project.js';

function setup(replies) {
  const saved = [];
  const files = createTabletCadProjectFiles({
    bridge: {
      openCadProject: async () => replies.shift(),
      saveCadProject: async (name, text) => {
        saved.push({ name, text });
        return { ok: true };
      },
    },
  });
  return { files, saved };
}

test('shared CAD rebuild rejects a geometry change that removes an attached sketch face', async () => {
  const oc = await loadOCCT({ print() {}, printErr() {} });
  const service = createCadService({oc});
  try {
    const base = service.nativeNode({type: 'box', size: [40, 30, 20]}, {id: 'base'});
    const sketch = {version: 1, kind: 'rectangle', variables: [], dimensions: {width: '12', depth: '8', height: '2'}};
    const attachedSketch = attachCadSketchToFaceNative(oc, service, base, {point: [20, 1, -2], sketch});
    const project = createCadProject({nodes: [base], attachedSketch});
    const moved = structuredClone(project);
    moved.nodes[0].transform[12] += 11;
    const translated = await service.rebuild(moved, {baseline: project});
    assert.deepEqual(translated.attachedSketch.workplane.origin, [31, 1, -2]);

    const resize = structuredClone(project);
    resize.nodes[0].recipe.size[0] = 20;
    await assert.rejects(service.rebuild(resize, {baseline: project}), {code: 'CAD_SKETCH_FACE_LOST'});
    await assert.rejects(service.rebuildSubset(resize, {
      baseline: project, rootIds: ['base'], touchedIds: ['base'], geometryIds: ['base'],
    }), {code: 'CAD_SKETCH_FACE_LOST'});
  } finally {
    service.dispose();
  }
});

test('Android opens two CAD bodies and saves the original UTF-8 text', async () => {
  const service = createCadService({ oc: await loadOCCT({ print() {}, printErr() {} }) });
  try {
    const box = service.nativeNode({ type: 'box', size: [20, 12, 6] }, { id: 'platte' });
    const cylinder = service.nativeNode({ type: 'cylinder', size: [8, 8, 10] }, { id: 'zylinder' });
    cylinder.transform[12] = 35;
    const initial = createCadProject({ name: 'Prüfung · ÄÖ 😀', nodes: [box, cylinder] });
    const text = '\uFEFF' + serializeCadProject(initial) + '\r\n';
    const { files, saved } = setup([{ ok: true, text, name: 'Bauteile.ocad' }]);

    const opened = await files.open();

    assert.deepEqual(opened.project.nodes.map(({ id }) => id), ['platte', 'zylinder']);
    assert.equal(opened.project.nodes[1].transform[12], 35);
    await files.saveCopy();
    assert.equal(saved[0].name, 'Bauteile.ocad');
    assert.deepEqual(Buffer.from(saved[0].text, 'utf8'), Buffer.from(text, 'utf8'));
  } finally {
    service.dispose();
  }
});

test('Future CAD operations can only be passed through as an explicit original copy', async () => {
  const text = '\uFEFF{\r\n  "format": "OfflineCAD", "version": 33,\r\n  "nodes": [{"op":"noch-unbekannt","label":"Ä😀"}]\r\n}\r\n';
  const { files, saved } = setup([{ ok: true, text, name: 'Zukunft.ocad' }]);

  const opened = await files.open();

  assert.equal(opened.version, 33);
  assert.equal(opened.project, null);
  assert.deepEqual(saved, []);
  await files.saveCopy();
  assert.deepEqual(saved, [{ name: 'Zukunft.ocad', text }]);
});

test('Canceled and invalid reads leave the last opened project available', async () => {
  const text = serializeCadProject(createCadProject({ name: 'Lesbares Projekt' }));
  const { files, saved } = setup([
    { ok: true, name: 'Projekt.ocad', text },
    { ok: false },
    { ok: false, error: 'Projektdatei muss gültiges UTF-8 enthalten.' },
    { ok: true, name: 'Beschädigt.ocad', text: '{"format":"OfflineCAD","version":13,"nodes":[{}]}' },
  ]);

  assert.equal((await files.open()).project.name, 'Lesbares Projekt');
  assert.equal(await files.open(), null);
  await assert.rejects(files.open(), /gültiges UTF-8/);
  await assert.rejects(files.open(), /Ungültiger|Text/);
  await files.saveCopy();
  assert.deepEqual(saved, [{ name: 'Projekt.ocad', text }]);
});

test('CAD recovery restores the exact confirmed file and its export state', async () => {
  const text = '\uFEFF' + serializeCadProject(createCadProject({ name: 'Übung' })) + '\r\n';
  let checkpoint;
  const bridge = {
    cadRecovery: async () => ({ ok: true, checkpoint }),
    cadCheckpoint: async data => {
      checkpoint = structuredClone(data);
      return { ok: true };
    },
  };
  const files = createTabletCadProjectFiles({ bridge });
  assert.equal(await files.recover(), null);
  await files.checkpoint({ name: 'Übung.ocad', text, saved: false });
  const restored = await createTabletCadProjectFiles({ bridge }).recover();
  assert.equal(restored.saved, false);
  assert.equal(restored.file.name, 'Übung.ocad');
  assert.equal(restored.file.text, text);
  assert.equal(restored.file.project.name, 'Übung');
  assert.equal(new TextEncoder().encode(restored.file.text).length, new TextEncoder().encode(text).length);
});

test('CAD recovery preserves opaque projects and propagates failed checkpoints', async () => {
  const checkpoint = {
    name: 'Zukunft.ocad',
    text: '\uFEFF{"format":"OfflineCAD","version":33,"nodes":[{"unknown":true}]}\r\n',
    saved: true,
  };
  const files = createTabletCadProjectFiles({
    bridge: {
      cadRecovery: async () => ({ ok: true, checkpoint }),
      cadCheckpoint: async () => ({ ok: false, error: 'Speicher voll.' }),
    },
  });
  await assert.rejects(files.checkpoint({ ...checkpoint, name: 'Entwurf.ocad' }), /Speicher voll/);
  const restored = await files.recover();
  assert.equal(restored.saved, true);
  assert.equal(restored.file.project, null);
  assert.equal(restored.file.text, checkpoint.text);
});

test('The installed Android bridge passes CAD text with both project actions', async () => {
  const text = '\uFEFF{"format":"OfflineCAD","version":33,"nodes":[]}\r\n';
  const requests = [];
  const native = {
    postMessage(data) {
      const { id, action, args } = JSON.parse(data);
      requests.push({ action, args });
      const result = action === 'openCadProject' ? { ok: true, text, name: 'Zukunft.ocad' }
        : action === 'openImport' ? { ok: true, format: 'ocad', text, name: 'Zukunft.OCAD' } : { ok: true };
      queueMicrotask(() => native.onmessage({ data: JSON.stringify({ id, result }) }));
    },
  };
  globalThis.window = { FormnaroNative: native };
  globalThis.document = { documentElement: { classList: { add() {} } } };
  try {
    const { bridge } = await import('../src/platform.js');
    const files = createTabletCadProjectFiles({ bridge });
    await files.open();
    await files.saveCopy();
    const selected = await bridge.openImport();
    const imported = await files.open(selected);
    assert.equal(imported.name, 'Zukunft.OCAD');
    assert.equal(imported.text, text);
    assert.equal(imported.version, 33);
    assert.deepEqual(requests, [
      { action: 'openCadProject', args: {} },
      { action: 'saveCadProject', args: { name: 'Zukunft.ocad', text } },
      { action: 'openImport', args: {} },
    ]);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});

test('Android STEP bridge preserves bytes through the picker and export, including cancel', async () => {
  const input = new TextEncoder().encode('ISO-10303-21;\nHEADER;\nENDSEC;');
  const base64 = Buffer.from(input).toString('base64');
  const actions = [];
  let truncated = false;
  const native = {
    postMessage(data) {
      const {id, action, args} = JSON.parse(data);
      actions.push({action, args});
      const result = action === 'openCadStep' ? {ok: true, name: 'Halter.STP', format: 'step', sourceId:'step-file', size:input.length}
        : action === 'fnpackRead' ? {ok:true, base64:truncated ? '' : base64}
        : action === 'fnpackRelease' ? {ok:true}
        : action === 'openImport' ? {ok: true, name: 'Halter.STEP', format: 'step', base64} : {ok: false};
      queueMicrotask(() => native.onmessage({data: JSON.stringify({id, result})}));
    },
  };
  globalThis.window = {FormnaroNative: native};
  globalThis.document = {documentElement: {classList: {add() {}}}};
  try {
    const {bridge} = await import('../src/platform.js?step');
    const picked = await bridge.openCadStep();
    assert.equal(picked.name, 'Halter.STP');
    assert.deepEqual(new Uint8Array(picked.buffer), input);
    assert.deepEqual(actions.slice(1,3), [
      {action:'fnpackRead',args:{sourceId:'step-file',offset:0,size:input.length}},
      {action:'fnpackRelease',args:{sourceId:'step-file'}},
    ]);
    truncated = true;
    await assert.rejects(bridge.openCadStep(), /unvollständig/);
    assert.equal(actions.at(-1).action,'fnpackRelease');
    const ordinaryImport = await bridge.openImport();
    assert.equal(ordinaryImport.format, 'step');
    assert.deepEqual(new Uint8Array(ordinaryImport.buffer), input);
    assert.deepEqual(await bridge.saveCadStep('Halter.STP', picked.buffer), {ok: false});
    assert.deepEqual(actions.at(-1), {action: 'saveCadStep', args: {name: 'Halter.STP', base64}});
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});

test('Android binary exports stage exact byte ranges and release them on save, cancel and error', async () => {
  const calls = [];
  let failAppend = false;
  const native = {
    postMessage(data) {
      const {id, action, args} = JSON.parse(data);
      calls.push({action, args});
      const result = action === 'fnpackBegin' ? {ok:true, sourceId:'temp'}
        : action === 'fnpackAppend' && failAppend ? {ok:false, error:'Schreiben fehlgeschlagen'}
        : action === 'saveBinaryExport' && args.format === 'glb' ? {ok:false} : {ok:true};
      queueMicrotask(() => native.onmessage({data:JSON.stringify({id, result})}));
    },
  };
  globalThis.window = {FormnaroNative:native};
  globalThis.document = {documentElement:{classList:{add(){}}}};
  try {
    const {bridge} = await import('../src/platform.js?binary');
    const bytes = Uint8Array.from({length:256 * 1024 + 7}, (_, i) => i % 251);
    for (const format of ['glb', '3dm', 'fnpack']) {
      calls.length = 0;
      const part = bytes.subarray(3, -2);
      const input = format === 'glb' ? part.slice().buffer : part;
      const result = await bridge.saveBinaryExport('Teil', format, input);
      assert.equal(result.ok, format !== 'glb');
      assert.deepEqual(calls.map(c => c.action), [
        'fnpackBegin', 'fnpackAppend', 'fnpackAppend',
        format === 'fnpack' ? 'saveCadFnpack' : 'saveBinaryExport', 'fnpackRelease',
      ]);
      assert.deepEqual(calls.slice(1,3).map(c => c.args.offset), [0, 256 * 1024]);
      assert.deepEqual(Buffer.concat(calls.slice(1,3).map(c => Buffer.from(c.args.base64, 'base64'))), Buffer.from(part));
      assert.deepEqual(calls[3].args, {
        name:'Teil', sourceId:'temp', ...(format === 'fnpack' ? {} : {format}),
      });
      assert.deepEqual(calls[4].args, {sourceId:'temp'});
    }
    calls.length = 0;
    await assert.rejects(bridge.saveBinaryExport('Teil', 'exe', bytes), /Exportformat/);
    await assert.rejects(bridge.saveBinaryExport('Teil', 'glb', new Uint8Array()), /Exportdaten/);
    assert.equal(calls.length, 0);
    failAppend = true;
    await assert.rejects(bridge.saveBinaryExport('Teil', '3dm', bytes), /Schreiben fehlgeschlagen/);
    assert.deepEqual(calls.map(c => c.action), ['fnpackBegin', 'fnpackAppend', 'fnpackRelease']);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});

test('Tablet round-trips Windows project formats 35–38 as OCAD and FNPACK', async () => {
  const service = createCadService({ oc: await loadOCCT({ print() {}, printErr() {} }) });
  try {
    const body = service.nativeNode({ type: 'box', size: [20, 12, 6] }, { id: 'body' });
    const sheet = createCadDrawingSheet({ sourceIds: ['body'], scale: 1 });
    const sourceSignatures = [{ id: 'body', signature: 'a'.repeat(64) }];
    sheet.views = [{
      id: 'front', kind: 'front', sourceIds: ['body'], position: [50, 50],
      projection: {
        kind: 'cad-drawing-projection', view: 'front', frame: cadDrawingViewFrame('front'), sourceSignatures,
        curves: [{ id: 'hole', kind: 'circle', hidden: false, center: [5, 5], radius: 3 }],
        bounds: { min: [2, 2], max: [8, 8] }, tolerance: 1e-7, approximation: 'exact-native-curves',
      },
    }];
    sheet.annotations = [{
      id: 'center', kind: 'centermark', viewId: 'front', curveIds: ['hole'], sourceSignatures, position: [55, 45],
    }];
    const detail = addCadDrawingDetailView(sheet, 'front', { center: [5, 5], radius: 6 }, { scale: 2 });
    const repair = {
      version: 1, id: 'a'.repeat(64), origin_sha256: 'b'.repeat(64), result_sha256: 'c'.repeat(64),
      budget_mm: 0.15, samples: 6000, accepted: true,
    };
    const projects = [
      [35, { nodes: [{ ...body, metadata: { partProperties: { version: 1, partNumber: 'PL-35' } } }] }],
      [36, { nodes: [{ ...body, definitionId: 'plate' }], componentDefinitions: { version: 1, definitions: [{ id: 'plate', name: 'Platte' }] } }],
      [37, { nodes: [body], drawings: { version: 1, sheets: [sheet] } }],
      [38, { nodes: [body], drawings: { version: 1, sheets: [detail] } }],
      [38, { nodes: [{ ...body, metadata: { meshRepair: repair } }] }],
    ];
    for (const [version, fields] of projects) {
      const text = serializeCadProject(createCadProject(fields));
      const { files, saved } = setup([{ ok: true, name: 'Windows.ocad', text }]);
      const opened = await files.open();
      assert.equal(opened.version, version);
      assert.ok(opened.project);
      assert.equal(serializeCadProject(opened.project), text);
      await files.saveCopy();
      assert.equal(saved[0].text, text);

      let blocks = [];
      let packed;
      const packaged = createTabletCadProjectFiles({ bridge: {
        fnpackBegin: async () => ({ ok: true, sourceId: 'test' }),
        fnpackAppend: async (_, offset, bytes) => {
          assert.equal(offset, blocks.reduce((size, block) => size + block.length, 0));
          blocks.push(Buffer.from(bytes));
          return { ok: true };
        },
        saveCadFnpack: async () => {
          packed = Buffer.concat(blocks);
          return { ok: true };
        },
        fnpackRead: async (_, offset, size) => packed.subarray(offset, offset + size),
        fnpackRelease: async () => { blocks = []; },
      } });
      assert.equal(await packaged.saveCopy({ name: 'Windows.fnpack', text }), true);
      const unpacked = await packaged.open({ ok: true, format: 'fnpack', name: 'Windows.fnpack', sourceId: 'test', size: packed.length });
      assert.equal(unpacked.version, version);
      assert.deepEqual(unpacked.project, opened.project);
    }
  } finally {
    service.dispose();
  }
});
