// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestState, previewCasts } from '@arsenal/rules-engine';
import type { Cast } from '@arsenal/rules-engine';
import OnlineGame from './OnlineGame';
import type { ServerMessage } from './network';
import { setLanguage } from './i18n';

let root: Root | null = null;
let host: HTMLElement;
type Listener = (message: ServerMessage) => void;
const game = createTestState([
  { id: 'wc', type: 'commander', color: 'white', square: 'a1' },
  { id: 'archer', type: 'archer', color: 'white', square: 'd4' },
  { id: 'pawn', type: 'pawn', color: 'white', square: 'b2' },
  { id: 'enemy', type: 'pawn', color: 'black', square: 'c5' },
  { id: 'bc', type: 'commander', color: 'black', square: 'h8' },
], { turn: 'white', mana: { white: 5, black: 0 } });
const players = {
  white: { name: 'Алиса', color: 'white', connected: true, bot: false, lastSeq: 0 },
  black: { name: 'Боб', color: 'black', connected: true, bot: false, lastSeq: 0 },
};
const meta = { roomId: 'room', code: '123456', token: 'tok', color: 'white' as const, players, timeControl: { baseSec: 600, incSec: 0 }, limit: 24, mode: 'casual' as const };
const shot: Cast = { pieceId: 'archer', abilityId: 'shot', target: 'c5' };

function mount() {
  let listener: Listener = () => undefined;
  const client = {
    getStatus: () => 'open', onStatus: () => () => undefined,
    onMessage: (fn: Listener) => { listener = fn; return () => undefined; },
    requestState: vi.fn(), sendMove: vi.fn(), sendAbility: vi.fn(), cancelAbility: vi.fn(),
    syncMoveSeq: vi.fn(), connect: vi.fn(), detach: vi.fn(),
  };
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  act(() => root!.render(createElement(OnlineGame, { client: client as never, meta: meta as never, onExit: () => undefined, onToast: () => undefined })));
  const snapshot = (casts: Cast[]) => act(() => listener({ type: 'state_snapshot', roomId: 'room', seq: 1, phase: 'playing', state: game, events: [], clock: { white: 600000, black: 600000 }, pending: { white: casts, black: [] }, players } as unknown as ServerMessage));
  snapshot([]);
  const emit=(message:ServerMessage)=>act(()=>listener(message));
  return { client, snapshot, emit };
}
const square = (sq: string) => host.querySelector<HTMLButtonElement>(`[data-square="${sq}"]`)!;
const click = (element: HTMLElement) => act(() => element.click());
const panel = () => host.querySelector('.pending-panel')!;
const confirm = () => host.querySelector<HTMLButtonElement>('.confirm')!;

beforeEach(() => {
  localStorage.setItem("confirmMoveEnabled", "true"); (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true; setLanguage('ru'); });
afterEach(() => {
  localStorage.removeItem("confirmMoveEnabled"); if (root) act(() => root!.unmount()); host?.remove(); root = null; (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false; });

describe('онлайн: смена фигуры и отмена серверного черновика', () => {
  it('отменяет подтверждённый сервером pending-каст и не теряет новый ход на ответе', () => {
    const { client, snapshot } = mount();
    snapshot([shot]);
    click(square('d4')); // тот же автор каста — не сбрасывает
    expect(client.cancelAbility).not.toHaveBeenCalled();
    click(square('b2'));
    expect(client.cancelAbility).toHaveBeenCalledTimes(1);
    expect(client.cancelAbility).toHaveBeenCalledWith(0);
    expect(panel().textContent).not.toContain('Выстрел');
    click(square('b3'));
    expect(confirm().disabled).toBe(false);
    snapshot([]); // ответ ability_cancel не должен стирать новый ход
    expect(panel().textContent).toContain('B3');
    expect(confirm().disabled).toBe(false);
    click(confirm());
    expect(client.sendMove).toHaveBeenCalledWith('b2', 'b3');
  });

  it('отменяет несколько элементов с конца и сохраняет ход до последнего ответа', () => {
    const { client, snapshot } = mount();
    snapshot([shot, shot]);
    click(square('d4')); click(square('b2'));
    expect(client.cancelAbility.mock.calls).toEqual([[1], [0]]);
    click(square('b3'));
    snapshot([shot]);
    expect(panel().textContent).not.toContain('Выстрел');
    expect(panel().textContent).toContain('B3');
    snapshot([]);
    expect(panel().textContent).toContain('B3');
    expect(confirm().disabled).toBe(false);
  });

  it('отменяет ещё не подтверждённый сервером каст и игнорирует промежуточный снимок', () => {
    const { client, snapshot } = mount();
    click(square('d4')); click(host.querySelector<HTMLButtonElement>('.ability-button')!); click(square('c5'));
    expect(client.sendAbility).toHaveBeenCalledTimes(1);
    click(square('b2'));
    expect(client.cancelAbility).toHaveBeenCalledWith(0);
    click(square('b3'));
    snapshot([shot]);
    expect(panel().textContent).not.toContain('Выстрел');
    expect(panel().textContent).toContain('B3');
    snapshot([]);
    expect(confirm().disabled).toBe(false);
    expect(panel().textContent).toContain('B3');
  });
});


it('без кнопки сразу отправляет выбранный ход на сервер', () => {
  localStorage.removeItem('confirmMoveEnabled');
  const {client}=mount();
  expect(host.querySelector('.confirm')).toBeNull();
  click(square('b2')); click(square('b3'));
  expect(client.sendMove).toHaveBeenCalledOnce();
  expect(client.sendMove).toHaveBeenCalledWith('b2','b3');
});


it('получает действие соперника до хода, затем откат, и сразу перерисовывает доску', () => {
  const {emit}=mount();
  const before=createTestState([{id:'wc',type:'commander',color:'white',square:'a1'}, {id:'victim',type:'pawn',color:'white',square:'d3'}, {id:'archer',type:'archer',color:'black',square:'d5'}, {id:'bc',type:'commander',color:'black',square:'h8'}],{turn:'black',mana:{white:0,black:10}});
  emit({type:'state_snapshot',roomId:'room',seq:1,phase:'playing',state:before,events:[],clock:{white:1,black:1},pending:{white:[],black:[]},players} as unknown as ServerMessage);
  const preview=previewCasts(before,[{pieceId:'archer',abilityId:'shot',target:'d3'}]);
  expect('state' in preview).toBe(true);if(!('state' in preview))return;
  expect(square('d3').querySelector('[data-piece="pawn"]')).not.toBeNull();
  emit({type:'action_update',action:'useAbility',color:'black',previous:before,state:preview.state,events:preview.events});
  expect(square('d3').querySelector('[data-piece="pawn"]')).toBeNull();
  expect(host.querySelector('.ability-fx-shot')).not.toBeNull();
  emit({type:'action_update',action:'cancelAbility',color:'black',previous:preview.state,state:before,events:[]});
  expect(square('d3').querySelector('[data-piece="pawn"]')).not.toBeNull();
});
