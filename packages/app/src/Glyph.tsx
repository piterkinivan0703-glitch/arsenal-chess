import type { FigureSet } from '@arsenal/cosmetics';
import { tags } from './data';

const paths: Record<string,string> = {
 commander:'M12 3 16 8 21 5 20 16 16 20 8 20 4 16 3 5 8 8Z',
 pawn:'M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM8 12h8l3 8H5Z',
 striker:'M4 4 13 7 19 4 16 11 20 20 12 17 4 20 8 11Z',
 shieldbearer:'M12 2 21 6v6c0 5-4 8-9 10-5-2-9-5-9-10V6Z',
 knight:'M5 20V10L10 4l7-1 3 7-4 1-2 4 5 5Z',
 archer:'M4 3q15 3 15 9T4 21l5-9Z',
 priest:'M12 2 18 9 16 13 20 20H4l4-7-2-4Z',
 iceMage:'M12 2 15 8 21 6 18 12 22 16 15 16 12 22 9 16 2 16 6 12 3 6 9 8Z',
 dragon:'M3 3 10 7 12 3 15 7 21 3 18 13 21 19 15 17 12 22 9 17 3 19 6 13Z',
 manaCrystal:'M12 2 20 9 16 19 12 22 8 19 4 9Z',
 queen:'M4 5 8 10 12 3 16 10 20 5 19 19H5Z'
};

/**
 * Глиф фигуры. `skin` — косметический набор (этап 6): classic — заливка,
 * neon — контурное свечение. Внешний вид не влияет на правила.
 */
export default function Glyph({type, color, small=false, skin='classic'}:{type:string;color?:string;small?:boolean;skin?:FigureSet}) {
  return (
    <span className={`glyph ${color ?? ''} ${small?'glyph-small':''} skin-${skin}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[type] ?? paths.pawn} /></svg>
      <b>{tags[type] ?? type.slice(0,3)}</b>
    </span>
  );
}
