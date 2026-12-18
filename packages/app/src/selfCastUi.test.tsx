// @vitest-environment jsdom
import { act, createElement, useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import Game from './Game';
import { appReducer, initialAppState } from './App';
const noop=()=>{};
function Example({phase}:{phase:number}) {
  const game=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'egg',type:'egg',color:'white',square:'e4',phase},{id:'pawn',type:'pawn',color:'white',square:'b2'},{id:'b',type:'commander',color:'black',square:'h8'}],{mana:{white:10}});
  const [s,dispatch]=useReducer(appReducer,{...initialAppState,screen:'game',mode:'hotseat',game,passEnabled:false});
  return <><output data-testid="turn-state" data-turn={s.game?.turn} data-mana={s.game?.mana.white} data-cooldown={s.game?.pieces.find(p=>p.id==='egg')?.cooldowns[phase===1?'awakening':'transformation']} /><Game game={s.game!} pending={s.pending} move={s.move} selected={s.selected} targeting={s.targeting} lastEvents={s.events} previous={s.previous} captures={s.captures} castCount={s.casts} handoff={false} passEnabled={false}
    select={value=>dispatch({type:'select',value})} setTargeting={value=>dispatch({type:'target',value})} addCast={value=>dispatch({type:'cast',value})} playSelfCast={value=>dispatch({type:'instantEggCast',value})} removeCast={index=>dispatch({type:'remove',index})} chooseMove={value=>dispatch({type:'move',value})} playMove={value=>{dispatch({type:'move',value});dispatch({type:'commit'});}} clear={()=>dispatch({type:'clear'})} commit={()=>dispatch({type:'commit'})} continueTurn={noop} togglePass={noop} exit={noop} rematch={noop}/></>;
}
afterEach(()=>localStorage.removeItem('confirmMoveEnabled'));
describe('мгновенное превращение яйца',()=>{
  for (const phase of [1,2]) for (const confirmation of [false,true]) for (const piece of ['egg','pawn']) {
    it(`фаза ${phase}, confirm=${confirmation}, ходит ${piece}`,()=>{
      localStorage.setItem('confirmMoveEnabled',String(confirmation));
      (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
      const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
      act(()=>root.render(createElement(Example,{phase})));
      const click=(selector:string)=>act(()=>host.querySelector<HTMLButtonElement>(selector)!.click());
      click('[data-square="e4"]');click('[data-tutorial-target="cmd-ability"]');
      expect(host.querySelector(`[data-square="e4"] .glyph-${phase===1?'egg-hatchling':'dragon'}`)).not.toBeNull();
      const status=host.querySelector('[data-testid="turn-state"]')!;
      expect(status.getAttribute('data-turn')).toBe('white');expect(status.getAttribute('data-mana')).toBe('1');expect(status.getAttribute('data-cooldown')).toBe('3');
      expect(host.querySelector('.pending-list')?.textContent??'').not.toMatch(/Пробуждение|Превращение/);
      expect(host.querySelector('.confirm')).toBeNull();
      click('.cancel-turn');
      expect(host.querySelector(`[data-square="e4"] .glyph-${phase===1?'egg-hatchling':'dragon'}`)).not.toBeNull();
      click(`[data-square="${piece==='egg'?'e4':'b2'}"]`);click(`[data-square="${piece==='egg'?'e5':'b3'}"]`);
      if(confirmation) click('.confirm');
      expect(status.getAttribute('data-turn')).toBe('black');
      expect(host.querySelector(`[data-square="${piece==='egg'?'e5':'b3'}"] [data-piece="${piece==='egg'?(phase===1?'egg':'dragon'):'pawn'}"]`)).not.toBeNull();
      act(()=>root.unmount());host.remove();
    });
  }
});
