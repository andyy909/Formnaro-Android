export function createOwnShapes({bridge,busy,stop,drag,place,endDrag,android}){
  const $=id=>document.getElementById(id);let entries=[],page=0,token=0,request=0,dirty=true;
  const tabs=[
    ...(android?[{id:'cad-shapes',hint:'Form auf die Arbeitsfläche ziehen oder antippen und platzieren.',badge:'CAD'}]:[]),
    {id:'basic-shapes',hint:android?'Form auf die Arbeitsfläche ziehen oder antippen und platzieren.':'Form herausziehen und ablegen.',badge:'NETZ'},
    {id:'own-shapes',hint:android?'Form antippen, dann auf der Arbeitsfläche platzieren.':'Eigene Form herausziehen und ablegen.'},
  ];
  const active=()=>!$('own-shapes-panel').hidden;
  function invalidate(){dirty=true;if(active())void load();}
  async function load(){
    const current=++request;$('own-shapes-status').textContent='Eigene Formen werden geladen …';
    try{const result=await bridge.libraryList();if(current!==request)return;if(!result.ok)throw Error(result.error);entries=result.entries;dirty=false;$('own-shapes-status').textContent=result.skipped?`${result.skipped} beschädigte Einträge übersprungen.`:'';render();}
    catch(e){if(current===request)$('own-shapes-status').textContent=e.message;}
  }
  function render(){
    const revision=++token,term=$('own-shapes-search').value.trim().toLocaleLowerCase(),filtered=entries.filter(e=>(!$('own-shapes-favorites').checked||e.favorite)&&(e.name+' '+e.folder).toLocaleLowerCase().includes(term)).sort((a,b)=>Number(b.favorite)-Number(a.favorite)||a.folder.localeCompare(b.folder,'de')||a.name.localeCompare(b.name,'de'));
    page=Math.max(0,Math.min(page,Math.ceil(filtered.length/12)-1));const grid=$('own-shapes-grid');grid.replaceChildren();
    if(!filtered.length){const p=document.createElement('p');p.className='subtle';p.textContent=entries.length?'Keine passenden eigenen Formen.':'Noch keine eigenen Formen. Teile markieren und oben in der Bibliothek mit „Neu speichern“ ablegen.';grid.append(p);}
    for(const entry of filtered.slice(page*12,page*12+12)){
      const button=document.createElement('button'),image=document.createElement('img'),label=document.createElement('span');button.className='shape own-shape';button.dataset.libraryShape=entry.id;button.draggable=true;button.title=entry.name+(entry.folder?' · '+entry.folder:'')+' · Auf Arbeitsfläche oder Teil ziehen';button.setAttribute('aria-label',entry.name+' auf Arbeitsfläche oder Teil ablegen');image.alt='';image.width=256;image.height=192;image.draggable=false;label.textContent=(entry.favorite?'★ ':'')+entry.name;button.append(image,label);button.ondragstart=event=>drag(event,entry.id);button.ondragend=endDrag;button.onclick=()=>{if(!busy())place(entry.id);};grid.append(button);
      bridge.libraryThumbnail(entry.id).then(result=>{if(revision===token&&result.ok)image.src=result.image;}).catch(()=>{});
    }
    $('own-shapes-page').textContent=filtered.length?`${page+1} / ${Math.ceil(filtered.length/12)}`:'0';$('own-shapes-prev').disabled=!page;$('own-shapes-next').disabled=(page+1)*12>=filtered.length;
  }
  function choose(tab){
    if(busy())return false;
    stop();
    for(const item of tabs){
      const selected=item===tab,button=$(item.id+'-tab');
      $(item.id+'-panel').hidden=!selected;
      button.setAttribute('aria-selected',String(selected));
      button.tabIndex=selected?0:-1;
    }
    if(active()){
      if(dirty)void load();else render();
    }
    document.querySelector('.left>.subtle').textContent=tab.hint;
    if(android){
      const badge=document.querySelector('.left .section-heading .badge');
      badge.hidden=!tab.badge;
      badge.textContent=tab.badge??'';
    }
    return true;
  }
  tabs.forEach((tab,index)=>{
    const button=$(tab.id+'-tab');
    button.onclick=()=>choose(tab);
    button.onkeydown=event=>{
      const next={ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1}[event.key];
      if(next===undefined)return;
      event.preventDefault();event.stopPropagation();
      if(choose(tabs[next]))$(tabs[next].id+'-tab').focus();
    };
  });
  if(android)choose(tabs[0]);
  $('own-shapes-search').oninput=()=>{page=0;render();};$('own-shapes-favorites').onchange=()=>{page=0;render();};
  $('own-shapes-prev').onclick=()=>{page--;render();};$('own-shapes-next').onclick=()=>{page++;render();};$('own-shapes-refresh').onclick=()=>{if(!busy())void load();};$('own-shapes-manage').onclick=()=>$('library-open').click();
  return {invalidate};
}
