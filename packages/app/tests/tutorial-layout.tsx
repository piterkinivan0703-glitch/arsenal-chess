import React from 'react';
import { createRoot } from 'react-dom/client';
import Tutorial from '../src/Tutorial';
import '../src/style.css';

createRoot(document.getElementById('root')!).render(<Tutorial onComplete={() => {}} onSkip={() => {}} startAt={4} />);
