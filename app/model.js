// Editor model built only from app/data/midi-spec.json, which transcribes the
// public KEMPER PROFILER MIDI Parameter Documentation. See that file's "source".
import spec from './data/midi-spec.json' with {type:'json'};
export {spec};
export const MAX_VALUE=16383;
// Module parameters whose documented name is not tied to an effect family.
const GENERAL=new Set([3,4,6,7]);
const numeric=(group,page,p,extra={})=>({
  key:`n:${page*128+p.n}`,address:page*128+p.n,kind:'nrpn',id:`${extra.idPrefix??group}.${p.n}`,number:p.n,label:p.label,group,
  min:p.switch?0:p.min??0,max:p.switch?1:p.max??MAX_VALUE,ranged:p.switch===true||p.max!==undefined,
  options:[],writable:true,display:'',scope:extra.scope??'rig',
});
export const modules=spec.modules.map(m=>({id:m.id,page:m.page,base:m.page*128,cc:m.cc}));
export const groups=spec.groups.map(g=>({id:g.id,label:g.label,page:g.page,scope:g.scope}));
export const effectTypes=spec.effectTypes;
const typeParameter=m=>({key:`n:${m.base}`,address:m.base,kind:'nrpn',id:'__type',number:0,label:'Effect type',group:m.id,min:0,max:effectTypes.at(-1).value,ranged:true,options:effectTypes,writable:true,display:'',scope:'rig'});
const moduleParameters=m=>spec.moduleParameters.map(p=>numeric(m.id,m.page,p,{idPrefix:'fx'}));
export const catalog={
  parameters:[
    ...spec.groups.flatMap(g=>g.parameters.map(p=>numeric(g.id,g.page,p,{scope:g.scope}))),
    ...modules.flatMap(m=>[typeParameter(m),...moduleParameters(m)]),
  ],
  effectTypes,modules,
};
export const byKey=new Map(catalog.parameters.map(p=>[p.key,p]));
export const tags=spec.tags.map(t=>({key:`s:${t.n}`,address:t.n,label:t.label}));
export const TAG={rig:'s:1',author:'s:2',amp:'s:10',cabinet:'s:32'};
// How many banks of five Slots each model holds. The MIDI document addresses
// 125 Performances; Kemper's FAQ gives 10 banks for a Player below Level III.
export const deviceModels=[
  {id:'profiler',label:'PROFILER Head, Rack or Stage',short:'KEMPER PROFILER',banks:125,unit:'Performance'},
  {id:'player3',label:'PROFILER Player · Level III',short:'PROFILER PLAYER · LEVEL III',banks:125,unit:'Bank'},
  {id:'player',label:'PROFILER Player · Level I or II',short:'PROFILER PLAYER · LEVEL I–II',banks:10,unit:'Bank'},
];
export const deviceModel=id=>deviceModels.find(m=>m.id===id)??deviceModels[0];
export const fresh=(reading,now=Date.now())=>!!reading && now-reading.at<7000;

export function formatValue(p,value) {
  if (value===undefined||value===null) return '—';
  const option=p.options.find(o=>o.value===value); if(option) return option.label;
  if(p.max===1) return value?'On':'Off';
  return `${value} MIDI`;
}
export function effectName(type) {
  return effectTypes.find(x=>x.value===type)?.label ?? (type===undefined?'Waiting':`Effect ${type}`);
}

// The document lists one address per module with every name it carries across
// effect types. It does not say which names apply to which type, so the only
// link available is the wording: an alternative is "named" for a type when it
// shares a distinctive word with the type's name. This orders and filters the
// display; it never hides an address from "all parameters".
const IGNORED=new Set(['kemper','and','the','at','of','in','to','except','effects','effect']);
const SAME={equalizer:'eq',freq:'frequency'};
export const words=text=>new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(w=>w&&!/^\d+$/.test(w)&&!IGNORED.has(w)).map(w=>SAME[w]??w));
export function nameScore(typeLabel,alternative) {
  const type=words(typeLabel);let score=0;
  for(const word of words(alternative))if(type.has(word))score++;
  return score;
}
// Names are separated by " / "; a slash inside parentheses belongs to one name.
export function alternativesOf(label) {
  const parts=[];let depth=0,start=0;
  for(let i=0;i<label.length;i++){
    if(label[i]==='(')depth++;else if(label[i]===')')depth--;
    else if(depth===0&&label.startsWith(' / ',i)){parts.push(label.slice(start,i));start=i+3;i+=2;}
  }
  return [...parts,label.slice(start)];
}
export function effectControls(module,type) {
  const m=modules.find(m=>m.id===module),typeLabel=type===undefined||type===0?'':effectName(type);
  return moduleParameters(m).map(p=>{
    const scored=alternativesOf(p.label).map((text,order)=>({text,order,score:typeLabel?nameScore(typeLabel,text):0}));
    const score=Math.max(...scored.map(a=>a.score));
    return {...p,alternatives:scored.sort((a,b)=>b.score-a.score||a.order-b.order).map(a=>a.text),general:GENERAL.has(p.number),named:score>0,score,active:true,applicable:true};
  });
}
export function effectTypeControl(module) {
  return typeParameter(modules.find(m=>m.id===module));
}
export function groupControls(group) {
  return catalog.parameters.filter(p=>p.group===group&&!modules.some(m=>m.id===group)).map(p=>({...p,active:true,applicable:true}));
}
// Whether a value may be written to a documented parameter.
export function allowedValue(p,value) {
  return Number.isInteger(value)&&value>=0&&value<=MAX_VALUE&&(p.options.length?p.options.some(o=>o.value===value):value>=p.min&&value<=p.max);
}

export function demoState() {
  const values={};const at=Date.now();
  for(const p of catalog.parameters)values[p.key]={value:p.max===1?0:Math.round((p.min+p.max)/2),at};
  for(const [key,value]of Object.entries({[TAG.rig]:'Midnight bloom',[TAG.author]:'Repmek demo',[TAG.amp]:'Studio clean amplifier',[TAG.cabinet]:'Open back 2 × 12'}))values[key]={value,at};
  [1,70,0,0,97,178,146,193].forEach((type,i)=>{values[`n:${modules[i].base}`]={value:type,at};values[`n:${modules[i].base+3}`]={value:i<2||i>5?1:0,at};});
  values['n:1284']={value:6200,at};
  return {connected:false,transport:'demo',values,rendered:{},last_rx:0,sent:0,received:0};
}

function snapshotValues(input,strict) {
  if(Object.keys(input).length>1800)throw Error('Snapshot too large.');
  const values={};
  for(const [key,value]of Object.entries(input)){
    const p=byKey.get(key);
    const valid=!!p&&allowedValue(p,value);
    if(!valid){if(strict)throw Error(p?`Value outside range: ${p.label}`:`Invalid parameter: ${key}`);continue;}
    values[key]=value;
  }
  return values;
}
export function validateLibrary(input,{strict=true}={}) {
  if(!input||input.schema!==1||!Array.isArray(input.snapshots)||input.snapshots.length>500||!Array.isArray(input.favorites)||input.favorites.length>625)throw Error('Invalid Repmek library format.');
  const rawCollections=input.collections??[];
  if(!Array.isArray(rawCollections)||rawCollections.length>50)throw Error('The library supports up to 50 collections.');
  const collectionIds=new Set(),collectionNames=new Set();
  const collections=rawCollections.map(c=>{
    if(!c||typeof c.id!=='string'||!c.id||c.id==='__unfiled'||c.id.length>100||collectionIds.has(c.id)||typeof c.name!=='string'||!c.name.trim()||c.name.length>60||collectionNames.has(c.name.trim().toLocaleLowerCase('en-US')))throw Error('Invalid or duplicate collection.');
    collectionIds.add(c.id);collectionNames.add(c.name.trim().toLocaleLowerCase('en-US'));return {id:c.id,name:c.name.trim()};
  });
  const ids=new Set();
  const snapshot=s=>{
    if(!s||typeof s.id!=='string'||!s.id||s.id.length>100||ids.has(s.id)||typeof s.name!=='string'||!s.name.trim()||s.name.length>100||typeof s.values!=='object'||!s.values||Array.isArray(s.values))throw Error('Invalid or duplicate snapshot.');
    // 'player' is the name earlier libraries used for a capture from a device.
    if(s.source!==undefined&&!['device','player','demo'].includes(s.source))throw Error('Invalid snapshot source.');
    if(s.created!==undefined&&(typeof s.created!=='string'||s.created.length>100))throw Error('Invalid snapshot date.');
    const rawTags=s.tags??[],rawMemberships=s.collectionIds??[];
    if(!Array.isArray(rawTags)||rawTags.length>12||rawTags.some(t=>typeof t!=='string'||!t.trim()||t.length>40||t.includes(',')))throw Error('Use up to 12 tags, with at most 40 characters per tag and no commas.');
    const tags=[];for(const tag of rawTags)if(!tags.some(t=>t.toLocaleLowerCase('en-US')===tag.trim().toLocaleLowerCase('en-US')))tags.push(tag.trim());
    if(!Array.isArray(rawMemberships)||rawMemberships.length>20||rawMemberships.some(id=>typeof id!=='string'||!collectionIds.has(id)))throw Error('Invalid snapshot collection.');
    ids.add(s.id);
    return {id:s.id,name:s.name.trim(),rig:typeof s.rig==='string'?s.rig.slice(0,100):'',created:typeof s.created==='string'?s.created:'',values:snapshotValues(s.values,strict),source:['device','player'].includes(s.source)?'device':'demo',tags,collectionIds:[...new Set(rawMemberships)]};
  };
  const snapshots=input.snapshots.map(snapshot),rawTrash=input.trash??[];
  if(!Array.isArray(rawTrash)||rawTrash.length>100)throw Error('Trash can hold up to 100 snapshots. Restore items or empty it before deleting more.');
  const trash=rawTrash.map(entry=>{
    if(!entry||typeof entry.deletedAt!=='string'||entry.deletedAt.length>40||!Number.isFinite(Date.parse(entry.deletedAt)))throw Error('Invalid trash entry.');
    return {snapshot:snapshot(entry.snapshot),deletedAt:entry.deletedAt};
  });
  const favorites=[...new Set(input.favorites)];if(favorites.some(n=>!Number.isInteger(n)||n<1||n>625))throw Error('Invalid favorites.');
  if(input.names!==undefined&&(!input.names||typeof input.names!=='object'||Array.isArray(input.names)))throw Error('Invalid slot labels.');
  const names={};for(const[k,v]of Object.entries(input.names??{})){if(!/^\d+$/.test(k)||Number(k)<1||Number(k)>625||typeof v!=='string'||v.length>100)throw Error('Invalid slot label.');names[k]=v;}
  return {schema:1,snapshots,favorites,names,collections,trash};
}
export const emptyLibrary=()=>({schema:1,snapshots:[],favorites:[],names:{},collections:[],trash:[]});
