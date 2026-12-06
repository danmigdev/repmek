import {test} from 'node:test';
import assert from 'node:assert/strict';
import {byKey,demoState,effectControls,groupControls} from '../app/model.js';
import {defaultFilters,matchesSearch,searchSnapshots,normalizeWorkspace,bindingFor,bindingId,bindingWatchKeys,resolveBinding,compareSnapshots} from '../app/workflows.js';
import {Device,baseKeys} from '../app/transport.js';

const MOD=58*128,MOD_MIX=MOD+4,MOD_DECAY=MOD+93;

test('Global search combines words across fields, supports phrases and preserves source boundaries',()=>{
  const snapshots=[
    {id:'a',name:'Clean tone',rig:'Studio bright',source:'demo',created:'2025-01-01'},
    {id:'b',name:'Lead 12',rig:'Studio dark',source:'device',created:'2026-02-01'},
    {id:'c',name:'Lead 2',rig:'Stage crunch',source:'device',created:'2026-01-01'},
  ];
  const search=filters=>searchSnapshots(snapshots,{...defaultFilters(),...filters}).map(s=>s.id);
  assert.deepEqual(search({query:'studio clean'}),['a']);
  assert.deepEqual(search({query:'clean crunch',match:'any'}),['c','a']);
  assert.deepEqual(search({query:'"studio dark"'}),['b']);
  assert.deepEqual(search({query:'studio',source:'device'}),['b']);
  assert.deepEqual(search({sort:'name',source:'device'}),['c','b']);
  assert.deepEqual(search({sort:'oldest'}),['a','c','b']);
  assert.deepEqual(snapshots.map(s=>s.id),['a','b','c']);
  assert.equal(matchesSearch(['Literal [test]'],'[test]'),true);
});

test('Workspace recovery accepts display preferences and rejects undocumented control definitions',()=>{
  const pin=bindingFor(byKey.get('n:1284'),()=>undefined);
  const w=normalizeWorkspace({view:'performance',group:'AMP',ampOpen:true,fxNamed:true,deviceText:false,filters:{scope:'snapshots',source:'device'},pins:[pin,pin,{...pin,key:'n:1664'},{...pin,group:'SYSTEM'},{...pin,label:'Renamed'}],savedSearches:[{id:'a',name:'Leads',filters:{query:'lead'}},{id:'a',name:'Duplicate'},{id:'bad'}],connected:true,values:{'n:1284':1000}});
  assert.equal(w.view,'controls');assert.equal(w.ampOpen,true);assert.equal(w.fxNamed,true);assert.equal(w.deviceText,false);
  assert.equal(w.pins.length,1);assert.equal(w.savedSearches.length,1);
  assert.equal(w.filters.source,'device');
  // The earlier name for device captures and an unknown model fall back safely.
  assert.equal(normalizeWorkspace({filters:{source:'player'}}).filters.source,'device');
  assert.equal(normalizeWorkspace({model:'player'}).model,'player');assert.equal(normalizeWorkspace({model:'x'}).model,'profiler');assert(!('values' in w));assert(!('connected' in w));
  assert.equal(normalizeWorkspace(null).view,'editor');assert.equal(normalizeWorkspace(null).deviceText,true);
  assert.equal(normalizeWorkspace({group:'EQ'}).group,'AMP');
  assert.equal(normalizeWorkspace({group:'FIXED'}).group,'FIXED');
  // Views and groups that no longer exist fall back to the editor and the amplifier.
  assert.equal(normalizeWorkspace({view:'tuner',group:'TUNER'}).view,'editor');
  assert.equal(normalizeWorkspace({view:'tuner',group:'TUNER'}).group,'AMP');
  assert.equal(normalizeWorkspace({view:'unknown',filters:{query:7},pins:[null]}).filters.query,'');
});

test('Module pins require the effect type they were made for',()=>{
  const read=key=>({[`n:${MOD}`]:178,[`n:${MOD_DECAY}`]:5000})[key];
  const p=effectControls('MOD',178).find(p=>p.address===MOD_DECAY);
  const pin=bindingFor(p,read);
  assert.equal(pin.type,178);
  assert.equal(resolveBinding(pin,read).address,MOD_DECAY);
  assert.equal(resolveBinding(pin,key=>key===`n:${MOD}`?33:read(key)),undefined);
  assert.equal(resolveBinding(pin,()=>undefined),undefined);
  assert.deepEqual(bindingWatchKeys(pin),[`n:${MOD_DECAY}`,`n:${MOD}`]);
  assert.notEqual(bindingId(pin),bindingId({...pin,type:33}));
  assert.deepEqual(normalizeWorkspace({pins:[pin]}).pins,[pin]);
  // A type value outside the documented list cannot be pinned.
  assert.equal(normalizeWorkspace({pins:[{...pin,type:5}]}).pins.length,0);
});

test('Group pins resolve without an effect type and survive workspace recovery',()=>{
  const volume=groupControls('OUTPUT').find(p=>p.label==='Main Output Volume');
  const pin=bindingFor(volume,()=>8192);
  assert.equal(pin.type,null);
  assert.deepEqual(normalizeWorkspace({pins:[pin]}).pins,[pin]);
  assert.equal(resolveBinding(pin,()=>undefined).scope,'global');
  assert.deepEqual(bindingWatchKeys(pin),[volume.key]);
});

test('Snapshot comparison distinguishes missing data, exact changes and effect type address reuse',()=>{
  const a={values:{'n:1284':6200,'n:1412':8192,[`n:${MOD}`]:178,[`n:${MOD_DECAY}`]:1000}},b={values:{'n:1284':6201,[`n:${MOD}`]:33,[`n:${MOD_DECAY}`]:1000}};
  const rows=compareSnapshots(a,b);
  const gain=rows.find(r=>r.label==='Generic Gain');assert.equal(gain.status,'Changed');assert.notEqual(gain.aText,gain.bText);
  assert.equal(rows.find(r=>r.key==='EQ/n:1412').status,'B missing');
  assert.equal(rows.find(r=>r.key==='MOD/type').status,'Effect type differs');
  assert(!rows.some(r=>r.key===`MOD/n:${MOD_DECAY}`));
  assert.deepEqual(compareSnapshots(a,null),[]);
  assert.equal(compareSnapshots(a,a).filter(r=>r.status!=='Same').length,0);
  assert(compareSnapshots(a,a).some(r=>r.key===`MOD/n:${MOD_DECAY}`));
});

function connected(values){
  const device=new Device(),sent=[];
  device.output={state:'connected',send:bytes=>sent.push([...bytes])};
  device.config={channel:1,product:0,banks:125};
  device.state.connected=true;device.state.last_rx=Date.now();
  device.state.values=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,{value:v,at:Date.now()}]));
  return {device,sent};
}

test('Transport rejects an edit if the parameter or effect type changed after the UI reading',async()=>{
  const {device,sent}=connected({'n:1284':1900,[`n:${MOD}`]:33,[`n:${MOD_MIX}`]:8192});
  await assert.rejects(device.action({kind:'parameter',address:1284,value:2000,expected:{value:1638,effect_type:null}}),/parameter changed/);
  await assert.rejects(device.action({kind:'parameter',address:MOD_MIX,value:9000,expected:{value:8192,effect_type:178}}),/effect type changed/);
  await assert.rejects(device.action({kind:'parameter',address:1284,value:2000}),/fresh displayed value/);
  await assert.rejects(device.action({kind:'parameter',address:1664,value:1,expected:{value:0,effect_type:null}}),/not allowed/);
  await assert.rejects(device.action({kind:'parameter',address:MOD,value:5,expected:{value:33,effect_type:null}}),/not allowed/);
  assert.equal(sent.length,0);
  await device.action({kind:'parameter',address:1284,value:2000,expected:{value:1900,effect_type:null}});
  assert.deepEqual(sent,[[0xb0,99,10],[0xb0,98,4],[0xb0,6,15],[0xb0,38,80],[0xf0,0,0x20,0x33,0,0x7f,0x41,0,10,4,0xf7]]);
});

test('Transport forgets module readings when the effect type is changed',async()=>{
  const {device,sent}=connected({[`n:${MOD}`]:33,[`n:${MOD_MIX}`]:8192,'n:1284':1900});
  device.state.rendered[`n:${MOD_MIX}`]={value:8192,text:'50.0 %',at:Date.now()};
  await device.action({kind:'parameter',address:MOD,value:178,expected:{value:33,effect_type:33}});
  assert.equal(device.state.values[`n:${MOD_MIX}`],undefined);assert.equal(device.state.rendered[`n:${MOD_MIX}`],undefined);
  assert.equal(device.state.values['n:1284'].value,1900);assert.equal(sent.length,5);
});

test('Transport stores replies, render text and refuses undocumented read keys',async()=>{
  const {device,sent}=connected({'n:1284':1900});
  device.receive([0xf0,0,0x20,0x33,0,0x7f,0x3c,0,0x3c,0x35,0x40,0,0x3c,0x30,0x2e,0x30,0x3e,0,0xf7]);
  assert.deepEqual({...device.state.rendered[`n:${60*128+53}`],at:0},{value:8192,text:'<0.0>',at:0});
  device.receive([0xf0,0,0x20,0x33,0,0x7f,3,0,0,1,0x48,0x69,0,0xf7]);
  assert.equal(device.state.values['s:1'].value,'Hi');assert.equal(device.state.received,2);
  await device.action({kind:'render',address:60*128+53,value:8192});
  assert.deepEqual(sent.at(-1),[0xf0,0,0x20,0x33,0,0x7f,0x7c,0,0x3c,0x35,0x40,0,0xf7]);
  await assert.rejects(device.action({kind:'render',address:1664,value:1}),/not allowed/);
  await assert.rejects(device.action({kind:'watch',keys:['n:1664']}),/Invalid read request/);
  await assert.rejects(device.action({kind:'watch',keys:['s:300']}),/Invalid read request/);
  assert(baseKeys().every(key=>/^[ns]:\d+$/.test(key)));assert.equal(baseKeys().length,5+16);
});

test('Slot recall respects the number of banks of the connected model',async()=>{
  const {device,sent}=connected({'n:1284':1900});
  device.config.banks=10;
  await assert.rejects(device.action({kind:'slot',bank:11,slot:1}));
  assert.equal(sent.length,0);
  device.poll=async()=>{};
  await device.action({kind:'slot',bank:10,slot:5});
  assert.deepEqual(sent,[[0xb0,32,0],[0xc0,49]]);
});

test('Demo values cover every documented parameter',()=>{
  const values=demoState().values;
  for(const key of byKey.keys())assert.notEqual(values[key],undefined,key);
});
