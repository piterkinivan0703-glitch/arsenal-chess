// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createTestState, applyTurn, listMoves } from '@arsenal/rules-engine';
import type { Cast, GameEvent, GameState } from '@arsenal/rules-engine';
import Game from './Game';
import Glyph from './Glyph';
import { setLanguage } from './i18n';

const noop = () => undefined;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers(); setLanguage('ru');
  (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);
});
afterEach(() => {
  act(()=>root.unmount());host.remove();vi.useRealTimers();
  (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=false;
});
function fixture(type: string, targetColor: 'white'|'black'='black') {
 return createTestState([
  {id:'wc',type:'commander',color:'white',square:'a1'},
  {id:'hero',type,color:'white',square:'d4'},
  {id:'target',type:'pawn',color:targetColor,square:'d6'},
  {id:'bc',type:'commander',color:'black',square:'h8'},
 ], {turn:'white',mana:{white:10,black:0}});
}
function mount(game:GameState, initialEvents:GameEvent[]=[]) {
 let setPendingExternal:(casts:Cast[])=>void = noop;
 function Harness(){
  const [pending,setPending]=useState<Cast[]>([]);
  const [selected,setSelected]=useState<string|null>(null);
  const [targeting,setTargeting]=useState(false);
  setPendingExternal=setPending;
  return <Game game={game} previous={game} lastEvents={initialEvents} pending={pending} move={null} selected={selected}
   targeting={targeting} captures={0} castCount={0} handoff={false} passEnabled={false} select={setSelected}
   setTargeting={setTargeting} addCast={cast=>{setPending(prev=>[...prev,cast]);setTargeting(false)}}
   removeCast={index=>setPending(prev=>prev.slice(0,index))} chooseMove={noop} clear={()=>setPending([])} commit={noop}
   continueTurn={noop} togglePass={noop} exit={noop} rematch={noop}/>;
 }
 act(()=>root.render(createElement(Harness)));
 return {setPending:(casts:Cast[])=>act(()=>setPendingExternal(casts))};
}
const click=(selector:string)=>{const el=host.querySelector<HTMLElement>(selector);expect(el,selector).not.toBeNull();act(()=>el!.click());};
function useTargetAbility() {click('[data-square="d4"]');click('.ability-button');click('[data-square="d6"]');}

describe('анимации способностей', () => {
 it.each([['striker','shot'],['archer','shot'],['iceMage','freeze'],['priest','shield']] as const)(
  '%s: по реальному выбору цели запускается %s и очищается', (type,effect)=>{
   mount(fixture(type,type==='priest'?'white':'black'));
   useTargetAbility();
   const el=host.querySelector(`.ability-fx-${effect}`);expect(el).not.toBeNull();
   if(effect==='shot')expect(el?.parentElement?.className).toBe('ability-shot-layer');
   else expect(el?.closest('[data-square]')?.getAttribute('data-square')).toBe('d6');
   act(()=>vi.advanceTimersByTime(400));expect(host.querySelector(`.ability-fx-${effect}`)).toBeNull();
  });
 it('дракон: реальный выбор направления зажигает три клетки на полсекунды',()=>{
  mount(fixture('dragon'));click('[data-square="d4"]');click('.ability-button');
  const north=[...host.querySelectorAll<HTMLButtonElement>('.directions button')].find(b=>b.textContent?.includes('Север'));
  expect(north).toBeDefined();act(()=>north!.click());
  for(const sq of ['d5','c6','e6'])expect(host.querySelector(`[data-square="${sq}"] .ability-fx-breath`)).not.toBeNull();
  act(()=>vi.advanceTimersByTime(500));expect(host.querySelector('.ability-fx-breath')).toBeNull();
 });
 it('повтор после отмены создаёт новый DOM-элемент и повторяет анимацию',()=>{
  const {setPending}=mount(fixture('archer'));useTargetAbility();
  const first=host.querySelector('.ability-fx-shot');
  setPending([]);act(()=>vi.advanceTimersByTime(400));useTargetAbility();
  expect(host.querySelector('.ability-fx-shot')).not.toBe(first);
 });
 it('настоящие события движка после подтверждённого хода анимируют ход соперника/бота',()=>{
  const game=fixture('archer');const cast:Cast={pieceId:'hero',abilityId:'shot',target:'d6'};
  const move=listMoves(game,[cast])[0]!;const result=applyTurn(game,{casts:[cast],move});
  expect(result.ok).toBe(true);if(!result.ok)return;
  mount(game,result.events);expect(host.querySelector('.ability-fx-shot')).not.toBeNull();
  act(()=>vi.advanceTimersByTime(400));expect(host.querySelector('.ability-fx-shot')).toBeNull();
 });
 it('превращённый ферзь рисуется ферзём, а не пешкой',()=>{
  const html=renderToStaticMarkup(createElement(Glyph,{type:'queen',color:'white'}));
  expect(html).toContain('glyph-queen');expect(html).not.toContain('glyph-pawn');
 });
});
