import { describe, expect, it } from 'vitest';
import { applyTurn, cloneState, createTestState, deserialize, getAbilityTargets, previewCasts, serialize } from './index';

const setup = (shield = false) => createTestState([
  { id:'wc', type:'commander', color:'white', square:'a1' },
  { id:'ws', type:'striker', color:'white', square:'e4' },
  { id:'wp', type:'pawn', color:'white', square:'b2' },
  { id:'bp', type:'pawn', color:'black', square:'e6', shield },
  { id:'bc', type:'commander', color:'black', square:'h8' },
], {turn:'white', mana:{white:5,black:0}});

describe('captured pieces and selectable ability targets', () => {
  it('tracks captures through preview, commit, serialization and cloning without mutating the original', () => {
    const state=setup();
    const cast={pieceId:'ws',abilityId:'shot',target:'e6'};
    expect(getAbilityTargets(state,'ws','shot')).toContain('e6');
    const preview=previewCasts(state,[cast]);
    expect('state' in preview && preview.state.capturedPieces?.white).toEqual([{type:'pawn',color:'black'}]);
    expect(state.capturedPieces?.white).toEqual([]);
    const result=applyTurn(state,{casts:[cast],move:{pieceId:'wp',to:'b3'}});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(deserialize(serialize(result.state)).capturedPieces?.white).toEqual([{type:'pawn',color:'black'}]);
    const clone=cloneState(result.state);
    clone.capturedPieces!.white[0]!.type='queen';
    expect(result.state.capturedPieces!.white[0]!.type).toBe('pawn');
  });
  it('does not record shield breaks and restores older state without history', () => {
    const state=setup(true);
    const preview=previewCasts(state,[{pieceId:'ws',abilityId:'shot',target:'e6'}]);
    expect('state' in preview && preview.state.capturedPieces?.white).toEqual([]);
    const old={...state}; delete old.capturedPieces;
    expect(deserialize(JSON.stringify(old)).capturedPieces).toEqual({white:[],black:[]});
    expect(getAbilityTargets({...state,mana:{white:0,black:0}},'ws','shot')).toEqual([]);
  });
  it('records an ordinary capture', () => {
    const state=setup(); state.pieces.find(p=>p.id==='bp')!.square='d5';
    const result=applyTurn(state,{casts:[],move:{pieceId:'ws',to:'d5'}});
    expect(result.ok).toBe(true);
    if(result.ok) expect(result.state.capturedPieces?.white).toEqual([{type:'pawn',color:'black'}]);
  });
});
