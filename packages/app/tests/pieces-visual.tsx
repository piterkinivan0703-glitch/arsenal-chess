import React from 'react';
import { createRoot } from 'react-dom/client';
import Encyclopedia from '../src/Encyclopedia';
import Glyph from '../src/Glyph';
import Tutorial from '../src/Tutorial';
import { setLanguage } from '../src/i18n';
import '../src/style.css';

setLanguage(new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'ru');
const mode=new URLSearchParams(location.search).get('mode');
const App=mode==='art' ? <main style={{padding:40,background:'#181b19',minHeight:'100vh'}}>
  <h1>Классические фигуры</h1>
  <div style={{display:'flex',flexWrap:'wrap',gap:24}}>{['rook','bishop','queen','commander','knight'].map(type =>
    <div key={type} style={{textAlign:'center',padding:20,background:'#292d28',borderRadius:12}}>
      <strong>{type}</strong><div style={{display:'flex'}}><Glyph type={type} color="white" size={150} detail="full"/><Glyph type={type} color="black" size={150} detail="full"/></div>
    </div>)}</div>
</main> : mode==='builder' ? <Tutorial onComplete={()=>{}} onSkip={()=>{}} startAt={4}/> : <Encyclopedia onClose={()=>{}}/>;
createRoot(document.getElementById('root')!).render(App);
