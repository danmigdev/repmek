import { cc,nrpn,requestAddress,renderRequest,selectSlot,parseSysex } from './protocol.js';
import {byKey,fresh,modules,catalog,allowedValue,TAG} from './model.js';
const blank=()=>({connected:false,transport:'none',values:{},rendered:{},last_rx:0,sent:0,received:0,error:null});
export const native=()=>!!globalThis.__TAURI_INTERNALS__;
// Read on every poll: rig tags, amplifier gain, and each module's type and state.
export const baseKeys=()=>[TAG.rig,TAG.author,TAG.amp,TAG.cabinet,'n:1284',...modules.flatMap(m=>[`n:${m.base}`,`n:${m.base+3}`])];
const validKey=key=>/^n:\d{1,5}$/.test(key)?byKey.has(key):/^s:\d{1,3}$/.test(key)&&Number(key.slice(2))<128;
// One connection to a PROFILER: the Rust session in the desktop and mobile apps, Web MIDI in a browser.
export class Device {
  state=blank(); input=null;output=null;access=null;timer=null;watch=[];config=null;epoch=0;polling=false;
  async invoke(command,args){const {invoke}=await import('@tauri-apps/api/core');return invoke(command,args);}
  async ports(){
    if(native())return this.invoke('device_ports');
    if(!navigator.requestMIDIAccess)throw Error('This browser has no Web MIDI support. Use the desktop app, or Edge or Chrome.');
    this.access??=await navigator.requestMIDIAccess({sysex:true});
    return {inputs:[...this.access.inputs.values()].map(p=>({id:p.id,name:p.name})),outputs:[...this.access.outputs.values()].map(p=>({id:p.id,name:p.name}))};
  }
  async snapshot(){return native()?this.invoke('device_snapshot'):structuredClone(this.state);}
  ensure(key){if(!this.state.connected||!fresh(key?this.state.values[key]:{at:this.state.last_rx}))throw Error('Waiting for a fresh response from the PROFILER.');}
  send(bytes){if(!this.output||this.output.state==='disconnected')throw Error('MIDI port disconnected.');this.output.send(bytes);this.state.sent++;}
  read(key){const[k,n]=key.split(':');this.send(requestAddress(Number(n),{string:k==='s',product:this.config.product}));}
  receive(data){
    const u=parseSysex(data);if(!u)return;
    const at=Date.now();this.state.last_rx=at;this.state.received++;
    if(u.kind==='rendered')this.state.rendered[`n:${u.address}`]={value:u.value,text:u.text,at};
    else this.state.values[`${u.kind==='string'?'s':'n'}:${u.address}`]={value:u.value,morph:u.morph,at};
  }
  async readKeys(keys){
    const epoch=this.epoch;
    for(const key of keys){if(epoch!==this.epoch||!this.state.connected)throw Error('Connection interrupted during the read.');this.read(key);await new Promise(r=>setTimeout(r,3));}
  }
  async poll(){
    if(!this.state.connected||this.polling)return;this.polling=true;
    try{await this.readKeys([...new Set([...baseKeys(),...this.watch])]);}
    catch(e){await this.disconnect();this.state.error=e.message;}finally{this.polling=false;}
  }
  async disconnect(){this.epoch++;clearInterval(this.timer);this.timer=null;this.state=blank();if(this.input)this.input.onmidimessage=null;await Promise.allSettled([this.input?.close(),this.output?.close()]);this.input=null;this.output=null;}
  async action(action){
    if(native())return this.invoke('device_action',{action});
    const {kind}=action;
    if(kind==='disconnect')return this.disconnect();
    if(kind==='connect'){
      await this.disconnect();await this.ports();this.config=action.config;
      if(!Number.isInteger(this.config.channel)||this.config.channel<1||this.config.channel>16||![0,2].includes(this.config.product)||!Number.isInteger(this.config.banks)||this.config.banks<1||this.config.banks>125)throw Error('Invalid connection settings.');
      this.input=this.access.inputs.get(this.config.input);this.output=this.access.outputs.get(this.config.output);
      if(!this.input||!this.output)throw Error('Select both MIDI ports of the PROFILER.');
      try{await this.input.open();await this.output.open();}catch(e){await this.disconnect();throw e;}
      const epoch=this.epoch;
      this.input.onmidimessage=e=>{if(epoch===this.epoch)this.receive(e.data);};
      this.state.connected=true;this.state.transport='web-midi';this.timer=setInterval(()=>this.poll(),3000);
      return this.poll();
    }
    if(kind==='watch'){if(!Array.isArray(action.keys)||action.keys.length>130||action.keys.some(k=>!validKey(k)))throw Error('Invalid read request list.');this.watch=action.keys;return this.poll();}
    if(kind==='refresh')return this.poll();
    this.ensure();
    if(kind==='read-all')return this.readKeys(catalog.parameters.map(p=>p.key));
    if(kind==='render'){
      const p=byKey.get(`n:${action.address}`);
      if(!p||!Number.isInteger(action.value)||action.value<0||action.value>16383)throw Error('This parameter or value is not allowed.');
      return this.send(renderRequest(action.address,action.value,{product:this.config.product}));
    }
    if(kind==='parameter'){
      const p=byKey.get(`n:${action.address}`),v=action.value;
      if(!p?.writable||!allowedValue(p,v))throw Error('This parameter or value is not allowed.');
      const module=modules.find(m=>m.id===p.group);
      if(!action.expected||!Number.isInteger(action.expected.value))throw Error('A fresh displayed value is required before editing.');
      this.ensure(p.key);
      if(this.state.values[p.key]?.value!==action.expected.value)throw Error('The parameter changed since it was displayed. Read it again before editing.');
      if(module&&p.id!=='__type'){
        // The same module address means different things for different effect types.
        this.ensure(`n:${module.base}`);
        if(this.state.values[`n:${module.base}`]?.value!==action.expected.effect_type)throw Error('The effect type changed since this control was displayed.');
      }
      nrpn(this.config.channel,action.address>>7,action.address&127,v).forEach(b=>this.send(b));
      if(p.id==='__type'){for(let i=1;i<128;i++){delete this.state.values[`n:${action.address+i}`];delete this.state.rendered[`n:${action.address+i}`];}}
      this.read(p.key);
    }else if(kind==='effect'){
      const m=modules[action.index];if(!m)throw Error('Module unavailable.');this.ensure(`n:${m.base+3}`);this.send(cc(this.config.channel,m.cc,action.on?1:0));this.read(`n:${m.base+3}`);
    }else if(kind==='slot'){
      selectSlot(this.config.channel,action.bank,action.slot,this.config.banks).forEach(b=>this.send(b));this.state.values={};this.state.rendered={};await new Promise(r=>setTimeout(r,250));await this.poll();
    }else if(kind==='tap')this.send(cc(this.config.channel,30,0));
    else if(kind==='tuner')this.send(cc(this.config.channel,31,action.on?1:0));
    else if(kind==='pedal'){if(![1,4,7,11].includes(action.controller))throw Error('Invalid pedal.');this.send(cc(this.config.channel,action.controller,action.value));}
    else throw Error('Command unavailable.');
  }
}
