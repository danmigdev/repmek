<script>
  import {formatValue} from './model.js';
  // "rendered" is the text the device itself returned for the current value.
  let {parameter:p,value=undefined,rendered='',disabled=false,pending=false,variant='knob',onchange=()=>{}}=$props();
  let draft=$state(undefined);
  let numberInput=$state();
  let drag=null;
  let rotation=$derived(-135+Math.max(0,Math.min(1,((draft??p.min)-p.min)/(p.max-p.min||1)))*270);
  let title=$derived(p.alternatives?.[0]??p.label);
  let others=$derived(p.alternatives?.slice(1)??[]);
  let shown=$derived(rendered&&draft===value?rendered:formatValue(p,draft));
  $effect(()=>{draft=value;if(disabled)drag=null;});
  function commit(){if(!disabled&&draft!==undefined&&Number(draft)!==value)onchange(p,Number(draft));}
  function commitNumber(event){
    const input=event.currentTarget,n=input.valueAsNumber;
    if(Number.isInteger(n)&&n>=p.min&&n<=p.max){draft=n;commit();}
    else input.value=String(value??'');
  }
  function step(offset){
    if(disabled||value===undefined)return;
    const next=Math.max(p.min,Math.min(p.max,value+offset));
    if(next!==value)onchange(p,next);
  }
  function startDrag(event){
    if(disabled||value===undefined||event.button!==0)return;
    event.preventDefault();event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,value:draft};
  }
  function moveDrag(event){
    if(!drag||drag.id!==event.pointerId||disabled)return;
    const fine=event.shiftKey||event.ctrlKey||event.metaKey;
    const delta=drag.y-event.clientY+(variant==='fader'?0:event.clientX-drag.x);
    drag.value=Math.max(p.min,Math.min(p.max,drag.value+delta*(p.max-p.min)/(fine?2200:220)));
    drag.x=event.clientX;drag.y=event.clientY;draft=Math.round(drag.value);
  }
  function finishDrag(event,cancel=false){
    if(!drag||drag.id!==event.pointerId)return;
    drag=null;
    if(cancel)draft=value;else commit();
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  }
</script>
<div class="control" class:pending class:unavailable={disabled} class:rotary={!p.options.length&&p.max!==1} class:fader-control={variant==='fader'} class:type-control={p.id==='__type'}>
  <span class="control-label" title={p.label}>{title}</span>
  {#if others.length&&variant!=='fader'}<span class="control-alternatives" title="Other documented names for this address">{others.join(' · ')}</span>{/if}
  {#if p.options.length}
    <select aria-label={p.label} {disabled} value={draft??''} onchange={e=>onchange(p,Number(e.currentTarget.value))}>
      {#if draft===undefined||!p.options.some(o=>o.value===draft)}<option value="">{draft===undefined?'Waiting':`Value ${draft}`}</option>{/if}
      {#each p.options as option}<option value={option.value}>{option.label}</option>{/each}
    </select>
  {:else if p.max===1}
    <button type="button" class="switch" aria-label={p.label} aria-pressed={!!draft} {disabled} onclick={()=>onchange(p,draft?0:1)}>{draft===undefined?'—':draft?'On':'Off'}</button>
  {:else}
    <div class="dial" class:fader={variant==='fader'} style:--rotation={`${rotation}deg`} style:--sweep={`${rotation+135}deg`} style:--position={`${(rotation+135)/270*100}%`}>
      {#if variant==='fader'}<span class="fader-rail" aria-hidden="true"><span class="fader-thumb"></span></span>{:else}<span class="dial-track" aria-hidden="true"></span><span class="dial-body" aria-hidden="true"><span class="dial-indicator"></span></span>{/if}
      <input class="dial-input" aria-label={p.label} aria-valuetext={shown} aria-orientation={variant==='fader'?'vertical':undefined} aria-describedby="control-help" type="range" min={p.min} max={p.max} step="1" value={draft??p.min} {disabled}
        onpointerdown={startDrag} onpointermove={moveDrag} onpointerup={e=>finishDrag(e)} onpointercancel={e=>finishDrag(e,true)} onlostpointercapture={e=>finishDrag(e,true)}
        onkeydown={e=>{if(e.key==='Escape'&&drag){e.preventDefault();finishDrag({pointerId:drag.id,currentTarget:e.currentTarget},true);}}}
        oninput={e=>{draft=Number(e.currentTarget.value);}} onchange={commit}/>
    </div>
    <button class="control-value" type="button" aria-label={`Enter ${p.label} MIDI value`} title="Enter exact MIDI value" {disabled} onclick={()=>{numberInput?.focus();numberInput?.select();}}>{shown}</button>
    <div class="control-scale stepped"><button type="button" class="step" aria-label={`Decrease ${p.label} by one`} disabled={disabled||value===undefined||value<=p.min} onclick={()=>step(-1)}>−</button><label><span>MIDI</span><input bind:this={numberInput} class="precise-value" type="number" aria-label={`${p.label} MIDI value`} min={p.min} max={p.max} step="1" value={draft??''} {disabled} onchange={commitNumber}></label><button type="button" class="step" aria-label={`Increase ${p.label} by one`} disabled={disabled||value===undefined||value>=p.max} onclick={()=>step(1)}>+</button></div>
  {/if}
</div>

<style>
  .control-alternatives{display:block;max-width:100%;color:var(--muted);font-size:16px;line-height:1.35;text-align:center;overflow-wrap:anywhere;}
  .stepped{display:flex;align-items:end;justify-content:center;gap:4px;}
  .stepped label{display:flex;flex-direction:column;align-items:center;gap:4px;flex:0 1 104px;min-width:66px;}
  .stepped label input{width:100%;}
  .stepped .step{flex:0 0 auto;min-width:34px;padding:6px 0;font-size:20px;line-height:1;}
</style>
