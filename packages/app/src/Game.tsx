import { canFinishWithSelfCasts } from '@arsenal/rules-engine';
import CaptureEffect from './CaptureEffect';
import { useEffect, useRef, useState } from 'react';
import { defaultCatalog, getEntry } from '@arsenal/catalog';
import type { AbilityDef } from '@arsenal/catalog';
import type { BotLevel } from '@arsenal/bot';
import { effectiveAbilities, isInCheck, getAbilityTargets, listCasts, listMoves, previewCasts } from '@arsenal/rules-engine';
import type { Cast, Color, Direction, GameEvent, GameState, Move } from '@arsenal/rules-engine';
import { LEAGUES } from '@arsenal/rating';
import type { League } from '@arsenal/rating';
import { DEFAULT_GAME_COSMETICS, getCosmeticItem } from '@arsenal/cosmetics';
import type { GameCosmetics } from '@arsenal/cosmetics';
import { def } from './data';
import { boardSquaresFor, fileLabelsFor, isDarkSquare, moveDeltaFor, mySideColor, rankLabelsFor } from './boardOrientation';
import { useI18n } from './i18n';
import Glyph from './Glyph';
import CodexDialog from './CodexDialog';
import BookIcon from './CodexIcon';
import PreviewModal from './PreviewModal';
import { codexPieceId, createLongPressTracker, resolveSquareClick } from './boardInspect';
import { abilityRangeSquares, breathRangeFrom } from './abilityGeometry';
import { legalMovesForSelected } from './legalMoves';
import { isConfirmMoveEnabled } from './storage';

/** Всё, что нужно экрану партии, чтобы играть против бота (необязательное). */
export interface BotView{level:BotLevel;thinking:boolean;onResign:()=>void}
/** Онлайн-режим: имя/связь, опциональные ставки на ничью и реванш. */
export interface RatingView{before:number;delta:number;after:number;newLeague:string|null}
export interface OnlineView{myName?:string;myColor:Color;connection:'green'|'yellow'|'red';opponentName:string;opponentConnected:boolean;drawIncoming:boolean;drawOutgoing:boolean;onDrawOffer:()=>void;onDrawDecline:()=>void;onResign?:()=>void;onRematch?:()=>void;gameOver?:{reason:string;winner:Color|null}|null;
 /** Обратный отсчёт до техпоражения соперника (null — соперник на связи). */
 disconnectSec?:number|null;
 /** Этап 5: рейтинговый режим (лиги над доской, дельты, сдача с подтверждением). */
 rated?:{myRating:number|null;myLeague:string|null;opponentRating:number|null;opponentLeague:string|null;onResign:()=>void;myDelta?:RatingView|null;opponentDelta?:RatingView|null}|null}
/**
 * CSS-переменные доски: цветовая тема (бесплатная категория) задаёт базовые
 * клетки, платная доска-скин — свои цвета поверх неё. Без косметики —
 * переменные не задаются, работает базовый стиль `.game-board`.
 */
function boardVars(c: GameCosmetics): React.CSSProperties | undefined {
  const theme = c.theme;
  const board = c.board;
  if (!theme && !board) return undefined;
  const vars: Record<string, string> = {};
  if (theme) {
    vars['--board-light'] = theme.light;
    vars['--board-dark'] = theme.dark;
    vars['--board-accent'] = theme.accent;
    vars['--board-border'] = theme.border;
  }
  if (board) {
    vars['--board-light'] = board.light;
    vars['--board-dark'] = board.dark;
    vars['--board-accent'] = board.accent;
    vars['--board-border'] = board.border;
  }
  return vars as React.CSSProperties;
}

type Props={playerNames?:Record<Color,string>;clockBar?:React.ReactNode;game:GameState;pending:Cast[];move:Move|null;selected:string|null;targeting:boolean;lastEvents:GameEvent[];previous:GameState|null;captures:number;castCount:number;handoff:boolean;passEnabled:boolean;select:(id:string|null)=>void;setTargeting:(v:boolean)=>void;addCast:(c:Cast)=>void;playSelfCast?:(c:Cast)=>void;removeCast:(i:number)=>void;chooseMove:(m:Move)=>void;playMove?:(m:Move)=>void;clear:()=>void;resetDraftForSwitch?:()=>void;switchBaseState?:GameState;retainCastsOnSwitch?:boolean;commit:()=>void;continueTurn:()=>void;togglePass:()=>void;exit:()=>void;rematch:()=>void;bot?:BotView|null;online?:OnlineView|null;exitLabel?:string;hideExit?:boolean;/** Этап 6: экипированные скины (не влияют на правила). */cosmetics?:GameCosmetics|null};
type AbilityFx = {id:number; square:string; kind:'shot'|'breath'|'freeze'|'shield'; source:string};
const castKey=(cast:Cast)=>JSON.stringify([cast.pieceId,cast.abilityId,cast.target??null,cast.direction??null]);

/** Draft casts animate immediately; committed opponent/bot events animate on arrival. */
function useAbilityEffects(pending:Cast[], events:GameEvent[], game:GameState, previous:GameState|null):AbilityFx[] {
 const [effects,setEffects]=useState<AbilityFx[]>([]);
 const lastPending=useRef<Cast[]>([]);
 const lastEvents=useRef<GameEvent[]|null>(null);
 const serial=useRef(0);
 const timers=useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
 useEffect(()=>()=>{for(const timer of timers.current)clearTimeout(timer);timers.current.clear();},[]);
 useEffect(()=>{
  const old=lastPending.current;
  const counts=new Map<string,number>();
  for(const cast of old)counts.set(castKey(cast),(counts.get(castKey(cast))??0)+1);
  const added=pending.filter(cast=>{const key=castKey(cast), count=counts.get(key)??0;if(count){counts.set(key,count-1);return false;}return true;});
  const committed=lastEvents.current===events?[]:events.filter((e):e is Extract<GameEvent,{type:'cast'}>=>e.type==='cast')
   .filter(event=>!old.some(cast=>castKey(cast)===castKey(event)));
  lastEvents.current=events;
  lastPending.current=pending;
  for(const [cast, snapshot] of [...added.map(c=>[c,game] as const),...committed.map(c=>[c,previous??game] as const)]){
   const source=snapshot.pieces.find(piece=>piece.id===cast.pieceId)?.square;
   if(!source)continue;
   let kind:AbilityFx['kind'];let squares:string[];
   if(cast.abilityId==='shot'&&cast.target){kind='shot';squares=[cast.target];}
   else if(cast.abilityId==='breath'&&cast.direction){kind='breath';squares=breathRangeFrom(source,cast.direction);}
   else if(cast.abilityId==='freeze'&&cast.target){kind='freeze';squares=[cast.target];}
   else if(cast.abilityId==='shield'&&cast.target){kind='shield';squares=[cast.target];}
   else continue;
   const id=++serial.current;
   setEffects(current=>[...current,...squares.map(square=>({id,square,kind,source}))]);
   const timer=setTimeout(()=>{timers.current.delete(timer);setEffects(current=>current.filter(effect=>effect.id!==id));},kind==='breath'?500:400);
   timers.current.add(timer);
  }
 },[pending,events,game,previous]);
 return effects;
}

function Mana({game,color,amount,tutorialTarget}:{game:GameState;color:Color;amount:number;tutorialTarget?:string}){const {t}=useI18n();const crystals=game.pieces.filter(p=>p.color===color&&p.type==='manaCrystal').length;return <div className="mana" data-tutorial-target={tutorialTarget}><div className="mana-label"><span>{t('game.mana')}</span><span>{amount} <small>/ 10</small></span></div><div className="pips">{Array.from({length:10},(_,i)=><i className={i<amount?'filled':''} key={i}/>)}</div><div className="mana-income">{t('game.manaNext')} <b>+1{crystals?` +${crystals} ◇`:''}</b></div></div>}
/** Плашка лиги: иконка + цвет + название (или «Калибровка»). */
function LeagueBadge({league,rating}:{league:string|null;rating:number|null}){
 const {t}=useI18n();
 if(rating===null)return <span className="league-badge calibrating" title={t('menu.calibrationLeft',{count:10})}>◌ {t('common.calibration')}</span>;
 const info=league?LEAGUES[league as League]:null;
 return <span className="league-badge" style={info?{borderColor:info.color,color:info.color}:undefined} title={league?t(`league.${league}`):t('common.calibration')}>{info&&league?`${info.icon} ${t(`league.${league}`)}`:`◌ ${t('common.calibration')}`} <b>{Math.round(rating)}</b></span>;
}
const reasonKey:Record<string,string>={checkmate:'status.checkmate',stalemate:'status.stalemate',draw_repetition:'status.draw_repetition',draw_sixty:'status.draw_sixty',draw_limit:'status.draw_limit',draw_agreement:'status.draw_agreement',resignation:'status.resignation',timeout:'status.timeout',disconnect:'status.disconnect'};

export default function Game(p:Props){
 const {t}=useI18n();
 const confirmMoveEnabled=isConfirmMoveEnabled();
 const completeMove=(move:Move)=>{if(!confirmMoveEnabled&&p.playMove)p.playMove(move);else p.chooseMove(move);};
 const [promotionMove,setPromotionMove]=useState<Move|null>(null);
 const colorLabel=(color:Color):string=>p.online?(color===p.online.myColor?(p.online.myName??t('online.youTitle')):p.online.opponentName):(p.playerNames?.[color]??(color==='white'?t('online.youTitle'):t('online.player2')));
 const pieceLabel=(type:string):string=>{const value=t(`piece.${type}`);return value===`piece.${type}`?(def(type)?.name??t('piece.queen')):value;};
 // Многофазные фигуры («Яйцо дракона»): текущая фаза и индикатор из точек рядом с иконкой.
 const phaseOf=(unit:{phase?:number})=>unit.phase??1;
 const maxPhaseOf=(type:string)=>{const base=def(type)?.phases?.length??0;return base+1;};
 const phaseDots=(unit:{type:string;phase?:number})=>{const phase=phaseOf(unit);const total=maxPhaseOf(unit.type);if(total<2)return null;return <span className={`phase-dots phase-${phase}`} data-testid="piece-phase" data-phase={phase} title={`${t('egg.phase')} ${phase}/${total}`} aria-label={`${t('egg.phase')} ${phase}/${total}`}>{Array.from({length:total},(_,i)=><i key={i} className={i<phase?'on':''}/>)}</span>;};
 const abilityLabel=(ability:{id:string;name:string}):string=>{const value=t(`ability.${ability.id}`);return value===`ability.${ability.id}`?ability.name:value;};
 const [confirmResign,setConfirmResign]=useState(false);
 const [confirmExit,setConfirmExit]=useState(false);
 const [manualHandoff,setManualHandoff]=useState(false);
 const [previewOpen,setPreviewOpen]=useState(false);
 const boardRef=useRef<HTMLDivElement|null>(null);
 // Кодекс: undefined — закрыт, null — общий список, строка — карточка типа фигуры.
 const [codexInitial,setCodexInitial]=useState<string|null|undefined>(undefined);
 const [inspectMode,setInspectMode]=useState(false);
 const longPressRef=useRef<ReturnType<typeof createLongPressTracker>|null>(null);
 if(!longPressRef.current)longPressRef.current=createLongPressTracker((type)=>setCodexInitial(codexPieceId(type)));
 useEffect(()=>()=>longPressRef.current?.cancel(),[]);
 const {game,pending,move,selected,targeting}=p; const cosmetic=p.cosmetics??DEFAULT_GAME_COSMETICS; const bot=p.bot??null; const online=p.online??null; const finished=game.status!=='ongoing'||!!online?.gameOver; const locked=finished||!!bot&&(bot.thinking||game.turn!=='white')||!!online&&game.turn!==online.myColor; const botName=bot?`${t('online.bot')} · ${t(`bot.${bot.level}.name`)}`:t('online.player2');
 useEffect(()=>{if(finished){setPromotionMove(null);setConfirmResign(false);setConfirmExit(false);}},[finished]);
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
 const canSelfFinish=canFinishWithSelfCasts(game,pending);
 const preview=previewCasts(game,pending); const working='state' in preview?preview.state:game;
 function chooseMove(move:Move){
  const moving=working.pieces.find(piece=>piece.id===move.pieceId);
  const target=working.pieces.find(piece=>piece.square===move.to);
  if(moving?.type==='pawn' && move.to[1]===(moving.color==='white'?'8':'1') && !target?.shield){setPromotionMove(move);return;}
  completeMove(move);
 }

 const casts=listCasts(game,pending);const moves=listMoves(game,pending);
 /*
  * Ходы ВЫБРАННОЙ фигуры — из единого источника (legalMoves). Раньше точки
  * .move-dot считались здесь же по `moves`, а кольца обучения — отдельно в
  * phaseMarks; два расчёта могли разойтись, и на доске точки стояли верно,
  * а кольца обводили ходы чужих фигур. Теперь оба ребра зовут legalMoves*.
  *
  * ВАЖНО: сюда идут ИСХОДНОЕ `game` и `pending`, а не `working`. `working`
  * уже содержит применённые касты (previewCasts), и передать его вместе с
  * pending означает применить каст дважды — функция резолва в таком раскладе
  * не находит ходов вообще (пустые точки после выстрела в этапе «Мана»).
  */
 const selectedMoves=new Set(legalMovesForSelected(game,pending,{pieceId:selected})??[]);
 const piece=working.pieces.find(x=>x.id===selected);const basePiece=game.pieces.find(x=>x.id===selected);const ability=basePiece?effectiveAbilities(defaultCatalog,basePiece)[0]:undefined;const encyclopediaAbility=piece?getEntry(piece.type)?.ability:null;
 const abilityCasts=casts.filter(c=>c.pieceId===selected&&c.abilityId===ability?.id);const frozen=piece&&(working.frozenThisTurn.includes(piece.id)||piece.frozen>0);const cooldown=piece&&ability?(piece.cooldowns[ability.id]??0):0;
/*
  * Self-способности (target: "self", эффект advancePhase) не требуют мишени:
  * «Пробуждение» и «Превращение» яйца действуют на саму фигуру. Для них кнопка
  * СРАЗУ регистрирует каст, режим выбора цели не включается, а повторный клик
  * по кнопке снимает уже выбранный каст. Board-способности (выстрел, дыхание,
  * щит, заморозка) работают как раньше — через targeting.
  */
 const isSelfAbility=ability?.target==='self'||ability?.effect==='advancePhase';
 const selfCast=isSelfAbility?pending.find(c=>c.pieceId===selected&&c.abilityId===ability?.id):undefined;
 const abilityArmed=selfCast?true:isSelfAbility?false:targeting;
 const abilityMessage=ability?.target==='self'?t('game.abilitySelf'):ability?.target==='breath'?t('game.abilityChooseDirection'):abilityCasts.some(c=>c.direction)?t('game.abilityPickDirection'):t('game.abilityChooseTarget');
 const castAbilityLabel=(cast:Cast):string=>{const type=game.pieces.find(x=>x.id===cast.pieceId)?.type??'';const found=def(type)?.abilities.find(a=>a.id===cast.abilityId)??def(type)?.phases?.flatMap(ph=>ph.abilities??[]).find(a=>a.id===cast.abilityId);const value=t(`ability.${cast.abilityId}`);return value===`ability.${cast.abilityId}`?found?.name??cast.abilityId:value;};
 /** Что писать в «Сборке хода»: клетка, направление или сама фигура. */
 const castTargetLabel=(cast:Cast):string=>cast.target?cast.target.toUpperCase():cast.direction?directionLabels[cast.direction]:t('game.castSelf');
 function activateAbility(){if(!ability)return;if(isSelfAbility){if(selfCast)p.removeCast(pending.findIndex(c=>c.pieceId===selfCast.pieceId&&c.abilityId===selfCast.abilityId));else{const cast=abilityCasts[0];if(cast){if(basePiece?.type==='egg'&&p.playSelfCast)p.playSelfCast(cast);else p.addCast(cast);}}return;}p.setTargeting(!targeting);}

 const canHighlightAbilityRange=!!piece&&!!ability&&!!encyclopediaAbility&&working.mana[game.turn]>=encyclopediaAbility.manaCost&&cooldown===0;
 const abilityRange=new Set(canHighlightAbilityRange&&piece&&ability&&encyclopediaAbility?abilityRangeSquares(piece.square,ability,encyclopediaAbility.range):[]);
 const abilityTargets=new Set<string>(abilityCasts.flatMap(c=>c.abilityId===ability?.id&&c.target?[c.target]:[]));
 const abilitySquares=new Set<string>(piece&&ability?getAbilityTargets(game,piece.id,ability.id,pending):[]);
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
 const abilityEffects=useAbilityEffects(pending,p.lastEvents,game,p.previous);
 const lastMove=[...p.lastEvents].reverse().find(e=>e.type==='move');const check=isInCheck(working,working.turn,defaultCatalog);
 const onlineLabel=online?online.opponentName:t('game.enemy').toUpperCase();
 // Все способы выбора своей фигуры (клик и drag-and-drop) проходят здесь.
 // Если онлайн-снимок снял выделение, принадлежность черновика определяем
 // по ходу/кастам: чужая незавершённая сборка не должна пережить выбор.
 function switchingPiece(id:string){return selected!==null?selected!==id:(!!move&&move.pieceId!==id)||pending.some(c=>c.pieceId!==id);}
 function selectPiece(id:string){
  if(switchingPiece(id))(p.resetDraftForSwitch??p.clear)();
  p.select(id);
 }
 function clickSquare(sq:string){
  if(locked)return;
  const target=working.pieces.find(x=>x.square===sq);
  if(targeting){const cast=abilityCasts.find(c=>c.target===sq||c.direction&&piece&&breathRangeFrom(piece.square,c.direction).includes(sq));if(cast)p.addCast(cast);return;}
  const m=moves.find(x=>x.pieceId===selected&&x.to===sq);if(m){chooseMove(m);return;}
  if(target?.color===game.turn)selectPiece(target.id);
 }
 function drop(sq:string,id:string){
  if(locked||inspectMode||targeting)return;
  const options=switchingPiece(id)&&!p.retainCastsOnSwitch?listMoves(p.switchBaseState??game,[]):moves;
  const m=options.find(x=>x.pieceId===id&&x.to===sq);
  if(m){selectPiece(id);chooseMove(m)}
 }
 function handleSquareClick(sq:string,occupantType?:string){
  const tracker=longPressRef.current!;
  const {intent,suppress}=resolveSquareClick({square:sq,pieceType:occupantType,inspectMode,suppress:tracker.getSuppress(),now:Date.now()});
  tracker.setSuppress(suppress);
  if(intent.kind==='inspect'){setCodexInitial(codexPieceId(intent.pieceType));return;}
  if(intent.kind==='suppress')return;
  clickSquare(sq);
 }
 function castDirection(cast:Cast){
  const board=boardRef.current;
  if(board&&typeof board.scrollIntoView==='function'){const rect=board.getBoundingClientRect();if(rect.top<0||rect.bottom>window.innerHeight)board.scrollIntoView({block:'center',behavior:'instant'});}
  p.addCast(cast);
 }
 const directionLabels:Record<Direction,string>={N:t('game.directionN'),E:t('game.directionE'),S:t('game.directionS'),W:t('game.directionW')};
 return <main className="game-page page">{bot?.thinking&&<div className="bot-thinking" role="status" aria-live="polite"><span className="spinner" aria-hidden="true"/><span>Бот думает…</span></div>}<div className="game-heading"><div><div className="eyebrow">{t('game.fieldOfBattle')} <span className="slash">/</span> {t('game.turn',{n:game.totalHalfmoves+1})}</div><h1>{t('game.headline1')} <em>{t('game.headline2')}</em></h1></div><div className="game-heading-actions"><button type="button" className="codex-icon-btn game-codex-labeled" data-testid="game-codex-open" aria-label={t('codex.title')} title={t('codex.title')} onClick={()=>setCodexInitial(null)}><BookIcon size={20}/><span>{t('codex.title')}</span></button><button type="button" className="codex-icon-btn game-preview-open" data-testid="game-preview-open" aria-label={t('preview.open')} title={t('preview.open')} onClick={()=>setPreviewOpen(true)}>◉</button>{online?.rated&&<LeagueBadge league={online.rated.opponentLeague} rating={online.rated.opponentRating}/>} {online?.rated&&<LeagueBadge league={online.rated.myLeague} rating={online.rated.myRating}/>} {online&&<span className={`conn-dot ${online.connection}`} title={online.connection==='green'?t('game.connectionGood'):online.connection==='yellow'?t('game.connectionUnstable'):t('game.connectionLost')} aria-label={t('game.connection',{status:online.connection})}/>} {online&&online.drawIncoming&&<button className="text-button" onClick={online.onDrawOffer}>{t('game.acceptDraw')}</button>}{online&&online.drawOutgoing&&<span className="ability-hint" style={{marginLeft:8}}>{t('game.drawOffered')}</span>}{bot&&<button className="text-button danger" onClick={bot.onResign}>{t('game.resign')}</button>}{online&&(online.onResign||online.rated?.onResign)&&!finished&&<button className="text-button danger" onClick={()=>setConfirmResign(true)}>{t('game.resign')}</button>}{!p.hideExit&&<button className="text-button" onClick={()=>online&&!finished?setConfirmExit(true):p.exit()}>{p.exitLabel??t('game.exit')}</button>}</div></div><div className="game-layout"><section className="game-board-area"><div className="player-line"><div className="player-name"><span className={`avatar ${myColor==='black'?'white':'black'}`}>✳</span><span><small>{bot?t('game.botLabel',{level:t(`bot.${bot.level}.name`).toUpperCase()}):online?online.opponentConnected?t('game.opponent'):t('game.opponentDisconnected'):t('game.enemy')}</small><strong>{bot?botName:onlineLabel}</strong>{online?.disconnectSec!=null&&<span className="disconnect-count"> ⏱ {online.disconnectSec} {t('game.disconnectSeconds')}</span>}</span></div><Mana game={working} color={myColor==='black'?'white':'black'} amount={working.mana[myColor==='black'?'white':'black']}/></div>
 <div className={`board-wrap game-wrap${locked?' board-locked':''}`} data-tutorial-target="board" data-tutorial="board"><button type="button" className={`codex-inspect-toggle${inspectMode?' active':''}`} data-tutorial-target="cmd-inspect" data-testid="game-inspect-toggle" aria-pressed={inspectMode} aria-label={t('codex.inspect')} title={`${t('codex.inspect')} · ${t('codex.board_hint')}`} onClick={()=>setInspectMode(v=>!v)}>?</button><div className="rank-labels">{rankLabels.map(n=><span key={n}>{n}</span>)}</div><div ref={boardRef} className={`board game-board effect-${cosmetic.effect}${inspectMode?' inspect-mode':''}`} style={boardVars(cosmetic)}>{boardSquares.map((sq,i)=>{const occupant=working.pieces.find(x=>x.square===sq);const inAbilityRange=abilityRange.has(sq);const abilityRangeClass=targeting&&abilitySquares.has(sq)?'ability-target-active':inAbilityRange?(occupant&&abilityTargets.has(sq)?'ability-range-valid':!occupant?'ability-range-empty':''):'';const legal=targeting?abilitySquares.has(sq):selectedMoves.has(sq);const isLast=lastMove?.type==='move'&&(lastMove.from===sq||lastMove.to===sq);const broken=p.lastEvents.some(e=>e.type==='shieldBreak'&&p.previous?.pieces.find(x=>x.id===e.pieceId)?.square===sq);const captured=p.lastEvents.some(e=>e.type==='capture'&&p.previous?.pieces.find(x=>x.id===e.pieceId)?.square===sq);const casted=p.lastEvents.some(e=>e.type==='cast'&&e.pieceId===occupant?.id);const moving=lastMove?.type==='move'&&lastMove.to===sq&&lastMove.from!==lastMove.to&&occupant?.id===lastMove.pieceId;/*
  * Смещение анимации в клетках. На перевёрнутой доске обе оси инвертируются,
  * иначе фигура «въезжает» из противоположного угла.
  */
 const delta=moving&&lastMove?.type==='move'?moveDeltaFor(perspective,lastMove.from,lastMove.to):{dx:0,dy:0};const dx=delta.dx;const dy=delta.dy;const commanderCheck=occupant?.type==='commander'&&occupant.color===working.turn&&check;return <button key={`${sq}-${game.totalHalfmoves}`} data-square={sq} data-tutorial-target={`square-${sq}`} aria-disabled={locked||undefined} aria-label={t('game.squareAria',{square:sq,piece:occupant?`${colorLabel(occupant.color)} ${pieceLabel(occupant.type)}`:'',available:legal?t('game.available'):''})} className={`square ${isDarkSquare(i)?'dark':'light'} ${selected===occupant?.id?'selected':''} ${isLast?'last-square':''} ${commanderCheck?'in-check':''} ${move?.to===sq?'move-chosen':''} ${abilityRangeClass}`} onClick={()=>handleSquareClick(sq,occupant?.type)} onPointerDown={e=>longPressRef.current?.start({square:sq,pieceType:occupant?.type,pointerType:e.pointerType,point:{x:e.clientX,y:e.clientY}})} onPointerMove={e=>longPressRef.current?.move({x:e.clientX,y:e.clientY})} onPointerUp={()=>longPressRef.current?.cancel()} onPointerCancel={()=>longPressRef.current?.cancel()} onPointerLeave={()=>longPressRef.current?.cancel()} onContextMenu={e=>{e.preventDefault();longPressRef.current?.cancel();if(occupant)setCodexInitial(codexPieceId(occupant.type));}} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();drop(sq,e.dataTransfer.getData('text/plain'))}}>{occupant&&<span draggable={!inspectMode&&!locked&&occupant.color===game.turn} data-tutorial-target={`piece-${sq}`} data-tutorial-target-piece={occupant.type} onDragStart={e=>e.dataTransfer.setData('text/plain',occupant.id)}><span className={`${moving?'piece-moving':''} ${casted?'piece-cast':''}`} style={{'--dx':dx,'--dy':dy} as React.CSSProperties}><Glyph type={occupant.type} color={occupant.color} skin={cosmetic.figures} shapes={cosmetic.figureShapes} palette={cosmetic.figurePalette} detail="board" phase={phaseOf(occupant)}/></span>{phaseDots(occupant)}{occupant.shield&&<span className="shield-icon">⬡</span>}{(occupant.frozen>0||working.frozenThisTurn.includes(occupant.id))&&<span className="frost">❄</span>}</span>}{abilityEffects.filter(fx=>fx.kind!=='shot'&&fx.square===sq).map(fx=><span key={fx.id} aria-hidden="true" className={`ability-fx ability-fx-${fx.kind}`}/>)}{broken&&<span className="shield-flash">⬡</span>}{captured&&<CaptureEffect effect={cosmetic.effect}/>}{legal&&<span className={targeting?'cast-target':occupant?(occupant.shield?'shield-target':'capture-target'):'move-dot'}>{!targeting&&occupant?.shield?'⬡':''}</span>}</button>})}<span className="ability-shot-layer" aria-hidden="true">{abilityEffects.filter(fx=>fx.kind==='shot').map(fx=>{const from=boardSquares.indexOf(fx.source),to=boardSquares.indexOf(fx.square);return <span key={fx.id} className="ability-fx-shot" style={{'--from-x':`${(from%8+.5)*12.5}%`,'--from-y':`${(Math.floor(from/8)+.5)*12.5}%`,'--to-x':`${(to%8+.5)*12.5}%`,'--to-y':`${(Math.floor(to/8)+.5)*12.5}%`} as React.CSSProperties}/>})}</span></div><div className="file-labels">{fileLabelsFor(perspective).map(c=><span key={c}>{c}</span>)}</div></div>
 {p.clockBar}
 <div className="captured-panels" aria-label={t('game.capturedPieces')}>{([online||bot?myColor:game.turn,(online||bot?myColor:game.turn)==='white'?'black':'white'] as const).map((captor,index)=><div className="captured-panel" key={captor}><strong>{t(index===0?'game.myCaptures':'game.myLosses')}</strong><span>{(working.capturedPieces?.[captor]??[]).map((unit,i)=><Glyph key={`${i}-${unit.type}`} type={unit.type} color={unit.color} size={24} small aria-label={pieceLabel(unit.type)}/>)}</span></div>)}</div>
 {inspectMode&&<p className="codex-inspect-banner" role="status">{t('codex.inspect_on')}</p>}
 <div className="player-line bottom-player"><div className="player-name"><span className={`avatar ${myColor}`}>✳</span><span><small>{t('game.myArmy')}</small><strong>{colorLabel(myColor)}</strong></span></div><Mana game={working} color={myColor} amount={working.mana[myColor]} tutorialTarget="mana"/></div></section>
 <aside className="game-aside"><div className="turn-card"><div className="eyebrow muted">{t('game.currentTurn')}</div><h2><span className={`side-dot ${game.turn}`}/>{colorLabel(game.turn)}</h2><p>{bot&&locked?t('game.turnBotThinking'):online&&locked?t('game.turnOpponentThinking'):check?t('game.turnInCheck'):t('game.turnHint')}</p><div className="turn-meta"><span>{t('game.casts')} <b>{pending.length+(game.instantCasts?.length??0)}/2</b></span><span>{t('game.turn',{n:game.totalHalfmoves+1})}</span></div></div>
 <div className="selected-panel" data-tutorial-target="selected-panel"><div className="eyebrow muted">{t('game.selectedPiece')}</div>{piece?<><div className="selected-piece"><Glyph type={piece.type} color={piece.color} detail="board" phase={phaseOf(piece)}/><div><h3>{pieceLabel(piece.type)}</h3><small>{piece.square.toUpperCase()} · {colorLabel(piece.color)} {phaseOf(piece)>1?`· ${t('egg.phase')} ${phaseOf(piece)}`:''} {frozen?`· ${t('game.frozenShort')}`:''}</small></div></div>{ability?<><button className={`ability-button${abilityArmed?' armed':''}`} data-tutorial-target="cmd-ability" data-tutorial="ability" disabled={!!frozen||locked||(selfCast?false:cooldown>0||working.mana[game.turn]<ability.cost||pending.length+(game.instantCasts?.length??0)>=2||abilityCasts.length===0)} data-self-target={isSelfAbility||undefined} onClick={activateAbility}><span>✧ &nbsp; {abilityLabel(ability)}</span><b className={working.mana[game.turn]<ability.cost?'low-mana':''}>◆ {ability.cost}</b>{cooldown>0&&<span className="cd-badge">{t('game.cooldownBadge',{n:cooldown})}</span>}</button>{targeting&&<button type="button" className="cancel-ability" onClick={()=>p.setTargeting(false)}>{t('game.cancelAbility')}</button>}<p className="ability-hint">{locked?t('game.abilityNowBot'):selfCast?t('game.abilitySelfArmed'):frozen?t('game.abilityFrozen'):cooldown>0?t('game.abilityCooldown',{n:cooldown}):pending.length+(game.instantCasts?.length??0)>=2?t('game.abilityLimit'):working.mana[game.turn]<ability.cost?t('game.abilityNoMana'):isSelfAbility?t('game.abilitySelf'):abilityCasts.length===0?t('game.abilityNoTargets'):targeting?abilityMessage:t('game.abilityChoose')}</p>{targeting&&abilityCasts.some(c=>c.direction)&&<div className="directions">{abilityCasts.map(c=><button key={c.direction} disabled={locked} onClick={()=>castDirection(c)}>{directionLabels[c.direction!]}</button>)}</div>}</>:<p className="ability-hint">{t('game.noAbility')}</p>}</>:<p className="empty-selection">{t('game.pickPiece')}</p>}</div>
 <div className="pending-panel"><div className="eyebrow muted">{t('game.moveBuilder')}</div>{pending.length===0&&!move?<p className="empty-selection">{t('game.movePlaceholder')}</p>:<div className="pending-list">{pending.map((c,i)=><div key={i}><span><b>0{i+1}</b> {castAbilityLabel(c)} · {(def(game.pieces.find(x=>x.id===c.pieceId)?.type??'')?.name??'')} {castTargetLabel(c)}</span><button aria-label={t('game.cancelCast',{n:i+1})} onClick={()=>p.removeCast(i)}>×</button></div>)}{move&&<div><span><b>↗</b> {t('game.moveTo',{square:move.to.toUpperCase()})}</span><button aria-label={t('game.cancelMove')} onClick={p.clear}>×</button></div>}</div>}{confirmMoveEnabled&&(!(game.instantCasts?.length)||!!move)&&<button className="primary confirm" data-tutorial-target="cmd-confirm" data-tutorial="confirm" disabled={(!move&&!canSelfFinish)||locked||targeting} onClick={p.commit}>{t('game.confirmMove')} <span>↗</span></button>}<button className="cancel-turn" onClick={p.clear}>{t('game.cancelTurn')} <kbd>U</kbd></button></div>
 {!bot&&!online&&!p.hideExit&&<button type="button" className="manual-handoff" onClick={()=>setManualHandoff(true)}>{t('game.passPhoneNow')}</button>}{!bot&&!online&&!p.hideExit&&<label className="pass-toggle"><span>{t('game.passPhone')}<small>{t('game.passPhoneSub')}</small></span><input type="checkbox" checked={p.passEnabled} onChange={p.togglePass}/><i/></label>}</aside></div>
 {!bot&&(p.handoff||manualHandoff)&&game.status==='ongoing'&&<div className="overlay"><div className="modal handoff"><div className="modal-symbol">✳</div><div className="eyebrow">{t('game.handoffEyebrow')}</div><h2>{t('game.handoffTitle')}</h2><p>{t('game.handoffBody',{color:colorLabel(game.turn)})}</p><button className="primary" data-tutorial-target="cmd-continue" onClick={()=>{setManualHandoff(false);p.continueTurn();}}>{t('game.continue')} <span>↗</span></button></div></div>}
 {/*
      Свой обрыв связи — ожидание реконнекта (как было).
    */}
    {online&&online.connection==='red'&&!finished&&<div className="overlay" role="status"><div className="modal"><div className="modal-symbol">⏻</div><div className="eyebrow">{t('game.disconnectEyebrow')}</div><h2>{t('game.disconnectTitle')}</h2><p>{t('game.disconnectBody')}</p><span className="spinner big" aria-hidden="true"/></div></div>}
    {/*
      Соперник отключился: обратный отсчёт до его технического поражения.
      Показывается только при обрыве связи соперника — «думающий» игрок
      соединения не теряет, поэтому отсчёт не запускается.
    */}
    {online&&online.disconnectSec!=null&&!finished&&online.connection!=='red'&&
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
 {online&&online.drawIncoming&&!finished&&<div className="overlay" role="alertdialog"><div className="modal"><div className="modal-symbol">⇄</div><div className="eyebrow">{t('game.drawEyebrow')}</div><h2>{t('game.drawTitle')}</h2><p>{t('game.drawBody')}</p><button className="primary" onClick={online.onDrawOffer}>{t('game.acceptDraw')} <span>↗</span></button><button className="cancel-turn" onClick={online.onDrawDecline}>{t('game.decline')}</button></div></div>}
 {promotionMove&&!finished&&<div className="overlay promotion-overlay" role="dialog" aria-modal="true" aria-labelledby="promotion-title"><div className="modal promotion-modal"><h2 id="promotion-title">{t('game.promotionTitle')}</h2><div className="promotion-options">{(['bishop','knight','rook','queen'] as const).map(type=><button key={type} type="button" data-promotion={type} onClick={()=>{const move={...promotionMove,promotionPiece:type};setPromotionMove(null);completeMove(move);}}><Glyph type={type} color={working.pieces.find(piece=>piece.id===promotionMove.pieceId)?.color} skin={cosmetic.figures} shapes={cosmetic.figureShapes} palette={cosmetic.figurePalette}/><span>{t(`piece.${type}`)}</span></button>)}</div><button type="button" className="cancel-turn" onClick={()=>setPromotionMove(null)}>{t('game.promotionCancel')}</button></div></div>}
 {confirmResign&&online&&!finished&&<div className="overlay" role="alertdialog" aria-modal="true"><div className="modal"><div className="modal-symbol">⚠</div><div className="eyebrow">{online.rated?t('game.resignEyebrow'):null}</div><h2>{t(online.rated?'game.resignTitle':'game.casualResignTitle')}</h2><p>{t(online.rated?'game.resignBody':'game.casualResignBody')}</p><button className="primary danger-confirm" onClick={()=>{setConfirmResign(false);(online.onResign??online.rated?.onResign)?.();}}>{t(online.rated?'game.resignConfirm':'game.resign')} <span>↗</span></button><button className="cancel-turn" onClick={()=>setConfirmResign(false)}>{t('game.keepPlaying')}</button></div></div>}
 {confirmExit&&online&&!finished&&<div className="overlay" role="alertdialog" aria-modal="true"><div className="modal"><h2>{t('game.casualExitTitle')}</h2><p>{t('game.casualExitBody')}</p><p>{t('game.casualExitGrace')}</p><button className="primary danger-confirm" onClick={()=>{setConfirmExit(false);p.exit();}}>{t('game.exitConfirm')}</button><button className="cancel-turn" onClick={()=>setConfirmExit(false)}>{t('common.cancel')}</button></div></div>}
 {finished&&<div className="overlay" role="dialog" aria-modal="true" data-testid="game-result"><div className="modal"><div className="modal-symbol">✳</div><div className="eyebrow">{t('game.endedEyebrow')}</div><h2>{t(reasonKey[online?.gameOver?.reason ?? game.status] ?? 'game.gameOver')}</h2><p>{online?.gameOver ? (online.gameOver.winner===null?t('game.draw'):online.gameOver.winner===online.myColor?t('game.onlineWin'):t('game.onlineLoss')) : game.winner?t('game.victory',{color:colorLabel(game.winner)}):t('game.draw')}</p><div className="end-stat">{t('game.halfmoves')} <b>{game.totalHalfmoves}</b> <small className="end-stat-hint">{t('game.halfmovesHint')}</small></div><div className="end-stat">{t('game.captures')} <b>{p.captures}</b></div><div className="end-stat">{t('game.castsCount')} <b>{p.castCount}</b></div>{online?.rated&&online.rated.myDelta&&<div className={`end-stat rating-delta ${online.rated.myDelta.delta>=0?'plus':'minus'}`}>{t('game.rating')} <b>{online.rated.myDelta.delta>=0?'+':''}{online.rated.myDelta.delta.toFixed(1)}</b> <small>→ {Math.round(online.rated.myDelta.after)}</small></div>}{online?.rated&&online.rated.opponentDelta&&<div className={`end-stat rating-delta ${online.rated.opponentDelta.delta>=0?'plus':'minus'}`}>{t('game.opponentRating')} <b>{online.rated.opponentDelta.delta>=0?'+':''}{online.rated.opponentDelta.delta.toFixed(1)}</b></div>}<button className="primary" onClick={p.rematch}>{t('game.rematch')} <span>↗</span></button><button className="cancel-turn" onClick={p.exit}>{p.exitLabel??t('game.toBuilder')}</button></div></div>}
 {previewOpen&&<PreviewModal title={t('preview.current')} figures={{skin:cosmetic.figures,shapes:cosmetic.figureShapes,palette:cosmetic.figurePalette}} theme={getCosmeticItem(typeof document==='undefined'?'site-default':document.documentElement.dataset.theme??'site-default')?.siteTheme} themeId={typeof document==='undefined'?'site-default':document.documentElement.dataset.theme??'site-default'} onClose={()=>setPreviewOpen(false)}/>}
 {codexInitial!==undefined&&<CodexDialog key={codexInitial??'grid'} initialId={codexInitial??undefined} onClose={()=>setCodexInitial(undefined)}/>}</main>
}
