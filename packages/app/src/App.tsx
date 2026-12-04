import { useReducer } from 'react';
import type { Armies, ArmyUnit, Color } from '@arsenal/rules-engine';
import Builder from './Builder';
import { makePreset } from './data';
type State={armies:Armies;limit:number;side:Color};
type Action={type:'side';value:Color}|{type:'limit';value:number}|{type:'army';color:Color;value:ArmyUnit[]};
const initial:State={armies:{white:makePreset('Классика','white'),black:makePreset('Классика','black')},limit:24,side:'white'};
function reducer(s:State,a:Action):State {switch(a.type){case 'side':return {...s,side:a.value};case 'limit':return {...s,limit:a.value};case 'army':return {...s,armies:{...s.armies,[a.color]:a.value}};}}
export default function App(){const [s,dispatch]=useReducer(reducer,initial);return <><header className="header"><div className="brand"><span>✳</span> АРСЕНАЛ <small> / CHESS REIMAGINED</small></div><div className="header-right">ЛОКАЛЬНАЯ ПАРТИЯ <span className="online-dot"/> <button>◖♪</button></div></header><Builder {...s} setSide={value=>dispatch({type:'side',value})} setLimit={value=>dispatch({type:'limit',value})} setArmy={(color,value)=>dispatch({type:'army',color,value})} start={()=>{}}/></>}
