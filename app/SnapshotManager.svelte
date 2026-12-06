<script>
  import {createCollection,renameCollection,removeCollection,duplicateSnapshot,updateSnapshotMetadata,parseTags,moveToTrash,restoreSnapshot,emptyTrash,filterSnapshotMetadata} from './library.js';

  // onpersist is synchronous and returns false if browser storage could not be saved.
  let {library=$bindable(),snapshots=undefined,onpersist=()=>true,onpreview=()=>{},oncompare=()=>{},canPreview=true,previewLabel='Open preview'}=$props();
  let tag=$state(''),collection=$state(''),collectionName=$state(''),collectionRename=$state('');
  let editingId=$state(''),draftName=$state(''),draftTags=$state(''),draftCollections=$state([]);
  let message=$state(''),error=$state(''),showTrash=$state(false),confirmEmpty=$state(false),undoId=$state('');
  let collections=$derived(library.collections??[]),trash=$derived(library.trash??[]);
  let tags=$derived([...new Map(library.snapshots.flatMap(s=>s.tags??[]).map(t=>[t.toLocaleLowerCase('en-US'),t])).values()].sort((a,b)=>a.localeCompare(b)));
  let visible=$derived(filterSnapshotMetadata(snapshots??library.snapshots,{tag,collection}));
  let selectedCollection=$derived(collections.find(c=>c.id===collection));

  function commit(action,success) {
    error='';message='';const previous=library;
    try {
      library=action();
      if(onpersist()===false){library=previous;throw Error('The library could not be saved. No local changes were kept.');}
      message=success;return true;
    }catch(e){library=previous;error=e instanceof Error?e.message:String(e);return false;}
  }
  function edit(snapshot) {
    editingId=snapshot.id;draftName=snapshot.name;draftTags=(snapshot.tags??[]).join(', ');draftCollections=[...(snapshot.collectionIds??[])];error='';
  }
  function saveMetadata(event,id) {
    event.preventDefault();
    if(commit(()=>updateSnapshotMetadata(library,id,{name:draftName,tags:parseTags(draftTags),collectionIds:draftCollections}),'Snapshot details saved.'))editingId='';
  }
  function trashSnapshot(snapshot) {
    if(commit(()=>moveToTrash(library,snapshot.id),`“${snapshot.name}” moved to Trash. You can restore it at any time.`)){undoId=snapshot.id;if(editingId===snapshot.id)editingId='';}
  }
  function restore(id) {
    if(commit(()=>restoreSnapshot(library,id),'Snapshot restored to the library.')&&undoId===id)undoId='';
  }
  function addCollection(event) {
    event.preventDefault();
    if(commit(()=>createCollection(library,collectionName),'Collection created.'))collectionName='';
  }
  function renameSelected(event) {
    event.preventDefault();
    commit(()=>renameCollection(library,collection,collectionRename),'Collection renamed.');
  }
  function removeSelected() {
    if(commit(()=>removeCollection(library,collection),'Collection removed. Its snapshots remain in the library.')){collection='';collectionRename='';}
  }
</script>

<section class="snapshot-manager" aria-label="Snapshot library">
  <div class="organizer-filters">
    <label>Collection<select aria-label="Filter by collection" bind:value={collection} onchange={event=>collectionRename=collections.find(c=>c.id===event.currentTarget.value)?.name??''}><option value="">All collections</option><option value="__unfiled">Unfiled snapshots</option>{#each collections as c}<option value={c.id}>{c.name}</option>{/each}</select></label>
    <label>Tag<select aria-label="Filter by tag" bind:value={tag}><option value="">All tags</option>{#each tags as t}<option value={t}>{t}</option>{/each}</select></label>
    {#if tag||collection}<button onclick={()=>{tag='';collection='';}}>Clear organization filters</button>{/if}
    <button class:active={showTrash} aria-expanded={showTrash} onclick={()=>showTrash=!showTrash}>Trash ({trash.length})</button>
  </div>
  <details class="organize-panel">
    <summary>Manage collections</summary>
    <p>Collections organize local parameter snapshots. A snapshot can belong to more than one collection.</p>
    <form class="collection-form" onsubmit={addCollection}><input aria-label="New collection name" placeholder="New collection name" maxlength="60" bind:value={collectionName}><button type="submit" disabled={!collectionName.trim()||collections.length>=50}>Create collection</button></form>
    {#if selectedCollection}<form class="collection-form" onsubmit={renameSelected}><input aria-label="Rename selected collection" maxlength="60" bind:value={collectionRename}><button type="submit" disabled={!collectionRename.trim()}>Rename collection</button><button type="button" onclick={removeSelected}>Remove collection</button></form><p class="helper">Removing a collection keeps all its snapshots. Select another collection above to edit it.</p>{/if}
  </details>
  {#if error}<p class="manager-error" role="alert">{error}</p>{/if}
  {#if message}<div class="manager-message" role="status"><span>{message}</span>{#if undoId&&trash.some(t=>t.snapshot.id===undoId)}<button onclick={()=>restore(undoId)}>Undo delete</button>{/if}</div>{/if}
  <div class="section-heading"><h3>Snapshots <span class="count">{visible.length} / {library.snapshots.length}</span></h3><span>Local parameter captures</span></div>
  <div class="snapshot-grid">
    {#each visible as s (s.id)}
      <article class="snapshot-card">
        <div class="snapshot-top"><span class="snapshot-icon" aria-hidden="true">▤</span><span class="demo-tag">{s.source==='demo'?'DEMO':'PLAYER'}</span></div>
        <h3>{s.name}</h3><p>{s.rig||'Rig parameters'}</p>
        <small>{Object.keys(s.values).length} parameters{s.created&&Number.isFinite(Date.parse(s.created))?` · ${new Date(s.created).toLocaleDateString('en-US')}`:''}</small>
        {#if s.tags?.length||s.collectionIds?.length}<div class="metadata-chips">{#each s.tags??[] as t}<span class="tag-chip">#{t}</span>{/each}{#each s.collectionIds??[] as id}<span class="collection-chip">{collections.find(c=>c.id===id)?.name??''}</span>{/each}</div>{/if}
        <div class="snapshot-actions"><button onclick={()=>onpreview(s)} disabled={!canPreview}>{previewLabel}</button><button aria-label={`Compare ${s.name}`} onclick={()=>oncompare(s)}>Compare</button></div>
        <div class="snapshot-tools"><button aria-label={`Edit details for ${s.name}`} onclick={()=>editingId===s.id?editingId='':edit(s)}>Edit details</button><button aria-label={`Duplicate ${s.name}`} onclick={()=>commit(()=>duplicateSnapshot(library,s.id),'Snapshot duplicated with its original capture source.')}>Duplicate</button><button aria-label={`Delete ${s.name}`} onclick={()=>trashSnapshot(s)}>Delete</button></div>
        {#if editingId===s.id}
          <form class="snapshot-details" onsubmit={event=>saveMetadata(event,s.id)}>
            <label>Name<input aria-label={`Snapshot name for ${s.name}`} maxlength="100" bind:value={draftName}></label>
            <label>Tags<input aria-label={`Tags for ${s.name}`} placeholder="Clean, ambient, studio" maxlength="492" bind:value={draftTags}></label><p class="helper">Separate tags with commas. Up to 12 tags per snapshot.</p>
            {#if collections.length}<fieldset><legend>Collections</legend>{#each collections as c}<label class="collection-option"><input type="checkbox" value={c.id} bind:group={draftCollections}>{c.name}</label>{/each}</fieldset>{:else}<p class="helper">Create a collection above to organize this snapshot.</p>{/if}
            <div class="snapshot-actions"><button type="submit" class="primary" disabled={!draftName.trim()}>Save details</button><button type="button" onclick={()=>editingId=''}>Cancel</button></div>
          </form>
        {/if}
      </article>
    {/each}
  </div>
  {#if !visible.length}<div class="empty-state">{library.snapshots.length?'No snapshots match these filters.':'No snapshots yet. Save the current rig parameters to find them here.'}</div>{/if}
  {#if showTrash}
    <section class="trash-panel" aria-label="Deleted snapshots">
      <div class="section-heading"><h3>Trash <span class="count">{trash.length} / 100</span></h3>{#if trash.length}<button onclick={()=>confirmEmpty=true}>Empty Trash</button>{/if}</div>
      <p>Deleted snapshots stay here until you restore them or empty Trash. Library exports include Trash.</p>
      {#if confirmEmpty&&trash.length}<div class="empty-confirmation" role="alert"><p>Permanently delete all {trash.length} snapshots in Trash? This cannot be undone.</p><div class="snapshot-actions"><button onclick={()=>confirmEmpty=false}>Cancel</button><button onclick={()=>{if(commit(()=>emptyTrash(library),'Trash emptied.')){confirmEmpty=false;undoId='';}}}>Empty Trash permanently</button></div></div>{/if}
      {#each trash as entry (entry.snapshot.id)}<article class="trash-item"><div><h4>{entry.snapshot.name}</h4><p>{entry.snapshot.source==='demo'?'DEMO':'PLAYER'} · Deleted {new Date(entry.deletedAt).toLocaleDateString('en-US')}</p></div><button aria-label={`Restore ${entry.snapshot.name}`} onclick={()=>restore(entry.snapshot.id)}>Restore</button></article>{:else}<div class="empty-state">Trash is empty.</div>{/each}
    </section>
  {/if}
</section>

<style>
  .snapshot-manager{min-width:0}.organizer-filters{display:flex;align-items:end;gap:14px;flex-wrap:wrap;margin:22px 0 16px}.organizer-filters label{display:grid;gap:9px;font-size:20px;flex:1 1 190px;min-width:0}.organizer-filters select{width:100%;min-width:0}.organizer-filters>button{flex:0 1 auto}.organizer-filters>button.active{border-color:var(--accent,#e9b871)}
  .organize-panel,.trash-panel{border:1px solid var(--line,#343a40);background:var(--panel,#1d2227);border-radius:12px;padding:18px;margin:18px 0}.organize-panel summary{font-size:22px;cursor:pointer;min-height:32px}.organize-panel p,.trash-panel>p{font-size:20px;line-height:1.5;color:var(--muted,#9ba4ab)}.collection-form{display:flex;gap:12px;flex-wrap:wrap;margin:14px 0}.collection-form input{flex:1 1 250px;min-width:0}.collection-form button{flex:0 1 auto}
  .manager-error,.manager-message{font-size:22px;line-height:1.5;padding:15px 18px;border-radius:10px}.manager-error{background:#422b2c;color:#ffc2b5;border:1px solid #78504b}.manager-message{display:flex;gap:15px;align-items:center;justify-content:space-between;background:#28352e;color:#d2e9d7}.manager-message span{min-width:0}.manager-message button{flex-shrink:0}
  .metadata-chips{display:flex;flex-wrap:wrap;gap:7px;margin:16px 0 8px}.metadata-chips span{font-size:18px;line-height:1.4;overflow-wrap:anywhere;border-radius:5px;padding:4px 9px}.tag-chip{color:#e9c994;background:#373028}.collection-chip{color:#b5d1db;background:#25323a}.snapshot-tools{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.snapshot-tools button{font-size:20px;min-height:44px;flex:1 1 auto}.snapshot-details{border-top:1px solid var(--line,#343a40);padding-top:20px;margin-top:20px;min-width:0}.snapshot-details>label{display:grid;gap:9px;font-size:22px;margin-bottom:15px}.snapshot-details input:not([type=checkbox]){width:100%;min-width:0}.snapshot-details .helper,.organize-panel .helper{font-size:18px;line-height:1.5;color:var(--muted,#9ba4ab)}fieldset{border:1px solid var(--line,#343a40);border-radius:8px;padding:10px 14px;margin:18px 0;min-width:0}legend{font-size:20px;padding:0 5px}.collection-option{display:flex;align-items:center;gap:12px;font-size:20px;line-height:1.5;padding:8px 0;overflow-wrap:anywhere}.collection-option input{width:22px;height:22px;accent-color:var(--accent,#e9b871);flex-shrink:0}
  .trash-item{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:18px 0;border-top:1px solid var(--line,#343a40)}.trash-item>div{min-width:0}.trash-item h4{font-size:24px;margin:0 0 8px;overflow-wrap:anywhere}.trash-item p{font-size:18px;color:var(--muted,#9ba4ab);margin:0}.trash-item button{flex-shrink:0}.empty-confirmation{border:1px solid #795645;background:#382d27;border-radius:10px;padding:16px;margin:18px 0}.empty-confirmation p{font-size:22px;line-height:1.5;margin-top:0}
  @media(max-width:620px){.organizer-filters{gap:10px}.organizer-filters label{flex-basis:100%}.organizer-filters>button{flex:1}.collection-form{flex-direction:column}.collection-form input{flex:auto;width:100%}.manager-message{align-items:start;flex-direction:column}.snapshot-tools button{flex:1 1 100px}.trash-item{align-items:start;flex-wrap:wrap}.trash-item button{width:100%}.organize-panel,.trash-panel{padding:14px}}
</style>
