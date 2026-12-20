// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,describe,expect,it} from 'vitest';
import Encyclopedia from './Encyclopedia';
import Tutorial from './Tutorial';
import {setLanguage} from './i18n';
const knight='M11 51 L18 45 C20 40 15 34 16 25 C17 17 22 12 30 11 L32 3 L36 9 L41 5 L42 14 L50 18 L55 24 L53 29 L46 31 L38 26 C38 32 41 38 47 43 L52 51 Z';
let host:HTMLDivElement;let root:ReturnType<typeof createRoot>;
afterEach(()=>{if(root)act(()=>root.unmount());host?.remove();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=false;});
function mount(node:React.ReactNode){
 (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 setLanguage('ru');host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);act(()=>root.render(node));
}
describe('силуэт коня в настоящих карточках',()=>{
 it('справочник выводит обновлённый путь',()=>{
  mount(createElement(Encyclopedia,{onClose:()=>{}}));
  expect(host.querySelector('[data-testid="codex-card-knight"] .glyph-knight path')?.getAttribute('d')).toBe(knight);
 });
 it('каталог билдера выводит тот же путь',()=>{
  mount(createElement(Tutorial,{onComplete:()=>{},onSkip:()=>{},startAt:4}));
  expect(host.querySelector('[data-tutorial-target="piece-card-knight"] .glyph-knight path')?.getAttribute('d')).toBe(knight);
 });
});
