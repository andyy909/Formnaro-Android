import { CAD_PROJECT_FORMAT, INSPECTION_PROJECT_VERSION, isSupportedCadProjectVersion, parseCadProject } from '../../src/cad-project.js';
const inlineLimit = 8 * 1024 * 1024;

export function createTabletCadProjectFiles({ bridge }) {
  let current = null;

  function readFile({ name, text, project: hydrated, recentId }) {
    if (hydrated) return {name, text, project:hydrated, version:hydrated.version, ...(recentId ? {recentId} : {})};
    const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
    const isFutureVersion = parsed?.format === CAD_PROJECT_FORMAT
      && Number.isSafeInteger(parsed.version)
      && parsed.version > INSPECTION_PROJECT_VERSION
      && !isSupportedCadProjectVersion(parsed.version)
      && Array.isArray(parsed.nodes);
    const project = isFutureVersion ? null : parseCadProject(parsed);
    return { name: name || 'Formnaro-Projekt.ocad', version: parsed.version, project, text, ...(recentId ? {recentId} : {}) };
  }

  return {
    get current() {
      return current;
    },

    async open(selected) {
      const result = selected ?? await bridge.openCadProject();
      if (result.error) throw Error(result.error);
      if (!result.ok) return null;

      if (result.format === 'fnpack') {
        const {openTabletFnpack} = await import('./tablet-cad-fnpack.js');
        current = readFile(await openTabletFnpack(bridge,result));
      } else current = readFile(result);
      return current;
    },

    async recover() {
      if (!bridge.cadRecovery) return null;
      const result = await bridge.cadRecovery();
      if (!result.ok) throw Error(result.error || 'CAD-Wiederherstellung fehlgeschlagen.');
      if (!result.checkpoint) return null;
      if (result.checkpoint.format === 'fnpack') {
        const {openTabletFnpack} = await import('./tablet-cad-fnpack.js');
        current = readFile(await openTabletFnpack(bridge,result.checkpoint));
      } else current = readFile(result.checkpoint);
      return {file: current, saved: result.checkpoint.saved === true};
    },

    async checkpoint(value) {
      if (!bridge.cadCheckpoint) return;
      if (bridge.cadCheckpointFnpack && new TextEncoder().encode(value.text).length > inlineLimit) {
        const {saveTabletFnpack} = await import('./tablet-cad-fnpack.js');
        const ok = await saveTabletFnpack(bridge, value.name, value.text, sourceId =>
          bridge.cadCheckpointFnpack({name:value.name, saved:value.saved, sourceId}));
        if (!ok) throw Error('CAD-Wiederherstellungsstand konnte nicht gesichert werden.');
        return;
      }
      const result = await bridge.cadCheckpoint(value);
      if (!result.ok) throw Error(result.error || 'CAD-Wiederherstellungsstand konnte nicht gesichert werden.');
    },

    async saveCopy(file = current, { onRecent } = {}) {
      if (!file) return false;
      const { name, text } = file;
      if (/\.fnpack$/i.test(name) || new TextEncoder().encode(text).length > inlineLimit) {
        const {saveTabletFnpack} = await import('./tablet-cad-fnpack.js');
        return saveTabletFnpack(bridge,name,text,undefined,result => {
          if (result?.recentId) onRecent?.(result.recentId);
        });
      }
      const result = await bridge.saveCadProject(name, text);
      if (result.error) throw Error(result.error);
      if (result.ok && result.recentId) onRecent?.(result.recentId);
      return result.ok;
    },
  };
}
