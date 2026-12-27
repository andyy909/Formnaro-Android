import {templates,templateSketch} from './cad-tablet-templates.js';
import {cadGeometryDigest} from '../../src/cad-geometry-digest.js';
import {openMeshImport} from './import-dialog.js';
import './style.css';
import './tablet.css';
import './gesture-menu.css';
import './dark-theme.css';
import '../../src/tool-hints.css';
import './tablet-settings.css';
import './tablet-layout-ui.css';
import './tablet-recent.css';
import './tablet-ai-settings.css';
import {installToolHints} from '../../src/tool-hints.js';
import {tabletToolHint} from './tablet-tool-hints.js';
import {createTabletSettings} from './tablet-settings.js';
import {createTabletLayout} from './tablet-layout-ui.js';
import {createSketchToolbarLayout,mountSketchToolbarSettings} from './tablet-sketch-toolbar.js';
import {createTabletRecent} from './tablet-recent.js';
import {createTabletAiDesktop} from './tablet-ai-provider.js';
import {mountTabletAiSettings} from './tablet-ai-settings.js';
import {createGestureMenu} from './gesture-menu.js';
import {createGestureSettings} from './gesture-settings.js';
import {bridge,android} from './platform.js';
import {installTabletNumberPad} from './tablet-number-pad.js';
import {createTabletPanelToggle} from './tablet-panel-toggle.js';
import {compileWorkplaneMotion,motionBinding} from './tablet-workplane-motion.js';
import {renderWorkplaneJoints,renderWorkplaneSources,workplaneSources,workplaneTree,formatJointValue} from './tablet-workplane-assembly.js';
import {primitiveNames} from './tablet-cad-primitives.js';
import {listTabletFaceSketches, storeTabletFaceSketch} from './tablet-face-sketch-drafts.js';
import {SHAPES,emptyProject,createNode,validateProject,decodeProject,encodeProject,cloneNodes,renewIds,History,geometryKey,MAX_BYTES} from './model.js';
import {SCHEMAS} from './engine/parameters.js';
import {request,cancelJobs} from './client.js';
import {createViewport} from './renderer.js';
import {openToolMenu,closeToolMenu} from './toolbar.js';
import {combinedBounds,mirrorNodes} from './transform-tools.js';
import {alignNodes,alignmentMarkers,patternNodes,distanceMove} from './quick-tools.js';
import {createLibraryUI} from './library-ui.js';
import {createOwnShapes} from './own-shapes.js';
import {libraryCopies,libraryPlacement,placeLibraryNodes} from './library-placement.js';
const $=id=>document.getElementById(id);
let ai=null,aiLoading=null,aiVisual=false;
let tabletAgent, tabletAgentEnabled = false;
const aiButton = $('ai-open');
aiButton.hidden = android;
let tabletSettings = null, tabletAiDesktop = null;
function createTabletStorage() {
  try {
    if (window.localStorage && typeof window.localStorage.getItem === 'function') return window.localStorage;
  } catch {}
  const memory = new Map();
  return {
    getItem: key => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, String(value)); },
    removeItem: key => { memory.delete(key); },
  };
}
function getTabletAiDesktop() {
  return (tabletAiDesktop ??= createTabletAiDesktop({bridge, storage: createTabletStorage()}));
}
function openTabletAiSettings() {
  stopPlacement();
  closeToolMenu();
  tabletSettings?.open('ai');
}
async function openTabletAgent(button, dialog) {
  if (!tabletAgent) {
    const {createTabletAgentChat} = await import('./tablet-agent-chat.js');
    tabletAgent ??= createTabletAgentChat({
      bridge,
      allowPcAgent: tabletAgentEnabled,
      openConnection: async () => (await getCadProjectDialog()).openConnection(),
      openWorkshop: async () => (await loadAI({chatHost: tabletAgent?.chatHost})).ui.open(),
      openAiSettings: openTabletAiSettings,
      getLocalSettings: () => getTabletAiDesktop().getAISettings(),
      mountLocalAi: async chatHost => loadAI({chatHost}),
    });
  }
  tabletAgent.open(button, dialog);
}
function clearAIPreview(){if(!aiVisual)return;aiVisual=false;document.getElementById('ai-preview-banner')?.remove();viewport.sync(project.nodes,new Map([...geometry].map(([id,v])=>[id,v.data])));}
async function loadAI({chatHost} = {}){
 const resolvedHost = android ? (chatHost ?? tabletAgent?.chatHost ?? null) : undefined;
 if(ai){
  if(!android||!resolvedHost||ai.ui.chat)return ai;
  ai.ui.dispose?.();ai=null;aiLoading=null;
 }
 if(aiLoading){
  const loaded=await aiLoading;
  if(!android||!resolvedHost||loaded.ui.chat)return loaded;
  return loadAI({chatHost:resolvedHost});
 }
 if(android&&!window.offlinecadDesktop)window.offlinecadDesktop=getTabletAiDesktop();
 const options=android?{chatHost:resolvedHost,settingsOpen:openTabletAiSettings}:{};
 aiLoading=import('./ai.js').then(m=>m.mountMiniAI({snapshot:()=>structuredClone(project),selection:()=>[...selection],busy:()=>busy,request,prepare,cancel:cancelJobs,
  commit:async next=>{if(!await perform('KI-Konstruktion übernehmen',()=>commit(next)))throw Error($('toast').textContent||'Übernahme fehlgeschlagen.');},
  preview:(next,map)=>{viewport.sync(next.nodes,new Map([...map].map(([id,v])=>[id,v.data])));aiVisual=true;let banner=document.getElementById('ai-preview-banner');if(!banner){banner=document.createElement('div');banner.id='ai-preview-banner';document.body.append(banner);}banner.textContent='KI-Vorschau · ursprüngliches Modell bleibt bis zur Übernahme erhalten';},clearPreview:clearAIPreview,
  screenshot:()=>{const src=viewport.previewImage(),bytes=Uint8Array.from(atob(src.split(',')[1]),c=>c.charCodeAt(0));return new File([bytes],'Mini-Modell.png',{type:'image/png'});},
  export:async(args={})=>{const {format='stl',ids}=args;if(format!=='stl'||Object.keys(args).some(k=>!['format','ids'].includes(k))||ids!==undefined&&(!Array.isArray(ids)||!ids.length||ids.length>200||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!project.nodes.some(n=>n.id===id))))throw Error('Vorhandene Mini-Teile und STL wählen.');const nodes=ids?project.nodes.filter(n=>ids.includes(n.id)):project.nodes;const buffer=await request('export',nodes);let text='';const bytes=new Uint8Array(buffer);for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384));return {format,base64:btoa(text)};},
  ...options,
 })).then(value=>(ai=value)).catch(e=>{aiLoading=null;throw e;});return aiLoading;
}
$('repair').onclick=()=>actions.repair();
function showAgent(button, dialog) {
  return openTabletAgent(button, dialog).catch(error => toast('KI konnte nicht geöffnet werden: '+error.message,true));
}
aiButton.onclick=async event=>{if(android)return showAgent(event.currentTarget);try{const value=await loadAI();await value.open();}catch(e){toast('KI konnte nicht geöffnet werden: '+e.message,true);}};
window.offlinecadDesktop?.onAIRequest(async(method,args)=>(await loadAI()).rpc(method,args));

let touchMode='edit',multiSelect=false,alignmentActive=false;
const gestureSettings = android ? createGestureSettings() : null;
let cadProjectDialog, tabletSketch, tabletGestures, tabletRecent = null;
const sketchToolbarLayout = android ? createSketchToolbarLayout(createTabletStorage()) : null;
const mainCanvas = () => $('viewport')?.querySelector('canvas') || null;
function rememberRecent(recentId, canvas) {
  if (!tabletRecent || !recentId) return;
  try {
    const pending = canvas ? tabletRecent.remember(recentId, canvas) : Promise.resolve(false);
    void Promise.resolve(pending)
      .catch(() => {})
      .then(() => tabletRecent.refresh())
      .catch(() => {});
  } catch {
    // Vorschaubild oder Listenaktualisierung brechen Öffnen/Speichern nicht ab.
  }
}
function mountProjectExamples() {
  const examples = [
    {id:'card', kind:'mini', name:'MarkerCam-Karte', detail:'Fotobeispiel · 8 Ausschnitte'},
    {id:'vise', kind:'cad', name:'Präzisionsschraubstock', detail:'CAD-Projekt · 38 Teile'},
  ];
  const library = $('library-dialog');
  let opening = false;
  const buttons = [];
  function row() {
    const group = document.createElement('section');
    group.className = 'tablet-examples';
    group.setAttribute('aria-label', 'Beispiele öffnen');
    for (const example of examples) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = example.name;
      const detail = document.createElement('small');
      detail.textContent = example.detail;
      button.append(detail);
      button.onclick = async () => {
        if (opening || busy) return;
        opening = true;
        buttons.forEach(b => b.disabled = true);
        if (library.open) library.close();
        try {
          const result = await openRecentItem(example, id => bridge.exampleOpen(id));
          if (result?.ok === false) toast(result.error || 'Beispiel konnte nicht geöffnet werden.', true);
        } finally {
          opening = false;
          buttons.forEach(b => b.disabled = false);
        }
      };
      buttons.push(button);
      group.append(button);
    }
    return group;
  }
  $('welcome').querySelector('h2').after(row());
  const title = document.createElement('h3');
  title.textContent = 'Beispiele öffnen';
  library.querySelector('.dialog-heading').after(title, row());
}

async function openRecentItem(item, load = id => bridge.recentOpen(id)) {
  if (busy || !item?.id) return;
  let confirmedReplace = false;
  if (item.kind !== 'cad' && project.nodes.length) {
    confirmedReplace = await confirm(
      'Projekt öffnen?',
      'Dein aktueller Stand wird ersetzt, bleibt aber über Rückgängig erreichbar. Speichere eine Projektdatei, wenn du ihn dauerhaft behalten möchtest.',
    );
    if (!confirmedReplace) return;
  }
  let result;
  try {
    result = await load(item.id);
  } catch (error) {
    return {ok: false, error: error?.message || 'Datei konnte nicht geöffnet werden.'};
  }
  if (!result) return;
  if (!result.ok) return result;
  if (result.kind === 'cad') {
    stopPlacement();
    closeToolMenu();
    try {
      await (await getCadProjectDialog()).openImported(result);
    } catch (error) {
      if (result.format === 'fnpack' && result.sourceId) void bridge.fnpackRelease(result.sourceId).catch(() => {});
      return {ok: false, error: error?.message || 'CAD-Projekt konnte nicht geöffnet werden.'};
    }
    return {ok: true};
  }
  if (result.kind === 'mini') {
    if (project.nodes.length && !confirmedReplace) {
      const ok = await confirm(
        'Projekt öffnen?',
        'Dein aktueller Stand wird ersetzt, bleibt aber über Rückgängig erreichbar. Speichere eine Projektdatei, wenn du ihn dauerhaft behalten möchtest.',
      );
      if (!ok) return;
    }
    if (busy) return;
    const ok = await perform('Projekt öffnen', async () => {
      const next = decodeProject(result.text);
      await commit(next);
      selection.clear();
      updateUI();
      viewport.fit();
      rememberRecent(result.recentId, mainCanvas());
    });
    return ok ? {ok: true} : undefined;
  }
  return {ok: false, error: 'Unbekannte Dateiart.'};
}
let faceSketchButton;
const pendingPcFaceSketches = [];
let lastPcFaceDeliveryId, openingPcFaceSketch = false;
let sendWorkplanePart, pcLive = false;
async function getTabletSketch() {
  if (tabletSketch) return tabletSketch;
  const {createTabletSketch} = await import('./tablet-sketch.js');
  tabletSketch ??= createTabletSketch({
    bridge,toast,gestureSettings,openGestures:()=>tabletGestures.open(true),
    addTo3D: addCadToWorkplane,
    openSketchbook: async () => (await getSketchbook()).open(),
    onDraftSwitchAvailable: showPendingPcFaceSketch,
    toolbarLayout: sketchToolbarLayout,
    openToolbarSettings: () => tabletSettings?.open('sketch-layout'),
  });
  return tabletSketch;
}
let notebook;
async function getSketchbook(){
  if (notebook) return notebook;
  const {createTabletSketchbook}=await import('./tablet-sketchbook.js');
  notebook??=createTabletSketchbook({
    bridge,
    openCadSketch: async () => (await getTabletSketch()).open(),
    fingerDrawingMode: () => gestureSettings.values.fingerDrawingMode,
  });
  return notebook;
}
async function getCadProjectDialog() {
  if (cadProjectDialog) return cadProjectDialog;
  const {createTabletCadWorkspace} = await import('./tablet-cad-workspace.js');
  cadProjectDialog ??= createTabletCadWorkspace({
    bridge,gestureSettings,openSnapshot:async snapshot=>(await getSketchbook()).open(snapshot),
    openPcSketch:async target=>(await getTabletSketch()).openPc(target),
    openModelPhoto:async face=>(await getTabletSketch()).openModelPhoto(face),
    openAttachedSketch:async options=>(await getTabletSketch()).openAttached(options),
    receiveFaceSketch:receivePcFaceSketch,
    onPcLiveChange(live) {
      pcLive = live;
      const button = $('tablet-send-part');
      if (live) button?.removeAttribute('aria-haspopup');
      else button?.setAttribute('aria-haspopup', 'dialog');
      if (button) button.textContent = live ? 'An PC senden' : 'PC koppeln';
    },
    addTo3D: addCadToWorkplane,
    openAgent: android ? showAgent : undefined,
    onRecent: android ? rememberRecent : undefined,
  });
  return cadProjectDialog;
}
async function receivePcFaceSketch(delivery) {
  let draft;
  try {
    draft = storeTabletFaceSketch(delivery);
  } catch (error) {
    toast('Flächenskizze konnte nicht gespeichert werden.', true);
    throw error;
  }
  faceSketchButton.hidden = false;
  if (delivery.id !== lastPcFaceDeliveryId) {
    lastPcFaceDeliveryId = delivery.id;
    pendingPcFaceSketches.push(draft.key);
  }
  await showPendingPcFaceSketch();
}
async function showPendingPcFaceSketch() {
  const canOpen = () => !busy && !document.hidden &&
    [...document.querySelectorAll('dialog[open]')].every(dialog =>
      dialog.id === 'tablet-cad-project-dialog' || tabletSketch?.canSwitchDraft(dialog));
  if (openingPcFaceSketch || !pendingPcFaceSketches.length || !canOpen()) return;
  openingPcFaceSketch = true;
  try {
    const sketch = await getTabletSketch();
    while (pendingPcFaceSketches.length && canOpen()) {
      const key = pendingPcFaceSketches.shift();
      stopPlacement();
      try {
        sketch.openPcFace(key);
      } catch (error) {
        toast(error.message, true);
      }
    }
  } catch (error) {
    toast(error.message, true);
  } finally {
    openingPcFaceSketch = false;
  }
}
async function openPcFaceSketches() {
  const drafts = listTabletFaceSketches();
  if (!drafts.length) return;
  const sketch = await getTabletSketch();
  if (drafts.length === 1) {
    sketch.openPcFace(drafts[0].key);
    return;
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'tablet-face-sketch-list';
  const heading = document.createElement('h2');
  heading.textContent = 'PC-Flächen';
  dialog.setAttribute('aria-label', heading.textContent);
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Schließen';
  close.onclick = () => dialog.close();
  dialog.append(heading, ...drafts.map(({key, name, receivedAt}) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.title = new Date(receivedAt).toLocaleString();
    button.onclick = () => {
      dialog.close();
      try { sketch.openPcFace(key); }
      catch (error) { toast(error.message, true); }
    };
    return button;
  }), close);
  dialog.addEventListener('close', () => dialog.remove(), {once: true});
  document.body.append(dialog);
  dialog.showModal();
}
let sharedPhotoNotified = android;
let receivingSharedPhoto = false;
let pendingSharedPhoto;
function canShowSharedSketchPhoto() {
  const dialogs = document.querySelectorAll('dialog[open]');
  return !dialogs.length || (dialogs.length === 1 && tabletSketch?.acceptsSharedPhoto(dialogs[0]));
}
async function showSharedSketchPhoto() {
  if (!android || !window.__miniReady || busy || receivingSharedPhoto
      || (!pendingSharedPhoto && !sharedPhotoNotified) || !canShowSharedSketchPhoto()) return;
  receivingSharedPhoto = true;
  try {
    if (!pendingSharedPhoto) {
      sharedPhotoNotified = false;
      const result = await bridge.takeSharedSketchPhoto();
      if (!result.ok) throw Error(result.error);
      if (result.empty) return;
      pendingSharedPhoto = result;
    }
    const sketch = await getTabletSketch();
    if (canShowSharedSketchPhoto() && await sketch.receiveSharedPhoto(pendingSharedPhoto)) {
      pendingSharedPhoto = null;
    }
  } catch (error) {
    pendingSharedPhoto = null;
    toast(error.message, true);
  } finally {
    receivingSharedPhoto = false;
    if (!pendingSharedPhoto && sharedPhotoNotified) void showSharedSketchPhoto();
  }
}
let project=emptyProject(),selection=new Set(),busy=false,geometry=new Map(),savedText='',saveTimer,savePromise=Promise.resolve(),autosaveError=null,toastTimer,dragStart=null,operationSerial=0,paletteSession=null;
const history=new History(),stats={started:performance.now(),readyMs:0,operations:0,lastOperationMs:0};
let clipboardNodes=[],pasteCount=0,measurePoints=[];const collapsedFolders=new Set();
const viewport=createViewport($('viewport'),{
  select(id,add){if(busy)return;if(!add)selection.clear();if(id){if(add&&selection.has(id))selection.delete(id);else selection.add(id);}updateUI();},
  selectMany(ids,add){if(busy)return;if(!add)selection.clear();for(const id of ids)selection.add(id);updateUI();},
  measured:points=>showPoints(points),
  onAlign:android?(axis,edge)=>actions.align(axis,edge,$('align-reference').value):null,
  options:()=>({snap:Number($('snap').value),align:$('surface-align').checked,touchMode,multiSelect,touchUI:android,gestureSettings:gestureSettings?.values}),
  placed:result=>{const session=paletteSession;return perform('Teil auf Oberfläche ablegen',()=>applyPlacement(result,session));},
  placementChanged:active=>{$('place').classList.toggle('active',active);$('place').setAttribute('aria-pressed',String(active));$('placement-hint').hidden=!active;$('welcome').hidden=active||!!project.nodes.length;},
  transformStart(){if(!busy)dragStart=encodeProject(project);},
  transformCancel(){dragStart=null;},
  transformEnd(changes){
    if(!dragStart)return;const start=dragStart;dragStart=null;
    const next=structuredClone(project);for(const change of changes){const n=next.nodes.find(n=>n.id===change.id);if(n&&!n.locked){n.pos=change.pos;n.rot=change.rot;if(change.size)n.size=change.size;}}
    return perform('Änderung übernehmen',()=>commit(next,{before:start}));
  },
});
const themeToggle = $('theme-toggle');
const appearanceKey = 'formnaro-mini-appearance';
const tabletHintsKey = 'formnaro-tablet-hints-v1';
let toolHints = null;
let palettePointer = null;
function readTabletHintsEnabled() {
  try {
    return localStorage.getItem(tabletHintsKey) !== 'off';
  } catch {
    return true;
  }
}
function writeTabletHintsEnabled(enabled) {
  try {
    localStorage.setItem(tabletHintsKey, enabled ? 'on' : 'off');
    if (!enabled) toolHints?.close();
    return true;
  } catch {
    toast('Hinweiseinstellung konnte nicht gespeichert werden.', true);
    return false;
  }
}
function tabletHintsEnabled() {
  if (palettePointer?.session || paletteSession?.dragging) return false;
  return readTabletHintsEnabled();
}
function applyAppearance(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  if (android) {
    themeToggle.removeAttribute('aria-pressed');
    themeToggle.textContent = dark ? 'Hell' : 'Dunkel';
    themeToggle.setAttribute('aria-label', dark ? 'Zu Hell wechseln' : 'Zu Dunkel wechseln');
  } else {
    themeToggle.setAttribute('aria-pressed', String(dark));
  }
  viewport.setTheme(dark);
}
if (!android) {
  let dark = false;
  try { dark = localStorage.getItem(appearanceKey) === 'dark'; } catch {}
  applyAppearance(dark);
} else {
  document.title = 'Formnaro CAD';
  toolHints = installToolHints({hintFor: tabletToolHint, enabled: tabletHintsEnabled});
  window.addEventListener('mini-back', event => {
    if (!$('tool-hint')) return;
    event.stopImmediatePropagation();
    toolHints.close();
  }, true);
  installTabletNumberPad();
  const appInfo = $('app-info');
  appInfo.hidden = false;
  appInfo.onclick = async () => {
    try {
      const result = await bridge.showAppInfo();
      if (!result.ok) throw Error(result.error);
    } catch (error) {
      toast('App-Info konnte nicht geöffnet werden: ' + error.message, true);
    }
  };
}
async function setAppearance(dark) {
  if (android) {
    themeToggle.disabled = true;
    try {
      const result = await bridge.setAppearance(dark);
      if (!result.ok) throw Error(result.error);
    } catch (error) {
      toast(error.message || 'Farbschema konnte nicht gespeichert werden.', true);
      return false;
    } finally {
      themeToggle.disabled = busy;
    }
  } else {
    try { localStorage.setItem(appearanceKey, dark ? 'dark' : 'light'); } catch {}
  }
  applyAppearance(dark);
  return true;
}
themeToggle.onclick = () => {
  void setAppearance(document.documentElement.dataset.theme !== 'dark');
};
function toast(message,error=false){clearTimeout(toastTimer);$('toast').textContent=message;$('toast').classList.toggle('error',error);$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,error?9000:3500);}
function selected(){return project.nodes.filter(n=>selection.has(n.id));}
function editable(){const nodes=selected();if(!nodes.length)throw Error('Bitte zuerst ein Teil auswählen.');if(nodes.some(n=>n.locked))throw Error('Bitte gesperrte Teile zuerst über das Schloss freigeben.');return nodes;}
function setBusy(value,label='Berechne …'){
  busy=value;$('busy-label').textContent=label;$('busy').hidden=!value;viewport.enabled(!value);
  for(const e of document.querySelectorAll('button,input,select,textarea'))if(e.id!=='cancel'&&!e.closest('dialog,#ai-chat,#tablet-agent-chat,.cad-align-markers,.tablet-number-pad,.tablet-layout-editbar')&&e.disabled!==value)e.disabled=value;
  if (!value) {
    updateUI();
    void showPendingPcFaceSketch();
    void showSharedSketchPhoto();
  }
}
const tabletPanelToggles = new Map();
let tabletSidebar = 'shapes';
const expandedWorkplaneSources = new Set();
function showToolMenu(id, button) {
  openToolMenu(id, button);
  const menu = $(id);
  if (!android || !menu || menu.hidden) return;
  const rect = button.getBoundingClientRect();
  const width = menu.offsetWidth || 205;
  const height = menu.offsetHeight || 0;
  const left = Math.max(8, Math.min(rect.left, innerWidth - width - 8));
  let top = rect.bottom + 5;
  if (top + height > innerHeight - 8) top = Math.max(8, rect.top - height - 5);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}
function showTabletPanel(id, visible) {
  closeToolMenu();
  document.documentElement.classList.toggle('hide-' + id, !visible);
  $('tablet-' + id)?.setAttribute('aria-pressed', String(visible));
  tabletPanelToggles.get(id)?.setExpanded(visible);
  if (id === 'shapes') syncTabletSidebar();
}
function syncTabletSidebar() {
  const visible = !document.documentElement.classList.contains('hide-shapes');
  document.documentElement.classList.toggle('tablet-assembly-sidebar', tabletSidebar !== 'shapes');
  for (const id of ['shapes', 'tree', 'joints']) {
    const active = tabletSidebar === id;
    $('tablet-' + id + '-content').hidden = !active;
    $('tablet-' + id).setAttribute('aria-expanded', String(visible && active));
    $('tablet-' + id).setAttribute('aria-pressed', String(visible && active));
  }
}
function stopPlacement(){paletteSession=null;viewport.cancelInteraction();$('placement-hint').hidden=true;}
async function perform(label,fn,{keepPlacement=false}={}){
  if(busy)return false;clearAIPreview();closeToolMenu();const id=++operationSerial,t0=performance.now();setBusy(true,label);
  if(!keepPlacement)stopPlacement();
  try{await fn();stats.operations++;stats.lastOperationMs=performance.now()-t0;return true;}catch(e){viewport.sync(project.nodes,new Map([...geometry].map(([id,v])=>[id,v.data])));toast(e.message||String(e),true);return false;}finally{if(id===operationSerial)setBusy(false);}
}
async function addCadToWorkplane({body, meshes, name = body?.name, partPhoto, parts = [{body, meshes, name, partPhoto}], assembly, isCurrent, markerCamScan}) {
  if (busy) throw Error('Bitte warte, bis der aktuelle Vorgang abgeschlossen ist.');
  const cancel = new AbortController();
  const abort = () => cancel.abort();
  const check = () => {
    if (cancel.signal.aborted || !isCurrent()) throw Error('Übernahme abgebrochen.');
  };
  if (markerCamScan) $('cancel').addEventListener('click', abort);
  const success = await perform(markerCamScan ? 'MarkerCam-Teile prüfen …' : 'CAD-Auswahl in Hauptansicht übernehmen', async () => {
    const scan = markerCamScan && await markerCamScan((index, count) => {
      $('busy-label').textContent = 'MarkerCam · Teil ' + index + ' von ' + count;
    }, check);
    if (scan) {
      check();
      parts = scan.parts;
      $('busy-label').textContent = 'Teile und Skizzen übernehmen …';
    }
    if (!isCurrent()) throw Error('Die Auswahl oder Skizze wurde inzwischen geändert.');
    const selected = new Set(), additions = [];
    const next = structuredClone(project);
    const motion = assembly?.motion;
    const newMotion = motion && !next.cadMotions?.some(set => set.id === motion.id
      && set.bindings.every(binding => next.nodes.some(node => node.id === binding.nodeId)));
    const bindings = [];
    const existingBySource = new Map();
    for (const node of next.nodes) {
      if (!node.cadWorkplaneSource) continue;
      const matches = existingBySource.get(node.cadWorkplaneSource) ?? [];
      matches.push(node);
      existingBySource.set(node.cadWorkplaneSource, matches);
    }
    for (const part of parts) {
      const label = part.name ?? part.body?.name;
      if (!part.body?.brep || !label) throw Error('Kein CAD-Körper zum Übernehmen vorhanden.');
      const source = cadGeometryDigest(JSON.stringify([part.body.brep, part.body.transform]));
      // Two scanned workpieces can have identical BReps. Each needs its own
      // mutable node and photo, even when importing the same plate again.
      if (scan) check();
      const match = scan ? null : existingBySource.get(source)?.shift();
      const existing = part.partPhoto && match && (match.locked ||
        (match.partPhoto && match.partPhoto.url !== part.partPhoto.url)) ? null : match;
      const needsBinding = newMotion && motion.roots.has(part.body.id);
      const original = !existing || needsBinding
        ? await request('import-cad-body', {name:label, meshes:part.meshes, source, color:part.body.color})
        : null;
      const node = existing ?? original;
      if (scan) {
        if (part.qualityNote) node.notes = part.qualityNote;
        node.pos[0] += part.offset[0];
        node.pos[1] += part.offset[1];
      }
      if (part.partPhoto) {
        node.partPhoto = part.partPhoto;
        if (part.body.recipe?.type === 'sketch') node.photoSketch = structuredClone(part.body.recipe.sketch);
      }
      if (needsBinding) bindings.push(motionBinding(part.body, original, node.id));
      if (!existing) additions.push(node);
      node.hidden = false;
      if (part.body.color && node.color === '#79a9ad') node.color = part.body.color;
      if (assembly) {
        node.cadSourceId = part.body.id;
        node.cadFolderPath = assembly.folderPaths.get(part.body.id) ?? [];
        if (part.body.children?.length) node.cadSourceTree = workplaneSources(part.body.children);
        else delete node.cadSourceTree;
      }
      selected.add(node.id);
    }
    if (additions.length && project.nodes.length) {
      const bounds = await request('bounds', project.nodes);
      const right = Math.max(...bounds.map(box => box.max[0]));
      const left = Math.min(...additions.map(node => node.pos[0] - node.size[0] / 2));
      const offset = Math.max(0, right + 12 - left);
      for (const node of additions) node.pos[0] += offset;
    }
    if (!isCurrent()) throw Error('Die Auswahl oder Skizze wurde inzwischen geändert.');
    next.nodes.push(...additions);
    if (newMotion) next.cadMotions = [
      ...(next.cadMotions ?? []).filter(set => set.id !== motion.id),
      {id:motion.id, data:motion.data, bindings},
    ];
    if (assembly?.joints.length) {
      const joints = new Map((next.cadJoints ?? []).map(joint => [joint.id, joint]));
      for (const joint of assembly.joints) joints.set(joint.id, joint);
      const sourceIds = new Set(next.nodes.map(node => node.cadSourceId));
      next.cadJoints = [...joints.values()].filter(joint => sourceIds.has(joint.parentId) || sourceIds.has(joint.childId));
    }
    if (scan) await scan.commit(() => { check(); return commit(next); });
    else await commit(next);
    // A first touch should move one scanned part, not drag the entire plate.
    selection = scan && selected.size > 1 ? new Set() : selected;
    if (assembly || scan) tabletSidebar = 'tree';
    // At phone widths the side panels overlay the model (tablet.css).
    const overlay = scan && matchMedia('(max-width:760px)').matches;
    if (overlay) showTabletPanel('properties', false);
    showTabletPanel('shapes', !overlay);
    updateUI();
    viewport.fit(scan ? 'scan' : undefined);
    const referenceCount = [...selected].filter(id => geometry.get(id)?.data.raw).length;
    const status = parts.length === 1 ? 'CAD-Teil auf der Arbeitsfläche.' : selected.size + ' CAD-Teile auf der Arbeitsfläche.';
    const notice = (scan?.warnings.length ? ' Kontur prüfen bei Teil ' + scan.warnings.join(', ') + '.' : '') +
      (scan?.defaults.length ? ' Vorgabe 3 mm bei Teil ' + scan.defaults.join(', ') + '.' : '');
    const hint = scan && !notice && parts.some(p => p.partPhoto) ? ' Teil antippen für „Foto aus“.' : '';
    toast(status + (referenceCount ? ' Referenznetze: ' + referenceCount + '.' : '') + notice + hint, !!notice);
  });
  if (markerCamScan) $('cancel').removeEventListener('click', abort);
  if (!success) throw Error($('toast').textContent || 'Übernahme in die Hauptansicht fehlgeschlagen.');
}

async function applyPlacement(result,session=null){
  if(!result)throw Error('Bitte über der Arbeitsfläche oder einer sichtbaren Körperoberfläche ablegen.');
  const next=structuredClone(project);
  if(result.existing){const n=next.nodes.find(n=>n.id===result.node.id);if(!n||n.locked||n.hidden)throw Error('Dieses Teil kann gerade nicht platziert werden.');n.pos=[...result.node.pos];n.rot=[...result.node.rot];}
  else if(session?.nodes){const copies=placeLibraryNodes(session.nodes,session.node,result.node);next.nodes.push(...copies);await commit(next);selection=new Set(copies.map(n=>n.id));updateUI();return;}
  else next.nodes.push(result.node);
  await commit(next);selection=new Set([result.node.id]);updateUI();
}
async function prepare(next){
  validateProject(next);const changed=next.nodes.filter(n=>geometry.get(n.id)?.key!==geometryKey(n));
  const result=changed.length?await request('render',changed):[];
  const nextGeometry=new Map(geometry);for(const {id,data}of result){const node=next.nodes.find(n=>n.id===id);nextGeometry.set(id,{key:geometryKey(node),data});}
  const keep=new Set(next.nodes.map(n=>n.id));for(const id of nextGeometry.keys())if(!keep.has(id))nextGeometry.delete(id);
  return nextGeometry;
}
async function commit(next,{before,record=true}={}){
  const text=encodeProject(next),previous=before||encodeProject(project);if(text===previous)return;
  const nextGeometry=await prepare(next);
  if(record)history.push(previous);project=next;geometry=nextGeometry;selection=new Set([...selection].filter(id=>project.nodes.some(n=>n.id===id)));
  viewport.sync(project.nodes,new Map([...geometry].map(([id,v])=>[id,v.data])));updateUI();scheduleSave(text);
}
function scheduleSave(text=encodeProject(project)){
  savedText=text;clearTimeout(saveTimer);$('save-state').textContent='Änderungen werden gesichert …';
  if(android)void flushSave();else saveTimer=setTimeout(()=>flushSave(),300);
}
async function flushSave(){
  clearTimeout(saveTimer);if(!savedText)return savePromise;const text=savedText;savedText='';
  savePromise=savePromise.catch(()=>{}).then(async()=>{
    try{const result=await bridge.autosave(text);if(!result.ok)throw Error(result.error);autosaveError=null;if(!savedText)$('save-state').textContent='Lokal automatisch gesichert';}
    catch(e){autosaveError=e;$('save-state').textContent='Sicherung fehlgeschlagen · bitte Projekt speichern';toast('Automatische Sicherung fehlgeschlagen: '+e.message,true);}
  });return savePromise;
}
async function confirm(title,text){const d=$('confirm');$('confirm-title').textContent=title;$('confirm-text').textContent=text;d.showModal();return new Promise(resolve=>{const finish=value=>{d.close();$('confirm-yes').onclick=null;$('confirm-no').onclick=null;d.oncancel=null;resolve(value);};$('confirm-yes').onclick=()=>finish(true);$('confirm-no').onclick=()=>finish(false);d.oncancel=e=>{e.preventDefault();finish(false);};});}
const iconPaths={
  box:'<path d="M6 11 23 3 39 11 22 20Z" fill="C"/><path d="M6 11v20l16 10V20Z" fill="C" opacity=".8"/><path d="M22 20 39 11v20L22 41Z" fill="C" opacity=".55"/>',
  cylinder:'<path d="M8 11v22c0 10 30 10 30 0V11" fill="C" opacity=".75"/><ellipse cx="23" cy="11" rx="15" ry="7" fill="C"/>',
  sphere:'<circle cx="23" cy="23" r="17" fill="C"/><ellipse cx="19" cy="16" rx="9" ry="6" fill="white" opacity=".18"/>',
  cone:'<path d="M6 34Q23 48 40 34L23 3Z" fill="C"/><path d="m23 3 17 31q-7 9-17 8Z" fill="#364854" opacity=".15"/>',
  roundbox:'<path d="M9 11Q23 0 37 11q4 3 4 7v13q0 4-4 6-14 12-28 0-4-2-4-6V18q0-4 4-7Z" fill="C"/><path d="M6 16 23 25 40 16v17q-17 15-34 0Z" fill="#374c5a" opacity=".15"/>',
  tube:'<path d="M7 12v21c0 12 32 12 32 0V12Z" fill="C" opacity=".75"/><ellipse cx="23" cy="12" rx="16" ry="9" fill="C"/><ellipse cx="23" cy="12" rx="9" ry="5" fill="#7b8e9b"/>',
  hexagon:'<path d="m7 12 16-9 16 9v21l-16 9L7 33Z" fill="C"/><path d="m7 12 16 9 16-9v21l-16 9L7 33Z" fill="#334652" opacity=".15"/>',
  pyramid:'<path d="M23 3 3 32l20 11 20-11Z" fill="C"/><path d="m23 3 20 29-20 11Z" fill="#334652" opacity=".2"/>',
  torus:'<ellipse cx="23" cy="24" rx="17" ry="12" fill="none" stroke="C" stroke-width="9"/>',
  star:'<path d="m23 2 6 13 14 2-10 11 3 15-13-7-13 7 3-15L2 17l15-2Z" fill="C"/>',
  heart:'<path d="M23 40 6 24C-7 9 14-4 23 11 32-4 53 9 40 24Z" fill="C"/>',
};
const DRAG_TYPE='application/x-formnaro-mini-shape';
let draggedTile = null;
function formTile(name,icon,color){
  const button=document.createElement('button');
  button.type='button';
  button.className='shape';
  button.innerHTML=`<svg viewBox="0 0 46 46" aria-hidden="true">${iconPaths[icon].replaceAll('="C"',`="${color}"`)}</svg><span>${name}</span>`;
  return button;
}
function pickPaletteForm(event, prepare, add) {
  if (!android || !['touch', 'pen'].includes(event.pointerType)) return add();
  return perform('Form zum Platzieren vorbereiten', async () => {
    const {node, data} = await prepare();
    viewport.beginPlacement(node, data, {click: true});
    toast('Auf Arbeitsfläche oder Körper tippen · Zurück bricht ab');
    showTabletPanel('shapes', false);
  }, {keepPlacement: true});
}
for(const[type,name,icon,color]of SHAPES){
  const button=formTile(name,icon,color);button.dataset.shape=type;
  const prepare = async () => {
    const node = createNode(type, Number($('quality').value));
    const [result] = await request('render', [node]);
    return {node, data: result.data};
  };
  button.onclick = event => pickPaletteForm(event, prepare, () => actions.add(type));
  enablePaletteDrag(button, type, name, prepare);
  $('palette').append(button);
}
if(android){
  const tab=document.createElement('button');
  tab.id='cad-shapes-tab';
  tab.textContent='CAD';
  tab.setAttribute('role','tab');
  tab.setAttribute('aria-controls','cad-shapes-panel');
  tab.setAttribute('aria-label','CAD-Formen');
  $('basic-shapes-tab').before(tab);
  $('basic-shapes-tab').textContent='Netz';
  $('basic-shapes-tab').setAttribute('aria-label','Netzformen');
  $('own-shapes-tab').textContent='Eigene';
  $('own-shapes-tab').setAttribute('aria-label','Eigene Formen');
  const panel=document.createElement('div');
  panel.id='cad-shapes-panel';
  panel.setAttribute('role','tabpanel');
  panel.setAttribute('aria-labelledby',tab.id);
  const palette=document.createElement('div');
  palette.className='palette';
  panel.append(palette);
  $('basic-shapes-panel').before(panel);
  for(const [type,,icon,color] of SHAPES){
    if(!Object.hasOwn(primitiveNames,type))continue;
    const button=formTile(primitiveNames[type],icon,color);
    button.dataset.cadShape=type;
    const prepare = async () => {
      const {prepareTabletCadPlacement} = await import('./tablet-cad-placement.js');
      return prepareTabletCadPlacement(type, color);
    };
    button.onclick = event => pickPaletteForm(event, prepare, () => perform('CAD-Körper ablegen', async () => {
      const {node} = await prepare();
      await applyPlacement({node});
    }));
    enablePaletteDrag(button, 'cad:' + type, primitiveNames[type], prepare);
    palette.append(button);
  }
}
function showPlacement(session,{click=false}={}){viewport.beginPlacement(session.node,session.data,{click,members:session.members});if(session.point)viewport.updatePlacement(session.point);}
function beginPaletteDrag(key, prepare) {
  toolHints?.close();
  stopPlacement();
  const session = {key, point: null, dropped: false, dragging: true};
  paletteSession = session;
  $('placement-hint').hidden = false;
  session.ready = Promise.resolve().then(prepare).then(payload => {
    if (paletteSession !== session) return null;
    Object.assign(session, payload);
    if (session.point) showPlacement(session);
    return session.data;
  }).catch(error => {
    if (paletteSession === session) {
      stopPlacement();
      toast(error.message, true);
    }
    return null;
  });
  return session;
}
function startPaletteDrag(event, key, prepare) {
  if (busy) {
    event.preventDefault();
    return;
  }
  beginPaletteDrag(key, prepare);
  event.dataTransfer.setData(DRAG_TYPE, key);
  event.dataTransfer.setData('text/plain', key);
  event.dataTransfer.effectAllowed = 'copy';
  const image = document.createElement('canvas');
  image.width = 1;
  image.height = 1;
  event.dataTransfer.setDragImage(image, 0, 0);
}
function enablePaletteDrag(button, key, label, prepare) {
  button.draggable = true;
  button.title = label + ' auf die Arbeitsfläche oder auf ein Teil ziehen';
  button.ondragstart = event => {
    if (palettePointer?.button === button) {
      event.preventDefault();
      return;
    }
    startPaletteDrag(event, key, prepare);
  };
  button.ondragend = () => {
    if (paletteSession?.key === key && !paletteSession.dropped) stopPlacement();
  };
  if (!android) return;
  button.addEventListener('pointerdown', event => {
    draggedTile = null;
    if (busy || palettePointer || !event.isPrimary || !['touch', 'pen'].includes(event.pointerType) || event.button !== 0) return;
    palettePointer = {button, key, prepare, id: event.pointerId, x: event.clientX, y: event.clientY, session: null};
  });
  button.addEventListener('click', event => {
    if (draggedTile === button && event.detail) {
      event.preventDefault();
      event.stopImmediatePropagation();
      draggedTile = null;
    }
  }, {capture: true});
}
function palettePoint(event) {
  const {clientX, clientY} = event;
  return $('viewport').contains(document.elementFromPoint(clientX, clientY)) ? {clientX, clientY} : null;
}
function updatePaletteDrag(session, point) {
  if (!point && session.point) {
    viewport.cancelInteraction();
    $('placement-hint').hidden = false;
  }
  session.point = point;
  if (point && session.data) {
    if (viewport.placement()) viewport.updatePlacement(point);
    else showPlacement(session);
  }
}
function finishPaletteDrag(session, point) {
  session.dropped = true;
  session.point = point;
  void perform('Form ablegen', async () => {
    const data = await session.ready;
    if (!data || paletteSession !== session) return;
    updatePaletteDrag(session, point);
    const result = viewport.finishPlacement();
    stopPlacement();
    await applyPlacement(result, session);
  }, {keepPlacement: true});
}
if (android) {
  document.addEventListener('pointermove', event => {
    const gesture = palettePointer;
    if (!gesture || event.pointerId !== gesture.id) return;
    if (!gesture.session) {
      const dx = Math.abs(event.clientX - gesture.x), dy = Math.abs(event.clientY - gesture.y);
      if (busy || dx < 8 || dx < dy) return;
      gesture.session = beginPaletteDrag(gesture.key, gesture.prepare);
    }
    event.preventDefault();
    if (paletteSession === gesture.session) updatePaletteDrag(gesture.session, palettePoint(event));
  }, {passive: false});
  function endPalettePointer(event) {
    const gesture = palettePointer;
    if (!gesture || event.pointerId !== gesture.id) return;
    palettePointer = null;
    if (!gesture.session) return;
    toolHints?.close();
    draggedTile = gesture.button;
    event.preventDefault();
    if (paletteSession !== gesture.session) return;
    const point = event.type === 'pointerup' && !busy && palettePoint(event);
    if (point) finishPaletteDrag(gesture.session, point);
    else stopPlacement();
  }
  document.addEventListener('pointerup', endPalettePointer);
  document.addEventListener('pointercancel', endPalettePointer);
}
async function loadLibraryPlacement(id){
  const result=await bridge.libraryLoad(id);if(!result.ok)throw Error(result.error);const saved=decodeProject(result.text),nodes=libraryCopies(saved.nodes,project.nodes.length),rendered=await request('render',nodes);
  return {...libraryPlacement(nodes,rendered,saved.name),nodes};
}
function libraryDrag(event,id){startPaletteDrag(event,'library:'+id,()=>loadLibraryPlacement(id));}
function libraryPlace(id){
  return perform('Eigene Form zum Ablegen vorbereiten',async()=>{stopPlacement();const session={point:null,dropped:false};paletteSession=session;const prepared=await loadLibraryPlacement(id);if(paletteSession!==session)return;Object.assign(session,prepared);showPlacement(session,{click:true});toast(android?'Auf Arbeitsfläche oder Körper tippen · Zurück bricht ab':'Auf Arbeitsfläche oder Körper klicken · Esc bricht ab');if(android)showTabletPanel('shapes',false);},{keepPlacement:true});
}
$('viewport').addEventListener('dragover',event=>{
  if(!paletteSession||busy)return;event.preventDefault();event.dataTransfer.dropEffect='copy';updatePaletteDrag(paletteSession,{clientX:event.clientX,clientY:event.clientY});
});
$('viewport').addEventListener('dragleave',event=>{
  const r=$('viewport').getBoundingClientRect();
  if(event.clientX>=r.left&&event.clientX<=r.right&&event.clientY>=r.top&&event.clientY<=r.bottom)return;
  if(paletteSession&&!$('viewport').contains(event.relatedTarget))updatePaletteDrag(paletteSession,null);
});
$('viewport').addEventListener('drop',event=>{
  event.preventDefault();const session=paletteSession;if(!session||busy||event.dataTransfer.getData(DRAG_TYPE)!==session.key){stopPlacement();return;}
  finishPaletteDrag(session, {clientX:event.clientX,clientY:event.clientY});
});
for(const[id,label,unit]of [['dimensions','Maße','mm'],['positions','Position · Mittelpunkt','mm'],['rotations','Drehung','°']]){
  const title=document.createElement('div');title.className='triplet-title';title.innerHTML=`${label}<span>${unit}</span>`;const fields=document.createElement('div');fields.className='triplet';
  ['X','Y','Z'].forEach((axis,i)=>{const l=document.createElement('label');l.textContent=axis;const input=document.createElement('input');input.type='number';input.step=id==='rotations'?'1':'.1';input.id=`${id}-${i}`;input.setAttribute('aria-label',`${label} ${axis}`);if(id==='dimensions'){input.min='.01';input.max='10000';}l.append(input);fields.append(l);input.onchange=()=>actions.change(id==='dimensions'?'size':id==='positions'?'pos':'rot',i,Number(input.value));});$(id).append(title,fields);
}
function updateAlignment(chosen=selected()){
  if(!android)return;
  if(chosen.length<2||chosen.some(node=>node.hidden||node.locked||!geometry.has(node.id)))alignmentActive=false;
  $('align-tool').setAttribute('aria-pressed',String(alignmentActive));
  $('align-options').hidden=!alignmentActive;
  if(!alignmentActive&&!$('align-menu').hidden)closeToolMenu();
  viewport.setAlignment(alignmentActive&&!busy?alignmentMarkers(viewport.bounds(chosen.map(node=>node.id)),$('align-reference').value):null);
}
let jointPreview;

function restoreJointPreview() {
  if (!jointPreview) return;
  jointPreview = undefined;
  viewport.sync(project.nodes, new Map([...geometry].map(([id,value]) => [id,value.data])));
}

function previewWorkplaneJoint(setId, jointId, value, status) {
  if (busy || !Number.isFinite(value)) return;
  try {
    const solve = jointPreview?.setId === setId ? jointPreview.solve : compileWorkplaneMotion(project, setId);
    const next = solve(jointId, value);
    jointPreview = {setId, solve};
    viewport.sync(next.nodes, new Map([...geometry].map(([id,entry]) => [id,entry.data])));
    const data = next.cadMotions.find(set => set.id === setId).data;
    status.textContent = data.joints.filter(joint => joint.kind !== 'fixed')
      .map(joint => joint.name + ' ' + formatJointValue(joint)).join(' · ');
  } catch (error) {
    restoreJointPreview();
    status.textContent = error.message;
  }
}

function moveWorkplaneJoint(setId, jointId, value) {
  restoreJointPreview();
  void perform('Gelenk bewegen', async () => {
    if (!Number.isFinite(value)) throw Error('Bitte einen gültigen Gelenkwert eingeben.');
    await commit(compileWorkplaneMotion(project, setId)(jointId, value));
  });
}

function updateUI(){
  restoreJointPreview();
  $('project-name').value=project.name;$('welcome').hidden=!!project.nodes.length||!!viewport.placement();$('object-empty').hidden=!!project.nodes.length;$('object-count').textContent=project.nodes.length;
  const chosen=selected(),single=chosen.length===1?chosen[0]:null;
  $('selection-count').textContent=chosen.length===1?'1 TEIL':chosen.length?chosen.length+' TEILE':'KEINE AUSWAHL';
  const actualButton=$('part-actual-size');
  actualButton.hidden=!android||!!single?.photoRelief||!single?.solid||single.hidden||(!single.partPhoto&&!['box','cylinder','sphere','cone','tube'].includes(single.type));
  actualButton.disabled=busy;
  $('photo-lift').hidden=!android||!single?.partPhoto||!single.solid||single.hidden;
  $('photo-lift').disabled=busy||!!single?.locked;
  const photoButton = $('part-photo');
  photoButton.hidden = !single?.partPhoto || !single.solid;
  photoButton.disabled = busy || !!single?.locked;
  photoButton.textContent = single?.partPhoto?.visible ? 'Foto aus' : 'Foto ein';
  photoButton.setAttribute('aria-pressed',String(!!single?.partPhoto?.visible));
  $('no-selection').hidden=!!single;$('inspector').hidden=!single;
  if(!single){$('no-selection').querySelector('h3').textContent=chosen.length?'Gemeinsam bearbeiten':'Dein Teil im Detail';$('no-selection').querySelector('p').textContent=chosen.length?'Die Auswahl lässt sich bewegen, drehen, verbinden und ausrichten.':'Wähle ein Teil, um Maße, Position und Farbe zu ändern.';}
  const list = $('object-list');
  list.replaceChildren();
  const term = $('object-search').value.trim().toLocaleLowerCase();
  const listed = project.nodes.filter(n => [n.name, n.folder, n.notes,
    ...(n.cadFolderPath ?? []).map(folder => folder.name)].join(' ').toLocaleLowerCase().includes(term));
  const partRow = n => {
    const row=document.createElement('div');row.className='object-row'+(selection.has(n.id)?' selected':'');row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-label',n.name+(n.solid?'':' · Lochform'));row.setAttribute('aria-pressed',String(selection.has(n.id)));
    const dot=document.createElement('span');dot.className='dot';dot.style.background=n.solid?n.color:'#a8bdca';const name=document.createElement('span');name.className='name';name.textContent=n.name;name.style.opacity=n.hidden?'.4':'1';row.append(dot,name);
    const eye=document.createElement('button');eye.textContent=n.hidden?'○':'◉';eye.title=n.hidden?'Einblenden':'Ausblenden';eye.onclick=e=>{e.stopPropagation();actions.toggle(n.id,'hidden');};
    const lock=document.createElement('button');lock.textContent=n.locked?'▣':'▫';lock.title=n.locked?'Entsperren':'Sperren';lock.onclick=e=>{e.stopPropagation();actions.toggle(n.id,'locked');};row.append(eye,lock);
    row.onclick=e=>{if(busy)return;const add=e.shiftKey||e.ctrlKey||e.metaKey||((e.pointerType==='touch'||e.pointerType==='pen')&&multiSelect);if(!add)selection.clear();if(add&&selection.has(n.id))selection.delete(n.id);else selection.add(n.id);updateUI();};row.onkeydown=e=>{if(e.target===row&&(e.key==='Enter'||e.key===' ')){e.preventDefault();row.onclick(e);}};
    return row;
  };
  if (android) {
    function appendBranch(host, branch) {
      for (const folder of branch.children.values()) {
        const header = document.createElement('button');
        header.type = 'button';
        header.className = 'folder-heading';
        const contents = document.createElement('div');
        contents.className = 'workplane-tree-children';
        const setExpanded = expanded => {
          contents.hidden = !expanded;
          header.setAttribute('aria-expanded', String(expanded));
          header.textContent = (expanded ? '▾ ' : '▸ ') + folder.name;
        };
        setExpanded(!!term || !collapsedFolders.has(folder.key));
        header.onclick = () => {
          const expanded = contents.hidden;
          if (expanded) collapsedFolders.delete(folder.key);
          else collapsedFolders.add(folder.key);
          setExpanded(expanded);
        };
        appendBranch(contents, folder);
        host.append(header, contents);
      }
      for (const node of branch.nodes) {
        host.append(partRow(node));
        renderWorkplaneSources(host, node.cadSourceTree ?? node.children, node.id, expandedWorkplaneSources);
      }
    }
    appendBranch(list, workplaneTree(listed));
    if (tabletSidebar === 'joints') renderWorkplaneJoints($('tablet-joints-list'), project, {
      onSelect(ids) {
        if (busy) return;
        selection = new Set(ids);
        updateUI();
      },
      onPreview:previewWorkplaneJoint,
      onCancel:restoreJointPreview,
      onMove:moveWorkplaneJoint,
      busy,
    });
  } else {
    for (const folder of [...new Set(listed.map(n => n.folder || ''))].sort((a,b)=>a.localeCompare(b,'de'))) {
      if(folder){const heading=document.createElement('button');heading.className='folder-heading';heading.textContent=(collapsedFolders.has(folder)?'▸ ':'▾ ')+folder;heading.setAttribute('aria-expanded',String(!collapsedFolders.has(folder)));heading.onclick=()=>{collapsedFolders.has(folder)?collapsedFolders.delete(folder):collapsedFolders.add(folder);updateUI();};list.append(heading);}
      if (folder && collapsedFolders.has(folder) && !term) continue;
      for (const node of listed.filter(n => (n.folder || '') === folder)) list.append(partRow(node));
    }
  }
  const oldRef=$('align-reference').value;$('align-reference').replaceChildren(new Option('Gesamte Auswahl',''));for(const n of chosen)$('align-reference').add(new Option(n.name,n.id));if(chosen.some(n=>n.id===oldRef))$('align-reference').value=oldRef;
  $('assign-folder').disabled=busy||!chosen.length||chosen.some(n=>n.locked);$('pattern-open').disabled=busy||!chosen.length||chosen.some(n=>n.locked||n.hidden);
  if(single){
    $('part-notes').value=single.notes||'';
    $('part-name').value=single.name;$('part-color').value=single.color;$('solid').classList.toggle('active',single.solid);$('hole').classList.toggle('active',!single.solid);
    for(const[id,key]of [['dimensions','size'],['positions','pos'],['rotations','rot']])for(let i=0;i<3;i++)$(id+'-'+i).value=Number(single[key][i].toFixed(4));
    $('parameters').replaceChildren();const fields=single.mesh?[]:SCHEMAS[single.type]||[];
    if(fields.length){const h=document.createElement('h3');h.textContent='Form einstellen';$('parameters').append(h);}
    for(const field of fields){const label=document.createElement('label');label.className='parameter';const span=document.createElement('span');span.textContent=field.label;let input;
      if(field.options){input=document.createElement('select');for(const[value,title]of field.options){const option=new Option(title,value);input.add(option);}input.value=single.params[field.key];}
      else{input=document.createElement('input');input.type='number';input.min=field.min;input.max=field.max;input.step=field.step;input.value=single.params[field.key];}
      input.dataset.parameter=field.key;input.onchange=()=>actions.parameter(field.key,field.options?input.value:Number(input.value));label.append(span,input);$('parameters').append(label);
    }
    if(!single.mesh){const label=document.createElement('label');label.className='parameter';label.textContent='Rundungssegmente';const quality=document.createElement('select');quality.dataset.parameter='segments';for(const q of [32,64,128])quality.add(new Option(String(q),String(q)));quality.value=single.segments;quality.onchange=()=>actions.property('segments',Number(quality.value));label.append(quality);$('parameters').append(label);}
    const d=geometry.get(single.id)?.data;$('part-stats').textContent=d?`${Math.round(d.triangles.length/3).toLocaleString('de-DE')} Dreiecke · ${d.volume==null?'Rohnetz, Volumen ungeprüft':(Math.abs(d.volume*single.size.reduce((a,b)=>a*b,1))/1000).toLocaleString('de-DE',{maximumFractionDigits:2})+' cm³'}${single.children?' · Quellen erhalten':''}`:'';
    for(const e of $('inspector').querySelectorAll('input,select,button,textarea'))e.disabled=busy||single.locked;
  }
  const locked=chosen.some(n=>n.locked),noSelection=!chosen.length;
  $('undo').disabled=busy||!history.past.length;$('redo').disabled=busy||!history.future.length;
  for(const id of ['copy','delete','duplicate','drop','move','rotate','mirror-tool'])$(id).disabled=busy||noSelection||locked;
  $('paste').disabled=busy||!clipboardNodes.length;$('measure').disabled=busy||noSelection;
  $('align-tool').disabled=busy||chosen.length<2||locked||(android&&chosen.some(n=>n.hidden));
  for(const e of document.querySelectorAll('[data-mirror]'))e.disabled=busy||noSelection||locked;
  const hidden=project.nodes.some(n=>n.hidden);
  for(const id of ['show-all','show-all-menu'])$(id).disabled=busy||!hidden;
  $('hide-selected').disabled=busy||noSelection||chosen.every(n=>n.hidden);
  $('visibility-tool').disabled=busy||!project.nodes.length;
  $('place').disabled=busy||!single||locked||single.hidden;$('select-all').disabled=busy||!project.nodes.some(n=>!n.hidden);
  for(const id of ['group','intersection'])$(id).disabled=busy||chosen.length<2||locked;
  $('repair').disabled=busy||!chosen.length||locked||chosen.some(n=>n.hidden);
  $('ungroup').disabled=busy||!single?.children?.length||locked;
  for(const e of document.querySelectorAll('[data-align]'))e.disabled=$('align-tool').disabled;
  $('export').disabled=busy;
  $('export').title=chosen.length?single?.partPhoto?'Fototeil als FNPACK, 3DM, GLB oder STL exportieren':'Markierte Teile als STL exportieren':'Bitte zuerst die zu exportierenden Teile markieren';
  const triangles=[...geometry.values()].reduce((a,v)=>a+v.data.triangles.length/3,0);$('scene-stats').textContent=`${project.nodes.length} Teile · ${triangles.toLocaleString('de-DE')} Dreiecke`;
  $('footer-note').textContent=chosen.length>1?`${chosen.length} Teile gemeinsam ausgewählt`:chosen.length?'Teil ziehen zum Bewegen · Auf Fläche zum Absetzen':'Auswahlrahmen ziehen · Shift-Klick ergänzt Teile';
  viewport.selection(selection,project.nodes);
  updateAlignment(chosen);
}
const actions={
  copy:()=>{if(busy)return;try{stopPlacement();clipboardNodes=cloneNodes(editable());pasteCount=0;toast(clipboardNodes.length===1?'Teil kopiert.':'Auswahl kopiert.');updateUI();}catch(e){toast(e.message,true);}},
  paste:()=>perform('Auswahl einfügen',async()=>{
    if(!clipboardNodes.length)throw Error('Bitte zuerst Teile in Mini kopieren.');
    const copies=cloneNodes(clipboardNodes),offset=10*(pasteCount+1),next=structuredClone(project);
    for(const n of copies){renewIds(n);n.pos[0]+=offset;n.pos[1]+=offset;n.name=(n.name+' Kopie').slice(0,200);}next.nodes.push(...copies);
    await commit(next);pasteCount++;selection=new Set(copies.map(n=>n.id));updateUI();
  }),
  mirror:axis=>perform('Auswahl spiegeln',async()=>{const nodes=editable(),bounds=await request('bounds',nodes),mirrored=mirrorNodes(nodes,bounds,axis),next=structuredClone(project);next.nodes=next.nodes.map(n=>mirrored.find(m=>m.id===n.id)||n);await commit(next);}),
  visibility:show=>perform(show?'Alle Teile einblenden':'Auswahl ausblenden',async()=>{const next=structuredClone(project);for(const n of next.nodes)if(show||selection.has(n.id))n.hidden=!show;await commit(next);}),
  measure:async()=>{let measured;const ok=await perform('Auswahl messen',async()=>{measured=combinedBounds(await request('bounds',selected()));});if(!ok)return;$('measurement').replaceChildren();for(const [i,axis]of ['X','Y','Z'].entries()){const label=document.createElement('dt'),value=document.createElement('dd');label.textContent=axis;value.textContent=measured.size[i].toLocaleString('de-DE',{maximumFractionDigits:3})+' mm';$('measurement').append(label,value);}showToolMenu('measure-menu',$('measure'));},
  place:()=>{if(busy)return;try{const ns=editable();if(ns.length!==1||ns[0].hidden)throw Error('Bitte genau ein sichtbares Teil auswählen.');stopPlacement();viewport.beginPlacement(ns[0],geometry.get(ns[0].id).data,{existing:true,click:true});}catch(e){toast(e.message,true);}},
  selectAll:()=>{if(busy)return;stopPlacement();selection=new Set(project.nodes.filter(n=>!n.hidden).map(n=>n.id));updateUI();},
  add:type=>perform('Form erstellen',async()=>{const next=structuredClone(project),n=createNode(type,Number($('quality').value));next.nodes.push(n);selection=new Set([n.id]);await commit(next);}),
  change:(key,index,value)=>perform('Maß übernehmen',async()=>{const source=editable();if(source.length!==1)throw Error('Bitte genau ein Teil auswählen.');const next=structuredClone(project);next.nodes.find(n=>n.id===source[0].id)[key][index]=value;await commit(next);}),
  property:(key,value)=>perform('Teil ändern',async()=>{const source=editable();const next=structuredClone(project);for(const n of next.nodes)if(source.some(s=>s.id===n.id))n[key]=value;await commit(next);}),
  parameter:(key,value)=>perform('Form berechnen',async()=>{const source=editable();if(source.length!==1||source[0].mesh)throw Error('Bitte eine Grundform auswählen.');const next=structuredClone(project);next.nodes.find(n=>n.id===source[0].id).params[key]=value;await commit(next);}),
  toggle:(id,key)=>perform('Teil ändern',async()=>{const next=structuredClone(project),n=next.nodes.find(n=>n.id===id);n[key]=!n[key];await commit(next);}),
  undo:()=>perform('Rückgängig',async()=>{const current=encodeProject(project),text=history.past.at(-1);if(!text)return;await commit(decodeProject(text),{record:false});history.undo(current);updateUI();}),
  redo:()=>perform('Wiederholen',async()=>{const current=encodeProject(project),text=history.future.at(-1);if(!text)return;await commit(decodeProject(text),{record:false});history.redo(current);updateUI();}),
  delete:()=>perform('Auswahl löschen',async()=>{editable();const next=structuredClone(project);next.nodes=next.nodes.filter(n=>!selection.has(n.id));await commit(next);}),
  duplicate:()=>perform('Auswahl duplizieren',async()=>{const copies=cloneNodes(editable()).map(n=>{renewIds(n);n.pos[0]+=10;n.pos[1]+=10;n.name=(n.name+' Kopie').slice(0,200);return n;});const next=structuredClone(project);next.nodes.push(...copies);selection=new Set(copies.map(n=>n.id));await commit(next);}),
  group:operation=>perform('Teile verbinden',async()=>{const nodes=editable();if(nodes.length<2)throw Error('Mindestens zwei Teile auswählen.');if(nodes.some(n=>n.hidden))throw Error('Bitte ausgeblendete Teile zuerst einblenden.');const group=await request('group',{nodes,operation});const next=structuredClone(project);next.nodes=next.nodes.filter(n=>!selection.has(n.id));next.nodes.push(group);selection=new Set([group.id]);await commit(next);}),
  ungroup:()=>perform('Quellen wiederherstellen',async()=>{const nodes=editable();if(nodes.length!==1)throw Error('Bitte eine Gruppe auswählen.');const parts=await request('ungroup',nodes[0]),next=structuredClone(project);next.nodes=next.nodes.filter(n=>n.id!==nodes[0].id);next.nodes.push(...parts);selection=new Set(parts.map(n=>n.id));await commit(next);}),
  drop:()=>perform('Auf Boden setzen',async()=>{const nodes=editable(),bounds=await request('bounds',nodes),next=structuredClone(project);for(const b of bounds)next.nodes.find(n=>n.id===b.id).pos[2]-=b.min[2];await commit(next);}),
  align:(axis,edge='center',reference='')=>perform('Auswahl ausrichten',async()=>{const nodes=editable(),aligned=alignNodes(nodes,viewport.bounds(nodes.map(n=>n.id)),axis,edge,reference),next=structuredClone(project);next.nodes=next.nodes.map(n=>aligned.find(a=>a.id===n.id)||n);await commit(next);}),
  pattern:config=>perform('Teile wiederholen',async()=>{const nodes=editable();if(nodes.some(n=>n.hidden))throw Error('Bitte ausgeblendete Teile zuerst einblenden.');const copies=patternNodes(nodes,config,project.nodes.length),next=structuredClone(project);next.nodes.push(...copies);await commit(next);selection=new Set([...nodes,...copies].map(n=>n.id));updateUI();}),
  distance:(points,value)=>perform('Genauen Abstand einstellen',async()=>{const next=structuredClone(project);next.nodes=distanceMove(points,value,next.nodes);await commit(next);}),
  librarySave:({scope='selection',name,folder='',favorite=false})=>perform('In Bibliothek speichern',async()=>{const nodes=scope==='project'?project.nodes:selected();if(!nodes.length)throw Error('Bitte zuerst Teile markieren.');const item={...emptyProject(),name,nodes:cloneNodes(nodes)},text=encodeProject(item),image=viewport.thumbnail(nodes.map(n=>n.id)),result=await bridge.librarySave({text,image,name,folder,favorite});if(!result.ok)throw Error(result.error);toast('Mit Vorschaubild in der Bibliothek gespeichert.');ownShapes.invalidate();}),
  libraryLoad:(id,open=false)=>perform(open?'Bibliotheksteil öffnen':'Bibliotheksteil einfügen',async()=>{const result=await bridge.libraryLoad(id);if(!result.ok)throw Error(result.error);const saved=decodeProject(result.text);let next;if(open)next=saved;else{next=structuredClone(project);const copies=cloneNodes(saved.nodes);for(const n of copies){renewIds(n);n.pos[0]+=10;n.pos[1]+=10;}next.nodes.push(...copies);saved.nodes=copies;}await commit(next);selection=new Set(saved.nodes.map(n=>n.id));updateUI();viewport.fit();}),
  export:async()=>{
    const [part,...others]=selected().filter(n=>!n.hidden);
    if(android&&part?.solid&&part.partPhoto&&!others.length){
      const {choosePhotoExport,savePhotoExport}=await import('./tablet-photo-export.js');
      const format=await choosePhotoExport(part);
      if(!format)return;
      if(format==='drawing')return perform('Technische Zeichnung bemaßen',async()=>{
        const {showTechnicalDrawing}=await import('./tablet-technical-drawing.js');
        await showTechnicalDrawing(bridge,part);
      });
      if(format!=='stl')return perform('Fotoexport vorbereiten',async()=>{
        const result=await savePhotoExport(bridge,part,format);
        if(result.ok)toast(format.toUpperCase()+' mit Foto gespeichert');
        else if(result.error)throw Error(result.error);
      });
    }
    return perform('Auswahl als STL vorbereiten',async()=>{const nodes=selected().filter(n=>!n.hidden);if(!nodes.length)throw Error('Bitte zuerst die zu exportierenden Teile markieren.');if(!nodes.some(n=>n.solid))throw Error('Bitte mindestens einen sichtbaren Körper markieren.');const buffer=await request('export',nodes),name=nodes.length===1?nodes[0].name:project.name+' Auswahl',result=await bridge.saveExport(name,buffer);if(result.ok)toast('Auswahl als STL gespeichert · Maßeinheit Millimeter');else if(result.error)throw Error(result.error);});},
  save:()=>perform('Projekt speichern',async()=>{const result=await bridge.saveProject(project.name,encodeProject(project));if(result.ok){await flushSave();if(android&&result.recentId){viewport.draw();rememberRecent(result.recentId,mainCanvas());}toast('Mini-Projekt gespeichert.');}else if(result.error)throw Error(result.error);}),
  open:()=>perform('Projekt öffnen',async()=>{const result=await bridge.openProject();if(result.error)throw Error(result.error);if(!result.ok)return;const next=decodeProject(result.text);await commit(next);selection.clear();if(android&&result.recentId)updateUI();viewport.fit();if(android&&result.recentId)rememberRecent(result.recentId,mainCanvas());}),
  new:async()=>{if(busy)return;if(project.nodes.length&&!await confirm('Neues Projekt beginnen?','Dein aktueller Stand bleibt über Rückgängig erreichbar. Speichere eine Projektdatei, wenn du ihn dauerhaft behalten möchtest.'))return;return perform('Neues Projekt',async()=>{await commit(emptyProject());selection.clear();viewport.fit();});},
  repair:()=>perform('Netz automatisch prüfen und reparieren',async()=>{const nodes=editable();if(nodes.some(n=>n.hidden))throw Error('Sichtbare Teile auswählen.');const next=structuredClone(project);let count=0,unresolved=0;for(const node of nodes){const fixed=await request('repair',node);if(fixed.status==='unresolved')unresolved++;if(fixed.status==='repaired'){next.nodes[next.nodes.findIndex(n=>n.id===node.id)]=fixed.node;count++;}}if(count)await commit(next);toast(count?`${count} Teile automatisch repariert. Rückgängig ist möglich.`:unresolved?'Offene oder mehrdeutige Stellen bleiben erhalten; keine sichere weitere Grundbereinigung.':'Auswahl bereits geschlossen; keine Reparatur erforderlich.');}),
  import:()=>perform('Datei prüfen und laden',async()=>{
    const result=android ? await bridge.openImport() : await bridge.openSTL();
    if(result.error)throw Error(result.error);
    if(!result.ok)return;
    if(result.format==='ocad'||result.format==='fnpack'){
      await (await getCadProjectDialog()).openImported(result);
      return;
    }
    if(result.format==='step'){
      await (await getCadProjectDialog()).openStepImported(result);
      return;
    }
    const originalProject=project;
    let prepared;
    if(result.format==='stl'||/\.stl$/i.test(result.name)){
      prepared=await openMeshImport({name:result.name,buffer:result.buffer,cad:false});
      if(!prepared)return;
    }
    if(project!==originalProject)throw Error('Projekt während des Imports geändert. Erneut laden.');
    const node=await request('import',{name:result.name,...(prepared?{prepared}:{buffer:result.buffer})}),next=structuredClone(project);
    next.nodes.push(node);
    selection=new Set([node.id]);
    await commit(next);
    viewport.fit();
    toast(node.mesh?'STL-Netz geladen. Importbericht in den Objektnotizen.':'CAD-Körper geladen.');
  }),
  ...(android?{}:{
    demo:()=>perform('Lochplatte erstellen',async()=>{
      const next=structuredClone(project),plate=createNode('roundbox');plate.size=[60,40,6];plate.pos=[0,0,3];plate.params.edgeSize=4;
      const nodes=[plate];for(const x of [-21,21])for(const y of [-11,11]){const hole=createNode('cylinder');hole.size=[5,5,10];hole.pos=[x,y,3];hole.solid=false;nodes.push(hole);}
      const group=await request('group',{nodes});group.name='Lochplatte';next.nodes.push(group);selection=new Set([group.id]);await commit(next);viewport.fit();
    }),
  }),
};
for(const id of ['new','open','save','undo','redo','copy','paste','delete','duplicate','ungroup','drop','export','import',...(android?[]:['demo']),'measure'])$(id).onclick=()=>actions[id]();
for(const [id,menu]of [['visibility-tool','visibility-menu'],['align-options','align-menu'],['mirror-tool','mirror-menu']])$(id).onclick=()=>showToolMenu(menu,$(id));
$('align-tool').onclick=()=>{
  if($('align-tool').disabled)return;
  if(!android){showToolMenu('align-menu',$('align-tool'));return;}
  stopPlacement();alignmentActive=!alignmentActive;updateAlignment();
};
if(android){
  $('align-tool').removeAttribute('aria-expanded');
  $('align-tool').setAttribute('aria-controls','mesh-align-markers');
  $('align-reference').onchange=()=>updateAlignment();
}
for(const id of ['show-all','show-all-menu'])$(id).onclick=()=>actions.visibility(true);
$('hide-selected').onclick=()=>actions.visibility(false);
for(const e of document.querySelectorAll('[data-mirror]'))e.onclick=()=>actions.mirror(Number(e.dataset.mirror));
$('group').onclick=()=>actions.group('union');$('intersection').onclick=()=>actions.group('intersection');
$('place').onclick=()=>actions.place();$('select-all').onclick=()=>actions.selectAll();
$('solid').onclick=()=>actions.property('solid',true);$('hole').onclick=()=>actions.property('solid',false);
$('part-actual-size').onclick=()=>perform('Originalgröße anzeigen',async()=>{
  const [part]=selected();
  if(!part?.solid||part.hidden||selection.size!==1)throw Error('Einen sichtbaren Körper markieren.');
  const {showTechnicalDrawing}=await import('./tablet-technical-drawing.js');
  await showTechnicalDrawing(bridge,part,true);
});
$('photo-lift').onclick=async()=>{
  const [part]=selected();
  if (busy || !part?.partPhoto || selection.size!==1) return;
  try {
    const {editPhotoRelief}=await import('./photo-relief-editor.js');
    await editPhotoRelief(part,async areas=>{
      if(!project.nodes.includes(part))throw Error('Das Teil hat sich geändert. Bitte neu öffnen.');
      let failure;
      const ok=await perform('Fotobereiche anheben',async()=>{
        try {
          const result=await request('photo-relief',{node:part,areas});
          if(!project.nodes.includes(part))throw Error('Das Teil hat sich geändert.');
          await commit({...project,nodes:project.nodes.map(n=>n===part?result:n)});
        } catch(e) {failure=e; throw e;}
      });
      if(!ok)throw failure??Error('Bitte Berechnung abwarten.');
    });
  } catch(e) {toast(e.message,true);}
};
$('part-photo').onclick=()=>{
  const [part] = selected();
  if (part?.partPhoto && selection.size===1)
    actions.property('partPhoto',{...part.partPhoto,visible:!part.partPhoto.visible});
};
$('part-name').onchange=()=>actions.property('name',$('part-name').value.trim());$('part-color').onchange=()=>actions.property('color',$('part-color').value);
$('project-name').onchange=()=>perform('Projekt umbenennen',()=>commit({...project,name:$('project-name').value.trim()}));
for(const e of document.querySelectorAll('[data-align]'))e.onclick=()=>actions.align(Number(e.dataset.align),$('align-edge').value,$('align-reference').value);
for(const e of document.querySelectorAll('[data-close]'))e.onclick=()=>{if(!busy)$(e.dataset.close).close();};
for(const d of document.querySelectorAll('dialog'))d.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
$('object-search').oninput=updateUI;
$('assign-folder').onclick=()=>actions.property('folder',$('selection-folder').value.trim());
$('part-notes').onchange=()=>actions.property('notes',$('part-notes').value);
const libraryUI=createLibraryUI({bridge,actions,snapshot:()=>project,selected,busy:()=>busy,stop:stopPlacement,onChange:()=>ownShapes.invalidate()});
const ownShapes=createOwnShapes({bridge,busy:()=>busy,stop:stopPlacement,drag:libraryDrag,place:libraryPlace,endDrag:()=>{if(!paletteSession?.dropped)stopPlacement();},android});
function showPoints(points){
  measurePoints=points||[];$('point-panel').hidden=points===null;
  if(points===null)return;$('point-instruction').textContent=points.length===0?'Ersten Punkt anklicken':points.length===1?'Zweiten Punkt anklicken':'Abstand zwischen den Punkten';
  $('point-values').textContent='';$('point-distance').value='';$('point-apply').disabled=true;
  if(points.length===2){const delta=points[1].point.map((v,i)=>v-points[0].point[i]),length=Math.hypot(...delta);$('point-distance').value=Number(length.toFixed(6));$('point-values').textContent=length.toLocaleString('de-DE',{maximumFractionDigits:3})+' mm · '+delta.map((v,i)=>'Δ'+['X','Y','Z'][i]+' '+v.toLocaleString('de-DE',{maximumFractionDigits:3})).join(' · ');const b=project.nodes.find(n=>n.id===points[1].id);$('point-apply').disabled=!b||b.locked||b.hidden||points[0].id===points[1].id||length<1e-8;}
}
$('point-measure').onclick=()=>{if(!busy){stopPlacement();viewport.beginMeasurement();}};
$('point-close').onclick=()=>{stopPlacement();updateUI();};$('point-reset').onclick=()=>viewport.beginMeasurement();
$('point-apply').onclick=()=>actions.distance(structuredClone(measurePoints),$('point-distance').valueAsNumber);
function patternFields(){const kind=$('pattern-kind').value;$('pattern-linear').hidden=kind==='circle';$('pattern-grid').hidden=kind!=='grid';$('pattern-circle').hidden=kind!=='circle';}
$('pattern-kind').onchange=patternFields;
$('pattern-open').onclick=()=>{if(busy)return;try{const nodes=editable(),center=combinedBounds(viewport.bounds(nodes.map(n=>n.id))).center;stopPlacement();['x','y','z'].forEach((a,i)=>$('pattern-c'+a).value=Number((center[i]-(i===0?30:0)).toFixed(4)));patternFields();$('pattern-dialog').showModal();}catch(e){toast(e.message,true);}};
$('pattern-form').onsubmit=async event=>{event.preventDefault();const number=id=>Number($(id).value),config={kind:$('pattern-kind').value,count:number('pattern-count'),rows:number('pattern-rows'),step:['x','y','z'].map(a=>number('pattern-'+a)),rowStep:number('pattern-row-step'),center:['x','y','z'].map(a=>number('pattern-c'+a)),axis:number('pattern-axis'),sweep:number('pattern-sweep'),rotate:$('pattern-rotate').checked};if(await actions.pattern(config))$('pattern-dialog').close();else $('pattern-status').textContent=$('toast').textContent;};
function mode(value){viewport.mode(value);$('move').classList.toggle('active',value==='translate');$('rotate').classList.toggle('active',value==='rotate');}
$('move').onclick=()=>mode('translate');$('rotate').onclick=()=>mode('rotate');$('fit').onclick=()=>viewport.fit();$('top').onclick=()=>viewport.fit('top');$('iso').onclick=()=>viewport.fit();
$('cancel').onclick=()=>{stopPlacement();cancelJobs();};
function saveSettings(){bridge.settings({quality:Number($('quality').value),snap:Number($('snap').value),surfaceAlign:$('surface-align').checked}).catch(e=>toast(e.message,true));}
$('quality').onchange=saveSettings;$('snap').onchange=()=>{viewport.snap(Number($('snap').value));saveSettings();};$('surface-align').onchange=saveSettings;
const nudgeDirections={arrowleft:[-1,0,0],arrowright:[1,0,0],arrowup:[0,1,0],arrowdown:[0,-1,0],pageup:[0,0,1],pagedown:[0,0,-1]};
function nudgeSelection(direction){
  if(!selection.size)return;
  const step=Number($('snap').value)||1;
  return perform('Auswahl verschieben',async()=>{
    const ids=new Set(editable().filter(node=>!node.hidden).map(node=>node.id));
    if(!ids.size)return;
    const next=structuredClone(project);
    for(const node of next.nodes)if(ids.has(node.id))node.pos=node.pos.map((value,axis)=>value+direction[axis]*step);
    await commit(next);
  });
}
window.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]'))return;
  if(e.key==='Escape'&&!$('confirm').open){
    const was=!!paletteSession||viewport.interacting()||alignmentActive;
    stopPlacement();dragStart=null;
    if(alignmentActive){alignmentActive=false;updateAlignment();}
    if(was){e.preventDefault();return;}
  }
  if($('confirm').open||e.target.closest?.('input,select,textarea,[contenteditable=true]')||busy)return;
  const key=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;let action;
  if(android){
    if(mod&&key==='g')action=e.shiftKey?actions.ungroup:()=>actions.group('union');
    if(!mod&&!e.altKey){
      if(key==='t'||key==='s'||key==='r')action=()=>{alignmentActive=false;updateAlignment();mode({t:'translate',s:'scale',r:'rotate'}[key]);};
      else if(key==='l')action=()=>$('align-tool').click();
      else if(key==='m')action=()=>$('mirror-tool').click();
      else if(key==='d')action=actions.drop;
      else if(nudgeDirections[key])action=()=>nudgeSelection(nudgeDirections[key]);
    }
  }
  if(action){e.preventDefault();action();return;}
  if(mod&&key==='z')action=e.shiftKey?actions.redo:actions.undo;else if(mod&&key==='y')action=actions.redo;else if(mod&&key==='s')action=actions.save;else if(mod&&key==='o')action=actions.open;else if(mod&&key==='d')action=actions.duplicate;else if(mod&&key==='c')action=actions.copy;else if(mod&&key==='v')action=actions.paste;
  else if(key==='delete'||key==='backspace')action=actions.delete;else if(mod&&key==='a')action=actions.selectAll;else if(key==='f')action=()=>viewport.fit();else if(key==='w')action=()=>mode('translate');else if(key==='e')action=()=>mode('rotate');else if(key==='p')action=actions.place;else if(key==='escape')action=()=>{selection.clear();updateUI();};
  if(action){e.preventDefault();action();}
});
bridge.onClose(async()=>{stopPlacement();if(busy){cancelJobs();while(busy)await new Promise(r=>setTimeout(r,20));}await flushSave();bridge.closeReady(autosaveError?.message||null);});
async function openSPenSetup(firstStart) {
  try {
    const result = await bridge.sPenSetup(firstStart);
    if (!result.ok) throw Error(result.error);
  } catch (error) {
    if (!firstStart) toast(error.message, true);
  }
}
async function boot(){
  setBusy(true,'Mini wird bereit …');
  try{
    const restored=await bridge.restore();
    if (android) {
      applyAppearance(restored.darkAppearance === true);
      tabletAgentEnabled = restored.pcAgentChatEnabled === true;
      aiButton.hidden = false;
    }
    if(restored.settings?.quality)$('quality').value=restored.settings.quality;if(restored.settings?.snap!==undefined)$('snap').value=String(restored.settings.snap);if(restored.settings?.surfaceAlign!==undefined)$('surface-align').checked=restored.settings.surfaceAlign;viewport.snap(Number($('snap').value));
    if(restored.text){const next=decodeProject(restored.text);geometry=await prepare(next);project=next;viewport.sync(project.nodes,new Map([...geometry].map(([id,v])=>[id,v.data])));$('save-state').textContent='Letzten Mini-Stand wiederhergestellt';viewport.fit();}
    if(restored.error)toast(restored.error,true);
    // Test hooks are absent during normal launches and never read Formnaro data.
    if(restored.verification){window.__mini={loadAI,aiLoaded:()=>!!ai,actions,snapshot:()=>structuredClone(project),select:ids=>{selection=new Set(ids);updateUI();},selected:()=>[...selection],history:()=>({past:history.past.length,future:history.future.length}),settled:async()=>{while(busy)await new Promise(r=>setTimeout(r,10));},replace:next=>perform('Prüfprojekt',()=>commit(next)),measurement:()=>structuredClone(measurePoints),stats:()=>({...stats,viewport:viewport.stats()}),point:p=>viewport.point(p),handlePoint:()=>viewport.handlePoint(),rect:id=>viewport.rect(id),placement:()=>viewport.placement(),previewImage:()=>viewport.previewImage(),request,flushSave,fit:view=>viewport.fit(view),isBusy:()=>busy};}
    stats.readyMs=performance.now()-stats.started;window.__miniReady=true;
    if (android && restored.sPenSetupAvailable) {
      tabletGestures.enableSPenSetup(() => openSPenSetup(false));
      void openSPenSetup(true);
    }
  }catch(e){window.__miniError=e.message;toast('Mini konnte nicht laden: '+e.message,true);}
  finally {
    setBusy(false);
    if (android) void bridge.finishStartup().catch(error => console.warn('Android-Startmeldung fehlgeschlagen', error));
  }
}
if(android){
  const settingsButton = $('settings-open');
  settingsButton.hidden = false;
  const controls=document.createElement('div');controls.className='tablet-controls';controls.setAttribute('aria-label','Tablet-Bedienung');
  for(const [id,label,pressed]of [['shapes','Formen',true],['tree','Baugruppenbaum',false],['joints','Gelenke',false],['properties','Eigenschaften',false],['view','Ansicht drehen',false],['multi','Mehrfachauswahl',false]]){const b=document.createElement('button');b.id='tablet-'+id;b.textContent=label;b.setAttribute('aria-pressed',String(pressed));controls.append(b);}
  const sketchButton=document.createElement('button');
  sketchButton.id='tablet-sketch';sketchButton.textContent='2D-Skizze';controls.append(sketchButton);
  const markerCamButton = document.createElement('button');
  markerCamButton.id = 'tablet-marker-cam';
  markerCamButton.textContent = 'MarkerCam';
  markerCamButton.setAttribute('aria-haspopup', 'dialog');
  markerCamButton.onclick = async () => {
    stopPlacement();
    try {
      const result = await bridge.markerCamTools();
      if (!result.ok) throw Error(result.error || 'MarkerCam konnte nicht geöffnet werden.');
    } catch (error) {
      toast(error.message, true);
    }
  };
  controls.append(markerCamButton);
  const notebookButton=document.createElement('button');
  notebookButton.id='tablet-sketchbook';
  notebookButton.textContent='Skizzenblock';
  notebookButton.setAttribute('aria-haspopup','dialog');
  controls.append(notebookButton);
  notebookButton.onclick=async()=>{
    notebookButton.disabled=true;
    try{
      stopPlacement();
      await (await getSketchbook()).open();
    }catch(error){toast(error.message,true);}
    finally{notebookButton.disabled=false;}
  };
  const chooseTemplate = document.createElement('select');
  chooseTemplate.id = 'tablet-templates';
  chooseTemplate.setAttribute('aria-label', 'CAD-Vorlagen');
  chooseTemplate.add(new Option('CAD-Vorlagen …', ''));
  for (const [key, name] of Object.entries(templates)) chooseTemplate.add(new Option(name,key));
  controls.append(chooseTemplate);
  chooseTemplate.onchange = async () => {
    const key = chooseTemplate.value;
    chooseTemplate.value = '';
    if (!key || busy) return;
    chooseTemplate.disabled = true;
    try {
      stopPlacement();
      (await getTabletSketch()).openTemplate(key,{name:templates[key],sketch:templateSketch(key)});
    } catch (error) {toast(error.message,true);}
    finally {chooseTemplate.disabled = false;}
  };
  const gesturesButton = document.createElement('button');
  gesturesButton.id = 'tablet-gestures';
  gesturesButton.textContent = 'Gesten';
  gesturesButton.setAttribute('aria-haspopup', 'dialog');
  controls.append(gesturesButton);
  tabletGestures = createGestureMenu({
    settings: gestureSettings,
    changed: () => {
      syncViewMode();
      tabletSketch?.refreshGestures();
      updateUI();
    },
    report: message => toast(message, true),
  });
  gesturesButton.onclick = () => {stopPlacement(); tabletGestures.open();};
  sketchButton.onclick=async()=>{
    sketchButton.disabled=true;
    try{
      stopPlacement();
      (await getTabletSketch()).open();
    }catch(error){toast(error.message,true);}
    finally{sketchButton.disabled=false;}
  };
  faceSketchButton = document.createElement('button');
  faceSketchButton.id = 'tablet-face-sketches';
  faceSketchButton.type = 'button';
  faceSketchButton.textContent = 'PC-Flächen';
  faceSketchButton.hidden = !listTabletFaceSketches().length;
  faceSketchButton.setAttribute('aria-haspopup', 'dialog');
  faceSketchButton.onclick = () => {
    stopPlacement();
    void openPcFaceSketches().catch(error => toast(error.message, true));
  };
  controls.append(faceSketchButton);
  const cadProjectButton = document.createElement('button');
  cadProjectButton.id = 'tablet-cad-project';
  cadProjectButton.textContent = 'CAD-Projekt';
  cadProjectButton.setAttribute('aria-haspopup', 'dialog');
  controls.append(cadProjectButton);
  const drawingButton=document.createElement('button');
  drawingButton.id='tablet-technical-drawing';
  drawingButton.textContent='Technische Zeichnung';
  drawingButton.setAttribute('aria-haspopup','dialog');
  controls.append(drawingButton);
  drawingButton.onclick=()=>perform('Technische Zeichnung bemaßen',async()=>{
    const [part,...others]=selected().filter(n=>!n.hidden);
    if(!part?.solid||others.length)throw Error('Einen sichtbaren Körper markieren. Im CAD-Projekt steht die Zeichnung auch für komplexe Körper bereit.');
    const {showTechnicalDrawing}=await import('./tablet-technical-drawing.js');
    await showTechnicalDrawing(bridge,part);
  });
  $('import').title = 'STL-Netz, STEP-Körper oder .ocad-Projekt laden';
  cadProjectButton.onclick = async () => {
    if (busy) return;
    cadProjectButton.disabled = true;
    try {
      stopPlacement();
      closeToolMenu();
      (await getCadProjectDialog()).open();
    } catch (error) {
      toast(error.message, true);
    } finally {
      cadProjectButton.disabled = false;
    }
  };
  const sendPartButton = document.createElement('button');
  sendPartButton.id = 'tablet-send-part';
  sendPartButton.type = 'button';
  sendPartButton.className = 'primary';
  sendPartButton.textContent = 'PC koppeln';
  sendPartButton.setAttribute('aria-haspopup', 'dialog');
  $('rotate').after(sendPartButton);
  const openConnection = async () => {
    stopPlacement();
    closeToolMenu();
    (await getCadProjectDialog()).openPairing();
  };
  sendPartButton.onclick = async () => {
    if (busy || sendPartButton.disabled) return;
    sendPartButton.disabled = true;
    try {
      if (!pcLive) {
        await openConnection();
        return;
      }
      const chosen = selected();
      const candidates = chosen.length ? chosen : project.nodes.filter(node => !node.hidden && node.solid);
      const part = candidates.length === 1 ? candidates[0] : null;
      if (!part?.solid || part.hidden) {
        await openConnection();
        return;
      }
      await perform('Teil an PC senden', async () => {
        if (!sendWorkplanePart) {
          const {createWorkplanePartSender} = await import('./tablet-workplane-transfer.js');
          sendWorkplanePart = createWorkplanePartSender({bridge, openConnection});
        }
        toast(await sendWorkplanePart(part, geometry.get(part.id)?.data));
      });
    } catch (error) {
      toast(error.message, true);
    } finally {
      sendPartButton.disabled = busy;
    }
  };
  const workspace = document.querySelector('main');
  workspace.before(controls);
  const left = workspace.querySelector('aside.left');
  const tree = left.querySelector('.objects');
  tree.id = 'tablet-tree-content';
  tree.querySelector('h2').textContent = 'Baugruppenbaum';
  const shapes = document.createElement('section');
  shapes.id = 'tablet-shapes-content';
  shapes.append(...[...left.children].filter(child => child !== tree));
  const joints = document.createElement('section');
  joints.id = 'tablet-joints-content';
  const jointTitle = document.createElement('h2');
  jointTitle.textContent = 'Gelenke';
  const jointList = document.createElement('div');
  jointList.id = 'tablet-joints-list';
  joints.append(jointTitle, jointList);
  left.replaceChildren(shapes, tree, joints);
  $('object-empty').textContent = 'Noch keine Teile auf der Arbeitsfläche.';
  for (const id of ['shapes', 'tree', 'joints']) {
    const button = $('tablet-' + id);
    button.setAttribute('aria-controls', 'tablet-' + id + '-content');
    button.onclick = () => {
      stopPlacement();
      const show = tabletSidebar !== id || document.documentElement.classList.contains('hide-shapes');
      tabletSidebar = id;
      showTabletPanel('shapes', show);
      if (show && innerWidth <= 760) showTabletPanel('properties', false);
      updateUI();
    };
  }
  for (const [id, side, label] of [['shapes', 'left', 'Seitenleiste'], ['properties', 'right', 'Eigenschaften']]) {
    const panel = workspace.querySelector('aside.' + side);
    panel.id = 'tablet-' + id + '-panel';
    const togglePanel = () => {
      const show = document.documentElement.classList.contains('hide-' + id);
      showTabletPanel(id, show);
      if (show && innerWidth <= 760) showTabletPanel(id === 'shapes' ? 'properties' : 'shapes', false);
    };
    const toggle = createTabletPanelToggle({panel, side, label, onToggle: togglePanel});
    tabletPanelToggles.set(id, toggle);
    workspace.append(toggle.button);
    if (id === 'properties') $('tablet-' + id).onclick = togglePanel;
    showTabletPanel(id, side === 'left');
  }
  function syncViewMode() {
    const button = $('tablet-view');
    button.disabled = !gestureSettings.values.oneOrbit;
    if (button.disabled) touchMode = 'edit';
    button.setAttribute('aria-pressed', String(touchMode === 'view'));
    button.textContent = touchMode === 'view' ? 'Ansicht aktiv' : 'Ansicht drehen';
  }
  syncViewMode();
  $('tablet-view').onclick=()=>{stopPlacement();touchMode=touchMode==='edit'?'view':'edit';syncViewMode();updateUI();};
  $('tablet-multi').onclick=()=>{stopPlacement();multiSelect=!multiSelect;$('tablet-multi').setAttribute('aria-pressed',String(multiSelect));updateUI();};
  document.querySelector('.local-note').textContent='Offline (außer KI) · Projekte und Bibliothek auf diesem Gerät';
  document.querySelector('#welcome p').textContent='Wähle eine CAD- oder Netzform.';
  tabletRecent = createTabletRecent({
    document,
    bridge,
    openItem: openRecentItem,
    toast: message => toast(message, true),
  });
  void tabletRecent.mount($('welcome')).catch(() => {});
  mountProjectExamples();
  const tabletLayout = createTabletLayout({document, storage: createTabletStorage(), toast});
  function mountGeneralSettings(root) {
    const wrap = document.createElement('section');
    wrap.className = 'tablet-settings-section';
    const heading = document.createElement('h3');
    heading.textContent = 'Allgemein';

    const darkLabel = document.createElement('label');
    darkLabel.className = 'tablet-settings-check';
    const darkInput = document.createElement('input');
    darkInput.type = 'checkbox';
    darkInput.checked = document.documentElement.dataset.theme === 'dark';
    darkInput.onchange = async () => {
      darkInput.disabled = true;
      const ok = await setAppearance(darkInput.checked);
      if (!ok) darkInput.checked = document.documentElement.dataset.theme === 'dark';
      darkInput.disabled = false;
    };
    const darkText = document.createElement('span');
    darkText.textContent = 'Dunkelmodus';
    darkLabel.append(darkInput, darkText);

    const snapLabel = document.createElement('label');
    snapLabel.className = 'tablet-settings-field';
    const snapTitle = document.createElement('span');
    snapTitle.textContent = 'Raster';
    const snapSelect = document.createElement('select');
    for (const option of $('snap').options) snapSelect.add(new Option(option.textContent, option.value));
    snapSelect.value = $('snap').value;
    snapSelect.onchange = () => {
      $('snap').value = snapSelect.value;
      viewport.snap(Number($('snap').value));
      saveSettings();
    };
    snapLabel.append(snapTitle, snapSelect);

    const alignLabel = document.createElement('label');
    alignLabel.className = 'tablet-settings-check';
    const alignInput = document.createElement('input');
    alignInput.type = 'checkbox';
    alignInput.checked = $('surface-align').checked;
    alignInput.onchange = () => {
      $('surface-align').checked = alignInput.checked;
      saveSettings();
    };
    const alignText = document.createElement('span');
    alignText.textContent = 'An Fläche ausrichten';
    alignLabel.append(alignInput, alignText);

    const qualityLabel = document.createElement('label');
    qualityLabel.className = 'tablet-settings-field';
    const qualityTitle = document.createElement('span');
    qualityTitle.textContent = 'Neue Rundungen';
    const qualitySelect = document.createElement('select');
    for (const option of $('quality').options) qualitySelect.add(new Option(option.textContent, option.value));
    qualitySelect.value = $('quality').value;
    qualitySelect.onchange = () => {
      $('quality').value = qualitySelect.value;
      saveSettings();
    };
    qualityLabel.append(qualityTitle, qualitySelect);
    const qualityNote = document.createElement('p');
    qualityNote.className = 'tablet-settings-note';
    qualityNote.textContent = 'Gilt für neue Formen. Bestehende Teile behalten ihre Qualität.';

    const gesturesOpen = document.createElement('button');
    gesturesOpen.type = 'button';
    gesturesOpen.setAttribute('aria-haspopup', 'dialog');
    gesturesOpen.textContent = 'Gesten einrichten …';
    gesturesOpen.onclick = () => {
      stopPlacement();
      tabletGestures.open();
    };

    wrap.append(heading, darkLabel, snapLabel, alignLabel, qualityLabel, qualityNote, gesturesOpen);
    root.append(wrap);
    return () => wrap.remove();
  }
  function mountHintSettings(root) {
    const wrap = document.createElement('section');
    wrap.className = 'tablet-settings-section';
    const heading = document.createElement('h3');
    heading.textContent = 'Bedienhinweise';
    const note = document.createElement('p');
    note.className = 'tablet-settings-note';
    note.textContent = 'Halte ein Werkzeug kurz gedrückt, um eine kurze Erklärung zu sehen.';
    const label = document.createElement('label');
    label.className = 'tablet-settings-check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = readTabletHintsEnabled();
    input.onchange = () => {
      if (!writeTabletHintsEnabled(input.checked)) {
        input.checked = readTabletHintsEnabled();
      }
    };
    const text = document.createElement('span');
    text.textContent = 'Hinweise beim Halten anzeigen';
    label.append(input, text);
    wrap.append(heading, note, label);
    root.append(wrap);
    return () => wrap.remove();
  }
  const sections = [
    {id: 'general', title: 'Allgemein', mount: mountGeneralSettings},
    {
      id: 'layout',
      title: 'Layout',
      mount(root) {
        const dispose = tabletLayout.mountSettings(root);
        const onStart = event => {
          if (!event.target?.closest?.('.tablet-layout-start')) return;
          event.stopPropagation();
          tabletSettings.close();
          closeToolMenu();
          tabletLayout.startEditing();
        };
        root.addEventListener('click', onStart, true);
        return () => {
          root.removeEventListener('click', onStart, true);
          dispose();
        };
      },
    },
    {id: 'sketch-layout', title: 'Skizzenleiste', mount: root => mountSketchToolbarSettings(root, sketchToolbarLayout, async () => {
      try {
        const sketch = await getTabletSketch();
        tabletSettings.close();
        if (!sketch.startLayoutEditing()) {
          sketch.open();
          sketch.startLayoutEditing();
        }
      } catch (error) { toast(error.message, true); }
    })},
    {
      id: 'ai',
      title: 'KI',
      mount(root) {
        const dispose = mountTabletAiSettings(root, {
          bridge,
          desktop: getTabletAiDesktop(),
          toast,
        });
        return () => {
          dispose();
          void tabletAgent?.refreshLocal?.({refreshModels: true});
        };
      },
    },
    {id: 'hints', title: 'Bedienhinweise', mount: mountHintSettings},
  ];
  tabletSettings = createTabletSettings({document, sections});
  settingsButton.onclick = () => {
    if (busy) return;
    stopPlacement();
    closeToolMenu();
    tabletSettings.open();
  };
  tabletLayout.apply();
  window.addEventListener('resize', () => {
    if (!document.documentElement.classList.contains('tablet-layout-editing')) tabletLayout.apply();
  });
  window.addEventListener('mini-background',()=>{stopPlacement();toolHints?.close();void flushSave();});
  window.addEventListener('mini-shared-sketch-photo', () => {
    sharedPhotoNotified = true;
    void showSharedSketchPhoto();
  });
  document.addEventListener('close', () => {
    void showPendingPcFaceSketch();
    void showSharedSketchPhoto();
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopPlacement();
      void flushSave();
    } else {
      void showPendingPcFaceSketch();
    }
  });
  window.addEventListener('mini-back',async()=>{
    if (document.documentElement.classList.contains('tablet-layout-editing')) {
      tabletLayout.stopEditing();
      return;
    }
    const dialog=document.querySelector('.gesture-dialog[open]')
      ??document.querySelector('#tablet-settings[open]')
      ??document.querySelector('#modal[open]')
      ??document.querySelector('dialog[open]');
    if (tabletAgent?.closeIn(dialog)) return;
    if(dialog){
      if (dialog.id === 'tablet-settings') {
        tabletSettings.close();
        return;
      }
      if(busy||tabletSketch?.cancelPhotoPicking(dialog))return;
      dialog.dispatchEvent(new Event('cancel',{cancelable:true}));
      if(dialog.open)dialog.close();
      return;
    }
    if (tabletSettings.isOpen()) {
      tabletSettings.close();
      return;
    }
    if(viewport.interacting()){stopPlacement();return;}
    closeToolMenu();if(busy){cancelJobs();return;}await flushSave();bridge.closeReady(autosaveError?.message||null);
  });
}
boot();
