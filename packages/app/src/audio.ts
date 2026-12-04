import type { GameEvent } from '@arsenal/rules-engine';
let context: AudioContext | null = null;
let master: GainNode | null = null;
let isMuted = false;
export function unlockAudio(){try{if(!context){context=new AudioContext();master=context.createGain();master.gain.value=isMuted?0:1;master.connect(context.destination)}if(context.state==='suspended')void context.resume();}catch{/* Audio is optional. */}}
export function setMuted(muted:boolean){isMuted=muted;if(master&&context)master.gain.setValueAtTime(muted?0:1,context.currentTime)}
export function playEvents(events:GameEvent[], muted:boolean){
 if(muted||!context||context.state!=='running')return;
 const ctx=context;let offset=0;
 for(const event of events){
  const spec:Partial<Record<GameEvent['type'],[number,number,number,OscillatorType]>>={move:[180,90,.09,'triangle'],capture:[820,150,.16,'square'],shieldBreak:[1050,330,.22,'sine'],cast:[360,850,.19,'sine'],manaGain:[760,1200,.13,'sine'],check:[100,70,.3,'sine'],gameEnd:[450,650,.45,'triangle']};
  if(event.type==='move'&&event.from===event.to)continue;
  const s=spec[event.type];if(!s||event.type==='manaGain'&&event.amount===0)continue;
  const [start,end,duration,wave]=s;const t=ctx.currentTime+offset;const osc=ctx.createOscillator();const gain=ctx.createGain();osc.type=wave;osc.frequency.setValueAtTime(start,t);osc.frequency.exponentialRampToValueAtTime(end,t+duration);gain.gain.setValueAtTime(.0001,t);gain.gain.exponentialRampToValueAtTime(.045,t+.01);gain.gain.exponentialRampToValueAtTime(.0001,t+duration);osc.connect(gain);gain.connect(master!);osc.start(t);osc.stop(t+duration+.01);offset+=.06;
 }
}
