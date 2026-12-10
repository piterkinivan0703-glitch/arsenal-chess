import { useEffect, useRef, useState } from 'react';
import { defaultCatalog, getEntry } from '@arsenal/catalog';
import type { AbilityDef } from '@arsenal/catalog';
import type { BotLevel } from '@arsenal/bot';
import { isInCheck, listCasts, listMoves, previewCasts } from '@arsenal/rules-engine';
import type { Cast, Color, Direction, GameEvent, GameState, Move } from '@arsenal/rules-engine';
import { LEAGUES } from '@arsenal/rating';
import type { League } from '@arsenal/rating';
import { DEFAULT_GAME_COSMETICS } from '@arsenal/cosmetics';
import type { GameCosmetics } from '@arsenal/cosmetics';
import { def } from './data';
import { boardSquaresFor, fileLabelsFor, isDarkSquare, moveDeltaFor, mySideColor, rankLabelsFor } from './boardOrientation';
import { useI18n } from './i18n';
import Glyph from './Glyph';
import CodexDialog from './CodexDialog';
import BookIcon from './CodexIcon';
import { codexPieceId, createLongPressTracker, resolveSquareClick } from './boardInspect';

/** Всё, что нужно экрану партии, чтобы играть против бота (необязательное). */
export interface BotView{level:BotLevel;thinking:boolean;onResign:()=>void}
/** Онлайн-режим: имя/связь, опциональные ставки на ничью и реванш. */
export interface RatingView{before:number;delta:number;after:number;newLeague:string|null}
export interface OnlineView{myColor:Color;connection:'green'|'yellow'|'red';opponentName:string;opponentConnected:boolean;drawIncoming:boolean;drawOutgoing:boolean;onDrawOffer:()=>void;onDrawDecline:()=>void;onRematch?:()=>void;
 /** Обратный отсчёт до техпоражения соперника (null — соперник на связи). */
 disconnectSec?:number|null;
 /** Этап 5: рейтинговый режим (лиги над доской, дельты, сдача с подтверждением). */
 rated?:{myRating:number|null;myLeague:string|null;opponentRating:number|null;opponentLeague:string|null;onResign:()=>void;myDelta?:RatingView|null;opponentDelta?:RatingView|null}|null}
type Props={game:GameState;pending:Cast[];move:Move|null;selected:string|null;targeting:boolean;lastEvents:GameEvent[];previous:GameState|null;captures:number;castCount:number;handoff:boolean;passEnabled:boolean;select:(id:string|null)=>void;setTargeting:(v:boolean)=>void;addCast:(c:Cast)=>void;removeCast:(i:number)=>void;chooseMove:(m:Move)=>void;clear:()=>void;commit:()=>void;continueTurn:()=>void;togglePass:()=>void;exit:()=>void;rematch:()=>void;bot?:BotView|null;online?:OnlineView|null;exitLabel?:string;hideExit?:boolean;/** Этап 6: экипированные скины (не влияют на правила). */cosmetics?:GameCosmetics|null};
function Mana({game,color,amount,tutorialTarget}:{game:GameState;color:Color;amount:number;tutorialTarget?:string}){const {t}=useI18n();const crystals=game.pieces.filter(p=>p.color===color&&p.type==='manaCrystal').length;return <div className="mana" data-tutorial-target={tutorialTarget}><div className="mana-label"><span>{t('game.mana')}</span><span>{amount} <small>/ 10</small></span></div><div className="pips">{Array.from({length:10},(_,i)=><i className={i<amount?'filled':''} key={i}/>)}</div><div className="mana-income">{t('game.manaNext')} <b>+2{crystals?` +${crystals} ◇`:''}</b></div></div>}
/** Плашка лиги: иконка + цвет + название (или «Калибровка»). */
function LeagueBadge({league,rating}:{league:string|null;rating:number|null}){
 const {t}=useI18n();
 if(rating===null)return <span className="league-badge calibrating" title={t('menu.calibrationLeft',{count:10})}>◌ {t('common.calibration')}</span>;
 const info=league?LEAGUES[league as League]:null;
 return <span className="league-badge" style={info?{borderColor:info.color,color:info.color}:undefined} title={league?t(`league.${league}`):t('common.calibration')}>{info&&league?`${info.icon} ${t(`league.${league}`)}`:`◌ ${t('common.calibration')}`} <b>{Math.round(rating)}</b></span>;
}
const reasonKey:Record<string,string>={checkmate:'status.checkmate',stalemate:'status.stalemate',draw_repetition:'status.draw_repetition',draw_sixty:'status.draw_sixty',draw_limit:'status.draw_limit',draw_agreement:'status.draw_agreement',resignation:'status.resignation',timeout:'status.timeout',disconnect:'status.disconnect'};

const BOARD_FILES = 'abcdefgh';
const ORTHOGONAL_DIRECTIONS: readonly (readonly [number, number])[] = [
 [1,0],[-1,0],[0,1],[0,-1],
];
const ABILITY_LINE_DIRECTIONS: readonly (readonly [number, number])[] = [
 ...ORTHOGONAL_DIRECTIONS,[1,1],[1,-1],[-1,1],[-1,-1],
];
const BREATH_DIRECTIONS: readonly Direction[] = ['N','E','S','W'];

/** Числа в range — редакционное описание из encyclopedia.json; используем их для визуальной геометрии. */
function documentedRangeLimit(range:string,fallback:number):number{
 const values=range.match(/\d+/g)?.map(Number)??[];
 return values.length?Math.max(...values):fallback;
}
function documentedRadius(range:string,fallback:number):number{
 const match=range.match(/(?:радиус|radius)\s*(\d+)/i);
 return match?Number(match[1]):documentedRangeLimit(range,fallback);
}
function boardSquare(file:number,rank:number):string|null{
 return file>=0&&file<8&&rank>=0&&rank<8?`${BOARD_FILES[file]}${rank+1}`:null;
}
function breathRangeFrom(square:string,direction:Direction):string[]{
 const file=BOARD_FILES.indexOf(square[0]??'');
 const rank=Number(square[1])-1;
 if(file<0||rank<0||rank>7)return [];
 const vectors:Record<Direction,readonly [number,number]>={N:[0,1],E:[1,0],S:[0,-1],W:[-1,0]};
 const perpendicular:Record<Direction,readonly [number,number]>={N:[1,0],S:[1,0],E:[0,1],W:[0,1]};
 const [forwardFile,forwardRank]=vectors[direction];
 const [sideFile,sideRank]=perpendicular[direction];
 const squares=[
  boardSquare(file+forwardFile,rank+forwardRank),
  boardSquare(file+forwardFile*2+sideFile,rank+forwardRank*2+sideRank),
  boardSquare(file+forwardFile*2-sideFile,rank+forwardRank*2-sideRank),
 ];
 return squares.filter((target):target is string=>target!==null);
}
/** Строит визуальную зону способности по форме её цели и документированной дальности. */
function abilityRangeSquares(square:string,ability:AbilityDef,documentedRange:string):string[]{
 const file=BOARD_FILES.indexOf(square[0]??'');
 const rank=Number(square[1])-1;
 if(file<0||rank<0||rank>7)return [];
 const result=new Set<string>();
 const add=(targetFile:number,targetRank:number)=>{
  const target=boardSquare(targetFile,targetRank);
  if(target)result.add(target);
 };
 switch(ability.target){
  case 'enemyOrthogonalExact':{
   const distance=documentedRangeLimit(documentedRange,ability.distance??2);
   for(const [df,dr] of ORTHOGONAL_DIRECTIONS)add(file+df*distance,rank+dr*distance);
   break;
  }
  case 'enemyLine':{
   const maximum=documentedRangeLimit(documentedRange,ability.distance??3);
   for(const [df,dr] of ABILITY_LINE_DIRECTIONS){
    for(let distance=1;distance<=maximum;distance++)add(file+df*distance,rank+dr*distance);
   }
   break;
  }
  case 'allyRadius':
  case 'enemyRadius':{
   const radius=documentedRadius(documentedRange,ability.radius??0);
   for(let df=-radius;df<=radius;df++){
    for(let dr=-radius;dr<=radius;dr++)add(file+df,rank+dr);
   }
   break;
  }
  case 'breath':
   for(const direction of BREATH_DIRECTIONS){
    for(const target of breathRangeFrom(square,direction))result.add(target);
   }
   break;
 }
 return [...result];
}

export default function Game(p:Props){
 const {t}=useI18n();
 const colorLabel=(color:Color):string=>t(`color.${color}`);
 const pieceLabel=(type:string):string=>{const value=t(`piece.${type}`);return value===`piece.${type}`?(def(type)?.name??t('piece.queen')):value;};
 const abilityLabel=(ability:{id:string;name:string}):string=>{const value=t(`ability.${ability.id}`);return value===`ability.${ability.id}`?ability.name:value;};
 const [confirmResign,setConfirmResign]=useState(false);
 // Кодекс: undefined — закрыт, null — общий список, строка — карточка типа фигуры.
 const [codexInitial,setCodexInitial]=useState<string|null|undefined>(undefined);
 const [inspectMode,setInspectMode]=useState(false);
 const longPressRef=useRef<ReturnType<typeof createLongPressTracker>|null>(null);
 if(!longPressRef.current)longPressRef.current=createLongPressTracker((type)=>setCodexInitial(codexPieceId(type)));
 useEffect(()=>()=>longPressRef.current?.cancel(),[]);
 const {game,pending,move,selected,targeting}=p; const cosmetic=p.cosmetics??DEFAULT_GAME_COSMETICS; const bot=p.bot??null; const online=p.online??null; const locked=!!bot&&(bot.thinking||game.turn!=='white')||!!online&&game.turn!==online.myColor; const botName=bot?t(`bot.${bot.level}.name`):t('color.black');
 /*
  * Ориентация доски: свои фигуры и своя стартовая зона — внизу экрана.
  * Переворачиваем только для онлайн-игры чёрными; бот и хотсит остаются
  * с Янтарём снизу (историческое поведение, его не ломаем).
  *
  * Меняется лишь ПОРЯДОК рендера клеток. Ключи остаются алгебраическими,
  * поэтому подсветки, drag&drop и выбор хода работают как раньше.
  */
 const myColor=mySideColor(online); const perspective=online?myColor:'white';
 const boardSquares=boardSquaresFor(perspective); const rankLabels=rankLabelsFor(perspective);
 const preview=previewCasts(game,pending); const working='state' in preview?preview.state:game;
 const casts=listCasts(game,pending);const moves=listMoves(game,pending);const piece=working.pieces.find(x=>x.id===selected);const ability=piece?def(piece.type)?.abilities[0]:undefined;const encyclopediaAbility=piece?getEntry(piece.type)?.ability:null;
 const abilityCasts=casts.filter(c=>c.pieceId===selected&&c.abilityId===ability?.id);const frozen=piece&&(working.frozenThisTurn.includes(piece.id)||piece.frozen>0);const cooldown=piece&&ability?(piece.cooldowns[ability.id]??0):0;
 const canHighlightAbilityRange=!!piece&&!!ability&&!!encyclopediaAbility&&working.mana[game.turn]>=encyclopediaAbility.manaCost&&cooldown===0;
 const abilityRange=new Set(canHighlightAbilityRange&&piece&&ability&&encyclopediaAbility?abilityRangeSquares(piece.square,ability,encyclopediaAbility.range):[]);
 const abilityTargets=new Set<string>(abilityCasts.flatMap(c=>c.abilityId===ability?.id&&c.target?[c.target]:[]));
 if(canHighlightAbilityRange&&piece&&ability?.target==='breath'){
  const piecesAtSquare=new Map(working.pieces.map(candidate=>[candidate.square,candidate]));
  for(const cast of abilityCasts){
   if(cast.abilityId!==ability.id||!cast.direction)continue;
   for(const square of breathRangeFrom(piece.square,cast.direction)){
    const target=piecesAtSquare.get(square);
    if(target&&target.color!==piece.color)abilityTargets.add(square);
   }
  }
 }
 const lastMove=[...p.lastEvents].reverse().find(e=>e.type==='move');const check=isInCheck(working,working.turn,defaultCatalog);
 const onlineLabel=(online?online.opponentName:t('game.enemy')).toUpperCase();
 function clickSquare(sq:string){
  if(locked)return;
  const target=working.pieces.find(x=>x.square===sq);
  if(targeting){const cast=abilityCasts.find(c=>c.target===sq);if(cast){p.addCast(cast);return;} if(target?.color===game.turn){p.select(target.id);p.setTargeting(false)}return;}
  const m=moves.find(x=>x.pieceId===selected&&x.to===sq);if(m){p.chooseMove(m);return;}
  if(target?.color===game.turn){p.select(target.id);return;}p.select(null);
 }
 function drop(sq:string,id:string){if(locked||inspectMode)return;const m=moves.find(x=>x.pieceId===id&&x.to===sq);if(m){p.select(id);p.chooseMove(m)}}
 function handleSquareClick(sq:string,occupantType?:string){
  const tracker=longPressRef.current!;
  const {intent,suppress}=resolveSquareClick({square:sq,pieceType:occupantType,inspectMode,suppress:tracker.getSuppress(),now:Date.now()});
  tracker.setSuppress(suppress);
  if(intent.kind==='inspect'){setCodexInitial(codexPieceId(intent.pieceType));return;}
  if(intent.kind==='suppress')return;
  clickSquare(sq);
 }
 const directionLabels:Record<Direction,string>={N:t('game.directionN'),E:t('game.directionE'),S:t('game.directionS'),W:t('game.directionW')};
 return <main className="game-page page">{bot?.thinking&&<div className="bot-thinking" role="status" aria-live="polite"><span className="spinner" aria-hidden="true"/><span>Бот думает…</span></div>}<div className="game-heading"><div><div className="eyebrow">{t('game.fieldOfBattle')} <span className="slash">/</span> {t('game.turn',{n:game.totalHalfmoves+1})}</div><h1>{t('game.headline1')} <em>{t('game.headline2')}</em></h1></div><div className="game-heading-actions"><button type="button" className="codex-icon-btn" data-testid="game-codex-open" aria-label={t('codex.title')} title={t('codex.title')} onClick={()=>setCodexInitial(null)}><BookIcon size={15}/></button>{online?.rated&&<LeagueBadge league={online.rated.opponentLeague} rating={online.rated.opponentRating}/>} {online?.rated&&<LeagueBadge league={online.rated.myLeague} rating={online.rated.myRating}/>} {online&&<span className={`conn-dot ${online.connection}`} title={online.connection==='green'?t('game.connectionGood'):online.connection==='yellow'?t('game.connectionUnstable'):t('game.connectionLost')} aria-label={t('game.connection',{status:online.connection})}/>} {online&&online.drawIncoming&&<button className="text-button" onClick={online.onDrawOffer}>{t('game.acceptDraw')}</button>}{online&&online.drawOutgoing&&<span className="ability-hint" style={{marginLeft:8}}>{t('game.drawOffered')}</span>}{bot&&<button className="text-button danger" onClick={bot.onResign}>{t('game.resign')}</button>}{online?.rated&&game.status==='ongoing'&&<button className="text-button danger" onClick={()=>setConfirmResign(true)}>{t('game.resign')}</button>}{!p.hideExit&&<button className="text-button" onClick={p.exit}>{p.exitLabel??t('game.exit')}</button>}</div></div><div className="game-layout"><section className="game-board-area"><div className="player-line"><div className="player-name"><span className={`avatar ${myColor==='black'?'white':'black'}`}>✳</span><span><small>{bot?t('game.botLabel',{level:botName.toUpperCase()}):online?online.opponentConnected?t('game.opponent'):t('game.opponentDisconnected'):t('game.enemy')}</small><strong>{botName||onlineLabel}</strong>{online?.disconnectSec!=null&&<span className="disconnect-count"> ⏱ {online.disconnectSec} {t('game.disconnectSeconds')}</span>}</span></div><Mana game={working} color={myColor==='black'?'white':'black'} amount={working.mana[myColor==='black'?'white':'black']}/></div>
 <div className={`board-wrap game-wrap${locked?' board-locked':''}`} data-tutorial-target="board" data-tutorial="board"><button type="button" className={`codex-inspect-toggle${inspectMode?' active':''}`} data-tutorial-target="cmd-inspect" data-testid="game-inspect-toggle" aria-pressed={inspectMode} aria-label={t('codex.inspect')} title={`${t('codex.inspect')} · ${t('codex.board_hint')}`} onClick={()=>setInspectMode(v=>!v)}>?</button><div className="rank-labels">{rankLabels.map(n=><span key={n}>{n}</span>)}</div><div className={`board game-board effect-${cosmetic.effect}${inspectMode?' inspect-mode':''}`} style={cosmetic.board?{'--board-light':cosmetic.board.light,'--board-dark':cosmetic.board.dark,'--board-accent':cosmetic.board.accent,'--board-border':cosmetic.board.border} as React.CSSProperties:undefined}>{boardSquares.map((sq,i)=>{const occupant=working.pieces.find(x=>x.square===sq);const inAbilityRange=abilityRange.has(sq);const abilityRangeClass=inAbilityRange?(occupant&&abilityTargets.has(sq)?'ability-range-valid':!occupant?'ability-range-empty':''):'';const legal=targeting?abilityCasts.some(c=>c.target===sq):moves.some(m=>m.pieceId===selected&&m.to===sq);const isLast=lastMove?.type==='move'&&(lastMove.from===sq||lastMove.to===sq);const broken=p.lastEvents.some(e=>e.type==='shieldBreak'&&p.previous?.pieces.find(x=>x.id===e.pieceId)?.square===sq);const captured=p.lastEvents.some(e=>e.type==='capture'&&p.previous?.pieces.find(x=>x.id===e.pieceId)?.square===sq);const casted=p.lastEvents.some(e=>e.type==='cast'&&e.pieceId===occupant?.id);const moving=lastMove?.type==='move'&&lastMove.to===sq&&lastMove.from!==lastMove.to&&occupant?.id===lastMove.pieceId;/*
  * Смещение анимации в клетках. На перевёрнутой доске обе оси инвертируются,
  * иначе фигура «въезжает» из противоположного угла.
  */
 const delta=moving&&lastMove?.type==='move'?moveDeltaFor(perspective,lastMove.from,lastMove.to):{dx:0,dy:0};const dx=delta.dx;const dy=delta.dy;const commanderCheck=occupant?.type==='commander'&&occupant.color===working.turn&&check;return <button key={`${sq}-${game.totalHalfmoves}`} data-square={sq} data-tutorial-target={`square-${sq}`} aria-disabled={locked||undefined} aria-label={t('game.squareAria',{square:sq,piece:occupant?`${colorLabel(occupant.color)} ${pieceLabel(occupant.type)}`:'',available:legal?t('game.available'):''})} className={`square ${isDarkSquare(i)?'dark':'light'} ${selected===occupant?.id?'selected':''} ${isLast?'last-square':''} ${commanderCheck?'in-check':''} ${move?.to===sq?'move-chosen':''} ${abilityRangeClass}`} onClick={()=>handleSquareClick(sq,occupant?.type)} onPointerDown={e=>longPressRef.current?.start({square:sq,pieceType:occupant?.type,pointerType:e.pointerType,point:{x:e.clientX,y:e.clientY}})} onPointerMove={e=>longPressRef.current?.move({x:e.clientX,y:e.clientY})} onPointerUp={()=>longPressRef.current?.cancel()} onPointerCancel={()=>longPressRef.current?.cancel()} onPointerLeave={()=>longPressRef.current?.cancel()} onContextMenu={e=>{e.preventDefault();longPressRef.current?.cancel();if(occupant)setCodexInitial(codexPieceId(occupant.type));}} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();drop(sq,e.dataTransfer.getData('text/plain'))}}>{occupant&&<span draggable={!inspectMode&&!locked&&occupant.color===game.turn} data-tutorial-target={`piece-${sq}`} data-tutorial-target-piece={occupant.type} onDragStart={e=>e.dataTransfer.setData('text/plain',occupant.id)}><span className={`${moving?'piece-moving':''} ${casted?'piece-cast':''}`} style={{'--dx':dx,'--dy':dy} as React.CSSProperties}><Glyph type={occupant.type} color={occupant.color} skin={cosmetic.figures} detail="board"/></span>{occupant.shield&&<span className="shield-icon">⬡</span>}{(occupant.frozen>0||working.frozenThisTurn.includes(occupant.id))&&<span className="frost">❄</span>}</span>}{broken&&<span className="shield-flash">⬡</span>}{captured&&(cosmetic.effect==='flash'?<span className="fx-flash"/>:cosmetic.effect==='wave'?<span className="fx-wave"/>:<span className="particles">✦</span>)}{legal&&<span className={targeting?'cast-target':occupant?(occupant.shield?'shield-target':'capture-target'):'move-dot'}>{!targeting&&occupant?.shield?'⬡':''}</span>}</button>})}</div><div className="file-labels">{fileLabelsFor(perspective).map(c=><span key={c}>{c}</span>)}</div></div>
 {inspectMode&&<p className="codex-inspect-banner" role="status">{t('codex.inspect_on')}</p>}
 <div className="player-line bottom-player"><div className="player-name"><span className={`avatar ${myColor}`}>✳</span><span><small>{t('game.myArmy')}</small><strong>{colorLabel(myColor)}</strong></span></div><Mana game={working} color={myColor} amount={working.mana[myColor]} tutorialTarget="mana"/></div></section>
 <aside className="game-aside"><div className="turn-card"><div className="eyebrow muted">{t('game.currentTurn')}</div><h2><span className={`side-dot ${game.turn}`}/>{colorLabel(game.turn)}</h2><p>{bot&&locked?t('game.turnBotThinking'):online&&locked?t('game.turnOpponentThinking'):check?t('game.turnInCheck'):t('game.turnHint')}</p><div className="turn-meta"><span>{t('game.casts')} <b>{pending.length}/2</b></span><span>{t('game.turn',{n:game.totalHalfmoves+1})}</span></div></div>
 <div className="selected-panel" data-tutorial-target="selected-panel"><div className="eyebrow muted">{t('game.selectedPiece')}</div>{piece?<><div className="selected-piece"><Glyph type={piece.type} color={piece.color} detail="board"/><div><h3>{pieceLabel(piece.type)}</h3><small>{piece.square.toUpperCase()} · {colorLabel(piece.color)} {frozen?`· ${t('game.frozenShort')}`:''}</small></div></div>{ability?<><button className="ability-button" data-tutorial-target="cmd-ability" data-tutorial="ability" disabled={!!frozen||cooldown>0||working.mana[game.turn]<ability.cost||pending.length>=2||abilityCasts.length===0||locked} onClick={()=>p.setTargeting(!targeting)}><span>✧ &nbsp; {abilityLabel(ability)}</span><b className={working.mana[game.turn]<ability.cost?'low-mana':''}>◆ {ability.cost}</b>{cooldown>0&&<span className="cd-badge">{t('game.cooldownBadge',{n:cooldown})}</span>}</button><p className="ability-hint">{locked?t('game.abilityNowBot'):frozen?t('game.abilityFrozen'):cooldown>0?t('game.abilityCooldown',{n:cooldown}):pending.length>=2?t('game.abilityLimit'):working.mana[game.turn]<ability.cost?t('game.abilityNoMana'):abilityCasts.length===0?t('game.abilityNoTargets'):targeting?t('game.abilityChooseTarget'):t('game.abilityChoose')}</p>{targeting&&abilityCasts.some(c=>c.direction)&&<div className="directions">{abilityCasts.map(c=><button key={c.direction} disabled={locked} onClick={()=>p.addCast(c)}>{directionLabels[c.direction!]}</button>)}</div>}</>:<p className="ability-hint">{t('game.noAbility')}</p>}</>:<p className="empty-selection">{t('game.pickPiece')}</p>}</div>
 <div className="pending-panel"><div className="eyebrow muted">{t('game.moveBuilder')}</div>{pending.length===0&&!move?<p className="empty-selection">{t('game.movePlaceholder')}</p>:<div className="pending-list">{pending.map((c,i)=><div key={i}><span><b>0{i+1}</b> {def(game.pieces.find(x=>x.id===c.pieceId)?.type??'')?.name} · {c.target??directionLabels[c.direction!]}</span><button aria-label={t('game.cancelCast',{n:i+1})} onClick={()=>p.removeCast(i)}>×</button></div>)}{move&&<div><span><b>↗</b> {t('game.moveTo',{square:move.to.toUpperCase()})}</span><button aria-label={t('game.cancelMove')} onClick={p.clear}>×</button></div>}</div>}<button className="primary confirm" data-tutorial-target="cmd-confirm" data-tutorial="confirm" disabled={!move||locked} onClick={p.commit}>{t('game.confirmMove')} <span>↗</span></button><button className="cancel-turn" onClick={p.clear}>{t('game.cancelTurn')} <kbd>U</kbd></button></div>
 {!bot&&!online&&<label className="pass-toggle"><span>{t('game.passPhone')}<small>{t('game.passPhoneSub')}</small></span><input type="checkbox" checked={p.passEnabled} onChange={p.togglePass}/><i/></label>}</aside></div>
 {!bot&&p.handoff&&game.status==='ongoing'&&<div className="overlay"><div className="modal handoff"><div className="modal-symbol">✳</div><div className="eyebrow">{t('game.handoffEyebrow')}</div><h2>{t('game.handoffTitle')}</h2><p>{t('game.handoffBody',{color:colorLabel(game.turn)})}</p><button className="primary" data-tutorial-target="cmd-continue" onClick={p.continueTurn}>{t('game.continue')} <span>↗</span></button></div></div>}
 {/*
      Свой обрыв связи — ожидание реконнекта (как было).
    */}
    {online&&online.connection==='red'&&game.status==='ongoing'&&<div className="overlay" role="status"><div className="modal"><div className="modal-symbol">⏻</div><div className="eyebrow">{t('game.disconnectEyebrow')}</div><h2>{t('game.disconnectTitle')}</h2><p>{t('game.disconnectBody')}</p><span className="spinner big" aria-hidden="true"/></div></div>}
    {/*
      Соперник отключился: обратный отсчёт до его технического поражения.
      Показывается только при обрыве связи соперника — «думающий» игрок
      соединения не теряет, поэтому отсчёт не запускается.
    */}
    {online&&online.disconnectSec!=null&&game.status==='ongoing'&&online.connection!=='red'&&
      <div className="overlay" role="status" aria-live="polite">
        <div className="modal timer-modal">
          <div className="modal-symbol">⏱</div>
          <div className="eyebrow">{t('game.disconnectEyebrow')}</div>
          <h2>{t('game.disconnectOpponentTitle')}</h2>
          <p>{t('game.disconnectTimerBody',{count:online.disconnectSec})}</p>
          <div className="disconnect-ring" role="timer" aria-label={t('game.disconnectTimerAria',{count:online.disconnectSec})}>
            <span className="disconnect-seconds">{online.disconnectSec}</span>
            <small>{t('game.disconnectSeconds')}</small>
          </div>
          <span className="spinner big" aria-hidden="true"/>
        </div>
      </div>}
 {online&&online.drawIncoming&&game.status==='ongoing'&&<div className="overlay" role="alertdialog"><div className="modal"><div className="modal-symbol">⇄</div><div className="eyebrow">{t('game.drawEyebrow')}</div><h2>{t('game.drawTitle')}</h2><p>{t('game.drawBody')}</p><button className="primary" onClick={online.onDrawOffer}>{t('game.acceptDraw')} <span>↗</span></button><button className="cancel-turn" onClick={online.onDrawDecline}>{t('game.decline')}</button></div></div>}
 {confirmResign&&online?.rated&&<div className="overlay" role="alertdialog" aria-modal="true"><div className="modal"><div className="modal-symbol">⚠</div><div className="eyebrow">{t('game.resignEyebrow')}</div><h2>{t('game.resignTitle')}</h2><p>{t('game.resignBody')}</p><button className="primary danger-confirm" onClick={()=>{setConfirmResign(false);online.rated!.onResign();}}>{t('game.resignConfirm')} <span>↗</span></button><button className="cancel-turn" onClick={()=>setConfirmResign(false)}>{t('game.keepPlaying')}</button></div></div>}
 {game.status!=='ongoing'&&<div className="overlay"><div className="modal"><div className="modal-symbol">✳</div><div className="eyebrow">{t('game.endedEyebrow')}</div><h2>{t(reasonKey[game.status] ?? 'game.gameOver')}</h2><p>{game.winner?t('game.victory',{color:colorLabel(game.winner)}):t('game.draw')}</p><div className="end-stat">{t('game.halfmoves')} <b>{game.totalHalfmoves}</b> <small className="end-stat-hint">{t('game.halfmovesHint')}</small></div><div className="end-stat">{t('game.captures')} <b>{p.captures}</b></div><div className="end-stat">{t('game.castsCount')} <b>{p.castCount}</b></div>{online?.rated&&online.rated.myDelta&&<div className={`end-stat rating-delta ${online.rated.myDelta.delta>=0?'plus':'minus'}`}>{t('game.rating')} <b>{online.rated.myDelta.delta>=0?'+':''}{online.rated.myDelta.delta.toFixed(1)}</b> <small>→ {Math.round(online.rated.myDelta.after)}</small></div>}{online?.rated&&online.rated.opponentDelta&&<div className={`end-stat rating-delta ${online.rated.opponentDelta.delta>=0?'plus':'minus'}`}>{t('game.opponentRating')} <b>{online.rated.opponentDelta.delta>=0?'+':''}{online.rated.opponentDelta.delta.toFixed(1)}</b></div>}<button className="primary" onClick={p.rematch}>{t('game.rematch')} <span>↗</span></button><button className="cancel-turn" onClick={p.exit}>{p.exitLabel??t('game.toBuilder')}</button></div></div>}
 {codexInitial!==undefined&&<CodexDialog key={codexInitial??'grid'} initialId={codexInitial??undefined} onClose={()=>setCodexInitial(undefined)}/>}</main>
}
