import { describe, expect, it } from 'vitest';
import { applyTurn, createTestState } from '@arsenal/rules-engine';
import { Room, type RoomTransport } from './room';
import { defaultConfig } from './config';
import { issueToken } from './tokens';

describe('мгновенный self-cast в комнате',()=>{
  it.each([[1,'awakening','egg'],[2,'transformation','dragon']] as const)('фаза %i сохраняется и синхронизируется', async (phase,ability,type)=>{
    const messages: Array<{color:string; msg:any}>=[];
    const transport:RoomTransport={sendToSlot:(_r,c,msg)=>messages.push({color:c,msg}),broadcastRoom:(_r,msg)=>messages.push({color:'both',msg}),onRoomClosed:()=>{},closeSocket:()=>{},onGameOver:()=>{}};
    const cfg=defaultConfig(); const room=new Room('self-test',cfg,transport); const token=await issueToken(cfg.jwtSecret,'self-test','white'); const w=room.addPlayer('white',{name:'w',socketId:'a',token});room.addPlayer('black',{name:'b',socketId:'b',token:'b'});
    room.phase='playing';const initial=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'egg',type:'egg',color:'white',square:'e4',phase},{id:'b',type:'commander',color:'black',square:'h8'}],{mana:{white:10}});room.state=initial;
    expect(room.ability(w,{figureId:'egg'}).ok).toBe(true);
    expect(w.pendingCasts).toHaveLength(0);
    expect(room.state?.pieces.find(p=>p.id==='egg')).toMatchObject({type,cooldowns:{[ability]:3}});
    expect(room.state?.turn).toBe('white');expect(room.state?.mana.white).toBe(1);expect(room.state?.totalHalfmoves).toBe(0);
    expect(messages.some(({color,msg})=>color==='black'&&msg.type==='action_update'&&msg.action==='useAbility'&&msg.state.mana.white===1)).toBe(true);
    expect(messages.some(({color,msg})=>color==='white'&&msg.type==='action_update'&&msg.events.some((e:any)=>e.type==='cast'))).toBe(true);
    expect(room.cancelAbility(w,0).ok).toBe(false);
    const restored=Room.restore(room.serialize(),cfg,transport);
    expect(restored.state).toEqual(room.state);
    const reconnected=await restored.reconnect('new-socket',token,Date.now());
    expect(reconnected.ok).toBe(true);
    if(reconnected.ok) { expect(reconnected.msg.state).toEqual(room.state); expect(reconnected.msg.pending.white).toEqual([]); }
    expect(room.move(w,{from:'e4',to:'e5',seq:1}).ok).toBe(true);
    expect(room.state?.turn).toBe('black');
    expect(room.replay[0]?.casts).toEqual([{pieceId:'egg',abilityId:ability}]);
    const replay=applyTurn(initial,room.replay[0]!);expect(replay.ok).toBe(true);if(replay.ok)expect(replay.state).toEqual(room.state);
  });
  it('очередь выстрела остаётся отменяемой, мгновенное превращение — нет',()=>{
    const transport:RoomTransport={sendToSlot:()=>{},broadcastRoom:()=>{},onRoomClosed:()=>{},closeSocket:()=>{},onGameOver:()=>{}};
    const room=new Room('mixed',defaultConfig(),transport);const w=room.addPlayer('white',{name:'w',socketId:'a',token:'a'});room.addPlayer('black',{name:'b',socketId:'b',token:'b'});
    room.phase='playing';room.state=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'egg',type:'egg',color:'white',square:'e4'},{id:'s',type:'striker',color:'white',square:'d4'},{id:'p',type:'pawn',color:'black',square:'d6'},{id:'b',type:'commander',color:'black',square:'h8'}],{mana:{white:10}});
    expect(room.ability(w,{figureId:'s',target:'d6'}).ok).toBe(true);
    expect(room.ability(w,{figureId:'egg'}).ok).toBe(true);
    expect(w.pendingCasts).toHaveLength(1);expect(room.state?.instantCasts).toHaveLength(1);
    const withShot=Room.restore(room.serialize(),defaultConfig(),transport);
    const initial=room.state!;
    expect(withShot.move(withShot.slots.white!,{from:'e4',to:'e5',seq:1}).ok).toBe(true);
    expect(withShot.state?.pieces.some(p=>p.id==='p')).toBe(false);
    expect(withShot.replay[0]?.casts.map(c=>c.abilityId)).toEqual(['awakening','shot']);
    expect(initial.mana.white).toBe(1);
    expect(room.cancelAbility(w,0).ok).toBe(true);
    expect(room.state?.pieces.find(p=>p.id==='egg')?.phase).toBe(2);
    expect(room.state?.mana.white).toBe(1);expect(room.state?.turn).toBe('white');
    expect(room.move(w,{from:'e4',to:'e5',seq:1}).ok).toBe(true);
  });
});
