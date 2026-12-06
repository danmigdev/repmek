import {bindingFor,bindingId,resolveBinding} from './workflows.js';

const editable=controls=>controls.filter(p=>p.writable&&p.id!=='__type'&&p.scope!=='global'&&p.active!==false&&p.applicable!==false);
export function captureAudition(controls,read,context,group){
  const parameters=editable(controls);
  if(!parameters.length)throw Error('This block has no available rig parameters to capture.');
  const entries=parameters.map(p=>{
    const value=read(p.key);
    if(!Number.isInteger(value))throw Error(`Waiting for a fresh ${p.label} reading.`);
    return {binding:bindingFor(p,read),value};
  });
  return {context,group,entries};
}
export function sameAuditionControls(a,b){
  return a.context===b.context&&a.group===b.group&&a.entries.length===b.entries.length&&a.entries.every((e,i)=>bindingId(e.binding)===bindingId(b.entries[i].binding));
}
export function auditionMatches(capture,read,context,level){
  return !!capture&&capture.context===context&&capture.entries.every(e=>resolveBinding(e.binding,read,level)&&read(e.binding.key)===e.value);
}
export function planAudition(target,controls,read,context,group,level){
  const current=captureAudition(controls,read,context,group);
  if(!sameAuditionControls(target,current))throw Error('The rig, effect type, or available controls changed. Capture A and B again.');
  return target.entries.map((entry,i)=>{
    const p=resolveBinding(entry.binding,read,level);
    if(!p)throw Error(`${entry.binding.label} is no longer available.`);
    return {binding:entry.binding,from:current.entries[i].value,to:entry.value};
  }).filter(e=>e.from!==e.to);
}

// Device writes are sequential, not atomic. Roll back only our own observed
// values, in the same context, using the caller's guarded write/readback path.
export async function applyAuditionPlan(plan,{read,context,expectedContext,level,edit,verifyTarget=()=>true}){
  const attempted=[];
  let reason='';
  try{
    for(const entry of plan){
      if(context()!==expectedContext)throw Error('The rig context changed during the switch.');
      const p=resolveBinding(entry.binding,read,level);
      if(!p||read(p.key)!==entry.from)throw Error(`${entry.binding.label} changed before the switch completed.`);
      attempted.push(entry);
      if(!await edit(p,entry.to)||context()!==expectedContext||read(p.key)!==entry.to)throw Error(`${p.label} was not confirmed.`);
    }
    // An earlier value can change while a later write awaits its readback.
    // The caller also checks captured controls that required no write.
    if(context()!==expectedContext||!plan.every(entry=>resolveBinding(entry.binding,read,level)&&read(entry.binding.key)===entry.to)||!verifyTarget())throw Error('The rig or compared values changed before the switch was confirmed.');
    return {ok:true,restored:false,remaining:[],changed:plan.length};
  }catch(e){reason=e.message;}
  const remaining=await restoreAuditionPlan(attempted,{read,context,expectedContext,level,edit});
  return {ok:false,restored:!remaining.length,remaining,changed:attempted.length,reason};
}
export async function restoreAuditionPlan(attempted,{read,context,expectedContext,level,edit}){
  const remaining=[];
  for(const entry of [...attempted].reverse()){
    if(context()!==expectedContext){remaining.push(entry);continue;}
    const p=resolveBinding(entry.binding,read,level),current=read(entry.binding.key);
    if(current===entry.from)continue;
    if(!p||current!==entry.to){remaining.push(entry);continue;}
    try{if(!await edit(p,entry.from)||context()!==expectedContext||read(p.key)!==entry.from)remaining.push(entry);}catch{remaining.push(entry);}
  }
  // Recovery is sequential too: keep evidence if a restored value drifts while
  // another restoration is in flight, or if the rig context disappears.
  for(const entry of attempted)if((context()!==expectedContext||!resolveBinding(entry.binding,read,level)||read(entry.binding.key)!==entry.from)&&!remaining.includes(entry))remaining.push(entry);
  return remaining;
}
