import * as THREE from 'three';
import { mountCadDrillConversionEditor } from './cad-drill-conversion-ui.js';
import { multiplyCadMatrices } from './cad-affine.js';
import { cadProjectParameterProblems } from './cad-project-parameters-data.js';
import { cadSelectionContext } from './cad-interface-state.js';
import { cadDrillSourceProblems, cadEditableDrillFeatures } from './cad-drill-source-data.js';
import { mountCadPatternConsumerEditor } from './cad-pattern-consumers-ui.js';
import { buildCadDependencyGraph, cadDependencyAffected, cadDependencyNodeId } from './cad-dependency-graph.js';
import { cadDrillSourceBranch } from './cad-drill-source-branch.js';
const number = (input) => {
  const v = Number(input.value.trim().replace(',', '.'));
  if (!input.value.trim() || !Number.isFinite(v)) throw Error('Endliche Zahl eingeben.');
  return v;
};
const parameterValue = (value) => {
  const text = value.trim(),
    numeric = text.replace(',', '.');
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(numeric) && Number.isFinite(Number(numeric))
    ? Number(numeric)
    : text;
};
const labels = {
  vertex: 'Eckpunkt',
  'edge-midpoint': 'Kantenmitte',
  'circle-center': 'Kreismitte',
  'face-centroid': 'Flächenschwerpunkt',
  'face-point': 'Freier Flächenpunkt',
};
export function createCadReferenceToolsUI({
  controller,
  view,
  getSelection,
  getScene,
  select,
  safe,
  toast,
  storage,
  prepare = () => {},
}) {
  const host = view.canvas.parentElement,
    panel = document.createElement('section'),
    overlay = document.createElement('div');
  panel.className = 'edge-tool-panel';
  panel.id = 'cad-reference-panel';
  panel.hidden = true;
  overlay.className = 'cad-reference-markers';
  host.append(panel, overlay);
  let active = null,
    generation = 0,
    drawSignature = '';
  const markerNodes = new Map();
  const run = (fn) => safe(fn),
    item = (id) => getScene()?.objects?.find((v) => v.id === id && !v.target.path.length),
    root = () => {
      const s = getSelection(),
        n = s.length === 1 && !s[0].path.length ? item(s[0].rootId) : null;
      if (!n || n.kind !== 'cad' || n.hidden || n.locked)
        throw Error('Ein sichtbares entsperrtes fertiges CAD-Teil auswählen.');
      return n;
    },
    q = (selector) => panel.querySelector(selector);
  function discard() {
    if (active?.computing || active?.loading) {
      controller.cancel();
      active.computing = false;
      active.loading = false;
    }
    if (active?.preview) controller.discard(active.preview.previewId);
    if (active) {
      active.preview = null;
      active.version++;
    }
    view.clearPreview();
    drawSignature = '';
  }
  function close() {
    const had = !!active;
    generation++;
    active?.consumerEditor?.dispose();
    active?.conversionUI?.close();
    discard();
    if (active?.kind === 'rebindDrills') view.clearSource();
    active = null;
    panel.hidden = true;
    overlay.replaceChildren();
    markerNodes.clear();
    view.setInteraction(null);
    return had;
  }
  function valid() {
    const s = active;
    if (!s || s.revision !== controller.revision()) throw Error('Modell oder Bezugspunktwahl wurde geändert.');
    return s;
  }
  function fieldsChanged() {
    discard();
    q('[data-ref-apply]').disabled = true;
    q('[data-ref-preview]').disabled = !(
      (active?.source && active?.target) ||
      (active?.kind === 'drill' &&
        active?.target &&
        (!q('[data-drill-to-face]')?.checked || active.stopTarget) &&
        (active.conversionUI?.ready() ?? true))
    );
  }
  function selectionChanged() {
    if (active && !active.collecting) {
      const s = getSelection();
      if (
        s.length !== 1 ||
        s[0].rootId !== active.id ||
        JSON.stringify(s[0].path) !== JSON.stringify(active.selectionPath ?? [])
      )
        close();
    }
  }
  function revisionChanged() {
    if (active && active.revision !== controller.revision()) close();
  }
  function canPick(point, event) {
    const projected = view.projectPoint(point),
      at = { clientX: projected.x, clientY: projected.y },
      hit = view.visualHit(at);
    if (!hit) return true;
    const ray = view.cadRay(at),
      distance = new THREE.Vector3(...point)
        .sub(new THREE.Vector3(...ray.origin))
        .dot(new THREE.Vector3(...ray.direction).normalize());
    return hit.distance >= distance - Math.max(1e-4, Math.abs(distance) * 1e-6);
  }
  function clearMarkers() {
    overlay.replaceChildren();
    markerNodes.clear();
    drawSignature = '';
  }
  async function showTargets(id) {
    const s = valid(),
      version = ++s.targetVersion,
      token = generation;
    s.pointRoot = id;
    s.points = [];
    s.loading = true;
    s.loadingVersion = version;
    clearMarkers();
    try {
      const data = await controller.query('referencePoints', { nodeId: id });
      if (active !== s || generation !== token || s.targetVersion !== version) return;
      s.points = data.points;
      draw();
    } catch (error) {
      if (active !== s || generation !== token || s.targetVersion !== version) return;
      if (active === s && error.code === 'CAD_REFERENCE_LIMIT') {
        q('[data-ref-status]').textContent = 'Viele Bezugspunkte: freien Flächenpunkt anklicken.';
        return;
      }
      throw error;
    } finally {
      if (active === s && s.loadingVersion === version) s.loading = false;
    }
  }
  function draw() {
    const s = active;
    if (!s || s.preview || !s.points?.length) {
      overlay.replaceChildren();
      markerNodes.clear();
      return;
    }
    const camera = view.camera(),
      rect = view.canvas.getBoundingClientRect();
    camera.updateMatrixWorld(true);
    const signature = JSON.stringify([
      s.pointRoot,
      s.stage,
      s.targetVersion,
      camera.matrixWorld.elements.map((v) => +v.toFixed(8)),
      camera.projectionMatrix.elements,
      rect.width,
      rect.height,
      q('[data-ref-filter]')?.value,
    ]);
    if (signature === drawSignature) return;
    drawSignature = signature;
    const filter = q('[data-ref-filter]')?.value ?? 'all',
      projected = s.points
        .filter((point) => filter === 'all' || point.kind === filter)
        .map((point) => ({ point, screen: view.projectPoint(point.point) }))
        .filter(
          (v) =>
            v.screen.z >= -1 &&
            v.screen.z <= 1 &&
            v.screen.x >= rect.left &&
            v.screen.x <= rect.right &&
            v.screen.y >= rect.top &&
            v.screen.y <= rect.bottom,
        );
    // Keep a bounded overlay. The complete point list remains available by ID;
    // free native surface picking is always available for dense imported bodies.
    const visible = projected.slice(0, 256),
      keep = new Set(visible.map((v) => v.point.id));
    for (const [id, button] of markerNodes)
      if (!keep.has(id)) {
        button.remove();
        markerNodes.delete(id);
      }
    for (const { point, screen } of visible) {
      let button = markerNodes.get(point.id);
      if (button) {
        Object.assign(button.style, { left: screen.x - rect.left + 'px', top: screen.y - rect.top + 'px' });
        continue;
      }
      button = document.createElement('button');
      markerNodes.set(point.id, button);
      button.className = 'cad-reference-marker';
      button.dataset.kind = point.kind;
      button.dataset.pointId = point.id;
      button.title = labels[point.kind];
      button.setAttribute('aria-label', button.title);
      button.textContent =
        point.kind === 'circle-center'
          ? '⊙'
          : point.kind === 'face-centroid'
            ? '◇'
            : point.kind === 'edge-midpoint'
              ? '□'
              : '·';
      Object.assign(button.style, { left: screen.x - rect.left + 'px', top: screen.y - rect.top + 'px' });
      button.onclick = (event) =>
        run(async () => {
          event.stopPropagation();
          const state = valid();
          if (state.preview || !canPick(point.point, event)) {
            toast('Verdeckter Bezugspunkt. Ansicht ändern.');
            return;
          }
          const reference = {
            token: point.id,
            ...(point.faceIndex
              ? { faceIndex: point.faceIndex }
              : {
                  ray: view.cadRay({
                    clientX: view.projectPoint(point.point).x,
                    clientY: view.projectPoint(point.point).y,
                  }),
                }),
          };
          return choose(s.pointRoot, reference, labels[point.kind]);
        });
      overlay.append(button);
    }
  }
  async function choose(id, reference, label) {
    const s = valid();
    s.targetVersion++;
    s.loading = false;
    if (s.kind === 'drill' && s.stage === 'stop') {
      if (id !== s.id) throw Error('Zielfläche am ausgewählten Teil wählen.');
      s.stopTarget = { id, reference };
      s.stage = 'target';
      s.points = [];
      clearMarkers();
      q('[data-ref-status]').textContent = 'Zielfläche gewählt: ' + label + '. Vorschau berechnen.';
      fieldsChanged();
      return;
    }
    if (s.kind === 'place' && s.stage === 'source') {
      if (id !== s.id) throw Error('Eigenen Bezugspunkt am ausgewählten Teil wählen.');
      s.source = { id, reference };
      s.stage = 'target';
      s.points = [];
      clearMarkers();
      q('[data-ref-status]').textContent =
        'Zielteil anklicken, dann seinen Bezugspunkt wählen. Die Drehung bleibt erhalten.';
      q('[data-ref-plane]').hidden = false;
      return;
    }
    if (s.kind === 'place' && id === s.id)
      throw Error('Zielbezug an einem anderen Teil oder auf der Arbeitsebene wählen.');
    s.target = { id, reference };
    s.points = [];
    clearMarkers();
    q('[data-ref-status]').textContent = 'Gewählt: ' + label + '. Versätze einstellen und Vorschau berechnen.';
    fieldsChanged();
  }
  function interaction() {
    view.setInteraction((ray, event, hit) =>
      run(async () => {
        const s = valid();
        if (s.preview || s.computing) return;
        const id = hit?.object.userData.rootId,
          n = id ? item(id) : null;
        if (!n || n.kind !== 'cad' || n.hidden) {
          toast('Sichtbare native CAD-Fläche wählen.');
          return;
        }
        if ((s.kind === 'drill' || s.stage === 'source') && id !== s.id) {
          toast('Eigenen Bezug am ausgewählten Teil wählen.');
          return;
        }
        if (s.kind === 'place' && s.stage === 'target' && id === s.id) {
          toast('Ein anderes Zielteil wählen.');
          return;
        }
        if (s.pointRoot !== id) {
          await showTargets(id);
          q('[data-ref-status]').textContent = 'Bezugspunktmarkierung oder freien Flächenpunkt anklicken.';
          return;
        }
        return choose(id, { ray }, 'Freier Flächenpunkt');
      }),
    );
  }
  const offsets = () => [0, 1, 2].map((i) => number(q('[data-ref-offset="' + i + '"]'))),
    offsetHTML = () =>
      '<div class="input-row">' +
      ['U', 'V', 'N']
        .map((a, i) => '<label>' + a + ' (mm)<input data-ref-offset="' + i + '" inputmode="decimal" value="0"></label>')
        .join('') +
      '</div>';
  function open(kind) {
    prepare();
    close();
    const selection = getSelection(),
      initialPath = kind === 'drill' && selection.length === 1 ? [...selection[0].path] : [],
      n = initialPath.length ? item(selection[0].rootId) : root();
    if (!n || n.kind !== 'cad' || n.hidden || n.locked || (kind === 'drill' && !n.solid))
      throw Error('Ein sichtbares positives entsperrtes CAD-Teil für die Bohrung auswählen.');
    active = {
      kind,
      id: n.id,
      selectionPath: initialPath,
      revision: controller.revision(),
      stage: kind === 'place' ? 'source' : 'target',
      version: 0,
      targetVersion: 0,
      points: [],
      source: null,
      target: null,
      preview: null,
    };
    panel.hidden = false;
    panel.innerHTML =
      '<div class="section-title">' +
      (kind === 'place' ? 'An Bezugspunkt platzieren' : 'Bohrung erstellen') +
      '</div><p id="cad-ref-status" data-ref-status role="status">Eigenen Bezugspunkt oder freien Flächenpunkt wählen.</p><label class="dialog-label">Fangziele<select id="cad-ref-filter" data-ref-filter><option value="all">Alle</option><option value="vertex">Eckpunkte</option><option value="edge-midpoint">Kantenmitten</option><option value="circle-center">Kreismitten</option><option value="face-centroid">Flächenschwerpunkte</option></select></label>' +
      offsetHTML() +
      (kind === 'place'
        ? '<button data-ref-plane hidden>Arbeitsebenenursprung als Ziel</button>'
        : '<label class="dialog-label">Bohrung<select id="cad-drill-kind" data-drill-kind><option value="plain">Normale Bohrung</option><option value="countersink">Kegelige Senkung</option><option value="counterbore">Schraubenkopfaufnahme</option></select></label><label class="dialog-label">Bohrung Ø (mm)<input id="cad-drill-diameter" data-drill-diameter value="4" inputmode="decimal"></label><label class="check-line"><input id="cad-drill-through" data-drill-through type="checkbox" checked> Durchgehend</label><label class="check-line"><input data-drill-associative type="checkbox"> Mitwachsend (Quader, runder Zylinder oder geeignetes STEP)</label><label class="check-line"><input data-drill-convert type="checkbox"> Alte Bohrgruppe überführen: Maße, Spiel und Endbedingung hier ausdrücklich bestätigen</label><p class="small-note">Zur Überführung einen freien Punkt auf der ursprünglichen Eintrittsfläche wählen und U/V bis zur Bohrmitte einstellen. Nur geometrisch übereinstimmende Bohrdaten werden angenommen.</p><label class="check-line"><input data-drill-to-face type="checkbox"> Bis Fläche (gegenüberliegende Quader- oder Zylinderstirnfläche)</label><button data-drill-stop-select hidden>Zielfläche auswählen</button><label class="dialog-label">Tiefe (mm)<input id="cad-drill-depth" data-drill-depth value="10" inputmode="decimal"></label><label class="dialog-label">Kopf / Senkung Ø (mm)<input data-drill-head value="8" inputmode="decimal"></label><label class="dialog-label">Kopftiefe (mm)<input data-drill-head-depth value="3" inputmode="decimal"></label><label class="dialog-label">Senkwinkel (°)<input data-drill-angle value="90" inputmode="decimal"></label><label class="dialog-label">Spiel je Seite (mm)<input data-drill-gap value="0" inputmode="decimal"></label><label class="dialog-label">Passungsvorlage<select data-drill-preset><option value="">Eigener Wert</option></select></label>') +
      '<div class="edge-actions"><button data-ref-repick>Neu wählen</button><button id="cad-ref-preview" data-ref-preview disabled>Vorschau berechnen</button><button id="cad-ref-apply" data-ref-apply class="primary" disabled>Übernehmen</button><button data-ref-close>Abbrechen</button></div>';
    if (kind === 'drill') {
      const scopeNote = document.createElement('p');
      scopeNote.className = 'small-note';
      scopeNote.textContent =
        'Bohrziel: gesamter Wurzelkörper ' +
        n.name +
        '. Der Bohrweg kann mehrere enthaltene Quellen treffen. Eintritt und Tiefe vor Übernahme prüfen.';
      q('[data-ref-status]').after(scopeNote);
    }
    for (const input of panel.querySelectorAll('input,select')) input.oninput = fieldsChanged;
    q('[data-ref-filter]').oninput = () => {
      drawSignature = '';
      draw();
    };
    q('[data-ref-close]').onclick = close;
    q('[data-ref-preview]').onclick = () => run(preview);
    q('[data-ref-apply]').onclick = () => run(apply);
    q('[data-ref-repick]').onclick = () =>
      run(() => {
        const s = valid();
        if (s.kind === 'drill' && q('[data-drill-convert]').checked) return s.conversionUI.pick(false);
        discard();
        s.source = null;
        s.target = null;
        s.stage = s.kind === 'place' ? 'source' : 'target';
        s.pointRoot = null;
        q('[data-ref-apply]').disabled = true;
        q('[data-ref-preview]').disabled = true;
        q('[data-ref-status]').textContent = 'Eigenen Bezugspunkt oder freien Flächenpunkt wählen.';
        view.fit([{ rootId: s.id, path: [] }]);
        return showTargets(s.id);
      });
    if (kind === 'place')
      q('[data-ref-plane]').onclick = () =>
        run(() => {
          const s = valid();
          s.target = { reference: { workplane: [0, 0] } };
          s.points = [];
          clearMarkers();
          q('[data-ref-status]').textContent = 'Ziel: Arbeitsebenenursprung.';
          fieldsChanged();
        });
    else {
      q('[data-drill-convert]').oninput = () => {
        if (q('[data-drill-convert]').checked) q('[data-drill-associative]').checked = true;
        q('[data-drill-associative]').disabled = q('[data-drill-convert]').checked || q('[data-drill-to-face]').checked;
        active.conversionUI?.update();
        if (!q('[data-drill-convert]').checked) interaction();
        fieldsChanged();
      };
      const controls = () => {
        const kind = q('[data-drill-kind]').value;
        for (const [selector, shown] of [
          ['[data-drill-depth]', !q('[data-drill-through]').checked],
          ['[data-drill-head]', kind !== 'plain'],
          ['[data-drill-head-depth]', kind === 'counterbore'],
          ['[data-drill-angle]', kind === 'countersink'],
        ])
          q(selector).closest('label').hidden = !shown;
      };
      q('[data-drill-to-face]').oninput = () => {
        const enabled = q('[data-drill-to-face]').checked;
        q('[data-drill-associative]').checked = enabled || q('[data-drill-associative]').checked;
        q('[data-drill-associative]').disabled = enabled || q('[data-drill-convert]').checked;
        q('[data-drill-through]').disabled = enabled;
        q('[data-drill-stop-select]').hidden = !enabled;
        active.stopTarget = null;
        fieldsChanged();
        controls();
      };
      q('[data-drill-stop-select]').onclick = () =>
        run(() => {
          const s = valid();
          if (q('[data-drill-convert]').checked) return s.conversionUI.pick(true);
          discard();
          s.stage = 'stop';
          s.pointRoot = null;
          s.stopTarget = null;
          q('[data-ref-status]').textContent = 'Gegenüberliegende Zielfläche am ausgewählten Teil anklicken.';
          q('[data-ref-preview]').disabled = true;
          interaction();
          return showTargets(s.id);
        });
      q('[data-drill-kind]').oninput = () => {
        fieldsChanged();
        controls();
      };
      q('[data-drill-through]').oninput = () => {
        fieldsChanged();
        controls();
      };
      controls();
      let presets = [];
      try {
        const values = JSON.parse(storage.getItem('offlinecad-general-fits-v1') ?? '[]');
        presets = Array.isArray(values)
          ? values.filter(
              (v) =>
                typeof v.id === 'string' &&
                typeof v.name === 'string' &&
                Number.isFinite(v.gap) &&
                v.gap >= 0 &&
                v.gap <= 5,
            )
          : [];
      } catch {}
      for (const preset of presets) q('[data-drill-preset]').append(new Option(preset.name, preset.id));
      q('[data-drill-preset]').onchange = () => {
        const selected = presets.find((v) => v.id === q('[data-drill-preset]').value);
        if (selected) q('[data-drill-gap]').value = selected.gap;
        fieldsChanged();
      };
    }
    interaction();
    if (kind === 'drill') {
      const s = active;
      s.conversionUI = mountCadDrillConversionEditor({
        panel,
        controller,
        view,
        getState: () => active,
        run,
        changed: fieldsChanged,
        choose,
        clearMarkers,
        initialPath,
      });
      if (initialPath.length) {
        q('[data-drill-convert]').checked = true;
        q('[data-drill-associative]').checked = true;
        q('[data-drill-associative]').disabled = true;
        s.conversionUI.update();
      } else void run(() => showTargets(n.id));
    } else void run(() => showTargets(n.id));
  }
  async function preview() {
    const s = valid();
    if (!s.target || (s.kind === 'place' && !s.source)) throw Error('Eigene und Zielbezüge zuerst wählen.');
    discard();
    s.conversionUI?.clearSource();
    const token = generation,
      version = s.version,
      offset = offsets();
    s.computing = true;
    q('[data-ref-apply]').disabled = true;
    q('[data-ref-status]').classList.remove('ai-error');
    q('[data-ref-status]').textContent = 'Native Vorschau wird berechnet …';
    try {
      const operation =
        s.kind === 'place'
          ? {
              kind: 'tool',
              name: 'previewReferencePlacement',
              options: {
                id: s.id,
                sourceReference: s.source.reference,
                targetId: s.target.id,
                targetReference: s.target.reference,
                offset,
              },
            }
          : {
              kind: 'tool',
              name: q('[data-drill-convert]').checked ? 'previewConvertDrill' : 'previewDrill',
              options: {
                ...(q('[data-drill-convert]').checked ? { confirmed: true, ...s.conversionUI.options() } : {}),
                id: s.id,
                reference: s.target.reference,
                kind: q('[data-drill-kind]').value,
                through: q('[data-drill-through]').checked,
                ...(!q('[data-drill-convert]').checked ? { associative: q('[data-drill-associative]').checked } : {}),
                ...(q('[data-drill-to-face]').checked
                  ? { termination: 'plane', stopReference: s.stopTarget?.reference }
                  : {}),
                diameter: number(q('[data-drill-diameter]')),
                depth: number(q('[data-drill-depth]')),
                headDiameter: number(q('[data-drill-head]')),
                headDepth: number(q('[data-drill-head-depth]')),
                angle: number(q('[data-drill-angle]')),
                gap: number(q('[data-drill-gap]')),
                offset,
                ...(q('[data-drill-convert]').checked ? {} : { resultId: crypto.randomUUID() }),
              },
            };
      const proposal = await controller.preview(operation, {
        revision: s.revision,
        label: s.kind === 'place' ? 'An Bezugspunkt platzieren' : 'Native Bohrung erstellen',
      });
      if (active !== s || token !== generation || version !== s.version) {
        controller.discard(proposal.previewId);
        return;
      }
      s.preview = proposal;
      s.resultId = operation.options.resultId ?? s.id;
      const display = await controller.display(proposal.project);
      if (active !== s || token !== generation || version !== s.version) return;
      clearMarkers();
      view.setPreview(
        display.meshes.filter((m) => (m.rootId ?? m.id) === s.resultId),
        proposal.project,
        [s.id],
      );
      q('[data-ref-apply]').disabled = false;
      q('[data-ref-status]').textContent =
        'Native Vorschau geprüft. Übernehmen oder abbrechen.' +
        (proposal.report?.scope === 'root'
          ? ' Bohrziel: gesamter Wurzelkörper.'
          : proposal.report?.scope === 'source'
            ? ' Bohrziel: ausdrücklich gewählte Unterquelle.'
            : '') +
        (proposal.report?.reference?.point
          ? ' Bezug (Welt-mm): ' + proposal.report.reference.point.map((v) => Number(v.toFixed(4))).join(' / ')
          : '') +
        (proposal.warnings?.length ? ' Hinweise: ' + proposal.warnings.join(' ') : '');
      return proposal;
    } catch (error) {
      if (active === s && version === s.version) {
        discard();
        q('[data-ref-status]').classList.add('ai-error');
        q('[data-ref-status]').textContent = error.message;
      }
      throw error;
    } finally {
      if (active === s && version === s.version) s.computing = false;
    }
  }
  function openRebind() {
    prepare();
    close();
    const selected = root(),
      snapshot = controller.readSnapshot?.() ?? controller.snapshot(),
      node = snapshot.nodes.find((n) => n.id === selected.id);
    if (snapshot.linkedPatterns?.patterns.some((p) => p.instances.some((i) => i.id === node.id)))
      throw Error('Eine Musterquelle auswählen oder die Kopie zuerst ausdrücklich lösen.');
    const branch = cadDrillSourceBranch(snapshot, { rootId: node.id, path: [] }),
      drills = branch.drills.map((entry) => ({ path: [...entry.path], drill: entry.drill })).reverse(),
      current = branch.stockNode,
      world = branch.stockWorld,
      stockPath = branch.stockTarget.path;
    if (!drills.length) throw Error('Ein Teil mit mitwachsenden Bohrungen auswählen.');
    const requiresReplacement = cadDrillSourceProblems(snapshot, { ids: [node.id], includeHidden: true }).length > 0,
      parameterProblems = cadProjectParameterProblems(snapshot),
      lost = parameterProblems.find(
        (p) =>
          p.code !== 'PARAMETERS_UPDATE_REQUIRED' &&
          !(
            requiresReplacement &&
            p.target?.rootId === node.id &&
            JSON.stringify(p.target.path) === JSON.stringify(stockPath)
          ),
      );
    if (lost) throw Error('Verlorene Parameterbindung zuerst klären: ' + lost.message);
    const s = (active = {
      kind: 'rebindDrills',
      id: node.id,
      resultId: node.id,
      revision: controller.revision(),
      version: 0,
      targetVersion: 0,
      preview: null,
      bindings: new Map(),
      contourBindings: new Map(),
      sourceReplacement: null,
      parameterData: snapshot.projectParameters ? structuredClone(snapshot.projectParameters) : null,
      coordinateParameters: parameterProblems.length > 0,
    });
    panel.hidden = false;
    panel.innerHTML =
      '<div class="section-title">Bohrungsflächen neu zuordnen</div><p class="small-note">Quelle anzeigen und Eintritt sowie Position jeder Bohrung wählen. Bei „Bis Fläche“ auch das Ziel wählen. Maße und Bindungen bleiben erhalten.</p><label>Bohrung<select data-rebind-select></select></label><div class="edge-actions"><button data-rebind-entry>Eintritt und Position wählen</button><button data-rebind-stop>Zielfläche wählen</button><button data-rebind-clear>Diese Zuordnung entfernen</button></div><p data-rebind-count></p><p data-rebind-status role="status"></p><div class="edge-actions"><button data-rebind-preview disabled>Gemeinsame Vorschau berechnen</button><button data-rebind-apply class="primary" disabled>Übernehmen</button><button data-rebind-close>Abbrechen</button></div>';
    const selectDrill = q('[data-rebind-select]');
    for (const [i, entry] of drills.entries())
      selectDrill.append(
        new Option(
          i +
            1 +
            ': ' +
            ({ plain: 'Normale Bohrung', counterbore: 'Kopfaufnahme', countersink: 'Senkung' }[entry.drill.kind] ??
              entry.drill.kind) +
            ' Ø' +
            entry.drill.diameter,
          i,
        ),
      );
    const sourceDetails = document.createElement('details'),
      sourceSummary = document.createElement('summary'),
      sourceToggleLabel = document.createElement('label'),
      sourceToggle = document.createElement('input'),
      sourceLabel = document.createElement('label'),
      sourceSelect = document.createElement('select'),
      sourceNote = document.createElement('p'),
      candidates = [];
    sourceDetails.dataset.rebindSource = '';
    sourceDetails.open = requiresReplacement;
    sourceSummary.textContent = 'Konstruktionsquelle ersetzen';
    sourceToggleLabel.className = 'check-line';
    sourceLabel.className = 'dialog-label';
    sourceToggle.type = 'checkbox';
    sourceToggle.dataset.rebindSourceReplace = '';
    sourceToggle.checked = requiresReplacement;
    sourceToggleLabel.style.display = 'flex';
    sourceToggleLabel.style.alignItems = 'center';
    sourceToggleLabel.style.gap = '.5rem';
    sourceToggle.style.width = 'auto';
    sourceToggleLabel.append(sourceToggle, document.createTextNode('Ersatzquelle verwenden'));
    sourceSelect.dataset.rebindSourceSelect = '';
    sourceSelect.add(new Option('Ersatzquelle wählen …', ''));
    sourceLabel.style.gridTemplateColumns = '1fr';
    sourceLabel.append(document.createTextNode('Ersatzquelle'), sourceSelect);
    sourceNote.className = 'small-note';
    sourceNote.textContent =
      'Die Ersatzquelle bleibt erhalten. Ihre Geometrie wird an der aktuellen Lage kopiert. Danach alle Bohrungsflächen dieses Zweigs neu wählen.';
    sourceDetails.append(sourceSummary, sourceNote, sourceToggleLabel, sourceLabel);
    selectDrill.parentElement.before(sourceDetails);
    function addSources(n, target) {
      let context;
      try {
        context = cadSelectionContext(snapshot, target);
      } catch {
        return;
      }
      if (
        !context.hidden &&
        !context.locked &&
        !context.chain.some((n) => n.suppressed) &&
        n.kind === 'cad' &&
        n.solid &&
        !n.children &&
        ((n.source === 'native' &&
          (n.recipe?.type === 'box' || (n.recipe?.type === 'cylinder' && n.recipe.size[0] === n.recipe.size[1]))) ||
          n.source === 'step')
      ) {
        candidates.push({ target: structuredClone(target), node: structuredClone(n), world: [...context.world] });
        sourceSelect.add(
          new Option(
            (context.root.name ?? context.root.id) + (target.path.length ? ' / ' + (n.name ?? n.id) : ''),
            String(candidates.length - 1),
          ),
        );
      }
      for (const child of n.children ?? [])
        addSources(child, { rootId: target.rootId, path: [...target.path, child.id] });
    }
    for (const n of snapshot.nodes) addSources(n, { rootId: n.id, path: [] });
    function sourceChanged() {
      valid();
      view.setInteraction(null);
      s.bindings.clear();
      s.contourBindings.clear();
      const chosen = sourceToggle.checked && sourceSelect.value !== '' ? candidates[Number(sourceSelect.value)] : null;
      s.sourceReplacement = chosen ? { path: [], source: structuredClone(chosen.target) } : null;
      sourceSelect.disabled = !sourceToggle.checked;
      changed();
      q('[data-rebind-status]').textContent = sourceToggle.checked
        ? chosen
          ? 'Ersatzquelle gewählt. Alle Bohrungsflächen dieses Zweigs ausdrücklich auf dieser Quelle neu wählen.'
          : 'Zuerst eine vorhandene Ersatzquelle wählen.'
        : requiresReplacement
          ? 'Die ursprüngliche Konstruktionsquelle ist verloren. Eine Ersatzquelle und alle Bohrungsflächen ausdrücklich zuordnen.'
          : 'Erhaltene Originalquelle: Bohrungsflächen neu wählen.';
    }
    sourceToggle.onchange = () => run(sourceChanged);
    sourceSelect.onchange = () => run(sourceChanged);
    sourceSelect.disabled = !sourceToggle.checked;
    const acceptance = document.createElement('label'),
      acceptInput = document.createElement('input');
    acceptance.hidden = true;
    acceptInput.type = 'checkbox';
    acceptInput.dataset.rebindAccept = '';
    acceptance.append(
      acceptInput,
      document.createTextNode('Hinweise geprüft; notwendige Folgeänderungen ausdrücklich mit übernehmen.'),
    );
    q('[data-rebind-status]').after(acceptance);
    acceptInput.onchange = () => {
      q('[data-rebind-apply]').disabled = !s.preview || !acceptInput.checked;
    };
    if (s.parameterData) {
      const details = document.createElement('details'),
        summary = document.createElement('summary'),
        note = document.createElement('p'),
        label = document.createElement('label'),
        toggle = document.createElement('input'),
        fields = document.createElement('div');
      details.dataset.rebindParameters = '';
      details.open = s.coordinateParameters;
      summary.textContent = 'Projektmaße und Variante gemeinsam ändern';
      note.className = 'small-note';
      note.textContent =
        'Die Flächenwahl bezieht sich auf die eingeblendete Original- oder Ersatzquelle vor den Maßänderungen. Werte und Bohrungsbezüge werden erst in der gemeinsamen Vorschau neu berechnet. Bestehende Bindungen bleiben erhalten.';
      toggle.type = 'checkbox';
      toggle.dataset.rebindParameterUpdate = '';
      toggle.checked = s.coordinateParameters;
      label.append(toggle, document.createTextNode('Projektmaße in diese Vorschau aufnehmen'));
      details.append(summary, note, label, fields);
      selectDrill.parentElement.before(details);
      function edited() {
        if (active !== s) return;
        valid();
        view.setInteraction(null);
        changed();
        q('[data-rebind-status]').textContent =
          'Werte vorgemerkt. Originalflächen wählen und gemeinsame Vorschau berechnen.';
      }
      function renderFields() {
        fields.replaceChildren();
        const variantLabel = document.createElement('label'),
          variant = document.createElement('select');
        variant.dataset.rebindVariant = '';
        variant.add(new Option('Basiswerte', ''));
        for (const v of s.parameterData.variants) variant.add(new Option(v.name, v.id));
        variant.value = s.parameterData.activeVariantId ?? '';
        variant.disabled = !s.coordinateParameters;
        variantLabel.append(document.createTextNode('Variante'), variant);
        fields.append(variantLabel);
        variant.onchange = () =>
          run(() => {
            if (active !== s) return;
            s.parameterData.activeVariantId = variant.value || null;
            renderFields();
            edited();
          });
        for (const p of s.parameterData.parameters) {
          const selected = s.parameterData.variants.find((v) => v.id === s.parameterData.activeVariantId),
            override = selected?.values.find((v) => v.parameterId === p.id),
            fieldLabel = document.createElement('label'),
            input = document.createElement('input');
          input.dataset.rebindParameter = p.id;
          input.value = String(override?.value ?? p.value);
          input.maxLength = 200;
          input.disabled = !s.coordinateParameters;
          input.setAttribute('aria-label', p.name);
          fieldLabel.append(document.createTextNode(p.name + (selected ? ' (Variante)' : '')), input);
          fields.append(fieldLabel);
          input.oninput = () =>
            run(() => {
              if (active !== s) return;
              const value = parameterValue(input.value);
              if (selected) {
                const existing = selected.values.find((v) => v.parameterId === p.id);
                if (existing) existing.value = value;
                else selected.values.push({ parameterId: p.id, value });
              } else p.value = value;
              edited();
            });
        }
      }
      toggle.onchange = () =>
        run(() => {
          if (active !== s) return;
          s.coordinateParameters = toggle.checked;
          renderFields();
          edited();
        });
      renderFields();
    }
    if (snapshot.linkedPatterns?.patterns.length) {
      const note = document.createElement('p');
      note.className = 'small-note';
      note.textContent =
        'Betroffene verknüpfte Körpermuster werden in derselben Vorschau neu aufgebaut. Gesperrte oder veränderte Kopien verhindern die gesamte Änderung.';
      selectDrill.parentElement.before(note);
    }
    if (
      snapshot.contourLinks?.links.length ||
      snapshot.drawings?.sheets.length ||
      snapshot.projectParameters?.version === 2 ||
      snapshot.joints ||
      snapshot.featureReferences
    ) {
      const note = document.createElement('p');
      note.className = 'small-note';
      note.textContent =
        'Betroffene Konturen, gespeicherte FreeCAD-Programme und Zeichnungsansichten werden gemeinsam aktualisiert. Unterstützte Konturketten auf Musterkopien folgen nach dem Kopienaufbau. Gelenklagen bleiben erhalten; veränderte Gelenkrahmen verhindern die Übernahme. Verlorene Flächen- und Merkmalsbezüge werden gemeldet und müssen ausdrücklich neu gewählt werden.';
      selectDrill.parentElement.before(note);
    }
    const linkedContours =
      snapshot.contourLinks?.links.filter(
        (link) => link.source.rootId === s.id && JSON.stringify(link.source.path) === JSON.stringify(stockPath),
      ) ?? [];
    if (linkedContours.length) {
      const details = document.createElement('details'),
        summary = document.createElement('summary'),
        label = document.createElement('label'),
        selectContour = document.createElement('select'),
        pickButton = document.createElement('button'),
        clearButton = document.createElement('button'),
        note = document.createElement('p');
      summary.textContent = 'Verknüpfte Konturfläche mit neu wählen';
      selectContour.dataset.rebindContour = '';
      for (const link of linkedContours) {
        const target = snapshot.nodes.find((n) => n.id === link.target.rootId);
        selectContour.add(new Option(target?.name ?? link.id, link.id));
      }
      label.append(document.createTextNode('Kontur'), selectContour);
      pickButton.dataset.rebindContourPick = '';
      pickButton.textContent = 'Neue Originalfläche für diese Kontur wählen';
      clearButton.dataset.rebindContourClear = '';
      clearButton.textContent = 'Konturzuordnung entfernen';
      note.className = 'small-note';
      note.textContent =
        'Optional: Die Konturquelle und Zielskizze bleiben erhalten. Die neue Fläche und alle Folgeänderungen werden mit den Bohrungen geprüft.';
      details.append(summary, note, label, pickButton, clearButton);
      selectDrill.parentElement.before(details);
      pickButton.onclick = () =>
        run(() => {
          const id = selectContour.value;
          return pickOriginal(
            (ray) => s.contourBindings.set(id, { id, reference: { ray: structuredClone(ray) } }),
            'Originalquelle: neue Fläche für die verknüpfte Kontur anklicken.',
          );
        });
      clearButton.onclick = () =>
        run(() => {
          valid();
          view.setInteraction(null);
          s.contourBindings.delete(selectContour.value);
          changed();
        });
      selectContour.onchange = () =>
        run(() => {
          valid();
          view.setInteraction(null);
          changed();
        });
    }
    const entry = () => drills[Number(selectDrill.value)],
      key = () => JSON.stringify(entry().path);
    function chosenSource() {
      if (sourceToggle.checked) {
        if (!s.sourceReplacement) throw Error('Zuerst eine vorhandene Ersatzquelle ausdrücklich wählen.');
        return candidates[Number(sourceSelect.value)];
      }
      if (requiresReplacement || !current)
        throw Error('Die Konstruktionsquelle fehlt. Eine Ersatzquelle ausdrücklich wählen.');
      return { node: current, world };
    }
    function changed(invalidateConsumers = true) {
      if (invalidateConsumers) s.consumerEditor?.invalidate();
      discard();
      view.clearSource();
      acceptInput.checked = false;
      acceptance.hidden = true;
      q('[data-rebind-apply]').disabled = true;
      const ready = [...s.bindings.values()].filter((b) => b.reference && (!b.plane || b.stopReference)).length,
        sourceReady = sourceToggle.checked ? !!s.sourceReplacement : !requiresReplacement && !!current;
      q('[data-rebind-count]').textContent =
        s.bindings.size +
        ' Zuordnung(en), davon ' +
        ready +
        ' vollständig; ' +
        s.contourBindings.size +
        ' Konturfläche(n) neu gewählt.' +
        (sourceToggle.checked ? ' Erforderlich: ' + drills.length + ' vollständige Bohrungszuordnung(en).' : '');
      q('[data-rebind-preview]').disabled =
        !sourceReady ||
        !s.bindings.size ||
        ready !== s.bindings.size ||
        (sourceToggle.checked && ready !== drills.length);
      q('[data-rebind-entry]').disabled = !sourceReady;
      q('[data-rebind-stop]').disabled = !sourceReady || entry().drill.termination !== 'plane';
    }
    async function pickOriginal(accept, message) {
      valid();
      const chosen = chosenSource();
      changed();
      view.setInteraction(null);
      const version = s.version,
        token = generation;
      s.loading = true;
      try {
        const original = structuredClone(snapshot);
        original.nodes = original.nodes.map((n) =>
          n.id === s.id ? { ...structuredClone(chosen.node), id: s.id, transform: [...chosen.world] } : n,
        );
        original.workplane.reference = null;
        const display = await controller.display(original);
        if (active !== s || generation !== token || version !== s.version) return;
        view.setSourceDisplay(
          display.meshes.filter((m) => (m.rootId ?? m.id) === s.id),
          original,
          [{ rootId: s.id, path: [] }],
        );
      } finally {
        if (active === s && version === s.version) s.loading = false;
      }
      if (active !== s || generation !== token || version !== s.version) return;
      q('[data-rebind-status]').textContent = message;
      view.setInteraction((ray, event, hit) =>
        run(() => {
          valid();
          const target = hit?.object.userData.sourceTarget;
          if (hit?.object.userData.rootId !== s.id || target?.rootId !== s.id || target.path?.length !== 0) {
            view.setInteraction(null);
            q('[data-rebind-status]').textContent =
              'Die Originalquelle ist nicht mehr eingeblendet oder wurde nicht getroffen. Flächenauswahl erneut starten.';
            return;
          }
          accept(ray);
          view.setInteraction(null);
          changed();
          q('[data-rebind-status]').textContent =
            'Flächenwahl vorgemerkt. Weitere Bohrungen zuordnen oder gemeinsame Vorschau berechnen.';
        }),
      );
    }
    function pick(stop) {
      return pickOriginal(
        (ray) => {
          const k = key(),
            b = s.bindings.get(k) ?? { path: [...entry().path], plane: entry().drill.termination === 'plane' };
          b[stop ? 'stopReference' : 'reference'] = { ray: structuredClone(ray) };
          s.bindings.set(k, b);
        },
        (s.sourceReplacement ? 'Ersatzquelle' : 'Originalquelle') +
          ' ohne Bohrungen: ' +
          (stop ? 'gegenüberliegende Zielfläche anklicken.' : 'Eintrittsfläche und Position anklicken.'),
      );
    }
    selectDrill.onchange = () =>
      run(() => {
        view.setInteraction(null);
        changed();
      });
    q('[data-rebind-entry]').onclick = () => run(() => pick(false));
    q('[data-rebind-stop]').onclick = () => run(() => pick(true));
    q('[data-rebind-clear]').onclick = () =>
      run(() => {
        valid();
        view.setInteraction(null);
        s.bindings.delete(key());
        changed();
      });
    q('[data-rebind-close]').onclick = close;
    q('[data-rebind-apply]').onclick = () => run(apply);
    q('[data-rebind-preview]').onclick = () =>
      run(async () => {
        valid();
        chosenSource();
        discard();
        view.clearSource();
        view.setInteraction(null);
        const version = s.version,
          token = generation;
        s.computing = true;
        q('[data-rebind-status]').textContent = 'Alle betroffenen Bohrungen werden nativ neu geprüft …';
        try {
          const operation = readRebindOperation(),
            consumerBindings = s.consumerEditor?.bindings();
          if (consumerBindings && Object.keys(consumerBindings).length)
            operation.options.consumerBindings = consumerBindings;
          const proposal = await controller.preview(operation, {
            revision: s.revision,
            label: s.sourceReplacement
              ? 'Bohrungsquelle ersetzen und Flächen gemeinsam neu zuordnen'
              : 'Bohrungsflächen und Projektmaße gemeinsam neu zuordnen',
          });
          if (active !== s || generation !== token || version !== s.version) {
            controller.discard(proposal.previewId);
            return;
          }
          s.preview = proposal;
          const display = await controller.display(proposal.project);
          if (active !== s || generation !== token || version !== s.version) return;
          const affected = proposal.report?.affectedIds ?? [s.id];
          view.setPreview(
            display.meshes.filter((m) => affected.includes(m.rootId ?? m.id)),
            proposal.project,
            affected,
          );
          acceptInput.checked = false;
          acceptance.hidden = !proposal.report?.requiresFreeCADAcceptance;
          q('[data-rebind-apply]').disabled = !!proposal.report?.requiresFreeCADAcceptance;
          q('[data-rebind-status]').textContent =
            'Bohrungen und Projektmaße geprüft: ' +
            (proposal.report?.updatedPatternIds?.length ?? 0) +
            ' Körpermuster, ' +
            (proposal.report?.updatedLinkIds?.length ?? 0) +
            ' Konturen, ' +
            (proposal.report?.freecad?.length ?? 0) +
            ' FreeCAD-Programme, ' +
            (proposal.report?.drawingViews?.length ?? 0) +
            ' Zeichnungsansichten. Gemeinsam übernehmen oder abbrechen.' +
            (proposal.report?.reference?.point
              ? ' Bezug (Welt-mm): ' + proposal.report.reference.point.map((v) => Number(v.toFixed(4))).join(' / ')
              : '') +
            (proposal.warnings?.length ? ' Hinweise: ' + proposal.warnings.join(' ') : '');
        } catch (error) {
          if (active === s && version === s.version) {
            discard();
            q('[data-rebind-apply]').disabled = true;
            q('[data-rebind-status]').textContent = error.message;
          }
          throw error;
        } finally {
          if (active === s && version === s.version) s.computing = false;
        }
      });
    function readRebindOperation() {
      valid();
      chosenSource();
      const bindings = [...s.bindings.values()].map(({ plane, ...binding }) => structuredClone(binding));
      return {
        kind: 'tool',
        name: 'previewRebindDrills',
        options: {
          id: s.id,
          bindings,
          ...(s.sourceReplacement ? { sourceReplacement: structuredClone(s.sourceReplacement) } : {}),
          ...(s.contourBindings.size
            ? { contourBindings: [...s.contourBindings.values()].map((binding) => structuredClone(binding)) }
            : {}),
          ...(s.coordinateParameters ? { parameterData: structuredClone(s.parameterData) } : {}),
        },
      };
    }
    const graph = buildCadDependencyGraph(snapshot),
      patternIds = new Set(
        cadDependencyAffected(graph, [cadDependencyNodeId('geometry', { rootId: s.id, path: [] })])
          .filter((node) => node.kind === 'pattern')
          .map((node) => node.patternId),
      ),
      patterns = (snapshot.linkedPatterns?.patterns ?? []).filter((pattern) => patternIds.has(pattern.id));
    if (patterns.length) {
      const consumerHost = document.createElement('div');
      q('[data-rebind-status]').before(consumerHost);
      s.consumerEditor = mountCadPatternConsumerEditor({
        host: consumerHost,
        project: snapshot,
        patterns,
        controller,
        view,
        getOperation: readRebindOperation,
        onInvalidate: () => changed(false),
        onPause: () => {
          s.collecting = true;
          panel.hidden = true;
        },
        onResume: () => {
          if (active === s && controller.revision() === s.revision) {
            s.collecting = false;
            panel.hidden = false;
          }
        },
        toast,
      });
    }
    changed();
    if (requiresReplacement)
      q('[data-rebind-status]').textContent =
        'Die ursprüngliche Konstruktionsquelle ist verloren. Eine Ersatzquelle wählen und alle Bohrungsflächen neu zuordnen.';
  }
  function openEdit() {
    prepare();
    close();
    const selected = root(),
      node = (controller.readSnapshot?.() ?? controller.snapshot()).nodes.find((n) => n.id === selected.id);
    const drills = cadEditableDrillFeatures(node).reverse();
    if (!drills.length) throw Error('Ein Teil mit mitwachsender Bohrung auswählen.');
    active = {
      kind: 'editDrill',
      id: node.id,
      resultId: node.id,
      revision: controller.revision(),
      version: 0,
      targetVersion: 0,
      preview: null,
    };
    panel.hidden = false;
    panel.innerHTML =
      '<div class="section-title">Mitwachsende Bohrung ändern</div><p class="small-note">Bohrung wählen und Maße oder Position ändern. Die Originalquelle bleibt erhalten.</p><label>Merkmal<select data-edit-select></select></label><div><button data-edit-position>Neue Position auf der ursprünglichen Fläche wählen</button></div><label>Bohrung<select data-edit-kind><option value="plain">Normal</option><option value="countersink">Kegelige Senkung</option><option value="counterbore">Kopfaufnahme</option></select></label><label>Endbedingung<select data-edit-termination><option value="through">Durchgehend</option><option value="depth">Feste Tiefe</option><option value="plane">Bis Fläche</option></select></label><div><button data-edit-stop-select>Zielfläche neu auswählen</button></div>' +
      [
        ['diameter', 'Bohrung Ø'],
        ['depth', 'Tiefe'],
        ['headDiameter', 'Kopf / Senkung Ø'],
        ['headDepth', 'Kopftiefe'],
        ['angle', 'Senkwinkel'],
        ['gap', 'Spiel je Seite'],
      ]
        .map(([id, label]) => '<label>' + label + '<input data-edit-field="' + id + '" inputmode="decimal"></label>')
        .join('') +
      '<details class="drill-pattern"><summary>Bohrungsmuster (lokale Fläche)</summary><p class="small-note" data-pattern-hint></p><label>Muster<select data-pattern-kind><option value="none">Kein Muster</option><option value="line">Reihe</option><option value="grid">Raster</option><option value="circle">Lochkreis</option><option value="mirror">Spiegelung</option></select></label><div data-pattern-section="count"><label>Anzahl einschließlich erster Bohrung<input data-pattern-field="count" value="4"></label></div><div data-pattern-section="grid"><label>Spalten<input data-pattern-field="columns" value="2"></label><label>Zeilen<input data-pattern-field="rows" value="2"></label></div><div data-pattern-section="step"><label>Schritt U (mm)<input data-pattern-field="stepU" value="10"></label><label>Schritt V (mm)<input data-pattern-field="stepV" value="0"></label></div><div data-pattern-section="row"><label>Zeilenschritt U (mm)<input data-pattern-field="rowU" value="0"></label><label>Zeilenschritt V (mm)<input data-pattern-field="rowV" value="10"></label></div><div data-pattern-section="circle"><label>Mittelpunktsversatz U (mm)<input data-pattern-field="centerU" value="10"></label><label>Mittelpunktsversatz V (mm)<input data-pattern-field="centerV" value="0"></label><label>Radius (mm)<input data-pattern-field="radius" value="10"></label><label>Winkelbereich (°)<input data-pattern-field="angle" value="360"></label><label>Startwinkel (°)<input data-pattern-field="startAngle" value="0"></label></div><div data-pattern-section="mirror"><label>Richtung<select data-pattern-axis><option value="u">U</option><option value="v">V</option></select></label><label>Abstand zur Spiegelachse (mm)<input data-pattern-field="offset" value="5"></label></div><div data-pattern-section="skip"><label>Ausgelassene Positionen, z. B. 2, 4<input data-pattern-skip value=""></label></div><div data-pattern-detach-section><label>Einzelposition lösen (Nummer)<input data-pattern-detach-index value="2"></label><button data-pattern-detach>Einzelposition als Bohrung lösen</button><p class="small-note">Erst gespeicherte Änderungen übernehmen; Position 1 kann nicht einzeln gelöst werden.</p></div></details><p data-edit-status role="status"></p><div class="edge-actions"><button data-edit-preview>Vorschau berechnen</button><button data-edit-apply disabled>Übernehmen</button><button data-edit-close>Abbrechen</button></div>';
    const rebindButton = document.createElement('button');
    rebindButton.dataset.editRebind = '';
    rebindButton.textContent = 'Flächenbezüge gemeinsam neu zuordnen …';
    rebindButton.onclick = () => run(openRebind);
    q('[data-edit-position]').parentElement.after(rebindButton);
    const selectDrill = q('[data-edit-select]');
    drills.forEach((_, i) => selectDrill.add(new Option('Bohrung ' + (i + 1), String(i))));
    selectDrill.value = String(drills.length - 1);
    function patternSections() {
      const kind = q('[data-pattern-kind]').value;
      q('[data-pattern-hint]').textContent =
        kind === 'circle'
          ? 'Der Mittelpunktversatz bezieht sich auf die ursprünglich gewählte Position. Radius und Startwinkel können auch Bohrung 1 verschieben. Abstände gelten in den lokalen Flächenachsen.'
          : kind === 'none'
            ? 'Abstände gelten in den lokalen Flächenachsen.'
            : 'Die erste Bohrung bleibt an der gewählten Position; Abstände gelten in den lokalen Flächenachsen.';
      for (const el of panel.querySelectorAll('[data-pattern-section]')) {
        const key = el.dataset.patternSection;
        el.hidden =
          key === 'count'
            ? !['line', 'circle'].includes(kind)
            : key === 'grid' || key === 'row'
              ? kind !== 'grid'
              : key === 'step'
                ? !['line', 'grid'].includes(kind)
                : key === 'skip'
                  ? kind === 'none'
                  : key !== kind;
      }
    }
    function loadPattern(value) {
      const p = value ?? {},
        values = {
          count: p.count ?? 4,
          columns: p.columns ?? 2,
          rows: p.rows ?? 2,
          stepU: p.step?.[0] ?? 10,
          stepV: p.step?.[1] ?? 0,
          rowU: p.rowStep?.[0] ?? 0,
          rowV: p.rowStep?.[1] ?? 10,
          centerU: p.center?.[0] ?? 10,
          centerV: p.center?.[1] ?? 0,
          radius: p.radius ?? Math.hypot(...(p.center ?? [10, 0])),
          angle: p.angle ?? 360,
          startAngle: p.startAngle ?? 0,
          offset: p.offset ?? 5,
        };
      q('[data-pattern-kind]').value = p.kind ?? 'none';
      q('[data-pattern-axis]').value = p.axis ?? 'u';
      q('[data-pattern-skip]').value = (p.skip ?? []).map((i) => i + 1).join(', ');
      for (const el of panel.querySelectorAll('[data-pattern-field]'))
        el.value = String(values[el.dataset.patternField]);
      patternSections();
    }
    function readPattern() {
      const kind = q('[data-pattern-kind]').value;
      if (kind === 'none') return null;
      const field = (name) => number(q('[data-pattern-field="' + name + '"]')),
        raw = q('[data-pattern-skip]').value.trim();
      if (raw && !/^\d+(?:\s*,\s*\d+)*$/.test(raw))
        throw Error('Ausgelassene Positionen als Zahlen mit Komma eingeben.');
      const skip = raw ? raw.split(',').map((x) => Number(x.trim()) - 1) : [],
        base = { version: 1, kind, skip };
      if (kind === 'line') return { ...base, count: field('count'), step: [field('stepU'), field('stepV')] };
      if (kind === 'grid')
        return {
          ...base,
          columns: field('columns'),
          rows: field('rows'),
          step: [field('stepU'), field('stepV')],
          rowStep: [field('rowU'), field('rowV')],
        };
      if (kind === 'circle')
        return {
          ...base,
          count: field('count'),
          center: [field('centerU'), field('centerV')],
          radius: field('radius'),
          angle: field('angle'),
          startAngle: field('startAngle'),
        };
      if (kind === 'mirror') return { ...base, axis: q('[data-pattern-axis]').value, offset: field('offset') };
      throw Error('Unbekanntes Bohrungsmuster.');
    }
    function loadDrill() {
      const entry = drills[Number(selectDrill.value)];
      if (!entry) throw Error('Bohrung fehlt.');
      const s = valid();
      s.path = [...entry.path];
      s.positionReference = null;
      s.stopReference = null;
      const record = entry.drill;
      s.dirty = false;
      q('.drill-pattern').hidden = record.version === 3;
      q('[data-pattern-detach-section]').hidden = !record.pattern;
      q('[data-edit-kind]').value = record.kind;
      q('[data-edit-termination]').value = record.termination;
      for (const el of panel.querySelectorAll('[data-edit-field]')) el.value = String(record[el.dataset.editField]);
      loadPattern(record.pattern);
      view.setInteraction(null);
      q('[data-edit-status]').textContent = '';
    }
    function pick(kind) {
      const s = valid();
      discard();
      q('[data-edit-apply]').disabled = true;
      q('[data-edit-status]').textContent =
        kind === 'position'
          ? 'Neue Position auf der ursprünglichen Fläche anklicken.'
          : 'Gegenüberliegende Fläche des ausgewählten Teils anklicken.';
      view.setInteraction((ray, event, hit) =>
        run(() => {
          if (hit?.object.userData.rootId !== s.id) throw Error('Fläche am ausgewählten Teil wählen.');
          if (kind === 'position') s.positionReference = { ray };
          else s.stopReference = { ray };
          s.dirty = true;
          view.setInteraction(null);
          q('[data-edit-status]').textContent =
            kind === 'position'
              ? 'Neue Position gewählt. Vorschau berechnen.'
              : 'Zielfläche gewählt. Vorschau berechnen.';
        }),
      );
    }
    selectDrill.onchange = () => run(loadDrill);
    q('[data-pattern-kind]').onchange = patternSections;
    q('[data-edit-position]').onclick = () => run(() => pick('position'));
    q('[data-edit-stop-select]').onclick = () => run(() => pick('stop'));
    loadDrill();
    for (const el of panel.querySelectorAll('input,select'))
      el.oninput = () => {
        discard();
        if (!el.matches('[data-pattern-detach-index]')) active.dirty = true;
        q('[data-edit-apply]').disabled = true;
      };
    q('[data-edit-close]').onclick = close;
    q('[data-edit-apply]').onclick = () => run(apply);
    q('[data-pattern-detach]').onclick = () =>
      run(async () => {
        const s = valid();
        if (s.dirty) throw Error('Zuerst Änderungen übernehmen oder den Dialog neu öffnen.');
        const position = number(q('[data-pattern-detach-index]'));
        if (!Number.isSafeInteger(position) || position < 2) throw Error('Eine aktive Position ab 2 auswählen.');
        discard();
        const version = s.version,
          token = generation;
        s.computing = true;
        q('[data-edit-status]').textContent = 'Einzellösen wird geprüft …';
        try {
          view.setInteraction(null);
          const proposal = await controller.preview(
            {
              kind: 'tool',
              name: 'previewDetachDrillPattern',
              options: { id: s.id, path: s.path, index: position - 1 },
            },
            { revision: s.revision, label: 'Bohrung aus Muster lösen' },
          );
          if (active !== s || generation !== token || version !== s.version) {
            controller.discard(proposal.previewId);
            return;
          }
          s.preview = proposal;
          const display = await controller.display(proposal.project);
          if (active !== s || generation !== token || version !== s.version) return;
          view.setPreview(
            display.meshes.filter((m) => (m.rootId ?? m.id) === s.id),
            proposal.project,
            [s.id],
          );
          q('[data-edit-apply]').disabled = false;
          q('[data-edit-status]').textContent = 'Unabhängige Bohrung als Vorschau. Übernehmen oder abbrechen.';
        } catch (error) {
          if (active === s) q('[data-edit-status]').textContent = error.message;
          throw error;
        } finally {
          if (active === s) s.computing = false;
        }
      });
    q('[data-edit-preview]').onclick = () =>
      run(async () => {
        const s = valid();
        discard();
        const version = s.version,
          token = generation,
          patch = {
            kind: q('[data-edit-kind]').value,
            termination: q('[data-edit-termination]').value,
            pattern: readPattern(),
          };
        for (const el of panel.querySelectorAll('[data-edit-field]')) patch[el.dataset.editField] = number(el);
        s.computing = true;
        q('[data-edit-status]').textContent = 'Vorschau wird berechnet …';
        try {
          view.setInteraction(null);
          const proposal = await controller.preview(
            {
              kind: 'tool',
              name: 'previewEditDrill',
              options: {
                id: s.id,
                path: s.path,
                patch,
                ...(s.positionReference ? { positionReference: s.positionReference } : {}),
                ...(patch.termination === 'plane' && s.stopReference ? { stopReference: s.stopReference } : {}),
              },
            },
            { revision: s.revision, label: 'Mitwachsende Bohrung ändern' },
          );
          if (active !== s || generation !== token || version !== s.version) {
            controller.discard(proposal.previewId);
            return;
          }
          s.preview = proposal;
          const display = await controller.display(proposal.project);
          if (active !== s || generation !== token || version !== s.version) return;
          view.setPreview(
            display.meshes.filter((m) => (m.rootId ?? m.id) === s.id),
            proposal.project,
            [s.id],
          );
          q('[data-edit-apply]').disabled = false;
          q('[data-edit-status]').textContent = 'Vorschau bereit. Übernehmen oder abbrechen.';
        } catch (error) {
          if (active === s) q('[data-edit-status]').textContent = error.message;
          throw error;
        } finally {
          if (active === s) s.computing = false;
        }
      });
  }
  function apply() {
    const s = valid();
    if (!s.preview || s.computing) throw Error('Zuerst die native Vorschau prüfen.');
    const resultTarget = s.preview.report?.convertedDrillTarget ?? { rootId: s.resultId, path: [] };
    controller.apply({
      previewId: s.preview.previewId,
      revision: s.revision,
      ...(s.kind === 'rebindDrills' && s.preview.report?.requiresFreeCADAcceptance
        ? { acceptFeatureDependencies: q('[data-rebind-accept]')?.checked === true }
        : {}),
    });
    close();
    select([resultTarget]);
    toast('Native Bearbeitung übernommen.');
  }
  function practiceDrillState() {
    if (active?.kind !== 'drill' || active.selectionPath.length || q('[data-drill-convert]')?.checked) return null;
    const { id, revision, stage, pointRoot, loading, target, preview, points } = active;
    return {
      id,
      revision,
      stage,
      ready: pointRoot === id && !loading,
      target,
      preview: preview?.previewId,
      centers: points.filter((point) => point.kind === 'face-centroid'),
    };
  }
  return {
    practiceDrillState,
    openPlacement: () => open('place'),
    openDrill: () => open('drill'),
    openEdit,
    openRebind,
    close,
    selectionChanged,
    revisionChanged,
    draw,
    isActive: () => !!active,
    state: () =>
      active
        ? {
            kind: active.kind,
            id: active.id,
            revision: active.revision,
            stage: active.stage,
            source: structuredClone(active.source),
            target: structuredClone(active.target),
            preview: active.preview?.previewId,
          }
        : null,
    choose,
    showTargets,
    preview,
    apply,
  };
}
