import { describe, expect, it } from 'vitest';
import { applyTurn, canFinishWithSelfCasts, createTestState, enumerateLegalTurns } from './index';

function position(phase: number) {
  return createTestState([
    {id:'w',type:'commander',color:'white',square:'a1'},
    {id:'egg',type:'egg',color:'white',square:'e4',phase},
    {id:'b',type:'commander',color:'black',square:'h8'},
    {id:'pawn',type:'pawn',color:'black',square:'h7'},
  ],{mana:{white:10}});
}

describe('старые реплеи и новый мгновенный self-cast',()=>{
  it.each([[1,'awakening','egg',2],[2,'transformation','dragon',undefined]] as const)(
    'фаза %i: %s не предлагается как новый ход, но старый реплей читается', (phase, abilityId, type, nextPhase)=>{
      const state=position(phase); const casts=[{pieceId:'egg',abilityId}];
      expect(canFinishWithSelfCasts(state,casts)).toBe(false);
      expect(enumerateLegalTurns(state).some(t=>t.move===null && t.casts[0]?.abilityId===abilityId)).toBe(false);
      const result=applyTurn(state,{casts,move:null});
      expect(result.ok).toBe(true); if(!result.ok)return;
      const egg=result.state.pieces.find(p=>p.id==='egg')!;
      expect(egg.type).toBe(type); expect(egg.phase).toBe(nextPhase);
      expect(egg.cooldowns[abilityId]).toBe(3); expect(result.state.turn).toBe('black');
      expect(result.state.totalHalfmoves).toBe(1); expect(result.state.mana.white).toBe(1);
    });
  it('пустой ход и каст не на себя без перемещения запрещены',()=>{
    const state=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'a',type:'archer',color:'white',square:'d4'},{id:'b',type:'commander',color:'black',square:'h8'},{id:'p',type:'pawn',color:'black',square:'d6'}],{mana:{white:10}});
    expect(applyTurn(state,{casts:[],move:null}).ok).toBe(false);
    expect(applyTurn(state,{casts:[{pieceId:'a',abilityId:'shot',target:'d6'}],move:null}).ok).toBe(false);
    expect(applyTurn(state,{casts:[{pieceId:'a',abilityId:'shot',target:'d6'}],move:{pieceId:'a',to:'c3'}}).ok).toBe(true);
  });
  it('нельзя пропустить ход под шахом',()=>{
    const state=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'egg',type:'egg',color:'white',square:'e4'},{id:'b',type:'commander',color:'black',square:'h8'},{id:'r',type:'rook',color:'black',square:'a6'}],{mana:{white:10}});
    expect(applyTurn(state,{casts:[{pieceId:'egg',abilityId:'awakening'}],move:null}).ok).toBe(false);
  });
});
