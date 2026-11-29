import {readTabletSketchDraft, TABLET_PC_SKETCH_DRAFT_KEY} from './tablet-sketch-drafts.js';
import {attachTabletPcLive} from './tablet-pc-live.js';

export function attachTabletPcTransfer(panel, {
  bridge,confirmedText,selectedPart,contextForAssistant,openSnapshot,openPcSketch,receiveFaceSketch,onPcLiveChange,
}) {
  panel.hidden = typeof bridge.pcTransferPair !== 'function';
  if (panel.hidden) return;
  panel.innerHTML = `
    <summary>Mit PC verbinden</summary>
    <div class="tablet-cad-document">
      <label>Kopplungscode <input type="text" id="tablet-pc-code" maxlength="405" autocomplete="off" spellcheck="false"></label>
      <button type="button" id="tablet-pc-pair">Verbinden</button>
      <button type="button" id="tablet-pc-qr-scan" hidden>QR scannen</button>
      <label id="tablet-pc-remember-label" hidden><input type="checkbox" id="tablet-pc-remember" checked> Diesen PC merken</label>
      <button type="button" id="tablet-pc-refresh" disabled>PC-Stand neu lesen</button>
      <button type="button" id="tablet-pc-send" disabled>Projektkopie senden</button>
      <button type="button" id="tablet-pc-disconnect" disabled>Trennen</button>
    </div>
    <button id="tablet-pc-sketch-resume" type="button" hidden>PC-Skizzenentwurf öffnen</button>
    <p id="tablet-pc-target" class="small-note"></p>
    <p id="tablet-pc-status" role="status" class="small-note"></p>
    <div id="tablet-pc-known" class="tablet-cad-document" hidden>
      <label>Bekannter PC <select id="tablet-pc-known-select"></select></label>
      <label>PC-Adresse <input type="text" id="tablet-pc-known-host" maxlength="15" inputmode="decimal" autocomplete="off" spellcheck="false"></label>
      <button type="button" id="tablet-pc-reconnect">Wieder verbinden</button>
      <button type="button" id="tablet-pc-forget">Vom Tablet entfernen</button>
    </div>
    <details id="tablet-pc-favorites">
      <summary>PC-Favoriten</summary>
      <div class="tablet-cad-document">
        <button type="button" data-pc-favorite="0"></button>
        <button type="button" data-pc-favorite="1"></button>
      </div>
      <div class="tablet-cad-document">
        <label>Taste 1 <select data-pc-favorite-choice="0"></select></label>
        <label>Taste 2 <select data-pc-favorite-choice="1"></select></label>
      </div>
      <p id="tablet-pc-favorite-status" class="small-note" role="status"></p>
    </details>
    <details id="tablet-pc-live" hidden>
      <summary>PC-Steuerung</summary>
      <p id="tablet-pc-live-project" class="small-note"></p>
      <p id="tablet-pc-live-sketch-target" class="small-note" hidden></p>
      <button id="tablet-pc-live-sketch" type="button" hidden>Skizze für PC</button>
      <button id="tablet-pc-live-part" type="button" hidden>Gewähltes Teil zur PC-Vorschau senden</button>
      <div class="tablet-cad-document" role="group" aria-label="Ansicht am PC">
        <button type="button" data-pc-view="top">Draufsicht</button>
        <button type="button" data-pc-view="front">Vorne</button>
        <button type="button" data-pc-view="right">Rechts</button>
        <button type="button" data-pc-view="iso">Isometrisch</button>
        <button type="button" id="tablet-pc-end-isolation" hidden>Isolation beenden</button>
        <button type="button" id="tablet-pc-capture-view" hidden>Ansicht in den Skizzenblock</button>
      </div>
      <p id="tablet-pc-live-status" role="status" class="small-note"></p>
      <details id="tablet-pc-named-views" hidden>
        <summary>Eigene Blickwinkel</summary>
        <div class="tablet-cad-document">
          <label>Name <input id="tablet-pc-view-name" maxlength="60"></label>
          <button type="button" id="tablet-pc-view-save">PC-Ansicht merken</button>
          <label>Blickwinkel <select id="tablet-pc-view-list"></select></label>
          <button type="button" id="tablet-pc-view-restore">Ansicht öffnen</button>
          <button type="button" id="tablet-pc-view-remove">Entfernen</button>
        </div>
      </details>
      <p id="tablet-pc-live-dimensions" class="small-note" hidden></p>
      <p id="tablet-pc-live-measurement" class="small-note" role="status" hidden></p>
      <div id="tablet-pc-live-tree"></div>
    </details>
    <details id="tablet-pc-assistant" hidden>
      <summary>KI-Auskunft über PC</summary>
      <div class="tablet-cad-document">
        <label>Frage <input type="text" id="tablet-pc-question" maxlength="2000"></label>
        <button type="button" id="tablet-pc-review">Daten prüfen</button>
        <button type="button" id="tablet-pc-ask" disabled>An Anbieter senden</button>
        <button type="button" id="tablet-pc-cancel" disabled>Anfrage abbrechen</button>
      </div>
      <p id="tablet-pc-provider"></p>
      <pre id="tablet-pc-payload" hidden></pre>
      <p id="tablet-pc-answer" role="status"></p>
    </details>
  `;
  const control = name => panel.querySelector('#tablet-pc-'+name);
  const code = control('code'), pair = control('pair'), refresh = control('refresh'), send = control('send'),
    disconnect = control('disconnect'), target = control('target'), status = control('status');
  const assistant=control('assistant'),question=control('question'),review=control('review'),ask=control('ask'),
    cancel=control('cancel'),provider=control('provider'),payload=control('payload'),answer=control('answer');
  const known=control('known'),knownSelect=control('known-select'),knownHost=control('known-host');
  const reconnect=control('reconnect'),forget=control('forget'),remember=control('remember');
  const dialog=panel.closest('dialog');
  const hasKnown=typeof bridge.pcTransferKnown==='function';
  let session, draft, activeId, cancelledId, busy=false,pcs=[],watchTimer,readingConnection=false,recovering=false,connectionEpoch=0;
  const live=attachTabletPcLive(panel,control('live'),bridge,checked,openSnapshot,()=>scheduleWatch(0),openPcSketch,selectedPart);
  const scan=control('qr-scan'),resumeSketch=control('sketch-resume');
  resumeSketch.onclick=async()=>{
    try { await openPcSketch(null); }
    catch(error) { status.textContent=error.message; }
  };
  scan.hidden=typeof bridge.scanPcQr!=='function';
  control('remember-label').hidden=!hasKnown;
  const visible=()=>dialog.open&&panel.open&&!document.hidden;
  const watching=()=>!document.hidden&&(visible()||session?.faceSketch||recoveringFaceSketch);
  let recoveringFaceSketch=false, faceSketchErrorId;
  let pcLive, quickPairing;
  function render() {
    const nextLive = !!session?.live;
    if (pcLive !== nextLive) {
      pcLive = nextLive;
      onPcLiveChange?.(pcLive);
    }
    code.disabled = pair.disabled = scan.disabled = busy || !!session;
    if (quickPairing) {
      quickPairing.code.disabled = quickPairing.submit.disabled = quickPairing.scan.disabled = busy;
    }
    remember.disabled=busy||!!session;
    known.hidden=!pcs.length;
    knownSelect.disabled=knownHost.disabled=reconnect.disabled=forget.disabled=busy||!!session;
    refresh.disabled = send.disabled = busy || !session;
    disconnect.disabled=busy||(!session&&!recovering);
    target.textContent = session ? `Ziel „${session.target.name}“ · PC ${session.host} · Stand ${session.target.revision}` : '';
    assistant.hidden=!session?.assistant;
    question.disabled=review.disabled=busy;
    ask.disabled=busy||!draft;
    cancel.disabled=!activeId||cancelledId===activeId;
    payload.hidden=!draft;
    resumeSketch.hidden=!!session?.live||!openPcSketch||!readTabletSketchDraft(TABLET_PC_SKETCH_DRAFT_KEY);
    live.update(session,busy);
  }
  async function run(action, feedback = status) {
    if (busy) return;
    busy = true;
    connectionEpoch++;
    feedback.textContent = '';
    render();
    try { await action(); }
    catch (error) { feedback.textContent = error.message; }
    finally { busy = false;render();scheduleWatch(); }
  }
  function checked(result) {
    if (!result.ok) throw Error(result.error || 'Verbindung zum PC fehlgeschlagen.');
    return result;
  }
  async function connect(invitation, feedback = status) {
    live.forgetPartDelivery();
    feedback.textContent = 'Kopplung am PC bestätigen.';
    session = checked(await bridge.pcTransferPair(invitation,remember.checked));
    recovering=false;
    recoveringFaceSketch=false;
    code.value = '';
    status.textContent = 'PC verbunden.';
    if(hasKnown)await readKnown().catch(error=>{status.textContent=error.message;});
  }
  async function scanAndConnect(feedback = status) {
    const result=checked(await bridge.scanPcQr());
    if(result.canceled)return false;
    await connect(result.code, feedback);
    return true;
  }
  pair.onclick = () => void run(() => connect(code.value.trim()));
  scan.onclick = () => void run(async () => {
    if (!await scanAndConnect()) status.textContent = 'Kamera geschlossen. Du kannst den Kopplungscode eingeben.';
  });
  function openPairing() {
    if (!quickPairing) {
      const popup = panel.ownerDocument.createElement('dialog');
      popup.id = 'tablet-pc-pairing';
      popup.setAttribute('aria-labelledby', 'tablet-pc-pairing-title');
      popup.innerHTML = `
        <div class="tablet-pc-pairing-heading">
          <h2 id="tablet-pc-pairing-title">PC koppeln</h2>
          <button type="button" aria-label="Schließen">×</button>
        </div>
        <button type="button" class="primary" id="tablet-pc-pairing-scan">QR-Code scannen</button>
        <form>
          <label for="tablet-pc-pairing-code">Kopplungscode eingeben</label>
          <input id="tablet-pc-pairing-code" type="text" required maxlength="405" autocomplete="off" autocapitalize="none" spellcheck="false">
          <button type="submit">Verbinden</button>
        </form>
        <p role="status"></p>`;
      const scanButton = popup.querySelector('#tablet-pc-pairing-scan');
      const input = popup.querySelector('input');
      const submit = popup.querySelector('[type="submit"]');
      const feedback = popup.querySelector('[role="status"]');
      quickPairing = {dialog: popup, code: input, submit, scan: scanButton, feedback};
      scanButton.hidden = scan.hidden;
      (scanButton.hidden ? input : scanButton).autofocus = true;
      popup.querySelector('[aria-label="Schließen"]').onclick = () => popup.close();
      scanButton.onclick = () => void run(async () => {
        if (await scanAndConnect(feedback)) popup.close();
      }, feedback);
      popup.querySelector('form').onsubmit = event => {
        event.preventDefault();
        void run(async () => {
          const invitation = input.value.trim();
          if (!invitation) throw Error('Kopplungscode eingeben.');
          await connect(invitation, feedback);
          popup.close();
        }, feedback);
      };
      panel.ownerDocument.body.append(popup);
    }
    const pairing = quickPairing;
    if (pairing.dialog.open) return;
    pairing.code.value = '';
    pairing.feedback.textContent = '';
    render();
    pairing.dialog.showModal();
  }
  refresh.onclick = () => void run(async () => {
    session = checked(await bridge.pcTransferRefresh());
    status.textContent = 'Aktueller PC-Ausgangsstand gelesen.';
  });
  send.onclick = () => void run(async () => {
    const text = confirmedText();
    if (!text) throw Error('Öffne ein CAD-Projekt oder übernimm zuerst die Vorschau.');
    status.textContent = 'Projektkopie wird gesendet …';
    const {receipt} = checked(await bridge.pcTransferSend(text));
    status.textContent = receipt.kind === 'conflict'
      ? `PC-Stand geändert. Beide Stände liegen in „Tablet-Eingang/${receipt.name}“.`
      : `Kopie in „Tablet-Eingang/${receipt.name}“ angekommen.`;
  });
  disconnect.onclick = () => void run(async () => {
    live.forgetPartDelivery();
    checked(await bridge.pcTransferDisconnect());
    session = undefined;
    recovering=false;
    recoveringFaceSketch=false;
    clearDraft();
    status.textContent = 'Verbindung getrennt.';
  });
  function setKnown(values){
    const selected=knownSelect.value,host=knownHost.value;
    pcs=values;
    knownSelect.replaceChildren(...pcs.map(pc=>new Option(pc.name+' · '+pc.host+' · '+pc.id.slice(0,6),pc.id)));
    if(pcs.some(pc=>pc.id===selected))knownSelect.value=selected;
    knownHost.value=knownSelect.value===selected&&host?host:pcs.find(pc=>pc.id===knownSelect.value)?.host??'';
    render();
  }
  async function readKnown(){
    setKnown(checked(await bridge.pcTransferKnown()).pcs);
  }
  knownSelect.onchange=()=>{knownHost.value=pcs.find(pc=>pc.id===knownSelect.value)?.host??'';};
  reconnect.onclick=()=>void run(async()=>{
    await bridge.pcTransferDisconnect();
    recovering=false;
    recoveringFaceSketch=false;
    status.textContent='Bekannten PC verbinden …';
    session=checked(await bridge.pcTransferReconnect(knownSelect.value,knownHost.value.trim()));
    status.textContent='PC verbunden.';
    await readKnown();
  });
  forget.onclick=()=>void run(async()=>{
    const result=checked(await bridge.pcTransferForget(knownSelect.value));
    if(recovering)await bridge.pcTransferDisconnect();
    recovering=false;
    setKnown(result.pcs);
    status.textContent='PC vom Tablet entfernt.';
  });
  function scheduleWatch(delay=session?.faceSketch ? 400 : 1200){
    clearTimeout(watchTimer);
    if(hasKnown&&watching()&&!busy&&!readingConnection&&(session||recovering))
      watchTimer=setTimeout(watchConnection,delay);
  }
  async function watchConnection(){
    readingConnection=true;
    const started=connectionEpoch;
    try{
      const result=checked(await bridge.pcTransferConnection());
      if(!watching()||started!==connectionEpoch)return;
      if(result.connected){
        if(!session)status.textContent='PC wieder verbunden. Aktueller Stand gelesen.';
        const {faceSketchDelivery,...connection}=result;
        session=connection;
        recovering=false;
        recoveringFaceSketch=false;
        if(faceSketchDelivery&&receiveFaceSketch) {
          try {
            await receiveFaceSketch(faceSketchDelivery);
            if(started===connectionEpoch)checked(await bridge.pcTransferConfirmFaceSketch(faceSketchDelivery.id));
            faceSketchErrorId=undefined;
          } catch(error) {
            if(faceSketchErrorId!==faceSketchDelivery.id)status.textContent=error.message;
            faceSketchErrorId=faceSketchDelivery.id;
          }
        }
      }else{
        if(session)clearDraft();
        recoveringFaceSketch=result.reconnecting&&(!!session?.faceSketch||recoveringFaceSketch);
        session=undefined;
        recovering=result.reconnecting;
        status.textContent=result.error||(recovering?'Verbindung wird wiederhergestellt …':'Verbindung getrennt.');
      }
      render();
    }catch(error){
      if(started===connectionEpoch&&watching()){
        recovering=!!session?.rememberedId;
        recoveringFaceSketch=recovering&&!!session?.faceSketch;
        session=undefined;
        clearDraft();
        status.textContent=error.message;
        render();
      }
    }finally{readingConnection=false;scheduleWatch();}
  }
  function sync(){
    if(hasKnown&&visible()&&!pcs.length)void readKnown().catch(error=>{status.textContent=error.message;});
    scheduleWatch(0);
  }
  panel.addEventListener('toggle',sync);
  document.addEventListener('visibilitychange',sync);
  window.addEventListener('online',()=>scheduleWatch(0));
  window.addEventListener('offline',()=>scheduleWatch(0));
  new MutationObserver(sync).observe(dialog,{attributes:true,attributeFilter:['open']});
  function clearDraft() {
    draft=undefined;
    provider.textContent=payload.textContent=answer.textContent='';
  }
  question.oninput=()=>{clearDraft();render();};
  review.onclick=()=>void run(async()=>{
    clearDraft();
    if(!question.value.trim())throw Error('Eine Frage eingeben.');
    const {provider:info}=checked(await bridge.pcTransferProvider());
    const context=await contextForAssistant();
    draft={profile:info.profile,question:question.value.trim(),context};
    provider.textContent=info.provider+' · '+info.model;
    payload.textContent=JSON.stringify({frage:draft.question,cadKontext:draft.context},null,2);
  });
  ask.onclick=()=>void run(async()=>{
    const id=globalThis.crypto.randomUUID();
    const current=await contextForAssistant();
    if(JSON.stringify(current)!==JSON.stringify(draft?.context)) {
      clearDraft();
      throw Error('Auswahl oder Modell geändert. Daten erneut prüfen.');
    }
    activeId=id;
    answer.textContent='Anfrage läuft …';
    render();
    try {
      const result=await bridge.pcTransferAsk(id,draft);
      if(cancelledId!==id)answer.textContent=checked(result).answer;
    } catch(error) {
      if(cancelledId!==id){answer.textContent='';throw error;}
    } finally {
      activeId=undefined;
      if(cancelledId===id)answer.textContent='KI-Anfrage abgebrochen.';
    }
  });
  cancel.onclick=()=>{
    if(!activeId)return;
    cancelledId=activeId;
    answer.textContent='KI-Anfrage wird abgebrochen …';
    render();
    void bridge.pcTransferCancel(cancelledId).then(checked).catch(error=>{answer.textContent=error.message;});
  };
  render();
  return {refreshSelection:live.refreshSelection, openPairing};
}
