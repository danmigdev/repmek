import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyLibrary,validateLibrary} from '../app/model.js';
import {renameSnapshot,duplicateSnapshot,parseTags,updateSnapshotMetadata,createCollection,renameCollection,removeCollection,moveToTrash,restoreSnapshot,emptyTrash,filterSnapshotMetadata,mergeLibraries,serializeWorkspace,parseWorkspace} from '../app/library.js';

const snapshot=(id='a',source='device')=>({id,name:'Studio clean',rig:'Current rig',created:'2026-09-11T10:00:00.000Z',source,values:{'n:1284':6200}});
const fixture=()=>({...emptyLibrary(),snapshots:[snapshot()]});
const now='2026-09-11T11:00:00.000Z';

test('Legacy schema 1 libraries gain empty organization fields without changing captured values or source',()=>{
  const library=validateLibrary({schema:1,snapshots:[snapshot()],favorites:[1],names:{1:'Studio'}});
  assert.deepEqual(library.collections,[]);assert.deepEqual(library.trash,[]);
  assert.deepEqual(library.snapshots[0].tags,[]);assert.deepEqual(library.snapshots[0].collectionIds,[]);
  assert.deepEqual(library.snapshots[0].values,{'n:1284':6200});assert.equal(library.snapshots[0].source,'device');
  assert.equal(validateLibrary({...fixture(),snapshots:[{...snapshot(),source:undefined}]}).snapshots[0].source,'demo');
});

test('Imported library metadata rejects invalid sources, references, oversized data and active/trash collisions',()=>{
  const invalid=s=>({...fixture(),snapshots:[{...snapshot(),...s}]});
  for(const s of [{source:'hardware'},{tags:['a'.repeat(41)]},{tags:Array(13).fill('tag')},{tags:['clean,ambient']},{collectionIds:['unknown']},{id:''}])assert.throws(()=>validateLibrary(invalid(s)));
  assert.throws(()=>validateLibrary({...fixture(),collections:[{id:'one',name:'Clean'},{id:'two',name:'clean'}]}),/collection/);
  assert.throws(()=>validateLibrary({...fixture(),collections:[{id:'__unfiled',name:'Reserved'}]}),/collection/);
  assert.throws(()=>validateLibrary({...fixture(),trash:[{snapshot:snapshot(),deletedAt:now}]}),/snapshot/);
  assert.throws(()=>validateLibrary({...fixture(),trash:[{snapshot:snapshot('b'),deletedAt:'not a date'}]}),/trash/);
  assert.throws(()=>validateLibrary({...fixture(),names:[]}),/labels/);
});

test('Rename, duplicate and metadata changes preserve parameter captures and original source without mutation',()=>{
  const original=fixture(),renamed=renameSnapshot(original,'a','  Clean rhythm  ');
  assert.equal(renamed.snapshots[0].name,'Clean rhythm');assert.equal(original.snapshots[0].name,'Studio clean');
  const duplicated=duplicateSnapshot(renamed,'a',{createId:()=> 'copy',now});
  assert.equal(duplicated.snapshots.length,2);assert.equal(duplicated.snapshots[0].name,'Clean rhythm copy');
  assert.equal(duplicated.snapshots[0].source,'device');assert.deepEqual(duplicated.snapshots[0].values,original.snapshots[0].values);
  duplicated.snapshots[0].values['n:1284']=1000;assert.equal(duplicated.snapshots[1].values['n:1284'],6200);
  const collected=createCollection(original,'Studio',{createId:()=> 'studio'});
  const edited=updateSnapshotMetadata(collected,'a',{name:'Clean',tags:parseTags('Clean, ambient, clean, '),collectionIds:['studio']});
  assert.deepEqual(edited.snapshots[0].tags,['Clean','ambient']);assert.equal(edited.snapshots[0].source,'device');
  assert.deepEqual(filterSnapshotMetadata(edited.snapshots,{tag:'clean',collection:'studio'}).map(s=>s.id),['a']);
  assert.equal(filterSnapshotMetadata(edited.snapshots,{collection:'__unfiled'}).length,0);
  assert.throws(()=>renameSnapshot(original,'a',' '),/Snapshot name/);assert.throws(()=>parseTags('t'.repeat(41)),/12 tags/);
  assert.throws(()=>duplicateSnapshot(original,'a',{createId:()=> 'a'}),/unique local identifier/);
});

test('Recoverable deletion keeps complete snapshots and collection membership, rejects full Trash and restores exact data',()=>{
  const original=updateSnapshotMetadata(createCollection(fixture(),'Stage',{createId:()=> 'stage'}),'a',{name:'Clean',tags:['rhythm'],collectionIds:['stage']});
  const deleted=moveToTrash(original,'a',{now});
  assert.equal(deleted.snapshots.length,0);assert.deepEqual(deleted.trash[0].snapshot,original.snapshots[0]);
  assert.equal(original.snapshots.length,1);assert.equal(deleted.trash[0].deletedAt,now);
  const restored=restoreSnapshot(deleted,'a');assert.deepEqual(restored,original);
  const renamed=renameCollection(deleted,'stage','Live');assert.equal(renamed.collections[0].name,'Live');
  const unfiled=removeCollection(renamed,'stage');assert.deepEqual(unfiled.trash[0].snapshot.collectionIds,[]);
  assert.equal(restoreSnapshot(unfiled,'a').snapshots[0].source,'device');
  assert.equal(emptyTrash(deleted).trash.length,0);assert.equal(deleted.trash.length,1);
  const full={...fixture(),trash:Array.from({length:100},(_,i)=>({snapshot:snapshot(`trash-${i}`),deletedAt:now}))};
  assert.throws(()=>moveToTrash(full,'a',{now}),/Trash can hold/);assert.equal(full.snapshots.length,1);
  const fullLibrary={...deleted,snapshots:Array.from({length:500},(_,i)=>snapshot(`full-${i}`))};
  assert.throws(()=>restoreSnapshot(fullLibrary,'a'),/library format/);assert.equal(fullLibrary.trash.length,1);
});

test('Library merge remaps conflicting IDs and memberships, preserves device and demo captures and is repeatable',()=>{
  let local=createCollection(fixture(),'Stage',{createId:()=> 'shared'});
  local=updateSnapshotMetadata(local,'a',{name:'Device clean',tags:['live'],collectionIds:['shared']});
  let incoming=createCollection({...emptyLibrary(),snapshots:[snapshot('a','demo'),snapshot('deleted','demo')]},'Studio',{createId:()=> 'shared'});
  incoming=updateSnapshotMetadata(incoming,'a',{name:'Demo clean',tags:['demo'],collectionIds:['shared']});
  incoming=moveToTrash(incoming,'deleted',{now});incoming.favorites=[2];incoming.names={2:'Demo slot'};
  let count=0;const options={createId:()=>`fresh-${++count}`};
  const merged=mergeLibraries(local,incoming,options);
  assert.equal(merged.snapshots.length,2);assert.equal(merged.trash.length,1);assert.equal(merged.collections.length,2);
  const captured=merged.snapshots.find(s=>s.source==='device'),demo=merged.snapshots.find(s=>s.source==='demo');
  assert.equal(captured.id,'a');assert.notEqual(demo.id,'a');assert.deepEqual(captured.collectionIds,['shared']);
  assert.equal(merged.collections.find(c=>c.id===demo.collectionIds[0]).name,'Studio');
  assert.equal(merged.trash[0].snapshot.source,'demo');assert.deepEqual(merged.favorites,[2]);assert.equal(merged.names[2],'Demo slot');
  assert.deepEqual(mergeLibraries(merged,incoming,options),merged);
  assert.equal(local.snapshots.length,1);assert.equal(local.collections.length,1);
});

test('Importing an older active copy does not silently revive a snapshot retained in Trash',()=>{
  const original=fixture(),deleted=moveToTrash(original,'a',{now});
  assert.deepEqual(mergeLibraries(deleted,original),deleted);
});

test('Workspace transfer accepts normalized display preferences only and rejects library files or oversized input',()=>{
  const text=serializeWorkspace({view:'library',group:'CAB',zoom:85,filters:{query:'clean'},connected:true,values:{'n:1284':1000}});
  const workspace=parseWorkspace(text);
  assert.equal(workspace.view,'library');assert.equal(workspace.group,'CAB');assert.equal(workspace.filters.query,'clean');
  assert(!('connected' in workspace));assert(!('values' in workspace));
  assert.throws(()=>parseWorkspace(JSON.stringify(fixture())),/workspace file/);
  assert.throws(()=>parseWorkspace('broken'),/valid JSON/);
  assert.throws(()=>parseWorkspace('x'.repeat(262145)),/256 KB/);
  assert.throws(()=>parseWorkspace(JSON.stringify({kind:'repmek-workspace',schema:1,workspace:{schema:2}})),/workspace file/);
});
