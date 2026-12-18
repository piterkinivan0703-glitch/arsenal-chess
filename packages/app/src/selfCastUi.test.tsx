// @vitest-environment jsdom
import { act, createElement, useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import Game from './Game';
import { appReducer, initialAppState } from './App';

const noop=()=>{};
function Example({phase}:{phase:number}) {
  const game=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'egg',type:'egg',color:'white',square:'e4',phase},{id:'b',type:'commander',color:'black',square:'h8'}],{mana:{white:10}});
  const [s,dispatch]=useReducer(appReducer,{...initialAppState,screen:'game',mode:'hotseat',game,passEnabled:false});
  return <><output data-testid="turn-state" data-turn={s.game?.turn} data-mana={s.game?.mana.white} data-cooldown={s.game?.pieces.find(p=>p.id==='egg')?.cooldowns[phase===1?'awakening':'transformation']} /><Game game={s.game!} pending={s.pending} move={s.move} selected={s.selected} targeting={s.targeting} lastEvents={s.events} previous={s.previous} captures={s.captures} castCount={s.casts} handoff={false} passEnabled={false}
    select={value=>dispatch({type:'select',value})} setTargeting={value=>dispatch({type:'target',value})} addCast={value=>dispatch({type:'cast',value})} playSelfCast={value=>{dispatch({type:'cast',value});dispatch({type:'commit'});}} removeCast={index=>dispatch({type:'remove',index})} chooseMove={value=>dispatch({type:'move',value})} clear={()=>dispatch({type:'clear'})} commit={()=>dispatch({type:'commit'})} continueTurn={noop} togglePass={noop} exit={noop} rematch={noop}/></>;
}

afterEach(()=>localStorage.removeItem('confirmMoveEnabled'));
describe('подтверждение самоприменения в интерфейсе',()=>{
  it.each([[1,'egg','2'],[2,'dragon','1']] as const)('фаза %s: выбрать яйцо, каст, подтвердить без хода', (phase,type,nextPhase)=>{
    localStorage.setItem('confirmMoveEnabled','true');
    (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
    act(()=>root.render(createElement(Example,{phase})));
    act(()=>host.querySelector<HTMLButtonElement>('[data-square="e4"]')!.click());
    act(()=>host.querySelector<HTMLButtonElement>('[data-tutorial-target="cmd-ability"]')!.click());
    const confirm=host.querySelector<HTMLButtonElement>('[data-tutorial-target="cmd-confirm"]')!;
    expect(confirm).not.toBeNull(); expect(confirm.disabled).toBe(false);
    expect(host.querySelector('.pending-panel')?.textContent).toMatch(/Пробуждение|Превращение|Awakening|Transformation/);
    act(()=>confirm.click());
    const square=host.querySelector('[data-square="e4"]')!;
    expect(square.querySelector(`[data-piece="${type}"]`)).not.toBeNull();
    expect(square.querySelector(`[data-phase="${nextPhase}"]`)).not.toBeNull();
    act(()=>root.unmount());host.remove();
  });
  it.each([[1,'egg','2'],[2,'dragon','1']] as const)('без подтверждения фаза %s сразу завершает ход', (phase,type,nextPhase)=>{
    localStorage.removeItem('confirmMoveEnabled');
    (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
    act(()=>root.render(createElement(Example,{phase})));
    act(()=>host.querySelector<HTMLButtonElement>('[data-square="e4"]')!.click());
    act(()=>host.querySelector<HTMLButtonElement>('[data-tutorial-target="cmd-ability"]')!.click());
    expect(host.querySelector('[data-tutorial-target="cmd-confirm"]')).toBeNull();
    const square=host.querySelector('[data-square="e4"]')!;
    expect(square.querySelector(`[data-piece="${type}"]`)).not.toBeNull();
    expect(square.querySelector(`[data-phase="${nextPhase}"]`)).not.toBeNull();
    expect(host.querySelector('.bottom-player .mana-label')?.textContent).toContain('1');
    expect(host.querySelector('[data-testid="turn-state"]')?.getAttribute('data-turn')).toBe('black');
    expect(host.querySelector('[data-testid="turn-state"]')?.getAttribute('data-mana')).toBe('1');
    expect(host.querySelector('[data-testid="turn-state"]')?.getAttribute('data-cooldown')).toBe('3');
    act(()=>root.unmount());host.remove();
  });

});
