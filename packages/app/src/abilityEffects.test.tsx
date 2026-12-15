// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import type { GameEvent } from '@arsenal/rules-engine';
import Game from './Game';
import Glyph from './Glyph';

const noop = () => undefined;
const previous = createTestState([
  {id:'wc',type:'commander',color:'white',square:'a1'},
  {id:'archer',type:'archer',color:'white',square:'d4'},
  {id:'bc',type:'commander',color:'black',square:'h8'},
]);
function render(events: GameEvent[]) {
  return renderToStaticMarkup(createElement(Game, {
    game:previous,previous,lastEvents:events,pending:[],move:null,selected:null,targeting:false,
    captures:0,castCount:0,handoff:false,passEnabled:false,select:noop,setTargeting:noop,
    addCast:noop,removeCast:noop,chooseMove:noop,clear:noop,commit:noop,
    continueTurn:noop,togglePass:noop,exit:noop,rematch:noop,
  }));
}
function square(html:string, name:string) {
  return html.match(new RegExp(`<button(?=[^>]*data-square="${name}")[^>]*>[\\s\\S]*?</button>`))?.[0] ?? '';
}
describe('эффекты подтверждённых способностей', () => {
  it('рисует полёт выстрела на цели', () => {
    expect(square(render([{type:'cast',pieceId:'archer',abilityId:'shot',target:'g7'}]),'g7')).toContain('ability-fx-shot');
  });
  it('покрывает три клетки дыхания в направлении', () => {
    const html=render([{type:'cast',pieceId:'archer',abilityId:'breath',direction:'N'}]);
    for(const target of ['d5','c6','e6']) expect(square(html,target)).toContain('ability-fx-breath');
  });
  it('показывает заморозку и заклинание жреца на цели', () => {
    for(const [abilityId,css] of [['freeze','freeze'],['shield','shield']] as const) {
      expect(square(render([{type:'cast',pieceId:'archer',abilityId,target:'e5'}]),'e5')).toContain(`ability-fx-${css}`);
    }
  });
  it('превращённый ферзь рисуется ферзём, а не пешкой', () => {
    const html=renderToStaticMarkup(createElement(Glyph,{type:'queen',color:'white'}));
    expect(html).toContain('glyph-queen'); expect(html).not.toContain('glyph-pawn');
  });
});
