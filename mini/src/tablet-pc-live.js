import {readTabletSketchDraft, TABLET_PC_SKETCH_DRAFT_KEY} from './tablet-sketch-drafts.js';
import {createTabletCadTree} from './tablet-cad-tree.js';
import {createTabletPartOffer} from './tablet-pc-part.js';

export function attachTabletPcLive(panel, live, bridge, checked, openSnapshot, checkConnection, openPcSketch, sourcePart) {
  const dialog=panel.closest('dialog'), document=panel.ownerDocument;
  const title=live.querySelector('#tablet-pc-live-project');

  const sketchButton=live.querySelector('#tablet-pc-live-sketch');
  const sketchTarget=live.querySelector('#tablet-pc-live-sketch-target');
  const partButton=live.querySelector('#tablet-pc-live-part');
  sketchButton.onclick=async()=>{
    try { await openPcSketch(state?.sketchTarget??null); }
    catch(error) { status.textContent=error.message; }
  };
  const status=live.querySelector('#tablet-pc-live-status');
  const host=live.querySelector('#tablet-pc-live-tree');
  const dimensions=live.querySelector('#tablet-pc-live-dimensions');
  const measurement=live.querySelector('#tablet-pc-live-measurement');
  const millimetres=new Intl.NumberFormat('de-DE',{maximumFractionDigits:3});
  const measurementLabels={bore:'Bohrungsdurchmesser',cylinder:'Zylinderdurchmesser','face-distance':'Kleinster Flächenabstand'};
  const views=[...live.querySelectorAll('[data-pc-view]')];
  const endIsolation=live.querySelector('#tablet-pc-end-isolation');
  const capture=live.querySelector('#tablet-pc-capture-view');
  const named=live.querySelector('#tablet-pc-named-views');
  const viewName=live.querySelector('#tablet-pc-view-name');
  const viewList=live.querySelector('#tablet-pc-view-list');
  const saveView=live.querySelector('#tablet-pc-view-save');
  const restoreView=live.querySelector('#tablet-pc-view-restore');
  const removeView=live.querySelector('#tablet-pc-view-remove');
  const favoritesPanel=panel.querySelector('#tablet-pc-favorites');
  const favoriteButtons=[...panel.querySelectorAll('[data-pc-favorite]')];
  const favoriteChoices=[...panel.querySelectorAll('[data-pc-favorite-choice]')];
  const favoriteStatus=panel.querySelector('#tablet-pc-favorite-status');
  const favoriteActions=new Map([
    ...views.map(button=>[button.dataset.pcView,{action:'view',label:button.textContent}]),
    ['isolate',{action:'isolate',label:'Auswahl isolieren'}],
    ['spotlight',{action:'spotlight',label:'Auswahl am PC zeigen'}],
  ]);
  let favorites=['top','spotlight'];
  let savingFavorites=true,favoriteError='';
  const tree=createTabletCadTree(host,{label:'PC-Teile',onSelect:id=>void command({action:'select',value:id}),actionsFor});
  let session, transferBusy, reading=false, acting=false, timer, state, signature, generation=0;
  let partRetry;
  const showing=()=>!live.hidden&&(live.open||favoritesPanel.open)&&panel.open&&dialog.open&&!document.hidden;
  const selectedPart=()=>{
    const parts=state?.parts.filter(part=>part.selected&&part.visible);
    return parts?.length===1?parts[0]:null;
  };
  const pcIdentity=()=>session?.rememberedId||session?.host;
  const retryFor=selection=>{
    if(!partRetry||partRetry.pc!==pcIdentity()||!selection)return null;
    const {offer}=partRetry;
    return offer.opening===state?.project?.opening&&offer.sourceId===selection.sourceId&&
      offer.sourceRevision===selection.sourceRevision?offer:null;
  };

  function controls() {
    const canSketch = !!openPcSketch && (!!state?.canReceiveSketch || !!readTabletSketchDraft(TABLET_PC_SKETCH_DRAFT_KEY));
    sketchButton.hidden = sketchTarget.hidden = !canSketch;
    sketchTarget.textContent = state?.sketchTarget ? 'PC-Ziel: '+state.sketchTarget.name : 'Fläche oder Arbeitsebene am PC wählen.';
    sketchButton.disabled = acting||transferBusy;
    const source=sourcePart?.(), retry=retryFor(source);
    partButton.hidden = (!state?.partTarget&&!retry) || typeof bridge.pcTransferPart !== 'function';
    partButton.disabled = acting || transferBusy || !source;
    partButton.textContent = retry?'Teilübergabe erneut prüfen':'Gewähltes Teil zur PC-Vorschau senden';

    for(const button of views)button.disabled=!state?.project||acting||transferBusy;
    endIsolation.hidden=!state?.isolationIds?.length;
    endIsolation.disabled=acting||transferBusy;
    capture.hidden=!state?.canCaptureView||!openSnapshot;
    capture.disabled=acting||transferBusy;
    named.hidden=!state?.namedViews;
    saveView.disabled=acting||transferBusy||!viewName.value.trim();
    restoreView.disabled=removeView.disabled=acting||transferBusy||!viewList.value;
    const part=selectedPart();
    favoriteButtons.forEach((button,index)=>{
      const {action,label}=favoriteActions.get(favorites[index]);
      if(button.textContent!==label)button.textContent=label;
      const choice=favoriteChoices[index];
      choice.value=favorites[index];
      choice.disabled=savingFavorites;
      const applicable=action==='view'||(action==='spotlight'?state?.spotlight&&part:state?.displayActions&&part?.canIsolate);
      button.disabled=savingFavorites||!state?.project||acting||transferBusy||!applicable;
    });
    const message=favoriteError||(state?'':'PC-Steuerung getrennt.');
    if(favoriteStatus.textContent!==message)favoriteStatus.textContent=message;
  }

  function actionsFor(node) {
    if(!node.displayActions)return null;
    const actions=document.createElement('span');
    actions.className='tablet-pc-part-actions';
    function add(text,action,enabled,hidden) {
      const button=document.createElement('button');
      button.type='button';
      button.textContent=text;
      button.dataset.treeAction=action;
      button.setAttribute('aria-label',`${node.name} ${text.toLowerCase()}`);
      button.disabled=!enabled;
      button.onclick=()=>void command({action,value:node.id,...(hidden===undefined?{}:{hidden})});
      actions.append(button);
    }
    if(node.kind==='folder'){
      add(node.hidden?'Ordner einblenden':'Ordner ausblenden','folder-visibility',true,!node.hidden);
    }else{
      add(node.ownHidden?'Einblenden':'Ausblenden','visibility',node.canSetVisibility,!node.ownHidden);
      add('Isolieren','isolate',node.canIsolate&&!node.soleIsolated);
      if(node.spotlight)add('Am PC zeigen','spotlight',node.selectable);
    }
    return actions;
  }

  function visibilityNote(part,isolated) {
    if(part.hidden)return 'Ausgeblendet';
    if(part.inheritedHidden)return 'Durch Ordner oder Layer ausgeblendet';
    if(part.suppressed)return 'Unterdrückt';
    if(part.loaded===false)return 'Am PC nicht geladen';
    if(isolated)return 'Isoliert';
    if(part.canIsolate&&!part.visible)return 'Durch Isolation ausgeblendet';
  }

  function display(next) {
    const key=JSON.stringify(next);
    if(key===signature)return;
    signature=key;
    state=next;
    if(partRetry&&partRetry.offer.opening!==next.project?.opening)partRetry=undefined;
    title.textContent=next.project ? `PC ${session.host} · ${next.project.name}` :
      `PC ${session.host} · Kein CAD-Projekt geöffnet`;
    host.hidden=!next.project;
    if(next.namedViews){
      const current=viewList.value;
      viewList.replaceChildren(...next.namedViews.map(({id,name})=>new Option(name,id)));
      if(next.namedViews.some(({id})=>id===current))viewList.value=current;
    }
    dimensions.hidden=!next.dimensions;
    dimensions.textContent=next.dimensions?
      `${next.dimensions.name} · ${next.dimensions.size.map((value,index)=>
        `${'XYZ'[index]} ${millimetres.format(value)} mm`).join(' · ')}`:'';
    const result=next.measurement,label=measurementLabels[result?.kind];
    measurement.hidden=!label;
    measurement.textContent=label?
      `${label} · ${millimetres.format(result.value)} mm · ${result.names.join(' ↔ ')}`:'';
    if(label&&Number.isFinite(result.thickness))
      measurement.textContent+=` · Wandstärke am Klickpunkt ${millimetres.format(result.thickness)} mm`;
    const totals=new Map(), occurrences=new Map();
    for(const {name} of next.parts)totals.set(name,(totals.get(name)??0)+1);
    const nodes=next.parts.map(part=>{
      const {id,name,folderId,visible}=part;
      const index=(occurrences.get(name)??0)+1;
      occurrences.set(name,index);
      const isolated=next.isolationIds?.includes(id);
      return {id,name:totals.get(name)>1?`${name} (${index})`:name,folderId,selectable:visible,hidden:!visible,
        visibilityNote:visibilityNote(part,isolated),displayActions:next.displayActions,ownHidden:part.hidden,
        canSetVisibility:part.canSetVisibility,canIsolate:part.canIsolate,spotlight:next.spotlight,
        soleIsolated:isolated&&next.isolationIds.length===1};
    });
    const folders=next.folders.map(folder=>({...folder,displayActions:next.folderActions}));
    tree.render({nodes,folders,selectedIds:next.parts.filter(part=>part.selected).map(part=>part.id)});
  }

  function pause() {
    clearTimeout(timer);
    generation++;
    state=signature=undefined;
    title.textContent=status.textContent='';
    dimensions.hidden=true;
    measurement.hidden=true;
    host.hidden=true;
    controls();
  }

  function schedule(delay=0) {
    clearTimeout(timer);
    if(showing()&&!transferBusy&&!reading&&!acting)timer=setTimeout(poll,delay);
  }

  async function poll() {
    if(!showing()||transferBusy||reading||acting)return;
    reading=true;
    const started=generation;
    try {
      const {state:next}=checked(await bridge.pcTransferLive());
      if(started===generation&&showing()&&!acting){
        if(!state)status.textContent='';
        display(next);
      }
    } catch(error) {
      if(started===generation&&showing()&&!acting){
        state=signature=undefined;
        host.hidden=true;
        dimensions.hidden=true;
        measurement.hidden=true;
        title.textContent=`PC ${session.host} · Verbindung prüfen`;
        status.textContent=error.message;
        checkConnection();
      }
    } finally {
      reading=false;
      controls();
      schedule(1000);
    }
  }

  async function command(request,label) {
    if(!showing()||transferBusy||!state?.project||acting)return;
    clearTimeout(timer);
    acting=true;
    controls();
    const started=generation;
    try {
      const result=checked(await bridge.pcTransferLiveAction({opening:state.project.opening,...request}));
      if(started===generation&&showing()){
        if(request.action==='capture-view')await openSnapshot(result.snapshot);
        status.textContent=label?`${label} am PC gewählt.`:'';
      }
    } catch(error) {
      if(started===generation&&showing()){status.textContent=error.message;checkConnection();}
    } finally {
      acting=false;
      controls();
      schedule();
    }
  }

  partButton.onclick=async()=>{
    if(!showing()||transferBusy||acting||!state?.project)return;
    const selection=sourcePart?.();
    const retry=retryFor(selection);
    if(!selection||(!retry&&!state.partTarget))return;
    clearTimeout(timer);
    acting=true;
    controls();
    const started=generation;
    try {
      const offer=retry??{
        opening:state.project.opening,revision:state.partTarget.revision,
        deliveryId:crypto.randomUUID(),...createTabletPartOffer(selection),
      };
      const delivery={pc:pcIdentity(),offer};
      partRetry=delivery;
      const response=await bridge.pcTransferPart(offer);
      if(partRetry===delivery&&(response.ok||response.declined)&&response.status!=='building')partRetry=undefined;
      const result=checked(response);
      if(started===generation&&showing())status.textContent=({
        applied:'Teil wurde am PC übernommen.',
        preview:'Teil in der PC-Vorschau. Bitte am PC prüfen.',
        building:'Der PC berechnet die Teilevorschau.',
        discarded:'Die Teilevorschau wurde am PC verworfen.',
      })[result.status]??'Der PC hat die Teileübergabe quittiert.';
    } catch(error) {
      if(started===generation&&showing()){status.textContent=error.message;checkConnection();}
    } finally {
      acting=false;
      controls();
      schedule();
    }
  };

  function sync() {
    if(showing())schedule();
    else pause();
  }
  for(const button of views)button.onclick=()=>void command({action:'view',value:button.dataset.pcView},button.textContent);
  favoriteChoices.forEach((choice,index)=>{
    choice.replaceChildren(...Array.from(favoriteActions,([key,{label}])=>new Option(label,key)));
    choice.onchange=async()=>{
      if(savingFavorites)return;
      const value=choice.value;
      const next=[...favorites];
      const other=1-index;
      if(value===next[other])next[other]=next[index];
      next[index]=value;
      savingFavorites=true;
      favoriteError='';
      controls();
      try{checked(await bridge.pcFavoritesWrite(next));favorites=next;}
      catch(error){favoriteError=error.message;}
      finally{savingFavorites=false;controls();}
    };
    favoriteButtons[index].onclick=()=>{
      const key=favorites[index],{action}=favoriteActions.get(key);
      const value=action==='view'?key:selectedPart()?.id;
      if(value)void command({action,value});
    };
  });
  endIsolation.onclick=()=>void command({action:'end-isolation'});
  capture.onclick=()=>void command({action:'capture-view'});
  viewName.oninput=viewList.onchange=controls;
  saveView.onclick=()=>void command({action:'view-save',value:viewName.value.trim()});
  restoreView.onclick=()=>void command({action:'view-restore',value:viewList.value});
  removeView.onclick=()=>void command({action:'view-remove',value:viewList.value});
  live.addEventListener('toggle',sync);
  favoritesPanel.addEventListener('toggle',sync);
  panel.addEventListener('toggle',sync);
  document.addEventListener('visibilitychange',sync);
  new MutationObserver(sync).observe(dialog,{attributes:true,attributeFilter:['open']});
  controls();
  void (async()=>{
    try{
      const saved=checked(await bridge.pcFavoritesRead()).favorites;
      if(!Array.isArray(saved)||saved.length!==2||new Set(saved).size!==2||!saved.every(key=>favoriteActions.has(key)))
        throw Error('Die gespeicherten PC-Favoriten konnten nicht gelesen werden.');
      favorites=saved;
    }
    catch(error){favoriteError=error.message;}
    finally{savingFavorites=false;controls();}
  })();
  return {
    refreshSelection:controls,
    forgetPartDelivery(){partRetry=undefined;},
    update(next,busy) {
      if(session?.host!==next?.host||!!session?.live!==!!next?.live)pause();
      session=next;
      transferBusy=busy;
      live.hidden=!session?.live;
      controls();
      schedule();
    },
  };
}
