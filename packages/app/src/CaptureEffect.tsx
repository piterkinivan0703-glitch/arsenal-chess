import type { CaptureEffect as CaptureEffectType } from '@arsenal/cosmetics';

/** The same capture artwork is used by the board and the collection preview. */
export default function CaptureEffect({effect}: {effect: CaptureEffectType}) {
  if (effect === 'flash') return <span className="fx-flash" aria-hidden="true"/>;
  if (effect === 'wave') return <span className="fx-wave" aria-hidden="true"/>;
  if (effect === 'particles') return <span className="particles" data-testid="capture-particles" aria-hidden="true">
    {Array.from({length: 6}, (_, i) => <i key={i}>✦</i>)}
  </span>;
  if (effect === 'lightning') return <span className="fx-element fx-lightning" data-testid="capture-lightning" aria-hidden="true"><svg viewBox="0 0 48 64" focusable="false"><path fill="#FFD700" stroke="#fff3a0" strokeWidth="1.5" strokeLinejoin="round" d="M27 2 5 36h16l-3 26 25-39H27z"/></svg></span>;
  return <span className={`fx-element fx-${effect}`} aria-hidden="true"/>;
}
