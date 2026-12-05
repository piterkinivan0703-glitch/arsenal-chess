/**
 * Аналитика (этап 6): минимальный stub без внешних зависимостей.
 *
 * События только логируются в консоль — в проде сюда подключается выбранный
 * провайдер (Firebase/Amplitude/PostHog) одной функцией `trackEvent`.
 * Никаких персональных данных: только имя события и необязательные числа/строки.
 */

export type AnalyticsEvent =
  | 'game_start'
  | 'game_end'
  | 'cast_used'
  | 'tutorial_step'
  | 'purchase'
  | 'reconnect';

export type AnalyticsProps = Record<string, string | number | boolean | null | undefined>;

const PREFIX = '[analytics]';

/** Отправить событие. В этой версии — console.info, безопасно вызывать где угодно. */
export function trackEvent(name: AnalyticsEvent, props: AnalyticsProps = {}): void {
  // console доступен и в SSR-тестах, и в WebView; ошибки логирования не должны ломать игру.
  try {
    console.info(PREFIX, name, props);
  } catch {
    /* ignore */
  }
}
