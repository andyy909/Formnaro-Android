import { installSketchConstraintsUI } from './sketch-constraints-ui.js';
import { SKETCH_TEMPLATES, createSketchTemplate } from './sketch-templates.js';
import { createSketchAttachmentPicker } from './sketch-attachment-picker.js';
import { installSketchProfileUI } from './sketch-profile-ui.js';
import { moveProfilePoints, profileFromLegacy, profileGaps, profileHandles, resolveSketchProfile } from './sketch-profile.js';
import { profilePointFields } from './cad-curves.js';
import { mountSketchPractice } from './cad-sketch-practice-ui.js';
import { createSketchViewCache } from './sketch-view-cache.js';
import { drawingSize, drawnMeasurement, resizeDrawnShape } from './sketch-draw-dimensions.js';
import { createSketchCanvasDimensions } from './sketch-canvas-dimensions.js';
import { applySketchFillet } from './sketch-fillet.js';
import { trimExtendSketch, installOffsetContour } from './sketch-tools.js';
import { createSketchMoveReadout } from './sketch-move-readout.js';
import { sketchMoveDelta } from './sketch-move-delta.js';
import {
  assertSketchScaleMaintained, prepareSketchScale, resizeSketchScaleTarget, sketchScaleDrag,
  sketchScaleHandles, sketchScaleMeasurement, sketchScaleTarget,
} from './sketch-scale-target.js';
import { alignSketchPoints, alignSketchGuides, outerSketchContourAnchor, sketchContourHandles, sketchGuideHandles, sketchGuideTargets } from './sketch-align.js';
import { bindSketchPenButton, createSketchAlignmentGuides } from './sketch-alignment-guides.js';
import { legacyRectangleProfile, sketchContourAt, sketchContourDragHandles, sketchFrameHandles } from './sketch-contour-drag.js';
import { commonFrame } from './common-tool-operations.js';
import { meshSourceAtPath } from './cad-mesh-source-tree.js';
import { resolveSketch, defaultSketch } from './mesh-engine/mesh-sketch.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { defaultCadSketch, resolveCadSketch, cadSketchExpression } from './cad-sketch.js';
import { cadSelectionContext } from './cad-interface-state.js';
import { cadContourLinkProblems } from './cad-linked-contours-data.js';
import { createSketchHistory, sketchSnap, moveSketchPoints, createSketchCamera } from './sketch-interaction.js';
import { copySketchGeometry, pasteSketchGeometry } from './sketch-clipboard.js';
import './cad-sketch.css';

export function createCadSketchUI({
  controller,
  view,
  getSelection,
  select,
  prepare,
  modal,
  pickFace,
  rebindContour,
  startPractice,
  cancelPractice,
  t = (x) => x,
  toast,
  tabletInput,
  drawBackground,
  onDrawingDimensions,
  editDrawingDimension,
  onDraftChanged,
  filterCanvasDimensions,
}) {
  const $ = (id) => document.getElementById(id),
    ns = 'http://www.w3.org/2000/svg';
  let state = null,
    nextAttachmentSketch = null;
  const picker = createSketchAttachmentPicker({
    controller,
    view,
    getSelection,
    prepare,
    pickFace,
    toast,
    onPicked: (config) => {
      const node = controller.readSnapshot().nodes.find((n) => n.id === config.targetId);
      const sketch = nextAttachmentSketch;
      nextAttachmentSketch = null;
      open(false, node.kind === 'mesh', null, { ...config, ...(sketch ? { sketch } : {}) });
    },
  });
  const selectionKey = () => JSON.stringify(getSelection());
  function close() {
    const picking = picker.close(),
      s = state;
    if (!s) return picking;
    state = null;
    s.ticket++;
    s.abort?.abort();
    if (s.running) controller.cancel();
    if (s.proposal) controller.discard(s.proposal.previewId);
    view.clearPreview();
    s.dispose();
    return true;
  }
  function run(fn) {
    Promise.resolve()
      .then(fn)
      .catch((error) => {
        if (error.name !== 'AbortError' && error.code !== 'ABORTED')
          state ? state.message(error.message, true) : toast(error.message);
      });
  }
  function open(
    edit = false,
    mesh = false,
    meshAddress = null,
    attachment = null,
    template = null,
    imported = null,
    draft = null,
    historyOptions,
  ) {
    close();
    prepare();
    let original, target;
    if (edit) {
      const selected = getSelection();
      if (selected.length !== 1) throw Error(t('Eine native Skizze oder ihre Gruppenquelle auswählen.'));
      const c = cadSelectionContext(controller.readSnapshot(), selected[0]);
      if (mesh) {
        const entry = meshSourceAtPath(c.node, meshAddress?.path ?? []);
        if (c.locked || entry.locked || entry.node.type !== 'sketch')
          throw Error('Eine entsperrte Netzskizze auswählen.');
        original = { recipe: { sketch: entry.node.sketch } };
        target = { rootId: c.node.id, path: [] };
      } else {
        if (c.locked || c.node.recipe?.type !== 'sketch') throw Error(t('Eine entsperrte native Skizze auswählen.'));
        original = c.node;
        target = c.target;
      }
    }
    const link =
      !mesh && target
        ? controller
            .readSnapshot()
            .contourLinks?.links.find(
              (link) =>
                link.target.rootId === target.rootId &&
                JSON.stringify(link.target.path) === JSON.stringify(target.path),
            )
        : null;
    const s = (state = {
      sketch: structuredClone(
        draft ??
          imported?.sketch ??
          attachment?.sketch ??
          (template ? createSketchTemplate(template.id) : null) ??
          original?.recipe.sketch ??
          (mesh ? defaultSketch() : defaultCadSketch()),
      ),
      target,
      attachment,
      template,
      imported,
      link: link ? structuredClone(link) : null,
      linked: !!link || !!imported?.linkedContour,
      revision: controller.revision(),
      selection: selectionKey(),
      ticket: 0,
      running: false,
      applying: false,
      proposal: null,
      dispose: () => {},
    });
    modal(
      template ? 'Skizzenvorlage: ' + template.name : 'Bearbeitbare Skizze',
      `<div class="sketch-editor"><div><label class="dialog-label">${t('Kontur')}<select id="sketch-kind"><option value="rectangle">${t('Rechteck')}</option><option value="circle">${t('Kreis')}</option><option value="polygon">${t('Geschlossene Kontur')}</option></select></label><p class="small-note">${t('Im Zeichenfeld ziehen: Rechteck / Kreis. Einfache Kontur: Punkte anklicken, automatisch geschlossen. Erweiterte Konturen unten einschalten. Maße in mm; Formeln mit + − * / und Klammern.')}</p><svg id="sketch-board" viewBox="-50 -50 100 100" role="application" aria-label="${t('Skizzenfläche in Millimetern')}" tabindex="0"></svg><div class="ai-controls"><button id="sketch-clear">${t('Kontur leeren')}</button><button id="sketch-last">${t('Letzten Punkt entfernen')}</button></div><div id="sketch-points"></div></div><div><fieldset><legend>${t('Feste Maße / Maßbeziehungen')}</legend><div id="sketch-dimensions"></div></fieldset><fieldset><legend>${t('Benannte Maße')}</legend><p class="small-note">${t('Beispiel: innen = breite − 2 * wand. Namen ohne Leerzeichen, z. B. breite, wand.')}</p><div id="sketch-variables"></div><button id="sketch-variable-add">＋ ${t('Maß')}</button></fieldset><div id="sketch-preview-3d" aria-label="${t('Native 3D-Vorschau der Extrusion')}"></div><p id="sketch-message" role="status"></p><div class="modal-actions"><button id="sketch-preview">${t('Vorschau berechnen')}</button><button id="sketch-apply" class="primary" disabled>${t(edit ? 'Skizze ändern' : 'Extrudieren und hinzufügen')}</button><button id="sketch-cancel">${t('Abbrechen')}</button></div></div></div>`,
    );
    $('modal').classList.add('sketch-modal');
    $('sketch-kind').value = s.sketch.kind;
    if (s.linked) {
      const linkPanel = document.createElement('fieldset');
      linkPanel.id = 'sketch-contour-link';
      linkPanel.innerHTML =
        '<legend>Verknüpfte Kontur</legend><p id="sketch-contour-source" data-no-translate></p><p id="sketch-contour-status" role="status"></p><p class="small-note">Die Profilkontur wird von der Ausgangsfläche bestimmt. Extrusionshöhe und freie benannte Zielmaße bleiben bearbeitbar. Quelländerungen werden ausschließlich mit „Aktualisieren“ berechnet.</p>' +
        (s.link
          ? '<div class="ai-controls"><button id="sketch-contour-rebind">Referenz neu wählen …</button><button id="sketch-contour-unlink">Verknüpfung lösen …</button></div>'
          : '');
      $('sketch-dimensions').closest('fieldset').before(linkPanel);
      const source = s.link?.source ?? s.imported.linkedContour.source;
      let sourceName;
      try {
        sourceName = cadSelectionContext(controller.readSnapshot(), source)
          .chain.map((node) => node.name)
          .join(' / ');
      } catch {
        sourceName = 'Ausgangsquelle fehlt';
      }
      $('sketch-contour-source').textContent = sourceName;
      const issues = s.link
        ? cadContourLinkProblems(controller.readSnapshot()).filter((problem) => problem.linkId === s.link.id)
        : [];
      $('sketch-contour-status').textContent = issues.length
        ? issues.map((issue) => issue.message).join(' ')
        : s.link
          ? 'Verknüpfung aktuell.'
          : 'Neue Verknüpfung: Aktualisieren erzeugt die geprüfte Vorschau.';
      $('sketch-contour-status').classList.toggle('ai-error', issues.length > 0);
      $('sketch-preview').textContent = 'Aktualisieren';
      $('sketch-apply').textContent = s.link ? 'Skizze übernehmen' : 'Verknüpft extrudieren und hinzufügen';
    }
    const quick = document.createElement('details');
    quick.className = 'sketch-quick-help';
    quick.innerHTML =
      '<summary>Zeichnen, Maße und Bearbeiten – kurze Anleitung</summary><p>Mausrad: zoomen. Ansicht verschieben: Werkzeug wählen oder mittlere Maustaste. Einpassen zeigt die ganze Kontur. Beim Zeichnen fangen Raster, Endpunkte und Mittelpunkte.</p><p>Punkte wählen / ziehen: anklicken, mit Umschalt mehrere wählen und ziehen. Zurück / Vor und Strg+Z betreffen nur den Entwurf. Formelgesteuerte Punkte bleiben geschützt; die zugehörige Maßformel ändern.</p><p>Erweiterte Konturen enthalten Linien, echte Kreisbögen, Kreise, Langlöcher und Innenöffnungen. Benannte Maße steuern die Zeichnung. Maße und Konturwerkzeuge bieten Trimmen, Verlängern, Spiegelkopie und Versatz. Konstruktionslinien dienen als Hilfen und werden nicht extrudiert.</p><p>Eine geschlossene Außenkontur mit getrennten Innenöffnungen verwenden. Erst Vorschau berechnen prüft die Geometrie; Extrudieren und hinzufügen übernimmt genau einen Modellschritt. Eine fertige Skizze später über ihre Quelle bearbeiten oder in der Vorlagenbibliothek speichern.</p>';
    $('sketch-dimensions').closest('fieldset').after(quick);
    if (template) {
      const tip = document.createElement('p');
      tip.className = 'sketch-template-help';
      tip.id = 'sketch-template-help';
      tip.textContent = template.help;
      quick.before(tip);
    }
    const onPart = document.createElement('button');
    onPart.id = 'sketch-on-part-start';
    onPart.textContent = 'Diese Skizze auf Teilfläche verwenden …';
    $('sketch-kind').parentElement.before(onPart);
    onPart.hidden = !!attachment || s.linked;
    try {
      const selected = getSelection(),
        c =
          selected.length === 1 && !selected[0].path.length
            ? cadSelectionContext(controller.readSnapshot(), selected[0])
            : null;
      onPart.disabled =
        !c ||
        c.locked ||
        c.hidden ||
        !['cad', 'mesh'].includes(c.node.kind) ||
        (c.node.kind === 'cad' ? !c.node.solid : c.node.meshRole === 'hole');
    } catch {
      onPart.disabled = true;
    }
    onPart.onclick = () =>
      run(async () => {
        nextAttachmentSketch = structuredClone(s.sketch);
        close();
        $('modal').close();
        await picker.open();
      });
    if (attachment) {
      const panel = document.createElement('fieldset');
      panel.id = 'sketch-attachment-controls';
      panel.innerHTML =
        '<legend>Skizze am vorhandenen Teil</legend><p id="sketch-attachment-target"></p><label>Bearbeitung<select id="sketch-attachment-mode"><option value="add">Material hinzufügen</option><option value="cut">Material ausschneiden</option></select></label><label>Kontaktüberlappung (mm)<input id="sketch-attachment-overlap" type="number" min="0" max="1" step="0.01" value="0.02"></label><p class="small-note">Die angegebene Tiefe gilt ab der gewählten Fläche. Die gespeicherte Skizzenquelle enthält zusätzlich die Kontaktüberlappung im Teil. Original und Skizze bleiben als Gruppenquellen erhalten.</p>';
      $('sketch-dimensions').closest('fieldset').before(panel);
      $('sketch-attachment-target').textContent =
        controller.readSnapshot().nodes.find((n) => n.id === attachment.targetId).name +
        ' · Bezug ' +
        attachment.reference.point.map((v) => Number(v.toFixed(3))).join(' / ') +
        ' mm';
    }

    const board = $('sketch-board'),
      mount = $('sketch-preview-3d'),
      draftHistory = createSketchHistory(s.sketch, historyOptions),
      camera2d = createSketchCamera(),
      draftView = createSketchViewCache({
        resolve: mesh ? resolveSketch : resolveCadSketch,
        expression: cadSketchExpression,
      });
    let renderer,
      controls,
      scene,
      camera,
      raf = 0,
      start = null,
      draftRecords = [],
      meshes = [],
      selected = new Set(),
      tool = s.linked ? 'pan' : 'draw',
      profileUI,
      constraintsUI;
    let drawingMeasurement, moveReadoutTimer, alignmentSource, aligning = false;
    let guideReference, choosingReference = false;
    let contourGroups = Array.isArray(historyOptions?.groups) ? historyOptions.groups.filter(group =>
      typeof group?.id === 'string' && Array.isArray(group.members) && group.members.every(id => typeof id === 'string')) : [];
    const guides = tabletInput ? createSketchAlignmentGuides(board, applyGuide) : null;
    const canvasDimensions = createSketchCanvasDimensions(board, { edit: editDrawingDimension, filter: filterCanvasDimensions });
    const movement = createSketchMoveReadout(board);
    const drawingPreview = document.createElementNS(ns, 'g');
    drawingPreview.classList.add('sketch-drawing-preview');
    const alignment = document.createElement('div');
    alignment.className = 'sketch-align-tools';
    alignment.hidden = true;
    const axes = document.createElement('select');
    axes.setAttribute('aria-label', t('Ausrichtungsachse'));
    for (const [value, label] of [['xy', 'X und Y'], ['x', 'Nur X'], ['y', 'Nur Y']])
      axes.add(new Option(t(label), value));
    const alignHint = document.createElement('span');
    alignHint.setAttribute('role', 'status');
    alignment.append(axes, alignHint);
    const referenceButton = document.createElement('button');
    referenceButton.type = 'button';
    referenceButton.hidden = true;
    bindSketchPenButton(referenceButton, () => {
      if (guideReference !== undefined) guideReference = undefined;
      else choosingReference = !choosingReference;
      alignmentSource = undefined;
      updateAlignmentHint();
      draw();
    });
    if (guides) alignment.append(referenceButton);
    board.after(alignment);
    const toolbar = document.createElement('div');
    toolbar.className = 'sketch-canvas-toolbar';
    toolbar.innerHTML =
      '<label>Werkzeug<select id="sketch-tool"><option value="draw">Zeichnen</option><option value="select">Punkte wählen / ziehen</option><option value="pan">Ansicht verschieben</option></select></label><label>Fangraster (mm)<input id="sketch-grid" type="number" min="0" step="0.1" value="1"></label><button id="sketch-fit">Einpassen</button><button id="sketch-undo" title="Strg+Z">Zurück</button><button id="sketch-redo" title="Strg+Umschalt+Z">Vor</button><button id="sketch-expand">Vergrößern</button>';
    board.before(toolbar);
    let scaleSelection;
    const toolSelect = $('sketch-tool');
    toolSelect.add(new Option(t('Kontur verschieben'), 'move'), toolSelect.options[2]);
    toolSelect.add(new Option(t('Ausrichten'), 'align'), toolSelect.options[3]);
    toolSelect.add(new Option(t('Größe ändern'), 'scale'), toolSelect.options[4]);
    function disposePreview() {
      cancelAnimationFrame(raf);
      controls?.dispose();
      controls = null;
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      meshes = [];
    }
    const closed = () => {
      if (state === s && !$('modal').open) close();
    };
    $('modal').addEventListener('close', closed);
    s.dispose = () => {
      clearTimeout(moveReadoutTimer);
      movement.dispose();
      canvasDimensions.clear();
      guides?.close();
      disposePreview();
      renderer?.dispose();
      renderer?.forceContextLoss();
      $('modal').removeEventListener('close', closed);
      $('modal').classList.remove('sketch-modal', 'sketch-profile-active');
    };
    s.message = (message, error = false) => {
      if (state !== s) return;
      $('sketch-message').textContent = t(message);
      $('sketch-message').classList.toggle('ai-error', error);
    };
    function changed({ record = true, solved = false, historyGroup } = {}) {
      showMeasurement(null);
      alignmentSource = undefined;
      updateAlignmentHint();
      constraintsUI?.dirty();
      draftView.invalidate();
      if (record && (s.sketch.version < 3 || solved)) draftHistory.record(s.sketch, historyGroup);
      s.ticket++;
      s.abort?.abort();
      if (s.running) {
        controller.cancel();
        s.running = false;
      }
      if (s.proposal) controller.discard(s.proposal.previewId);
      s.proposal = null;
      s.unlink = false;
      view.clearPreview();
      $('sketch-apply').disabled = true;
      $('sketch-preview').disabled = false;
      if (s.linked)
        $('sketch-apply').textContent = s.link ? 'Skizze übernehmen' : 'Verknüpft extrudieren und hinzufügen';
      mount.style.opacity = '.35';
      draw();
      const h = draftHistory.state();
      $('sketch-undo').disabled = !h.undo;
      $('sketch-redo').disabled = !h.redo;
      if (!start) onDraftChanged?.(s.sketch, draftHistory.checkpoint(s.sketch), contourGroups);
    }
    function input(value, update, label) {
      const e = document.createElement('input');
      e.value = String(value);
      e.maxLength = 200;
      e.setAttribute('aria-label', t(label));
      e.oninput = () => {
        update(e.value);
        changed();
      };
      return e;
    }
    function variables() {
      const root = $('sketch-variables');
      root.replaceChildren();
      s.sketch.variables.forEach((measure, index) => {
        const row = document.createElement('div');
        row.className = 'sketch-variable';
        const value = input(measure.value, (next) => (measure.value = next), 'Wert oder Formel');
        const updateValueLabel = () => value.setAttribute('aria-label', t('Wert oder Formel') + ' · ' + measure.name);
        const name = input(
          measure.name,
          (next) => {
            measure.name = next;
            updateValueLabel();
          },
          'Maßname',
        );
        updateValueLabel();
        value.id = 'sketch-variable-value-' + (index + 1);
        const result = document.createElement('output'),
          remove = document.createElement('button');
        remove.textContent = '×';
        remove.setAttribute('aria-label', t('Maß entfernen'));
        remove.onclick = () => {
          s.sketch.variables.splice(index, 1);
          variables();
          changed();
        };
        row.append(name, value, result, remove);
        root.append(row);
      });
      $('sketch-variable-add').disabled = s.sketch.variables.length >= 40;
    }
    function pointFields() {
      const root = $('sketch-points');
      root.replaceChildren();
      root.hidden = s.sketch.kind !== 'polygon';
      (s.sketch.points ?? []).forEach((p, i) => {
        const row = document.createElement('label');
        row.textContent = 'P' + (i + 1) + ' X / Y';
        row.append(
          input(p[0], (v) => (p[0] = v), 'P' + (i + 1) + ' X'),
          input(p[1], (v) => (p[1] = v), 'P' + (i + 1) + ' Y'),
        );
        root.append(row);
      });
    }
    function fields() {
      const dims = $('sketch-dimensions');
      dims.replaceChildren();
      for (const [key, label] of [
        ['width', 'Breite'],
        ['depth', 'Tiefe'],
        ['diameter', 'Durchmesser'],
        ['height', 'Extrusionshöhe'],
      ]) {
        if (
          key !== 'height' &&
          (s.linked ||
            !(
              (s.sketch.kind === 'rectangle' && ['width', 'depth'].includes(key)) ||
              (s.sketch.kind === 'circle' && key === 'diameter')
            ))
        )
          continue;
        const row = document.createElement('label');
        row.textContent = t(label) + ' (mm / ' + t('Formel') + ')';
        const e = input(s.sketch.dimensions[key], (v) => (s.sketch.dimensions[key] = v), label);
        e.dataset.sketchDimension = key;
        row.append(e);
        dims.append(row);
      }
      variables();
      pointFields();
      profileUI?.refresh();
      constraintsUI?.refresh();
      readonlyProfile();
    }
    function readonlyProfile() {
      if (!s.linked) return;
      $('sketch-kind').disabled = true;
      for (const id of [
        'sketch-clear',
        'sketch-last',
        'sketch-points',
        'sketch-profile-tools',
        'sketch-profile-properties',
        'sketch-edit-tools',
      ])
        if ($(id)) {
          $(id).hidden = true;
          for (const input of $(id).querySelectorAll('input,select,button')) input.disabled = true;
        }
      for (const option of $('sketch-tool').options) option.disabled = option.value !== 'pan';
      $('sketch-tool').value = 'pan';
      board.dataset.tool = 'pan';
    }
    function svg(kind, attrs) {
      const el = document.createElementNS(ns, kind);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      board.append(el);
      return el;
    }
    function tabletGridSpacing() {
      const value = Number($('sketch-grid').value);
      return Number.isFinite(value) && value >= 0.01 && value <= 1000 ? value : 0;
    }
    function tabletGrid(box) {
      const grid = $('sketch-grid');
      const spacing = tabletGridSpacing();
      if (grid.dataset.showGrid !== 'false' && spacing && board.clientWidth) {
        const pixels = (spacing / box[2]) * board.clientWidth;
        const visible = Math.max(1, Math.ceil(5 / pixels)) * spacing;
        const defs = svg('defs', {});
        const pattern = document.createElementNS(ns, 'pattern');
        const id = 'tablet-sketch-grid-pattern';
        for (const [key, value] of Object.entries({ id, width: visible, height: visible, patternUnits: 'userSpaceOnUse' }))
          pattern.setAttribute(key, value);
        const lines = document.createElementNS(ns, 'path');
        lines.setAttribute('d', 'M ' + visible + ' 0 H 0 V ' + visible);
        lines.setAttribute('class', 'tablet-sketch-grid-lines');
        pattern.append(lines);
        if (grid.dataset.mode !== 'corners' && visible === spacing && pixels >= 8) {
          const dot = document.createElementNS(ns, 'circle');
          for (const [key, value] of Object.entries({ cx: spacing / 2, cy: spacing / 2, r: 1.3 * spacing / pixels, class: 'tablet-sketch-grid-center' }))
            dot.setAttribute(key, value);
          pattern.append(dot);
        }
        defs.append(pattern);
        svg('rect', { x: box[0], y: box[1], width: box[2], height: box[3], fill: 'url(#' + id + ')',
          'data-grid-spacing': spacing, 'data-visible-grid-spacing': visible, 'pointer-events': 'none' });
      }
      if (box[1] <= 0 && box[1] + box[3] >= 0)
        svg('line', { x1: box[0], x2: box[0] + box[2], y1: 0, y2: 0, class: 'axis' });
      if (box[0] <= 0 && box[0] + box[2] >= 0)
        svg('line', { x1: 0, x2: 0, y1: box[1], y2: box[1] + box[3], class: 'axis' });
    }
    function draw() {
      board.replaceChildren();
      const data = draftView.read(s.sketch),
        r = data.resolved;
      if (r) {
        s.message(t('Fläche') + ' ' + r.area.toFixed(3) + ' mm² · ' + t('Extrusionshöhe') + ' ' + r.height + ' mm');
        $('sketch-variables')
          .querySelectorAll('output')
          .forEach((o, i) => (o.textContent = Number(r.values[s.sketch.variables[i].name]?.toFixed(3))));
      } else s.message(data.error.message, true);
      const points =
        r?.points ??
        (data.geometry ? data.handles.map((handle) => handle.point) : null) ??
        (s.sketch.points ?? []).map((p) => p.map(Number)).filter((p) => p.every(Number.isFinite));
      s.drawPoints = points;
      const box = camera2d.view() ?? camera2d.fit(points, r?.diameter ?? 0);
      if (tabletInput && board.clientWidth > 0 && board.clientHeight > 0) {
        const aspect = board.clientWidth / board.clientHeight;
        const width = Math.max(box[2], box[3] * aspect);
        const height = Math.max(box[3], box[2] / aspect);
        box[0] -= (width - box[2]) / 2;
        box[1] -= (height - box[3]) / 2;
        box[2] = width;
        box[3] = height;
      }
      const extent = Math.min(box[2], box[3]) / 2;
      board.setAttribute('viewBox', box.join(' '));
      drawBackground?.(board);
      if (tabletInput) tabletGrid(box);
      else {
        const step = 10 ** Math.floor(Math.log10(box[2] / 10));
        for (const horizontal of [true, false]) {
          const lo = horizontal ? box[1] : box[0],
            hi = lo + (horizontal ? box[3] : box[2]);
          for (let p = Math.ceil(lo / step) * step; p <= hi; p += step)
            svg('line', {
              x1: horizontal ? box[0] : p,
              y1: horizontal ? p : box[1],
              x2: horizontal ? box[0] + box[2] : p,
              y2: horizontal ? p : box[1] + box[3],
              class: p === 0 ? 'axis' : 'grid',
            });
        }
      }
      if ([2, 3, 4].includes(s.sketch.version))
        s.drawPoints = profileUI.render(extent, { resolved: data.geometry, handles: data.handles }) ?? [];
      else if (r?.kind === 'circle') svg('circle', { cx: 0, cy: 0, r: r.diameter / 2, class: 'contour' });
      else if (points.length)
        svg('polygon', { points: points.map((p) => p[0] + ',' + -p[1]).join(' '), class: 'contour' });
      if (s.sketch.kind === 'polygon')
        points.forEach((p, i) =>
          svg('circle', {
            cx: p[0],
            cy: -p[1],
            r: extent / 80,
            class: 'vertex' + (selected.has(i) ? ' selected' : ''),
            'data-point-index': i,
          }),
        );
      if ([2, 3, 4].includes(s.sketch.version))
        for (const handle of board.querySelectorAll('[data-point-index]'))
          handle.classList.toggle('selected', selected.has(Number(handle.dataset.pointIndex)));
      constraintsUI?.render(data.geometry, data.handles, [...selected], extent);
      const anchor = s.drawPoints[alignmentSource];
      if (anchor)
        svg('circle', { cx: anchor[0], cy: -anchor[1], r: 8 * scalePerPixel(), class: 'sketch-align-anchor' });
      paintMeasurement();
      drawCirclePlacement();
      drawScaleHandles();
      const targets = tool === 'align' ? guideTargets(data) : [];
      guides?.draw(targets, guideReference);
      updateAlignmentHint(targets);
    }
    function point(e) {
      const p = board.createSVGPoint();
      p.x = e.clientX;
      p.y = e.clientY;
      const q = p.matrixTransform(board.getScreenCTM().inverse());
      return [q.x, -q.y];
    }
    const scalePerPixel = () => tabletInput
      ? 1 / (board.getScreenCTM()?.a || 1)
      : camera2d.view()[2] / Math.max(1, board.getBoundingClientRect().width);
    const tolerance = () => scalePerPixel() * 9;
    function snapResult(p, exclude, pointerType, gridMode) {
      const grid = $('sketch-grid');
      const pointSnap = !tabletInput || grid.dataset.pointSnap !== 'false';
      const midpoints = pointSnap && [2, 3, 4].includes(s.sketch.version) ? draftView.read(s.sketch).midpoints : undefined;
      return sketchSnap(p, {
        points: pointSnap ? (s.drawPoints ?? []) : [],
        midpoints,
        grid: tabletInput ? (grid.dataset.gridSnap === 'false' ? 0 : tabletGridSpacing()) : Number(grid.value),
        gridMode: gridMode ?? (tabletInput ? grid.dataset.mode ?? 'corners' : 'corners'),
        tolerance: tolerance(),
        gridTolerance: tabletInput && pointerType === 'touch' ? Infinity : undefined,
        exclude,
      });
    }
    const snap = (p, exclude, pointerType) => snapResult(p, exclude, pointerType).point;
    function restoreDraft(direction) {
      clearMoveReadout();
      s.sketch = draftHistory[direction]();
      constraintsUI?.restore();
      selected.clear();
      profileUI?.reset();
      $('sketch-kind').value = s.sketch.kind;
      fields();
      changed({ record: false });
    }
    if (tabletInput) $('sketch-grid').oninput = $('sketch-grid').onchange = draw;
    $('sketch-undo').onclick = () => restoreDraft('undo');
    $('sketch-redo').onclick = () => restoreDraft('redo');
    $('sketch-tool').onchange = () => {
      if (tool === 'draw' && $('sketch-tool').value !== 'draw' && $('sketch-profile-shape').value === 'circle3')
        profileUI.reset();
      tool = $('sketch-tool').value;
      scaleSelection = undefined;
      board.dataset.tool = tool;
      showMeasurement(null);
      clearMoveReadout();
      alignmentSource = undefined;
      guideReference = undefined;
      choosingReference = false;
      updateAlignmentHint();
      draw();
    };
    $('sketch-fit').onclick = () => {
      const r = draftView.read(s.sketch).resolved;
      camera2d.fit(
        [...(r?.points ?? s.drawPoints ?? []), ...(s.sketch.version === 4 ? (s.drawPoints ?? []) : [])],
        r?.diameter ?? 0,
        { minimum: s.sketch.version === 4 ? 1 : 50 },
      );
      draw();
    };
    $('sketch-expand').onclick = () => {
      $('modal').classList.toggle('sketch-expanded');
      $('sketch-expand').textContent = $('modal').classList.contains('sketch-expanded') ? 'Verkleinern' : 'Vergrößern';
    };
    board.onwheel = (e) => {
      e.preventDefault();
      const p = point(e);
      camera2d.zoom(Math.exp(e.deltaY * 0.001), [p[0], -p[1]]);
      draw();
    };
    board.oncontextmenu = (e) => e.preventDefault();
    board.onkeydown = (e) => {
      if (e.key === 'Escape' && tool === 'draw' && profileUI.circlePlacement()?.points.length) {
        e.preventDefault();
        e.stopPropagation();
        profileUI.reset();
        draw();
      } else if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        e.stopPropagation();
        restoreDraft(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo');
      }
    };
    function drawingGesture(gesture, e) {
      const origin = snapResult(gesture.p, [], e.pointerType);
      const profile = [2, 3, 4].includes(s.sketch.version);
      const shape = profile ? $('sketch-profile-shape').value : s.sketch.kind;
      // Use the same grid for both corners so a touch-drawn rectangle never mixes the two lattices.
      const endGrid = tabletInput && e.pointerType === 'touch' && ['rectangle', 'roundrect'].includes(shape)
        ? {grid: 'corners', 'grid-center': 'centers'}[origin.kind]
        : undefined;
      const end = snapResult(point(e), [], e.pointerType, endGrid).point;
      return { profile, shape, origin: origin.point, end };
    }

    function showMeasurement(measurement) {
      drawingMeasurement = measurement;
      onDrawingDimensions?.(measurement);
      paintMeasurement();
    }
    function paintMeasurement() {
      drawingPreview.remove();
      const measured = drawingMeasurement;
      if (measured && !measured.resize && measured.values.dx === undefined && !measured.scaling) {
        const [x, y] = measured.start, [ex, ey] = measured.end;
        const preview = measured.values.radius !== undefined
          ? ['circle', { cx: x, cy: -y, r: measured.values.radius }]
          : measured.values.length !== undefined
            ? ['line', { x1: x, y1: -y, x2: ex, y2: -ey }]
            : ['rect', { x: Math.min(x, ex), y: -Math.max(y, ey), width: Math.abs(ex - x), height: Math.abs(ey - y) }];
        const element = document.createElementNS(ns, preview[0]);
        for (const [name, value] of Object.entries(preview[1])) element.setAttribute(name, String(value));
        drawingPreview.replaceChildren(element);
        board.append(drawingPreview);
      }
      canvasDimensions.render(measured);
    }
    function showLiveDrawingSize(e) {
      if (start.pan || start.tool !== 'draw') return;
      const { shape, origin, end } = drawingGesture(start, e);
      const from = shape === 'line' ? profileUI.lineStart(origin) : origin;
      if (drawingMeasurement?.shape === shape && !drawingMeasurement.resize &&
          from.every((value, axis) => value === drawingMeasurement.start[axis]) &&
          end.every((value, axis) => value === drawingMeasurement.end[axis])) return;
      const values = drawingSize(shape, from, end);
      if (values) showMeasurement({ shape, start: from, end, values });
    }

    function showDrawnSize(target) {
      const shape = target.ids ? $('sketch-profile-shape').value : s.sketch.kind;
      if (state !== s || start || tool !== 'draw' || (shape !== target.shape && !(shape === 'circle3' && target.shape === 'circle'))) return;
      const data = draftView.read(s.sketch);
      const measured = drawnMeasurement(target, data);
      if (!measured || Object.values(measured.values).some((value) => !Number.isFinite(value) || value <= 0)) return;
      const ticket = s.ticket;
      showMeasurement({
        ...measured,
        shape: target.shape,
        direction: target.direction,
        async resize(key, value) {
          if (state !== s || ticket !== s.ticket || start) throw Error('Die Zeichnung wurde inzwischen geändert.');
          const draft = resizeDrawnShape(s.sketch, target, data, key, value);
          if (draft.version >= 3) {
            showMeasurement(null);
            if (!await constraintsUI.solve({ draft, affected: target.ids })) {
              if (state !== s || ticket !== s.ticket || start) return;
              showDrawnSize(target);
              throw Error('Das Maß passt nicht zu den vorhandenen Skizzenbedingungen.');
            }
          } else {
            s.sketch = draft;
            fields();
            changed();
          }
          if (target.shape === 'line') {
            const line = draftView.read(s.sketch).geometry?.elements.find((element) => element.id === target.ids[0]);
            if (line) profileUI.continueLineAt(line.end);
          }
          showDrawnSize(target);
        },
      });
    }

    function drawScaleHandles() {
      board.querySelectorAll('.sketch-scale-handle').forEach((node) => node.remove());
      if (tool !== 'scale' || !scaleSelection) return;
      const radius = 5 * scalePerPixel();
      for (const [x, y] of sketchScaleHandles(scaleSelection, draftView.read(s.sketch))) {
        svg('rect', { x: x - radius, y: -y - radius, width: 2 * radius, height: 2 * radius, class: 'sketch-scale-handle' });
      }
    }
    function startScaleGesture(gesture) {
      const data = draftView.read(s.sketch);
      const target = sketchScaleTarget(s.sketch, data, gesture.p, tolerance());
      scaleSelection = target;
      if (!target) {
        s.message('Einen Kreis oder ein achsenparalleles Rechteck wählen.');
        draw();
        return;
      }
      const measured = drawnMeasurement(target, data);
      const canDrag = target.shape === 'circle'
        ? Math.abs(Math.hypot(gesture.p[0] - measured.start[0], gesture.p[1] - measured.start[1]) - measured.values.radius) <= tolerance()
        : sketchScaleHandles(target, data).some(([x, y]) => Math.hypot(x - gesture.p[0], y - gesture.p[1]) <= tolerance());
      gesture.scale = { target, data, canDrag, group: Symbol('sketch scale') };
      draw();
    }
    function calculateScale(base, target, values) {
      const prepared = prepareSketchScale(base, target, draftView.read(base));
      let draft = prepared.sketch;
      for (const [key, value] of Object.entries(values)) {
        draft = resizeSketchScaleTarget(draft, prepared.target, draftView.read(draft), key, value);
      }
      return { draft, target: prepared.target };
    }
    async function commitScale(draft, target, group) {
      if (draft.version >= 3) {
        const expected = draftView.read(draft);
        return constraintsUI.solve({
          draft, affected: target.ids, historyGroup: group,
          validate: (solved) => assertSketchScaleMaintained(expected, draftView.read(solved)),
        });
      }
      s.sketch = draft;
      $('sketch-kind').value = draft.kind;
      fields();
      changed({ historyGroup: group });
      return true;
    }
    function showScaleDimensions(target, group) {
      if (state !== s || start || tool !== 'scale') return;
      const measured = sketchScaleMeasurement(target, draftView.read(s.sketch));
      if (!measured) return;
      const ticket = s.ticket;
      const measurement = {
        ...measured,
        async resize(key, value) {
          if (state !== s || start || tool !== 'scale' || s.ticket !== ticket)
            throw Error('Die Zeichnung wurde inzwischen geändert.');
          if (constraintsUI?.busy()) throw Error('Die Skizzenbedingungen werden noch gelöst.');
          if (value === measured.values[key]) return;
          const { draft, target: next } = calculateScale(s.sketch, target, { [key]: value });
          const accepted = await commitScale(draft, next, group);
          showScaleDimensions(accepted ? next : target, group);
          if (!accepted) throw Error('Die vorhandenen Skizzenbedingungen verhindern dieses Zielmaß.');
        },
      };
      scaleSelection = target;
      showMeasurement(measurement);
      drawScaleHandles();
    }
    function drawCirclePlacement(cursor) {
      board.querySelectorAll('.sketch-circle-placement').forEach((node) => node.remove());
      const placement = tool === 'draw' && profileUI?.circlePlacement(cursor);
      if (!placement) return;
      for (const [x, y] of placement.points) {
        svg('circle', { cx: x, cy: -y, r: 4 * scalePerPixel(), class: 'sketch-circle-placement sketch-snap-guide' });
      }
      if (placement.preview) {
        const { center, radius } = placement.preview;
        svg('circle', { cx: center[0], cy: -center[1], r: radius, class: 'sketch-circle-placement sketch-drawing-preview' });
      }
    }
    function movedDraft(gesture, delta) {
      if (delta.every((distance) => distance === 0)) return structuredClone(gesture.before);
      if (gesture.rectangle) {
        gesture.dragSource = legacyRectangleProfile(gesture.before);
        gesture.drag = profileHandles(gesture.dragSource, cadSketchExpression).map((_, index) => index);
      }
      const source = gesture.dragSource ?? gesture.before;
      return source.version >= 2
        ? moveProfilePoints(source, gesture.drag, delta, cadSketchExpression)
        : moveSketchPoints(source, gesture.drag, delta);
    }
    function showMoveDimensions(gesture, delta, editable) {
      const origin = gesture.measureOrigin ?? gesture.p;
      const ticket = s.ticket;
      const measurement = {
        start: origin,
        end: origin.map((value, axis) => value + delta[axis]),
        values: { dx: delta[0], dy: delta[1] },
      };
      if (editable) {
        measurement.resize = async (key, value) => {
          if (state !== s || ticket !== s.ticket || start || tool !== gesture.activeTool)
            throw Error('Die Zeichnung wurde inzwischen geändert.');
          if (constraintsUI?.busy()) throw Error('Die Skizzenbedingungen werden noch gelöst.');
          const next = [...delta];
          next[key === 'dx' ? 0 : 1] = value;
          if (next.every((distance, axis) => distance === delta[axis])) return;
          const draft = movedDraft(gesture, next);
          if (draft.version >= 3) {
            const accepted = await constraintsUI.solve({
              draft, historyGroup: gesture,
              validate: (solved) => {
                const actual = measuredDelta(gesture.measure, next, solved);
                if (actual.some((distance, axis) => Math.abs(distance - next[axis]) > 1e-5))
                  throw Error('Die vorhandenen Skizzenbedingungen verhindern diesen Zielversatz.');
              },
            });
            if (state !== s || start || tool !== gesture.activeTool) return;
            showMoveDimensions(gesture, accepted ? measuredDelta(gesture.measure, next) : delta, true);
            if (!accepted) throw Error('Der Versatz passt nicht zu den vorhandenen Skizzenbedingungen.');
          } else {
            s.sketch = draft;
            if (gesture.dragSource) $('sketch-kind').value = draft.kind;
            fields();
            changed({ historyGroup: gesture });
            showMoveDimensions(gesture, next, true);
          }
        };
      }
      showMeasurement(measurement);
    }
    function clearMoveReadout() {
      clearTimeout(moveReadoutTimer);
      movement.clear();
    }
    function finishMoveReadout(delta) {
      if (!delta?.some((distance) => Math.abs(distance) > 1e-8)) return;
      clearTimeout(moveReadoutTimer);
      movement.show(delta, { active: false });
      moveReadoutTimer = setTimeout(() => movement.clear(), 4200);
    }
    function guideTargets(data = draftView.read(s.sketch), handles = selected) {
      return guides && !s.linked ? sketchGuideTargets(s.sketch, data, handles, contourGroups) : [];
    }
    function expandGroupedHandles(data, handles) {
      if (!contourGroups.length) return handles;
      const groups = guideTargets(data, handles).filter(target => target.group);
      return [...new Set([...handles, ...sketchGuideHandles(data, groups)])];
    }
    function updateAlignmentHint(targets = []) {
      alignment.hidden = tool !== 'align';
      referenceButton.hidden = targets.length < 2;
      if (!referenceButton.hidden) {
        referenceButton.textContent = t(guideReference === undefined ? 'Feste Referenz wählen' : 'Referenz lösen');
        referenceButton.setAttribute('aria-pressed', String(choosingReference || guideReference !== undefined));
        if (choosingReference || alignmentSource === undefined) {
          alignHint.textContent = t(choosingReference ? 'Kontur oder Gruppe als Referenz antippen.'
            : guideReference !== undefined ? 'Referenz bleibt fest. Einen Ausrichtpunkt antippen.' : 'Einen Ausrichtpunkt antippen.');
          return;
        }
      }
      alignHint.textContent = t(alignmentSource === undefined ? 'Punkt an der zu verschiebenden Kontur wählen.'
        : 'Bezugspunkt oder Ursprung wählen.');
    }
    function nearestPoint(p, distance = tolerance()) {
      let nearest, best = distance;
      for (const [index, point] of (s.drawPoints ?? []).entries()) {
        const separation = Math.hypot(point[0] - p[0], point[1] - p[1]);
        if (separation <= best) {
          nearest = index;
          best = separation;
        }
      }
      return nearest;
    }
    function insidePolygon(points, [x, y]) {
      if (!Array.isArray(points) || points.length < 3) return false;
      let inside = false;
      for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
        const a = points[index],
          b = points[previous];
        if ((a[1] > y) !== (b[1] > y) &&
          x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])
          inside = !inside;
      }
      return inside;
    }
    function contourIndices(source) {
      if (s.sketch.version >= 2)
        return sketchContourHandles(s.sketch, draftView.read(s.sketch).handles, source);
      return s.sketch.kind === 'polygon' ? (s.drawPoints ?? []).map((_, index) => index) : [];
    }
    function measureHandle(index) {
      const handle = draftView.read(s.sketch).handles[index];
      return handle && { point: handle.point, reference: handle.references[0] };
    }
    function measuredDelta(handle, fallback, sketch = s.sketch) {
      if (!handle?.reference) return fallback;
      const { id, field } = handle.reference;
      const next = draftView.read(sketch).handles.find(
        (point) => point.references.some((ref) => ref.id === id && ref.field === field),
      );
      return next ? sketchMoveDelta(handle.point, next.point) : fallback;
    }
    async function applyAlignment(p) {
      if (aligning) return;
      const hit = nearestPoint(p);
      if (choosingReference) {
        const data = draftView.read(s.sketch);
        const loop = sketchContourAt(s.sketch, data, p);
        const ids = data.handles[hit]?.references.map(ref => ref.id) ?? [];
        const target = guideTargets(data).find(candidate =>
          candidate.members.includes(loop) || candidate.ids.some(id => ids.includes(id)));
        if (!target) {
          alignHint.textContent = t('Eine der ausgewählten Konturen oder Gruppen antippen.');
          return;
        }
        guideReference = target.members[0];
        choosingReference = false;
        draw();
        return;
      }
      if (alignmentSource === undefined) {
        if (hit === undefined || !contourIndices(hit).length) {
          alignHint.textContent = t('Punkt einer bearbeitbaren Kontur wählen.');
          return;
        }
        alignmentSource = hit;
        updateAlignmentHint();
        draw();
        return;
      }
      const target = hit ?? (Math.hypot(...p) <= tolerance() ? [0, 0] : undefined);
      const source = alignmentSource;
      const indices = selected.size > 1 && selected.has(source) ? [...selected] : contourIndices(source);
      const tracked = measureHandle(source);
      try {
        const result = alignSketchPoints(s.sketch, {
          points: s.drawPoints, source, target, axes: axes.value, selected: indices,
        }, cadSketchExpression);
        if (s.sketch.version >= 3) {
          aligning = true;
          alignmentSource = undefined;
          selected.clear();
          if (!await constraintsUI.solve({ draft: result.sketch })) {
            alignHint.textContent = t('Ausrichtung passt nicht zu den vorhandenen Skizzenbedingungen.');
            return;
          }
        } else {
          s.sketch = result.sketch;
          selected.clear();
          fields();
          changed();
        }
        if (state === s && tool === 'align') finishMoveReadout(measuredDelta(tracked, result.delta));
      } catch (error) {
        alignHint.textContent = error.message;
      } finally {
        aligning = false;
      }
    }

    async function applyGuide(axis, edge) {
      if (aligning || tool !== 'align') return;
      const targets = guideTargets();
      if (targets.length < 2) return;
      aligning = true;
      try {
        const draft = alignSketchGuides(s.sketch, targets, axis, edge, guideReference);
        if (!draft) return;
        const expected = resolveSketchProfile(draft, cadSketchExpression, { geometryOnly: true });
        if (draft.version >= 3) {
          const validate = result => {
            const actual = resolveSketchProfile(result, cadSketchExpression, { geometryOnly: true });
            if (expected.elements.some((element, index) => {
              const next = actual.elements[index];
              return element.id !== next?.id || profilePointFields(element).some(field =>
                element[field].some((value, coordinate) => Math.abs(value - next[field][coordinate]) > 1e-6)) ||
                (element.type === 'circle' && Math.abs(element.radius - next.radius) > 1e-6);
            })) throw Error(t('Skizzenbedingungen verhindern diese Ausrichtung.'));
          };
          if (!await constraintsUI.solve({ draft, validate })) return;
        } else {
          s.sketch = draft;
          fields();
          changed();
        }
        selected = new Set(sketchGuideHandles(draftView.read(s.sketch), targets));
        if (state === s) draw();
      } catch (error) {
        alignHint.textContent = error.message;
        s.message(error.message, true);
      } finally {
        aligning = false;
      }
    }

    board.onpointerdown = (e, pointDrag = false) => {
      if (!pointDrag && ![0, 1].includes(e.button)) return;
      e.preventDefault();
      board.focus({ preventScroll: true });
      const gestureTool = pointDrag ? 'select' : tool;
      const p = point(e),
        pan = s.linked || (!pointDrag && e.button === 1) || gestureTool === 'pan';
      if (!pan && constraintsUI?.busy()) return;
      clearMoveReadout();
      if (!pan && gestureTool === 'align') {
        void applyAlignment(p);
        return;
      }
      start = {
        p, screen: [e.clientX, e.clientY], pan, tool: gestureTool, activeTool: tool,
        before: structuredClone(s.sketch), measurementBefore: drawingMeasurement, scaleBefore: scaleSelection, moved: false,
      };
      if (!pan && gestureTool === 'scale') startScaleGesture(start);
      const data = draftView.read(s.sketch);
      const pointHit = pan ? undefined : nearestPoint(p);
      const legacyRectangle = !pan && s.sketch.kind === 'rectangle' &&
        (gestureTool === 'move' ||
          (gestureTool === 'select' && !pointDrag && !e.shiftKey && !e.ctrlKey)) &&
        (pointHit !== undefined || insidePolygon(data.resolved?.points, p));
      const legacyCircle = !pan && s.sketch.kind === 'circle' &&
        ((pointDrag && Math.hypot(...p) <= tolerance()) || (gestureTool === 'move' &&
          (Math.hypot(...p) <= tolerance() || e.target?.closest?.('.contour:not(.contour-open)'))));
      if (legacyRectangle) {
        start.rectangle = true;
        start.drag = [0, 1, 2, 3];
        start.measureOrigin = [0, 0];
        if (gestureTool === 'select') start.contour = true;
        selected.clear();
        if (gestureTool === 'select') constraintsUI?.clearElementSelection();
      } else if (legacyCircle) {
        if (pointDrag) start.p = [0, 0];
        start.measureOrigin = [0, 0];
        start.drag = [0];
        start.dragSource = profileFromLegacy(start.before, legacyCircle);
        selected.clear();
      } else if (!pan && gestureTool === 'move') {
        const contour = pointHit === undefined ? sketchContourAt(s.sketch, data, p) : null;
        const indices = contour ? sketchContourDragHandles(s.sketch, data, contour) : [];
        if (indices.length) {
          start.drag = indices;
          start.measure = measureHandle(indices[0]);
        } else {
          const anchor = pointHit ?? (e.target?.closest?.('.contour:not(.contour-open)')
            ? outerSketchContourAnchor(s.sketch, data.handles)
            : undefined);
          if (anchor !== undefined) {
            start.drag = contourIndices(anchor);
            start.measure = measureHandle(anchor);
            if (pointHit !== undefined) start.p = [...s.drawPoints[pointHit]];
          }
        }
        if (tabletInput && selected.size > 1 && start.drag?.some(index => selected.has(index))) {
          start.drag = [...selected];
        }
        if (start.drag?.length) start.drag = expandGroupedHandles(data, start.drag);
      } else if (!pan && gestureTool === 'select') {
        const hits = (s.drawPoints ?? [])
            .map((q, i) => ({ i, d: Math.hypot(q[0] - p[0], q[1] - p[1]) }))
            .filter((q) => q.d <= tolerance())
            .sort((a, b) => a.d - b.d),
          hit = hits[0]?.i;
        if (!e.shiftKey && !e.ctrlKey) constraintsUI?.clearElementSelection();
        if (hit !== undefined && (s.sketch.kind === 'polygon' || [2, 3, 4].includes(s.sketch.version))) {
          if (pointDrag) selected = new Set([hit]);
          else if (e.shiftKey || e.ctrlKey) {
            if (selected.has(hit)) selected.delete(hit);
            else selected.add(hit);
          } else if (!selected.has(hit)) selected = new Set([hit]);
          if (!pointDrag && selected.has(hit)) selected = new Set(expandGroupedHandles(data, [...selected]));
          start.p = [...s.drawPoints[hit]];
          start.drag = [...selected];
          start.measure = measureHandle(hit);
        } else if (!e.shiftKey && !e.ctrlKey) {
          if (!pointDrag && hit === undefined) {
            const contour = sketchContourAt(s.sketch, data, p);
            const indices = contour ? sketchContourDragHandles(s.sketch, data, contour) : [];
            if (indices.length) {
              start.drag = tabletInput && selected.size > 1 && indices.some(index => selected.has(index))
                ? [...selected] : indices;
              start.drag = expandGroupedHandles(data, start.drag);
              if (start.drag.length > indices.length && !start.drag.some(index => selected.has(index))) {
                selected = new Set(start.drag);
              }
              start.contour = true;
              start.measure = measureHandle(indices[0]);
            }
          }
          if (!start.drag || !start.drag.some(index => selected.has(index))) selected.clear();
        }
        draw();
      }
      if (start.drag?.length) start.measureOrigin ??= start.measure?.point ?? start.p;
      if (e.pointerId !== undefined) board.setPointerCapture(e.pointerId);
      if (!pan) showMeasurement(null);
      showLiveDrawingSize(e);
    };
    board.onpointermove = (e) => {
      if (!start) {
        if (tool === 'draw') drawCirclePlacement(snap(point(e), [], e.pointerType));
        return;
      }
      if (start.pan) {
        const scale = scalePerPixel();
        camera2d.pan((start.screen[0] - e.clientX) * scale, (start.screen[1] - e.clientY) * scale);
        start.screen = [e.clientX, e.clientY];
        draw();
        return;
      }
      if (start.tool === 'scale') {
        if (!start.scale?.canDrag || (!start.moved && Math.hypot(e.clientX - start.screen[0], e.clientY - start.screen[1]) < 3)) return;
        const { target, data } = start.scale;
        try {
          const values = sketchScaleDrag(target, data, point(e), start.p);
          const next = calculateScale(start.before, target, values);
          start.scale.next = next;
          start.moved = true;
          s.sketch = next.draft;
          scaleSelection = next.target;
          changed({ record: false });
          const dimensions = sketchScaleMeasurement(next.target, draftView.read(next.draft));
          showMeasurement({ ...dimensions, scaling: true });
          s.message('');
        } catch (error) {
          s.message(error.message, true);
        }
        return;
      }
      if (start.drag?.length) {
        if (start.contour && !start.moved &&
          Math.hypot(e.clientX - start.screen[0], e.clientY - start.screen[1]) < 3) return;
        const p = snap(point(e), start.drag, e.pointerType),
          delta = sketchMoveDelta(start.p, p);
        if (delta.every((value, axis) => value === (start.delta?.[axis] ?? 0))) return;
        try {
          s.sketch = movedDraft(start, delta);
          start.moved = true;
          start.delta = delta;
          changed({ record: false });
          showMoveDimensions(start, delta, false);
        } catch (error) {
          s.message(error.message, true);
        }
        return;
      }
      showLiveDrawingSize(e);
    };
    board.onpointerup = (e) => {
      if (!start) return;
      const gesture = start;
      start = null;
      if (gesture.pan) return;
      showMeasurement(null);
      if (gesture.tool === 'scale') {
        if (!gesture.scale) return;
        const { target, group, next } = gesture.scale;
        if (!next) {
          showScaleDimensions(target, group);
          return;
        }
        if (next.draft.version >= 3) {
          s.sketch = gesture.before;
          draftView.invalidate();
        }
        void commitScale(next.draft, next.target, group).then((accepted) => {
          showScaleDimensions(accepted ? next.target : target, group);
        });
        return;
      }
      if (gesture.tool === 'select' || gesture.tool === 'move') {
        if (gesture.moved) {
          if (s.sketch.version >= 3) {
            const activeTool = tool;
            movement.clear();
            void constraintsUI.solve({ before: gesture.before, historyGroup: gesture }).then((ok) => {
              if (ok && state === s && !start && tool === activeTool)
                showMoveDimensions(gesture, measuredDelta(gesture.measure, gesture.delta), true);
            });
            return;
          }
          draftHistory.record(s.sketch, gesture);
          if (gesture.dragSource) $('sketch-kind').value = s.sketch.kind;
          fields();
          changed({ record: false });
          showMoveDimensions(gesture, gesture.delta, true);
        }
        return;
      }
      const { profile, shape, origin, end } = drawingGesture(gesture, e);
      const showSize = ['line', 'construction', 'circle', 'circle3', 'rectangle'].includes(shape);
      const direction = end.map((value, axis) => value < origin[axis] ? -1 : 1);
      if (profile) {
        const ids = profileUI.pointerUp(origin, end);
        if (shape === 'circle3') drawCirclePlacement();
        const solved = s.sketch.version >= 3 ? constraintsUI.solve() : null;
        if (showSize && ids) {
          const target = { shape: shape === 'circle3' ? 'circle' : shape, ids, direction };
          if (solved) void solved.then((ok) => { if (ok) showDrawnSize(target); });
          else showDrawnSize(target);
        }
        return;
      }
      if (s.sketch.kind === 'polygon') {
        if (s.sketch.points.length >= 128) {
          s.message('Geschlossene Kontur: höchstens 128 Punkte.', true);
          return;
        }
        s.sketch.points.push(end.map((v) => String(Number(v.toFixed(8)))));
      } else if (s.sketch.kind === 'rectangle') {
        s.sketch.dimensions.width = String(Number(Math.max(0.01, Math.abs(end[0] - origin[0])).toFixed(8)));
        s.sketch.dimensions.depth = String(Number(Math.max(0.01, Math.abs(end[1] - origin[1])).toFixed(8)));
      } else
        s.sketch.dimensions.diameter = String(
          Number(Math.max(0.01, 2 * Math.hypot(end[0] - origin[0], end[1] - origin[1])).toFixed(8)),
        );
      fields();
      changed();
      if (showSize) showDrawnSize({ shape });
    };
    board.onpointercancel = () => {
      const gesture = start;
      start = null;
      showMeasurement(null);
      clearMoveReadout();
      scaleSelection = gesture?.scaleBefore;
      if (gesture?.moved) {
        s.sketch = gesture.before;
        fields();
        changed({ record: false });
      } else if (gesture?.measurementBefore) {
        showMeasurement(gesture.measurementBefore);
        drawScaleHandles();
      }
    };
    if (tabletInput) {
      const unbind = tabletInput({
        board, point, camera: camera2d, draw, snap, toolControl: $('sketch-tool'),
        snapTarget(p) {
          const target = snapResult(p);
          if (target.kind !== 'endpoint' || s.sketch.version < 2) return target;
          const handle = draftView.read(s.sketch).handles.find(({ point }) =>
            point[0] === target.point[0] && point[1] === target.point[1]);
          return handle?.references.some(({ field }) => field === 'center')
            ? { ...target, kind: 'center' } : target;
        },
        undo: () => { if (draftHistory.state().undo > 0) restoreDraft('undo'); },
        selectFrame(first, last) {
          if (s.linked || tool !== 'select' || constraintsUI.busy()) return;
          const data = draftView.read(s.sketch);
          selected = new Set(expandGroupedHandles(data, sketchFrameHandles(s.sketch, data, first, last)));
          constraintsUI.clearElementSelection();
          draw();
        },
        acceptPenShape(shape, offerDirection) {
          if (s.linked) return false;
          const elementId = profileUI.appendRecognizedShape(shape);
          if (!elementId) return false;
          const offer = () => {
            if (state !== s || shape.type !== 'line') return;
            const line = draftView.read(s.sketch).geometry?.elements.find((element) => element.id === elementId);
            if (!line) return;
            const ticket = s.ticket;
            offerDirection({
              line,
              isCurrent: () => state === s && s.ticket === ticket,
              apply: (direction) => constraintsUI.addLineDirection(elementId, direction),
            });
          };
          if (s.sketch.version >= 3) void constraintsUI.solve().then((ok) => { if (ok) offer(); });
          else offer();
          return true;
        },
      });
      const previousDispose = s.dispose;
      s.dispose = () => {unbind();previousDispose();};
    }
    $('sketch-kind').onchange = () => {
      const kind = $('sketch-kind').value;
      if (kind === 'profile') {
        profileUI.enable();
        return;
      }
      if ([2, 3, 4].includes(s.sketch.version))
        s.sketch = structuredClone((mesh ? defaultSketch : defaultCadSketch)(kind));
      else s.sketch.kind = kind;
      profileUI.reset();
      selected.clear();
      fields();
      changed();
    };
    $('sketch-clear').onclick = () => {
      if ([2, 3, 4].includes(s.sketch.version)) {
        s.sketch.elements = [];
        s.sketch.loops = [];
        if (s.sketch.version >= 3) s.sketch.constraints = [];
        profileUI.reset();
        selected.clear();
        fields();
        constraintsUI?.restore();
        changed({ solved: true });
        return;
      }
      s.sketch.kind = 'polygon';
      s.sketch.points = [];
      $('sketch-kind').value = 'polygon';
      fields();
      changed();
    };
    $('sketch-last').onclick = () => {
      if ([2, 3, 4].includes(s.sketch.version)) {
        profileUI.removeLast();
        return;
      }
      s.sketch.points.pop();
      pointFields();
      changed();
    };
    $('sketch-variable-add').onclick = () => {
      if (s.sketch.variables.length >= 40) return;
      let i = 1;
      while (s.sketch.variables.some((v) => v.name === 'mass' + i)) i++;
      s.sketch.variables.push({ name: 'mass' + i, value: '10' });
      variables();
      changed();
    };
    function renderPreview(records) {
      disposePreview();
      const width = Math.max(1, mount.clientWidth),
        height = 170;
      if (!renderer) {
        renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        mount.append(renderer.domElement);
      }
      renderer.setSize(width, height);
      scene = new THREE.Scene();
      scene.background = new THREE.Color('#1c2a36');
      scene.add(new THREE.HemisphereLight(0xffffff, 0x556677, 3));
      for (const record of records) {
        const data = record.mesh,
          g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(data.vertices ?? data.verts, 3));
        if (data.normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3));
        g.setIndex(data.triangles);
        if (!data.normals) g.computeVertexNormals();
        const mesh = new THREE.Mesh(
          g,
          new THREE.MeshStandardMaterial({ color: record.color ?? '#ee9b39', roughness: 0.7, side: THREE.DoubleSide }),
        );
        mesh.matrixAutoUpdate = false;
        mesh.matrix.fromArray(record.transform);
        scene.add(mesh);
        meshes.push(mesh);
      }
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3();
      for (const mesh of meshes) box.union(new THREE.Box3().setFromObject(mesh));
      const center = box.getCenter(new THREE.Vector3()),
        radius = Math.max(0.01, box.getSize(new THREE.Vector3()).length() / 2),
        distance = radius * 3.3;
      camera = new THREE.PerspectiveCamera(42, width / height, Math.max(0.0001, radius / 1000), distance * 20);
      camera.up.set(0, 0, 1);
      camera.position.copy(center).add(new THREE.Vector3(1, -1, 1).normalize().multiplyScalar(distance));
      controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(center);
      controls.update();
      const render = () => {
        if (state === s) renderer.render(scene, camera);
      };
      controls.addEventListener('change', render);
      render();
      mount.style.opacity = '1';
    }
    function proposalTarget(proposal) {
      const alias = s.attachment
        ? (proposal.selectedIds?.[0] ?? proposal.aliases?.attachment)
        : mesh
          ? proposal.selectedIds?.[0]
          : (proposal.aliases?.sketch ?? proposal.selectedTargets?.[0] ?? s.target ?? proposal.selectedIds?.[0]);
      if (!alias) throw Error('Ziel der Skizzenvorschau fehlt.');
      return typeof alias === 'string' ? { rootId: alias, path: [] } : alias;
    }
    async function preview({ unlink = false } = {}) {
      if (state !== s || s.running || constraintsUI?.busy()) return;
      if (s.sketch.version >= 3 && !(await constraintsUI.solve())) return;
      if (controller.revision() !== s.revision) throw Error('Modell geändert. Skizze erneut öffnen.');
      const editTarget = s.linked ? s.target : profileUI.asCopy() ? null : s.target,
        resolved = (mesh ? resolveSketch : resolveCadSketch)(s.sketch);
      changed();
      s.unlink = unlink;
      const ticket = ++s.ticket;
      s.running = true;
      s.abort = new AbortController();
      $('sketch-preview').disabled = true;
      s.message(
        unlink
          ? 'Verknüpfung lösen wird vorbereitet …'
          : s.linked
            ? 'Verknüpfte Kontur wird ausdrücklich aktualisiert …'
            : mesh
              ? 'Netzskizze wird berechnet …'
              : 'Native Skizze wird berechnet …',
      );
      try {
        const attachmentOperation = s.attachment
          ? {
              ...(mesh ? { type: 'mesh-sketch-attachment' } : { kind: 'sketchAttachment' }),
              ...s.attachment,
              sketch: s.sketch,
              mode: $('sketch-attachment-mode').value,
              overlap: Number($('sketch-attachment-overlap').value),
            }
          : null;
        const request = s.linked
          ? unlink
            ? { action: 'unlink', ids: [s.link.id] }
            : s.link
              ? { action: 'update', ids: [s.link.id], edits: [{ target: s.target, sketch: s.sketch }] }
              : {
                  action: 'create',
                  ...s.imported.linkedContour,
                  name: s.imported.name,
                  height: resolved.height,
                  targetSketch: s.sketch,
                }
          : null;
        const proposal = request
          ? await controller.previewContourLinks(request, {
              revision: s.revision,
              label: unlink
                ? 'Konturverknüpfung lösen'
                : s.link
                  ? 'Verknüpfte Kontur aktualisieren'
                  : 'Verknüpfte Kontur erstellen',
              signal: s.abort.signal,
            })
          : await controller.preview(
              attachmentOperation ??
                (mesh
                  ? editTarget
                    ? {
                        type: 'mesh-source-edit',
                        id: editTarget.rootId,
                        path: meshAddress?.path ?? [],
                        set: { sketch: s.sketch },
                      }
                    : {
                        type: 'mesh-create-source',
                        shape: 'sketch',
                        sketch: s.sketch,
                        ...(s.template ? { name: s.template.name } : {}),
                        frame: commonFrame(controller.readSnapshot()),
                      }
                  : {
                      kind: 'batch',
                      commands: [
                        {
                          op: 'sketch',
                          as: 'sketch',
                          sketch: s.sketch,
                          ...(s.template ? { name: s.template.name } : {}),
                          ...(s.imported
                            ? { name: s.imported.name ?? 'Übernommene CAD-Kontur', frame: s.imported.frame }
                            : {}),
                          ...(editTarget ? { target: editTarget } : {}),
                        },
                      ],
                    }),
              { revision: s.revision, label: 'Native Skizze extrudieren' },
            );
        if (state !== s || ticket !== s.ticket) {
          controller.discard(proposal.previewId);
          return;
        }
        s.proposal = proposal;
        const target = proposalTarget(proposal),
          id = target.rootId;
        s.resultTarget = target;
        if (unlink) {
          $('sketch-apply').disabled = false;
          $('sketch-apply').textContent = 'Verknüpfung lösen';
          s.message(
            'Vorschau bereit: Die fertig berechnete Geometrie bleibt erhalten. Entwurfsmaße werden dabei nicht übernommen.',
          );
          return proposal;
        }
        if (s.linked && proposal.contourReport?.affectedIds?.length === 0) {
          $('sketch-apply').disabled = false;
          s.message('Kontur und freie Zielmaße sind bereits aktuell. Geprüfte Vorschau ohne Geometrieänderung bereit.');
          return proposal;
        }
        const display = proposal.preparedView ?? (await controller.display(proposal.project));
        if (state !== s || ticket !== s.ticket) return;
        const records = display.meshes.filter((m) => (m.rootId ?? m.id) === id);
        if (!records.length) throw Error('Native Skizzenvorschau fehlt.');
        draftRecords = records;
        renderPreview(records);
        const affected = s.linked ? (proposal.contourReport?.affectedIds ?? [id]) : [id],
          previewRecords = s.linked ? display.meshes.filter((m) => affected.includes(m.rootId ?? m.id)) : records;
        view.setPreview(
          previewRecords,
          proposal.project,
          s.attachment ? [s.attachment.targetId] : editTarget ? affected : [],
        );
        let detail = '';
        if (!s.linked) {
          const description = await controller.describe(proposal.project),
            native = description.objects.find(
              (n) => n.target.rootId === target.rootId && JSON.stringify(n.target.path) === JSON.stringify(target.path),
            );
          if (state !== s || ticket !== s.ticket) return;
          if (!native?.worldBounds) throw Error('Native Skizzenmaße fehlen.');
          detail =
            ' · ' +
            t('Weltgrenzen') +
            ': ' +
            native.worldBounds.size.map((v) => Number(v.toFixed(3))).join(' × ') +
            ' mm';
        }
        if (state !== s || ticket !== s.ticket) return;
        $('sketch-apply').disabled = false;
        s.message(
          t(mesh ? 'Netzvorschau bereit' : 'Native Vorschau bereit') +
            ' · ' +
            t('Konturmaße') +
            ': ' +
            resolved.size.map((v) => Number(v.toFixed(3))).join(' × ') +
            ' mm' +
            detail,
        );
        return proposal;
      } catch (error) {
        if (state === s && ticket === s.ticket) {
          if (s.proposal) controller.discard(s.proposal.previewId);
          s.proposal = null;
          view.clearPreview();
          $('sketch-apply').disabled = true;
        }
        throw error;
      } finally {
        if (state === s && ticket === s.ticket) {
          s.running = false;
          $('sketch-preview').disabled = false;
        }
      }
    }
    async function apply() {
      if (state !== s || !s.proposal || s.running) throw Error('Zuerst Vorschau berechnen.');
      if (controller.revision() !== s.revision) throw Error('Modell geändert. Skizze erneut öffnen.');
      s.applying = true;
      try {
        const proposal = s.proposal,
          target = s.resultTarget ?? proposalTarget(proposal),
          result = controller.apply({ previewId: proposal.previewId, revision: proposal.revision });
        s.proposal = null;
        close();
        $('modal').close();
        if (result.changed) select([target]);
      } finally {
        s.applying = false;
      }
    }
    if (s.link) {
      $('sketch-contour-rebind').onclick = () =>
        run(() => {
          if (!rebindContour) throw Error('Flächenauswahl ist derzeit nicht verfügbar.');
          const link = structuredClone(s.link),
            edits = [{ target: s.target, sketch: structuredClone(s.sketch) }];
          close();
          $('modal').close();
          return rebindContour(link, edits);
        });
      $('sketch-contour-unlink').onclick = () => run(() => preview({ unlink: true }));
    }
    if (s.attachment) {
      $('sketch-attachment-mode').value = s.attachment.mode ?? 'add';
      $('sketch-apply').textContent =
        $('sketch-attachment-mode').value === 'cut' ? 'Ausschneiden und übernehmen' : 'Anbauen und übernehmen';
      const updateAttachment = () => {
        $('sketch-apply').textContent =
          $('sketch-attachment-mode').value === 'cut' ? 'Ausschneiden und übernehmen' : 'Anbauen und übernehmen';
        changed({ record: false });
      };
      $('sketch-attachment-mode').onchange = $('sketch-attachment-overlap').oninput = updateAttachment;
    }
    profileUI = installSketchProfileUI({
      s,
      board,
      svg,
      fields,
      changed,
      message: s.message,
      controller,
      isCurrent: () => state === s,
    });
    constraintsUI = installSketchConstraintsUI({
      s,
      properties: $('sketch-profile-properties'),
      fields,
      changed,
      message: s.message,
      isCurrent: () => state === s,
      revision: () => controller.revision(),
      board,
      svg,
      redraw: draw,
      clearPointSelection: () => selected.clear(),
    });
    s.solveConstraints = () => constraintsUI.solve();
    s.refreshDimensions = () => {
      canvasDimensions.render(drawingMeasurement);
    };
    s.groupGeometry = dissolve => {
      if (s.linked || s.running || start || constraintsUI.busy()) throw Error(t('Skizze ist gerade nicht bearbeitbar.'));
      const data = draftView.read(s.sketch);
      const targets = guideTargets(data);
      if (dissolve ? !targets.some(target => target.group) : targets.length < 2) return false;
      const selectedGroups = new Set(targets.map(target => target.group));
      contourGroups = contourGroups.filter(group => !selectedGroups.has(group.id));
      if (!dissolve) contourGroups.push({ id: crypto.randomUUID(), members: targets.flatMap(target => target.members) });
      guideReference = undefined;
      choosingReference = false;
      selected = new Set(sketchGuideHandles(data, targets));
      onDraftChanged?.(s.sketch, draftHistory.checkpoint(s.sketch), contourGroups);
      draw();
      return true;
    };
    s.copyGeometry = () => {
      if (s.linked || start) return null;
      const { geometry, handles } = draftView.read(s.sketch);
      if (!geometry) return null;
      const ids = selected.size
        ? [...selected].flatMap(index => handles[index]?.references.map(ref => ref.id) ?? [])
        : [profileUI.activeElement()];
      return copySketchGeometry(s.sketch, geometry.elements, ids);
    };
    s.pasteGeometry = (clipboard, offset) => {
      if (s.linked || s.running || start || constraintsUI.busy()) throw Error(t('Skizze ist gerade nicht bearbeitbar.'));
      const profile = s.sketch.kind === 'profile'
        ? s.sketch : profileFromLegacy(s.sketch, resolveCadSketch(s.sketch));
      const next = pasteSketchGeometry(profile, clipboard, offset, cadSketchExpression);
      s.sketch = next.sketch;
      profileUI.reset();
      const ids = new Set(next.ids);
      const { handles } = draftView.read(s.sketch);
      selected = new Set(handles.flatMap((handle, index) =>
        handle.references.some(ref => ids.has(ref.id)) ? [index] : []));
      fields();
      changed({ solved: true });
    };
    s.applyFillet = (lineAId, lineBId, radius) => {
      const next = applySketchFillet(s.sketch, lineAId, lineBId, radius);
      s.sketch = next;
      fields();
      changed({ record: true });
    };
    s.trimEdge = (id, cutterId, end = 'end', mode = 'trim') => {
      const next = trimExtendSketch(s.sketch, { id, cutterId, end, mode });
      s.sketch = next;
      fields();
      changed({ record: true });
    };
    s.applyOffsetContour = (segments, options = {}) => {
      const next = installOffsetContour(s.sketch, segments, options);
      s.sketch = next;
      fields();
      changed({ record: true });
    };
    s.currentSnapContext = () => {
      const lines = [], circles = [], arcs = [];
      for (const e of s.sketch.elements ?? []) {
        if (e.type === 'line') lines.push({ start: [...e.start], end: [...e.end] });
        else if (e.type === 'circle') circles.push({ center: [...e.center], radius: Number(e.diameter) / 2 });
        else if (e.type === 'arc') {
          const arc = { start: [...e.start], mid: [...e.through], end: [...e.end] };
          if (e.center !== undefined) arc.center = [...e.center];
          if (e.radius !== undefined) arc.radius = Number(e.radius);
          arcs.push(arc);
        }
      }
      return { lines, circles, arcs };
    };
    if (template) {
      $('sketch-dimensions')
        .closest('fieldset')
        .after($('sketch-template-help'), $('sketch-variables').closest('fieldset'), quick);
    }
    s.practiceFeedback = () => {
      const { geometry } = draftView.read(s.sketch);
      const gaps = geometry ? profileGaps(s.sketch.loops, geometry.elements) : [];
      return {
        ...(geometry
          ? {
              gapCount: gaps.length,
              gaps: gaps.slice(0, 8).map(({ role, from, to, distance }) => ({ role, from, to, distance })),
            }
          : {}),
        measures: s.sketch.variables
          .slice(0, 12)
          .map(({ name }, i) => ({ name, target: 'ui:id:sketch-variable-value-' + (i + 1) })),
      };
    };
    if (startPractice && !mesh && !attachment && !imported && !s.linked && (!target || !target.path.length)) {
      const panel = mountSketchPractice({
        anchor: mount,
        startPractice,
        cancelPractice,
        t,
        snapshot: () => {
          if (s.sketch.kind !== 'profile')
            throw Error(t('Für die Skizzenübung zuerst „Konturen mit Öffnungen“ wählen.'));
          if (s.running || constraintsUI.busy()) throw Error(t('Zuerst die laufende Skizzenberechnung abschließen.'));
          const sketch = structuredClone(s.sketch),
            key = JSON.stringify(sketch);
          return {
            data: { sketch, ...(target ? { target: structuredClone(target) } : {}) },
            feedback: s.practiceFeedback(),
            assertCurrent: () => {
              if (state !== s || JSON.stringify(s.sketch) !== key)
                throw Object.assign(
                  Error(t('Die Ausgangsskizze wurde geändert. Übung mit dem aktuellen Entwurf neu starten.')),
                  { code: 'STALE_REVISION' },
                );
              if (s.running || constraintsUI.busy())
                throw Object.assign(Error(t('Zuerst die laufende Skizzenberechnung abschließen.')), { code: 'BUSY' });
            },
          };
        },
        show: async (proposal) => {
          const part = proposal.practiceDelta.parts[0];
          const display = proposal.preparedView ?? (await controller.display(proposal.project));
          if (state !== s) return;
          const records = display.meshes.filter((mesh) => (mesh.rootId ?? mesh.id) === part.id);
          if (!records.length) throw Error(t('Native Skizzenvorschau fehlt.'));
          renderPreview(records);
        },
        restore: () => {
          if (state !== s) return;
          if (s.proposal && draftRecords.length) renderPreview(draftRecords);
          else {
            disposePreview();
            renderer?.clear();
            mount.style.opacity = '.35';
          }
        },
      });
      const dispose = s.dispose;
      s.dispose = () => {
        panel.dispose();
        dispose();
      };
    }
    s.preview = preview;
    s.apply = apply;
    s.interaction = () => ({ selected: [...selected], history: draftHistory.state(), camera: camera2d.view(), tool });
    const priorDispose = s.dispose;
    s.dispose = () => {
      priorDispose();
      $('modal').classList.remove('sketch-expanded');
    };
    $('sketch-preview').onclick = () => run(preview);
    $('sketch-apply').onclick = () => run(apply);
    $('sketch-cancel').onclick = () => {
      close();
      $('modal').close();
    };
    fields();
    draw();
    changed({ record: false });
  }
  function changedExternally() {
    picker.changed();
    const s = state;
    if (s && !s.applying && (controller.revision() !== s.revision || selectionKey() !== s.selection)) {
      close();
      $('modal').close();
    }
  }
  return {
    open,
    openPracticeDraft: ({ target, sketch }) => open(!!target, false, null, null, null, null, sketch),
    openImported: (imported, historyOptions) => open(false, false, null, null, null, imported, null, historyOptions),
    openTemplate: (id, mesh = false) => {
      const template = SKETCH_TEMPLATES.find((t) => t.id === id);
      if (!template) throw Error('Unbekannte Skizzenvorlage.');
      return open(false, mesh, null, null, template);
    },
    openOnPart: (mode = 'add') => {
      nextAttachmentSketch = null;
      return picker.open({ mode });
    },
    close,
    pickAttachment: picker.choose,
    revisionChanged: changedExternally,
    selectionChanged: changedExternally,
    solveConstraints: () => state?.solveConstraints(),
    practiceFeedback: () => state?.practiceFeedback(),
    refreshDimensions: () => state?.refreshDimensions(),
    copyGeometry: () => state?.copyGeometry(),
    groupGeometry: dissolve => state?.groupGeometry(dissolve),
    pasteGeometry: (clipboard, offset) => state?.pasteGeometry(clipboard, offset),
    applyFillet: (lineAId, lineBId, radius) => state?.applyFillet(lineAId, lineBId, radius),
    trimEdge: (id, cutterId, end, mode) => state?.trimEdge(id, cutterId, end, mode),
    applyOffsetContour: (segments, options) => state?.applyOffsetContour(segments, options),
    currentSnapContext: () => state?.currentSnapContext(),
    preview: () => state?.preview(),
    apply: () => state?.apply(),
    state: () =>
      state
        ? {
            revision: state.revision,
            preview: state.proposal?.previewId,
            running: state.running,
            sketch: structuredClone(state.sketch),
            attachment: state.attachment ? structuredClone(state.attachment) : null,
            imported: state.imported ? structuredClone(state.imported) : null,
            linked: state.linked,
            link: state.link ? structuredClone(state.link) : null,
            unlink: !!state.unlink,
            target: state.target ? structuredClone(state.target) : null,
            interaction: state.interaction?.(),
          }
        : picker.state(),
  };
}
