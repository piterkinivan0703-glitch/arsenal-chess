// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {describe,it,expect,vi} from 'vitest';
import {applyInstantEggCast,createTestState} from '@arsenal/rules-engine';
import OnlineGame from './OnlineGame';
import type {ServerMessage} from './network';

describe('онлайн self-каст',()=>{
 for (const phase of [1,2]) for (const confirmation of [true,false]) it(`фаза ${phase}, confirm=${confirmation}: сервер применяет без завершения`,()=>{
  localStorage.setItem('confirmMoveEnabled',String(confirmation));
  (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  const handlers:Array<(msg:ServerMessage)=>void>=[]; const commit=vi.fn(), ability=vi.fn(), move=vi.fn(), cancel=vi.fn();
  const client={getStatus:()=> 'open',onStatus:()=>()=>{},onMessage:(f:(m:ServerMessage)=>void)=>{handlers.push(f);return ()=>{};},requestState:()=>{},sendAbility:ability,sendMove:move,cancelAbility:cancel,commitSelfCasts:commit,getSession:()=>null};
  const players={white:{name:'A',color:'white',connected:true,bot:false,lastSeq:0},black:{name:'B',color:'black',connected:true,bot:false,lastSeq:0}};
  const meta={roomId:'r',code:'1',token:'x',color:'white',players,timeControl:{baseSec:600,incSec:0},limit:24,mode:'casual'};
  const state=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'egg',type:'egg',color:'white',square:'e4',phase},{id:'b',type:'commander',color:'black',square:'h8'}],{mana:{white:10}});
  const emit=(value:typeof state)=>handlers.forEach(h=>h({type:'state_snapshot',roomId:'r',seq:1,phase:'playing',state:value,events:[],clock:{white:1000,black:1000},pending:{white:[],black:[]},players} as unknown as ServerMessage));
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  act(()=>root.render(createElement(OnlineGame,{client,meta,onExit:()=>{},onToast:()=>{}} as never)));
  act(()=>emit(state)); const click=(selector:string)=>act(()=>host.querySelector<HTMLButtonElement>(selector)!.click());
  click('[data-square="e4"]');click('[data-tutorial-target="cmd-ability"]');
  expect(ability).toHaveBeenCalledWith('egg');expect(commit).not.toHaveBeenCalled();
  const next=applyInstantEggCast(state,{pieceId:'egg',abilityId:phase===1?'awakening':'transformation'});expect(next.ok).toBe(true);if(!next.ok)throw Error();
  act(()=>emit(next.state));
  act(()=>handlers.forEach(h=>h({type:'action_update',action:'useAbility',color:'white',previous:state,state:next.state,events:next.events} as ServerMessage)));
  expect(host.querySelector('[data-square="e4"] .piece-cast')).not.toBeNull();
  expect(host.querySelector(`[data-square="e4"] .glyph-${phase===1?'egg-hatchling':'dragon'}`)).not.toBeNull();
  expect(host.querySelector('.confirm')).toBeNull();
  click('.cancel-turn');expect(cancel).not.toHaveBeenCalled();
  click('[data-square="e4"]');click('[data-square="e5"]');if(confirmation)click('.confirm');
  expect(move).toHaveBeenCalledWith('e4','e5');expect(commit).not.toHaveBeenCalled();
  act(()=>root.unmount());host.remove();localStorage.removeItem('confirmMoveEnabled');
 });
});
