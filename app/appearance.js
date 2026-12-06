export const DEFAULT_ZOOM=75;
export const MIN_ZOOM=50;
export const MAX_ZOOM=150;
export function normalizeZoom(value){
  return typeof value==='number'&&Number.isFinite(value)?Math.min(MAX_ZOOM,Math.max(MIN_ZOOM,Math.round(value/5)*5)):DEFAULT_ZOOM;
}

// Interface categories chosen from the effect type names in the public MIDI
// document (Appendix B). They only pick an icon and a colour.
export function effectVisual(type){
  if(type===undefined)return {icon:'waiting',label:'Waiting',color:'#8c979c'};
  if(type===0)return {icon:'empty',label:'Empty',color:'#68767c'};
  if([11,13,71,129,130,131,132].includes(type))return {icon:'pitch',label:'Pitch',color:'#c2a0da'};
  if(type===1)return {icon:'wah',label:'Wah pedal',color:'#d1b278'};
  if(type>=2&&type<=12)return {icon:'filter',label:'Filter',color:'#d1b278'};
  if(type>=17&&type<=21)return {icon:'shaper',label:'Wave shaper',color:'#d69a78'};
  if(type>=32&&type<=42)return {icon:'drive',label:'Drive pedal',color:'#d69a78'};
  if(type>=113&&type<=116)return {icon:'boost',label:'Boost',color:'#dfbf7d'};
  if(type===49)return {icon:'compressor',label:'Compressor',color:'#9dbc9c'};
  if(type===50)return {icon:'swell',label:'Auto swell',color:'#9dbc9c'};
  if([57,58].includes(type))return {icon:'gate',label:'Noise gate',color:'#9dbc9c'};
  if([97,98,99].includes(type))return {icon:'eq',label:'Equalizer',color:'#b7c380'};
  if(type===100)return {icon:'acoustic',label:'Acoustic',color:'#bfb594'};
  if(type>=101&&type<=103)return {icon:'stereo',label:'Stereo widener',color:'#91b6bf'};
  if(type===104)return {icon:'double',label:'Double tracker',color:'#91b6bf'};
  if([121,122,123].includes(type))return {icon:'loop',label:'Loop',color:'#a2adaf'};
  if(type>=137&&type<=166)return {icon:'delay',label:'Delay',color:'#85b5ce'};
  if(type===64||type>=177&&type<=193)return {icon:'reverb',label:'Reverb / space',color:'#b4a4d5'};
  if([65,66,67].includes(type))return {icon:'chorus',label:'Chorus',color:'#86bfb1'};
  if(type===69)return {icon:'rotary',label:'Rotary speaker',color:'#86bfb1'};
  if([70,75,76,77,78,79,80].includes(type))return {icon:'tremolo',label:'Tremolo / slicer',color:'#86bfb1'};
  if([81,82,83].includes(type))return {icon:'phaser',label:'Phaser',color:'#86bfb1'};
  if([89,91].includes(type))return {icon:'flanger',label:'Flanger',color:'#86bfb1'};
  if(type>=65&&type<=91)return {icon:'modulation',label:'Modulation',color:'#86bfb1'};
  return {icon:'effect',label:'Effect',color:'#a0b5be'};
}

