import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const device = process.env.FORMNARO_ANDROID_TEST_DEVICE || 'emulator-5566';
const app = 'de.formnaro.cad.tabletpilot';
const draftKey = 'formnaro-tablet-sketch-draft-v1';
const proof = process.env.FORMNARO_ANDROID_TEST_PROOF || join(tmpdir(), 'formnaro-android-pen-qa');
const apk = process.argv[2];
const projectName = 'PenPlate-' + Date.now();
const checks = [];
const errors = [];
const geometry = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const quote = JSON.stringify;
let socket;
let port;
let sequence = 0;
const pending = new Map();

function adb(...args) {
  return execFileSync('adb', ['-s', device, ...args], {encoding: 'utf8', timeout: 120_000}).trim();
}
async function poll(read, name, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await pause(125);
  } while (Date.now() < deadline);
  throw Error('Timed out waiting for ' + name);
}
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error('CDP timed out: ' + method));
    }, 15_000);
    pending.set(id, data => {
      clearTimeout(timer);
      pending.delete(id);
      if (data.error) reject(Error(JSON.stringify(data.error)));
      else resolve(data.result);
    });
    socket.send(JSON.stringify({id, method, params}));
  });
}
async function js(expression) {
  const response = await cdp('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
  if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  return response.result.value;
}
const until = (expression, timeout) => poll(() => js(expression), expression, timeout);
const selector = value => 'document.querySelector(' + quote(value) + ')';
async function setRasterSnap(enabled) {
  await js(`(() => {
    const label = [...document.querySelectorAll('.tablet-sketch-grid-switches label')]
      .find(option => option.textContent.trim() === 'Rasterfang');
    const input = label.querySelector('input');
    input.checked = ${enabled};
    input.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  assert.equal(await js(selector('#sketch-grid') + '.dataset.gridSnap'), String(enabled));
}
const sketch = () => js('JSON.parse(localStorage.getItem(' + quote(draftKey) + '))?.sketch');
const count = type => js('JSON.parse(localStorage.getItem(' + quote(draftKey) + '))?.sketch?.elements?.filter(e=>e.type===' + quote(type) + ').length||0');

async function tap(target) {
  const point = await js('(()=>{ const e=' + selector(target) + '; e.scrollIntoView({block:"center"}); const r=e.getBoundingClientRect(); if(!r.width||!r.height||e.disabled) throw Error("Unavailable control: "+e.id); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()');
  await cdp('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [point]});
  await cdp('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
}

async function change(target, value, event = 'change') {
  await js('(()=>{const e=' + selector(target) + '; e.value=' + quote(String(value)) + '; if(!e.value && e.tagName==="SELECT") throw Error("Missing option"); e.dispatchEvent(new Event(' + quote(event) + ',{bubbles:true}));})()');
}

function findNode(xml, {text, resourceId, className}) {
  const encode = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const node = [...xml.matchAll(/<node\s[^>]*>/g)].map(match => match[0]).find(value =>
    (text === undefined || value.includes('text="' + encode(text) + '"')) &&
    (resourceId === undefined || value.includes('resource-id="' + resourceId + '"')) &&
    (className === undefined || value.includes('class="' + className + '"')));
  const coords = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number);
  if (coords) return [Math.round((coords[0] + coords[2]) / 2), Math.round((coords[1] + coords[3]) / 2)];
}
async function nativeTap(target) {
  const center = await poll(() => {
    try {
      const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty');
      writeFileSync(join(proof, 'native-picker.xml'), xml);
      return findNode(xml, target);
    } catch {
      return null;
    }
  }, JSON.stringify(target), 25_000);
  adb('shell', 'input', 'tap', ...center.map(String));
}

function recordPreviewWorker() {
  window.penProof = {previews: [], pointerTypes: []};
  const requests = new WeakMap();
  const postMessage = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function(message, ...args) {
    if (message?.action === 'preview') {
      if (!requests.has(this)) {
        requests.set(this, new Set());
        this.addEventListener('message', ({data}) => {
          if (!requests.get(this).delete(data.id)) return;
          const result = data.result;
          if (!result) {
            window.penProof.previews.push({error: data.error});
            return;
          }
          window.penProof.previews.push({
            bounds: result.worldBounds,
            stats: JSON.parse(result.text).nodes[0].stats,
            meshes: result.meshes.map(({mesh}) => ({
              vertices: Array.from(mesh.vertices ?? mesh.verts),
              triangles: Array.from(mesh.triangles),
            })),
          });
        });
      }
      requests.get(this).add(message.id);
    }
    return postMessage.call(this, message, ...args);
  };
  document.addEventListener('pointerdown', event => {
    if (event.target.closest('#sketch-board')) window.penProof.pointerTypes.push([event.pointerType, event.isTrusted]);
  }, true);
}

async function svgTransform() {
  return js('(()=>{const board=document.querySelector("#sketch-board"); const rect=board.getBoundingClientRect(); const m=board.getScreenCTM(); return {matrix:[m.a,m.b,m.c,m.d,m.e,m.f], clip:[Math.max(0,rect.left),Math.max(0,rect.top),Math.min(innerWidth,rect.right),Math.min(innerHeight,rect.bottom)]};})()');
}

async function penStroke(points, shape, expected, {capture, screenOffset = [0, 0]} = {}) {
  const {matrix: [a, b, c, d, e, f], clip} = await svgTransform();
  const [dx, dy] = screenOffset;
  const screen = points.map(([x, y]) => ({x: a*x-c*y+e+dx, y: b*x-d*y+f+dy}));
  for (const {x, y} of screen) {
    assert.ok(x > clip[0] && x < clip[2] && y > clip[1] && y < clip[3], 'Stroke must remain visible: ' + JSON.stringify({x,y,clip}));
  }
  const sendPen = (type, point, buttons, button = 'none') =>
    cdp('Input.dispatchMouseEvent', {type, ...point, pointerType: 'pen', button, buttons, force: buttons ? 0.6 : 0});
  const downCount = await js('window.penProof.pointerTypes.length');
  await sendPen('mouseMoved', screen[0], 0);
  await sendPen('mousePressed', screen[0], 1, 'left');
  for (const point of screen.slice(1)) await sendPen('mouseMoved', point, 1);

  try {
    assert.deepEqual(await js('window.penProof.pointerTypes[' + downCount + ']'), ['pen', true]);
    if (!shape) return;
    const preview = '#sketch-board .tablet-pen-preview';
    await until(selector(preview) + '?.localName===' + quote(shape), 3_000);
    const names = shape === 'line' ? ['x1','y1','x2','y2'] : ['cx','cy','r'];
    const actual = await js(quote(names) + '.map(name=>Number(' + selector(preview) + '.getAttribute(name)))');
    for (let i = 0; i < expected.length; i++) {
      assert.ok(Math.abs(actual[i] - expected[i]) < 1e-6, 'Preview snapping: ' + JSON.stringify({expected, actual, scale: a}));
    }
    if (capture) await screenshot(capture);
    return actual;
  } finally {
    await sendPen('mouseReleased', screen.at(-1), 0, 'left');
  }
}

function lineStroke(start, end, [dx, dy] = [0.65, 0.55]) {
  return Array.from({length: 13}, (_, i) => [
    start[0] + (end[0]-start[0])*i/12 + dx,
    start[1] + (end[1]-start[1])*i/12 + dy + 0.07*Math.sin(i*1.2),
  ]);
}
function circleStroke([x, y], radius) {
  return Array.from({length: 53}, (_, i) => {
    const angle = i * Math.PI * 2 / 52;
    const r = radius + 0.2*Math.sin(5*angle);
    return [x + 0.7 + r*Math.cos(angle), y + 0.55 + r*Math.sin(angle)];
  });
}
async function screenshot(name) {
  const {data} = await cdp('Page.captureScreenshot', {format: 'png'});
  writeFileSync(join(proof, name + '.png'), Buffer.from(data, 'base64'));
}

async function zoomByWheel(deltaY) {
  const before = await svgTransform();
  const {clip} = before;
  const x = (clip[0] + clip[2]) / 2;
  const y = (clip[1] + clip[3]) / 2;
  await cdp('Input.dispatchMouseEvent', {type:'mouseWheel', x, y, deltaX:0, deltaY});
  const after = await poll(async () => {
    const current = await svgTransform();
    const ratio = current.matrix[0] / before.matrix[0];
    return (deltaY < 0 ? ratio > 1.05 : ratio < 1 / 1.05) && current;
  }, '2D zoom change');
  return [before.matrix[0], after.matrix[0]];
}

function meshVolume({vertices, triangles}) {
  let volume = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = triangles.slice(i, i+3).map(index => vertices.slice(index*3, index*3+3));
    volume += a[0]*(b[1]*c[2] - b[2]*c[1]) + a[1]*(b[2]*c[0] - b[0]*c[2]) + a[2]*(b[0]*c[1] - b[1]*c[0]);
  }
  return Math.abs(volume / 6);
}
async function verifySolid(model, expectedSize) {
  const previous = await js('window.penProof.previews.length');
  await tap('#sketch-preview');
  await until('window.penProof.previews.length>' + previous, 105_000);
  const result = await js('window.penProof.previews.at(-1)');
  assert.ok(!result.error, result.error);
  await until('!document.querySelector("#sketch-apply").disabled && !!document.querySelector("#sketch-preview-3d canvas")');
  assert.equal(result.meshes.length, 1);
  assert.ok(result.meshes[0].triangles.length > 100);
  result.bounds.size.forEach((size, i) => assert.ok(Math.abs(size - expectedSize[i]) < 0.001, JSON.stringify(result.bounds)));
  const [width, depth, height] = expectedSize;
  const holes = model.elements.filter(element => element.type === 'circle');
  const expectedVolume = height * (width*depth - holes.reduce((sum, circle) => sum + Math.PI*(Number(circle.diameter)/2)**2, 0));
  const volume = meshVolume(result.meshes[0]);
  assert.ok(Math.abs(volume - expectedVolume) < 8, JSON.stringify({volume, expectedVolume}));
  assert.equal(result.stats.solids, 1);
  assert.ok(Math.abs(result.stats.volume - expectedVolume) < 1e-6, JSON.stringify(result.stats));
  geometry.push({bounds: result.bounds, expectedVolume, occtVolume: result.stats.volume, meshVolume: volume,
    triangles: result.meshes[0].triangles.length / 3});
  return result.stats.volume;
}

async function run() {
  assert.match(device, /^emulator-\d+$/);
  assert.equal(adb('emu', 'avd', 'name').split(/\r?\n/)[0].trim(), 'FormanoPenQA', 'Use the dedicated FormanoPenQA AVD');
  assert.equal(adb('shell', 'getprop', 'sys.boot_completed'), '1');
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable');
  adb('shell', 'svc', 'wifi', 'disable');
  if (adb('shell', 'pm', 'has-feature', 'android.hardware.telephony') === 'true') {
    adb('shell', 'svc', 'data', 'disable');
  }
  assert.equal(adb('shell', 'settings', 'get', 'global', 'airplane_mode_on'), '1');
  assert.equal(adb('shell', 'settings', 'get', 'global', 'wifi_on'), '0');
  if (apk) adb('install', '-r', apk);
  adb('shell', 'am', 'force-stop', app);
  adb('shell', 'pm', 'clear', app);
  adb('shell', 'wm', 'dismiss-keyguard');
  const activity = adb('shell', 'cmd', 'package', 'resolve-activity', '--brief', app).split(/\r?\n/).at(-1);
  assert.match(activity, /^de\.formnaro\.cad\.tabletpilot\//);
  adb('shell', 'am', 'start', '-n', activity);
  const debugSocket = await poll(() => {
    const pid = adb('shell', 'sh', '-c', "'pidof " + app + " || true'");
    return pid && adb('shell', 'cat', '/proc/net/unix').match(new RegExp('@(webview_devtools_remote_' + pid + ')\\b'))?.[1];
  }, 'application WebView debug socket');
  port = adb('forward', 'tcp:0', 'localabstract:' + debugSocket);
  const page = await poll(async () => {
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
    return tabs.find(tab => tab.url.includes('appassets.androidplatform.net'));
  }, 'Android appassets WebView');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = event => {
    const data = JSON.parse(event.data);
    if (data.id) pending.get(data.id)?.(data);
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params);
  };
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await until('window.__miniReady || window.__miniError');
  assert.equal(await js('window.__miniError || null'), null);
  assert.match(adb('shell', 'dumpsys', 'connectivity'), /Active default network: none/);
  assert.equal(await js('document.documentElement.classList.contains("android")'), true);
  checks.push('Bundled WebView started in Android airplane mode with Wi-Fi and mobile data disabled');

  await js('(' + recordPreviewWorker.toString() + ')()');
  await tap('#tablet-sketch');
  await until('!!document.querySelector(".tablet-sketch-dialog[open] #sketch-board")');
  const canvasSize = await js('(()=>{const board=document.querySelector("#sketch-board");return [board.clientWidth/innerWidth,board.clientHeight/innerHeight];})()');
  assert.ok(canvasSize[0] > 0.97 && canvasSize[1] > 0.82, JSON.stringify(canvasSize));
  const covered = await js(`[...document.querySelectorAll('.tablet-sketch-floating-tools > *')]
    .filter(el => el.offsetWidth && el.dataset.sketchToolbarKey !== 'close' &&
      el.getBoundingClientRect().top < document.querySelector('.tablet-sketch-top').getBoundingClientRect().bottom)
    .map(el => el.dataset.sketchToolbarKey)`);
  assert.deepEqual(covered, [], 'Preset tools cover the sketch header or pen hint: ' + covered);
  await tap('#tablet-sketch-panel-toggle');
  await until('!document.querySelector("#tablet-sketch-panel").hidden');
  if (await js(selector('#sketch-profile-controls') + '.hidden')) {
    await tap('#sketch-profile-enable');
  }
  await until('!document.querySelector("#sketch-profile-controls").hidden');
  await poll(async () => (await sketch())?.kind === 'profile', 'saved profile sketch');
  await tap('#tablet-sketch-panel-toggle');
  await until('document.querySelector("#tablet-sketch-panel").hidden');
  checks.push('Full-screen sketch canvas with collapsible properties and visible toolbar');
  await change('#sketch-grid', 5);
  await setRasterSnap(true);
  await change('[data-sketch-dimension="height"]', 5, 'input');
  await change('#sketch-profile-role', 'outer');
  await change('#sketch-tool', 'recognize-pen');
  const corners = [[-30,-20],[30,-20],[30,20],[-30,20],[-30,-20]];
  for (let i = 0; i < 3; i++) {
    const start = corners[i];
    const end = corners[i+1];
    await penStroke(lineStroke(start, end), 'line', [start[0], -start[1], end[0], -end[1]], {capture:i === 1 ? 'line-snap-preview' : undefined});
    await poll(async () => (await count('line')) === i+1, 'accepted pen line ' + (i+1));
  }
  const outline = corners.slice(0,4).map((corner, i) => [corner, corners[i+1]]);
  const readOutline = async () => (await sketch()).elements.map(({start, end}) => [start.map(Number), end.map(Number)]);
  assert.deepEqual(await readOutline(), outline.slice(0,3));

  const [start, end] = outline[3];
  const lineZoom = [];
  const screenOffset = [3, 2];
  for (let index = 0; index < 2; index++) {
    if (index === 1) {
      await tap('#sketch-undo');
      await poll(async () => (await count('line')) === 3, 'undo first closure');
      assert.deepEqual(await readOutline(), outline.slice(0,3));
      lineZoom.push(...await zoomByWheel(-125));
    }
    await setRasterSnap(false);
    await change('#sketch-tool', 'recognize-pen');
    await penStroke(lineStroke(start, end, [0, 0]), 'line', [start[0], -start[1], end[0], -end[1]], {
      capture: 'line-closure-zoom-' + (index+1), screenOffset,
    });
    await poll(async () => (await count('line')) === 4, 'accepted pen closure at zoom ' + (index+1));
    assert.deepEqual(await readOutline(), outline);
  }
  checks.push('Recognized pen closure snapped both ends to existing CAD endpoints with grid off and a 3 × 2 CSS px stroke offset at two zooms (' + lineZoom.map(value => value.toFixed(2)).join(' → ') + ' CSS px/mm)');
  await zoomByWheel(125);

  await change('#sketch-grid', 5);
  await setRasterSnap(true);
  await change('#sketch-profile-role', 'hole');
  const centers = [[-15,0],[15,0]];
  // Use existing CAD endpoints with the grid disabled to verify geometric snapping.
  await change('#sketch-profile-shape', 'construction');
  await change('#sketch-tool', 'draw');
  await penStroke(centers);
  const guide = (await sketch()).elements.find(element => element.construction);
  assert.deepEqual([guide.start.map(Number), guide.end.map(Number)], centers);
  await setRasterSnap(false);
  await change('#sketch-tool', 'recognize-pen');
  const zoom = [];
  for (const [index, center] of centers.entries()) {
    if (index === 1) zoom.push(...await zoomByWheel(-125));
    const preview = await penStroke(circleStroke(center, 5), 'circle', [center[0], -center[1]], {capture:'hole-' + (index+1) + '-preview'});
    await poll(async () => (await count('circle')) === index+1, 'accepted circle ' + (index+1));
    const circle = (await sketch()).elements.filter(element => element.type === 'circle')[index];
    assert.deepEqual(circle.center.map(Number), center);
    assert.ok(Math.abs(Number(circle.diameter) - 2*preview[2]) < 1e-5);
    assert.ok(Math.abs(Number(circle.diameter) - 10) < 0.5);
    await change('#sketch-profile-element', circle.id);
    await change('[data-profile-field="diameter"]', 10, 'input');
  }
  const before = await sketch();
  assert.equal(before.loops.filter(loop => loop.role === 'hole').length, 2);
  assert.deepEqual(before.elements.filter(element => element.type === 'circle').map(circle => Number(circle.diameter)), [10,10]);
  checks.push('Two recognized native circle holes snapped to construction endpoints with grid off and dimensioned to 10 mm at different zooms (' + zoom.map(value => value.toFixed(2)).join(' → ') + ' CSS px/mm)');

  const expectedSize = [60,40,Number(before.dimensions.height)];
  const originalVolume = await verifySolid(before, expectedSize);
  await screenshot('native-extrusion');
  checks.push('OCCT worker produced an extruded plate whose independent triangle volume includes both holes');

  await tap('#sketch-apply');
  const input = {resourceId: 'android:id/title', className: 'android.widget.EditText'};
  await poll(() => findNode(adb('exec-out', 'uiautomator', 'dump', '/dev/tty'), {
    resourceId: 'com.google.android.documentsui:id/breadcrumb_text', text: 'Documents',
  }), 'Documents as the initial save folder');
  await nativeTap(input);
  adb('shell', 'input', 'keycombination', '113', '29');
  adb('shell', 'input', 'text', projectName + '.ocad');
  await nativeTap({resourceId: 'android:id/button1'});
  await until('document.querySelector(".tablet-sketch-header [role=status]")?.textContent.includes("gespeichert")');
  const savedProject = join(proof, 'Zweilochplatte.ocad');
  adb('pull', '/sdcard/Documents/' + projectName + '.ocad', savedProject);
  const savedBody = JSON.parse(readFileSync(savedProject, 'utf8')).nodes[0];
  assert.equal(savedBody.source, 'native');
  assert.equal(savedBody.brep.format, 'OpenCascade-BRep');
  assert.equal(savedBody.stats.volume, originalVolume);
  await tap('#sketch-cancel');
  await until('!document.querySelector(".tablet-sketch-dialog[open]")');
  await js('localStorage.removeItem(' + quote(draftKey) + ')');
  await tap('#tablet-sketch');
  await until('!!document.querySelector(".tablet-sketch-dialog[open] #sketch-board")');
  const activeBoard = selector('.tablet-sketch-dialog[open] #sketch-board');
  await js('window.penProof.boardBeforeImport=' + activeBoard + ';true');
  await tap('#tablet-sketch-panel-toggle');
  await until('!document.querySelector("#tablet-sketch-panel").hidden');
  await tap('.tablet-sketch-header button');
  await nativeTap({text:projectName + '.ocad'});
  await until('!!' + activeBoard + ' && ' + activeBoard + '!==window.penProof.boardBeforeImport');
  const editableElements = savedBody.recipe.sketch.elements;
  const ids = editableElements.map(element => element.id);
  const readIds = 'Array.from(document.querySelectorAll(".tablet-sketch-dialog[open] #sketch-profile-element option"), o=>o.value)';
  await until('JSON.stringify(' + readIds + ')===' + quote(JSON.stringify(ids)));
  assert.deepEqual(savedBody.recipe.sketch.loops, before.loops);
  for (const hole of editableElements.filter(element => element.type === 'circle')) {
    await change('#sketch-profile-element', hole.id);
    assert.equal(await js(selector('[data-profile-field="diameter"]') + '.value'), '10');
  }
  checks.push('Native Android document picker saved and reopened the editable OCAD');

  const firstHole = before.elements.find(element => element.type === 'circle');
  const [centerX, centerY] = firstHole.center.map(String);
  await change('#sketch-profile-element', firstHole.id);
  const selectedHole = await js('(()=>{ const dialog=document.querySelector(".tablet-sketch-dialog[open]");'
    + 'const id=dialog.querySelector("#sketch-profile-element").value;'
    + 'const x=dialog.querySelector("[data-profile-field=center0]")?.value;'
    + 'const y=dialog.querySelector("[data-profile-field=center1]")?.value;'
    + 'const field=dialog.querySelector("[data-profile-field=diameter]");'
    + 'if(id===' + quote(firstHole.id) + ' && x===' + quote(centerX)
    + ' && y===' + quote(centerY) + ' && field?.value==="10"){'
    + 'field.value="14";field.dispatchEvent(new Event("input",{bubbles:true}));return {id,x,y,edited:true};}'
    + 'return {id,x,y,diameter:field?.value}; })()');
  assert.deepEqual(selectedHole, {id:firstHole.id, x:centerX, y:centerY, edited:true});
  await poll(async () => (await sketch()).elements.find(element => element.id === firstHole.id)?.diameter === '14',
    'updated diameter of the selected hole', 5_000);
  const edited = await sketch();
  const expectedElements = structuredClone(editableElements);
  expectedElements.find(element => element.id === firstHole.id).diameter = '14';
  assert.deepEqual(edited.elements, expectedElements);
  assert.deepEqual(edited.loops, before.loops);
  const editedVolume = await verifySolid(edited, expectedSize);
  const expectedDelta = Math.PI * (7**2 - (Number(firstHole.diameter)/2)**2) * expectedSize[2];
  assert.ok(Math.abs(originalVolume - editedVolume - expectedDelta) < 1e-6);
  await screenshot('edited-native-extrusion');
  checks.push('Edited one diameter and confirmed the OCCT mesh volume decreased by the expected amount');

  const readMiniProject = () => {
    try {
      return JSON.parse(adb('shell', 'run-as', app, 'cat', 'files/autosave.fmini'));
    } catch {
      return null;
    }
  };
  async function returnToWorkplane() {
    await tap('#tablet-sketch-to-3d');
    await until('!document.querySelector("dialog[open]") && document.querySelector("#object-count")?.textContent !== "0"', 105_000);
    assert.equal(await js('document.documentElement.classList.contains("hide-shapes")'), false);
    assert.match(adb('shell', 'dumpsys', 'activity', 'activities'), /topResumedActivity=.*de\.formnaro\.cad\.tabletpilot/);
  }
  async function reopenSketch() {
    await js(selector('#tablet-sketch') + '.click()');
    await until('!!' + activeBoard);
  }
  await returnToWorkplane();
  const first = await poll(() => {
    const value = readMiniProject();
    return value?.nodes.length === 1 && value.nodes[0];
  }, 'transferred body on the main workplane');
  assert.equal(first.type, 'import');
  assert.ok(first.solid && first.mesh);
  assert.ok(first.size.every((size, axis) => Math.abs(size - expectedSize[axis]) < 0.001));
  const volume = meshVolume({vertices: first.mesh.verts, triangles: first.mesh.triangles}) *
    first.size.reduce((value, size) => value * size, 1);
  assert.ok(Math.abs(volume - editedVolume) < 8, JSON.stringify({volume, editedVolume}));
  checks.push('Sketch transfer opened Mini’s main shapes workplane with the solid and no Android document picker');

  await reopenSketch();
  assert.equal(await js(selector('#sketch-apply') + '.disabled'), true);
  await returnToWorkplane();
  assert.deepEqual(readMiniProject().nodes, [first]);
  checks.push('Repeating transfer for the same shape selected the existing copy');

  await reopenSketch();
  await change('[data-sketch-dimension="height"]', 6, 'input');
  assert.equal(await js(selector('#sketch-apply') + '.disabled'), true);
  await returnToWorkplane();
  const bodies = await poll(() => {
    const value = readMiniProject();
    return value?.nodes.length === 2 && value.nodes;
  }, 'a distinct body next to the first');
  assert.deepEqual(bodies[0], first);
  assert.equal(bodies[1].size[2], 6);
  assert.ok(bodies[1].pos[0] - bodies[1].size[0] / 2 > first.pos[0] + first.size[0] / 2);
  checks.push('A different sketch landed beside the first body with no separate preview');

  assert.deepEqual(errors, []);
}

mkdirSync(proof, {recursive: true});
try {
  await run();
  console.log(JSON.stringify({ok:true, proof, checks, geometry}));
  writeFileSync(join(proof,'result.json'), JSON.stringify({ok:true, device, checks, geometry}, null, 2));
} catch (error) {
  const diagnostics = socket?.readyState === WebSocket.OPEN ? await js('({view:document.querySelector("#sketch-board")?.getAttribute("viewBox"), message:document.querySelector("#sketch-message")?.textContent, project:localStorage.getItem(' + quote(draftKey) + ')})').catch(() => null) : null;
  if (socket?.readyState === WebSocket.OPEN) await screenshot('failure').catch(() => {});
  writeFileSync(join(proof,'result.json'), JSON.stringify({ok:false, device, checks, geometry, error:error.stack, errors, diagnostics}, null, 2));
  throw error;
} finally {
  socket?.close();
  if (port) adb('forward', '--remove', 'tcp:' + port);
}

