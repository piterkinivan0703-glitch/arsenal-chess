import { defaultCatalog } from '@arsenal/catalog';
import type { ArmyUnit, Color } from '@arsenal/rules-engine';

export const files = 'abcdefgh';
export const squares = Array.from({length: 64}, (_, i) => `${files[i % 8]}${8 - Math.floor(i / 8)}`);
export const defs = defaultCatalog.pieces;
export const def = (type: string) => defs.find(p => p.type === type);
export const tags: Record<string,string> = {commander:'КОР',pawn:'ПЕШ',striker:'СТР',shieldbearer:'ЩИТ',knight:'КОН',archer:'ЛУК',priest:'ЖРЦ',iceMage:'ЛЁД',dragon:'ДРК',egg:'ЯЙЦ',manaCrystal:'МАН',queen:'ФЕР',bishop:'СЛН',rook:'ЛАД'};
export const descriptions: Record<string,string> = {commander:'Сердце армии. Берегите его любой ценой.',pawn:'Идёт вперёд, бьёт по диагонали. Превращается на краю доски.',striker:'Точный выстрел через одну клетку.',shieldbearer:'Начинает бой под защитой щита.',knight:'Прыгает через фигуры, как шахматный конь.',archer:'Поражает противника на расстоянии до трёх клеток.',priest:'Дарует щит союзнику поблизости.',iceMage:'Замораживает врага на один ход.',egg:'Три фазы: яйцо → дракончик → дракон.',dragon:'Дышит огнём по трём клеткам в выбранном направлении.',manaCrystal:'Приносит дополнительную ману в начале хода.',rook:'Ходит по вертикали и горизонтали на любое расстояние.',bishop:'Ходит по диагоналям на любое расстояние.',queen:'Ходит по вертикали, горизонтали и диагоналям на любое расстояние.'};
const presets: Record<string,string[]> = {
 'Классика':['commander','knight','archer','shieldbearer','striker','pawn','pawn','pawn','pawn','pawn','pawn','pawn'],
 'Орда':['commander','shieldbearer','striker','pawn','pawn','pawn','pawn','pawn','pawn','pawn','pawn','pawn','pawn','pawn','pawn','pawn'],
 'Магический совет':['commander','iceMage','priest','manaCrystal','archer','striker','pawn','pawn','pawn','pawn'],
 'Осадный поезд':['commander','dragon','shieldbearer','striker','manaCrystal','pawn','pawn','pawn','pawn','pawn'],
 // Яйцо дракона (task 30): 4 + дракон 8 = 12 из 24 — лёгкая колода «самиздат».
 'Яйцо дракона':['commander','egg','dragon','shieldbearer','striker','knight','pawn','pawn','pawn','pawn'],
};
export const presetNames = Object.keys(presets);
export function makePreset(name: string, color: Color): ArmyUnit[] {
 const types = presets[name] ?? presets['Классика']!;
 const positions = ['e','b','g','c','f','a','h','d'];
 return types.map((type,i) => ({type,square:`${positions[i%8]}${color === 'white' ? (i<8?1:2) : (i<8?8:7)}`}));
}
export function mirror(units: ArmyUnit[]): ArmyUnit[] {return units.map(u=>({...u,square:`${u.square[0]}${9-Number(u.square[1])}`}));}
export const colorName = (color: Color) => color === 'white' ? 'Игрок 1' : 'Игрок 2';
