import {test} from 'node:test';
import assert from 'node:assert/strict';
import {byKey} from '../app/model.js';
import {captureAudition,sameAuditionControls,auditionMatches,planAudition,applyAuditionPlan,restoreAuditionPlan} from '../app/audition.js';

test('A/B captures only current rig parameters and rejects stale or changed contexts',()=>{
  const gain=byKey.get('n:1284'),volume=byKey.get('n:16256');
  const a=captureAudition([gain,volume],()=>1638,'rig-a','AMP');
  assert.equal(a.entries.length,1);
  assert.throws(()=>captureAudition([gain],()=>undefined,'rig-a','AMP'),/fresh/);
  assert.throws(()=>planAudition(a,[gain],()=>2000,'rig-b','AMP',3),/changed/);
  const b=captureAudition([gain],()=>2000,'rig-a','AMP');
  assert(sameAuditionControls(a,b));
  assert.equal(planAudition(a,[gain],()=>2000,'rig-a','AMP',3)[0].to,1638);
});

test('A/B confirms sequential writes and restores attempted values after partial failure',async()=>{
  const controls=['n:1284','n:1287'].map(k=>byKey.get(k));
  const values=Object.fromEntries(controls.map(p=>[p.key,1000]));
  const read=k=>values[k],target=captureAudition(controls,()=>2000,'rig','AMP');
  const plan=planAudition(target,controls,read,'rig','AMP',3);
  let writes=0;
  const result=await applyAuditionPlan(plan,{read,context:()=>'rig',expectedContext:'rig',level:3,edit:async(p,v)=>{values[p.key]=v;return ++writes!==2;}});
  assert.equal(result.ok,false);assert.equal(result.restored,true);
  assert.deepEqual(Object.values(values),[1000,1000]);
});

test('A/B leaves unrelated external values untouched and reports unrecovered writes',async()=>{
  const gain=byKey.get('n:1284');let current=1000;
  const target=captureAudition([gain],()=>2000,'rig','AMP');
  const plan=planAudition(target,[gain],()=>current,'rig','AMP',3);
  let writes=0;
  const result=await applyAuditionPlan(plan,{read:()=>current,context:()=>'rig',expectedContext:'rig',level:3,edit:async()=>{writes++;current=3000;return false;}});
  assert.equal(writes,1);assert.equal(current,3000);assert.equal(result.restored,false);assert.equal(result.remaining.length,1);
});

test('A/B rechecks earlier writes after the final write and preserves external changes',async()=>{
  const controls=['n:1284','n:1287'].map(k=>byKey.get(k));
  const values=Object.fromEntries(controls.map(p=>[p.key,1000])),read=k=>values[k];
  const target=captureAudition(controls,()=>2000,'rig','AMP');
  const plan=planAudition(target,controls,read,'rig','AMP',3),writes=[];
  const result=await applyAuditionPlan(plan,{read,context:()=>'rig',expectedContext:'rig',level:3,edit:async(p,v)=>{
    writes.push([p.key,v]);values[p.key]=v;
    if(writes.length===2)values[controls[0].key]=3000;
    return true;
  }});
  assert.equal(result.ok,false);
  assert.equal(result.restored,false);
  assert.deepEqual(values,{[controls[0].key]:3000,[controls[1].key]:1000});
  assert.equal(result.remaining.length,1);
  assert.equal(result.remaining[0].binding.key,controls[0].key);
  assert.deepEqual(writes,[[controls[0].key,2000],[controls[1].key,2000],[controls[1].key,1000]]);
});

test('A/B target verification includes captured parameters that needed no write',async()=>{
  const controls=['n:1284','n:1287'].map(k=>byKey.get(k));
  const values=Object.fromEntries(controls.map(p=>[p.key,1000])),read=k=>values[k];
  const target=captureAudition(controls,k=>k===controls[0].key?2000:1000,'rig','AMP');
  const plan=planAudition(target,controls,read,'rig','AMP',3);
  assert.equal(plan.length,1);
  const result=await applyAuditionPlan(plan,{read,context:()=>'rig',expectedContext:'rig',level:3,
    verifyTarget:()=>auditionMatches(target,read,'rig',3),edit:async(p,v)=>{
      values[p.key]=v;
      if(v===2000)values[controls[1].key]=3000;
      return true;
    }});
  assert.equal(result.ok,false);
  assert.equal(result.restored,true);
  assert.deepEqual(values,{[controls[0].key]:1000,[controls[1].key]:3000});
});

test('A/B recovery cannot claim success when the rig changes during restoration',async()=>{
  const gain=byKey.get('n:1284');let value=1000,context='rig';
  const target=captureAudition([gain],()=>2000,context,'AMP');
  const plan=planAudition(target,[gain],()=>value,context,'AMP',3);
  value=2000;
  const remaining=await restoreAuditionPlan(plan,{read:()=>value,context:()=>context,expectedContext:'rig',level:3,edit:async(_p,v)=>{value=v;context='another-rig';return true;}});
  assert.equal(remaining.length,1);
  assert.equal(remaining[0],plan[0]);
});

test('A/B recovery rechecks previously restored values without overwriting a new external value',async()=>{
  const controls=['n:1284','n:1287'].map(k=>byKey.get(k));
  const values=Object.fromEntries(controls.map(p=>[p.key,1000])),read=k=>values[k];
  const target=captureAudition(controls,()=>2000,'rig','AMP');
  const plan=planAudition(target,controls,read,'rig','AMP',3);
  controls.forEach(p=>values[p.key]=2000);let writes=0;
  const remaining=await restoreAuditionPlan(plan,{read,context:()=>'rig',expectedContext:'rig',level:3,edit:async(p,v)=>{
    values[p.key]=v;
    if(++writes===2)values[controls[1].key]=3000;
    return true;
  }});
  assert.equal(writes,2);
  assert.equal(remaining.length,1);
  assert.equal(remaining[0].binding.key,controls[1].key);
  assert.deepEqual(values,{[controls[0].key]:1000,[controls[1].key]:3000});
});

test('A/B stops when a later reading becomes stale and recovers only confirmed current values',async()=>{
  const controls=['n:1284','n:1287'].map(k=>byKey.get(k));
  const values=Object.fromEntries(controls.map(p=>[p.key,1000])),read=k=>values[k];
  const target=captureAudition(controls,()=>2000,'rig','AMP');
  const plan=planAudition(target,controls,read,'rig','AMP',3),writes=[];
  const result=await applyAuditionPlan(plan,{read,context:()=>'rig',expectedContext:'rig',level:3,edit:async(p,v)=>{
    writes.push([p.key,v]);values[p.key]=v;
    if(writes.length===1)delete values[controls[1].key];
    return true;
  }});
  assert.equal(result.ok,false);
  assert.equal(result.restored,true);
  assert.deepEqual(writes,[[controls[0].key,2000],[controls[0].key,1000]]);
});
