<script>
  import {onMount} from 'svelte';
  import Control from './Control.svelte';
  import Icon from './Icon.svelte';
  import Comparison from './Comparison.svelte';
  import SnapshotManager from './SnapshotManager.svelte';
  import {mergeLibraries,serializeWorkspace,parseWorkspace} from './library.js';
  import {DEFAULT_ZOOM,normalizeZoom,effectVisual} from './appearance.js';
  import {captureAudition,sameAuditionControls,auditionMatches,planAudition,applyAuditionPlan,restoreAuditionPlan} from './audition.js';
  import {defaultFilters,normalizeWorkspace,matchesSearch,searchSnapshots,bindingFor,bindingId,resolveBinding,bindingWatchKeys} from './workflows.js';
  import {Device,native} from './transport.js';
  import {spec,catalog,modules,groups,byKey,fresh,effectName,effectControls,effectTypeControl,groupControls,allowedValue,demoState,emptyLibrary,validateLibrary,TAG,deviceModels,deviceModel} from './model.js';
  const LIBRARY_KEY='repmek.library.v2',LEGACY_LIBRARY_KEY='repmek.library.v1';
  const GRAPHIC_EQ=97;
  const APP_VERSION=__APP_VERSION__;
  const device=new Device();
  let demo=$state(true),state=$state(demoState()),clock=$state(Date.now());
  let zoom=$state(DEFAULT_ZOOM);
  let view=$state('editor'),group=$state('AMP'),fxSearch=$state(''),fxNamed=$state(false),ampOpen=$state(false),deviceText=$state(true);
  let filters=$state(defaultFilters()),savedSearches=$state([]),savedSearchName=$state(''),selectedSearch=$state('');
  let pins=$state([]),workspaceReady=$state(false),compareOpen=$state(false),compareA=$state(''),compareB=$state('');
  let redoHistory=$state([]),historyBusy=$state(false),historyEpoch=0;
  let audition=$state(null),auditionBusy=$state(false),auditionRecovery=$state(null),contextEpoch=0;
  let bank=$state(1),requestedBank=$state(null),requestedSlot=$state(null),slotName=$state(''),name=$state(''),selectedSnapshot=$state(null);
  let library=$state(emptyLibrary()),history=$state([]),pending=$state({}),notice=$state(''),error=$state(''),busy=$state(false),loading=$state(false);
  let available=$state({inputs:[],outputs:[]});
  let config=$state({input:'',output:'',channel:1,product:0}),model=$state(deviceModels[0].id);
  let confirmRecall=$state(null),confirmApply=$state(null),confirmDelete=$state(null),includeOutput=$state(false),applyOutput=$state(false);
  let pedal=$state(0),pedalCC=$state(11),lastTap=0,bpm=$state(null),snapshotPolling=false,watchSignature='';
  // Text the PROFILER returned for a value, keyed by parameter, value and effect type.
  let renderCache=$state({});const renderAsked=new Map();
  let online=$derived(!demo&&state.connected&&clock-state.last_rx<7000);
  let canControl=$derived(demo||online);
  let profiler=$derived(deviceModel(model));
  let maxBanks=$derived(profiler.banks),unit=$derived(profiler.unit);
  let title=$derived(demo?'Demo mode':online?'PROFILER connected':state.connected?'Waiting for PROFILER':'Disconnected');
  let selectedModule=$derived(modules.find(m=>m.id===group));
  let moduleType=$derived(selectedModule?value(`n:${selectedModule.base}`):undefined);
  let controls=$derived(selectedModule?[effectTypeControl(group),...(moduleType===undefined?[]:effectControls(group,moduleType))]:[...groupControls(group),...(group==='AMP'?groupControls('EQ'):[])]);
  let sectionTitle=$derived(selectedModule?effectName(moduleType):({AMP:value(TAG.amp)||'Amplifier',CAB:value(TAG.cabinet)||'Cabinet'})[group]??groups.find(g=>g.id===group)?.label??group);
  const ampFront=['Generic Gain','Definition','Clarity','Power Sagging','Amp Volume'];
  const order=p=>[p.id==='__type'?0:p.general?1:p.named?2:3,p.general?0:-(p.score??0),p.number??0];
  let frontControls=$derived(group==='AMP'?ampFront.map(label=>controls.find(p=>p.label===label&&p.group==='AMP')).filter(Boolean):!selectedModule?controls:controls.filter(p=>p.id==='__type'||((!fxNamed||p.named||p.general)&&p.label.toLowerCase().includes(fxSearch.trim().toLowerCase()))).sort((a,b)=>{const x=order(a),y=order(b);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];}));
  let eqBands=$derived(selectedModule&&moduleType===GRAPHIC_EQ?frontControls.filter(p=>/^Graphic EQ Gain \d+ Hz$/.test(p.label)).sort((a,b)=>a.number-b.number):[]);
  let toneControls=$derived(group==='AMP'?controls.filter(p=>p.group==='EQ'):[]);
  let filteredSnapshots=$derived(searchSnapshots(library.snapshots,filters));
  let slots=$derived(Array.from({length:maxBanks*5},(_,i)=>({id:i+1,bank:Math.floor(i/5)+1,slot:i%5+1,name:library.names[i+1]||`Slot ${i%5+1}`})).filter(s=>(!filters.favorites||library.favorites.includes(s.id))&&matchesSearch([s.name,String(s.bank),String(s.slot)],filters.query,filters.match)).sort((a,b)=>filters.sort==='name'?a.name.localeCompare(b.name,'en',{numeric:true})||a.id-b.id:a.id-b.id));
  let pinnedControls=$derived(pins.map(pin=>({pin,parameter:resolveBinding(pin,value)})));
  let editing=$derived(historyBusy||auditionBusy||Object.keys(pending).length>0);
  let undoReady=$derived(historyReady(history.at(-1),'undo'));
  let redoReady=$derived(historyReady(redoHistory.at(-1),'redo'));
  function value(key){const r=state.values[key];return demo||fresh(r,clock)?r?.value:undefined;}
  function typeOf(p){const m=modules.find(m=>m.id===p.group);return m?state.values[`n:${m.base}`]?.value??'':'';}
  const renderId=(p,v)=>`${p.key}|${v}|${typeOf(p)}`;
  function renderedText(p){const v=value(p.key);return v===undefined?'':renderCache[renderId(p,v)]??'';}
  // The MIDI document warns that render requests cost device CPU time, so only
  // a few visible controls are asked per tick and every answer is cached.
  function requestRenders(){
    if(demo||!online||!deviceText||editing||loading)return;
    for(const[key,r]of Object.entries(state.rendered??{})){const p=byKey.get(key);if(p&&fresh(r,clock)){const id=renderId(p,r.value);if(renderCache[id]!==r.text){if(Object.keys(renderCache).length>4000)renderCache={};renderCache[id]=r.text;}}}
    const shown=view==='controls'?pinnedControls.map(x=>x.parameter).filter(Boolean):view==='editor'?controls:[];
    let asked=0;const now=Date.now();
    for(const p of shown){
      if(asked>=2)break;
      const v=value(p.key);if(v===undefined||p.options.length||p.max===1)continue;
      const id=renderId(p,v);if(renderCache[id]!==undefined||now-(renderAsked.get(id)??0)<2500)continue;
      if(renderAsked.size>2000)renderAsked.clear();
      renderAsked.set(id,now);asked++;device.action({kind:'render',address:p.address,value:v}).catch(()=>{});
    }
  }
  function clearNotice(){error='';notice='';}
  function failure(e){error=String(e?.message??e);}
  function modalFocus(node){
    const previous=document.activeElement;
    node.querySelector('button')?.focus();
    const key=e=>{
      if(e.key==='Escape'){confirmRecall=null;confirmApply=null;confirmDelete=null;}
      if(e.key==='Tab'){
        const buttons=[...node.querySelectorAll('button:not(:disabled)')];
        const first=buttons[0],last=buttons.at(-1);
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
        if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
      }
    };
    node.addEventListener('keydown',key);return{destroy(){node.removeEventListener('keydown',key);previous?.focus();}};
  }
  function clearHistory(invalidateAudition=true){history=[];redoHistory=[];historyEpoch++;if(invalidateAudition){audition=null;contextEpoch++;}}
  const identityKeys=[TAG.rig,TAG.amp,TAG.cabinet];
  function rigContext(){return JSON.stringify(identityKeys.map(key=>state.values[key]?.value??null));}
  function auditionContext(){return JSON.stringify([demo,state.transport,contextEpoch,rigContext(),...modules.map(m=>state.values[`n:${m.base}`]?.value??null)]);}
  function captureSide(side){
    if(editing||loading||!canControl)return;
    clearNotice();try{const capture=captureAudition(controls,value,auditionContext(),group);if(side==='a')audition={group,a:capture,b:null};else{if(!audition?.a||!sameAuditionControls(audition.a,capture))throw Error('Capture A again after changing the block, effect type, or available controls.');audition={...audition,b:capture};}notice=`${side.toUpperCase()} captured for ${sectionTitle}. No values were applied.`;}catch(e){failure(e);}
  }
  async function switchAudition(side){
    if(editing||loading||!canControl||!audition?.[side]||auditionRecovery)return;
    clearNotice();const saved=audition,context=auditionContext();
    try{
      const plan=planAudition(saved[side],controls,value,context,group);
      auditionBusy=true;clearHistory(false);
      const result=await applyAuditionPlan(plan,{read:value,context:auditionContext,expectedContext:context,verifyTarget:()=>auditionMatches(saved[side],value,context),edit:(p,v)=>edit(p,v,false)});
      if(result.ok){audition=saved;notice=`${side.toUpperCase()} confirmed: ${result.changed} parameters changed.`;}
      else{if(result.remaining.length)auditionRecovery={entries:result.remaining,context,group:saved.group};error=result.restored?`${result.reason} The attempted A/B changes were restored.`:`${result.reason} Some original values still need recovery.`;}
    }catch(e){failure(e);}finally{auditionBusy=false;}
  }
  async function recoverAudition(){
    if(editing||loading||!canControl||!auditionRecovery)return;
    const recovery=auditionRecovery;auditionBusy=true;clearNotice();
    try{const remaining=await restoreAuditionPlan(recovery.entries,{read:value,context:auditionContext,expectedContext:recovery.context,edit:(p,v)=>edit(p,v,false)});auditionRecovery=remaining.length?{...recovery,entries:remaining}:null;if(!remaining.length)notice='Original parameters restored and confirmed.';else error='Recovery requires the same rig context and fresh unchanged readings. Review the original values below.';}finally{auditionBusy=false;}
  }
  function historyReady(entry,direction){
    return !!entry&&canControl&&!loading&&!editing&&entry.context===rigContext()&&!!resolveBinding(entry.binding,value)&&value(entry.key)===(direction==='undo'?entry.to:entry.from);
  }
  async function refreshState(){
    if(demo||snapshotPolling)return;snapshotPolling=true;
    try{
      const next=await device.snapshot();
      const identity=[...identityKeys,...modules.map(m=>`n:${m.base}`)];
      if(identity.some(key=>state.values[key]?.value!==undefined&&next.values[key]?.value!==undefined&&state.values[key].value!==next.values[key].value)||state.connected&&!next.connected)clearHistory();
      state=next;if(state.error)error=state.error;
    }catch(e){failure(e);}finally{snapshotPolling=false;}
  }
  async function doAction(action){clearNotice();try{await device.action(action);await refreshState();return true;}catch(e){failure(e);return false;}}
  async function scan(){busy=true;clearNotice();try{available=await device.ports();config.input=available.inputs.find(p=>/profiler|kemper/i.test(p.name))?.id??available.inputs[0]?.id??'';config.output=available.outputs.find(p=>/profiler|kemper/i.test(p.name))?.id??available.outputs[0]?.id??'';}catch(e){failure(e);}finally{busy=false;}}
  function resetSession(){clearHistory();pending={};requestedBank=null;requestedSlot=null;renderCache={};renderAsked.clear();}
  async function connect(){busy=true;clearNotice();resetSession();try{await device.action({kind:'connect',config:{...$state.snapshot(config),banks:maxBanks}});demo=false;state=await device.snapshot();view='editor';watchSignature='';}catch(e){demo=false;state=await device.snapshot();failure(e);}finally{busy=false;}}
  async function disconnect(){if(editing||loading)return;await doAction({kind:'disconnect'});demo=false;resetSession();state=await device.snapshot();}
  async function enterDemo(){if(editing||loading)return;if(state.connected)await device.action({kind:'disconnect'});demo=true;state=demoState();resetSession();clearNotice();}
  async function edit(p,to,record=true){
    const from=value(p.key);
    if(!p.writable||from===undefined||from===to||Object.keys(pending).length||!canControl||(record&&(historyBusy||auditionBusy)))return false;
    if(!allowedValue(p,to)){error='This parameter value is not allowed.';return false;}
    const entry={binding:bindingFor(p,value),context:rigContext(),key:p.key,from,to},epoch=historyEpoch;
    clearNotice();
    const remember=()=>{if(p.id==='__type')clearHistory();else if(record&&epoch===historyEpoch){history=[...history,entry].slice(-100);redoHistory=[];}};
    if(demo){state.values[p.key]={value:to,at:Date.now()};remember();return true;}
    pending[p.key]=to;
    try{
      const sentAt=Date.now();
      await device.action({kind:'parameter',address:p.address,value:to,expected:{value:from,effect_type:entry.binding.type}});
      const deadline=Date.now()+2200;let confirmed=false;
      while(Date.now()<deadline){await new Promise(r=>setTimeout(r,90));await refreshState();if(value(p.key)===to&&state.values[p.key]?.at>=sentAt){confirmed=true;break;}}
      if(!confirmed)throw Error(`${p.label}: the PROFILER did not confirm this change.`);
      remember();return epoch===historyEpoch||p.id==='__type';
    }catch(e){clearHistory(!auditionBusy);failure(e);return false;}finally{delete pending[p.key];}
  }
  async function replayHistory(direction){
    const entry=(direction==='undo'?history:redoHistory).at(-1);
    if(!entry||editing||loading||!canControl)return;
    if(!historyReady(entry,direction)){error='The rig, effect type, or parameter changed. History was not applied.';return;}
    const parameter=resolveBinding(entry.binding,value),epoch=historyEpoch;
    historyBusy=true;
    try{
      if(await edit(parameter,direction==='undo'?entry.from:entry.to,false)&&epoch===historyEpoch){
        if(direction==='undo'){history=history.slice(0,-1);redoHistory=[...redoHistory,entry];}
        else{redoHistory=redoHistory.slice(0,-1);history=[...history,entry];}
      }
    }finally{historyBusy=false;}
  }
  async function undo(){await replayHistory('undo');}
  async function redo(){await replayHistory('redo');}
  async function toggleEffect(m){const key=`n:${m.base+3}`,v=value(key);if(v===undefined)return;if(demo)state.values[key]={value:v?0:1,at:Date.now()};else await doAction({kind:'effect',index:modules.indexOf(m),on:!v});}
  function recall(b,s){if(demo){bank=b;requestedBank=b;requestedSlot=s;state.values[TAG.rig]={value:library.names[(b-1)*5+s]||`Demo · ${unit.toLowerCase()} ${b}, slot ${s}`,at:Date.now()};clearHistory();}else confirmRecall={bank:b,slot:s};}
  async function confirmSlot(){const target=confirmRecall;confirmRecall=null;if(await doAction({kind:'slot',...target})){bank=target.bank;requestedBank=target.bank;requestedSlot=target.slot;clearHistory();renderCache={};notice='Recall sent. The rig name is being read back from the PROFILER.';}}
  function store(){try{const validated=validateLibrary($state.snapshot(library));localStorage.setItem(LIBRARY_KEY,JSON.stringify(validated));return true;}catch(e){failure(e);return false;}}
  function commitLibrary(candidate){try{const validated=validateLibrary(candidate);localStorage.setItem(LIBRARY_KEY,JSON.stringify(validated));library=validated;return true;}catch(e){failure(e);return false;}}
  function favorite(id){library.favorites=library.favorites.includes(id)?library.favorites.filter(n=>n!==id):[...library.favorites,id];store();}
  async function saveSnapshot(){
    if(loading)return;
    if(!demo){loading=true;if(!await doAction({kind:'read-all'})){loading=false;return;}await new Promise(r=>setTimeout(r,250));await refreshState();loading=false;}
    clearNotice();const values={};for(const[key,r]of Object.entries(state.values))if(key.startsWith('n:')&&byKey.has(key)&&allowedValue(byKey.get(key),r.value)&&(includeOutput||byKey.get(key).scope!=='global')&&(demo||fresh(r,clock)))values[key]=r.value;
    if(!Object.keys(values).length){error='No fresh parameter values to save.';return;}
    const s={id:crypto.randomUUID(),name:name.trim()||`${value(TAG.rig)||'Rig'} · ${new Date().toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'})}`,rig:value(TAG.rig)||'',values,source:demo?'demo':'device',created:new Date().toISOString()};
    if(library.snapshots.length>=500){error='The library already contains 500 snapshots.';return;}
    if(commitLibrary({...$state.snapshot(library),snapshots:[s,...$state.snapshot(library.snapshots)]})){name='';notice='Parameter snapshot saved to the local library.';}
  }
  function previewSnapshot(s){if(!demo){applyOutput=false;confirmApply=s;return;}for(const[k,v]of Object.entries(s.values))state.values[k]={value:v,at:Date.now()};state.values[TAG.rig]={value:s.name,at:Date.now()};selectedSnapshot=s.id;view='editor';clearHistory();notice='Local snapshot preview.';}
  async function applySnapshot(){
    const s=confirmApply;confirmApply=null;loading=true;clearNotice();
    // Module parameters are applied only where the effect type is unchanged.
    const currentControls=[...groups.flatMap(g=>groupControls(g.id)).filter(p=>applyOutput||p.scope!=='global'),...modules.filter(m=>s.values[`n:${m.base}`]!==undefined&&s.values[`n:${m.base}`]===value(`n:${m.base}`)).flatMap(m=>effectControls(m.id,value(`n:${m.base}`)))];
    const eligible=Object.entries(s.values).map(([k,v])=>[currentControls.find(p=>p.key===k),v]).filter(([p,v])=>p&&value(p.key)!==undefined&&value(p.key)!==v);
    let applied=0;
    for(const[p,v]of eligible){if(await edit(p,v))applied++;if(error)break;}
    loading=false;if(!error)notice=`Confirmed ${applied} parameters on the current rig. The snapshot does not contain the audio profile.`;
  }
  async function exportLibrary(){clearNotice();const content=JSON.stringify(validateLibrary($state.snapshot(library)),null,2);if(native()){try{const path=await device.invoke('export_library',{content});notice=`Library exported: ${path}`;}catch(e){failure(e);}return;}download(content,'repmek-library.json');}
  function download(text,filename){const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  async function importLibrary(event){const input=event.currentTarget;clearNotice();try{const file=input.files?.[0];if(!file)return;if(file.size>8*1024*1024)throw Error('File too large: maximum 8 MB.');const incoming=validateLibrary(JSON.parse(await file.text()),{strict:false});const combined=mergeLibraries($state.snapshot(library),incoming);if(commitLibrary(combined))notice='Library imported and merged with local data. Values for addresses outside the public MIDI document were left out.';}catch(e){failure(e);}finally{input.value='';}}
  function workspace(){return normalizeWorkspace({view,zoom,group,fxSearch,fxNamed,deviceText,model,ampOpen,filters,pins,savedSearches});}
  function restoreWorkspace(w){view=w.view;zoom=w.zoom;group=w.group;fxSearch=w.fxSearch;fxNamed=w.fxNamed;deviceText=w.deviceText;if(!state.connected){model=w.model;if(bank>deviceModel(w.model).banks)bank=1;}ampOpen=w.ampOpen;filters=w.filters;pins=w.pins;savedSearches=w.savedSearches;}
  async function exportWorkspace(){
    clearNotice();try{const content=serializeWorkspace(workspace());if(native()){const path=await device.invoke('export_workspace',{content});notice=`Workspace exported: ${path}`;}else download(content,'repmek-workspace.json');}catch(e){failure(e);}
  }
  async function importWorkspace(event){
    const input=event.currentTarget;clearNotice();try{const file=input.files?.[0];if(!file)return;if(file.size>512*1024)throw Error('Workspace file exceeds 512 KB.');restoreWorkspace(parseWorkspace(await file.text()));selectedSearch='';notice='Workspace restored. Connection and sound settings were not changed.';}catch(e){failure(e);}finally{input.value='';}
  }
  function removeSnapshot(id){library.snapshots=library.snapshots.filter(s=>s.id!==id);store();confirmDelete=null;}
  async function tap(){if(editing||loading)return;if(!demo&&!await doAction({kind:'tap'}))return;const now=Date.now();if(lastTap&&now-lastTap<2000)bpm=Math.round(60000/(now-lastTap));lastTap=now;}
  async function tuner(on){if(editing||loading||demo)return;if(await doAction({kind:'tuner',on}))notice=on?'Tuner mode opened on the PROFILER.':'Tuner mode closed on the PROFILER.';}
  async function sendPedal(v){if(editing||loading)return;pedal=v;if(!demo)await doAction({kind:'pedal',controller:pedalCC,value:v});}
  function saveSlotName(){const id=(bank-1)*5+(requestedSlot??1);library.names[id]=slotName.trim().slice(0,100);store();notice='Local label saved.';}
  function saveSearch(){
    if(!savedSearchName.trim())return;
    if(savedSearches.length>=20){error='You can save up to 20 searches.';return;}
    const s={id:crypto.randomUUID(),name:savedSearchName.trim().slice(0,60),filters:$state.snapshot(filters)};
    savedSearches=[...savedSearches,s];selectedSearch=s.id;savedSearchName='';notice='Search saved to this workspace.';
  }
  function loadSearch(id){const s=savedSearches.find(s=>s.id===id);if(s){filters=$state.snapshot(s.filters);selectedSearch=id;}}
  function togglePin(p){
    const pin=bindingFor(p,value),id=bindingId(pin);
    if(pins.some(p=>bindingId(p)===id)){pins=pins.filter(p=>bindingId(p)!==id);return;}
    if(pins.length>=8){error='The Quick controls view holds up to eight controls. Unpin one to make room.';return;}
    pins=[...pins,pin];notice=`${p.group} · ${p.alternatives?.[0]??p.label} pinned to Quick controls.`;
  }
  function movePin(index,offset){const next=[...pins],target=index+offset;if(target<0||target>=next.length)return;[next[index],next[target]]=[next[target],next[index]];pins=next;}
  function compareSnapshot(s){
    if(!compareA||!library.snapshots.some(x=>x.id===compareA))compareA=s.id;
    else if(compareA!==s.id)compareB=s.id;
    compareOpen=true;
  }
  $effect(()=>{
    if(selectedSearch&&JSON.stringify(filters)!==JSON.stringify(savedSearches.find(s=>s.id===selectedSearch)?.filters))selectedSearch='';
  });
  $effect(()=>{
    if(!workspaceReady)return;
    const current=normalizeWorkspace({view,zoom,group,fxSearch,fxNamed,deviceText,model,ampOpen,filters,pins,savedSearches});
    try{localStorage.setItem('repmek.workspace.v1',JSON.stringify(current));}catch(e){failure(e);}
  });
  $effect(()=>{
    const historyKeys=[history.at(-1)?.binding,redoHistory.at(-1)?.binding].filter(Boolean).flatMap(bindingWatchKeys);
    const visibleKeys=view==='controls'?pins.flatMap(bindingWatchKeys):controls.map(p=>p.key);
    const recoveryKeys=auditionRecovery?.entries.flatMap(e=>bindingWatchKeys(e.binding))??[];
    const keys=[...new Set([...recoveryKeys,...historyKeys,...visibleKeys])].slice(0,125);
    const signature=JSON.stringify(keys)+demo+state.connected;
    if(signature!==watchSignature){watchSignature=signature;if(!demo&&state.connected)device.action({kind:'watch',keys}).catch(failure);}
  });
  $effect(()=>{document.documentElement.style.setProperty('--ui-scale',String(zoom/100));});
  onMount(()=>{
    try{
      const saved=localStorage.getItem(LIBRARY_KEY),legacy=saved?null:localStorage.getItem(LEGACY_LIBRARY_KEY);
      if(saved)library=validateLibrary(JSON.parse(saved));
      // An earlier library is read without being modified; only values for documented addresses are kept.
      else if(legacy)library=validateLibrary(JSON.parse(legacy),{strict:false});
    }catch(e){failure(e);}
    try{
      const saved=localStorage.getItem('repmek.workspace.v1');
      if(saved)restoreWorkspace(normalizeWorkspace(JSON.parse(saved)));
    }catch(e){failure(e);}finally{workspaceReady=true;}
    const timer=setInterval(()=>{clock=Date.now();refreshState();requestRenders();},250);
    const key=e=>{if((e.ctrlKey||e.metaKey)&&['+','=','-','0'].includes(e.key)){e.preventDefault();zoom=e.key==='0'?DEFAULT_ZOOM:normalizeZoom(zoom+(e.key==='-'?-5:5));return;}if(confirmRecall||confirmApply||confirmDelete||e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement||e.target instanceof HTMLTextAreaElement||e.target?.isContentEditable)return;if(e.ctrlKey||e.metaKey){if(e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}else if(e.key.toLowerCase()==='y'){e.preventDefault();redo();}}};
    window.addEventListener('keydown',key);
    return()=>{clearInterval(timer);window.removeEventListener('keydown',key);device.action({kind:'disconnect'}).catch(()=>{});};
  });
</script>

<div class="studio">
  <div class="workspace">
    <header class="topbar">
      <a class="brand" href="#editor" onclick={()=>view='editor'} aria-label="Repmek home"><span class="brand-mark" aria-hidden="true">r.</span><span>repmek<small>STUDIO</small></span></a>
      <nav aria-label="Main navigation">
        {#each [{id:'editor',label:'Editor'},{id:'controls',label:'Quick controls'},{id:'library',label:'Library'},{id:'settings',label:'Connection'}] as item}
          <button class:active={view===item.id} aria-current={view===item.id?'page':undefined} onclick={()=>{view=item.id;clearNotice();}}><Icon name={item.id}/><span>{item.label}</span></button>
        {/each}
      </nav>
      <div class="device-label"><span class="tiny-dot"></span><span>{profiler.short}<small>{demo?'DEMO · NO DEVICE':online?'CONNECTED':'SELECTED MODEL'}</small></span></div>
    </header>
    <div class="session-bar">
      <div class="connection-badge" class:online><span class="status-dot"></span><span data-testid="status">{title}</span></div>
      <span class="session-detail">{demo?'Preview only · no device messages':online?'Receiving PROFILER data':state.connected?'Waiting for fresh device responses':'Connect your PROFILER to begin'}</span>
      <button class="connect-top" onclick={()=>view='settings'}>{state.connected?'Manage connection':'Connect PROFILER'}<Icon name="arrow" size={18}/></button>
    </div>
    <main>
      {#if error}<div class="message error" role="alert"><span>{error}</span><button aria-label="Dismiss error" onclick={()=>error=''}>×</button></div>{/if}
      {#if notice}<div class="message" role="status"><span>{notice}</span><button aria-label="Dismiss message" onclick={()=>notice=''}>×</button></div>{/if}
      {#if auditionRecovery}<section class="recovery-panel" role="status"><h2>A/B recovery</h2><p>These original parameter values were not confirmed as restored. Recovery checks the same rig context and fresh values before each edit.</p><div class="recovery-values">{#each auditionRecovery.entries as e}<span>{e.binding.group} · {e.binding.label}: original {e.from} MIDI</span>{/each}</div><button disabled={!canControl||editing||loading||auditionRecovery.context!==auditionContext()} onclick={recoverAudition}>Restore original values</button><button onclick={()=>download(JSON.stringify($state.snapshot(auditionRecovery),null,2),'repmek-ab-recovery.json')}>Save recovery details</button><button onclick={()=>auditionRecovery=null}>Dismiss recovery</button></section>{/if}
      {#if view!=='editor'}<div class="view-heading"><span class="eyebrow">REPMEK STUDIO</span><h1>{({controls:'Quick controls',library:'Local library',settings:'Connection'})[view]}</h1></div>{/if}
      {#if view==='editor'}
        <section class="rig-heading"><div><div class="eyebrow">{demo?'DEMO RIG':'CURRENT RIG'}</div><h1 data-testid="rig-name">{value(TAG.rig)??'Waiting for rig'}</h1><p>{value(TAG.author)??'Connect the PROFILER to read its data.'}</p></div><div class="rig-actions">{@render historyActions()}<button onclick={saveSnapshot} disabled={(!demo&&!online)||editing||loading}><Icon name="save"/>Local snapshot</button></div></section>
        <section class="bank-strip" aria-label="Rig selection"><label>{unit} <select aria-label={unit} bind:value={bank}>{#each Array.from({length:maxBanks},(_,i)=>i+1) as b}<option value={b}>{String(b).padStart(3,'0')}</option>{/each}</select></label><div class="slot-buttons">{#each [1,2,3,4,5] as slot}<button class:selected={requestedBank===bank&&requestedSlot===slot} aria-label={`Recall slot ${slot}`} disabled={!canControl||editing||loading} onclick={()=>recall(bank,slot)}>{slot}<span>{library.names[(bank-1)*5+slot]||`Slot ${slot}`}</span></button>{/each}</div><span class="bank-note">{requestedSlot?`Last recall sent: ${unit.toLowerCase()} ${requestedBank} · slot ${requestedSlot}`:'Choose a slot'}<small>{maxBanks*5} available positions</small></span></section>
        <div class="section-heading chain-heading"><h2>Signal path</h2><button class="rig-settings-button" class:active={group==='RIG'} onclick={()=>group='RIG'}><Icon name="rig"/>Rig settings</button><button class="rig-settings-button" class:active={group==='FIXED'} onclick={()=>group='FIXED'}><Icon name="effect"/>Fixed FX</button><span>STOMPS <span aria-hidden="true">→</span> STACK <span aria-hidden="true">→</span> EFFECTS</span></div>
        <section class="signal-chain" aria-label="Signal chain">
          {@render signalBlock('INPUT','Input','input')}
          {#each modules.slice(0,4) as m}{@render effectCard(m)}{/each}
          {@render signalBlock('AMP','Amplifier','amp')}{@render signalBlock('CAB','Cabinet','cabinet')}
          {#each modules.slice(4) as m}{@render effectCard(m)}{/each}
          {@render signalBlock('OUTPUT','Output','output')}
        </section>
        <section class="editor-panel" class:amp-panel={group==='AMP'}>
          <div class="panel-heading"><div><div class="eyebrow">{selectedModule?`MODULE ${group}`:({OUTPUT:'GLOBAL SETTINGS',RIG:'CURRENT RIG',FIXED:'FIXED FX',INPUT:'INPUT'})[group]??'STACK'}</div><h3>{sectionTitle}</h3></div>
          {#if selectedModule}<div class="effect-filter"><input class="effect-search" type="search" aria-label="Search effect parameters" placeholder="Search parameters…" bind:value={fxSearch}><label class="subtle-check"><input type="checkbox" bind:checked={fxNamed}> Only names matching this effect</label></div>{:else}<div class="segmented">{#each ['AMP','CAB','INPUT','FIXED','RIG','OUTPUT'] as g}<button class:active={group===g} onclick={()=>group=g}>{({INPUT:'Input',FIXED:'Fixed FX',RIG:'Rig',OUTPUT:'Output'})[g]??g}</button>{/each}</div>{/if}</div>
          {#if group!=='OUTPUT'}<section class="audition-bar" aria-label="Block A/B audition"><div><strong>A/B</strong><span>{audition?.group===group?'Capture B after editing, then switch to hear each version.':'Capture A, adjust this block, then capture B.'}</span></div><div class="audition-actions"><button disabled={!canControl||editing||loading||!!auditionRecovery} onclick={()=>captureSide('a')}>Capture A</button><button disabled={!canControl||editing||loading||audition?.group!==group||!!auditionRecovery} onclick={()=>captureSide('b')}>Capture B</button>{#each ['a','b'] as side}<button class:active={audition?.group===group&&auditionMatches(audition?.[side],value,auditionContext())} disabled={!canControl||editing||loading||audition?.group!==group||!audition?.[side]||!!auditionRecovery} onclick={()=>switchAudition(side)}>Listen {side.toUpperCase()}</button>{/each}</div></section>{/if}
          {#if group==='OUTPUT'}<p class="caption">These settings apply across rigs.</p>{/if}
          {#if selectedModule}<p class="caption">{frontControls.length-1} of {controls.length-1} documented addresses shown. Each address lists every name the MIDI document gives it; names matching this effect come first.</p>{/if}
          {#if eqBands.length}<div class="eq-type">{#each frontControls.filter(p=>p.id==='__type') as p}{@render parameterControl(p)}{/each}</div><div class="eq-bank" role="group" aria-label="Graphic equalizer bands">{#each eqBands as p (p.key)}{@render parameterControl({...p,alternatives:[p.label.replace('Graphic EQ Gain ','')]},'fader')}{/each}</div>{/if}
          <div class="controls-grid" class:amp-controls={group==='AMP'}>{#each frontControls.filter(p=>!eqBands.length||(!eqBands.includes(p)&&p.id!=='__type')) as p (p.key)}{@render parameterControl(p)}{/each}</div>
          {#if group==='AMP'}<section class="parameter-section" aria-label="Amplifier tone controls"><h4>Tone controls</h4><div class="controls-grid">{#each toneControls as p (p.key)}{@render parameterControl(p)}{/each}</div></section><details class="advanced-controls" bind:open={ampOpen}><summary>Amp character <span>Model, compensation, tube response & direct mix</span></summary><div class="controls-grid">{#each controls.filter(p=>p.group!=='EQ'&&!ampFront.includes(p.label)) as p (p.key)}{@render parameterControl(p)}{/each}</div></details>{/if}
          {#if selectedModule&&frontControls.length===1&&(fxSearch||fxNamed)&&moduleType!==undefined}<p class="empty-state">No parameters match this filter.</p>{/if}
          {#if !controls.length}<div class="empty-state">No parameters available for this block.</div>{/if}
          <div class="panel-footer"><span class="tiny-dot"></span>{demo?'Demo values':online?'Displayed values come from the PROFILER':'Controls are waiting for fresh device data'}<span>{deviceText?'Display text is requested from the PROFILER; until it arrives the MIDI value is shown.':'Values are shown as MIDI numbers.'}</span></div>
          <p class="control-help" id="control-help">Drag up or right to increase · Shift / Ctrl for fine adjustment · − / + step by one · Click a value to type</p>
        </section>
        <section class="performance-panel"><div><span class="eyebrow">EXPRESSION</span><h3>Morph & pedals</h3></div><label class="pedal-control"><select aria-label="Pedal" bind:value={pedalCC}>{#each [{cc:11,label:'Morph'},{cc:1,label:'Wah'},{cc:4,label:'Pitch'},{cc:7,label:'Volume'}] as p}<option value={p.cc}>{p.label}</option>{/each}</select><input type="range" aria-label="Pedal position" min="0" max="127" value={pedal} disabled={!canControl||editing||loading} onchange={e=>sendPedal(Number(e.currentTarget.value))}><span>{Math.round(pedal/127*100)}%<small>sent position</small></span></label><button class="tap" disabled={!canControl||editing||loading} onclick={tap}>TAP <strong>{bpm??'—'}</strong><small>BPM from your taps</small></button><div class="tuner-mode" role="group" aria-label="Tuner mode"><button disabled={demo||!canControl||editing||loading} onclick={()=>tuner(true)}>Open tuner</button><button disabled={demo||!canControl||editing||loading} onclick={()=>tuner(false)}>Close tuner</button></div></section>
      {:else if view==='controls'}
        <div class="performance-heading"><div><span class="eyebrow">{demo?'DEMO RIG':'CURRENT RIG'}</span><h2>{value(TAG.rig)??'Waiting for rig'}</h2><p>Pin up to eight controls from the editor. Module pins follow their module and effect type.</p></div><div class="rig-actions">{@render historyActions()}<button onclick={()=>view='editor'}>Choose controls</button></div></div>
        <div class="pinned-grid">
          {#each pinnedControls as {pin,parameter},index (bindingId(pin))}
            <section class="pinned-card" aria-label={`${pin.group} ${pin.label} pinned control`}>
              <div class="pinned-heading"><span class="eyebrow">{pin.group}{pin.type!==null?` · ${effectName(pin.type)}`:''}</span><button class="icon-button" aria-label={`Unpin ${pin.group} ${pin.label}`} onclick={()=>pins=pins.filter(p=>bindingId(p)!==bindingId(pin))}><Icon name="pin" size={20}/></button></div>
              {#if parameter}<Control {parameter} value={value(parameter.key)} rendered={renderedText(parameter)} disabled={!parameter.writable||!canControl||editing||loading||value(parameter.key)===undefined} pending={pending[parameter.key]!==undefined} onchange={edit}/>
              {:else}<div class="unavailable-pin"><h3>{pin.label}</h3><p>Unavailable for the current effect type or readings.</p></div>{/if}
              <div class="pin-order"><button aria-label={`Move ${pin.group} ${pin.label} earlier`} disabled={index===0} onclick={()=>movePin(index,-1)}>←</button><span>{index+1} / {pins.length}</span><button aria-label={`Move ${pin.group} ${pin.label} later`} disabled={index===pins.length-1} onclick={()=>movePin(index,1)}>→</button></div>
            </section>
          {/each}
        </div>
        {#if !pins.length}<div class="empty-state"><Icon name="pin" size={36}/><h2>Your essential controls</h2><p>Use the pin beside any editor parameter to bring it here.</p><button onclick={()=>view='editor'}>Open editor</button></div>{/if}
        <p class="control-help" id="control-help">Drag up or right to increase · Shift / Ctrl for fine adjustment · − / + step by one · Click a value to type</p>
      {:else if view==='library'}
        <div class="library-toolbar"><input class="search" type="search" placeholder="Search all local names and labels…" aria-label="Search library" maxlength="200" bind:value={filters.query}><label class="button">Import<input class="file-input" type="file" accept=".json,application/json" onchange={importLibrary}></label><button onclick={exportLibrary}>Export</button></div>
        <div class="library-filters">
          <label>Search in<select aria-label="Search scope" bind:value={filters.scope}><option value="all">All local data</option><option value="snapshots">Snapshots</option><option value="slots">{unit}s & slots</option></select></label>
          <label>Match<select aria-label="Search matching" bind:value={filters.match}><option value="all">All words</option><option value="any">Any word</option></select></label>
          <label>Snapshot source<select aria-label="Snapshot source" bind:value={filters.source} disabled={filters.scope==='slots'}><option value="all">Demo & device</option><option value="device">Device only</option><option value="demo">Demo only</option></select></label>
          <label>Sort<select aria-label="Library sort" bind:value={filters.sort}><option value="newest">Newest snapshots</option><option value="oldest">Oldest snapshots</option><option value="name">Name A–Z</option></select></label>
          <button onclick={()=>{filters=defaultFilters();selectedSearch='';}}>Clear filters</button>
        </div>
        <p class="caption">Search spans all stored names and rig names, plus {unit.toLowerCase()} numbers and slot labels. Use quotes for an exact phrase. Date sorting applies to snapshots; slots stay in {unit.toLowerCase()} order.</p>
        <div class="saved-searches">
          <label>Saved searches<select aria-label="Saved searches" value={selectedSearch} onchange={e=>loadSearch(e.currentTarget.value)}><option value="">Choose a saved search</option>{#each savedSearches as s}<option value={s.id}>{s.name}</option>{/each}</select></label>
          <button disabled={!selectedSearch} onclick={()=>{savedSearches=savedSearches.filter(s=>s.id!==selectedSearch);selectedSearch='';}}>Delete saved search</button>
          <input aria-label="Saved search name" placeholder="Name this search" maxlength="60" bind:value={savedSearchName} onkeydown={e=>{if(e.key==='Enter')saveSearch();}}><button disabled={!savedSearchName.trim()||savedSearches.length>=20} onclick={saveSearch}>Save search</button>
        </div>
        <section class="library-intro"><h2>Parameter snapshots</h2><p>Snapshots and labels are stored on this device. Audio profiles remain on the PROFILER.</p><div class="snapshot-create"><input aria-label="Snapshot name" placeholder="New snapshot name" maxlength="100" bind:value={name}><button class="primary" onclick={saveSnapshot} disabled={(!demo&&!online)||editing||loading}>＋ Save snapshot</button><button onclick={()=>compareOpen=!compareOpen}>{compareOpen?'Hide comparison':'Compare snapshots'}</button></div><label class="subtle-check"><input type="checkbox" bind:checked={includeOutput}> Include global output settings in this snapshot</label></section>
        {#if compareOpen}<Comparison snapshots={library.snapshots} bind:a={compareA} bind:b={compareB} onclose={()=>compareOpen=false}/>{/if}
        {#if filters.scope!=='slots'}
          <SnapshotManager bind:library snapshots={filteredSnapshots} onpersist={store} onpreview={previewSnapshot} oncompare={compareSnapshot} canPreview={canControl&&!editing&&!loading} previewLabel={demo?'Open preview':'Apply parameters'}/>
        {/if}
        {#if filters.scope!=='snapshots'}
          <div class="section-heading"><h3>{unit}s and slots <span class="count">{slots.length}</span></h3><label class="subtle-check"><input type="checkbox" bind:checked={filters.favorites}> Favorites only</label></div>
          <div class="slot-label-editor"><span>Label for {unit.toLowerCase()} {bank}, slot {requestedSlot??1}</span><input aria-label="Local slot label" placeholder="Local label" maxlength="100" bind:value={slotName}><button onclick={saveSlotName}>Save label</button></div>
          <div class="slot-grid">{#each slots as s}<div class="library-slot"><button class="favorite" class:marked={library.favorites.includes(s.id)} aria-label={`Favorite ${unit.toLowerCase()} ${s.bank} slot ${s.slot}`} aria-pressed={library.favorites.includes(s.id)} onclick={()=>favorite(s.id)}>{library.favorites.includes(s.id)?'★':'☆'}</button><button class="slot-name" disabled={!canControl||editing||loading} onclick={()=>recall(s.bank,s.slot)}><small>{String(s.bank).padStart(3,'0')} / {s.slot}</small><span>{s.name}</span></button></div>{/each}</div>
          {#if !slots.length}<p class="empty-state">No slots match these filters.</p>{/if}
        {/if}
      {:else if view==='settings'}
        <section class="settings-card"><span class="eyebrow">WORKSPACE</span><h2>Appearance</h2><label>Interface size · {zoom}%<input aria-label="Interface size" type="range" min="50" max="150" step="5" bind:value={zoom}></label><p>Scale every font, knob, icon, and space together. Default: 75%. Use Ctrl / Command + or − to adjust; Ctrl / Command 0 resets.</p><label class="subtle-check"><input type="checkbox" bind:checked={deviceText}> Ask the PROFILER for the display text of each value</label><p class="caption">The MIDI document gives no units, so display text comes from the PROFILER itself. Turn this off to send fewer requests; values then show as MIDI numbers.</p><div class="settings-actions"><button onclick={exportWorkspace}>Export workspace</button><label class="button">Import workspace<input class="workspace-file-input" type="file" accept=".json,application/json" onchange={importWorkspace}></label></div><p class="caption">Workspace files contain layout, zoom, pins, and saved searches.</p></section>
        <section class="settings-card"><span class="eyebrow">DEVICE SETUP</span><h2>Connect your PROFILER</h2><p>Repmek talks to KEMPER PROFILER products over USB MIDI, using only the messages Kemper publishes in its MIDI parameter documentation.</p>
        <button onclick={scan} disabled={busy||state.connected}>↻ Scan MIDI ports</button><div class="settings-grid"><label>MIDI input<select aria-label="MIDI input" bind:value={config.input} disabled={state.connected}><option value="">Select input</option>{#each available.inputs as p}<option value={p.id}>{p.name}</option>{/each}</select></label><label>MIDI output<select aria-label="MIDI output" bind:value={config.output} disabled={state.connected}><option value="">Select output</option>{#each available.outputs as p}<option value={p.id}>{p.name}</option>{/each}</select></label></div>
        <div class="settings-grid three"><label>MIDI channel<select aria-label="MIDI channel" bind:value={config.channel} disabled={state.connected}>{#each Array.from({length:16},(_,i)=>i+1) as n}<option value={n}>{n}</option>{/each}</select></label><label>Model<select aria-label="Model" bind:value={model} disabled={state.connected} onchange={()=>{bank=1;requestedBank=null;requestedSlot=null;}}>{#each deviceModels as m}<option value={m.id}>{m.label}</option>{/each}</select></label><label>SysEx variant<select aria-label="SysEx variant" bind:value={config.product} disabled={state.connected}><option value={0}>00 · standard</option><option value={2}>02 · alternative</option></select></label></div>
        <p class="caption">The model sets how many slots can be recalled: 125 Performances of five Slots, or 10 banks on a Player below Level III. On Head, Rack and Stage, recall addresses Performance Mode. If nothing is received, try the other SysEx variant.</p>
        <div class="settings-actions">{#if state.connected}<button disabled={editing||loading} onclick={disconnect}>Disconnect</button><button onclick={()=>doAction({kind:'refresh'})}>Refresh readings</button>{:else}<button class="primary" disabled={busy||!config.input||!config.output} onclick={connect}>{busy?'Connecting…':'Connect PROFILER'}</button>{/if}<button disabled={editing||loading} onclick={enterDemo}>Explore demo</button></div></section>
        <section class="settings-card"><h3>Session status</h3><dl class="diagnostics"><div><dt>Application</dt><dd>{native()?'Desktop · Rust MIDI':'Browser · Web MIDI'}</dd></div><div><dt>Transport</dt><dd>{state.transport}</dd></div><div><dt>Messages</dt><dd>{state.sent} sent / {state.received} received</dd></div></dl></section>
        <section class="settings-card"><h3>What this editor covers</h3><p>{catalog.parameters.length} parameters across the rig, fixed effects, input, amplifier, cabinet, eight effect modules and global settings, as listed in {spec.source.title} ({spec.source.revision}). Each model supports the subset that matches its features, and a PROFILER Player the subset for its level; an address a device does not support simply stays unread.</p><p>Parameter edits change the current editing rig and are confirmed by reading the value back. Local snapshots store parameter values only; rigs and audio profiles stay on the PROFILER.</p><p class="caption">Hardware testing so far has only been possible on a PROFILER Player.</p></section>
      {/if}
    </main>
    <footer class="app-footer"><span>REPMEK STUDIO <b data-testid="version">{APP_VERSION}</b></span><span>{demo?'DEMO SESSION · NO DEVICE MESSAGES':online?'LIVE SESSION · FRESH DATA':'NO FRESH DEVICE DATA'}</span><div class="zoom-control"><button aria-label="Zoom out" disabled={zoom<=50} onclick={()=>zoom=normalizeZoom(zoom-5)}>−</button><label>Zoom<select aria-label="Interface zoom" bind:value={zoom}>{#each Array.from({length:21},(_,i)=>50+i*5) as z}<option value={z}>{z}%</option>{/each}</select></label><button aria-label="Zoom in" disabled={zoom>=150} onclick={()=>zoom=normalizeZoom(zoom+5)}>+</button><button aria-label="Reset interface zoom" onclick={()=>zoom=DEFAULT_ZOOM}>Reset</button></div><button onclick={()=>view='settings'}>Session details</button></footer>
  </div>
</div>

{#snippet signalBlock(id,label,icon)}
  <button class="stack-card" class:io-block={id==='INPUT'||id==='OUTPUT'} class:selected={group===id} aria-label={`Open ${label} block`} aria-pressed={group===id} onclick={()=>group=id}><span class="eyebrow">{id}</span><Icon name={icon} size={30}/><strong>{label}</strong></button>
{/snippet}

{#snippet effectCard(m)}
  {@const type=value(`n:${m.base}`)}{@const on=value(`n:${m.base+3}`)}{@const visual=effectVisual(type)}
  <div class="effect-card" class:selected={group===m.id} class:bypassed={!on} class:empty={type===0} style:--effect-color={visual.color}><button class="effect-select" aria-pressed={group===m.id} onclick={()=>{group=m.id;fxSearch='';}}><span class="effect-id">{m.id}</span><span class="effect-symbol" title={visual.label}><Icon name={visual.icon} size={30}/></span><strong>{effectName(type)}</strong><span><i class="effect-led" aria-hidden="true"></i>{type===0?'Empty':type===undefined?'No response':on===undefined?'Waiting':on?'Active':'Bypass'}</span></button><button class="effect-power" aria-label={`Enable effect ${m.id}`} aria-pressed={!!on} disabled={!canControl||editing||loading||on===undefined||type===0||type===undefined} onclick={()=>toggleEffect(m)}><Icon name="power" size={18}/></button></div>
{/snippet}

{#snippet parameterControl(p,variant='knob')}
  <div class="parameter-cell" class:wide-control={p.id==='__type'}>
    {#if p.id!=='__type'&&p.writable}<button class="pin-control" aria-label={`Pin ${p.group} ${p.label}`} title="Pin to Quick controls" aria-pressed={pins.some(pin=>bindingId(pin)===bindingId(bindingFor(p,value)))} onclick={()=>togglePin(p)}><Icon name="pin" size={18}/></button>{/if}
    <Control parameter={p} {variant} value={value(p.key)} rendered={renderedText(p)} disabled={!p.writable||!canControl||value(p.key)===undefined||editing||loading} pending={pending[p.key]!==undefined} onchange={edit}/>
  </div>
{/snippet}

{#snippet historyActions()}
  <button class="icon-button" title={`Undo${history.length?`: ${history.at(-1).binding.label}`:''} · Ctrl / Command Z`} aria-label="Undo last edit" disabled={!undoReady} onclick={undo}><Icon name="undo"/></button>
  <button class="icon-button" title={`Redo${redoHistory.length?`: ${redoHistory.at(-1).binding.label}`:''} · Ctrl Y / Command Shift Z`} aria-label="Redo last edit" disabled={!redoReady} onclick={redo}><Icon name="redo"/></button>
{/snippet}

{#if confirmRecall||confirmApply||confirmDelete}
  <div class="modal-backdrop"><div class="dialog" use:modalFocus role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1">
    {#if confirmRecall}<span class="eyebrow">RECALL RIG</span><h2 id="dialog-title">{unit} {confirmRecall.bank}, slot {confirmRecall.slot}</h2><p>The PROFILER will load this rig. Unsaved changes to the current rig may be lost.</p><div class="dialog-actions"><button onclick={()=>confirmRecall=null}>Cancel</button><button class="primary" onclick={confirmSlot}>Recall rig</button></div>
    {:else if confirmApply}<span class="eyebrow">APPLY SNAPSHOT</span><h2 id="dialog-title">{confirmApply.name}</h2><p>Apply freshly read parameters to the current rig. Audio profiles, effect types, and unread parameters are not restored; module parameters are applied only where the effect type is unchanged.</p>{#if Object.keys(confirmApply.values).some(k=>byKey.get(k)?.scope==='global')}<label class="subtle-check"><input type="checkbox" bind:checked={applyOutput}> Also apply captured global output settings</label>{/if}<p>Original rig: {confirmApply.rig||'—'}. Current rig: {value(TAG.rig)??'—'}.</p><div class="dialog-actions"><button onclick={()=>confirmApply=null}>Cancel</button><button class="primary" onclick={applySnapshot}>Apply parameters</button></div>
    {:else if confirmDelete}<h2 id="dialog-title">Delete “{confirmDelete.name}”?</h2><p>This snapshot will be removed from your local library.</p><div class="dialog-actions"><button onclick={()=>confirmDelete=null}>Cancel</button><button onclick={()=>removeSnapshot(confirmDelete.id)}>Delete snapshot</button></div>{/if}
  </div></div>
{/if}
