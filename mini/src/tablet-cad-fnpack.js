import {createFnpackResolver,encodeFnpackProject,materializedFnpackProject} from '../../src/cad-fnpack-data.js';
import {geometryRefs,isGeometryRef} from '../../src/cad-geometry-ref.js';
import {
  CAD_PROJECT_FORMAT,DRAWING_BALLOON_PROJECT_VERSION,isSupportedCadProjectVersion,
  PACKAGE_PROJECT_VERSION,parseCadProject,
} from '../../src/cad-project.js';
import {defaultLayout, validateLayout} from '../../src/layout-preferences.js';
import {parseTabletCadModel, serializeTabletCadModel, tabletWorkingProjectBytes} from './tablet-cad-model-text.js';
import {cadGeometryDigest} from '../../src/cad-geometry-digest.js';

const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8',{fatal:true});
const magic = encoder.encode('FNPACK\r\n');
const chunk = 256 * 1024, headerLength = 64, maxIndex = 16 * 1024 * 1024;
const maxPackage = 64 * 1024 * 1024;
export {tabletWorkingProjectBytes};

const ask = (condition,message) => { if (!condition) throw Error(message); };
function ready(result) {
  if (!result.ok) throw Error(result.error || 'Geometriepaket-Dateizugriff fehlgeschlagen.');
  return result;
}
function digestBytes(text) {
  const digest = cadGeometryDigest(text);
  return Uint8Array.from({length:32}, (_,i)=>Number.parseInt(digest.slice(i*2,i*2+2),16));
}
const sameBytes = (a,b) => a.length === b.length && a.every((value,i)=>value === b[i]);

async function readRange(bridge,id,offset,size) {
  const buffer = new Uint8Array(size);
  for (let copied = 0; copied < size;) {
    const length = Math.min(size-copied,chunk);
    const bytes = await bridge.fnpackRead(id,offset+copied,length);
    ask(bytes.length === length,'Das Geometriepaket ist unvollständig.');
    buffer.set(bytes,copied);
    copied += length;
  }
  return buffer;
}

function boundInlineGeometry(value) {
  let size = 0;
  function add(node) {
    if (size > tabletWorkingProjectBytes) throw Error('Die Geometrie passt nicht in den 96-MiB-Arbeitsstand dieses Tablets.');
    if (isGeometryRef(node)) size += node.bytes;
    else if (node?.format === 'OpenCascade-BRep' || Array.isArray(node?.verts) && Array.isArray(node?.triangles))
      throw Error('Geometriedaten gehören in die Blöcke des Geometriepakets.');
    else if (node && typeof node === 'object') Object.values(node).forEach(add);
  }
  add(value);
  ask(size <= tabletWorkingProjectBytes,'Die Geometrie passt nicht in den 96-MiB-Arbeitsstand dieses Tablets.');
}

function checkedIndex(raw, blockSize) {
  const index = JSON.parse(raw);
  ask(index && Object.keys(index).sort().join(',') === 'blocks,format,project,version' &&
    index.format === 'FormnaroPackage' && index.version === 1 && index.project?.format === CAD_PROJECT_FORMAT &&
    Array.isArray(index.blocks) && index.blocks.length<=20000,'Nicht unterstützter Geometriepaket-Index.');
  const version = index.project.version;
  const supported = isSupportedCadProjectVersion(version);
  if (!supported && Number.isSafeInteger(version) && version > DRAWING_BALLOON_PROJECT_VERSION)
    throw Error('Projektformat ' + version + ' im Geometriepaket wird auf diesem Tablet noch nicht unterstützt.');
  ask(supported && version>=PACKAGE_PROJECT_VERSION,'Nicht unterstützter Geometriepaket-Index.');
  const workspace = index.project.workspace;
  if (workspace && typeof workspace === 'object' && !Array.isArray(workspace)) {
    // A newer Windows toolbar layout does not describe the Android surface.
    try { validateLayout(workspace.layout); }
    catch { workspace.layout = defaultLayout(); }
  }
  const project = parseCadProject(index.project);
  const refs = geometryRefs(project), blocks = new Map();
  let next = 0;
  for (const block of index.blocks) {
    const ref = refs.get(block?.sha256);
    ask(ref && Object.keys(block).sort().join(',') === 'bytes,kind,offset,sha256' &&
      !blocks.has(block.sha256) && block.offset===next && block.bytes===ref.bytes && block.kind===ref.kind,
      'Geometrieblock passt nicht zum Paketkatalog.');
    next += block.bytes;
    blocks.set(block.sha256,block);
  }
  ask(next===blockSize && blocks.size===refs.size,'Geometriepaket ist unvollständig oder hat überlappende Bereiche.');
  boundInlineGeometry(project);
  return {project,blocks};
}

export async function openTabletFnpack(bridge,{sourceId,size,name,recentId}) {
  try {
    ask(Number.isSafeInteger(size) && size>headerLength && size<=maxPackage,'Ungültige Geometriepaketgröße.');
    const header = await readRange(bridge,sourceId,0,headerLength);
    const view = new DataView(header.buffer);
    const indexLength = view.getUint32(12,true);
    ask(sameBytes(header.subarray(0,8),magic)&&view.getUint32(8,true)===1&&header.subarray(48).every(b=>b===0)&&
      indexLength>0&&indexLength<=maxIndex&&headerLength+indexLength<=size,'Ungültiger Kopf des Geometriepakets.');
    const text = decoder.decode(await readRange(bridge,sourceId,headerLength,indexLength));
    ask(sameBytes(digestBytes(text),header.subarray(16,48)),'Prüfsumme des Geometriepaket-Index stimmt nicht.');
    const base = headerLength+indexLength;
    const {project,blocks} = checkedIndex(text,size-base);
    const resolver = createFnpackResolver({readBlock:hash=>{
      const block = blocks.get(hash);
      ask(block,'Angeforderter Geometrieblock fehlt im Paket.');
      return readRange(bridge,sourceId,base+block.offset,block.bytes);
    }});
    const hydrated = materializedFnpackProject(await resolver.hydrate(project));
    return {name,text:serializeTabletCadModel(hydrated),project:hydrated,...(recentId ? {recentId} : {})};
  } finally {
    await bridge.fnpackRelease(sourceId);
  }
}

export async function saveTabletFnpack(bridge,name,text,store = sourceId => bridge.saveCadFnpack(name,sourceId),onResult) {
  ask(encoder.encode(text).length<=tabletWorkingProjectBytes,'Die Geometrie passt nicht in den 96-MiB-Arbeitsstand dieses Tablets.');
  const {project,blocks} = encodeFnpackProject(parseTabletCadModel(text));
  const refs = geometryRefs(project);
  let offset = 0;
  const table = blocks.map(({sha256,bytes})=>{
    const info = {sha256,kind:refs.get(sha256).kind,bytes:bytes.length,offset};
    offset += bytes.length;
    return info;
  });
  const indexText = JSON.stringify({format:'FormnaroPackage',version:1,project,blocks:table});
  const index = encoder.encode(indexText);
  ask(index.length<=maxIndex&&headerLength+index.length+offset<=maxPackage,'Das Geometriepaket ist zu groß.');
  const header = new Uint8Array(headerLength);
  header.set(magic);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(8,1,true);
  headerView.setUint32(12,index.length,true);
  header.set(digestBytes(indexText),16);
  const {sourceId} = ready(await bridge.fnpackBegin());
  try {
    let position = 0;
    for (const buffer of [header,index,...blocks.map(block=>block.bytes)]) {
      for (let at = 0; at < buffer.length; at += chunk) {
        const bytes = buffer.subarray(at,at+chunk);
        ready(await bridge.fnpackAppend(sourceId,position,bytes));
        position += bytes.length;
      }
    }
    const result = await store(sourceId);
    if (result.error) throw Error(result.error);
    if (result.ok) onResult?.(result);
    return result.ok;
  } finally {
    await bridge.fnpackRelease(sourceId);
  }
}
