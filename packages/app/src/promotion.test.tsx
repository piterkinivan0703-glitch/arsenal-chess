// @vitest-environment jsdom
import { act, createElement, useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import Game from './Game';
import { appReducer, initialAppState } from './App';
import { setLanguage } from './i18n';

let host:HTMLDivElement;let root:ReturnType<typeof createRoot>;
beforeEach(()=>{localStorage.removeItem('confirmMoveEnabled');setLanguage('ru');(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.appendChild(host);root=createRoot(host)});
afterEach(()=>{act(()=>root.unmount());host.remove();localStorage.removeItem('confirmMoveEnabled');(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=false});
function mount(){
 const game=createTestState([{id:'wc',type:'commander',color:'white',square:'h1'},{id:'wp',type:'pawn',color:'white',square:'d7'},{id:'bc',type:'commander',color:'black',square:'h8'}]);
 function Harness(){const [s,dispatch]=useReducer(appReducer,{...initialAppState,mode:'bot' as const,screen:'game' as const,game,pending:[],selected:null,move:null,handoff:false});
  const noop=()=>{};return <Game game={s.game!} previous={s.previous} lastEvents={s.events} pending={s.pending} move={s.move} selected={s.selected} targeting={s.targeting} captures={0} castCount={0} handoff={false} passEnabled={false} select={value=>dispatch({type:'select',value})} setTargeting={value=>dispatch({type:'target',value})} addCast={value=>dispatch({type:'cast',value})} removeCast={index=>dispatch({type:'remove',index})} chooseMove={value=>dispatch({type:'move',value})} playMove={value=>{dispatch({type:'move',value});dispatch({type:'commit'})}} clear={noop} commit={()=>dispatch({type:'commit'})} continueTurn={noop} togglePass={noop} exit={noop} rematch={noop}/>;
 }
 act(()=>root.render(createElement(Harness)));
}
const click=(selector:string)=>{const target=host.querySelector<HTMLElement>(selector);expect(target,selector).not.toBeNull();act(()=>target!.click())};
describe('превращение пешки через интерфейс',()=>{
 it.each(['bishop','knight','rook','queen'])('показывает выбор и после %s меняет модель',type=>{
  mount();click('[data-square="d7"]');click('[data-square="d8"]');
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  expect(host.querySelectorAll('[data-promotion]')).toHaveLength(4);
  expect(host.querySelector('[data-square="d7"] [data-piece="pawn"]')).not.toBeNull();
  click(`[data-promotion="${type}"]`);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(host.querySelector(`[data-square="d8"] [data-piece="${type}"]`)).not.toBeNull();
  expect(host.querySelector(`[data-square="d8"] .glyph-${type}`)).not.toBeNull();
 });
 it('отмена не меняет позицию',()=>{mount();click('[data-square="d7"]');click('[data-square="d8"]');click('.promotion-modal .cancel-turn');expect(host.querySelector('[data-square="d7"] [data-piece="pawn"]')).not.toBeNull()});
});
