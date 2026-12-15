// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import Game from './Game';
import { setLanguage } from './i18n';

it('casual online: сдача требует подтверждения и отправляется один раз', () => {
  (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  setLanguage('ru');
  const el=document.createElement('div');document.body.append(el);const root=createRoot(el);
  const resign=vi.fn();const noop=()=>{};
  const game=createTestState([{id:'w',type:'commander',color:'white',square:'a1'}, {id:'b',type:'commander',color:'black',square:'h8'}]);
  act(()=>root.render(createElement(Game,{game,pending:[],move:null,selected:null,targeting:false,lastEvents:[],previous:null,captures:0,castCount:0,handoff:false,passEnabled:false,select:noop,setTargeting:noop,addCast:noop,removeCast:noop,chooseMove:noop,clear:noop,commit:noop,continueTurn:noop,togglePass:noop,exit:noop,rematch:noop,online:{myColor:'white',connection:'green',opponentName:'Anna',opponentConnected:true,drawIncoming:false,drawOutgoing:false,onDrawOffer:noop,onDrawDecline:noop,onResign:resign}})));
  const button=[...el.querySelectorAll('button')].find(b=>b.textContent?.includes('Сдаться'))!;
  expect(button).toBeTruthy();act(()=>button.click());expect(resign).not.toHaveBeenCalled();
  const confirm=el.querySelector<HTMLButtonElement>('.danger-confirm')!;expect(confirm).toBeTruthy();
  act(()=>confirm.click());expect(resign).toHaveBeenCalledTimes(1);
  act(()=>root.unmount());el.remove();
});
