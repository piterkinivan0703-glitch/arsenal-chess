import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import { D1Store } from './d1';
import { GameClock } from './clock';
import { defaultConfig } from './config';
import { anonPlayerId } from './playerId';
import { Room, type RoomTransport } from './room';
import type { ServerMessage } from './protocol';
import { RatingService } from './ratingService';

type End = 'checkmate' | 'resign' | 'disconnect' | 'timeout' | 'draw';
const cases: End[] = ['checkmate','resign','disconnect','timeout','draw'];

async function runGame(mode: 'casual'|'rated', end: End) {
  const unique=crypto.randomUUID();
  const names={white:`Белые-${unique}`,black:`Чёрные-${unique}`};
  const ids={white:anonPlayerId(names.white),black:anonPlayerId(names.black)};
  const roomId=`mode-${unique}`;
  const store=new D1Store(env.DB);
  // A previous rated result gives both players a real profile, rank and history.
  const seed=await store.computeAndQueueRatedGame({roomId:`seed-${unique}`,whiteId:ids.white,blackId:ids.black,names,result:'white',reason:'checkmate',catalogVersion:'test',replay:[],finalStateJson:null});
  await seed.persist();
  const beforeWhite=await store.getProfileMsg(ids.white);
  const beforeBlack=await store.getProfileMsg(ids.black);
  const beforeRow=await store.getLeaderboardRowForPlayer(ids.white);
  const sent: ServerMessage[]=[];
  const saved: Promise<void>[]=[];
  const onRated=vi.fn(async (input: Parameters<D1Store['computeAndQueueRatedGame']>[0])=>{
    const rated=await store.computeAndQueueRatedGame(input);
    await rated.persist();
    return rated.outcome;
  });
  const transport: RoomTransport={
    sendToSlot:(_room,_color,msg)=>sent.push(msg),
    broadcastRoom:(_room,msg)=>sent.push(msg),
    onRoomClosed:()=>{},closeSocket:()=>{},
    onGameOver:(info)=>{saved.push(store.recordCasualGame(info));},
    onRatedGame:onRated,
  };
  const now=Date.now();
  const room=new Room(roomId,{...defaultConfig(),graceMs:50},transport);
  room.mode=mode;
  const white=room.addPlayer('white',{name:names.white,socketId:'a',token:'a',playerId:ids.white});
  const black=room.addPlayer('black',{name:names.black,socketId:'b',token:'b',playerId:ids.black});
  room.phase='playing';
  room.clock=new GameClock({baseSec:1,incSec:0},now);
  room.state=createTestState([
    {id:'wc',type:'commander',color:'white',square:'c6'},
    {id:'wq',type:'queen',color:'white',square:'a6'},
    {id:'bc',type:'commander',color:'black',square:'a8'},
    {id:'bp',type:'pawn',color:'black',square:'h7'},
  ],{turn:'white',mana:{white:0,black:0}});
  switch(end) {
    case 'checkmate': expect(room.move(white,{from:'a6',to:'b7',seq:1},now+1).ok).toBe(true); break;
    case 'resign': expect(room.resign(white,now+1).ok).toBe(true); break;
    case 'disconnect': room.disconnect(white,now+1); await room.tick(now+52); break;
    case 'timeout': await room.tick(now+1001); break;
    case 'draw': expect(room.drawOffer(white).ok).toBe(true); expect(room.drawAccept(black,now+1).ok).toBe(true); break;
  }
  await room.waitForPendingFinish();
  await Promise.all(saved);
  const afterWhite=await store.getProfileMsg(ids.white);
  const afterBlack=await store.getProfileMsg(ids.black);
  const afterRow=await store.getLeaderboardRowForPlayer(ids.white);
  const games=await env.DB.prepare('SELECT result, reason FROM Game WHERE id LIKE ?').bind(`${roomId}_%`).all<{result:string;reason:string}>();
  const rated=await env.DB.prepare('SELECT id FROM RatedGame WHERE id LIKE ?').bind(`rated_${roomId}_%`).all<{id:string}>();
  return {beforeWhite,beforeBlack,beforeRow,afterWhite,afterBlack,afterRow,games:games.results,rated:rated.results,onRated,sent};
}

describe('рейтинг изолирован по серверному режиму, для всех исходов', () => {
  it.each(cases)('casual %s: история партии есть, но Glicko и история рейтинга не меняются',async end=>{
    const r=await runGame('casual',end);
    expect(r.onRated).not.toHaveBeenCalled();
    for(const [before,after] of [[r.beforeWhite,r.afterWhite],[r.beforeBlack,r.afterBlack]] as const) {
      expect(after.rating).toBe(before.rating);
      expect(after.ratingDeviation).toBe(before.ratingDeviation);
      expect(after.league).toBe(before.league);
      expect(after.ratedGamesCount).toBe(before.ratedGamesCount);
      expect(after.history).toEqual(before.history);
      expect(after.ratingHistory).toEqual(before.ratingHistory);
    }
    expect(r.afterRow).toMatchObject({rating:r.beforeRow!.rating,league:r.beforeRow!.league,ratedGamesCount:r.beforeRow!.ratedGamesCount});
    expect(r.rated).toHaveLength(0);
    expect(r.games).toHaveLength(1);
    const over=r.sent.find(m=>m.type==='game_over');
    expect(over?.type).toBe('game_over');
    if(over?.type==='game_over') expect(over.rating).toBeUndefined();
  });
  it.each(cases)('rated %s: сохраняет начисление Glicko и рейтинговую историю',async end=>{
    const r=await runGame('rated',end);
    expect(r.onRated).toHaveBeenCalledOnce();
    expect(r.afterWhite.rating).not.toBe(r.beforeWhite.rating);
    expect(r.afterBlack.rating).not.toBe(r.beforeBlack.rating);
    expect(r.afterWhite.history).toHaveLength(r.beforeWhite.history.length+1);
    expect(r.rated).toHaveLength(1);
    const over=r.sent.find(m=>m.type==='game_over');
    expect(over?.type).toBe('game_over');
    if(over?.type==='game_over') expect(over.rating?.delta).not.toBe(0);
  });
  it('casual не меняет место в таблице, даже у откалиброванного игрока',async()=>{
    const rating=new RatingService({now:()=>Date.UTC(2026,1,1)});
    const base={whiteId:'w',blackId:'b',names:{white:'W',black:'B'},result:'white' as const,reason:'checkmate',catalogVersion:'test',replay:[],finalStateJson:null};
    for(let i=0;i<10;i++) rating.applyRatedGame({...base,roomId:`seed${i}`});
    const before=rating.profile('w'); const leaderboard=rating.leaderboard(); const rank=rating.leaderboardRank('w');
    const transport:RoomTransport={sendToSlot:()=>{},broadcastRoom:()=>{},onRoomClosed:()=>{},closeSocket:()=>{},onGameOver:()=>{},onRatedGame:input=>rating.applyRatedGame(input)};
    const room=new Room('friendly',defaultConfig(),transport); room.mode='casual';
    room.addPlayer('white',{name:'W',socketId:'a',token:'a',playerId:'w'});
    room.addPlayer('black',{name:'B',socketId:'b',token:'b',playerId:'b'});
    await room.finish('resignation','black');
    expect(rating.profile('w')).toEqual(before);
    expect(rating.leaderboardRank('w')).toBe(rank);
    expect(rating.leaderboard()).toEqual(leaderboard);
  });
});
