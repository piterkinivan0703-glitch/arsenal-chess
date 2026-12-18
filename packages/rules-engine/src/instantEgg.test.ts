import { describe, expect, it } from 'vitest';
import { applyInstantEggCast, applyTurn, createTestState, listCasts, listMoves, previewCasts } from './index';

describe('мгновенный каст яйца',()=>{
  it.each([[1,'awakening','egg',2],[2,'transformation','dragon',undefined]] as const)('фаза %s оставляет ход открытым и сохраняет лимит', (phase,abilityId,type,nextPhase)=>{
    const state=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'egg',type:'egg',color:'white',square:'e4',phase},{id:'s',type:'striker',color:'white',square:'d4'},{id:'p',type:'pawn',color:'black',square:'d6'},{id:'b',type:'commander',color:'black',square:'h8'}],{mana:{white:10},halfmoveClock:15});
    const result=applyInstantEggCast(state,{pieceId:'egg',abilityId});expect(result.ok).toBe(true);if(!result.ok)return;
    expect(state.pieces.find(p=>p.id==='egg')?.phase).toBe(phase);
    expect(result.state.pieces.find(p=>p.id==='egg')).toMatchObject({type,cooldowns:{[abilityId]:3}});
    expect(result.state.pieces.find(p=>p.id==='egg')?.phase).toBe(nextPhase);
    expect(result.state.turn).toBe('white');expect(result.state.totalHalfmoves).toBe(0);expect(result.state.mana.white).toBe(1);
    expect(listMoves(result.state).some(m=>m.pieceId==='egg'&&m.to==='e5')).toBe(true);
    expect(listMoves(result.state).some(m=>m.pieceId==='w')).toBe(true);
    const shot={pieceId:'s',abilityId:'shot',target:'d6'};
    expect(listCasts(result.state)).toContainEqual(shot);
    expect('state' in previewCasts(result.state,[shot])).toBe(true);
    expect('error' in previewCasts(result.state,[shot,shot])).toBe(true);
    expect(applyTurn(result.state,{casts:[shot,shot],move:{pieceId:'egg',to:'e5'}}).ok).toBe(false);
    const completed=applyTurn(result.state,{casts:[],move:{pieceId:'egg',to:'e5'}});expect(completed.ok).toBe(true);
    if(completed.ok){expect(completed.state.halfmoveClock).toBe(0);expect(completed.state.instantCasts).toBeUndefined();}
  });
  it('не делает целевую способность необратимой',()=>{
    const state=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'s',type:'striker',color:'white',square:'d4'},{id:'p',type:'pawn',color:'black',square:'d6'},{id:'b',type:'commander',color:'black',square:'h8'}],{mana:{white:10}});
    expect(applyInstantEggCast(state,{pieceId:'s',abilityId:'shot',target:'d6'}).ok).toBe(false);
  });
});
