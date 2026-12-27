import {Matrix4, Quaternion, Vector3} from 'three';
import {createCadSketchUI} from '../../src/cad-sketch-ui.js';
import {parseCadProject} from '../../src/cad-project.js';
import {readTabletSketchFile, tabletDxfUnitControls} from './tablet-sketch-import.js';
import {connectTabletSketchInput} from './tablet-sketch-input.js';
import {mountTabletSketchLayout} from './tablet-sketch-layout.js';
import {createSketchToolbarLayout} from './tablet-sketch-toolbar.js';
import {createTabletDrawingDimensions, editTabletDrawingDimension} from './tablet-sketch-draw-dimensions.js';
import {mountTabletSketchPractice, tabletSketchExercise} from './tablet-sketch-practice.js';
import {mountTabletSketchPhoto} from './tablet-sketch-photo.js';
import {tabletCadWorker} from './tablet-cad-worker-client.js';
import {tabletFaceSketchDeliveryId} from './tablet-face-sketch-drafts.js';
import {
  createSketchDimensionPrefs,
  filterSketchDimensionEntries,
} from './tablet-sketch-dimension-prefs.js';
import {openTabletDimensionPad} from './tablet-number-pad.js';
import {signedContourOffsetDistance, formatOffsetBadge} from './tablet-sketch-offset-drag.js';
import {
  emptyTabletSketch, readTabletSketchDraft, writeTabletSketchDraft, readTabletSketchPhoto, writeTabletSketchPhoto,
  TABLET_SKETCH_DRAFT_KEY, TABLET_PC_SKETCH_DRAFT_KEY,
} from './tablet-sketch-drafts.js';
import './tablet-sketch.css';

const fileLimit = 8 * 1024 * 1024;

import {markerCamPart} from './marker-cam-part.js';
import {makePartPhoto} from './part-photo.js';
import {resolveCadSketch} from '../../src/cad-sketch.js';

import {markerCamDraftPrefix, markerCamGroup, commitMarkerCamGroup} from './marker-cam-group.js';
const svgPhotoDraftPrefix = 'formnaro-tablet-svg-photo-sketch-';
const modelPhotoPrefix = 'formnaro-tablet-model-photo-';
// Exercise and attached-face sessions use Symbols and have no stored photo key.
const photoDraftPrefix = key => typeof key === 'string'
  ? [markerCamDraftPrefix, svgPhotoDraftPrefix, modelPhotoPrefix].find(prefix => key.startsWith(prefix))
  : undefined;

export function createTabletSketch({bridge, toast, gestureSettings, openGestures, addTo3D, openSketchbook, onDraftSwitchAvailable, openToolbarSettings, toolbarLayout = createSketchToolbarLayout()}) {
  const compute = tabletCadWorker.request;
  const dialog = document.createElement('dialog');
  dialog.id = 'modal';
  dialog.className = 'tablet-sketch-dialog';
  let draftKey = TABLET_SKETCH_DRAFT_KEY;
  let proposal, generation = 0, frame, remote, layout, endExercise;
  let currentDraft, drawingDimensions, photo, photoDraftId, restoredPhoto;
  let faceDraft, bodyFace, scannedName;
  let dimensionPrefs;
  let editTool = null;
  let filletFirstId = null;
  let trimFirstId = null;
  let offsetLoopId = null;
  let offsetDrag = null;
  let offsetBadge = null;
  let removeBoardListeners;
  let dimensionAnchorEl;
  let copiedGeometry, pasteCount = 0;
  const practiceKey = Symbol('tablet sketch exercise');
  const bodyFaceKey = Symbol('tablet attached sketch');
  let practice;
  dimensionPrefs = createSketchDimensionPrefs();

  function setRemoteDraft(sketch) {
    const receipt = remote?.receipt;
    writeTabletSketchDraft(draftKey, {
      sketch, frame, history: currentDraft?.history, ...(scannedName ? {name:scannedName} : {}),
      ...(currentDraft?.groups?.length ? {groups: currentDraft.groups} : {}),
      ...(faceDraft ?? {}),
      ...(receipt ? {receipt} : {}), ...(photoDraftId ? {photoDraftId} : {}),
    });
  }

  function clearProposal() {
    generation++;
    proposal = null;
  }
  function saveDraft(sketch, history = currentDraft?.history, groups = currentDraft?.groups) {
    if (draftKey === practiceKey) {
      practice.sketch = sketch;
      practice.history = history;
      practice.groups = groups;
      return;
    }
    currentDraft = {sketch, frame, photoDraftId, history, groups};
    if (draftKey === bodyFaceKey) return true;
    try {
      setRemoteDraft(sketch);
      return true;
    } catch {
      toast('Skizzenentwurf konnte nicht automatisch gesichert werden.', true);
      return false;
    }
  }
  const controller = {
    readSnapshot: () => ({nodes: []}),
    revision: () => 'tablet-sketch',
    cancel: clearProposal,
    discard: id => {if (id === proposal?.previewId) clearProposal();},
    async query(kind, options, {signal} = {}) {
      if (kind !== 'sketchOffset') throw Error('Unbekannte Skizzenabfrage.');
      const result = await compute('offset', options);
      signal?.throwIfAborted();
      return result;
    },
    async preview(operation) {
      const ticket = ++generation;
      const command = operation.commands[0];
      const result = await compute('preview', {sketch: command.sketch, frame});
      if (ticket !== generation) throw new DOMException('Skizze geändert.', 'AbortError');
      proposal = {
        previewId: String(ticket),
        aliases: {sketch: result.target},
        preparedView: {meshes: result.meshes},
        project: result,
      };
      return proposal;
    },
    describe: result => ({
      objects: [{target: {rootId: result.target, path: []}, worldBounds: result.worldBounds}],
    }),
  };

  const editor = createCadSketchUI({
    controller,
    view: {canvas: document.querySelector('#viewport canvas'), clearPreview() {}, setPreview() {}},
    getSelection: () => [],
    select: () => {},
    prepare: () => {},
    toast,
    tabletInput: context => connectTabletSketchInput({
      ...context,
      fingerDrawing: () => gestureSettings.values.fingerDrawingMode !== 'off',
      gestureSettings: () => gestureSettings.values,
      redo: () => {
        const button = dialog.querySelector('#sketch-redo');
        if (button && !button.disabled && button.isConnected) button.click();
      },
      snapContext: () => editor.currentSnapContext(),
    }),
    filterCanvasDimensions: values => filterSketchDimensionEntries(values, dimensionPrefs.values),
    onDrawingDimensions: measurement => drawingDimensions?.show(measurement),
    editDrawingDimension: (anchor, key, measurement) =>
      editTabletDrawingDimension(anchor, key, measurement, error => toast(error.message, true)),
    drawBackground(board) {
      photo?.draw(board);
      if (bodyFace?.guide) board.append(bodyFace.guide);
    },
    onDraftChanged: saveDraft,
    modal(title, content) {
      const top = document.createElement('header');
      top.className = 'tablet-sketch-top';
      const heading = document.createElement('h2');
      heading.textContent = title;
      heading.id = 'tablet-sketch-title';
      dialog.setAttribute('aria-labelledby', heading.id);
      drawingDimensions = createTabletDrawingDimensions(error => toast(error.message, true), {
        prefs: dimensionPrefs,
        onChange: () => editor.refreshDimensions(),
      });
      top.append(heading, drawingDimensions.row);
      const body = document.createElement('div');
      body.innerHTML = content;
      dialog.replaceChildren(top, body);
    },
  });

  document.body.append(dialog);
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    photo?.dispose();
    photo = null;
    bodyFace = null;
    endExercise?.();
    endExercise = null;
    practice = null;
    if (removeBoardListeners) removeBoardListeners();
  });

  function startPractice() {
    if (practice || remote) return;
    const previous = currentDraft ? structuredClone(currentDraft) : readTabletSketchDraft(draftKey);
    practice = {returnKey: draftKey, previous, sketch: tabletSketchExercise()};
    open({sketch: practice.sketch, name: 'Skizzenübung'}, practiceKey);
  }

  function finishPractice() {
    if (!practice) return;
    const {returnKey, previous} = practice;
    practice = null;
    open(previous, returnKey);
    void onDraftSwitchAvailable?.();
  }

  function open(imported = readTabletSketchDraft(), key = TABLET_SKETCH_DRAFT_KEY, target, {replace = false, templateBaseline, attached} = {}) {
    endExercise?.();
    endExercise = null;
    layout?.close();
    layout = null;
    photo?.dispose();
    photo = null;
    const isPracticing = key === practiceKey;
    bodyFace = attached ? {...attached, guide:null} : null;
    remote = key === TABLET_PC_SKETCH_DRAFT_KEY ? {target, receipt: imported?.receipt, sending: false} : null;
    const session = remote;
    draftKey = key;
    scannedName = photoDraftPrefix(key) === markerCamDraftPrefix ? imported?.name : undefined;
    const faceDeliveryId = tabletFaceSketchDeliveryId(key);
    const storedFace = faceDeliveryId ? readTabletSketchDraft(key) : null;
    faceDraft = storedFace && {name: storedFace.name, receivedAt: storedFace.receivedAt};
    frame = imported?.frame;
    photoDraftId = replace && !session ? crypto.randomUUID() : (imported?.photoDraftId ?? null);
    const normal = key === TABLET_SKETCH_DRAFT_KEY || Boolean(photoDraftPrefix(key));
    const history = replace ? undefined : imported?.history;
    const groups = replace ? undefined : imported?.groups;
    const baseline = normal ? emptyTabletSketch(imported?.sketch) : templateBaseline;
    currentDraft = imported?.sketch ? {sketch: imported.sketch, frame, photoDraftId, history, groups} : null;
    if (imported?.sketch) {
      const {history: _history, groups: _groups, ...geometry} = imported;
      editor.openImported(geometry, {checkpoint: history, baseline, groups});
    } else if (normal) editor.openImported({sketch: baseline}, {baseline});
    else editor.open();
    const replacedDraft = replace && !session && saveDraft(editor.state().sketch);
    dialog.scrollTop = 0;
    const attach = dialog.querySelector('#sketch-on-part-start');
    attach.hidden = true;
    const header = document.createElement('div');
    header.className = 'tablet-sketch-header';
    const importButton = document.createElement('button');
    importButton.textContent = 'Skizze öffnen (OCAD, SVG, DXF) …';
    importButton.hidden = isPracticing || !!bodyFace;
    const finishImport = (importedSketch) => {
      if (importedSketch.photo && !photo) throw Error('Öffne die SVG mit Foto in einer normalen 2D-Skizze.');
      const destination = importedSketch.photo
        ? svgPhotoDraftPrefix + Date.now() + '-' + crypto.randomUUID()
        : key;
      open(importedSketch, destination, session?.target, {replace: true});
      if (importedSketch.notes) toast(importedSketch.notes);
    };
    importButton.onclick = async () => {
      header.querySelector('.tablet-sketch-import-unit')?.remove();
      status.textContent = '';
      importButton.disabled = true;
      try {
        const file = await bridge.openTabletSketch();
        if (!dialog.open || !importButton.isConnected) return;
        if (!file.ok) {
          if (file.error) throw Error(file.error);
          return;
        }
        const importedSketch = readTabletSketchFile(file);
        if (importedSketch.withUnit) {
          const controls = tabletDxfUnitControls((unit) => {
            status.textContent = '';
            try {
              finishImport(importedSketch.withUnit(unit));
            } catch (error) {
              status.textContent = error.message;
            }
          });
          status.after(controls);
        } else {
          finishImport(importedSketch);
        }
      } catch (error) {
        status.textContent = error.message;
      } finally {
        importButton.disabled = false;
      }
    };
    const gestures = document.createElement('button');
    gestures.textContent = 'Gesten';
    gestures.setAttribute('aria-haspopup', 'dialog');
    gestures.onclick = openGestures;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    header.append(importButton, gestures, status);
    const fileTools = {import: importButton, gestures};
    if (!session && !isPracticing && !bodyFace && openSketchbook) {
      const notebookButton = document.createElement('button');
      notebookButton.type = 'button';
      notebookButton.textContent = 'Skizzenblock';
      notebookButton.onclick = async () => {
        notebookButton.disabled = true;
        try {
          await openSketchbook();
          if (notebookButton.isConnected && dialog.open) {
            editor.close();
            dialog.close();
          }
        } catch (error) {
          status.textContent = error.message;
        } finally {
          notebookButton.disabled = false;
        }
      };
      header.insertBefore(notebookButton, status);
      fileTools.notebook = notebookButton;
    }
    if (!session && !isPracticing && !bodyFace && bridge.openSketchPhoto) {
      const photoDraftTime = savedKey => Number(savedKey.slice(photoDraftPrefix(savedKey).length).split('-')[0]);
      const photoDrafts = Object.keys(localStorage).filter(photoDraftPrefix).sort((a, b) => photoDraftTime(b) - photoDraftTime(a));
      if (photoDrafts.length || photoDraftPrefix(key)) {
        const received = document.createElement('select');
        received.setAttribute('aria-label', 'MarkerCam-Skizzen öffnen');
        received.add(new Option('Foto-Skizzen öffnen …', ''));
        const format = new Intl.DateTimeFormat('de-DE', {dateStyle: 'short', timeStyle: 'medium'});
        for (const savedKey of photoDrafts) {
          const time = photoDraftTime(savedKey);
          const savedDraft = readTabletSketchDraft(savedKey);
          if (savedKey !== key && Number.isSafeInteger(time) && time > 0 && time <= 8.64e15 && savedDraft?.sketch) {
            received.add(new Option((savedKey.startsWith(modelPhotoPrefix) ? 'Modellfläche · ' : savedKey.startsWith(svgPhotoDraftPrefix) ? 'SVG · ' : (savedDraft.name || 'MarkerCam') + ' · ') + format.format(time), savedKey));
          }
        }
        if (key !== TABLET_SKETCH_DRAFT_KEY) received.add(new Option('Standardentwurf', TABLET_SKETCH_DRAFT_KEY));
        received.onchange = () => {
          const selectedKey = received.value;
          if (selectedKey) open(readTabletSketchDraft(selectedKey) ?? null, selectedKey);
        };
        if (received.options.length > 1) status.before(received);
      }
      const draftId = photoDraftId;
      const writePhoto = saved => {
        void writeTabletSketchPhoto(key, saved ? {...saved, draftId} : null)
          .catch(() => toast('Fotovorlage konnte nicht im Entwurf gespeichert werden.', true));
      };
      photo = mountTabletSketchPhoto(dialog.querySelector('#sketch-board'), {
        pick: bridge.openSketchPhoto,
        getSketch: () => editor.state()?.sketch,
        launchCutout: bridge.launchCutout,
        markerCamTools: bridge.markerCamTools,
        openInNewSketch: receiveInNewSketch,
        showStatus: message => { status.textContent = message; },
        hideDetails: () => layout?.showPanel(false),
        isThreePointCircle: () => dialog.querySelector('#sketch-tool')?.value === 'draw' &&
          dialog.querySelector('#sketch-profile-shape')?.value === 'circle3',
        top: dialog.firstElementChild,
        onChange: writePhoto,
      });
      status.before(photo.open, photo.cutout, photo.receiveSetup, photo.acceptShared, photo.openNew, photo.dismissShared,
        photo.toggle, photo.edit, photo.opacityControl, photo.loupeControl, photo.calibrate, photo.measure, photo.check, photo.remove);
      Object.assign(fileTools, {
        photo: photo.open, cutout: photo.cutout, acceptPhoto: photo.acceptShared, dismissPhoto: photo.dismissShared,
        togglePhoto: photo.toggle, editPhoto: photo.edit, photoOpacity: photo.opacityControl, photoLoupe: photo.loupeControl,
        calibratePhoto: photo.calibrate, measurePhoto: photo.measure, checkPhoto: photo.check, removePhoto: photo.remove,
      });
      if (imported?.photo) {
        photo.importLayer(imported.photo);
      } else if (replacedDraft) {
        writePhoto(null);
      }
      restoredPhoto = undefined;
      if (!replace && !imported?.photo) {
        const openPhoto = photo;
        restoredPhoto = readTabletSketchPhoto(key, draftId).then(saved => openPhoto.restore(saved))
          .catch(() => toast('Fotovorlage konnte nicht aus dem Entwurf geladen werden.', true));
      }
    }
    let hiddenEdges;
    if (bodyFace) {
      const face = bodyFace;
      hiddenEdges = document.createElement('button');
      hiddenEdges.type = 'button';
      hiddenEdges.id = 'tablet-sketch-hidden-edges';
      hiddenEdges.textContent = 'Verdeckte Kanten';
      hiddenEdges.setAttribute('aria-pressed', 'false');
      hiddenEdges.onclick = async () => {
        const on = hiddenEdges.getAttribute('aria-pressed') !== 'true';
        hiddenEdges.disabled = true;
        try {
          if (!face.guide) {
            const {paths} = await face.loadHiddenEdges();
            if (bodyFace !== face || !dialog.open) return;
            const ns = 'http://www.w3.org/2000/svg';
            const group = document.createElementNS(ns, 'g');
            group.id = 'tablet-sketch-hidden-edge-guide';
            group.setAttribute('aria-hidden', 'true');
            group.setAttribute('pointer-events', 'none');
            for (const d of paths) {
              const path = document.createElementNS(ns, 'path');
              path.setAttribute('d', d);
              group.append(path);
            }
            face.guide = group;
            dialog.querySelector('#sketch-board').prepend(group);
            if (!paths.length) {
              status.textContent = 'Der Bezugskörper hat aus dieser Ansicht keine verdeckten Kanten.';
              layout?.showPanel(true);
            }
          }
          face.guide.setAttribute('display', on ? 'inline' : 'none');
          hiddenEdges.setAttribute('aria-pressed', String(on));
        } catch (error) {
          if (bodyFace === face) {
            status.textContent = error.message;
            layout?.showPanel(true);
          }
        } finally {
          hiddenEdges.disabled = false;
        }
      };
    }
    dialog.firstElementChild.append(header);
    const close = dialog.querySelector('#sketch-cancel');
    close.textContent = isPracticing ? 'Übung beenden' : bodyFace ? 'Abbrechen' : 'Schließen';
    if (isPracticing) close.onclick = finishPractice;
    const apply = dialog.querySelector('#sketch-apply');
    apply.textContent = session ? 'Als Vorschau an PC senden'
      : bodyFace ? 'Flächenskizze übernehmen' : 'Für Formnaro speichern (.ocad)';
    const transfer = faceDraft || (!session && !bodyFace && addTo3D) ? document.createElement('button') : null;
    let transferControls = transfer;
    if (faceDraft) {
      transfer.id = 'tablet-sketch-return-to-pc';
      transfer.className = 'primary';
      transfer.type = 'button';
      transfer.textContent = 'An PC senden';
      const mode = document.createElement('select');
      mode.setAttribute('aria-label', 'Schnittart');
      mode.append(new Option('Durchbruch', 'through'), new Option('Tiefe (mm)', 'depth'));
      const depth = document.createElement('input');
      depth.type = 'number';
      depth.min = '0.01';
      depth.max = '10000';
      depth.step = 'any';
      depth.setAttribute('aria-label', 'Tiefe (mm)');
      depth.placeholder = 'mm';
      depth.hidden = true;
      mode.onchange = () => { depth.hidden = mode.value !== 'depth'; };
      transferControls = document.createElement('div');
      transferControls.className = 'tablet-sketch-return-controls';
      transferControls.append(mode, depth, transfer);
      const feedback = document.createElement('p');
      feedback.className = 'tablet-sketch-return-status';
      feedback.setAttribute('role', 'status');
      feedback.hidden = true;
      dialog.firstElementChild.append(feedback);
      let pending;
      transfer.onclick = async () => {
        if (transfer.disabled) return;
        transfer.disabled = true;
        feedback.hidden = false;
        feedback.classList.remove('ai-error');
        feedback.textContent = 'Skizze wird an den PC gesendet …';
        try {
          const sketch = editor.state()?.sketch;
          if (!sketch) throw Error('Keine Skizze geöffnet.');
          const cut = {mode: mode.value};
          if (cut.mode === 'depth') {
            const value = depth.valueAsNumber;
            if (!Number.isFinite(value) || value < 0.01 || value > 10000)
              throw Error('Eine Schnitttiefe zwischen 0,01 und 10.000 mm eingeben.');
            cut.depth = value;
          }
          const snapshot = JSON.stringify({sketch, cut});
          if (pending?.snapshot !== snapshot) pending = {returnId: crypto.randomUUID(), snapshot};
          const response = await bridge.pcTransferReturnFaceSketch({
            id: faceDeliveryId,
            returnId: pending.returnId,
            sketch,
            cut,
          });
          if (!response.ok) throw Error(response.error || 'PC-Verbindung fehlt.');
          switch (response.status) {
            case 'applied':
              pending = undefined;
              feedback.textContent = 'Schnitt am PC ausgeführt.';
              break;
            case 'opened':
              pending = undefined;
              feedback.textContent = 'Skizze am PC geöffnet.';
              break;
            case 'queued':
              feedback.textContent = 'Schnitt am PC vorgemerkt.';
              break;
            default:
              throw Error('PC-Status unbekannt.');
          }
        } catch (error) {
          feedback.classList.add('ai-error');
          feedback.textContent = error.message;
        } finally {
          transfer.disabled = false;
        }
      };
    } else if (transfer) {
      transfer.id = 'tablet-sketch-to-3d';
      transfer.className = 'primary';
      transfer.type = 'button';
      transfer.textContent = 'In Hauptansicht übernehmen';
      transfer.hidden = isPracticing;
      transfer.onclick = async () => {
        if (transfer.disabled) return;
        const state = editor.state();
        const signature = JSON.stringify(state?.sketch);
        const isCurrent = () => dialog.open && transfer.isConnected &&
          signature === JSON.stringify(editor.state()?.sketch);
        transfer.disabled = true;
        transfer.textContent = '3D-Körper wird erstellt …';
        try {
          if (!state?.sketch) throw Error('Keine Skizze geöffnet.');
          const result = proposal && proposal.previewId === state.preview
            ? proposal.project
            : await compute('preview', {sketch: state.sketch, frame});
          if (!isCurrent()) throw Error('Die Skizze wurde inzwischen geändert.');
          const body = parseCadProject(result.text).nodes.find((node) => node.id === result.target);
          let partPhoto;
          if (!frame && photoDraftPrefix(draftKey) === markerCamDraftPrefix) {
            await restoredPhoto;
            if (!isCurrent()) return;
            const layer = photo?.surface();
            if (layer) partPhoto = await makePartPhoto(layer, resolveCadSketch(state.sketch));
          }
          await addTo3D({
            body, meshes: result.meshes, partPhoto,
            name: imported?.name || (isPracticing ? 'Übungsplatte' : 'Tablet-Skizze'),
            isCurrent,
          });
          if (dialog.open && transfer.isConnected) dialog.close();
        } catch (error) {
          const message = dialog.querySelector('#sketch-message');
          if (transfer.isConnected && message) {
            message.textContent = error.message;
            message.classList.add('ai-error');
            dialog.querySelector('#tablet-sketch-panel-toggle[aria-expanded="false"]')?.click();
            message.scrollIntoView({block: 'nearest'});
          }
        } finally {
          transfer.disabled = false;
          transfer.textContent = 'In Hauptansicht übernehmen';
        }
      };
    }
    layout = mountTabletSketchLayout(dialog, header, {
      fileTools,
      gestureSettings,
      transfer: transferControls,
      hiddenEdges,
      openPractice: session || faceDraft || bodyFace ? null : startPractice,
      isPracticing,
      dimensionPrefs,
      toolbarLayout,
      openToolbarSettings,
      refreshDimensions: () => editor.refreshDimensions(),
      grouping(dissolve) {
        try {
          if (editor.groupGeometry(dissolve)) toast(dissolve ? 'Gruppe gelöst.' : 'Konturen gruppiert.');
          else toast(dissolve ? 'Wähle eine Gruppe aus.' : 'Wähle mindestens zwei Konturen aus.', true);
        } catch (error) { toast(error.message, true); }
      },
      clipboard: {
        hasGeometry: () => !!copiedGeometry,
        copy() {
          const selection = editor.copyGeometry();
          if (!selection) {
            toast('Wähle einen Punkt oder ein Element der Kontur.', true);
            return;
          }
          copiedGeometry = selection;
          pasteCount = 0;
          toast('Skizzengeometrie kopiert.');
        },
        paste() {
          if (!copiedGeometry) return false;
          const offset = (pasteCount + 1) * 10;
          try {
            editor.pasteGeometry(copiedGeometry, [offset, offset]);
            pasteCount++;
            return true;
          } catch (error) {
            toast(error.message, true);
            return false;
          }
        },
      },
      editTool: {
        get kind() { return editTool; },
        setKind: (kind) => setEditTool(kind),
      },
      setPenSurface: (bounds, mode) => bridge.sketchPenSurface?.(bounds, mode),
      setFingerMode(value) {
        try {
          gestureSettings.set('fingerDrawingMode', value);
        } catch {
          toast('Gesteneinstellungen konnten nicht dauerhaft gespeichert werden.', true);
        }
        refreshGestures();
      },
    });
    if (faceDraft?.name || bodyFace || (photoDraftPrefix(key) === markerCamDraftPrefix && imported?.name)) dialog.querySelector('#tablet-sketch-title').textContent = imported.name;
    if (!dialog.open) dialog.showModal();
    const editBoard = dialog.querySelector('#sketch-board');
    if (removeBoardListeners) removeBoardListeners();
    removeBoardListeners = installBoardEditListeners(editBoard);
    refreshGestures();
    if (session) {
      const targetLabel = document.createElement('p');
      targetLabel.id = 'tablet-sketch-pc-target';
      const showTarget = () => targetLabel.textContent = session.target
        ? 'PC-Ziel: ' + session.target.name
        : 'Am PC eine Fläche oder Arbeitsebene wählen. Dein Entwurf wird auf dem Tablet gespeichert.';
      const refresh = document.createElement('button');
      refresh.id = 'tablet-sketch-pc-refresh';
      refresh.textContent = 'PC-Ziel aktualisieren';
      refresh.onclick = async () => {
        refresh.disabled = true;
        try {
          const response = await bridge.pcTransferLive();
          if (!response.ok) throw Error(response.error || 'PC-Verbindung fehlt.');
          session.target = response.state?.sketchTarget ?? null;
          showTarget();
          status.textContent = session.target ? 'PC-Ziel aktualisiert.' : 'Am PC ein Skizzenziel wählen.';
        } catch (error) {
          session.target = null;
          showTarget();
          status.textContent = error.message + ' Deine Skizze bleibt auf dem Tablet.';
        } finally {
          refresh.disabled = false;
        }
      };
      const retry = document.createElement('button');
      retry.id = 'tablet-sketch-pc-retry';
      retry.textContent = 'Letzte Übergabe prüfen / erneut senden';
      retry.hidden = !session.receipt;
      async function send(request) {
        if (session.sending) return;
        session.sending = retry.disabled = true;
        retry.hidden = false;
        status.textContent = 'Der PC prüft die Vorschau …';
        try {
          const response = await bridge.pcTransferSketch(request);
          if (!response.ok) throw Error(response.error || 'PC-Verbindung fehlt.');
          const messages = {
            building:'Der PC berechnet die Vorschau.',
            preview:'Vorschau liegt am PC. Dort prüfen und „Skizze übernehmen“ wählen.',
            applied:'Skizze am PC übernommen.',
            discarded:'Vorschau am PC verworfen. Du kannst die Skizze erneut senden.',
            stale:'PC-Zielstand wurde geändert. Wähle am PC ein neues Ziel.',
          };
          status.textContent = messages[response.status] || 'PC-Status unbekannt.';
          if (response.status === 'discarded' && session.receipt === request && remote === session) {
            session.receipt = null;
            setRemoteDraft(editor.state().sketch);
            retry.hidden = true;
          }
        } catch (error) {
          status.textContent = error.message + ' Deine Skizze bleibt auf dem Tablet.';
        } finally {
          session.sending = retry.disabled = false;
        }
      }
      retry.onclick = () => { if (session.receipt) void send(session.receipt); };
      apply.onclick = async () => {
        try {
          const state = editor.state();
          if (!proposal || proposal.previewId !== state?.preview) throw Error('Zuerst Vorschau berechnen.');
          const target = session.target;
          if (!target) throw Error('Zuerst am PC ein Ziel wählen und hier „PC-Ziel aktualisieren“ antippen.');
          const previous = session.receipt;
          const match = previous?.targetId === target.id && previous.opening === target.opening &&
            previous.revision === target.revision && JSON.stringify(previous.sketch) === JSON.stringify(state.sketch);
          const request = match ? previous : {opening:target.opening, revision:target.revision,
            targetId:target.id, deliveryId:crypto.randomUUID(), sketch:state.sketch};
          session.receipt = request;
          setRemoteDraft(state.sketch);
          await send(request);
        } catch (error) {
          status.textContent = error.message;
        }
      };
      showTarget();
      header.append(targetLabel, refresh, retry);
      layout.addFileTools({refreshTarget: refresh, retryTransfer: retry});
      return;
    }
    if (isPracticing) endExercise = mountTabletSketchPractice(dialog, () => practice?.sketch, finishPractice);
    apply.onclick = async () => {
      if (apply.disabled) return;
      try {
        const result = proposal;
        if (!result || result.previewId !== editor.state()?.preview) throw Error('Zuerst Vorschau berechnen.');
        if (bodyFace) {
          apply.disabled = true;
          try {
            await bodyFace.save(editor.state().sketch);
            dialog.close();
          } finally {
            apply.disabled = false;
          }
          return;
        }
        if (new TextEncoder().encode(result.project.text).length > fileLimit) throw Error('Skizzenprojekt überschreitet 8 MB.');
        const saved = await bridge.saveTabletSketch(result.project.text);
        if (saved.ok) status.textContent = 'Bearbeitbare Formnaro-Skizze gespeichert.';
        else if (saved.error) throw Error(saved.error);
      } catch (error) {
        status.textContent = error.message;
      }
    };

    const TURN = 2 * Math.PI;

    function circleThrough3(a, b, c) {
      const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
      if (d === 0) return null;
      const sq1 = a[0] * a[0] + a[1] * a[1];
      const sq2 = b[0] * b[0] + b[1] * b[1];
      const sq3 = c[0] * c[0] + c[1] * c[1];
      const center = [
        (sq1 * (b[1] - c[1]) + sq2 * (c[1] - a[1]) + sq3 * (a[1] - b[1])) / d,
        (sq1 * (c[0] - b[0]) + sq2 * (a[0] - c[0]) + sq3 * (b[0] - a[0])) / d,
      ];
      return {center, radius: Math.hypot(a[0] - center[0], a[1] - center[1])};
    }

    function pointToSegmentDistance(p, a, b) {
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const abLenSq = abx * abx + aby * aby;
      let t = 0;
      if (abLenSq > 0) t = ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / abLenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      return Math.hypot(p[0] - (a[0] + t * abx), p[1] - (a[1] + t * aby));
    }

    function pointInPolygon(p, polygon) {
      let inside = false;
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const yi = polygon[i][1];
        const yj = polygon[j][1];
        if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((polygon[j][0] - polygon[i][0]) * (p[1] - yi)) / (yj - yi) + polygon[i][0]) inside = !inside;
      }
      return inside;
    }

    function loopPolygonPoints(loop, elements) {
      const points = [];
      const byId = new Map(elements.map((element) => [element.id, element]));
      for (const id of loop.elements) {
        const element = byId.get(id);
        if (!element) continue;
        if (element.type === 'line') {
          points.push([...element.start], [...element.end]);
        } else if (element.type === 'circle') {
          const center = element.center;
          const radius = Number(element.diameter) / 2;
          if (!center || !Number.isFinite(radius) || radius <= 0) continue;
          for (let k = 0; k < 8; k += 1) {
            const angle = (k * Math.PI) / 4;
            points.push([center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)]);
          }
        } else if (element.type === 'arc') {
          const circle = circleThrough3(element.start, element.through, element.end);
          if (!circle) {
            points.push([...element.start], [...element.through], [...element.end]);
            continue;
          }
          const startAngle = Math.atan2(element.start[1] - circle.center[1], element.start[0] - circle.center[0]);
          const endAngle = Math.atan2(element.end[1] - circle.center[1], element.end[0] - circle.center[0]);
          let sweep = endAngle - startAngle;
          while (sweep > Math.PI) sweep -= TURN;
          while (sweep < -Math.PI) sweep += TURN;
          const steps = Math.max(4, Math.ceil(Math.abs(sweep) / 0.4));
          for (let k = 0; k <= steps; k += 1) {
            const angle = startAngle + (sweep * k) / steps;
            points.push([circle.center[0] + circle.radius * Math.cos(angle), circle.center[1] + circle.radius * Math.sin(angle)]);
          }
        }
      }
      return points;
    }

    function distancePointToElement(p, element) {
      if (element.type === 'line') return pointToSegmentDistance(p, element.start, element.end);
      if (element.type === 'circle') {
        const center = element.center;
        const radius = Number(element.diameter) / 2;
        if (!center || !Number.isFinite(radius) || radius <= 0) return Infinity;
        return Math.abs(Math.hypot(p[0] - center[0], p[1] - center[1]) - radius);
      }
      if (element.type === 'arc') {
        const circle = circleThrough3(element.start, element.through, element.end);
        if (!circle) return Infinity;
        return Math.abs(Math.hypot(p[0] - circle.center[0], p[1] - circle.center[1]) - circle.radius);
      }
      return Infinity;
    }

    function sketchTapTolerance() {
      const ctm = editBoard.getScreenCTM();
      const scale = ctm ? Math.max(Math.abs(ctm.a), Math.abs(ctm.d)) : 1;
      return Math.max(4, 10 / scale);
    }

    function nearestSketchElement(p, types) {
      const sketch = editor.state()?.sketch;
      const elements = sketch?.elements ?? [];
      const tol = sketchTapTolerance();
      let best, bestDist = Infinity;
      for (const element of elements) {
        if (types && !types.includes(element.type)) continue;
        const distance = distancePointToElement(p, element);
        if (distance < bestDist && distance <= tol) {
          bestDist = distance;
          best = element;
        }
      }
      return best;
    }

    function screenOf(p) {
      const ctm = editBoard.getScreenCTM();
      if (!ctm) return {x: 0, y: 0};
      const sp = editBoard.createSVGPoint();
      sp.x = p[0];
      sp.y = p[1];
      const screen = sp.matrixTransform(ctm);
      return {x: screen.x, y: screen.y};
    }

    function screenToSketch(board, event) {
      const ctm = board.getScreenCTM();
      if (!ctm) return null;
      const sp = board.createSVGPoint();
      sp.x = event.clientX;
      sp.y = event.clientY;
      const user = sp.matrixTransform(ctm.inverse());
      return [user.x, -user.y];
    }

    function dimensionAnchor(screen) {
      if (!dimensionAnchorEl) {
        dimensionAnchorEl = document.createElement('span');
        dimensionAnchorEl.style.position = 'fixed';
        dimensionAnchorEl.style.width = '0';
        dimensionAnchorEl.style.height = '0';
        dimensionAnchorEl.style.pointerEvents = 'none';
        dimensionAnchorEl.style.opacity = '0';
        document.body.append(dimensionAnchorEl);
      }
      dimensionAnchorEl.style.left = screen.x + 'px';
      dimensionAnchorEl.style.top = screen.y + 'px';
      return dimensionAnchorEl;
    }

    function removeOffsetBadge() {
      offsetBadge?.remove();
      offsetBadge = null;
    }

    function showOffsetBadge(p, signed) {
      removeOffsetBadge();
      const screen = screenOf(p);
      const badge = document.createElement('div');
      badge.className = 'tablet-sketch-offset-badge';
      badge.textContent = formatOffsetBadge(signed);
      badge.style.position = 'fixed';
      badge.style.left = (screen.x + 10) + 'px';
      badge.style.top = (screen.y + 10) + 'px';
      badge.style.zIndex = '50';
      badge.style.background = 'var(--panel, #fff)';
      badge.style.border = '1px solid var(--border, #d7dce2)';
      badge.style.borderRadius = '6px';
      badge.style.padding = '2px 8px';
      badge.style.fontSize = '13px';
      badge.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.15)';
      badge.onclick = (event) => {
        event.stopPropagation();
        const value = offsetDrag ? String(offsetDrag.signed) : String(signed);
        openTabletDimensionPad({
          anchor: dimensionAnchor(screen),
          value,
          caption: 'Konturversatz (mm)',
          accept(distance) {
            void applyOffset(distance);
          },
        });
      };
      dialog.append(badge);
      offsetBadge = badge;
    }

    async function applyOffset(distance) {
      const loopId = offsetLoopId;
      if (!loopId) return;
      const sketch = editor.state()?.sketch;
      if (!sketch) return;
      try {
        const result = await controller.query('sketchOffset', {sketch, loopId, distance});
        editor.applyOffsetContour(result.segments, {sourceLoopId: loopId, role: distance >= 0 ? 'outer' : 'hole'});
        editor.refreshDimensions();
        status.textContent = 'Kontur versetzt.';
      } catch (error) {
        toast(error.message, true);
      } finally {
        removeOffsetBadge();
        offsetDrag = null;
        offsetLoopId = null;
        setEditTool(null);
      }
    }

    function applyFilletAt(idA, idB, screen) {
      openTabletDimensionPad({
        anchor: dimensionAnchor(screen),
        value: '2',
        caption: 'Verrundungsradius (mm)',
        accept(radius) {
          try {
            editor.applyFillet(idA, idB, radius);
            editor.refreshDimensions();
            status.textContent = 'Ecke verrundet.';
          } catch (error) {
            toast(error.message, true);
          }
          filletFirstId = null;
          setEditTool(null);
        },
      });
    }

    function applyTrim(id, cutterId) {
      try {
        editor.trimEdge(id, cutterId);
        editor.refreshDimensions();
        status.textContent = 'Kante gestutzt.';
      } catch (error) {
        toast(error.message, true);
      }
    }

    function handleEditTap(p) {
      const elements = (editor.state()?.sketch?.elements) ?? [];
      if (editTool === 'fillet') {
        const edge = nearestSketchElement(p, ['line']);
        if (!edge) {
          status.textContent = 'Gerade Kante antippen.';
          return;
        }
        if (filletFirstId === null) {
          filletFirstId = edge.id;
          status.textContent = 'Zweite Kante der Ecke antippen.';
          return;
        }
        if (edge.id === filletFirstId) {
          status.textContent = 'Wähle eine andere Kante.';
          return;
        }
        applyFilletAt(filletFirstId, edge.id, screenOf(p));
        return;
      }
      if (editTool === 'trim') {
        const edge = nearestSketchElement(p, ['line', 'arc', 'circle']);
        if (!edge) {
          status.textContent = 'Kante antippen.';
          return;
        }
        if (trimFirstId === null) {
          trimFirstId = edge.id;
          status.textContent = 'Schnittkante antippen.';
          return;
        }
        if (edge.id === trimFirstId) {
          status.textContent = 'Wähle eine andere Kante als Schnittkante.';
          return;
        }
        applyTrim(trimFirstId, edge.id);
        trimFirstId = null;
        setEditTool(null);
        return;
      }
    }

    function installBoardEditListeners(board) {
      const down = (event) => {
        if (board.dataset.photoCalibrating || editTool !== 'offset') return;
        const p = screenToSketch(board, event);
        if (!p) return;
        const sketch = editor.state()?.sketch;
        const loops = sketch?.loops ?? [];
        const elements = sketch?.elements ?? [];
        const tol = sketchTapTolerance();
        let best, bestDist = Infinity;
        for (const loop of loops) {
          const polygon = loopPolygonPoints(loop, elements);
          if (polygon.length < 3) continue;
          let minDist = Infinity;
          for (let i = 0; i < polygon.length; i += 1) {
            const a = polygon[i];
            const b = polygon[i === polygon.length - 1 ? 0 : i + 1];
            const d = pointToSegmentDistance(p, a, b);
            if (d < minDist) minDist = d;
          }
          if (minDist <= tol && minDist < bestDist) {
            bestDist = minDist;
            best = {loop, polygon};
          }
        }
        if (!best) return;
        offsetLoopId = best.loop.id;
        const inside = pointInPolygon(p, best.polygon);
        offsetDrag = {loopId: best.loop.id, start: p, current: p, signed: inside ? -bestDist : bestDist};
        event.stopPropagation();
        showOffsetBadge(p, offsetDrag.signed);
      };
      const move = (event) => {
        if (!offsetDrag) return;
        const p = screenToSketch(board, event);
        if (!p) return;
        const sketch = editor.state()?.sketch;
        const loop = sketch?.loops?.find((l) => l.id === offsetDrag.loopId);
        const elements = sketch?.elements ?? [];
        const polygon = loop ? loopPolygonPoints(loop, elements) : [];
        let signed = offsetDrag.signed;
        if (polygon.length >= 3) {
          let minDist = Infinity;
          for (let i = 0; i < polygon.length; i += 1) {
            const a = polygon[i];
            const b = polygon[i === polygon.length - 1 ? 0 : i + 1];
            const d = pointToSegmentDistance(p, a, b);
            if (d < minDist) minDist = d;
          }
          if (minDist >= 0.2) signed = pointInPolygon(p, polygon) ? -minDist : minDist;
        }
        offsetDrag.current = p;
        offsetDrag.signed = signed;
        event.stopPropagation();
        showOffsetBadge(p, signed);
      };
      const up = (event) => {
        if (board.dataset.photoCalibrating) return;
        if (editTool === 'offset') {
          offsetDrag = null;
          event.stopPropagation();
          return;
        }
        if (editTool === 'fillet' || editTool === 'trim') {
          const p = screenToSketch(board, event);
          if (p) handleEditTap(p);
          event.stopPropagation();
        }
      };
      board.addEventListener('pointerdown', down, {capture: true});
      board.addEventListener('pointermove', move, {capture: true});
      board.addEventListener('pointerup', up, {capture: true});
      return () => {
        board.removeEventListener('pointerdown', down, {capture: true});
        board.removeEventListener('pointermove', move, {capture: true});
        board.removeEventListener('pointerup', up, {capture: true});
        removeOffsetBadge();
        offsetDrag = null;
        offsetLoopId = null;
      };
    }

    function setEditTool(kind) {
      editTool = kind === editTool ? null : kind;
      if (editTool !== 'fillet') filletFirstId = null;
      if (editTool !== 'trim') trimFirstId = null;
      if (editTool !== 'offset') {
        removeOffsetBadge();
        offsetDrag = null;
        offsetLoopId = null;
      }
      if (editTool === null) status.textContent = '';
    }
  }

  function refreshGestures() {
    const {fingerDrawingMode, pan, zoom} = gestureSettings.values;
    const hint = dialog.querySelector('.tablet-sketch-usage, .sketch-editor > div > .small-note');
    const navigation = [pan && 'verschieben', zoom && 'zoomen'].filter(Boolean);
    if (hint) hint.textContent = (fingerDrawingMode === 'off' ? 'Mit S Pen zeichnen' : 'Mit Stift oder Finger zeichnen') +
      (navigation.length ? ' · Im Ansichtsmodus mit Fingern ' + navigation.join(' und ') : '');
    layout?.update();
  }

  function receiveInNewSketch(result) {
    const id = crypto.randomUUID();
    const key = markerCamDraftPrefix + Date.now() + '-' + id;
    open({sketch: emptyTabletSketch(), photoDraftId: id}, key);
    saveDraft(editor.state().sketch);
    photo.receive(result);
    return true;
  }

  return {open, refreshGestures, startLayoutEditing: () => layout?.startLayoutEditing(),
  acceptsSharedPhoto: target => target === dialog && !!photo,
  canSwitchDraft: target => target === dialog && !practice && !bodyFace,
  openModelPhoto({sketch, frame}) {
    const key = modelPhotoPrefix + Date.now() + '-' + crypto.randomUUID();
    open({sketch, frame, name: 'Modellfläche'}, key, undefined, {replace: true});
    layout?.showPanel(true);
  },
  openAttached({attachment, loadHiddenEdges, save}) {
    const {origin, orientation} = attachment.workplane;
    const frame = new Matrix4().compose(
      new Vector3(...origin), new Quaternion(...orientation), new Vector3(1, 1, 1),
    ).toArray();
    open({sketch:attachment.sketch, name:attachment.name, frame}, bodyFaceKey, undefined, {
      attached:{loadHiddenEdges, save},
    });
  },
  openPcFace(key) {
    if (!tabletFaceSketchDeliveryId(key) || (dialog.open && draftKey === key)) return;
    const draft = readTabletSketchDraft(key);
    if (!draft?.sketch) throw Error('Die Flächenskizze wurde nicht gefunden.');
    open(draft, key);
  },
  async receiveSharedPhoto(result) {
    if (result.markerCamGroup) {
      // Preserve an open editor and its unsaved changes. main.js retries after close.
      if (dialog.open) return false;
      const entries = result.markerCamGroup;
      await addTo3D({
        markerCamScan: async (progress, check) => {
          const items = markerCamGroup(entries);
          const parts = [];
          for (const item of items) {
            check();
            progress(parts.length + 1, items.length);
            try {
              const model = await compute('preview', {sketch:item.sketch});
              const body = parseCadProject(model.text).nodes.find(node => node.id === model.target);
              const partPhoto = item.photo && await makePartPhoto(item.photo, resolveCadSketch(item.sketch));
              parts.push({body, meshes:model.meshes, name:item.name, partPhoto, offset:item.offset, qualityNote:item.qualityNote});
            } catch (error) {
              throw Error(item.name + ' · ' + error.message);
            }
          }
          return {parts, commit: save => commitMarkerCamGroup(items, save),
            warnings:items.filter(i => i.warning).map(i => i.number),
            defaults:items.filter(i => i.defaultHeight).map(i => i.number)};
        },
        isCurrent: () => !dialog.open,
      });
      return true;
    }
    if (result.markerCamPart) {
      const part = markerCamPart(result.markerCamPart, result.blob);
      const id = crypto.randomUUID();
      open({...part, photoDraftId: id}, markerCamDraftPrefix + Date.now() + '-' + id);
      saveDraft(editor.state().sketch);
      toast(part.notes, result.markerCamPart.warning || part.review);
      dialog.querySelector('#tablet-sketch-title').textContent = part.name + ' · ' + part.sketch.loops.slice(1).length + ' Öffnungen';
      return true;
    }
    if (result.markerCamAutoOpen || (result.markerCamRemote && !dialog.open)) return receiveInNewSketch(result);
    if (!dialog.open) open();
    const active = photo;
    if (!active) return false;
    await restoredPhoto;
    if (!dialog.open || photo !== active) return false;
    if (active.receive(result)) layout?.showPanel(true);
    return true;
  }, cancelPhotoPicking(target) {
    return target === dialog && photo?.cancelPicking();
  }, openPc(target) {
    open(readTabletSketchDraft(TABLET_PC_SKETCH_DRAFT_KEY), TABLET_PC_SKETCH_DRAFT_KEY, target);
  }, openTemplate(key, initial) {
    const slot = TABLET_SKETCH_DRAFT_KEY + '-' + key;
    open(readTabletSketchDraft(slot) ?? initial, slot, undefined, {templateBaseline: initial.sketch});
  }};
}
