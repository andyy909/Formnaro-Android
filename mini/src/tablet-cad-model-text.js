import {cadProjectSnapshot, parseCadProject} from '../../src/cad-project.js';

// Hydrated FNPACK data can be much larger than its package. The OCAD file
// limits remain at the file boundary; this limit governs the local CAD worker.
export const tabletWorkingProjectBytes = 96 * 1024 * 1024;
const encoder = new TextEncoder();

function bounded(text) {
  if (text.length > tabletWorkingProjectBytes || encoder.encode(text).length > tabletWorkingProjectBytes)
    throw Error('Die Geometrie passt nicht in den 96-MiB-Arbeitsstand dieses Tablets.');
  return text;
}

export const parseTabletCadModel = text => parseCadProject(JSON.parse(bounded(text)));
export const serializeTabletCadModel = project => bounded(JSON.stringify(cadProjectSnapshot(project)));
