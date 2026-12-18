import { describe, expect, it } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import { Room, type RoomTransport } from './room';
import { defaultConfig } from './config';
import { parseClientMessageJson } from './protocol';

describe('онлайн-подтверждение self-каста',()=>{
  it.each([[1,'awakening','egg'],[2,'transformation','dragon']] as const)('фаза %i: очередь, завершение, снимок, защита от повтора', (phase,ability,type)=>{
    const messages: unknown[]=[]; const transport:RoomTransport={sendToSlot:(_r,_c,m)=>messages.push(m),broadcastRoom:(_r,m)=>messages.push(m),onRoomClosed:()=>{},closeSocket:()=>{},onGameOver:()=>{}};
    const room=new Room('self-test',defaultConfig(),transport); const w=room.addPlayer('white',{name:'w',socketId:'a',token:'a'});room.addPlayer('black',{name:'b',socketId:'b',token:'b'});
    room.phase='playing';room.state=createTestState([{id:'w',type:'commander',color:'white',square:'a1'},{id:'egg',type:'egg',color:'white',square:'e4',phase},{id:'b',type:'commander',color:'black',square:'h8'}],{mana:{white:10}});
    expect(room.ability(w,{figureId:'egg'}).ok).toBe(true);
    expect(room.commitSelfCasts(w,1).ok).toBe(true);
    expect(room.state?.pieces.find(p=>p.id==='egg')).toMatchObject({type,cooldowns:{[ability]:3}});
    expect(room.state?.turn).toBe('black');expect(room.state?.totalHalfmoves).toBe(1);
    expect(room.commitSelfCasts(w,1)).toMatchObject({ok:true,duplicate:true});
    expect(w.pendingCasts).toHaveLength(0);
    expect(messages.some((m:any)=>m.type==='state_snapshot'&&m.state.turn==='black')).toBe(true);
  });
  it('новое намерение передаёт seq и отклоняет неверный',()=>{
    expect(parseClientMessageJson('{"type":"turn_commit","seq":1}')).toMatchObject({ok:true,msg:{type:'turn_commit',seq:1}});
    expect(parseClientMessageJson('{"type":"turn_commit","seq":0}').ok).toBe(false);
  });
});
