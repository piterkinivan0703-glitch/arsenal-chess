import { useId } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { FigurePalette, FigureSet, ShapeGeometry } from '@arsenal/cosmetics';
import { shapesFor } from '@arsenal/cosmetics';
import { tags } from './data';

const PIECE_IDS = [
  'pawn',
  'queen',
  'bishop',
  'rook',
  'knight',
  'shieldbearer',
  'commander',
  'striker',
  'archer',
  'priest',
  'iceMage',
  'dragon',
  'egg',
  'manaCrystal',
] as const;

type PieceId = (typeof PIECE_IDS)[number];
export type GlyphDetail = 'board' | 'full';

/**
 * SVG-глиф фигуры. `type`/`color` сохраняют прежний API, а `id`/`side` —
 * совместимые имена для мест, которым удобнее передавать идентификатор фигуры.
 */
export interface GlyphProps {
  type?: string;
  id?: string;
  color?: string;
  side?: string;
  size?: number;
  small?: boolean;
  skin?: FigureSet;
  /**
   * Палитра набора фигур (из экипированного скина). Передаётся CSS-переменными:
   * SVG-градиенты строятся на `currentColor`-совместимых `var(--glyph-*)`.
   */
  palette?: FigurePalette | null;
  /**
   * Набор форм (новые силуэты). Если задан — фигура рисуется геометрией
   * набора вместо классического силуэта; classic/neon его не используют.
   */
  shapes?: string | null;
  detail?: GlyphDetail;
  /** Фаза многофазной фигуры («Яйцо дракона»): 1 — яйцо, 2 — дракончик. */
  phase?: number;
  'aria-label'?: string;
}

const OUTLINE = '#101214';
const AMBER = {
  bodyStart: '#ffc46b',
  bodyEnd: '#e08a1f',
  gemStart: '#fff3c4',
  gemMiddle: '#ffd98a',
  gemEnd: '#e08a1f',
  glow: '#e08a1f',
};
const CYAN = {
  bodyStart: '#8ff4ff',
  bodyEnd: '#17b8cf',
  gemStart: '#ffffff',
  gemMiddle: '#d8fbff',
  gemEnd: '#35e0f2',
  glow: '#35e0f2',
};

const CORE_POSITIONS: Record<PieceId, { x: number; y: number; radius: number }> = {
  pawn: { x: 32, y: 41, radius: 4.2 },
  queen: { x: 32, y: 35, radius: 4.2 },
  bishop: { x: 32, y: 35, radius: 4 },
  rook: { x: 32, y: 36, radius: 4 },
  knight: { x: 31, y: 39, radius: 4.1 },
  shieldbearer: { x: 32, y: 31, radius: 4.2 },
  commander: { x: 32, y: 31, radius: 4.2 },
  striker: { x: 32, y: 32, radius: 4.6 },
  archer: { x: 32, y: 35, radius: 4 },
  priest: { x: 32, y: 34, radius: 3.8 },
  iceMage: { x: 32, y: 32, radius: 4.4 },
  dragon: { x: 32, y: 36, radius: 4.1 },
  egg: { x: 30, y: 42, radius: 3.4 },
  manaCrystal: { x: 32, y: 29, radius: 5 },
};

const ENGRAVINGS: Record<PieceId, string[]> = {
  pawn: ['M25 38 Q32 42 39 38', 'M27 46 H37'],
  queen: ['M24 39 Q32 43 40 39', 'M25 47 H39'],
  bishop: ['M25 38 Q32 41 39 38'],
  rook: ['M24 40 H40'],
  knight: ['M24 27 L29 24', 'M22 33 L28 30', 'M22 39 L28 36'],
  shieldbearer: ['M21 18 Q32 13 43 18', 'M21 42 Q32 48 43 42'],
  commander: ['M18 38 H46', 'M22 41 H42'],
  striker: ['M32 12 V20', 'M49 22 L43 27', 'M49 42 L43 37', 'M32 52 V44', 'M15 42 L21 37', 'M15 22 L21 27'],
  archer: ['M28 46 L20 51', 'M36 46 L44 51'],
  priest: ['M20 22 H25', 'M39 22 H44', 'M24 49 H40'],
  iceMage: ['M32 12 V18', 'M18 24 L23 27', 'M46 24 L41 27', 'M18 40 L23 37', 'M46 40 L41 37'],
  dragon: ['M22 31 L28 28', 'M23 37 L29 34', 'M30 43 L34 40'],
  egg: ['M24 30 Q32 26 40 30', 'M22 41 Q32 38 42 41'],
  manaCrystal: ['M17 14 L32 20 L47 14', 'M12 31 L32 20 L52 31', 'M32 20 V46'],
};

const RIVETS: Record<PieceId, Array<[number, number]>> = {
  pawn: [[21, 44], [43, 44]],
  queen: [[22, 44], [42, 44]],
  bishop: [[23, 44], [41, 44]],
  rook: [[22, 44], [42, 44]],
  knight: [[20, 42], [34, 47]],
  shieldbearer: [[19, 18], [45, 18], [17, 31], [47, 31], [23, 44], [41, 44]],
  commander: [[17, 39], [47, 39]],
  striker: [[32, 12], [47, 23], [47, 41], [32, 52], [17, 41], [17, 23]],
  archer: [[22, 49], [42, 49]],
  priest: [[20, 25], [44, 25], [22, 51], [42, 51]],
  iceMage: [[32, 10], [16, 22], [48, 22], [16, 42], [48, 42]],
  dragon: [[20, 44], [43, 42]],
  egg: [],
  manaCrystal: [[20, 17], [44, 17], [15, 31], [49, 31]],
};

const RIM_LINES: Record<PieceId, string[]> = {
  pawn: ['M22 19 C22 11 27 7 32 7'],
  queen: ['M14 18 L22 26 L32 11'],
  bishop: ['M23 27 C20 22 25 15 29 12'],
  rook: ['M15 19 V10 H21'],
  knight: ['M23 18 L29 21 L31 14 C33 12 36 11 39 12'],
  shieldbearer: ['M17 14 L32 7 L45 13', 'M17 15 V26'],
  commander: ['M18 26 C16 20 23 17 28 22'],
  striker: ['M32 8 L36 22', 'M12 20 L22 26'],
  archer: ['M32 7 L45 23 L38 22'],
  priest: ['M15 13 H30'],
  iceMage: ['M32 8 V19', 'M13 20 L23 26'],
  dragon: ['M18 25 L18 20 L25 23 L29 14 L34 20'],
  egg: ['M24 24 C24 14 40 14 40 24'],
  manaCrystal: ['M32 6 L45 14 L49 28'],
};

function isPieceId(value: string): value is PieceId {
  return (PIECE_IDS as readonly string[]).includes(value);
}

function PieceSilhouette({ piece, bodyFill, phase }: { piece: PieceId; bodyFill: string; phase: number }): ReactNode {
  const shape = (d: string, key?: string) => (
    <path
      key={key ?? d}
      d={d}
      fill={bodyFill}
      stroke={OUTLINE}
      strokeWidth="2.1"
      strokeLinejoin="round"
      strokeLinecap="round"
    />
  );

  switch (piece) {
    case 'bishop':
      return <g className="glyph-silhouette glyph-bishop">{shape('M12 51 L16 45 L21 42 L23 34 C17 30 18 22 23 16 Q27 11 32 7 Q37 11 41 16 C46 22 47 30 41 34 L43 42 L48 45 L52 51 Z')}<path d="M32 12 V25" fill="none" stroke={OUTLINE} strokeWidth="2" strokeLinecap="round"/></g>;
    case 'rook':
      return <g className="glyph-silhouette glyph-rook">{shape('M11 51 L14 44 L19 40 V26 L14 21 V9 H22 V16 H28 V9 H36 V16 H42 V9 H50 V21 L45 26 V40 L50 44 L53 51 Z')}</g>;
    case 'queen':
      return <g className="glyph-silhouette glyph-queen">{shape('M11 51 L15 44 L19 39 L12 16 L22 24 L32 9 L42 24 L52 16 L45 39 L49 44 L53 51 Z')}{[12,22,32,42,52].map((x,i)=><circle key={x} cx={x} cy={[16,24,9,24,16][i]} r="2.7" fill={bodyFill} stroke={OUTLINE} strokeWidth="1.5"/>)}<path d="M19 39 Q32 43 45 39" fill="none" stroke={OUTLINE} strokeWidth="2"/></g>;
    case 'pawn':
      return (
        <g className="glyph-silhouette glyph-pawn">
          {shape('M18 51 V45 C18 40 22 37 27 35 L27 32 C23 29 21 25 21 19 C21 11 26 6 32 6 C38 6 43 11 43 19 C43 25 41 29 37 32 L37 35 C42 37 46 40 46 45 V51 Z')}
          <path d="M24 21.5 Q32 24.5 40 21.5 L40 24 Q32 27 24 24 Z" fill={OUTLINE} />
          <path d="M30 9 L32 5 L34 9" fill={bodyFill} stroke={OUTLINE} strokeWidth="1.6" strokeLinejoin="round" />
        </g>
      );
    case 'knight':
      return <g className="glyph-silhouette glyph-knight">
        {shape('M17 46 C20 40 27 35 28 27 L22 30 L13 30 L8 27 L10 22 L17 17 L19 7 L23 11 L28 5 L31 12 C38 11 41 14 39 17 C45 16 47 20 44 23 C50 23 51 27 47 30 C52 31 51 35 47 37 C49 40 46 43 47 46 Z')}
        <circle cx="24" cy="18" r="1.25" fill={OUTLINE} />
        <circle cx="13" cy="24" r="0.75" fill={OUTLINE} />
        <path d="M10 27 Q15 28 19 27" fill="none" stroke={OUTLINE} strokeWidth="1" strokeLinecap="round" />
      </g>;
    case 'shieldbearer':
      return (
        <g className="glyph-silhouette glyph-shieldbearer">
          {shape('M32 5 L49 12 V27 C49 39 42 47 32 53 C22 47 15 39 15 27 V12 Z')}
          <circle cx="32" cy="31" r="9" fill={bodyFill} stroke={OUTLINE} strokeWidth="1.8" />
          <circle cx="32" cy="31" r="6.2" fill="none" stroke={OUTLINE} strokeWidth="1.1" opacity=".75" />
        </g>
      );
    case 'commander':
      return (
        <g className="glyph-silhouette glyph-commander">
          {shape('M13 51 L16 44 L20 40 L18 30 C13 24 17 18 24 18 C27 18 30 20 32 23 C34 20 37 18 40 18 C47 18 51 24 46 30 L44 40 L48 44 L51 51 Z')}
          <path d="M32 5 V19 M27 10 H37" fill="none" stroke={OUTLINE} strokeWidth="4.8" strokeLinecap="round" />
          <path d="M32 5 V19 M27 10 H37" fill="none" stroke={bodyFill} strokeWidth="2.6" strokeLinecap="round" />
          <path d="M20 40 Q32 44 44 40" fill="none" stroke={OUTLINE} strokeWidth="1.6" />
        </g>
      );
    case 'striker':
      return (
        <g className="glyph-silhouette glyph-striker">
          {shape('M32 6 L37.5 22.5 L54.5 19 L43 32 L54.5 45 L37.5 41.5 L32 58 L26.5 41.5 L9.5 45 L21 32 L9.5 19 L26.5 22.5 Z')}
        </g>
      );
    case 'archer':
      return (
        <g className="glyph-silhouette glyph-archer">
          {shape('M32 5 L49 25 L38 23 V46 H26 V23 L15 25 Z')}
          {shape('M26 42 C21 43 17 48 14 55 C20 54 25 52 29 48 Z', 'left-feather')}
          {shape('M38 42 C43 43 47 48 50 55 C44 54 39 52 35 48 Z', 'right-feather')}
          <path d="M27.5 45 L18 52 M36.5 45 L46 52" fill="none" stroke={OUTLINE} strokeWidth="1.2" strokeLinecap="round" />
        </g>
      );
    case 'priest':
      return (
        <g className="glyph-silhouette glyph-priest">
          <path
            d="M13 11 H51 L47 24 C45 31 40 35 35 37 V43 H43 V53 H21 V43 H29 V37 C23 35 19 31 17 24 Z M29 15 H35 V20 H40 V26 H35 V31 H29 V26 H24 V20 H29 Z"
            fill={bodyFill}
            fillRule="evenodd"
            stroke={OUTLINE}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <path d="M23 53 H41" fill="none" stroke={OUTLINE} strokeWidth="1.5" />
        </g>
      );
    case 'iceMage': {
      const arms = [
        'M32 7 V56',
        'M11 19 L53 45',
        'M53 19 L11 45',
        'M32 17 L26 11 M32 17 L38 11',
        'M32 46 L26 52 M32 46 L38 52',
        'M21 25 L13 24 M21 25 L19 17',
        'M43 39 L51 40 M43 39 L45 47',
        'M43 25 L51 24 M43 25 L45 17',
        'M21 39 L13 40 M21 39 L19 47',
      ];
      return (
        <g className="glyph-silhouette glyph-ice-mage" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <g stroke={OUTLINE} strokeWidth="6.5">
            {arms.map((d) => <path key={`outline-${d}`} d={d} />)}
          </g>
          <g stroke={bodyFill} strokeWidth="3.9">
            {arms.map((d) => <path key={`metal-${d}`} d={d} />)}
          </g>
        </g>
      );
    }
    case 'dragon':
      return (
        <g className="glyph-silhouette glyph-dragon">
          {shape('M13 44 L17 37 L12 32 L18 27 L16 19 L25 23 L29 13 L35 20 L43 16 L44 23 Q51 23 55 28 L61 31 L54 36 L49 36 L46 42 L39 44 L34 51 L27 46 L21 49 L17 45 Z')}
          <path d="M31 18 L34 24 M42 19 L40 24" fill="none" stroke={OUTLINE} strokeWidth="1.5" strokeLinecap="round" />
          <path d="M47 39 Q53 40 58 37" fill="none" stroke={OUTLINE} strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="45" cy="28" r="2.4" fill={OUTLINE} />
          <circle cx="45.4" cy="27.7" r=".8" fill="#fff2c4" />
          <circle cx="55" cy="31" r="1" fill={OUTLINE} />
        </g>
      );
    case 'egg':
      // Фаза 2 — вылупившийся дракончик: уменьшенный дракон в скорлупе.
      if (phase >= 2) {
        // Дракончик: хвост, тело, крыло, шея и голова с рожками.
        return (
          <g className="glyph-silhouette glyph-egg-hatchling">
            {/* Хвост уходит влево-вниз за телом. */}
            {shape('M24 44 L12 47 L6 52 L14 51 L20 50 L26 47 Z', 'tail')}
            {/* Тело — узкий овал с наклоном. */}
            {shape('M23 38 C24 32 33 30 38 34 C42 37 43 44 41 48 C39 52 33 53 28 51 C23 49 22 44 23 38 Z', 'body')}
            {/* Крыло-парус над спиной. */}
            {shape('M27 33 L21 24 L28 27 L30 19 L36 26 L43 23 L41 32 Z', 'wing')}
            {/* Шея и голова с мордой вправо. */}
            {shape('M36 36 L37 29 L42 24 L49 26 L50 31 L45 33 L43 37 Z', 'head')}
            <path d="M42 24 L39 18 M47 25 L51 19" fill="none" stroke={OUTLINE} strokeWidth="1.9" strokeLinecap="round" />
            <circle cx="45.4" cy="29.4" r="1.5" fill={OUTLINE} />
            <circle cx="45.8" cy="29" r=".55" fill="#fff2c4" />
            {/* Лапы. */}
            <path d="M26 50 L25 54 M37 50 L38 54" fill="none" stroke={OUTLINE} strokeWidth="2" strokeLinecap="round" />
          </g>
        );
      }
      return (
        <g className="glyph-silhouette glyph-egg">
          {/* Фаза 1: яйцо в скорлупе с трещинами. */}
          {shape('M32 7 C21 7 14 20 14 31 C14 45 21 53 32 53 C43 53 50 45 50 31 C50 20 43 7 32 7 Z')}
          <path d="M24 26 L29 31 L25 36 L31 41" fill="none" stroke={OUTLINE} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M40 22 L36 27 L41 31" fill="none" stroke={OUTLINE} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" opacity=".8" />
          <ellipse cx="27" cy="20" rx="3.4" ry="5" fill="#fff4d3" opacity=".3" transform="rotate(-18 27 20)" />
        </g>
      );
    case 'manaCrystal':
      return (
        <g className="glyph-silhouette glyph-mana-crystal">
          {shape('M32 4 L47 13 L53 31 L32 48 L11 31 L17 13 Z')}
          <path d="M32 4 L32 47 M17 13 L32 20 L47 13 M11 31 L32 20 L53 31 M32 20 L32 47" fill="none" stroke={OUTLINE} strokeWidth="1.25" strokeLinejoin="round" opacity=".8" />
          <path d="M32 5 L46 14 L32 20 Z" fill="#fff4d3" opacity=".28" />
          <path d="M12 31 L32 20 V47 Z" fill={OUTLINE} opacity=".12" />
        </g>
      );
  }
}

function RimLight({ piece }: { piece: PieceId }) {
  return (
    <g className="glyph-rim" fill="none" stroke="#fff4d4" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" opacity=".78" pointerEvents="none">
      {RIM_LINES[piece].map((d) => <path key={d} d={d} />)}
    </g>
  );
}

function Pedestal({ heavy, bodyFill, glow, glowFilterId }: { heavy: boolean; bodyFill: string; glow: string; glowFilterId: string }) {
  return (
    <g className={`glyph-platform ${heavy ? 'glyph-platform-heavy' : ''}`} aria-hidden="true">
      <ellipse cx="32" cy="59" rx={heavy ? 22 : 18} ry="3.1" fill={glow} opacity=".36" filter={`url(#${glowFilterId})`} />
      {heavy ? (
        <g>
          <path d="M13 46 H51 L47 51 H17 Z" fill={bodyFill} stroke={OUTLINE} strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M17 51 H47 L51 58 H13 Z" fill={bodyFill} stroke={OUTLINE} strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M16 53 H48 M14 57 H50" fill="none" stroke="#fff0c5" strokeWidth=".9" opacity=".7" />
          <path d="M20 58 V60 M44 58 V60" fill="none" stroke={OUTLINE} strokeWidth="1.2" />
        </g>
      ) : (
        <g>
          <ellipse cx="32" cy="56" rx="16.5" ry="3.3" fill={bodyFill} stroke={OUTLINE} strokeWidth="1.8" />
          <path d="M19 55.4 Q32 52.8 45 55.4" fill="none" stroke="#fff0c5" strokeWidth=".9" opacity=".78" />
        </g>
      )}
    </g>
  );
}

function Engraving({ piece }: { piece: PieceId }) {
  return (
    <g className="glyph-engraving" data-glyph-detail="engraving" fill="none" stroke="#101214" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round" opacity=".72" pointerEvents="none">
      {ENGRAVINGS[piece].map((d) => <path key={d} d={d} />)}
    </g>
  );
}

function Rivets({ piece }: { piece: PieceId }) {
  return (
    <g className="glyph-rivets" data-glyph-detail="rivets" pointerEvents="none">
      {RIVETS[piece].map(([cx, cy]) => (
        <g key={`${cx}-${cy}`}>
          <circle cx={cx} cy={cy} r="1.45" fill="#fff0c8" stroke={OUTLINE} strokeWidth=".85" />
          <circle cx={cx - 0.25} cy={cy - 0.25} r=".45" fill="#fff" opacity=".8" />
        </g>
      ))}
    </g>
  );
}

function GemCore({ x, y, radius, gradientId, glowFilterId }: { x: number; y: number; radius: number; gradientId: string; glowFilterId: string }) {
  const half = radius;
  const quarter = radius * 0.72;
  const corePath = `M ${x} ${y - half} L ${x + quarter} ${y} L ${x} ${y + half} L ${x - quarter} ${y} Z`;
  return (
    <g className="glyph-core" data-glyph-core="crystal" pointerEvents="none">
      <circle cx={x} cy={y} r={radius * 1.55} fill={`url(#${gradientId})`} opacity=".42" filter={`url(#${glowFilterId})`} />
      <path d={corePath} fill={`url(#${gradientId})`} stroke={OUTLINE} strokeWidth="1.1" strokeLinejoin="round" />
      <path d={`M ${x} ${y - half + 1} L ${x + quarter * 0.45} ${y - 0.3} L ${x} ${y + 0.7} Z`} fill="#fff" opacity=".55" />
    </g>
  );
}

/**
 * Новые силуэты наборов (fantasy/robots/…): тело заливается металлом набора,
 * детали — тёмной обводкой, акценты светятся. Рисуется вместо классического
 * силуэта; пьедестал, градиенты и ядро остаются общими.
 */
function ShapeSilhouette({
  geometry,
  bodyFill,
  accent,
}: {
  geometry: ShapeGeometry;
  bodyFill: string;
  accent: string;
}): ReactNode {
  return (
    <g className="glyph-shapes" data-glyph-shapes="true">
      <path
        d={geometry.body}
        fill={bodyFill}
        stroke={OUTLINE}
        strokeWidth="2.1"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {(geometry.dark ?? []).map((d, i) => (
        <path key={`dark-${i}`} d={d} fill={OUTLINE} opacity=".78" stroke="none" />
      ))}
      {(geometry.detail ?? []).map((d, i) => (
        <path
          key={`detail-${i}`}
          d={d}
          fill="none"
          stroke={OUTLINE}
          strokeWidth="1.2"
          strokeLinejoin="round"
          strokeLinecap="round"
          opacity=".8"
        />
      ))}
      {(geometry.glow ?? []).map((d, i) => (
        <path
          key={`glow-${i}`}
          d={d}
          fill={accent}
          stroke="none"
          className="glyph-shape-glow"
          opacity=".92"
        />
      ))}
    </g>
  );
}

/**
 * Векторные глифы с неизменными ID фигур. На доске гравировка и заклёпки
 * включаются при размере 40 px и больше; в полном режиме — всегда.
 */
export default function Glyph({
  type,
  id,
  color,
  side,
  size,
  small = false,
  skin = 'classic',
  palette = null,
  shapes = null,
  detail = 'board',
  phase = 1,
  'aria-label': ariaLabel,
}: GlyphProps) {
  const reactId = useId();
  const uniquePrefix = `glyph-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const bodyGradientId = `${uniquePrefix}-metal`;
  const coreGradientId = `${uniquePrefix}-core`;
  const baseGlowFilterId = `${uniquePrefix}-base-glow`;
  const coreGlowFilterId = `${uniquePrefix}-core-glow`;

  const requestedId = type ?? id ?? 'pawn';
  const piece: PieceId = isPieceId(requestedId) ? requestedId : 'pawn';
  const sideValue = side ?? color ?? 'white';
  const isCyan = sideValue === 'black' || sideValue === 'cyan';
  const faction = isCyan ? 'cyan' : 'amber';
  const basePalette = isCyan ? CYAN : AMBER;
  // Палитра набора фигур: цвета из скина, иначе стандартный металл армии.
  const shades = palette ? (isCyan ? palette.cyan : palette.amber) : null;
  const colors = shades ?? basePalette;
  const skinned = shades !== null;
  const bodyFill = `url(#${bodyGradientId})`;
  const logicalSize = size ?? (small ? 24 : 48);
  const showDetails = detail === 'full' || logicalSize >= 40;
  // Новые наборы: собственные силуэты вместо классических.
  const shapeSet = shapesFor(shapes ?? skin);
  const geometry = shapeSet && piece !== 'queen' && piece !== 'bishop' && piece !== 'rook' ? shapeSet[piece] : null;
  const core = CORE_POSITIONS[piece];
  const glyphStyle: CSSProperties | undefined = size === undefined
    ? undefined
    : { width: `${Math.max(0, size)}px`, height: `${Math.max(0, size)}px` };
  const accessibleLabel = ariaLabel;
  const displayTag = tags[requestedId] ?? tags[piece] ?? requestedId.slice(0, 3);

  return (
    <span
      className={`glyph ${isCyan ? 'black faction-cyan' : 'white faction-amber'} ${small ? 'glyph-small' : ''} skin-${skin}`.trim()}
      style={glyphStyle}
      role={accessibleLabel ? 'img' : undefined}
      aria-label={accessibleLabel}
      data-piece={requestedId}
      data-side={sideValue}
      data-faction={faction}
      data-detail={detail}
      data-size={logicalSize}
      data-phase={phase}
      data-skin={skin}
      data-shapes={geometry ? (shapes ?? skin) : undefined}
      data-skinned={skinned ? 'true' : 'false'}
      data-has-detail={showDetails ? 'true' : 'false'}
    >
      <svg className="glyph-art" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={bodyGradientId} data-gradient="body" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={colors.bodyStart} />
            <stop offset="100%" stopColor={colors.bodyEnd} />
          </linearGradient>
          <radialGradient id={coreGradientId} data-gradient="core" cx="35%" cy="28%" r="78%">
            <stop offset="0%" stopColor={colors.gemStart} />
            <stop offset="52%" stopColor={colors.gemMiddle} />
            <stop offset="100%" stopColor={colors.gemEnd} />
          </radialGradient>
          <filter id={baseGlowFilterId} x="-70%" y="-180%" width="240%" height="460%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="2.2" />
          </filter>
          <filter id={coreGlowFilterId} x="-120%" y="-120%" width="340%" height="340%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="1.7" result="softGlow" />
            <feMerge>
              <feMergeNode in="softGlow" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <Pedestal
          heavy={piece === 'commander' || piece === 'dragon' || piece === 'manaCrystal' || (piece === 'knight' && !geometry)}
          bodyFill={bodyFill}
          glow={colors.glow}
          glowFilterId={baseGlowFilterId}
        />
        {geometry ? (
          <ShapeSilhouette geometry={geometry} bodyFill={bodyFill} accent={colors.gemMiddle} />
        ) : (
          <>
            <PieceSilhouette piece={piece} bodyFill={bodyFill} phase={phase} />
            {piece !== 'knight' && <RimLight piece={piece} />}
            {showDetails && piece !== 'knight' && <Engraving piece={piece} />}
            {showDetails && piece !== 'knight' && <Rivets piece={piece} />}
          </>
        )}
        {(piece !== 'knight' || geometry) && <GemCore
          x={core.x}
          y={core.y}
          radius={core.radius}
          gradientId={coreGradientId}
          glowFilterId={coreGlowFilterId}
        />}
      </svg>
      <b aria-hidden="true">{displayTag}</b>
    </span>
  );
}
