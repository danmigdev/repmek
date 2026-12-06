import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spec,catalog,modules,byKey,deviceModels,deviceModel,effectControls,effectTypeControl,effectName,groupControls,allowedValue,nameScore,validateLibrary,emptyLibrary,demoState} from '../app/model.js';

test('The table holds one entry per documented address and nothing else',()=>{
  assert.equal(new Set(catalog.parameters.map(p=>p.key)).size,catalog.parameters.length);
  assert.deepEqual(modules.map(m=>[m.id,m.page,m.cc]),[['A',50,17],['B',51,18],['C',52,19],['D',53,20],['X',56,22],['MOD',58,24],['DLY',60,27],['REV',61,29]]);
  const pages=new Set([...spec.groups.map(g=>g.page),...modules.map(m=>m.page)]);
  for(const p of catalog.parameters){assert(pages.has(p.address>>7),p.key);assert(p.min<=p.max&&p.max<=16383,p.key);}
  // Worked examples from the document: Generic Gain, module A Mix, module DLY Ducking.
  assert.equal(byKey.get('n:1284').label,'Generic Gain');
  assert.equal(byKey.get(`n:${50*128+4}`).label,'Mix');
  assert.equal(byKey.get(`n:${60*128+53}`).label,'Ducking');
  // Added in revision 14.1.
  assert.equal(byKey.get(`n:${12*128+11}`).label,'Resonance Frequency');
  assert.equal(byKey.get(`n:${12*128+12}`).label,'Resonance Intensity');
  assert.equal(spec.source.title,'KEMPER PROFILER MIDI Parameter Documentation 14.1');
  // Addresses outside the document are unknown.
  for(const key of ['n:517','n:1664','n:16128',`n:${50*128+1}`,'s:1'])assert.equal(byKey.has(key),false,key);
});
test('Ranges come only from statements in the document',()=>{
  const p=key=>byKey.get(key);
  assert.deepEqual([p('n:516').min,p('n:516').max],[28,100]);
  assert.deepEqual([p(`n:${50*128+12}`).min,p(`n:${50*128+12}`).max],[0,5]);
  assert.deepEqual([p(`n:${50*128+3}`).min,p(`n:${50*128+3}`).max],[0,1]);
  assert.deepEqual([p('n:1284').min,p('n:1284').max,p('n:1284').ranged],[0,16383,false]);
  // Ranges stated since revision 14.1: voice intervals 42-95 and key 0-11.
  for(const n of [62,63,91,92])assert.deepEqual([p(`n:${50*128+n}`).min,p(`n:${50*128+n}`).max],[42,95],String(n));
  assert.deepEqual([p(`n:${50*128+64}`).min,p(`n:${50*128+64}`).max],[0,11]);
  assert(!allowedValue(p(`n:${50*128+64}`),12));
  assert(allowedValue(p('n:516'),28));assert(!allowedValue(p('n:516'),27));
  assert(!allowedValue(p('n:1284'),16384));assert(!allowedValue(p('n:1284'),1.5));
  const type=effectTypeControl('A');
  assert(allowedValue(type,193));assert(!allowedValue(type,5));assert(!allowedValue(type,194));
});
test('Every module exposes the same documented addresses for every effect type',()=>{
  assert.equal(effectTypeControl('MOD').options.length,95);
  assert(effectTypeControl('MOD').options.some(o=>o.label==='Spring Reverb'&&o.value===193));
  assert.equal(effectName(97),'Graphic Equalizer');assert.equal(effectName(undefined),'Waiting');assert.equal(effectName(5),'Effect 5');
  const expected=spec.moduleParameters.length;
  for(const m of modules)for(const type of [0,1,97,146,193,undefined]){
    const controls=effectControls(m.id,type);
    assert.equal(controls.length,expected,`${m.id} ${type}`);
    assert(controls.every(p=>p.group===m.id&&p.address>m.base&&p.address<m.base+128));
  }
});
test('Name matching orders alternatives without hiding or renaming an address',()=>{
  const control=(type,n)=>effectControls('A',type).find(p=>p.number===n);
  // Graphic Equalizer shares "graphic" and "eq" with its band names.
  assert.equal(control(97,34).named,true);assert.equal(control(1,34).named,false);
  // Address 26 keeps all three documented names; the matching one moves first.
  const wahPhaser=control(6,26);
  assert.equal(wahPhaser.label,'Modulation Peak Spread / Wah Phaser Peak Spread / Reverb Formant Peak');
  assert.equal(wahPhaser.alternatives[0],'Wah Phaser Peak Spread');assert.equal(wahPhaser.alternatives.length,3);
  assert.deepEqual(control(0,26).alternatives,['Modulation Peak Spread','Wah Phaser Peak Spread','Reverb Formant Peak']);
  // A slash inside parentheses does not start another name.
  assert.deepEqual(control(0,54).alternatives,['Mix 2 (Pitch Mix / Octaver Mix / Delay Mix Serial / Crystal Mix / Space Intensity)']);
  assert.deepEqual(control(0,80).alternatives,['To Tempo (delay and reverb effects)','Equalizer Steep Low']);
  // Generic words and plain numbers never count as a match.
  assert.equal(nameScore('Kemper Drive','KEMPER Fuzz Octa'),0);
  assert.equal(nameScore('Noise Gate 2:1','Delay 2 Time'),0);
  assert.equal(nameScore('Studio Equalizer','Studio EQ Low Frequency'),2);
  assert.deepEqual(effectControls('A',1).filter(p=>p.general).map(p=>p.label),['On/Off','Mix','Volume','Stereo']);
});
test('Models differ only in how many banks of five slots they hold',()=>{
  assert.deepEqual(deviceModels.map(m=>[m.id,m.banks,m.unit]),[['profiler',125,'Performance'],['player3',125,'Bank'],['player',10,'Bank']]);
  assert.equal(deviceModel('player').banks,10);assert.equal(deviceModel('unknown').id,'profiler');
});
test('Parameter units are documented addresses on their page',()=>{
  for(const g of spec.groups){
    assert(g.units.length>0,g.id);
    for(const u of g.units)assert(Number.isInteger(u.n)&&u.n>=0&&u.n<128&&u.label,`${g.id} ${u.n}`);
    assert.equal(new Set(g.units.map(u=>u.n)).size,g.units.length,g.id);
  }
  // A unit can start at a parameter or at a marker address that carries no parameter.
  const fixed=spec.groups.find(g=>g.id==='FIXED');
  assert(fixed.units.some(u=>u.n===0)&&!fixed.parameters.some(p=>p.n===0));
  assert.deepEqual(spec.moduleUnits.map(u=>u.n),[0]);
});
test('Group controls and the demo state stay inside the table',()=>{
  assert.deepEqual(groupControls('EQ').map(p=>p.label),['Bass','Middle','Treble','Presence','Position: Pre/Post']);
  assert(groupControls('OUTPUT').every(p=>p.scope==='global'));assert(groupControls('AMP').every(p=>p.scope==='rig'));
  assert.deepEqual(groupControls('A'),[]);
  const demo=demoState();
  for(const[key,r]of Object.entries(demo.values))if(key.startsWith('n:'))assert(allowedValue(byKey.get(key),r.value),key);
  assert.equal(demo.connected,false);
});
test('Library import validates data without accepting prototype keys or unsafe numbers',()=>{
  const library={...emptyLibrary(),snapshots:[{id:'test',name:'Test',values:{'n:1284':1638},source:'device'}]};
  assert.equal(validateLibrary(library).snapshots[0].values['n:1284'],1638);
  // Libraries saved before the source was renamed still load as device captures.
  assert.equal(validateLibrary({...library,snapshots:[{...library.snapshots[0],source:'player'}]}).snapshots[0].source,'device');
  assert.throws(()=>validateLibrary({...library,snapshots:[{...library.snapshots[0],source:'other'}]}),/Invalid snapshot source/);
  assert.throws(()=>validateLibrary({...library,snapshots:[{...library.snapshots[0],values:{'__proto__':0,'n:1284':16384}}]}));
  assert.throws(()=>validateLibrary({...library,snapshots:[{...library.snapshots[0],values:{'n:1664':1}}]}),/Invalid parameter/);
  assert.throws(()=>validateLibrary({...library,favorites:[626]}));
  assert.throws(()=>validateLibrary({...library,snapshots:[library.snapshots[0],library.snapshots[0]]}));
});
test('Lenient import keeps documented values and leaves out everything else',()=>{
  const earlier={...emptyLibrary(),snapshots:[{id:'old',name:'Earlier capture',values:{'n:1284':1638,'n:1664':8000,'n:16128':3,'n:516':5,'s:1':7},source:'player'}]};
  assert.equal(validateLibrary(earlier,{strict:false}).snapshots[0].source,'device');
  assert.deepEqual(validateLibrary(earlier,{strict:false}).snapshots[0].values,{'n:1284':1638});
  assert.throws(()=>validateLibrary({...earlier,favorites:[0]},{strict:false}));
});
