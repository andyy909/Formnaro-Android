import {cadIdentity} from '../../src/cad-affine.js';
import {cadPermanentlyVisible} from '../../src/cad-isolation.js';
import {parseTabletCadModel} from './tablet-cad-model-text.js';
import {readTabletSketchFile} from './tablet-sketch-import.js';
import {cadSketchRecipe, resolveCadSketch} from '../../src/cad-sketch.js';
import {flags} from '../../src/organization.js';
import {templates, templateSketch} from './cad-tablet-templates.js';
import {motionTransfer} from './tablet-workplane-motion.js';
import {workplaneAssemblyTransfer} from './tablet-workplane-assembly.js';
import {createTabletCadProjectFiles} from './tablet-cad-project.js';
import {answerThicknessQuestion,drillChangeFromQuestion} from './tablet-cad-measure.js';
import {createTabletCadPrimitiveForm} from './tablet-cad-primitive-form.js';
import {primitiveNames, tabletPrimitiveSizeValid} from './tablet-cad-primitives.js';
import {attachTabletPcTransfer} from './tablet-pc-transfer.js';
import {createTabletCadTree} from './tablet-cad-tree.js';
import {createTabletCadViewport} from './tablet-cad-viewport.js';
import {createTabletAlignMarkers} from './tablet-align-markers.js';
import {tabletCadAlignment} from './tablet-cad-alignment.js';
import {createTabletPanelToggle} from './tablet-panel-toggle.js';
import {tabletCadWorker} from './tablet-cad-worker-client.js';
import {beginCadTiming, finishCadCacheRelease, finishCadTiming} from './tablet-cad-performance.js';
import {readTabletSketchDraft} from './tablet-sketch-drafts.js';
import {tabletDrillFeature, tabletDrillMode} from './tablet-cad-drill.js';
import {tabletCadDisplayQualities} from './tablet-cad-display-quality.js';
import {createCadDisplayDecoder} from '../../src/cad-display-cache.js';
import './tablet-cad-tree.css';
import './tablet-cad-workspace.css';

function newBody(name, recipe, width, meshes) {
  const transform = cadIdentity();
  let rightEdge = -Infinity;
  for (const {mesh, transform: matrix} of meshes) {
    const vertices = mesh.vertices;
    for (let i = 0; i < vertices.length; i += 3) {
      const x = matrix[0] * vertices[i] + matrix[4] * vertices[i + 1] + matrix[8] * vertices[i + 2] + matrix[12];
      rightEdge = Math.max(rightEdge, x);
    }
  }
  if (Number.isFinite(rightEdge)) transform[12] = rightEdge + width / 2 + 12;
  return {id: crypto.randomUUID(), name, recipe, transform};
}

function bodyFromForm(type, form, meshes) {
  if (Object.hasOwn(primitiveNames, type)) {
    const recipe = {type, ...form.read()};
    return newBody(primitiveNames[type], recipe, recipe.size[0], meshes);
  }
  const sketch = templateSketch(type);
  const width = Number(sketch.variables.find(({name}) => name === 'breite' || name === 'aussen').value);
  return newBody(templates[type], cadSketchRecipe(sketch), width, meshes);
}

function editablePrimitive(node) {
  if (!node?.selectable || node.locked || node.source !== 'native' || !Object.hasOwn(primitiveNames, node.recipe?.type))
    return false;
  const {type, size} = node.recipe;
  return tabletPrimitiveSizeValid(type, size);
}

const emptyScene = {nodes: [], meshes: []};
const axes = ['X', 'Y', 'Z'];
const formatCoordinate = new Intl.NumberFormat('de-DE', {maximumFractionDigits: 3});

export function createTabletCadWorkspace({
  bridge, gestureSettings, openSnapshot, openPcSketch, openAttachedSketch, openModelPhoto, receiveFaceSketch, onPcLiveChange, addTo3D, openAgent, onRecent,
}) {
  const files = createTabletCadProjectFiles({bridge});
  const request = tabletCadWorker.request;
  const dialog = document.createElement('dialog');
  dialog.id = 'tablet-cad-project-dialog';
  dialog.setAttribute('aria-labelledby', 'tablet-cad-project-title');
  dialog.innerHTML = `
    <header class="tablet-cad-header">
      <div>
        <h2 id="tablet-cad-project-title">CAD-Projekt</h2>
        <p id="tablet-cad-project-summary"></p>
      </div>
      <div class="tablet-cad-header-actions">
        <button type="button" id="tablet-cad-project-agent" hidden>✦ KI</button>
        <button type="button" id="tablet-cad-project-select-all" hidden>Alles auswählen</button>
        <button type="button" id="tablet-cad-project-to-workplane">Auswahl in Hauptansicht</button>
        <button type="button" id="tablet-cad-project-close" autofocus>Schließen</button>
      </div>
    </header>
    <div class="tablet-cad-layout">
      <div class="tablet-cad-preview"><div id="tablet-cad-project-viewport"></div></div>
      <aside id="tablet-cad-project-tree" aria-label="Formen und Eigenschaften"></aside>
    </div>
    <div class="tablet-cad-feedback">
      <p id="tablet-cad-project-status" role="status"></p>
      <p id="tablet-cad-project-attachment" hidden></p>
      <div class="tablet-cad-drawing">
        <button type="button" id="tablet-cad-project-drawing" aria-pressed="false">Technische Zeichnung</button>
        <button type="button" id="tablet-cad-project-drawing-actual" hidden>1:1</button>
        <button type="button" id="tablet-cad-project-drawing-hidden-edges" aria-pressed="true" hidden>Verdeckte Kanten</button>
        <button type="button" id="tablet-cad-project-hidden-edges" aria-pressed="false">Verdeckte Kanten</button>
        <button type="button" id="tablet-cad-project-drawing-store" hidden>Zeichnung im Projekt ablegen …</button>
        <button type="button" id="tablet-cad-project-drawing-save" hidden>Zeichnung als SVG speichern …</button>
        <div id="tablet-cad-project-drawing-sheet" hidden></div>
      </div>
      <details id="tablet-cad-project-measure">
        <summary>CAD-Auskunft</summary>
        <form id="tablet-cad-project-measure-form">
          <input id="tablet-cad-project-measure-question" type="text" aria-label="Frage oder CAD-Auftrag"
            placeholder="Wie dick ist diese Platte?" maxlength="300" required>
          <button type="submit" id="tablet-cad-project-measure-submit">Ausführen</button>
        </form>
        <p id="tablet-cad-project-measure-answer" role="status" hidden></p>
        <details id="tablet-cad-project-measure-proof" hidden>
          <summary>Messkontext</summary>
          <pre id="tablet-cad-project-measure-data"></pre>
        </details>
      </details>
    </div>
    <div class="tablet-cad-actions">
      <div id="tablet-cad-project-dimensions" class="tablet-cad-dimensions"></div>
      <div class="tablet-cad-edit">
        <div class="tablet-cad-tool-group" role="group" aria-label="Körper anlegen oder bemaßen">
          <select id="tablet-cad-project-template" aria-label="Neue CAD-Form"></select>
          <button type="button" id="tablet-cad-project-edit">Maße ändern</button>
        </div>
        <div class="tablet-cad-tool-group" role="group" aria-label="Körper und Auswahl bearbeiten">
          <button type="button" id="tablet-cad-project-multiple" aria-pressed="false">Mehrfachauswahl</button>
          <button type="button" id="tablet-cad-project-align" aria-pressed="false" title="L">Ausrichten</button>
          <button type="button" id="tablet-cad-project-align-reset" hidden>Gesamte Auswahl</button>
          <button type="button" id="tablet-cad-project-photo-face" hidden>Foto an Fläche ausrichten</button>
          <button type="button" id="tablet-cad-project-pick-face" aria-pressed="false">Skizze an Fläche</button>
          <button type="button" id="tablet-cad-project-move" aria-pressed="false">Verschieben</button>
          <button type="button" id="tablet-cad-project-edit-face-sketch" hidden>Flächenskizze bearbeiten</button>
          <button type="button" id="tablet-cad-project-pad" aria-pressed="false" hidden>Aufpolstern</button>
          <button type="button" id="tablet-cad-project-pocket" aria-pressed="false" hidden>Tasche</button>
          <button type="button" id="tablet-cad-project-drill" aria-pressed="false">Bohrung</button>
          <select id="tablet-cad-project-topology" aria-label="CAD-Auswahl">
            <option value="">Körper wählen</option>
            <option value="face">Fläche wählen</option>
            <option value="edge">Kante wählen</option>
          </select>
          <select id="tablet-cad-project-boolean-operation" aria-label="Körper kombinieren">
            <option value="">Körper kombinieren …</option>
            <option value="union">Vereinen</option>
            <option value="subtract">Abziehen</option>
            <option value="intersect">Schnittmenge</option>
          </select>
        </div>
        <div class="tablet-cad-boolean-operands" id="tablet-cad-project-boolean-operands" hidden>
          <label>
            1. Zielkörper
            <select id="tablet-cad-project-boolean-target" aria-describedby="tablet-cad-project-boolean-hint"></select>
          </label>
          <label>
            2. Werkzeug
            <select id="tablet-cad-project-boolean-tool" aria-describedby="tablet-cad-project-boolean-hint"></select>
          </label>
        </div>
        <select id="tablet-cad-project-quality" aria-label="Darstellungsqualität">
          <option value="auto">Darstellung: Automatisch</option>
          <option value="standard">Darstellung: Fein</option>
          <option value="coarse">Darstellung: Grob</option>
        </select>
        <div class="tablet-cad-tool-fields" id="tablet-cad-project-face-controls" hidden>
          <select id="tablet-cad-project-sketch-source" aria-label="Vorhandene Skizze" aria-describedby="tablet-cad-project-face-hint"></select>
          <button type="button" id="tablet-cad-project-sketch-file">Skizze öffnen …</button>
          <p id="tablet-cad-project-face-hint">Vorhandene Skizze wählen und auf eine ebene CAD-Fläche tippen.</p>
        </div>
        <div class="tablet-cad-tool-fields" id="tablet-cad-project-move-controls" hidden>
          ${axes.map(axis => `<label>${axis} (mm) <input type="number" id="tablet-cad-project-move-${axis.toLowerCase()}" value="0" step="any"></label>`).join('')}
        </div>
        <div class="tablet-cad-tool-fields" id="tablet-cad-project-extrude-controls" hidden>
          <label>Tiefe (mm) <input type="number" id="tablet-cad-project-extrude-depth" min="0.01" max="10000" step="any"></label>
          <label>Richtung
            <select id="tablet-cad-project-extrude-direction">
              <option value="normal">Aus der Fläche</option>
              <option value="opposite">In die Fläche</option>
            </select>
          </label>
        </div>
        <div class="tablet-cad-tool-fields" id="tablet-cad-project-drill-controls" hidden>
          <label>Ø (mm) <input type="number" id="tablet-cad-project-drill-diameter" min="0.1" max="1000" step="any" value="6"></label>
          <label>Tiefe (mm) <input type="number" id="tablet-cad-project-drill-depth" min="0.1" max="10000" step="any" value="4"></label>
          <label><input type="checkbox" id="tablet-cad-project-drill-through"> Durchgang</label>
          <p id="tablet-cad-project-drill-hint"></p>
        </div>
        <div class="tablet-cad-tool-fields" id="tablet-cad-project-finish-controls" hidden>
          <select id="tablet-cad-project-finish-kind" aria-label="Kantenbearbeitung">
            <option value="round">Verrunden</option>
            <option value="chamfer">Fase</option>
          </select>
          <label><span id="tablet-cad-project-finish-label">Radius (mm)</span>
            <input type="number" id="tablet-cad-project-finish-amount" min="0.01" max="1000" step="any" value="2">
          </label>
        </div>
        <button type="button" id="tablet-cad-project-preview" aria-describedby="tablet-cad-project-boolean-hint">Vorschau</button>
        <button type="button" id="tablet-cad-project-apply" class="primary">Übernehmen</button>
        <button type="button" id="tablet-cad-project-discard">Verwerfen</button>
      </div>
      <p id="tablet-cad-project-boolean-hint" role="status" hidden></p>
      <div class="tablet-cad-document">
        <button type="button" id="tablet-cad-project-undo">Rückgängig</button>
        <button type="button" id="tablet-cad-project-redo">Wiederholen</button>
        <button type="button" id="tablet-cad-project-open">Öffnen …</button>
        <button type="button" id="tablet-cad-project-keep" hidden>Beim Projekt bleiben</button>
        <button type="button" id="tablet-cad-project-save">Kopie speichern …</button>
        <button type="button" id="tablet-cad-project-step-import">STEP laden …</button>
        <button type="button" id="tablet-cad-project-step-assembly">STEP-Baugruppe laden …</button>
        <button type="button" id="tablet-cad-project-step-export">Auswahl als STEP …</button>
      </div>
      <details id="tablet-cad-project-pc-transfer"></details>
    </div>
  `;
  document.body.append(dialog);
  const el = name => dialog.querySelector('#tablet-cad-project-' + name);
  if (document.documentElement.classList.contains('android')) {
    const panel = el('tree');
    const toggle = createTabletPanelToggle({
      panel, side: 'right', label: 'Formen und Eigenschaften',
      onToggle: () => {
        panel.hidden = !panel.hidden;
        toggle.setExpanded(!panel.hidden);
      },
    });
    toggle.setExpanded(true);
    el('viewport').after(toggle.button);
  }
  const summary = el('summary'), status = el('status'), template = el('template');
  const measureForm = el('measure-form'), measureQuestion = el('measure-question');
  const drawing = el('drawing'), drawingSheet = el('drawing-sheet'), drawingSave = el('drawing-save'), drawingStore = el('drawing-store');
  const drawingActual = el('drawing-actual');
  const drawingHiddenEdges = el('drawing-hidden-edges');
  const hiddenEdges = el('hidden-edges');
  let showHiddenEdges = readHiddenEdges();
  hiddenEdges.setAttribute('aria-pressed', String(showHiddenEdges));
  const measureSubmit = el('measure-submit'), measureAnswer = el('measure-answer');
  const measureProof = el('measure-proof'), measureData = el('measure-data');
  const attachmentStatus = el('attachment'), pickFace = el('pick-face'), move = el('move');
  const editFaceSketch = el('edit-face-sketch'), photoFace = el('photo-face');
  const multiple = el('multiple'), align = el('align'), alignReset = el('align-reset');
  const faceControls = el('face-controls'), sketchSource = el('sketch-source'), sketchFile = el('sketch-file');
  const faceHint = el('face-hint'), moveControls = el('move-controls');
  const moveFields = axes.map(axis => el('move-' + axis.toLowerCase()));
  const pad = el('pad'), pocket = el('pocket'), extrudeControls = el('extrude-controls');
  const extrudeDepth = el('extrude-depth'), extrudeDirection = el('extrude-direction');
  const drill = el('drill'), drillControls = el('drill-controls'), drillHint = el('drill-hint');
  const drillDiameter = el('drill-diameter'), drillDepth = el('drill-depth'), drillThrough = el('drill-through');
  const topology = el('topology'), quality = el('quality');
  const finishControls = el('finish-controls'), finishKind = el('finish-kind');
  const finishLabel = el('finish-label'), finishAmount = el('finish-amount');
  const booleanOperation = el('boolean-operation'), booleanOperands = el('boolean-operands');
  const booleanTarget = el('boolean-target'), booleanTool = el('boolean-tool'), booleanHint = el('boolean-hint');
  const close = el('close'), open = el('open'), keep = el('keep'), save = el('save');
  const toWorkplane = el('to-workplane'), selectAll = el('select-all');
  toWorkplane.hidden = !addTo3D;
  const agent = el('agent');
  agent.hidden = !openAgent;
  if (openAgent) agent.onclick = () => openAgent(agent, dialog);
  const stepImport = el('step-import'), stepExport = el('step-export');
  const stepAssembly = el('step-assembly');
  stepImport.hidden = stepAssembly.hidden = typeof bridge.openCadStep !== 'function';
  stepExport.hidden = typeof bridge.saveCadStep !== 'function';
  const preview = el('preview'), apply = el('apply'), discard = el('discard'), undo = el('undo'), redo = el('redo');
  for (const [name, options] of [['Grundkörper', primitiveNames], ['Skizzenvorlagen', templates]]) {
    const group = document.createElement('optgroup');
    group.label = name;
    for (const [key, label] of Object.entries(options)) group.append(new Option(label, key));
    template.append(group);
  }

  const dimensions = el('dimensions');
  const form = createTabletCadPrimitiveForm(dimensions, {onChange: abandon});
  const edit = el('edit');
  const tree = createTabletCadTree(el('tree'), {multiSelect: true, onSelect: (id, event) => pick(id, undefined, undefined,
    {additive: event.shiftKey || event.ctrlKey || event.metaKey, pointerType: event.pointerType})});
  let viewport, currentDrawing;
  let showHiddenDrawingEdges = true;
  let confirmed, file, savedRevision, originalRevision, proposal, calculation, editingId;
  let scene = emptyScene, confirmedScene = emptyScene, selectedId = null, details;
  let selectedIds = new Set(), multiplePick = false, markers;
  let alignmentContext, alignmentData, displayedAlignment, alignmentReferenceId;
  let preserveAlignmentCamera = false;
  let pcTransfer;
  let workerGeneration, selectionGeneration = 0;
  let busy = false, confirmOpen = false, pendingImport;
  let recoveryChecked = false;
  let operandNodes;
  let activeTool, draftSketch, fileSketch, extrudeMode, drillTarget, drillRepair;
  let topologyState, topologyRevision, displayQuality = 'auto';
  const sceneQuality = (view, id) => view.fineIds?.has(id) ? 'standard' : (view.baseQuality ?? 'standard');

  const isOpaque = () => !!file && !file.project;
  const dirty = () => !!confirmed && confirmed.revision !== savedRevision;

  function readHiddenEdges() {
    try { return localStorage.getItem('formnaro-tablet-cad-hidden-edges') === 'true'; }
    catch { return false; }
  }

  function writeHiddenEdges(value) {
    try { localStorage.setItem('formnaro-tablet-cad-hidden-edges', String(value)); }
    catch { /* Persistenz blockiert; Stand bleibt auf Sitzung beschränkt. */ }
  }

  function setEditing(node) {
    editingId = node?.id;
    const type = node?.recipe.type ?? template.value;
    form.set(Object.hasOwn(primitiveNames, type) ? type : null, node?.recipe);
  }

  function pick(id, point, hit, input) {
    if (busy || calculation) return;
    if (drillRepair) {
      if (!hit?.edgeToken) return;
      const selected = topologyState.edges.find(edge => edge.edgeToken === hit.edgeToken);
      if (!selected) return;
      topologyState = {...topologyState, selected};
      status.textContent = 'Ersatzkante gewählt. Vorschau neu berechnen.';
      render();
      return;
    }
    if (activeTool === 'topology') return pickTopology(id, point, hit);
    if (activeTool === 'drill') {
      if (proposal) return;
      const node = confirmedScene.nodes.find(body => body.id === id);
      const mode = node?.booleanEligible && tabletDrillMode(node);
      if (!mode) {
        status.textContent = 'Wähle einen freien Quader, eine Zylinderstirnfläche oder eine mitwachsende Bohrung.';
        return;
      }
      if (selectedId !== id && mode === 'edit') setDrillFields(tabletDrillFeature(node).drill);
      drillTarget = mode === 'pick' && point ? {id, point} : undefined;
      select(id);
      if (drillTarget) void calculate();
      return;
    }
    if (activeTool === 'attach' && point !== undefined) {
      if (proposal) return;
      if (!point) {
        status.textContent = 'Keine CAD-Fläche getroffen. Auf eine ebene Fläche tippen.';
        return;
      }
      const source = selectedSketch();
      if (!source) {
        status.textContent = 'Zuerst eine vorhandene Skizze wählen.';
        return;
      }
      void calculate({supportId: id, point, ...source});
      return;
    }
    if (activeTool === 'move' && selectedId !== id) chooseTool();
    if (editingId && editingId !== id) {
      abandon();
      setEditing();
    }
    const additive = input?.additive || multiplePick;
    if (activeTool === 'align' && !additive) {
      if (id && selectedIds.has(id)) setAlignmentReference(id);
      else if (!id) leaveAlignment();
      return;
    }
    if (additive && (!activeTool || activeTool === 'align')) {
      if (!id) return;
      const ids = new Set(selectedIds);
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      select(ids);
    } else select(id);
  }

  function setAlignmentReference(id) {
    alignmentReferenceId = id;
    alignmentData = alignmentContext ? tabletCadAlignment(alignmentContext, id) : undefined;
    const body = scene.nodes.find(node => node.id === id);
    status.textContent = body ? `Feste Referenz: ${body.name}` : 'Ausrichtpunkt wählen oder einen Körper als feste Referenz antippen.';
    render();
  }

  function leaveAlignment() {
    chooseTool();
    status.textContent = '';
    render();
  }

  function setBooleanOptions() {
    if (operandNodes === confirmedScene.nodes) return;
    operandNodes = confirmedScene.nodes;
    const bodies = operandNodes.filter(node => node.booleanEligible);
    const ids = new Set(bodies.map(node => node.id));
    const names = new Map();
    for (const node of bodies) {
      const name = node.name || 'Ohne Namen';
      names.set(name, (names.get(name) || 0) + 1);
    }
    for (const select of [booleanTarget, booleanTool]) {
      const previous = select.value;
      const options = bodies.map((node, index) => {
        const name = node.name || 'Ohne Namen';
        return new Option(names.get(name) === 1 ? name : name + ' (' + (index + 1) + ')', node.id);
      });
      select.replaceChildren(new Option('Körper wählen …', ''), ...options);
      select.value = ids.has(previous) ? previous : '';
    }
    if (booleanOperation.value && !booleanTarget.value && ids.has(selectedId)) booleanTarget.value = selectedId;
  }

  function booleanSelectionMessage() {
    if (!booleanOperation.value) return '';
    if (booleanTarget.options.length < 3) return 'Wähle zwei sichtbare, ungesperrte CAD-Körper.';
    if (!booleanTarget.value || !booleanTool.value) return 'Wähle einen Zielkörper und ein Werkzeug.';
    if (booleanTarget.value === booleanTool.value) return 'Zielkörper und Werkzeug müssen verschieden sein.';
    return '';
  }

  function findSketchNode(value) {
    return confirmedScene.nodes.find(node => node.id === value && node.selectable && node.source === 'native' && node.recipe?.type === 'sketch');
  }

  function selectedSketch() {
    const value = sketchSource.value;
    if (value === 'draft:') return draftSketch;
    if (value === 'file:') return fileSketch;
    const node = findSketchNode(value);
    return node ? {name: node.name, sketch: node.recipe.sketch} : null;
  }

  function refreshSketchSources() {
    const previous = sketchSource.value;
    const options = [new Option('Skizze wählen …', '')];
    if (draftSketch) options.push(new Option('Aktueller 2D-Skizzenentwurf', 'draft:'));
    if (fileSketch) options.push(new Option(fileSketch.name, 'file:'));
    for (const node of confirmedScene.nodes) {
      if (node.selectable && node.source === 'native' && node.recipe?.type === 'sketch')
        options.push(new Option(node.name || 'Skizze', node.id));
    }
    sketchSource.replaceChildren(...options);
    sketchSource.value = options.some(option => option.value === previous) ? previous : '';
  }

  async function loadTopologyEdges(id) {
    topologyState = {kind: 'edge', edges: [], id};
    if (!id) {
      status.textContent = 'Zuerst einen CAD-Körper wählen.';
      return;
    }
    const {edges} = await request('solids.topology', {
      text: confirmedScene.text, revision: confirmed.revision, id, kind: 'edge',
    });
    topologyState = {kind: 'edge', edges, id};
    status.textContent = edges.length ? 'Auf eine sichtbare CAD-Kante tippen.' : 'Der Körper hat keine auswählbare CAD-Kante.';
  }

  function pickTopology(id, point, hit) {
    if (proposal || (point !== undefined && !hit)) return;
    return run(async () => {
      if (topology.value === 'edge') {
        const edge = topologyState?.edges.find(item => item.edgeToken === hit?.edgeToken);
        if (edge) {
          topologyState = {...topologyState, selected: edge};
          status.textContent = 'CAD-Kante ausgewählt.';
        } else if (id !== topologyState?.id) {
          select(id);
          await loadTopologyEdges(selectedId);
        } else {
          topologyState = {...topologyState, selected: undefined};
          status.textContent = 'Auf eine sichtbare CAD-Kante tippen.';
        }
        return;
      }
      const node = confirmedScene.nodes.find(body => body.id === id && body.selectable);
      topologyState = {kind: 'face', edges: []};
      if (node) select(id);
      if (node && hit?.faceIndex) {
        const {face} = await request('solids.topology', {
          text: confirmedScene.text, revision: confirmed.revision, id, kind: 'face', point,
          faceIndex: hit.faceIndex, quality: hit.quality ?? sceneQuality(scene, id),
        });
        if (face) {
          topologyState.selected = {id, faceIndex: hit.faceIndex, reference: face};
          status.textContent = 'CAD-Fläche ausgewählt.';
          return;
        }
      }
      status.textContent = 'Auf eine sichtbare CAD-Fläche tippen.';
    });
  }

  function chooseTool(tool) {
    activeTool = tool;
    if (tool) multiplePick = false;
    alignmentReferenceId = undefined;
    alignmentContext = alignmentData = undefined;
    drillRepair = undefined;
    topologyState = undefined;
    topologyRevision = tool === 'topology' ? confirmed?.revision : undefined;
    if (tool !== 'topology') topology.value = '';
    if (tool !== 'extrude') extrudeMode = undefined;
    drillTarget = undefined;
    if (tool === 'drill') {
      const node = confirmedScene.nodes.find(body => body.id === selectedId);
      setDrillFields(tabletDrillFeature(node)?.drill);
    }
    if (tool) {
      booleanOperation.value = booleanTarget.value = booleanTool.value = '';
      setEditing();
    }
    if (tool === 'attach') {
      const draft = readTabletSketchDraft();
      draftSketch = undefined;
      if (draft?.sketch) {
        try {
          draftSketch = {name: '2D-Skizzenentwurf', sketch: resolveCadSketch(draft.sketch).sketch};
        } catch { /* An incomplete draft stays in its 2D editor. */ }
      }
      refreshSketchSources();
    }
    for (const field of moveFields) field.value = '0';
  }

  function setDrillFields(feature) {
    drillDiameter.value = feature?.diameter ?? 6;
    drillDepth.value = feature?.depth ?? 4;
    drillThrough.checked = feature?.termination === 'through';
  }

  function drillSelection() {
    if (drillTarget) return drillTarget;
    const node = confirmedScene.nodes.find(body => body.id === selectedId);
    return node?.booleanEligible && tabletDrillMode(node) === 'edit' ? {id: node.id} : null;
  }

  function renderAttachment() {
    const attachment = scene.attachment;
    attachmentStatus.hidden = !attachment;
    if (!attachment) {
      attachmentStatus.textContent = '';
      delete attachmentStatus.dataset.supportId;
      delete attachmentStatus.dataset.origin;
      delete attachmentStatus.dataset.orientation;
      return;
    }
    const {origin, orientation, reference} = attachment.workplane;
    const support = scene.nodes.find(node => node.id === reference.objectId);
    attachmentStatus.dataset.supportId = reference.objectId;
    attachmentStatus.dataset.origin = JSON.stringify(origin);
    attachmentStatus.dataset.orientation = JSON.stringify(orientation);
    attachmentStatus.textContent = (attachment.name || 'Skizze') + ' an Bezugsfläche von ' + (support?.name || 'CAD-Körper') + ' · ' +
      axes.map((axis, index) => axis + ' ' + formatCoordinate.format(origin[index]) + ' mm').join(' · ');
  }

  function render(timing) {
    pcTransfer?.refreshSelection();
    if (isOpaque()) {
      summary.textContent = 'Projektformat ' + file.version +
        ' ist in dieser Ausgabe nicht verfügbar. Die Originaldatei lässt sich als unveränderte Kopie speichern.';
    } else {
      summary.textContent = (scene.name || file?.name || 'Unbenanntes Modell') +
        (file && scene.version ? ' · Projektformat ' + scene.version : '') + (dirty() ? ' · Ungespeichert' : '');
    }
    const working = busy || !!calculation;
    const booleanMode = booleanOperation.value !== '';
    const toolsDisabled = working || !confirmed || isOpaque() || !!proposal || !!drillRepair;
    const alignMode = activeTool === 'align';
    multiple.disabled = toolsDisabled || (!!activeTool && !alignMode) ||
      confirmedScene.nodes.filter(node => node.selectable).length < 2;
    multiple.setAttribute('aria-pressed', String(multiplePick));
    align.disabled = toolsDisabled || (!alignMode && selectedIds.size < 2);
    align.setAttribute('aria-pressed', String(alignMode));
    alignReset.hidden = !alignMode || !alignmentReferenceId;
    alignReset.disabled = toolsDisabled;
    measureQuestion.disabled = measureSubmit.disabled = toolsDisabled;
    drawing.disabled = toolsDisabled || !selectedId;
    drawingHiddenEdges.disabled = drawingSave.disabled = drawingStore.disabled = toolsDisabled;
    const attachMode = activeTool === 'attach';
    const topologyMode = activeTool === 'topology';
    const edgeChosen = topologyMode && !!topologyState?.selected?.edgeToken;
    const moveMode = activeTool === 'move';
    const extruding = activeTool === 'extrude';
    const drillMode = activeTool === 'drill';
    const boundBody = confirmedScene.attachment?.workplane.reference?.objectId;
    close.disabled = busy;
    const editable = confirmedScene.nodes.find(node => node.id === selectedId);
    selectAll.hidden = scene.nodes.filter(node => node.selectable).length < 2;
    selectAll.disabled = working || isOpaque();
    toWorkplane.disabled = toolsDisabled || !selectedIds.size;
    setBooleanOptions();
    const selectionMessage = booleanSelectionMessage();
    if (booleanHint.textContent !== selectionMessage) booleanHint.textContent = selectionMessage;
    booleanHint.hidden = !selectionMessage;
    booleanOperands.hidden = !booleanMode;
    const sameOperand = booleanMode && booleanTarget.value !== '' && booleanTarget.value === booleanTool.value;
    for (const select of [booleanTarget, booleanTool]) {
      if (sameOperand) select.setAttribute('aria-invalid', 'true');
      else select.removeAttribute('aria-invalid');
    }
    booleanOperation.disabled = booleanTarget.disabled = booleanTool.disabled = toolsDisabled;
    booleanOperation.hidden = !!activeTool;
    template.hidden = booleanMode || !!activeTool;
    edit.hidden = template.hidden || (!editingId && !editablePrimitive(editable));
    dimensions.hidden = booleanMode || !!activeTool || !Object.hasOwn(primitiveNames, editingId ? editable?.recipe?.type : template.value);
    photoFace.hidden = !openModelPhoto || !topologyMode || !topologyState?.selected?.faceIndex;
    photoFace.disabled = toolsDisabled;
    pickFace.disabled = toolsDisabled || !confirmedScene.nodes.some(node => node.selectable);
    pickFace.setAttribute('aria-pressed', String(attachMode));
    move.hidden = !(moveMode || boundBody);
    move.disabled = toolsDisabled || selectedId !== boundBody || !editable?.booleanEligible;
    move.setAttribute('aria-pressed', String(moveMode));
    faceControls.hidden = !attachMode;
    sketchSource.disabled = sketchFile.disabled = toolsDisabled;
    faceHint.textContent = sketchSource.value ? 'Auf die gewünschte ebene Fläche im CAD-Modell tippen.'
      : 'Vorhandene Skizze wählen oder eine Skizzendatei öffnen.';
    moveControls.hidden = !moveMode;
    for (const field of moveFields) field.disabled = toolsDisabled;
    editFaceSketch.hidden = !boundBody || !openAttachedSketch;
    editFaceSketch.disabled = toolsDisabled || !!proposal ||
      !!confirmedScene.nodes.find(node => node.id === boundBody)?.locked;
    pad.hidden = pocket.hidden = !boundBody;
    pad.disabled = pocket.disabled = toolsDisabled || !confirmedScene.nodes.some(node => node.id === boundBody && node.booleanEligible);
    pad.setAttribute('aria-pressed', String(extruding && extrudeMode === 'add'));
    pocket.setAttribute('aria-pressed', String(extruding && extrudeMode === 'cut'));
    extrudeControls.hidden = !extruding;
    extrudeDepth.disabled = extrudeDirection.disabled = toolsDisabled;
    drill.disabled = toolsDisabled || !confirmedScene.nodes.some(node => node.booleanEligible && tabletDrillMode(node));
    drill.textContent = tabletDrillMode(editable) === 'edit' ? 'Bohrung ändern' : 'Bohrung';
    drill.setAttribute('aria-pressed', String(drillMode));
    drillControls.hidden = !drillMode;
    drillDiameter.disabled = drillThrough.disabled = toolsDisabled;
    drillDepth.disabled = toolsDisabled || drillThrough.checked;
    const drillSource = drillMode ? drillSelection() : null;
    drillHint.textContent = drillRepair ? 'Neue Kante im Zwischenstand wählen.'
      : drillSource ? 'Maße einstellen und Vorschau prüfen.' : 'Auf eine ebene Quaderfläche oder Zylinderstirnfläche tippen.';
    template.disabled = working || !confirmed || isOpaque() || !!editingId;
    finishControls.hidden = !edgeChosen;
    finishKind.disabled = finishAmount.disabled = toolsDisabled;
    finishLabel.textContent = finishKind.value === 'round' ? 'Radius (mm)' : 'Fasenmaß (mm)';
    preview.disabled = drillRepair ? working || !topologyState?.selected
      : toolsDisabled || alignMode || attachMode || (topologyMode && !edgeChosen) || !!selectionMessage || (drillMode && !drillSource);
    edit.disabled = working || isOpaque() || !!proposal || (!editingId && !editablePrimitive(editable));
    edit.textContent = editingId ? 'Maßänderung verlassen' : 'Maße ändern';
    form.setDisabled(working || isOpaque());
    apply.disabled = working || !proposal;
    discard.disabled = busy || (!proposal && !calculation && !drillRepair);
    undo.disabled = working || !!drillRepair || !confirmed?.undo || isOpaque();
    redo.disabled = working || !!drillRepair || !confirmed?.redo || isOpaque();
    open.disabled = working || !!drillRepair;
    open.textContent = pendingImport ? 'Ohne Speichern öffnen' : confirmOpen ? 'Ohne Speichern öffnen …' : 'Öffnen …';
    keep.hidden = !confirmOpen;
    save.disabled = working || !!drillRepair || (!file && !confirmedScene.nodes.length);
    topology.disabled = quality.disabled = toolsDisabled || !confirmedScene.nodes.some(node => node.selectable);
    const reference = topologyState?.selected?.reference;
    if (reference) {
      status.dataset.topologyId = reference.topologyId;
      status.dataset.topologyKind = reference.kind;
    } else {
      delete status.dataset.topologyId;
      delete status.dataset.topologyKind;
    }
    stepImport.disabled = stepAssembly.disabled = working || isOpaque() || !!proposal || !!drillRepair;
    stepExport.disabled = toolsDisabled || !editable?.selectable;
    save.textContent = isOpaque() ? 'Original unverändert kopieren …' : 'Kopie speichern …';
    tree.render({nodes: scene.nodes, folders: scene.folders, selectedId, selectedIds, details});
    renderAttachment();
    viewport?.render({meshes: scene.meshes, attachment: scene.attachment, pendingAttachment: !!proposal?.attachmentChange,
      selectedId, selectedIds, alignmentReferenceId, preserveCamera: preserveAlignmentCamera,
      preview: !!drillRepair || (!!proposal && !proposal.attachOnly), previewId: drillRepair?.bodyId ?? proposal?.bodyId, timing,
      sceneText: scene.text, topology: proposal ? undefined : topologyState, previewIds: proposal?.bodyIds,
      quality: id => sceneQuality(scene, id),
      displayDeflection: tabletCadDisplayQualities[sceneQuality(scene, topologyState?.id)].deflection});
    const nextAlignment = dialog.open && alignMode && !toolsDisabled ? alignmentData : undefined;
    if (markers && displayedAlignment !== nextAlignment) {
      displayedAlignment = nextAlignment;
      if (nextAlignment) markers.set(nextAlignment.bounds, nextAlignment.plans, nextAlignment);
      else markers.hide();
    }
  }

  function clearMeasurement() {
    measureAnswer.textContent = measureData.textContent = '';
    measureAnswer.hidden = measureProof.hidden = true;
    measureProof.open = false;
  }

  function select(selection, timing) {
    clearMeasurement();
    closeDrawing();
    const ids = selection instanceof Set ? selection : new Set([selection]);
    const nodes = scene.nodes.filter(node => node.selectable && ids.has(node.id));
    selectedIds = new Set(nodes.map(node => node.id));
    const node = nodes.length === 1 ? nodes[0] : undefined;
    selectedId = node?.id ?? null;
    details = undefined;
    alignmentContext = alignmentData = undefined;
    if (!selectedIds.has(alignmentReferenceId)) alignmentReferenceId = undefined;
    const generation = ++selectionGeneration;
    render(timing);
    if (!node) {
      if (activeTool === 'align' && nodes.length > 1 && confirmed) {
        request('project.alignment', {revision: confirmed.revision, ids: [...selectedIds]}).then(result => {
          if (generation !== selectionGeneration || activeTool !== 'align') return;
          alignmentContext = result;
          alignmentData = tabletCadAlignment(result, alignmentReferenceId);
          render();
        }).catch(error => {
          if (generation === selectionGeneration && activeTool === 'align') status.textContent = error.message;
        });
      }
      return;
    }
    request('solids.inspect', {text: scene.text, ids: [node.id]}).then(result => {
      if (generation !== selectionGeneration) return;
      details = result.bodies[0];
      render();
      void refineSelected(scene, node.id, generation);
    }).catch(error => {
      if (generation === selectionGeneration) status.textContent = error.message;
    });
  }

  function closeDrawing() {
    currentDrawing = undefined;
    drawingActual.hidden = drawingSheet.hidden = drawingHiddenEdges.hidden = drawingSave.hidden = drawingStore.hidden = true;
    drawingSheet.replaceChildren();
    drawing.setAttribute('aria-pressed','false');
  }

  function renderDrawing({result, toSvg}, includeHidden) {
    drawingSheet.innerHTML = toSvg(result, {includeHidden});
    drawingHiddenEdges.setAttribute('aria-pressed', String(includeHidden));
  }

  async function showDrawing(result) {
    const {tabletCadDrawing: toSvg} = await import('./tablet-cad-drawing.js');
    const nextDrawing = {result, toSvg};
    renderDrawing(nextDrawing, showHiddenDrawingEdges);
    currentDrawing = nextDrawing;
    drawingSheet.hidden = drawingHiddenEdges.hidden = false;
    drawingActual.hidden = typeof bridge.drawingDisplayScale !== 'function' || !result.sheet;
    const problem = result.problems?.[0];
    drawingSave.hidden = typeof bridge.saveCadDrawing !== 'function' || !!problem;
    if (problem) status.textContent = problem.message;
    drawingStore.hidden = !!result.sheet && !result.generated;
    if (result.report) {
      status.textContent = result.report.added+' neue Maße. '+result.report.warnings.join(' ');
    }
    drawing.setAttribute('aria-pressed','true');
    drawingSheet.scrollIntoView({block:'nearest'});
  }

  async function refineSelected(view, id, generation) {
    if (displayQuality !== 'auto' || view.viewError || view.baseQuality !== 'coarse' || view.fineIds.has(id)) return;
    const current = () => dialog.open && scene === view && generation === selectionGeneration && displayQuality === 'auto';
    // Let the overview and exact inspector paint before sending the finer tessellation.
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
    if (!current()) return;
    try {
      const meshes = await readDisplayMeshes({text: view.text, quality: 'standard', ids: [id]});
      if (!current() || !meshes.length) return;
      const belongsToBody = record => (record.rootId ?? record.id) === id;
      const at = view.meshes.findIndex(belongsToBody);
      if (at < 0) return;
      const combined = view.meshes.filter(record => !belongsToBody(record));
      combined.splice(at, 0, ...meshes);
      view.fineIds.add(id);
      view.meshes = combined;
      render();
    } catch {
      // The coarse model and exact inspector remain usable if refinement fails.
    }
  }

  async function readDisplayMeshes(payload, timing) {
    const {meshes} = await request(payload.text === undefined ? 'project.view' : 'solids.view', {...payload, shareMeshes: true}, timing);
    return createCadDisplayDecoder().decode(meshes);
  }

  async function readScene(text, timing, revision) {
    const project = parseTabletCadModel(text);
    const nodes = project.nodes.map(node => {
      const selectable = node.kind === 'cad' && node.solid !== false && cadPermanentlyVisible(node, project);
      const motionLocked = flags(node, project).locked;
      return {...node, selectable, motionLocked, booleanEligible: selectable && !motionLocked};
    });
    let meshes = [];
    let viewError;
    const baseQuality = displayQuality === 'auto' ? 'coarse' : displayQuality;
    if (nodes.some(node => node.selectable)) {
      try {
        const source = revision ? {revision} : {text};
        meshes = await readDisplayMeshes({...source, quality: baseQuality}, timing);
      } catch (error) {
        viewError = error.message;
      }
    }
    return {name: project.name, version: project.version, text, meshes, nodes, folders: project.folders, viewError,
      baseQuality, fineIds: new Set(), attachment: project.attachedSketch, joints: project.joints?.joints ?? [], motionData: project.joints};
  }

  function setScene(next, requestedSelection = selectedIds, timing) {
    if (activeTool === 'topology' && confirmed?.revision !== topologyRevision) chooseTool();
    scene = next;
    select(requestedSelection, timing);
    if (next.viewError) status.textContent = next.viewError;
  }

  async function setConfirmed(snapshot, requestedSelection = selectedIds) {
    confirmed = snapshot;
    // A committed preview has already been tessellated on this device.
    confirmedScene = scene.text === snapshot.text ? scene : await readScene(snapshot.text, undefined, snapshot.revision);
    setScene(confirmedScene, requestedSelection);
  }

  async function loadSession(text) {
    const snapshot = await request('project.load', {text});
    workerGeneration = tabletCadWorker.generation;
    return snapshot;
  }

  function releaseCaches() {
    const timing = beginCadTiming();
    void tabletCadWorker.releaseCaches(timing)?.then(() => finishCadCacheRelease(timing), () => {});
  }

  const documentName = () => file?.name || 'Formnaro-Projekt.ocad';
  const copyText = snapshot => isOpaque() || (file && snapshot?.revision === originalRevision) ? file.text : snapshot?.text;
  pcTransfer = attachTabletPcTransfer(el('pc-transfer'), {
    bridge,openSnapshot,openPcSketch,receiveFaceSketch,onPcLiveChange,
    confirmedText:()=>busy || calculation || proposal ? null : copyText(confirmed),
    selectedPart:()=>!busy&&!calculation&&!proposal&&confirmed&&!isOpaque()&&
      confirmedScene.nodes.some(node=>node.id===selectedId&&node.selectable)
      ? {text:confirmed.text,sourceId:selectedId,sourceRevision:confirmed.revision} : null,
    contextForAssistant:async()=>{
      if(busy||calculation||proposal||!confirmed||isOpaque())
        throw Error('Zuerst einen bestätigten CAD-Stand öffnen.');
      const revision=confirmed.revision,targetId=selectedId;
      let part=null;
      if(targetId!=null) {
        const measurements=await Promise.all(axes.map(axis=>request('project.measure',{revision,targetId,axis})));
        part={id:targetId,name:measurements[0].name,size:measurements.map(item=>item.value)};
      }
      if(confirmed?.revision!==revision||selectedId!==targetId)
        throw Error('Auswahl oder Modell geändert. Daten erneut prüfen.');
      return {revision,unit:'mm',part};
    },
  });

  async function retainConfirmedFile(value) {
    try {
      await files.checkpoint(value);
    } catch (error) {
      // The worker may already have advanced. The next action must reload the
      // previous confirmed state instead of exposing that unsaved state.
      workerGeneration = undefined;
      proposal = undefined;
      if (confirmed) confirmed = {...confirmed, undo: false, redo: false};
      setScene(confirmedScene);
      throw error;
    }
  }
  function checkpoint(snapshot) {
    return retainConfirmedFile({name: documentName(), text: copyText(snapshot), saved: snapshot.revision === savedRevision});
  }

  async function restore() {
    if (recoveryChecked) return;
    recoveryChecked = true;
    const recovered = await files.recover();
    if (!recovered) return;
    await activateFile(recovered.file, {saved: recovered.saved, writeCheckpoint: false});
    status.textContent = 'Letzter CAD-Stand wiederhergestellt.';
  }

  async function ensureSession() {
    await restore();
    if (isOpaque()) return;
    if (confirmed && workerGeneration === tabletCadWorker.generation) return;
    const snapshot = await loadSession(confirmed?.text);
    savedRevision ??= snapshot.revision;
    await setConfirmed(snapshot);
  }

  async function run(action) {
    if (busy || calculation) return;
    busy = true;
    status.textContent = '';
    render();
    try {
      await action();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      render();
    }
  }

  async function applyAlignment(axis, mode) {
    if (activeTool !== 'align' || !alignmentData?.plans[axis][mode].length) return;
    const ids = selectedIds;
    const referenceId = alignmentReferenceId;
    await run(async () => {
      await ensureSession();
      const revision = confirmed.revision;
      const pending = await request('project.preview', {revision, align: {ids: [...ids], axis, mode, referenceId}});
      try {
        const alignedScene = await readScene(pending.text);
        if (alignedScene.viewError) throw Error(alignedScene.viewError);
        const next = await request('project.apply', {revision: pending.revision, previewId: pending.previewId});
        await checkpoint(next);
        preserveAlignmentCamera = true;
        scene = alignedScene;
        await setConfirmed(next, ids);
        status.textContent = 'CAD-Körper ausgerichtet.';
      } catch (error) {
        if (workerGeneration === tabletCadWorker.generation)
          await request('project.discard', {revision}).catch(() => {});
        throw error;
      } finally {
        preserveAlignmentCamera = false;
      }
    });
  }

  async function calculate(attach) {
    if (busy || calculation || proposal || booleanSelectionMessage() || (activeTool === 'attach' && !attach)) return;
    let finishRequest;
    if (activeTool === 'topology') {
      const selected = topologyState?.selected, amount = finishAmount.valueAsNumber;
      if (!selected?.edgeToken) return;
      if (!Number.isFinite(amount) || !finishAmount.validity.valid) {
        status.textContent = 'Ein Maß von 0,01 bis 1.000 mm eingeben.';
        return;
      }
      finishRequest = {id: topologyState.id, edgeId: selected.edgeToken, kind: finishKind.value, amount};
    }
    let drillRequest;
    if (drillRepair) {
      const edgeId = topologyState?.selected?.edgeToken;
      if (!edgeId) return;
      const {stepId, edgeIndex, operation} = drillRepair;
      drillRequest = {...operation, rebind: [...(operation.rebind ?? []), {stepId, edgeIndex, edgeId}]};
    } else if (activeTool === 'drill') {
      const source = drillSelection();
      if (!source) return;
      if (!drillDiameter.checkValidity() || (!drillThrough.checked && !drillDepth.checkValidity()) ||
          !Number.isFinite(drillDiameter.valueAsNumber) || (!drillThrough.checked && !Number.isFinite(drillDepth.valueAsNumber))) {
        status.textContent = 'Gültigen Durchmesser und gültige Bohrtiefe in Millimetern eingeben.';
        return;
      }
      const value = drillDepth.valueAsNumber;
      const depth = drillThrough.checked && !(value >= 0.1 && value <= 10000) ? 4 : value;
      drillRequest = {...source, diameter: drillDiameter.valueAsNumber, depth, through: drillThrough.checked};
    }
    let moveRequest;
    if (activeTool === 'move') {
      const delta = moveFields.map(field => field.valueAsNumber);
      if (!delta.every(Number.isFinite) || delta.every(value => value === 0)) {
        status.textContent = 'Eine Verschiebung in Millimetern eingeben.';
        return;
      }
      moveRequest = {id: selectedId, delta};
    }
    const booleanRequest = booleanOperation.value ? {
      operation: booleanOperation.value,
      targetId: booleanTarget.value,
      toolId: booleanTool.value,
    } : null;
    let extrudeRequest;
    if (activeTool === 'extrude') {
      const depth = extrudeDepth.valueAsNumber;
      if (!Number.isFinite(depth) || !extrudeDepth.validity.valid) {
        status.textContent = 'Eine Tiefe von 0,01 bis 10.000 mm eingeben.';
        return;
      }
      extrudeRequest = {mode: extrudeMode, depth, direction: extrudeDirection.value};
    }
    const timing = beginCadTiming();
    const token = {};
    calculation = token;
    status.textContent = 'Vorschau wird berechnet …';
    render();
    try {
      await ensureSession();
      if (calculation !== token) return;
      const operation = finishRequest ? {finish: finishRequest} : drillRequest ? {drill: drillRequest} : attach ? {attach}
        : moveRequest ? {move: moveRequest} : extrudeRequest ? {extrude: extrudeRequest}
        : booleanRequest ? {boolean: booleanRequest} : editingId ? {edit: {id: editingId, ...form.read()}}
        : {body: bodyFromForm(template.value, form, confirmedScene.meshes)};
      if (timing) timing.operation = Object.keys(operation)[0];
      const pending = await request('project.preview', {revision: confirmed.revision, ...operation}, timing);
      if (calculation !== token) return;
      const bodyId = attach?.supportId ?? moveRequest?.id ?? pending.resultId ?? editingId ?? operation.body?.id;
      const repair = pending.drillRepair;
      const next = await readScene(repair?.text ?? pending.text, timing);
      if (calculation !== token) return;
      if (next.viewError || !next.nodes.some(node => node.id === bodyId && node.selectable)) {
        await request('project.discard', {revision: pending.revision});
        throw Error(next.viewError || (booleanRequest || extrudeRequest || drillRequest || finishRequest ? 'Die Vorschau enthält keinen sichtbaren Ergebniskörper.' :
          'Der neue Körper liegt auf einer ausgeblendeten Ebene oder in einem ausgeblendeten Ordner.'));
      }
      if (repair) {
        drillRepair = {stepId: repair.stepId, edgeIndex: repair.edgeIndex, bodyId, operation: drillRequest};
        topologyState = {kind: 'edge', id: bodyId, edges: repair.edges};
        setScene(next, bodyId);
        status.textContent = `${repair.kind === 'round' ? 'Verrundung' : 'Fase'} mit ${formatCoordinate.format(repair.amount)} mm: Kante im Zwischenstand neu wählen, dann Vorschau prüfen.`;
        return;
      }
      if (drillRepair) {
        drillRepair = undefined;
        topologyState = undefined;
      }
      proposal = {...pending, bodyId, originalSelection: booleanRequest?.targetId ?? selectedId,
        attachmentChange: !!(attach || moveRequest || extrudeRequest), attachOnly: !!attach, drillChange: !!drillRequest};
      setScene(next, bodyId, timing);
      finishCadTiming(timing);
      status.textContent = 'Vorschau · noch nicht übernommen.';
    } catch (error) {
      if (calculation === token) {
        const correction = finishRequest && /Radius|Fase|Verrund|Kante/i.test(error.message)
          ? ' Ein kleineres Maß eingeben oder eine andere Kante wählen.'
          : '';
        status.textContent = error.message + correction;
      }
    } finally {
      if (calculation === token) {
        calculation = undefined;
        render();
      }
    }
  }

  function abandon() {
    if ((!proposal && !calculation && !drillRepair) || busy) return;
    const originalSelection = proposal?.originalSelection ?? selectedId;
    if (drillRepair) topologyState = undefined;
    drillRepair = undefined;
    proposal = undefined;
    calculation = undefined;
    if (confirmed && workerGeneration === tabletCadWorker.generation) {
      // Post the discard before another action can enqueue a new preview.
      request('project.discard', {revision: confirmed.revision}).catch(error => {
        if (!busy && !calculation && !proposal) status.textContent = error.message;
      });
    }
    setScene(confirmedScene, originalSelection);
    status.textContent = 'Vorschau verworfen.';
  }

  async function history(action) {
    await ensureSession();
    const isUndo = action === 'project.undo';
    if (!(isUndo ? confirmed.undo : confirmed.redo)) {
      status.textContent = 'Für diesen Stand ist kein weiterer Verlauf verfügbar.';
      return;
    }
    const next = await request(action, {revision: confirmed.revision});
    proposal = undefined;
    setEditing();
    if (activeTool !== 'align') chooseTool();
    await checkpoint(next);
    preserveAlignmentCamera = activeTool === 'align';
    try { await setConfirmed(next); }
    finally { preserveAlignmentCamera = false; }
    status.textContent = isUndo ? 'Änderung rückgängig gemacht.' : 'Änderung wiederhergestellt.';
  }

  drawing.onclick = () => void run(async () => {
    if (!drawingSheet.hidden) {closeDrawing(); return;}
    await showDrawing(await request('project.drawingViews', {revision:confirmed.revision,targetId:selectedId,dimension:'detailed'}));
  });
  drawingActual.onclick=()=>void run(async()=>{
    if(!currentDrawing)return;
    const {result,toSvg}=currentDrawing;
    const {showDrawingViewer}=await import('./tablet-drawing-viewer.js');
    await showDrawingViewer(bridge,{actual:true,name:result.name,sheet:result.sheet,
      svg:toSvg(result,{includeHidden:showHiddenDrawingEdges,forExport:true}),
      notice:'Blattansicht · Maße in mm',canSave:!drawingSave.hidden});
  });
  drawingHiddenEdges.onclick = () => {
    if (!currentDrawing) return;
    const includeHidden = !showHiddenDrawingEdges;
    renderDrawing(currentDrawing, includeHidden);
    showHiddenDrawingEdges = includeHidden;
  };
  hiddenEdges.onclick = () => {
    showHiddenEdges = !showHiddenEdges;
    hiddenEdges.setAttribute('aria-pressed', String(showHiddenEdges));
    writeHiddenEdges(showHiddenEdges);
    if (viewport) viewport.setHiddenEdges(showHiddenEdges);
    status.textContent = showHiddenEdges ? 'Verdeckte Kanten eingeblendet.' : 'Verdeckte Kanten ausgeblendet.';
    render();
  };
  drawingStore.onclick = () => void run(async () => {
    const targetId = selectedId;
    const pending = await request('project.previewDrawing',{revision:confirmed.revision,targetId,dimension:'detailed'});
    try {
      const next = await readScene(pending.text);
      if (next.viewError) throw Error(next.viewError);
      const sheet = parseTabletCadModel(pending.text).drawings.sheets.at(-1);
      chooseTool();
      setEditing();
      proposal = {...pending,bodyId:targetId,originalSelection:targetId,attachOnly:true};
      setScene(next,targetId);
      await showDrawing({name:sheet.name,sheet});
      status.textContent = 'Blattvorschau · Übernehmen legt die Zeichnung im CAD-Projekt ab.';
    } catch (error) {
      proposal = undefined;
      await request('project.discard',{revision:confirmed.revision});
      setScene(confirmedScene,targetId);
      throw error;
    }
  });
  drawingSave.onclick = () => void run(async () => {
    if (!currentDrawing) return;
    const {result: drawing, toSvg} = currentDrawing;
    const svg = toSvg(drawing, {forExport: !!drawing.sourceSignatures, includeHidden: showHiddenDrawingEdges});
    const result = await bridge.saveCadDrawing(drawing.name, svg);
    if (result.error) throw Error(result.error);
    if (result.ok) status.textContent = 'SVG-Zeichnung gespeichert.';
  });
  measureForm.onsubmit = event => {
    event.preventDefault();
    if (measureSubmit.disabled) return;
    void run(async () => {
      clearMeasurement();
      await ensureSession();
      const change = drillChangeFromQuestion(measureQuestion.value);
      if (change) {
        const pending = await request('project.previewDrillBatch',{
          revision:confirmed.revision,targetId:selectedId,...change,
        });
        try {
          const next = await readScene(pending.text);
          if (next.viewError) throw Error(next.viewError);
          const bodyIds = new Set(pending.verification.targets.map(target=>target.id));
          if ([...bodyIds].some(id=>!next.nodes.some(node=>node.id===id&&node.selectable)))
            throw Error('Mindestens ein Vorschaukörper ist unsichtbar.');
          chooseTool();
          setEditing();
          proposal = {...pending,bodyId:pending.resultId,bodyIds,originalSelection:selectedId};
          setScene(next,pending.resultId);
        } catch(error) {
          await request('project.discard',{revision:confirmed.revision});
          throw error;
        }
        const {count,diameter,targets} = pending.verification;
        const names = targets.map(({name,beforeDiameter,bores})=>
          `${name} (${bores.length} × Ø ${formatCoordinate.format(beforeDiameter)} auf ${formatCoordinate.format(diameter)} mm)`);
        measureAnswer.textContent = names.join(' · ');
        measureData.textContent = JSON.stringify(pending.verification,null,2);
        measureAnswer.hidden = measureProof.hidden = false;
        status.textContent = `Vorschau · ${count} Bohrungen geprüft. Übernehmen oder verwerfen.`;
        return;
      }
      const {answer, context, measurement} = await answerThicknessQuestion(measureQuestion.value, {
        request, revision: confirmed.revision, targetId: selectedId,
      });
      measureAnswer.textContent = answer;
      measureData.textContent = JSON.stringify({context, measurement}, null, 2);
      measureAnswer.hidden = measureProof.hidden = false;
    });
  };
  preview.onclick = () => void calculate();
  multiple.onclick = () => {
    multiplePick = !multiplePick;
    status.textContent = multiplePick ? 'Körper auf der Fläche oder in der Liste antippen.' : '';
    render();
  };
  align.onclick = () => {
    if (activeTool === 'align') return leaveAlignment();
    chooseTool('align');
    setAlignmentReference();
    select(selectedIds);
  };
  alignReset.onclick = () => setAlignmentReference();
  drill.onclick = () => {
    chooseTool(activeTool === 'drill' ? undefined : 'drill');
    status.textContent = '';
    render();
  };
  drillThrough.onchange = render;
  finishKind.onchange = () => {
    status.textContent = '';
    render();
  };
  photoFace.onclick = () => void run(async () => {
    await ensureSession();
    const selected = topologyState?.selected;
    if (!selected?.faceIndex || topologyRevision !== confirmed.revision) throw Error('Modellfläche erneut auswählen.');
    const {id, faceIndex} = selected;
    const face = await request('project.photoFace', {revision: confirmed.revision, id, faceIndex});
    await openModelPhoto(face);
  });
  editFaceSketch.onclick = () => void run(async () => {
    await ensureSession();
    const attachment = confirmedScene.attachment;
    if (!attachment) return;
    const revision = confirmed.revision;
    const bodyId = attachment.workplane.reference.objectId;
    await openAttachedSketch({
      attachment,
      loadHiddenEdges: () => request('project.attachedSketchHiddenEdges', {revision}),
      save: async sketch => {
        await ensureSession();
        if (confirmed.revision !== revision)
          throw Error('Das CAD-Projekt wurde geändert. Flächenskizze neu öffnen.');
        const pending = await request('project.previewAttachedSketch', {revision, sketch});
        const next = await request('project.apply', {revision, previewId:pending.previewId});
        await checkpoint(next);
        await setConfirmed(next, bodyId);
        status.textContent = 'Flächenskizze übernommen.';
      },
    });
  });
  pickFace.onclick = () => {
    chooseTool(activeTool === 'attach' ? undefined : 'attach');
    status.textContent = '';
    render();
  };
  move.onclick = () => {
    chooseTool(activeTool === 'move' ? undefined : 'move');
    status.textContent = '';
    render();
  };
  for (const [button, mode, direction] of [[pad, 'add', 'normal'], [pocket, 'cut', 'opposite']]) {
    button.onclick = () => {
      status.textContent = '';
      if (activeTool === 'extrude' && extrudeMode === mode) {
        chooseTool();
        render();
        return;
      }
      const {sketch, workplane} = confirmedScene.attachment;
      chooseTool('extrude');
      extrudeMode = mode;
      extrudeDepth.value = String(resolveCadSketch(sketch).height);
      extrudeDirection.value = direction;
      select(workplane.reference.objectId);
    };
  }
  sketchSource.onchange = () => {
    status.textContent = '';
    render();
  };
  sketchFile.onclick = () => void run(async () => {
    const result = await bridge.openTabletSketch();
    if (result.error) throw Error(result.error);
    if (!result.ok) return;
    const name = result.name ?? 'Tablet-Skizze.ocad';
    if (!/\.ocad$/i.test(name)) throw Error('Für diesen Schritt eine gespeicherte OCAD-Skizze wählen.');
    const imported = readTabletSketchFile({...result, name});
    fileSketch = {name: imported.name || 'Geladene Skizze', sketch: imported.sketch};
    refreshSketchSources();
    sketchSource.value = 'file:';
  });
  booleanOperation.onchange = () => {
    setEditing();
    status.textContent = '';
    if (booleanOperation.value) {
      if (!booleanTarget.value && [...booleanTarget.options].some(option => option.value === selectedId))
        booleanTarget.value = selectedId;
    } else {
      booleanTarget.value = booleanTool.value = '';
    }
    render();
  };
  booleanTarget.onchange = booleanTool.onchange = event => {
    status.textContent = '';
    if (event.target.value) select(event.target.value);
    else render();
  };
  topology.onchange = () => void run(async () => {
    chooseTool(topology.value ? 'topology' : undefined);
    if (topology.value === 'edge') await loadTopologyEdges(selectedId);
    if (topology.value === 'face') {
      topologyState = {kind: 'face', edges: []};
      status.textContent = 'Auf eine sichtbare CAD-Fläche tippen.';
    }
  });
  quality.onchange = () => void run(async () => {
    const previous = displayQuality;
    displayQuality = quality.value;
    const next = await readScene(confirmedScene.text);
    if (next.viewError) {
      displayQuality = quality.value = previous;
      throw Error(next.viewError);
    }
    confirmedScene = next;
    setScene(next);
  });
  template.onchange = () => {
    abandon();
    setEditing();
    render();
  };
  edit.onclick = () => {
    const node = confirmedScene.nodes.find(node => node.id === selectedId);
    if (!editingId && !editablePrimitive(node)) return;
    setEditing(editingId ? undefined : node);
    render();
  };
  discard.onclick = abandon;
  apply.onclick = () => void run(async () => {
    if (!proposal) return;
    const pending = proposal;
    if (workerGeneration !== tabletCadWorker.generation) {
      proposal = undefined;
      setScene(confirmedScene);
      throw Error('Der CAD-Kern wurde neu gestartet. Bitte Vorschau erneut berechnen.');
    }
    try {
      const next = await request('project.apply', {revision: pending.revision, previewId: pending.previewId});
      await checkpoint(next);
      proposal = undefined;
      if (editingId) setEditing();
      if (pending.attachmentChange || pending.drillChange) chooseTool();
      await setConfirmed(next, pending.bodyId);
      status.textContent = 'Vorschau übernommen.';
    } catch (error) {
      proposal = undefined;
      setScene(confirmedScene);
      throw error;
    }
  });
  undo.onclick = () => void run(() => history('project.undo'));
  redo.onclick = () => void run(() => history('project.redo'));
  function releaseImport(selected) {
    if (selected?.format === 'fnpack') void bridge.fnpackRelease(selected.sourceId).catch(() => {});
  }

  function clearOpenConfirmation(consumed) {
    if (pendingImport !== consumed) releaseImport(pendingImport);
    confirmOpen = false;
    pendingImport = undefined;
  }

  async function activateFile(opened, {saved = true, writeCheckpoint = true} = {}) {
    const snapshot = opened.project ? await loadSession(opened.text.replace(/^\uFEFF/, '')) : undefined;
    if (writeCheckpoint) await retainConfirmedFile({name: opened.name, text: opened.text, saved});
    if (!snapshot) releaseCaches();
    file = opened;
    proposal = undefined;
    fileSketch = undefined;
    chooseTool();
    booleanOperation.value = booleanTarget.value = booleanTool.value = '';
    setEditing();
    confirmed = snapshot;
    savedRevision = originalRevision = saved ? snapshot?.revision : undefined;
    confirmedScene = emptyScene;
    if (snapshot) await setConfirmed(snapshot, null);
    else setScene(emptyScene, null);
  }
  function captureRecent(recentId) {
    if (!recentId || !onRecent) return;
    try {
      render();
      const canvas = el('viewport').querySelector('canvas');
      void Promise.resolve(onRecent(recentId, canvas)).catch(() => {});
    } catch {
      // Thumbnail capture must never interrupt opening or saving.
    }
  }
  function openFile(selected) {
    if (busy || calculation) {
      if (selected !== pendingImport) releaseImport(selected);
      return;
    }
    return run(async () => {
      try {
        await restore();
      } catch (error) {
        if (selected !== pendingImport) releaseImport(selected);
        throw error;
      }
      if (dirty() && !confirmOpen) {
        confirmOpen = true;
        pendingImport = selected;
        status.textContent = 'Kopie speichern oder das andere Projekt ohne Speichern öffnen.';
        return;
      }
      clearOpenConfirmation(selected);
      const opened = await files.open(selected);
      if (opened) {
        await activateFile(opened);
        captureRecent(opened.recentId);
      }
    });
  }
  open.onclick = () => void openFile(pendingImport);
  async function previewStep(selected, assembly = false) {
    if (selected.error) throw Error(selected.error);
    if (!selected.ok) return;
    await ensureSession();
    if (proposal || isOpaque()) throw Error('Zuerst die aktuelle Vorschau abschließen oder ein bearbeitbares CAD-Projekt öffnen.');
    const pending = await request('project.previewStep', {
      revision: confirmed.revision, name: selected.name, bytes: new Uint8Array(selected.buffer), assembly,
    });
    try {
      const next = await readScene(pending.text);
      if (next.viewError || !next.nodes.some(node => node.id === pending.resultId && node.selectable)) {
        throw Error(next.viewError || 'Der STEP-Körper ist im aktuellen Projekt nicht sichtbar.');
      }
      chooseTool();
      setEditing();
      const existing = new Set(confirmedScene.nodes.map(node => node.id));
      const bodyIds = new Set(next.nodes.filter(node => !existing.has(node.id)).map(node => node.id));
      proposal = {...pending, bodyId: pending.resultId, bodyIds, originalSelection: selectedId};
      setScene(next, pending.resultId);
      status.textContent = bodyIds.size === 1 ? 'STEP-Vorschau · Übernehmen fügt den Körper zum Projekt hinzu.'
        : `STEP-Vorschau · Übernehmen fügt ${bodyIds.size} Körper mit ihrer Baugruppenstruktur hinzu.`;
    } catch (error) {
      await request('project.discard', {revision: pending.revision});
      throw error;
    }
  }
  stepImport.onclick = () => void run(async () => previewStep(await bridge.openCadStep()));
  stepAssembly.onclick = () => void run(async () => previewStep(await bridge.openCadStep(), true));
  stepExport.onclick = () => void run(async () => {
    await ensureSession();
    const {name, bytes} = await request('project.exportStep', {revision: confirmed.revision, id: selectedId});
    const result = await bridge.saveCadStep(name, bytes);
    if (result.error) throw Error(result.error);
    if (result.ok) status.textContent = 'STEP-Datei gespeichert.';
  });
  keep.onclick = () => {
    clearOpenConfirmation();
    status.textContent = '';
    render();
  };
  save.onclick = () => void run(async () => {
    const text = copyText(confirmed);
    if (typeof text !== 'string') return;
    const name = documentName();
    let savedRecentId;
    if (await files.saveCopy({name, text}, {onRecent: id => { savedRecentId = id; }})) {
      savedRevision = confirmed?.revision;
      clearOpenConfirmation();
      try {
        await files.checkpoint({name, text, saved: true});
        status.textContent = 'Dateikopie gespeichert.';
      } catch (error) {
        status.textContent = 'Dateikopie gespeichert. ' + error.message;
      }
      captureRecent(savedRecentId);
    }
  });
  close.onclick = () => {
    abandon();
    chooseTool();
    clearOpenConfirmation();
    dialog.close();
    releaseCaches();
  };
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (busy) return;
    if (proposal || calculation || drillRepair) abandon();
    else if (activeTool === 'align') leaveAlignment();
    else if (activeTool || multiplePick) {
      multiplePick = false;
      chooseTool();
      status.textContent = '';
      render();
    } else close.onclick();
  });
  document.addEventListener('keydown', event => {
    if (!dialog.open || event.defaultPrevented || event.altKey) return;
    const focusedDialog = event.target.closest?.('dialog');
    if ((focusedDialog && focusedDialog !== dialog) || event.target.closest?.('input,textarea,select,[contenteditable="true"]')) return;
    const key = event.key.toLowerCase();
    const modifier = event.ctrlKey || event.metaKey;
    const command = modifier ? {z: event.shiftKey ? redo : undo, y: redo, o: open, s: save}[key] : key === 'l' ? align : undefined;
    if (command) {
      event.preventDefault();
      command.click();
    } else if (!modifier && key === 'f') {
      event.preventDefault();
      viewport?.fit();
    } else if (modifier && key === 'a' && !busy && !calculation && !proposal && (!activeTool || activeTool === 'align')) {
      event.preventDefault();
      select(new Set(scene.nodes.filter(node => node.selectable).map(node => node.id)));
    }
  });
  setEditing();

  function showDialog() {
    if (!dialog.open) {
      dialog.showModal();
      if (!viewport) {
        try {
          const viewportHost = el('viewport');
          viewport = createTabletCadViewport(viewportHost, {onSelect: pick, onViewChange: () => markers?.draw(), gestureSettings});
          viewport.setHiddenEdges(showHiddenEdges);
          markers = createTabletAlignMarkers({viewport: viewportHost, projectPoint: viewport.projectPoint,
            onAlign: (axis, mode) => void applyAlignment(axis, mode),
            onPreview: (axis, mode) => viewport.setAlignmentPreview(displayedAlignment?.plans[axis][mode]),
            onClearPreview: () => viewport.setAlignmentPreview()});
        } catch (error) {
          el('viewport').textContent = error.message;
        }
      }
      render();
    }
  }

  selectAll.onclick = () => {
    chooseTool();
    setEditing();
    select(new Set(scene.nodes.filter(node => node.selectable).map(node => node.id)));
  };

  toWorkplane.onclick = () => void run(async () => {
    const selected = selectedIds;
    const bodies = confirmedScene.nodes.filter(node => node.selectable && selected.has(node.id));
    if (!bodies.length) throw Error('Bitte mindestens einen CAD-Körper auswählen.');
    const revision = confirmed.revision;
    const isCurrent = () => dialog.open && confirmed?.revision === revision && selectedIds === selected;
    const ids = bodies.map(body => body.id);
    const {meshes} = await request('project.view', {
      revision, ids, ...(bodies.length > 1 ? {quality:'coarse'} : {}),
    });
    const byId = new Map(ids.map(id => [id, []]));
    for (const mesh of meshes) byId.get(mesh.rootId ?? mesh.id)?.push(mesh);
    await addTo3D({parts:bodies.map(body => ({body,meshes:byId.get(body.id)})),
      assembly:{...workplaneAssemblyTransfer(confirmedScene, bodies), motion:motionTransfer(confirmedScene.motionData, bodies)}, isCurrent});
    close.onclick();
  });

  return {
    open() {
      if (dialog.open) return;
      showDialog();
      if (!isOpaque()) void run(ensureSession);
    },
    openPairing() {
      pcTransfer?.openPairing();
    },
    openConnection() {
      showDialog();
      const section = el('pc-transfer');
      section.open = true;
      section.scrollIntoView({block:'start'});
    },
    openImported(selected) {
      showDialog();
      return openFile(selected);
    },
    openStepImported(selected) {
      showDialog();
      return run(() => previewStep(selected));
    },
  };
}
