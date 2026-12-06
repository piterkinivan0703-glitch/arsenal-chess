import { useState } from 'react';
import { defaultCatalog } from '@arsenal/catalog';
import { validateArmy } from '@arsenal/rules-engine';
import type { Armies, ArmyUnit, Color } from '@arsenal/rules-engine';
import { colorName, def, defs, descriptions, makePreset, mirror, presetNames, squares } from './data';
import Glyph from './Glyph';
import CodexDialog from './CodexDialog';
import BookIcon from './CodexIcon';
import type { PickAvailability } from './Encyclopedia';
import { useI18n } from './i18n';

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

type Props={armies:Armies;limit:number;side:Color;setSide:(c:Color)=>void;setLimit:(n:number)=>void;setArmy:(c:Color,u:ArmyUnit[])=>void;start:()=>void;lockSide?:boolean;/** Только просмотр Кодекса (например, армия уже отправлена в лобби). */codexReadOnly?:boolean};
export default function Builder({armies,limit,side,setSide,setLimit,setArmy,start,lockSide=false,codexReadOnly=false}:Props){
 const {t}=useI18n();
 const [codexOpen,setCodexOpen]=useState(false);
 const [undo,setUndo]=useState<{side:Color;units:ArmyUnit[]}|null>(null); const [picked,setPicked]=useState<string|null>(null); const [source,setSource]=useState<string|null>(null); const [filter,setFilter]=useState('all'); const [weightFilter,setWeightFilter]=useState('all');
 const units=armies[side]; const errors=validateArmy(units,side,limit,defaultCatalog); const allErrors=[...validateArmy(armies.white,'white',limit,defaultCatalog),...validateArmy(armies.black,'black',limit,defaultCatalog)];
 const weight=units.reduce((n,u)=>n+(def(u.type)?.weight??0),0);
 function place(square:string,type=picked,from=source){
  if(!((side==='white' && +square[1]!<=2)||(side==='black' && +square[1]!>=7)))return;
  const target=units.find(u=>u.square===square);
  if(!type){if(target){setPicked(target.type);setSource(square)}return;}
  if(from===square){setPicked(null);setSource(null);return;}
  const rest=units.filter(u=>u.square!==square && u.square!==from);
  setArmy(side,[...rest,{type,square}]);setPicked(null);setSource(null);
 }
 function randomArmy(){const options=presetNames;const p=options[Math.floor(Math.random()*options.length)]!; const base=makePreset(p,side); const shuffled=base.map(u=>u.square).sort(()=>Math.random()-.5);setArmy(side,base.map((u,i)=>({...u,square:shuffled[i]!})));}
 return <main className="builder page"><div className="intro"><div><div className="eyebrow"><span className="tiny-diamond">◆</span> ПОДГОТОВКА К СРАЖЕНИЮ <span className="slash">/</span> 01</div><h1>Соберите <em>армию.</em></h1><p>Две стороны. Бесконечное множество стратегий.<br/>Расставьте фигуры и приготовьтесь к бою.</p></div><div className="intro-mark">✳</div></div>
 <div className="builder-layout"><section className="workspace"><div className="section-top"><div><div className="eyebrow muted">ВАША РАССТАНОВКА <span className="slash">/</span> 01</div><h2>Поле построения</h2></div><div className="side-switch">{lockSide?<><button className={side==='white'?'active amber':''} disabled><i/> Янтарь</button><button className={side==='black'?'active cyan':''} disabled><i/> Циан</button></>:<><button className={side==='white'?'active amber':''} onClick={()=>{setSide('white');setPicked(null);setSource(null)}}><i/> Янтарь</button><button className={side==='black'?'active cyan':''} onClick={()=>{setSide('black');setPicked(null);setSource(null)}}><i/> Циан</button></>}</div></div>
 <div className="board-wrap"><div className="rank-labels">{[8,7,6,5,4,3,2,1].map(n=><span key={n}>{n}</span>)}</div><div className="board builder-board" data-tutorial-target="builder-board" data-tutorial="builder-board">{squares.map((sq,i)=>{const unit=units.find(u=>u.square===sq);const zone=side==='white'?+sq[1]!<=2:+sq[1]!>=7;return <button aria-label={`${sq}${unit?' '+def(unit.type)?.name:''}`} key={sq} data-square={sq} data-tutorial-target={`square-${sq}`} className={`square ${(Math.floor(i/8)+i%8)%2?'dark':'light'} ${zone?'zone':'outside'} ${source===sq?'selected':''}`} onClick={()=>place(sq)} onDragOver={e=>{if(zone)e.preventDefault()}} onDrop={e=>{e.preventDefault();const raw=e.dataTransfer.getData('text/plain');if(raw){const [type,from]=raw.split('|');place(sq,type,from||null)}}}>{unit&&<span draggable data-tutorial-target={`piece-${sq}`} data-tutorial-target-piece={unit.type} onDragStart={e=>e.dataTransfer.setData('text/plain',`${unit.type}|${sq}`)}><Glyph type={unit.type} color={side} detail="board"/></span>}{zone&&!unit&&<span className="place-plus">+</span>}</button>})}</div><div className="file-labels">{'abcdefgh'.split('').map(c=><span key={c}>{c}</span>)}</div></div>
 <p className="board-hint"><span>✥</span> Выберите фигуру и клетку или перетащите её на поле</p>
 <div className="board-actions"><button onClick={()=>setArmy(side,makePreset('Классика',side))}>✦ Автозаполнение</button><button onClick={randomArmy}>⤨ Случайно</button><button onClick={()=>{setUndo({side,units});setArmy(side,[]);setPicked(null);setSource(null)}}>⌫ Очистить</button><button data-tutorial-target="mirror" onClick={()=>setArmy(side==='white'?'black':'white',mirror(units))}>⇄ Зеркалить</button>{source&&<button onClick={()=>{setArmy(side,units.filter(u=>u.square!==source));setSource(null);setPicked(null)}}>× Удалить</button>}</div>
 <div className="preset-row"><span>ПРЕСЕТЫ</span>{presetNames.map(p=><button key={p} onClick={()=>setArmy(side,makePreset(p,side))}>{p}</button>)}</div>
 {undo&&<div className="undo-toast">Армия очищена <button onClick={()=>{setArmy(undo.side,undo.units);setUndo(null)}}>Отменить</button><button aria-label="Закрыть" onClick={()=>setUndo(null)}>×</button></div>}
 </section><aside className="builder-aside"><div className="army-card"><div className="card-title"><div><div className="eyebrow muted">СОСТАВ АРМИИ</div><h3><span className={`side-dot ${side}`}/>{colorName(side)}</h3></div><span className="number-mark">0{side==='white'?1:2}</span></div><div className="limit-line"><span>Лимит режима</span><div className="limit-switch">{[24,36,50].map(n=><button key={n} className={limit===n?'active':''} onClick={()=>setLimit(n)}>{n}</button>)}</div></div><div className="weight-block" data-tutorial-target="weight-meter"><div className="meter-title"><span>Вес армии</span><strong>{weight}<small> / {limit}</small></strong></div><div className="meter"><i style={{width:`${Math.min(100,weight/limit*100)}%`}}/></div></div><div className="meter-title"><span>Фигуры</span><strong>{units.length}<small> / 16</small></strong></div><div className="meter muted-meter"><i style={{width:`${Math.min(100,units.length/16*100)}%`}}/></div><div className="meter-note">Минимум 8 фигур, включая командира</div><div className={`validation ${errors.length?'invalid':''}`}>{errors.length?errors.map(e=><div key={e.code}>! {e.message}</div>):'✓ Армия готова к сражению'}</div></div>
 <div className="palette-head"><div><div className="eyebrow muted">ВАШ АРСЕНАЛ <span className="slash">/</span> {String(defs.length).padStart(2,'0')}</div><h2>Каталог фигур</h2></div><span className="palette-icon">✳</span></div><div className="filters"><select aria-label="Фильтр по типу" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Все типы</option><option value="active">Со способностью</option><option value="passive">Без способности</option>{defs.map(d=><option key={d.type} value={d.type}>{d.name}</option>)}</select><select aria-label="Фильтр по весу" value={weightFilter} onChange={e=>setWeightFilter(e.target.value)}><option value="all">Любой вес</option>{[0,1,2,3,4,5,8].map(n=><option key={n} value={n}>Вес {n}</option>)}</select><button type="button" className="codex-open-btn" data-testid="builder-codex-open" title={t('codex.subtitle')} onClick={()=>setCodexOpen(true)}><BookIcon size={14}/><span>{t('codex.title')}</span></button></div>
 <div className="palette">{defs.filter(d=>(filter==='all'||(filter==='active'?d.abilities.length>0:filter==='passive'?d.abilities.length===0:d.type===filter))&&(weightFilter==='all'||d.weight===Number(weightFilter))).map(d=><button key={d.type} data-tutorial-target={`piece-card-${d.type}`} data-tutorial={d.type} className={`unit-card ${picked===d.type&&!source?'chosen':''}`} onClick={()=>{setPicked(d.type);setSource(null)}} draggable onDragStart={e=>e.dataTransfer.setData('text/plain',`${d.type}|`)}><Glyph type={d.type} color={side} detail="board"/><span className="unit-copy"><strong>{d.name}</strong><small>{descriptions[d.type]}</small><span className="unit-meta">{d.abilities.length?d.abilities.map(a=>`${a.name} · ${a.cost} маны / КД ${a.cooldown}`).join(', '):'ПАССИВНАЯ ФИГУРА'}</span></span><span className="weight-badge">{d.weight}<small>ВЕС</small></span></button>)}</div></aside></div>
 <div className="bottom-bar"><div><span className="status-light"/> {allErrors.length?'Проверьте обе армии':'Обе армии готовы'} <small> · {allErrors.length?'Есть ошибки расстановки':'Всё готово к началу партии'}</small></div><button className="primary" disabled={allErrors.length>0} onClick={start}>В бой <span>↗</span></button></div>
 {codexOpen&&<CodexDialog onClose={()=>setCodexOpen(false)} onPick={codexReadOnly?undefined:(id)=>{const next=addUnitToArmy(units,id,side,limit);if(next){setArmy(side,next);setPicked(null);setSource(null);}}} getPickStatus={(id)=>getArmyPickStatus(units,id,side,limit)}/>}</main>
}
