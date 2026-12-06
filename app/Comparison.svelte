<script>
  import {compareSnapshots} from './workflows.js';
  let {snapshots,a=$bindable(''),b=$bindable(''),onclose=()=>{}}=$props();
  let differences=$state(true);
  let left=$derived(snapshots.find(s=>s.id===a)),right=$derived(snapshots.find(s=>s.id===b));
  let rows=$derived(compareSnapshots(left,right));
  let changed=$derived(rows.filter(row=>row.status!=='Same'));
</script>

<section class="comparison-panel" aria-label="Parameter comparison">
  <div class="section-heading"><div><span class="eyebrow">SAVED PARAMETERS</span><h2>Compare snapshots</h2></div><button onclick={onclose}>Close comparison</button></div>
  <p>Inspect captured values side by side. Selecting snapshots here sends no device messages.</p>
  <div class="comparison-selectors">
    <label>Snapshot A<select aria-label="Snapshot A" bind:value={a}><option value="">Choose snapshot A</option>{#each snapshots as s}<option value={s.id}>{s.name} · {s.source==='demo'?'Demo':'Device'}</option>{/each}</select></label>
    <label>Snapshot B<select aria-label="Snapshot B" bind:value={b}><option value="">Choose snapshot B</option>{#each snapshots as s}<option value={s.id}>{s.name} · {s.source==='demo'?'Demo':'Device'}</option>{/each}</select></label>
  </div>
  {#if left&&right}
    <div class="comparison-summary"><span>{changed.length} {changed.length===1?'difference':'differences'} / {rows.length} captured controls</span><label class="subtle-check"><input type="checkbox" bind:checked={differences}>Differences only</label></div>
    {#if left.source!==right.source}<p class="caption">Comparing a demo snapshot with a device snapshot. Their sources remain separate.</p>{/if}
    <div class="comparison-rows">
      {#each (differences?changed:rows) as row (row.key)}
        <article class="comparison-row" data-testid="comparison-row" class:changed={row.status!=='Same'}>
          <div><span class="eyebrow">{row.group}</span><h3>{row.label}</h3><span class="comparison-status">{row.status}</span></div>
          <div><span class="comparison-side">A · {left.source==='demo'?'Demo':'Device'}</span><strong>{row.aText}</strong>{#if row.a!==undefined&&!row.aText.includes('MIDI')}<small>MIDI {row.a}</small>{/if}</div>
          <div><span class="comparison-side">B · {right.source==='demo'?'Demo':'Device'}</span><strong>{row.bText}</strong>{#if row.b!==undefined&&!row.bText.includes('MIDI')}<small>MIDI {row.b}</small>{/if}</div>
        </article>
      {/each}
    </div>
    {#if differences&&!changed.length}<p class="empty-state">No differences in the captured controls.</p>{/if}
    <p class="caption">Missing values are not assumed equal. Different effect types are listed separately; their parameter addresses are not compared. Snapshots do not contain audio profiles.</p>
  {:else}<p class="empty-state">Choose two saved snapshots to compare their parameters.</p>{/if}
</section>
