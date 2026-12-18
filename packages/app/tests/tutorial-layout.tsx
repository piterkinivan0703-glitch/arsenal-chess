import React from 'react';
import { createRoot } from 'react-dom/client';
import Tutorial from '../src/Tutorial';
import '../src/style.css';

const requested = Number(new URLSearchParams(location.search).get('step') ?? 4);
const step = Number.isInteger(requested) && requested >= 0 && requested < 6 ? requested : 4;
createRoot(document.getElementById('root')!).render(<Tutorial onComplete={() => {}} onSkip={() => {}} startAt={step} />);
