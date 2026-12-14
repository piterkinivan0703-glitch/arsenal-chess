// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Armies, ArmyUnit, Color } from '@arsenal/rules-engine';
import Builder from './Builder';
import type { BuilderSource } from './Builder';
import { appReducer, initialAppState } from './App';
import { makePreset, mirror } from './data';
import { setLanguage } from './i18n';

let root: Root;
let host: HTMLElement;
const noop = () => undefined;

function mount(source: BuilderSource, initial: Armies, limit = 24) {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  function Harness() {
    const [armies,setArmies]=useState(initial);
    const [currentLimit,setLimit]=useState(limit);
    return createElement(Builder, {armies,limit:currentLimit,side:'white',setSide:noop,setLimit,
      setArmy:(color: Color, value: ArmyUnit[])=>setArmies(previous=>({...previous,[color]:value})),
      start:noop,entrySource:source,hotseatPresetControls:source==='hotseat',showLimitPanel:true});
  }
  act(()=>root.render(createElement(Harness)));
  return host;
}
const click=(node:Element|null)=>{expect(node).not.toBeNull();act(()=>(node as HTMLElement).click());};
beforeEach(()=>{(globalThis as unknown as {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();setLanguage('ru');});
afterEach(()=>{if(root)act(()=>root.unmount());host?.remove();vi.restoreAllMocks();(globalThis as unknown as {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=false;});

describe('зафиксированный лимит хотсита',()=>{
  it('редьюсер не разрешает обойти выбранный лимит действием limit',()=>{
    const state=appReducer(initialAppState,{type:'hotseatStart',weightLimit:24});
    expect(appReducer(state,{type:'limit',value:50}).limit).toBe(24);
  });
  it('зеркалирование тяжёлой чужой армии не меняет активную и показывает причину',()=>{
    const white=makePreset('Классика','white');
    const heavy=[...makePreset('Классика','black'),{type:'dragon',square:'f7'}];
    const el=mount('hotseat',{white,black:heavy});
    const weight=el.querySelector('[data-testid="builder-weight"]')!.textContent;
    click(el.querySelector('[data-tutorial-target="mirror"]'));
    expect(el.querySelector('[data-testid="builder-weight"]')!.textContent).toBe(weight);
    expect(el.querySelector('[data-testid="builder-weight-error"]')?.textContent).toContain('> 24');
    expect(el.querySelectorAll('.builder-board [data-tutorial-target-piece]')).toHaveLength(white.length);
  });
  it.each(['bot-lobby','online-lobby'] as const)('%s: переключатель без lockLimit работает как прежде',source=>{
    const white=makePreset('Классика','white');
    const el=mount(source,{white,black:mirror(white)});
    expect(el.querySelector('[data-testid="builder-hotseat-limit"]')).toBeNull();
    click([...el.querySelectorAll('.limit-switch button')].find(b=>b.textContent==='36') ?? null);
    expect(el.querySelector('.limit-switch button.active')?.textContent).toBe('36');
    expect(el.querySelector('[data-testid="builder-weight"]')?.textContent).toContain('/ 36');
  });
});
