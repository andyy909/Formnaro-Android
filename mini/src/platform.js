import {MAX_STEP_IMPORT_BYTES} from '../../src/cad-step-io.js';
import {decodeProject} from './model.js';
export const android=typeof window.FormnaroNative?.postMessage==='function';
const pending=new Map();let serial=0;
if(android){
  document.documentElement.classList.add('android');
  window.FormnaroNative.onmessage=event=>{const {id,result}=JSON.parse(event.data),item=pending.get(id);if(item){pending.delete(id);item.resolve(result);}};
}
function call(action,args={}){return new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});try{window.FormnaroNative.postMessage(JSON.stringify({id,action,args}));}catch(e){pending.delete(id);reject(e);}});}
export function toBase64(buffer){const bytes=new Uint8Array(buffer);let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(binary);}
export function fromBase64(text){return Uint8Array.from(atob(text),c=>c.charCodeAt(0)).buffer;}
function checked(text){decodeProject(text);return text;}
// Use the same private, chunked staging area as STEP imports and CAD packages.
async function saveBinaryExport(name, format, bytes) {
  if (!['3dm', 'glb', 'fnpack'].includes(format)) throw Error('Unbekanntes Exportformat.');
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw Error('Keine Exportdaten vorhanden.');
  if (bytes.length > 64 * 1024 * 1024) throw Error('Exportdatei ist größer als 64 MiB.');
  const {ok, sourceId, error} = await bridge.fnpackBegin();
  if (!ok || !sourceId) throw Error(error || 'Export konnte nicht vorbereitet werden.');
  try {
    const chunk = 256 * 1024;
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      const result = await bridge.fnpackAppend(sourceId, offset, bytes.subarray(offset, offset + chunk));
      if (!result.ok) throw Error(result.error || 'Exportdatei konnte nicht vorbereitet werden.');
    }
    return await (format === 'fnpack'
      ? bridge.saveCadFnpack(name, sourceId)
      : call('saveBinaryExport', {name, format, sourceId}));
  } finally {
    await bridge.fnpackRelease(sourceId);
  }
}
async function openGeometry(action) {
  const result = await call(action);
  if (result.ok && result.format === 'step' && result.sourceId) {
    const {sourceId, size} = result;
    try {
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_STEP_IMPORT_BYTES)
        throw Error('Ungültige STEP-Dateigröße.');
      const bytes = new Uint8Array(size);
      for (let offset = 0; offset < size;) {
        const length = Math.min(256 * 1024, size - offset);
        const chunk = await call('fnpackRead',{sourceId,offset,size:length});
        if (!chunk.ok) throw Error(chunk.error || 'STEP-Datei konnte nicht gelesen werden.');
        const part = new Uint8Array(fromBase64(chunk.base64));
        if (part.length !== length) throw Error('STEP-Datei ist unvollständig.');
        bytes.set(part, offset);
        offset += length;
      }
      return {ok:true,format:'step',name:result.name,buffer:bytes.buffer};
    } finally {
      await call('fnpackRelease',{sourceId});
    }
  }
  if (result.ok && (result.format === 'stl' || result.format === 'step')) {
    result.buffer = fromBase64(result.base64);
    if (result.format === 'step') delete result.base64;
  }
  return result;
}
async function readSketchPhoto(action) {
  const result = await call(action);
  if (!result.ok || result.empty) return result;
  const {base64, mime, width, height, metricWidthMm, metricHeightMm, markerCamRemote, markerCamAutoOpen} = result;
  if (result.markerCamGroup) {
    return {ok: true, markerCamGroup: result.markerCamGroup.map(({webp, ...geometry}) => ({
      ...geometry, blob: webp == null ? undefined : new Blob([fromBase64(webp)], {type:'image/webp'}),
    }))};
  }
  if (result.markerCamPart && !base64) return {ok: true, markerCamPart: result.markerCamPart};
  if (!base64 || !['image/png', 'image/jpeg'].includes(mime)
      || ![width, height].every(size => Number.isInteger(size) && size > 0 && size <= 1600)) {
    throw Error('Ungültige Fotovorlage.');
  }
  return {ok: true, width, height, metricWidthMm, metricHeightMm, markerCamRemote: markerCamRemote === true,
    markerCamPart: result.markerCamPart, markerCamAutoOpen: markerCamAutoOpen === true,
    blob: new Blob([fromBase64(base64)], {type: mime})};
}
export const bridge=android?{
  android:true,
  drawingDisplayScale:()=>call('drawingDisplayScale'),
  showAppInfo:()=>call('appInfo'),
  setAppearance:dark=>call('appearance',{dark}),
  restore:()=>call('restore'),
  finishStartup:()=>call('startupReady'),
  autosave:text=>call('autosave',{text:checked(text)}),
  settings:value=>call('settings',value),
  saveProject:(name,text)=>call('saveProject',{name,text:checked(text)}),
  openProject:()=>call('openProject'),
  openCadProject:()=>call('openCadProject'),
  saveCadProject:(name,text)=>call('saveCadProject',{name,text}),
  fnpackBegin:()=>call('fnpackBegin'),
  fnpackRead:async(sourceId,offset,size)=>{
    const result=await call('fnpackRead',{sourceId,offset,size});
    if(!result.ok)throw Error(result.error);
    return new Uint8Array(fromBase64(result.base64));
  },
  fnpackAppend:(sourceId,offset,bytes)=>call('fnpackAppend',{sourceId,offset,base64:toBase64(bytes)}),
  fnpackRelease:sourceId=>call('fnpackRelease',{sourceId}),
  saveCadFnpack:(name,sourceId)=>call('saveCadFnpack',{name,sourceId}),
  saveBinaryExport,
  pcTransferPair:(code,remember)=>call('pcTransferPair',{code,remember}),
  pcTransferKnown:()=>call('pcTransferKnown'),
  pcTransferReconnect:(id,host)=>call('pcTransferReconnect',{id,host}),
  pcTransferConnection:()=>call('pcTransferConnection'),
  pcTransferConfirmFaceSketch:id=>call('pcTransferConfirmFaceSketch',{id}),
  pcTransferReturnFaceSketch:request=>call('pcTransferReturnFaceSketch',request),
  pcTransferForget:id=>call('pcTransferForget',{id}),
  scanPcQr:()=>call('scanPcQr'),
  pcTransferRefresh:()=>call('pcTransferRefresh'),
  pcTransferLive:()=>call('pcTransferLive'),
  pcTransferSketch:request=>call('pcTransferSketch',request),
  pcTransferPart:request=>call('pcTransferPart',request),
  pcTransferLiveAction:command=>call('pcTransferLiveAction',{command}),
  pcTransferSendNote:value=>call('pcTransferSendNote',value),
  pcFavoritesRead:()=>call('pcFavoritesRead'),
  pcFavoritesWrite:favorites=>call('pcFavoritesWrite',{favorites}),
  pcTransferSend:text=>call('pcTransferSend',{text}),
  pcTransferDisconnect:()=>call('pcTransferDisconnect'),
  pcTransferProvider:()=>call('pcTransferProvider'),
  pcTransferAgent:command=>call('pcTransferAgent',command ? {command} : {}),
  pcTransferAsk:(id,input)=>call('pcTransferAsk',{id,input}),
  pcTransferCancel:id=>call('pcTransferCancel',{id}),
  cadRecovery:()=>call('cadRecovery'),
  cadCheckpoint:value=>call('cadCheckpoint',value),
  cadCheckpointFnpack:value=>call('cadCheckpointFnpack',value),
  sketchbookRead:()=>call('sketchbookRead'),
  sketchbookWrite:text=>call('sketchbookWrite',{text}),
  sketchPenSurface:(bounds,mode)=>call('sketchPenSurface',{bounds,mode}),
  sPenSetup:firstStart=>call('sPenSetup',{firstStart}),
  openTabletSketch:()=>call('openTabletSketch'),
  openSketchPhoto:()=>readSketchPhoto('openSketchPhoto'),
  launchCutout:()=>call('launchCutout'),
  markerCamTools:()=>call('markerCamTools'),
  takeSharedSketchPhoto:()=>readSketchPhoto('takeSharedSketchPhoto'),
  saveTabletSketch:text=>call('saveTabletSketch',{text}),
  openImport:()=>openGeometry('openImport'),
  openCadStep:()=>openGeometry('openCadStep'),
  saveCadStep:(name,buffer)=>call('saveCadStep',{name,base64:toBase64(buffer)}),
  saveCadDrawing:(name,text)=>call('saveCadDrawing',{name,text}),
  saveExport:(name,buffer)=>call('saveExport',{name,base64:toBase64(buffer)}),
  libraryList:()=>call('libraryList'),
  librarySave:value=>call('librarySave',{...value,text:checked(value.text)}),
  libraryLoad:id=>call('libraryLoad',{id}),
  libraryThumbnail:id=>call('libraryThumbnail',{id}),
  libraryUpdate:value=>call('libraryUpdate',value),
  recentList:()=>call('recentList'),
  recentOpen:id=>call('recentOpen',{id}),
  exampleOpen:id=>call('exampleOpen',{id}),
  recentImage:(id,image)=>call('recentImage',{id,image}),
  recentRemove:id=>call('recentRemove',{id}),
  aiStatus:()=>call('aiStatus'),
  aiKeyPrompt:provider=>call('aiKeyPrompt',{provider}),
  aiKeyClear:provider=>call('aiKeyClear',{provider}),
  aiRequest:request=>call('aiRequest',request),
  aiCancel:requestId=>call('aiCancel',{requestId}),
  aiChatGptLogin:options=>call('aiChatGptLogin',options),
  aiChatGptCancel:()=>call('aiChatGptCancel'),
  aiChatGptLogout:()=>call('aiChatGptLogout'),
  onClose:()=>{},closeReady:error=>call('close',{error}),
}:window.miniBridge;
