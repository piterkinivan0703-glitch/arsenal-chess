import { describe, expect, it } from 'vitest';
import { defaultCatalog } from '@arsenal/catalog';
import { applyTurn, createGame, listMoves, validateArmy } from '@arsenal/rules-engine';
import { makePreset, mirror, presetNames } from './data';

describe('подготовка армий', () => {
 it.each(presetNames)('пресет %s валиден для обеих сторон и всех лимитов', name => {
  for(const side of ['white','black'] as const) for(const limit of [24,36,50]) {
   expect(validateArmy(makePreset(name,side),side,limit,defaultCatalog)).toEqual([]);
  }
 });
 it('зеркалирование дважды сохраняет расстановку',()=>{
  const army=makePreset('Классика','white');
  expect(mirror(mirror(army))).toEqual(army);
  expect(validateArmy(mirror(army),'black',24,defaultCatalog)).toEqual([]);
 });
 it('партия с пресетами начинается и совершает первый ход',()=>{
  const state=createGame({white:makePreset('Классика','white'),black:makePreset('Классика','black')},{weightLimit:24});
  const move=listMoves(state)[0];expect(move).toBeDefined();
  const result=applyTurn(state,{casts:[],move:move!});
  expect(result.ok).toBe(true);
  if(result.ok)expect(result.state.turn).toBe('black');
 });
});
