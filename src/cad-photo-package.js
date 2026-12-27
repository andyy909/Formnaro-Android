import { encodeFnpackProject, createFnpackResolver, materializedFnpackProject } from './cad-fnpack-data.js';
import { geometryRefs } from './cad-geometry-ref.js';
import { parseCadProject } from './cad-project.js';
import { cadGeometryDigest } from './cad-geometry-digest.js';

const magic = 'FNPACK\r\n',
  encoder = new TextEncoder(),
  decoder = new TextDecoder('utf-8', { fatal: true });
const digest = (text) => Uint8Array.from(cadGeometryDigest(text).match(/../g), (hex) => parseInt(hex, 16));
const check = (ok) => {
  if (!ok) throw Error('Das Foto-FNPACK ist unvollständig oder ungültig.');
};
export function photoPackage(project) {
  const { project: catalog, blocks } = encodeFnpackProject(project),
    refs = geometryRefs(catalog);
  let offset = 0;
  const table = blocks.map(({ sha256, bytes }) => {
    const row = { sha256, kind: refs.get(sha256).kind, bytes: bytes.length, offset };
    offset += bytes.length;
    return row;
  });
  const text = JSON.stringify({ format: 'FormnaroPackage', version: 1, project: catalog, blocks: table });
  const index = encoder.encode(text);
  check(index.length <= 16 * 1024 * 1024 && 64 + index.length + offset <= 64 * 1024 * 1024);
  const data = new Uint8Array(64 + index.length + offset),
    view = new DataView(data.buffer);
  data.set(encoder.encode(magic));
  view.setUint32(8, 1, true);
  view.setUint32(12, index.length, true);
  data.set(digest(text), 16);
  data.set(index, 64);
  blocks.forEach(({ bytes }, i) => data.set(bytes, 64 + index.length + table[i].offset));
  return data;
}
export function photoOfferText(bytes) {
  if (bytes.length > 6 * 1024 * 1024 - 2048)
    throw Error('Teil für die Live-Übertragung zu groß. Als FNPACK speichern.');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return 'FNPACK1.' + btoa(binary);
}
// The direct handoff accepts exactly one native sketch and one verified BRep block.
export async function receivePhotoPart(text, id) {
  check(text.startsWith('FNPACK1.') && text.length <= 8 * 1024 * 1024);
  const bytes = Uint8Array.from(atob(text.slice(8)), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  check(
    bytes.length > 64 &&
      decoder.decode(bytes.subarray(0, 8)) === magic &&
      view.getUint32(8, true) === 1 &&
      bytes.subarray(48, 64).every((x) => !x),
  );
  const start = 64 + view.getUint32(12, true);
  check(start < bytes.length);
  const raw = decoder.decode(bytes.subarray(64, start));
  check(digest(raw).every((x, i) => x === bytes[16 + i]));
  const index = JSON.parse(raw);
  check(
    index?.format === 'FormnaroPackage' &&
      index.version === 1 &&
      Array.isArray(index.blocks) &&
      index.blocks.length === 1,
  );
  const project = parseCadProject(index.project),
    node = project.nodes[0],
    block = index.blocks[0];
  check(
    project.nodes.length === 1 &&
      node.id === id &&
      node.kind === 'cad' &&
      node.source === 'native' &&
      node.solid &&
      !node.hidden &&
      !node.suppressed &&
      !node.children &&
      node.recipe?.type === 'sketch' &&
      node.partPhoto &&
      block?.kind === 'brep' &&
      block.offset === 0 &&
      block.bytes === bytes.length - start &&
      block.sha256 === node.brep.sha256 &&
      block.bytes === node.brep.bytes &&
      geometryRefs(project).size === 1,
  );
  const resolver = createFnpackResolver({
    readBlock: (hash) => {
      check(hash === block.sha256);
      return bytes.slice(start);
    },
  });
  const hydrated = materializedFnpackProject(await resolver.hydrate(project));
  return hydrated.nodes[0];
}
