import React, {useReducer} from 'react';
import {createRoot} from 'react-dom/client';
import {createTestState} from '@arsenal/rules-engine';
import Game from '../src/Game';
import Glyph from '../src/Glyph';
import Encyclopedia from '../src/Encyclopedia';
import Tutorial from '../src/Tutorial';
import {appReducer, initialAppState} from '../src/App';
import {setLanguage} from '../src/i18n';
import '../src/style.css';
setLanguage('ru');
const mode=new URLSearchParams(location.search).get('mode');
const game=createTestState([{id:'wc',type:'commander',color:'white',square:'h1'},{id:'wp',type:'pawn',color:'white',square:'d7'},{id:'knight',type:'knight',color:'white',square:'b1'},{id:'bc',type:'commander',color:'black',square:'h8'}]);
function GameFixture(){
 const [s,dispatch]=useReducer(appReducer,{...initialAppState,mode:'bot' as const,screen:'game' as const,game,pending:[],selected:null,move:null,handoff:false});
 const noop=()=>{};
 return <Game game={s.game!} previous={s.previous} lastEvents={s.events} pending={s.pending} move={s.move} selected={s.selected} targeting={s.targeting} captures={0} castCount={0} handoff={false} passEnabled={false} select={value=>dispatch({type:'select',value})} setTargeting={value=>dispatch({type:'target',value})} addCast={value=>dispatch({type:'cast',value})} removeCast={index=>dispatch({type:'remove',index})} chooseMove={value=>dispatch({type:'move',value})} playMove={value=>{dispatch({type:'move',value});dispatch({type:'commit'})}} clear={noop} commit={()=>dispatch({type:'commit'})} continueTurn={noop} togglePass={noop} exit={noop} rematch={noop}/>;
}
const screen=mode==='art' ? <main style={{padding:40,minHeight:'100vh',background:'#181b19'}}><h1>Классические фигуры</h1><div style={{display:'flex',gap:20,flexWrap:'wrap'}}>{['commander','knight','queen'].map(type=><div key={type} style={{textAlign:'center'}}><strong>{type}</strong><div><Glyph type={type} color="white" size={180} detail="full"/><Glyph type={type} color="black" size={180} detail="full"/></div></div>)}</div></main> : mode==='game' ? <GameFixture/> : mode==='builder' ? <Tutorial onComplete={()=>{}} onSkip={()=>{}} startAt={4}/> : <Encyclopedia onClose={()=>{}}/>;
createRoot(document.getElementById('root')!).render(screen);
