import {validateLibrary} from './model.js';
import {normalizeWorkspace} from './workflows.js';

const uuid=()=>crypto.randomUUID();
const instant=()=>new Date().toISOString();
const label=(value,max,kind)=>{
  if(typeof value!=='string'||!value.trim()||value.length>max)throw Error(`${kind} must contain 1 to ${max} characters.`);
  return value.trim();
};
const findSnapshot=(library,id)=>{
  const snapshot=library.snapshots.find(s=>s.id===id);
  if(!snapshot)throw Error('This snapshot is no longer in the library.');
  return snapshot;
};
const editSnapshot=(input,id,change)=>{
  const library=validateLibrary(input),snapshot=findSnapshot(library,id);
  Object.assign(snapshot,change);
  return validateLibrary(library);
};
export function renameSnapshot(input,id,name) {
  return editSnapshot(input,id,{name:label(name,100,'Snapshot name')});
}
export function duplicateSnapshot(input,id,{createId=uuid,now=instant()}={}) {
  const library=validateLibrary(input),snapshot=findSnapshot(library,id);
  const used=new Set([...library.snapshots.map(s=>s.id),...library.trash.map(t=>t.snapshot.id)]);
  const copy={...snapshot,id:uniqueId(used,createId),name:`${snapshot.name.slice(0,95)} copy`,created:now};
  library.snapshots.unshift(copy);
  return validateLibrary(library);
}
export function parseTags(input) {
  if(typeof input!=='string'||input.length>492)throw Error('Use up to 12 tags, with at most 40 characters per tag.');
  const tags=input.split(',').map(t=>t.trim()).filter(Boolean);
  if(tags.length>12||tags.some(t=>t.length>40))throw Error('Use up to 12 tags, with at most 40 characters per tag.');
  return tags.filter((tag,index)=>tags.findIndex(t=>t.toLocaleLowerCase('en-US')===tag.toLocaleLowerCase('en-US'))===index);
}
export function updateSnapshotMetadata(input,id,{name,tags,collectionIds}) {
  return editSnapshot(input,id,{name:label(name,100,'Snapshot name'),tags,collectionIds});
}
export function createCollection(input,name,{createId=uuid}={}) {
  const library=validateLibrary(input);
  library.collections.push({id:uniqueId(new Set(library.collections.map(c=>c.id)),createId),name:label(name,60,'Collection name')});
  return validateLibrary(library);
}
export function renameCollection(input,id,name) {
  const library=validateLibrary(input),collection=library.collections.find(c=>c.id===id);
  if(!collection)throw Error('This collection is no longer in the library.');
  collection.name=label(name,60,'Collection name');return validateLibrary(library);
}
export function removeCollection(input,id) {
  const library=validateLibrary(input);
  library.collections=library.collections.filter(c=>c.id!==id);
  for(const snapshot of [...library.snapshots,...library.trash.map(t=>t.snapshot)])snapshot.collectionIds=snapshot.collectionIds.filter(c=>c!==id);
  return validateLibrary(library);
}
export function moveToTrash(input,id,{now=instant()}={}) {
  const library=validateLibrary(input),snapshot=findSnapshot(library,id);
  library.trash.unshift({snapshot,deletedAt:now});
  library.snapshots=library.snapshots.filter(s=>s.id!==id);
  return validateLibrary(library);
}
export function restoreSnapshot(input,id) {
  const library=validateLibrary(input),entry=library.trash.find(t=>t.snapshot.id===id);
  if(!entry)throw Error('This snapshot is no longer in Trash.');
  library.snapshots.unshift(entry.snapshot);
  library.trash=library.trash.filter(t=>t.snapshot.id!==id);
  return validateLibrary(library);
}
export function emptyTrash(input) {
  return {...validateLibrary(input),trash:[]};
}
export function filterSnapshotMetadata(snapshots,{tag='',collection=''}={}) {
  return snapshots.filter(s=>(!tag||(s.tags??[]).some(t=>t.toLocaleLowerCase('en-US')===tag.toLocaleLowerCase('en-US')))&&(!collection||(collection==='__unfiled'?!(s.collectionIds??[]).length:(s.collectionIds??[]).includes(collection))));
}
function uniqueId(used,createId) {
  for(let attempt=0;attempt<100;attempt++) {
    const id=createId();
    if(typeof id==='string'&&id.length>0&&id.length<=100&&!used.has(id)){used.add(id);return id;}
  }
  throw Error('Could not allocate a unique local identifier. Try again.');
}
function signature(snapshot) {
  return JSON.stringify([snapshot.name,snapshot.rig,snapshot.created,snapshot.source,[...snapshot.tags].sort(),[...snapshot.collectionIds].sort(),Object.entries(snapshot.values).sort(([a],[b])=>a.localeCompare(b))]);
}
// Merge only local records. A collision must never replace a device capture with demo data.
export function mergeLibraries(localInput,incomingInput,{createId=uuid}={}) {
  const local=validateLibrary(localInput),incoming=validateLibrary(incomingInput);
  const collectionIds=new Set(local.collections.map(c=>c.id)),mapped=new Map();
  for(const collection of incoming.collections) {
    const existing=local.collections.find(c=>c.name.toLocaleLowerCase('en-US')===collection.name.toLocaleLowerCase('en-US'));
    if(existing){mapped.set(collection.id,existing.id);continue;}
    const id=collectionIds.has(collection.id)?uniqueId(collectionIds,createId):collection.id;
    collectionIds.add(id);mapped.set(collection.id,id);local.collections.push({...collection,id});
  }
  const records=new Map([...local.snapshots,...local.trash.map(t=>t.snapshot)].map(s=>[s.id,s]));
  const ids=new Set(records.keys());
  const accept=snapshot=>{
    const s={...snapshot,collectionIds:snapshot.collectionIds.map(id=>mapped.get(id))},existing=records.get(s.id);
    if(existing&&[...records.values()].some(record=>signature(record)===signature(s)))return null;
    if(ids.has(s.id))s.id=uniqueId(ids,createId);
    ids.add(s.id);records.set(s.id,s);return s;
  };
  const additions=incoming.snapshots.map(accept).filter(Boolean);
  const deleted=incoming.trash.map(t=>({...t,snapshot:accept(t.snapshot)})).filter(t=>t.snapshot);
  return validateLibrary({...local,snapshots:[...additions,...local.snapshots],trash:[...deleted,...local.trash],favorites:[...new Set([...local.favorites,...incoming.favorites])],names:{...local.names,...incoming.names}});
}
export function serializeWorkspace(input) {
  return JSON.stringify({kind:'repmek-workspace',schema:1,workspace:normalizeWorkspace(input)},null,2);
}
export function parseWorkspace(content) {
  if(typeof content!=='string'||content.length>262144)throw Error('Workspace files must be smaller than 256 KB.');
  let input;try{input=JSON.parse(content);}catch{throw Error('This file does not contain valid JSON.');}
  if(!input||input.kind!=='repmek-workspace'||input.schema!==1||!input.workspace||typeof input.workspace!=='object'||Array.isArray(input.workspace)||input.workspace.schema!==1)throw Error('Invalid Repmek workspace file.');
  return normalizeWorkspace(input.workspace);
}
