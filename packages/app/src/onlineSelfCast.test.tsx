// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {describe,it,expect,vi} from 'vitest';
import {applyTurn,createTestState} from '@arsenal/rules-engine';
import OnlineGame from './OnlineGame';
import type {ServerMessage} from './network';

describe('онлайн self-каст',()=>{
 it.each([true,false])('серверная очередь и подтверждение: confirmMove=%s', (confirmation)=>{
  localStorage.setItem('confirmMoveEnabled',String(confirmation));
  (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  const handlers:Array<(msg:ServerMessage)=>void>=[]; const commit=vi.fn(), ability=vi.fn();
  const client={getStatus:()=> 'open',onStatus:()=>()=>{},onMessage:(f:(m:ServerMessage)=>void)=>{handlers.push(f);return ()=>{};},requestState:()=>{},sendAbility:ability,commitSelfCasts:commit,getSession:()=>null};
  const players={white:{name:'A',color:'white',connected:true,bot:false,lastSeq:0},black:{name:'B',color:'black',connected:true,bot:false,lastSeq:0}};
  const meta={roomId:'r',code:'1',token:'x',color:'white',players,timeControl:{baseSec:600,incSec:0},limit:24,mode:'casual'};
  const state=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'egg',type:'egg',color:'white',square:'e4'},{id:'b',type:'commander',color:'black',square:'h8'}],{mana:{white:10}});
  const emit=(stateValue:typeof state,casts:unknown[])=>handlers.forEach(h=>h({type:'state_snapshot',roomId:'r',seq:1,phase:'playing',state:stateValue,events:[],clock:{white:1000,black:1000},pending:{white:casts,black:[]},players} as unknown as ServerMessage));
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  act(()=>root.render(createElement(OnlineGame,{client,meta,onExit:()=>{},onToast:()=>{}} as never)));
  act(()=>emit(state,[]));
  act(()=>host.querySelector<HTMLButtonElement>('[data-square="e4"]')!.click());
  act(()=>host.querySelector<HTMLButtonElement>('[data-tutorial-target="cmd-ability"]')!.click());
  expect(ability).toHaveBeenCalledWith('egg',undefined,undefined);
  const cast={pieceId:'egg',abilityId:'awakening'};
  if (confirmation) {
    expect(commit).not.toHaveBeenCalled(); act(()=>emit(state,[cast]));
    const button=host.querySelector<HTMLButtonElement>('[data-tutorial-target="cmd-confirm"]')!;
    expect(button).not.toBeNull(); expect(button.disabled).toBe(false);act(()=>button.click());
  } else {
    expect(host.querySelector('[data-tutorial-target="cmd-confirm"]')).toBeNull();
    expect(commit).not.toHaveBeenCalled();
    act(()=>emit(state,[cast]));
    expect(ability.mock.invocationCallOrder[0]!).toBeLessThan(commit.mock.invocationCallOrder[0]!);
  }
  expect(commit).toHaveBeenCalledOnce();
  const next=applyTurn(state,{casts:[cast],move:null});expect(next.ok).toBe(true);if(next.ok)act(()=>emit(next.state,[]));
  expect(host.querySelector('[data-square="e4"] .glyph-egg-hatchling')).not.toBeNull();
  act(()=>root.unmount());host.remove();localStorage.removeItem('confirmMoveEnabled');
 });
});
