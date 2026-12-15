// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Settings from './Settings';
import { setLanguage } from './i18n';
import Tutorial from './Tutorial';
import { isConfirmMoveEnabled } from './storage';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  localStorage.removeItem('confirmMoveEnabled');
  setLanguage('ru');
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  host=document.createElement('div'); document.body.appendChild(host); root=createRoot(host);
});
afterEach(() => { act(()=>root.unmount()); host.remove(); localStorage.removeItem('confirmMoveEnabled'); (globalThis as any).IS_REACT_ACT_ENVIRONMENT=false; });
describe('настройка подтверждения', () => {
  it('по умолчанию выключена и сохраняет переключение', () => {
    const noop=()=>{};
    act(()=>root.render(createElement(Settings,{mute:false,title:'',gold:0,toggleMute:noop,onBack:noop,onReplayTutorial:noop,onPrivacy:noop,onTerms:noop,onDeleteAccount:async()=>true})));
    expect(isConfirmMoveEnabled()).toBe(false);
    const checkbox=host.querySelector<HTMLInputElement>('input[aria-label="Подтверждать ходы кнопкой"]')!;
    expect(checkbox.checked).toBe(false);
    act(()=>checkbox.click()); expect(isConfirmMoveEnabled()).toBe(true);
    act(()=>checkbox.click()); expect(isConfirmMoveEnabled()).toBe(false);
  });
  it('в обучении без кнопки ход применяется сразу', () => {
    vi.useFakeTimers();
    act(()=>root.render(createElement(Tutorial,{onComplete:()=>{},onSkip:()=>{},startAt:1})));
    expect(host.querySelector('.confirm')).toBeNull();
    act(()=>host.querySelector<HTMLButtonElement>('[data-square="g1"]')!.click());
    act(()=>host.querySelector<HTMLButtonElement>('[data-square="f3"]')!.click());
    expect(host.querySelector('[data-square="f3"] [data-piece="knight"]')).not.toBeNull();
    expect(host.textContent).toContain('Верно!');
    vi.useRealTimers();
  });
  it('в обучении кнопка видна при включённой настройке', () => {
    localStorage.setItem('confirmMoveEnabled','true');
    act(()=>root.render(createElement(Tutorial,{onComplete:()=>{},onSkip:()=>{},startAt:1})));
    expect(host.querySelector('.confirm')).not.toBeNull();
  });
});
