import { useEffect, useState } from 'react';
import { defaultCatalog } from '@arsenal/catalog';
import { validateArmy } from '@arsenal/rules-engine';
import type { Armies, ArmyUnit, Color } from '@arsenal/rules-engine';
import { def, defs, descriptions, makePreset, mirror, presetNames } from './data';
import { boardSquaresFor, fileLabelsFor, isDarkSquare, rankLabelsFor } from './boardOrientation';
import Glyph from './Glyph';
import CodexDialog from './CodexDialog';
import BookIcon from './CodexIcon';
import { PresetPicker } from './ArmyPresets';
import type { PickAvailability } from './Encyclopedia';
import { useI18n } from './i18n';
import {
  PRESET_NAME_MAX,
  armyToPieces,
  findPreset,
  presetArmyForLimit,
  normalizeName,
  loadPresets,
  piecesToArmy,
  saveArmyToPreset,
  withArmyMeta,
  savePresets,
  createPreset,
  getWeightClassLabel,
  weightClassOf,
  MAX_PRESETS,
  WEIGHT_LIMITS,
} from './armyPresetsStore';
import type { ArmyPreset } from './armyPresetsStore';

/** Порядок выбора свободной клетки в стартовой зоне: сначала тыл, от центра к краям. */
const ZONE_FILES = ['d','e','c','f','b','g','a','h'];

/** Первая свободная клетка стартовой зоны стороны (1–2 для Янтаря, 8–7 для Циана). */
export function firstFreeSquare(units:ArmyUnit[],side:Color):string|null{
 const occupied=new Set(units.map(u=>u.square));
 const ranks=side==='white'?[1,2]:[8,7];
 for(const rank of ranks)for(const file of ZONE_FILES){const sq=`${file}${rank}`;if(!occupied.has(sq))return sq;}
 return null;
}

/** Можно ли добавить фигуру из Кодекса: лимиты уникальных фигур, веса и 16 клеток. */
export function getArmyPickStatus(units:ArmyUnit[],figureId:string,side:Color,limit:number):PickAvailability{
 const d=def(figureId);
 if(!d)return 'limit';
 const count=units.filter(u=>u.type===figureId).length;
 const unique=figureId==='commander'||figureId==='manaCrystal'||d.weight>=8;
 if(unique&&count>=1)return 'limit';
 if(d.weight>=8&&units.some(u=>(def(u.type)?.weight??0)>=8))return 'limit';
 if(!unique&&count>=1)return 'already';
 if(units.length>=16)return 'limit';
 const weight=units.reduce((n,u)=>n+(def(u.type)?.weight??0),0);
 if(weight+d.weight>limit)return 'limit';
 if(!firstFreeSquare(units,side))return 'limit';
 return 'ok';
}

/** Возвращает новую армию с фигурой на свободной клетке зоны или null, если нельзя. */
export function addUnitToArmy(units:ArmyUnit[],figureId:string,side:Color,limit:number):ArmyUnit[]|null{
 if(getArmyPickStatus(units,figureId,side,limit)!=='ok')return null;
 const square=firstFreeSquare(units,side);
 if(!square)return null;
 return [...units,{type:figureId,square}];
}

export type BuilderPresetPieces = Array<{id:string;position:string}>;

/**
 * Откуда открыт Билдер — от этого зависит смысл кнопки «Играть».
 *
 * - `hotseat`     — игрок сам выбрал локальную игру: «Играть» стартует партию
 *                   на одном экране (прежнее поведение);
 * - `bot-lobby`   — пришёл из «Игры с ботом» (сложность + лимит выбраны):
 *                   «Играть» сохраняет колоду по id и запускает бой с этим ботом;
 * - `online-lobby`— редактирование колоды внутри онлайн-комнаты (если режим
 *                   появится): хотсит не стартует, сохранение в колоду;
 * - `deck-edit`   — «Мои армии» из меню, просто правка пресета: кнопки старта
 *                   партии нет вообще.
 */
export type BuilderSource = 'hotseat' | 'bot-lobby' | 'online-lobby' | 'deck-edit';

type Props={sideNames?:Record<Color,string>;secondName?:string;onSecondName?:(name:string)=>void;onLoadPreset?:()=>void;hotseatPresetControls?:boolean;armies:Armies;limit:number;side:Color;setSide:(c:Color)=>void;setLimit:(n:number)=>void;setArmy:(c:Color,u:ArmyUnit[])=>void;start:()=>void;lockSide?:boolean;/** Только просмотр Кодекса (например, армия уже отправлена в лобби). */codexReadOnly?:boolean;/** Пресет-колода, которую нужно загрузить при открытии (по id). */presetId?:string;/** Сохранение текущего состава в пресет (кнопка «Сохранить в пресет»). */onSavePreset?:(pieces:BuilderPresetPieces,name?:string)=>void;/** Создание нового пресета из текущего состава («Сохранить как новый»). */onCreatePreset?:(pieces:BuilderPresetPieces,name:string)=>void;/** Колбэк после выбора «пустой» армии (новый пресет из экрана «Мои армии»). */emptyArmy?:boolean;/** Показывать панель лимита/сохранения, даже когда пресетов и колбэков нет. */showLimitPanel?:boolean;/**
 * Лимит задан снаружи и менять его нельзя (онлайн-лобби: лимит комнаты).
 * Переключатель 24/36/50 заменяется бейджем «Лимит комнаты: N».
 */lockLimit?:boolean;
/** Обучение: клик по карточке каталога (фаза «выбери лучника», ловим ошибку). */
onPickPiece?:(type:string)=>void;
/** Контекст входа (см. BuilderSource); по умолчанию — свободная сборка. */
entrySource?:BuilderSource;
/**
 * Обучение, фаза drag&drop: клетка задания подсвечена пунктиром на самой
 * клетке — видна и при перетаскивании фигуры (не только на курсоре).
 */
tutorialDropSquare?:string|null;
tutorialOnlyPiece?:string;
tutorialRingPiece?:string|null;
onTutorialSelectionChange?:(selected:boolean)=>void};
/** Вес фигуры по каталогу — для подгонки пресета под лимит режима. */
const weightOf=(type:string):number=>def(type)?.weight??0;

export default function Builder({armies,limit,side,setSide,setLimit,setArmy,start,lockSide=false,codexReadOnly=false,presetId,onSavePreset,onCreatePreset,emptyArmy=false,showLimitPanel=false,lockLimit=false,onPickPiece,entrySource='hotseat',tutorialDropSquare=null,tutorialOnlyPiece,tutorialRingPiece=null,onTutorialSelectionChange,hotseatPresetControls=false,onLoadPreset,sideNames,secondName,onSecondName}:Props){
 const {t,lang}=useI18n();
 const sideName=(color:Color)=>sideNames?.[color]??(color==='white'?t('online.youTitle'):t('online.player2'));
 // Пресеты-колоды: загрузка при открытии и сохранение состава.
 const [presets,setPresets]=useState<ArmyPreset[]>(()=>loadPresets());
 const [hotseatPresetIds,setHotseatPresetIds]=useState<Record<Color,string|null>>({white:null,black:null});
 const [presetPickerOpen,setPresetPickerOpen]=useState(false);
 const activePresetId=hotseatPresetControls?hotseatPresetIds[side]:presetId;
 const activePreset=activePresetId?findPreset(activePresetId,presets):null;
 /*
  * Старт по контексту входа. В лобби-потоке (бот/онлайн) сначала пишем текущую
  * расстановку в ТУ ЖЕ колоду по id (без «Сохранить как новый» дубликатов нет),
  * затем вызываем лобби-старт — он читает свежий пресет из хранилища.
  * Хотсит и свободная сборка стартуют как раньше.
  */
 function startBySource(){
  if(overLimit||allErrors.length>0||entrySource==='deck-edit')return;
  if((entrySource==='bot-lobby'||entrySource==='online-lobby')&&presetId){
   // Пишем в ту же колоду (по id) до старта: лобби читает её из хранилища.
   const next=saveArmyToPreset(loadPresets(),presetId,presetPieces);
   const withClass={...next.preset,...withArmyMeta(presetPieces,modeLimit)};
   savePresets(next.presets.map(p=>p.id===withClass.id?withClass:p));
   setPresets(loadPresets());
   flashPreset(t('builder.deckSaved'));
  }
  start();
 }
 const [saveOpen,setSaveOpen]=useState(false);
 const [newOpen,setNewOpen]=useState(false);
 const [presetName,setPresetName]=useState('');
 const [presetFlash,setPresetFlash]=useState<string|null>(null);
 // Пустая армия — для «Создать новую» из экрана «Мои армии».
 useEffect(()=>{
  if(emptyArmy){setArmy(side,[]);setPicked(null);setSource(null);}
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[emptyArmy]);
 // presetId: подгружаем состав пресета один раз при открытии Builder.
 //
 // Позиции в пресете хранятся в АБСОЛЮТНЫХ координатах «как для белых»
 // (ряды 1–2). За Циан (black) доска перевёрнута, стартовая зона — ряды 7–8,
 // поэтому состав нужно зеркалить по вертикали. Раньше здесь стоял
 // `piecesToArmy(preset.pieces)` без поворота: для Янтарь он совпадал с зоной,
 // а для Циан фигуры падали на ряды 1–2 — вне зоны, и валидатор сыпал
 // «фигура вне стартовой зоны».
 useEffect(()=>{
  if(!presetId)return;
  const preset=findPreset(presetId,loadPresets());
  if(preset){
   setArmy(side,presetArmyForLimit(preset,limit,side,weightOf));
   setPicked(null);setSource(null);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[presetId]);
 const standardPreset=activePreset?.isDefault===true;
 const canCreateAnother=presets.length<MAX_PRESETS;
 /*
  * Единый источник истины для лимита веса — `limit`:
  * переключатель «Лимит режима» в Builder (24/36/50), он же лимит партии.
  * Используется для проверки перевеса, знаменателей «Лимит: вес/лимит»
  * и «(<вес>/<лимит>)», и записывается в пресет как weightLimit.
  */
 const modeLimit=limit;
 const hotseatLocked=entrySource==='hotseat'&&hotseatPresetControls;
 const [weightError,setWeightError]=useState<string|null>(null);
 function flashPreset(message:string){setPresetFlash(message);window.setTimeout(()=>setPresetFlash(null),2200);}
 function saveToActivePreset(){
  if(!activePreset||(!hotseatPresetControls&&!onSavePreset)||overLimit)return;
  // Стандартная армия — обычный пресет: правка сохраняется в неё же.
  // Класс армии пересчитывается из фактического веса автоматически.
  const next=saveArmyToPreset(presets,activePreset.id,presetPieces);
  const withClass={...next.preset,...withArmyMeta(presetPieces,modeLimit)};
  const list=next.presets.map(p=>p.id===withClass.id?withClass:p);
  savePresets(list);setPresets(list);
  if(!hotseatPresetControls)onSavePreset?.(presetPieces,activePreset.name);
  flashPreset(t('army_presets.saved'));
 }
 function saveAsNewPreset(){
  if(overLimit)return;
  const name=normalizeName(presetName);
  if(hotseatPresetControls||!onCreatePreset){
   // Без внешнего обработчика сохраняем сами (пресет из «Моих армий»).
   const created=createPreset(name,presetPieces,{weightLimit:modeLimit});
   const next=[...presets,created];
   savePresets(next);setPresets(next);
   if(hotseatPresetControls)setHotseatPresetIds(ids=>({...ids,[side]:created.id}));
  }
  setNewOpen(false);setPresetName('');
  if(!hotseatPresetControls){onCreatePreset?.(presetPieces,name);onSavePreset?.(presetPieces,name);}
  flashPreset(t('army_presets.savedAsNew'));
 }
 const [codexOpen,setCodexOpen]=useState(false);
 const [undo,setUndo]=useState<{side:Color;units:ArmyUnit[]}|null>(null); const [picked,setPicked]=useState<string|null>(null); const [source,setSource]=useState<string|null>(null); const [filter,setFilter]=useState('all'); const [weightFilter,setWeightFilter]=useState('all');
 useEffect(()=>{ onTutorialSelectionChange?.(!!tutorialOnlyPiece && picked===tutorialOnlyPiece && source===null); },[picked,source,tutorialOnlyPiece,onTutorialSelectionChange]);
 const units=armies[side];
 /*
  * Ориентация: за кого строим — у того зона внизу. Порядок рендера зависит
  * от стороны, ключи клеток (a1…h8) не меняются, поэтому валидация,
  * подсветка зоны и drag&drop остаются корректными.
  */
 const boardSquares=boardSquaresFor(side); const rankLabels=rankLabelsFor(side); const fileLabels=fileLabelsFor(side);
/*
 * Поведение кнопки старта зависит от источника входа (source):
 * - deck-edit: кнопки партии нет вовсе — это правка пресета;
 * - bot-lobby / online-lobby: сначала сохраняем колоду по id, затем старт
 *   проходит существующим лобби-путём (бот/комната), а не в хотсит;
 * - hotseat: как раньше — локальная партия.
 */
 // Нет колоды (новый пустой пресет) в лобби — стартовать нечем: сначала «Сохранить как новый».
 const freeBuild=!activePreset&&!onSavePreset&&!onCreatePreset;
 const startLabel=entrySource==='deck-edit'||(!presetId&&(entrySource==='bot-lobby'||entrySource==='online-lobby'))
  ?null
  :entrySource==='bot-lobby'
   ?t('builder.playBot')
   // Свободная сборка без пресетов — прежняя подпись «В бой».
   :freeBuild?'В бой':t('builder.play');
 const presetPieces=armyToPieces(hotseatPresetControls&&side==='black'?mirror(units):units); const errors=validateArmy(units,side,modeLimit,defaultCatalog); const allErrors=[...validateArmy(armies.white,'white',modeLimit,defaultCatalog),...validateArmy(armies.black,'black',modeLimit,defaultCatalog)];
 const weight=units.reduce((n,u)=>n+(def(u.type)?.weight??0),0);
 // Перевес — только относительно выбранного лимита режима (modeLimit).
 const overLimit=weight>modeLimit;
 function armyWeight(unitsToCheck:ArmyUnit[]){return unitsToCheck.reduce((sum,unit)=>sum+weightOf(unit.type),0);}
 function applyArmy(next:ArmyUnit[]):boolean{
  const nextWeight=armyWeight(next);
  if(hotseatLocked&&nextWeight>modeLimit){setWeightError(t('builder.hotseatWeightExceeded',{weight:nextWeight,limit:modeLimit}));return false;}
  setWeightError(null);setArmy(side,next);return true;
 }
 function place(square:string,type=picked,from=source){
  if(!((side==='white' && +square[1]!<=2)||(side==='black' && +square[1]!>=7)))return;
  const target=units.find(u=>u.square===square);
  if(tutorialOnlyPiece && (!type || type!==tutorialOnlyPiece)){onPickPiece?.(type??target?.type??'');return;}
  if(!type){if(target){setPicked(target.type);setSource(square)}return;}
  if(from===square){setPicked(null);setSource(null);return;}
  const rest=units.filter(u=>u.square!==square && u.square!==from);
  if(applyArmy([...rest,{type,square}])){setPicked(null);setSource(null);}
 }
 function randomArmy(){const options=hotseatLocked?presetNames.filter(name=>armyWeight(makePreset(name,side))<=modeLimit):presetNames;if(!options.length){setWeightError(t('builder.hotseatNoFittingArmy',{limit:modeLimit}));return;}const p=options[Math.floor(Math.random()*options.length)]!;const base=makePreset(p,side);const shuffled=base.map(u=>u.square).sort(()=>Math.random()-.5);applyArmy(base.map((u,i)=>({...u,square:shuffled[i]!})));}
 return <main className="builder page"><div className="intro"><div><div className="eyebrow"><span className="tiny-diamond">◆</span> ПОДГОТОВКА К СРАЖЕНИЮ <span className="slash">/</span> 01</div><h1>Соберите <em>армию.</em></h1><p>Две стороны. Бесконечное множество стратегий.<br/>Расставьте фигуры и приготовьтесь к бою.</p></div><div className="intro-mark">✳</div></div>
 <div className="builder-layout"><section className="workspace"><div className="section-top"><div><div className="eyebrow muted">ВАША РАССТАНОВКА <span className="slash">/</span> 01</div><h2>Поле построения</h2></div><div className="side-switch">{lockSide?<><button className={side==='white'?'active amber':''} disabled><i/> {sideName('white')}</button><button className={side==='black'?'active cyan':''} disabled><i/> {sideName('black')}</button></>:<><button className={side==='white'?'active amber':''} onClick={()=>{setSide('white');setPicked(null);setSource(null);setUndo(null);setWeightError(null)}}><i/> {sideName('white')}</button><button className={side==='black'?'active cyan':''} onClick={()=>{setSide('black');setPicked(null);setSource(null);setUndo(null);setWeightError(null)}}><i/> {sideName('black')}</button></>}</div></div>
 {hotseatPresetControls&&side==='black'&&<label className="lobby-field" style={{marginBottom:12}}>{t('online.player2')}<input maxLength={32} value={secondName??''} onChange={e=>onSecondName?.(e.target.value)} placeholder={t('online.player2')}/></label>}
 <div className="board-wrap"><div className="rank-labels">{rankLabels.map(n=><span key={n}>{n}</span>)}</div><div className="board builder-board" data-tutorial-target="builder-board" data-tutorial="builder-board">{boardSquares.map((sq,i)=>{const unit=units.find(u=>u.square===sq);const zone=side==='white'?+sq[1]!<=2:+sq[1]!>=7;return <button aria-label={`${sq}${unit?' '+t(`piece.${unit.type}`):''}`} key={sq} data-square={sq} data-tutorial-target={`square-${sq}`} className={`square ${isDarkSquare(i)?'dark':'light'} ${zone?'zone':'outside'} ${source===sq?'selected':''} ${tutorialDropSquare===sq?'tutorial-drop-target tutorial-css-ring':''}`} data-tutorial-drop={tutorialDropSquare===sq?sq:undefined} onClick={()=>place(sq)} onDragOver={e=>{if(zone)e.preventDefault()}} onDrop={e=>{e.preventDefault();const raw=e.dataTransfer.getData('text/plain');if(raw){const [type,from]=raw.split('|');place(sq,type,from||null)}}}>{unit&&<span draggable data-tutorial-target={`piece-${sq}`} data-tutorial-target-piece={unit.type} onDragStart={e=>e.dataTransfer.setData('text/plain',`${unit.type}|${sq}`)}><Glyph type={unit.type} color={side} detail="board"/></span>}{zone&&!unit&&<span className="place-plus">+</span>}</button>})}</div><div className="file-labels">{fileLabels.map(c=><span key={c}>{c}</span>)}</div></div>
 <p className="board-hint"><span>✥</span> Выберите фигуру и клетку или перетащите её на поле</p>
 {weightError&&<p className="builder-weight-error" role="alert" data-testid="builder-weight-error">{weightError}</p>}
 {(onSavePreset||onCreatePreset||activePreset||showLimitPanel||onLoadPreset)&&<div className="builder-preset-bar" data-testid="builder-preset-bar">
  <div className="builder-preset-info">
   <span className="eyebrow muted">{t('army_presets.quickTitle')}</span>
   <strong className="builder-preset-name">{activePreset?activePreset.name:t('army_presets.noPreset')}</strong>
   {standardPreset&&<span className="preset-badge standard">{t('army_presets.standard')}</span>}
   <small data-testid="builder-mode-limit">{t('builder.modeLimit',{weight,limit:modeLimit})} · {units.length}</small>
   <small className={`preset-badge weight-class builder-army-class ${weightClassOf(weight)}`} data-testid="builder-army-class" data-weight-class={weightClassOf(weight)}>{t('builder.armyClass',{label:getWeightClassLabel(weightClassOf(weight),lang),weight,limit:modeLimit})}</small>
   {overLimit&&<span className="preset-badge danger" data-testid="builder-over-limit">{t('builder.overLimitBadge')}</span>}
  </div>
  <div className="builder-preset-actions">
   {hotseatPresetControls&&<button type="button" className="primary builder-load-preset" data-testid="builder-load-preset" disabled={presets.length===0} aria-disabled={presets.length===0} aria-describedby={presets.length===0?'builder-no-presets-hint':undefined} onClick={()=>{setPresets(loadPresets());setPresetPickerOpen(true)}}><span className="builder-load-icon" aria-hidden="true">↓</span>{t('army_presets.loadPreset')}</button>}
   {onLoadPreset&&<button type="button" className="primary builder-load-preset" data-testid="builder-load-preset" disabled={codexReadOnly} onClick={onLoadPreset}><span className="builder-load-icon" aria-hidden="true">↓</span>{t('army_presets.loadPreset')}</button>}
   {(hotseatPresetControls||onSavePreset)&&activePreset&&<button type="button" className="primary builder-save-preset" data-testid="builder-save-preset" disabled={overLimit} title={overLimit?t('builder.overLimitLabel'):undefined} onClick={saveToActivePreset}>{overLimit?t('builder.overLimitLabel'):t('army_presets.saveToPreset')}</button>}
   {canCreateAnother&&(hotseatPresetControls||onCreatePreset||onSavePreset)&&<button type="button" className={activePreset?'text-button':'primary'} data-testid="builder-save-new" disabled={overLimit} onClick={()=>{setPresetName(activePreset?`${activePreset.name} 2`:'');setNewOpen(true);}}>{overLimit?t('builder.overLimitLabel'):t('army_presets.saveAsNew')}</button>}
   {!canCreateAnother&&<span className="lobby-note small-note">{t('army_presets.limit_reached',{max:MAX_PRESETS})}</span>}
  </div>
  {hotseatPresetControls&&presets.length===0&&<p className="builder-no-presets-hint" id="builder-no-presets-hint" data-testid="builder-no-presets-hint">{t('army_presets.noSavedPresetsHint')}</p>}
 </div>}
 <div className="board-actions"><button onClick={()=>applyArmy(makePreset('Классика',side))}>✦ Автозаполнение</button><button onClick={randomArmy}>⤨ Случайно</button><button onClick={()=>{setUndo({side,units});setArmy(side,[]);setPicked(null);setSource(null)}}>⌫ Очистить</button><button data-tutorial-target="mirror" onClick={()=>hotseatPresetControls?applyArmy(mirror(armies[side==='white'?'black':'white'])):setArmy(side==='white'?'black':'white',mirror(units))}>⇄ Зеркалить</button>{source&&<button onClick={()=>{setArmy(side,units.filter(u=>u.square!==source));setSource(null);setPicked(null)}}>× Удалить</button>}</div>
 <div className="preset-row"><span>ПРЕСЕТЫ</span>{presetNames.map(p=><button key={p} onClick={()=>applyArmy(makePreset(p,side))}>{p}</button>)}</div>
 {undo&&<div className="undo-toast">Армия очищена <button onClick={()=>{setArmy(undo.side,undo.units);setUndo(null)}}>Отменить</button><button aria-label="Закрыть" onClick={()=>setUndo(null)}>×</button></div>}
 </section><aside className="builder-aside"><div className="army-card"><div className="card-title"><div><div className="eyebrow muted">СОСТАВ АРМИИ</div><h3><span className={`side-dot ${side}`}/>{sideName(side)}</h3></div><span className="number-mark">0{side==='white'?1:2}</span></div><div className="limit-line"><span>{hotseatLocked?t('builder.hotseatModeLimit'):lockLimit?t('online.roomLimitLabel'):'Лимит режима'}</span>{hotseatLocked?<strong className="room-limit-badge" data-testid="builder-hotseat-limit">{t(`hotseat_mode.${modeLimit===24?'light':modeLimit===36?'medium':'heavy'}`)} · {modeLimit}</strong>:lockLimit?<strong className="room-limit-badge" data-testid="builder-room-limit">{modeLimit}</strong>:<div className="limit-switch">{WEIGHT_LIMITS.map(n=><button key={n} className={modeLimit===n?'active':''} onClick={()=>setLimit(n)}>{n}</button>)}</div>}</div><div className="weight-block" data-tutorial-target="weight-meter"><div className="meter-title"><span>{t('builder.armyWeight')}</span><strong data-testid="builder-weight">{weight}<small> / {modeLimit}</small></strong></div><div className="meter"><i style={{width:`${Math.min(100,weight/Math.max(1,modeLimit)*100)}%`}}/></div></div><div className="meter-title"><span>Фигуры</span><strong>{units.length}<small> / 16</small></strong></div><div className="meter muted-meter"><i style={{width:`${Math.min(100,units.length/16*100)}%`}}/></div><div className="meter-note">Минимум 8 фигур, включая короля</div><div className={`validation ${errors.length?'invalid':''}`}>{errors.length?errors.map(e=><div key={e.code}>! {e.message}</div>):'✓ Армия готова к сражению'}</div></div>
 <div className="palette-head"><div><div className="eyebrow muted">ВАШ АРСЕНАЛ <span className="slash">/</span> {String(defs.length).padStart(2,'0')}</div><h2>Каталог фигур</h2></div><span className="palette-icon">✳</span></div><div className="filters"><select aria-label="Фильтр по типу" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Все типы</option><option value="active">Со способностью</option><option value="passive">Без способности</option>{defs.map(d=><option key={d.type} value={d.type}>{t(`piece.${d.type}`)}</option>)}</select><select aria-label="Фильтр по весу" value={weightFilter} onChange={e=>setWeightFilter(e.target.value)}><option value="all">Любой вес</option>{[0,1,2,3,4,5,7,8].map(n=><option key={n} value={n}>Вес {n}</option>)}</select><button type="button" className="codex-open-btn" data-testid="builder-codex-open" title={t('codex.subtitle')} onClick={()=>setCodexOpen(true)}><BookIcon size={14}/><span>{t('codex.title')}</span></button></div>
 <div className="palette">{defs.filter(d=>(filter==='all'||(filter==='active'?d.abilities.length>0:filter==='passive'?d.abilities.length===0:d.type===filter))&&(weightFilter==='all'||d.weight===Number(weightFilter))).map(d=><button key={d.type} data-tutorial-target={`piece-card-${d.type}`} data-tutorial={d.type} className={`unit-card ${picked===d.type&&!source?'chosen':''}${tutorialRingPiece===d.type?' tutorial-css-ring':''}`} onClick={()=>{if(tutorialOnlyPiece&&d.type!==tutorialOnlyPiece){onPickPiece?.(d.type);return;}setPicked(d.type);setSource(null);onPickPiece?.(d.type)}} draggable onDragStart={e=>{if(tutorialOnlyPiece&&d.type!==tutorialOnlyPiece){e.preventDefault();onPickPiece?.(d.type);return;}e.dataTransfer.setData('text/plain',`${d.type}|`);if(tutorialOnlyPiece){setPicked(d.type);setSource(null);onPickPiece?.(d.type)}}}><Glyph type={d.type} color={side} detail="board"/><span className="unit-copy"><strong>{t(`piece.${d.type}`)}</strong><small>{descriptions[d.type]}</small><span className="unit-meta">{d.abilities.length?d.abilities.map(a=>`${a.name} · ${a.cost} маны / КД ${a.cooldown}`).join(', '):'ПАССИВНАЯ ФИГУРА'}</span></span><span className="weight-badge">{d.weight}<small>ВЕС</small></span></button>)}</div></aside></div>
 <div className={`bottom-bar${startLabel?' builder-actionbar':''}`} data-testid={startLabel?'builder-actionbar':undefined}>
  <div className="builder-readiness" id="builder-readiness" data-testid="builder-readiness"><span className="status-light" aria-hidden="true"/> <span>{allErrors.length?'Проверьте обе армии':'Обе армии готовы'}</span><small>{allErrors.length?'Есть ошибки расстановки':entrySource==='deck-edit'?'Правки сохраните кнопкой «Сохранить в пресет»':!startLabel?'Сначала сохраните колоду («Сохранить как новый»)':'Всё готово к началу партии'}</small></div>
  {startLabel&&<button className="primary builder-play" data-testid="builder-play" data-entry-source={entrySource} disabled={allErrors.length>0||overLimit} aria-disabled={allErrors.length>0||overLimit} aria-describedby="builder-readiness" onClick={startBySource}>{startLabel} <span aria-hidden="true">↗</span></button>}
 </div>
 {presetPickerOpen&&hotseatPresetControls&&<div className="hotseat-preset-picker"><PresetPicker presets={presets} selectedPresetId={hotseatPresetIds[side]} side={side} weightLimit={modeLimit} recommendedWeightLimit={hotseatLocked?modeLimit:undefined} showTooHeavyReason={hotseatLocked} title={lang==='ru'?`Пресеты: ${sideName(side)}`:`Presets: ${sideName(side)}`} hint={lang==='ru'?'Выберите пресет для активной стороны.':'Choose a preset for the active side.'} onClose={()=>setPresetPickerOpen(false)} onPick={preset=>{const saved=piecesToArmy(preset.pieces);if(!applyArmy(side==='black'?mirror(saved):saved))return;setHotseatPresetIds(ids=>({...ids,[side]:preset.id}));setPicked(null);setSource(null);setUndo(null);setPresetPickerOpen(false)}}/></div>}
 {codexOpen&&<CodexDialog onClose={()=>setCodexOpen(false)} onPick={codexReadOnly?undefined:(id)=>{const next=addUnitToArmy(units,id,side,modeLimit);if(next){setArmy(side,next);setPicked(null);setSource(null);}}} getPickStatus={(id)=>getArmyPickStatus(units,id,side,modeLimit)}/>}
 {newOpen&&<div className="overlay" role="dialog" aria-modal="true" aria-label={t('army_presets.saveAsNewTitle')}>
  <div className="modal">
   <div className="modal-symbol">⛨</div>
   <div className="eyebrow">{t('army_presets.saveAsNew')}</div>
   <h2>{t('army_presets.saveAsNewTitle')}</h2>
   <p>{t('army_presets.saveAsNewHint')}</p>
   <input className="preset-name-input modal-input" data-testid="builder-new-preset-name" aria-label={t('army_presets.rename')} value={presetName} maxLength={PRESET_NAME_MAX} placeholder={t('army_presets.rename')} onChange={e=>setPresetName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')saveAsNewPreset();}}/>
   <button type="button" className="primary" data-testid="builder-new-preset-confirm" onClick={saveAsNewPreset}>{t('army_presets.saveToPreset')}</button>
   <button type="button" className="cancel-turn" onClick={()=>setNewOpen(false)}>{t('army_presets.cancel')}</button>
  </div>
 </div>}
 {presetFlash&&<div className="tutorial-flash ok" role="status">{presetFlash}</div>}
 </main>
}
