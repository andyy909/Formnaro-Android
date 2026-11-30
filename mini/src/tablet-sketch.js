import {Matrix4, Quaternion, Vector3} from 'three';
import {createCadSketchUI} from '../../src/cad-sketch-ui.js';
import {parseCadProject} from '../../src/cad-project.js';
import {readTabletSketchFile, tabletDxfUnitControls} from './tablet-sketch-import.js';
import {connectTabletSketchInput} from './tablet-sketch-input.js';
import {mountTabletSketchLayout} from './tablet-sketch-layout.js';
import {createTabletDrawingDimensions, editTabletDrawingDimension} from './tablet-sketch-draw-dimensions.js';
import {mountTabletSketchPractice, tabletSketchExercise} from './tablet-sketch-practice.js';
import {mountTabletSketchPhoto} from './tablet-sketch-photo.js';
import {tabletCadWorker} from './tablet-cad-worker-client.js';
import {tabletFaceSketchDeliveryId} from './tablet-face-sketch-drafts.js';
import {
  emptyTabletSketch, readTabletSketchDraft, writeTabletSketchDraft, readTabletSketchPhoto, writeTabletSketchPhoto,
  TABLET_SKETCH_DRAFT_KEY, TABLET_PC_SKETCH_DRAFT_KEY,
} from './tablet-sketch-drafts.js';
import './tablet-sketch.css';

const fileLimit = 8 * 1024 * 1024;

export function createTabletSketch({bridge, toast, gestureSettings, openGestures, addTo3D, openSketchbook, onDraftSwitchAvailable}) {
  const compute = tabletCadWorker.request;
  const dialog = document.createElement('dialog');
  dialog.id = 'modal';
  dialog.className = 'tablet-sketch-dialog';
  let draftKey = TABLET_SKETCH_DRAFT_KEY;
  let proposal, generation = 0, frame, remote, layout, endExercise;
  let currentDraft, drawingDimensions, photo, photoDraftId, restoredPhoto;
  let faceDraft, bodyFace;
  const practiceKey = Symbol('tablet sketch exercise');
  const bodyFaceKey = Symbol('tablet attached sketch');
  let practice;

  function setRemoteDraft(sketch) {
    const receipt = remote?.receipt;
    writeTabletSketchDraft(draftKey, {
      sketch, frame, history: currentDraft?.history,
      ...(faceDraft ?? {}),
      ...(receipt ? {receipt} : {}), ...(photoDraftId ? {photoDraftId} : {}),
    });
  }

  function clearProposal() {
    generation++;
    proposal = null;
  }
  function saveDraft(sketch, history = currentDraft?.history) {
    if (draftKey === practiceKey) {
      practice.sketch = sketch;
      practice.history = history;
      return;
    }
    currentDraft = {sketch, frame, photoDraftId, history};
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
    }),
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
      drawingDimensions = createTabletDrawingDimensions(error => toast(error.message, true));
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
    const faceDeliveryId = tabletFaceSketchDeliveryId(key);
    const storedFace = faceDeliveryId ? readTabletSketchDraft(key) : null;
    faceDraft = storedFace && {name: storedFace.name, receivedAt: storedFace.receivedAt};
    frame = imported?.frame;
    photoDraftId = replace && !session ? crypto.randomUUID() : (imported?.photoDraftId ?? null);
    const normal = key === TABLET_SKETCH_DRAFT_KEY;
    const history = replace ? undefined : imported?.history;
    const baseline = normal ? emptyTabletSketch(imported?.sketch) : templateBaseline;
    currentDraft = imported?.sketch ? {sketch: imported.sketch, frame, photoDraftId, history} : null;
    if (imported?.sketch) {
      const {history: _history, ...geometry} = imported;
      editor.openImported(geometry, {checkpoint: history, baseline});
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
      open(importedSketch, key, session?.target, {replace: true});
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
    }
    if (!session && !isPracticing && !bodyFace && bridge.openSketchPhoto) {
      const draftId = photoDraftId;
      const writePhoto = saved => {
        void writeTabletSketchPhoto(key, saved ? {...saved, draftId} : null)
          .catch(() => toast('Fotovorlage konnte nicht im Entwurf gespeichert werden.', true));
      };
      photo = mountTabletSketchPhoto(dialog.querySelector('#sketch-board'), {
        pick: bridge.openSketchPhoto,
        launchCutout: bridge.launchCutout,
        showStatus: message => { status.textContent = message; },
        hideDetails: () => layout?.showPanel(false),
        isThreePointCircle: () => dialog.querySelector('#sketch-tool')?.value === 'draw' &&
          dialog.querySelector('#sketch-profile-shape')?.value === 'circle3',
        top: dialog.firstElementChild,
        onChange: writePhoto,
      });
      status.before(photo.open, photo.cutout, photo.acceptShared, photo.dismissShared,
        photo.toggle, photo.opacityControl, photo.loupeControl, photo.calibrate, photo.measure, photo.remove);
      if (replacedDraft) writePhoto(null);
      restoredPhoto = undefined;
      if (!replace) {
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
          await addTo3D({
            body, meshes: result.meshes,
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
      gestureSettings,
      transfer: transferControls,
      hiddenEdges,
      openPractice: session || faceDraft || bodyFace ? null : startPractice,
      isPracticing,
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
    if (faceDraft?.name || bodyFace) dialog.querySelector('#tablet-sketch-title').textContent = imported.name;
    if (!dialog.open) dialog.showModal();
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
  }

  function refreshGestures() {
    const {fingerDrawingMode, pan, zoom} = gestureSettings.values;
    const hint = dialog.querySelector('.tablet-sketch-usage, .sketch-editor > div > .small-note');
    const navigation = [pan && 'verschieben', zoom && 'zoomen'].filter(Boolean);
    if (hint) hint.textContent = (fingerDrawingMode === 'off' ? 'Mit S Pen zeichnen' : 'Mit Stift oder Finger zeichnen') +
      (navigation.length ? ' · Im Ansichtsmodus mit Fingern ' + navigation.join(' und ') : '');
    layout?.update();
  }

  return {open, refreshGestures, acceptsSharedPhoto: target => target === dialog && !!photo,
  canSwitchDraft: target => target === dialog && !practice && !bodyFace,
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
