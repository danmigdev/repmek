import {catalog,modules,groups as specGroups,effectControls,effectTypeControl,effectName,formatValue,groupControls,deviceModels} from './model.js';
import {normalizeZoom} from './appearance.js';

const groups=[...specGroups.map(g=>g.id),...modules.map(m=>m.id)];
const choose=(value,allowed,fallback)=>allowed.includes(value)?value:fallback;
const text=(value,max=200)=>typeof value==='string'?value.slice(0,max):'';
export const defaultFilters=()=>({query:'',match:'all',scope:'all',source:'all',sort:'newest',favorites:false});
export function normalizeFilters(input={}) {
  return {query:text(input?.query),match:choose(input?.match,['all','any'],'all'),scope:choose(input?.scope,['all','snapshots','slots'],'all'),source:choose(input?.source==='player'?'device':input?.source,['all','demo','device'],'all'),sort:choose(input?.sort,['newest','oldest','name'],'newest'),favorites:input?.favorites===true};
}
export function matchesSearch(fields,query,match='all') {
  const terms=(query.toLocaleLowerCase('en-US').match(/"[^"]+"|\S+/g)??[]).map(term=>term.replace(/^"|"$/g,''));
  const haystack=fields.join(' ').toLocaleLowerCase('en-US');
  return !terms.length||(match==='any'?terms.some(term=>haystack.includes(term)):terms.every(term=>haystack.includes(term)));
}
export function searchSnapshots(snapshots,filters) {
  return snapshots.filter(s=>(filters.source==='all'||s.source===filters.source)&&matchesSearch([s.name,s.rig,...(s.tags??[])],filters.query,filters.match)).sort((a,b)=>{
    if(filters.sort==='name')return a.name.localeCompare(b.name,'en',{numeric:true,sensitivity:'base'})||a.id.localeCompare(b.id);
    const date=s=>Number.isFinite(Date.parse(s.created))?Date.parse(s.created):0;
    return (filters.sort==='oldest'?1:-1)*(date(a)-date(b))||a.name.localeCompare(b.name,'en');
  });
}
// A binding names one control. For module controls it also records the effect
// type, because the same module address serves different effect types.
export function bindingFor(p,read) {
  const module=modules.find(m=>m.id===p.group);
  return {group:p.group,key:p.key,id:p.id??'',label:p.label,display:p.display??'',type:module?read(`n:${module.base}`):null};
}
export const bindingId=p=>JSON.stringify([p.group,p.type,p.key,p.id,p.label,p.display]);
export function resolveBinding(binding,read) {
  const module=modules.find(m=>m.id===binding.group);
  if(module&&read(`n:${module.base}`)!==binding.type)return undefined;
  const controls=module?effectControls(module.id,binding.type):groupControls(binding.group);
  return controls.find(p=>p.writable&&p.key===binding.key&&(p.id??'')===binding.id&&p.label===binding.label);
}
export function bindingWatchKeys(binding) {
  const module=modules.find(m=>m.id===binding.group);
  return module?[binding.key,`n:${module.base}`]:[binding.key];
}
export function normalizeWorkspace(input={}) {
  const pins=[];
  for(const pin of Array.isArray(input?.pins)?input.pins:[]) {
    if(pins.length>=8)break;
    if(!pin||!groups.includes(pin.group)||!/^n:\d{1,5}$/.test(pin.key)||!pin.label||pin.id==='__type')continue;
    const p={group:pin.group,key:pin.key,id:text(pin.id,100),label:text(pin.label,200),display:'',type:Number.isInteger(pin.type)?pin.type:null};
    const module=modules.find(m=>m.id===p.group);
    if(module){if(!effectTypeControl(p.group).options.some(t=>t.value===p.type))continue;}
    else p.type=null;
    // Pins from an earlier catalog are dropped unless they name a documented control.
    if(!resolveBinding(p,key=>module&&key===`n:${module.base}`?p.type:undefined))continue;
    if(!pins.some(x=>bindingId(x)===bindingId(p)))pins.push(p);
  }
  const savedSearches=[];
  for(const s of Array.isArray(input?.savedSearches)?input.savedSearches:[]) {
    if(savedSearches.length>=20)break;
    if(!s||typeof s.id!=='string'||!s.id||s.id.length>100||typeof s.name!=='string'||!s.name.trim()||savedSearches.some(x=>x.id===s.id))continue;
    savedSearches.push({id:s.id,name:s.name.trim().slice(0,60),filters:normalizeFilters(s.filters)});
  }
  const view=input?.view==='performance'?'controls':input?.view;
  return {schema:1,view:choose(view,['editor','controls','library','settings'],'editor'),zoom:normalizeZoom(input?.zoom),group:choose(input?.group==='EQ'?'AMP':input?.group,groups,'AMP'),fxSearch:text(input?.fxSearch),fxNamed:input?.fxNamed===true,deviceText:input?.deviceText!==false,model:choose(input?.model,deviceModels.map(m=>m.id),deviceModels[0].id),ampOpen:input?.ampOpen===true,filters:normalizeFilters(input?.filters),pins,savedSearches};
}
export function compareSnapshots(a,b) {
  if(!a||!b)return [];
  const rows=[];
  const add=p=>{
    const av=a.values[p.key],bv=b.values[p.key];
    if(av===undefined&&bv===undefined)return;
    rows.push({key:`${p.group}/${p.key}`,group:p.group,label:p.label,a:av,b:bv,aText:av===undefined?'Not captured':formatValue(p,av),bText:bv===undefined?'Not captured':formatValue(p,bv),status:av===undefined?'A missing':bv===undefined?'B missing':av===bv?'Same':'Changed'});
  };
  catalog.parameters.filter(p=>!modules.some(m=>m.id===p.group)).forEach(add);
  for(const m of modules) {
    const at=a.values[`n:${m.base}`],bt=b.values[`n:${m.base}`];
    if(at===undefined&&bt===undefined)continue;
    rows.push({key:`${m.id}/type`,group:m.id,label:'Effect type',a:at,b:bt,aText:at===undefined?'Not captured':effectName(at),bText:bt===undefined?'Not captured':effectName(bt),status:at===undefined?'A missing':bt===undefined?'B missing':at===bt?'Same':'Effect type differs'});
    // The same module address means different things for different effect types.
    if(at!==bt||at===undefined)continue;
    effectControls(m.id,at).forEach(add);
  }
  return rows;
}
