// @vitest-environment jsdom
import {act,createElement,useReducer} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,describe,expect,it} from 'vitest';
import Encyclopedia from './Encyclopedia';
import Tutorial from './Tutorial';
import Game from './Game';
import {createTestState} from '@arsenal/rules-engine';
import {appReducer,initialAppState} from './App';
import {setLanguage} from './i18n';
const knight='M17 46 C20 40 27 35 28 27 L22 30 L13 30 L8 27 L10 22 L17 17 L19 7 L23 11 L28 5 L31 12 C38 11 41 14 39 17 C45 16 47 20 44 23 C50 23 51 27 47 30 C52 31 51 35 47 37 C49 40 46 43 47 46 Z';
let host:HTMLDivElement;let root:ReturnType<typeof createRoot>;
afterEach(()=>{if(root)act(()=>root.unmount());host?.remove();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=false;});
function mount(node:React.ReactNode){
 (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 setLanguage('ru');host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);act(()=>root.render(node));
}
function GameFixture(){
 const game=createTestState([{id:'wc',type:'commander',color:'white',square:'h1'},{id:'wp',type:'pawn',color:'white',square:'d7'},{id:'knight',type:'knight',color:'white',square:'b1'},{id:'bc',type:'commander',color:'black',square:'h8'}]);
 const [s,dispatch]=useReducer(appReducer,{...initialAppState,mode:'bot' as const,screen:'game' as const,game,pending:[],selected:null,move:null,handoff:false});
 const noop=()=>{};
 return createElement(Game,{game:s.game!,previous:s.previous,lastEvents:s.events,pending:s.pending,move:s.move,selected:s.selected,targeting:s.targeting,captures:0,castCount:0,handoff:false,passEnabled:false,select:value=>dispatch({type:'select',value}),setTargeting:value=>dispatch({type:'target',value}),addCast:value=>dispatch({type:'cast',value}),removeCast:index=>dispatch({type:'remove',index}),chooseMove:value=>dispatch({type:'move',value}),playMove:value=>{dispatch({type:'move',value});dispatch({type:'commit'});},clear:noop,commit:()=>dispatch({type:'commit'}),continueTurn:noop,togglePass:noop,exit:noop,rematch:noop});
}
const click=(selector:string)=>{const node=host.querySelector<HTMLElement>(selector);expect(node).not.toBeNull();act(()=>node!.click());};
describe('силуэт коня в настоящих карточках',()=>{
 it('справочник выводит обновлённый путь',()=>{
  mount(createElement(Encyclopedia,{onClose:()=>{}}));
  expect(host.querySelector('[data-testid="codex-card-knight"] .glyph-knight path')?.getAttribute('d')).toBe(knight);
 });
 it('доска и модалка превращения выводят тот же путь',()=>{
  localStorage.removeItem('confirmMoveEnabled');mount(createElement(GameFixture));
  expect(host.querySelector('[data-square="b1"] .glyph-knight path')?.getAttribute('d')).toBe(knight);
  click('[data-square="d7"]');click('[data-square="d8"]');
  expect(host.querySelector('[data-promotion="knight"] .glyph-knight path')?.getAttribute('d')).toBe(knight);
  click('[data-promotion="knight"]');
  expect(host.querySelector('[data-square="d8"] .glyph-knight path')?.getAttribute('d')).toBe(knight);
 });
 it('каталог билдера выводит тот же путь',()=>{
  mount(createElement(Tutorial,{onComplete:()=>{},onSkip:()=>{},startAt:4}));
  expect(host.querySelector('[data-tutorial-target="piece-card-knight"] .glyph-knight path')?.getAttribute('d')).toBe(knight);
 });
});
