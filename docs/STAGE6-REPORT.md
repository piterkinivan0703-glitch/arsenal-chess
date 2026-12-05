# Этап 6 «Арсенал» (v0.5) — итоговый отчёт

Дата: 5 декабря 2026 · Ветка: `arena/5b76aef7-arsenal-chess`
Пакеты: `@arsenal/app` (Vite + React), `@arsenal/server`, новый `@arsenal/cosmetics`.

## Что сделано

| Часть | Результат | Коммит |
| --- | --- | --- |
| 1. Capacitor | iOS/Android-обёртка, иконки и splash из одного SVG, safe-area, haptics, status bar | `Этап 6.1` |
| 2. Магазин | Косметика без pay-to-win, серверный каталог и владение, экран «Коллекция» | `Этап 6.2` |
| 3. Публикация | `/privacy`, `/terms`, удаление аккаунта, описания и чек-лист сторов | `Этап 6.3` |
| 4. Полировка | RU/EN, контраст и aria, ленивые экраны, analytics-stub | `Этап 6.4` |

## Новые файлы

```text
packages/cosmetics/
  package.json
  tsconfig.json
  src/types.ts          типы предметов, скинов и аккаунта
  src/catalog.ts        11 предметов (50–300 золота)
  src/account.ts        золото, покупка, экипировка, ежедневный бонус
  src/index.ts
  src/cosmetics.test.ts 20 тестов

packages/app/
  capacitor.config.ts
  assets/icon.svg
  assets/  android/  ios/        сгенерированные платформы и ресурсы
  src/Collection.tsx            экран «Коллекция»
  src/cosmeticsStore.ts         локальное хранение косметики
  src/Legal.tsx                 /privacy и /terms (RU/EN)
  src/i18n.ts                   словарь RU/EN, i18next, useI18n
  src/i18n.test.ts              10 тестов локализации и аналитики
  src/analytics.ts              trackEvent(name, props)
  src/stage6.test.ts            8 SSR дым-тестов этапа 6

packages/server/
  src/cosmeticsService.ts
  src/cosmetics.test.ts         8 тестов
  prisma/schema.prisma          CosmeticItem, UserCosmetic
  prisma/migrations/20261205000000_stage6_cosmetics/

docs/
  STORE_DESCRIPTION.md          тексты для App Store и Google Play
  PUBLISH_CHECKLIST.md          подписи, скриншоты, аккаунты, ревью
  STAGE6-REPORT.md              этот файл
```

## 4. Локализация и доступность

- `initI18n()` вызывается в `main.tsx` до первого рендера; язык — сохранённый выбор →
  `navigator.language` (`en*` → EN, иначе RU) → RU.
- Переключатель **RU / EN** — в «Настройках», сохраняется в `localStorage`
  (`arsenal.lang`), обновляет `<html lang>`.
- Переведены: меню, партия (доска, панели, модалки, статусы), настройки,
  коллекция, профиль, лидерборд, онлайн-статусы и правовые страницы.
  Конструктор армии, туториал и лобби комнат пока остаются на русском —
  их тексты добавляются в тот же словарь следующим шагом.
- Контраст текста приведён к WCAG AA (≥ 4.5:1) на `#101213` и `#1b1e1c`:
  приглушённый текст `#6f746c`/`#7d837a`/`#7c8279` заменён на `#949a90`
  (6.52 / 5.83), красный `#e05349` → `#e86a5f` (5.96 / 5.33).
  Остались только декоративные крупные элементы (`#5e4d33` — 80px знак,
  `#3b4039` — номер раздела) и тёмный текст на янтарной кнопке.
- Добавлены `:focus-visible` (янтарная обводка 2px), `prefers-reduced-motion`,
  `role="status"`/`aria-live` у загрузки, `aria-label` у иконочных кнопок.

## Аналитика

`packages/app/src/analytics.ts` — stub без внешних зависимостей:
`trackEvent(name, props)` пишет `[analytics] name {…}` в консоль.

| Событие | Где |
| --- | --- |
| `game_start` | App, старт партии (бот/хотсит/онлайн) |
| `game_end` | App, переход `ongoing` → финал |
| `cast_used` | App, добавление каста в сборку хода |
| `tutorial_step` | Tutorial, смена шага |
| `purchase` | App, успешная покупка косметики |
| `reconnect` | network, попытка и успех переподключения |

## Производительность

`Profile`, `Leaderboard` и `ReplayViewer` грузятся через `React.lazy` +
`Suspense`; доска, движок и партия остаются в основном бандле.

Продакшн-сборка (vite):

```text
index-B5Gcb9b-.js      354.96 kB │ gzip 117.07 kB
Leaderboard-*.js         4.00 kB │ gzip   1.42 kB
Profile-*.js             7.29 kB │ gzip   2.58 kB
ReplayViewer-*.js        5.58 kB │ gzip   2.64 kB
style.css               46.46 kB │ gzip  11.14 kB
bot.worker-*.js         24.41 kB
```

## Проверки

```bash
npm run typecheck   # 0 ошибок (TS strict, project references)
npm test            # 509 тестов, 36 файлов — зелёные
npm run build       # Vite production build — OK
```

## Сборка мобильных приложений

```bash
npm install                    # один раз, из корня
npm run mobile:android         # build → cap sync → открыть Android Studio
npm run mobile:ios             # build → cap sync → открыть Xcode
```

Отдельные шаги:

```bash
npm run build
npx cap sync
npx cap open android   # или ios
```

- Android: `minSdk 24`, `targetSdk 36`, `applicationId com.arsenal.chess`,
  версия 1.0 (versionCode 1). Релиз: `./gradlew bundleRelease` → `.aab`.
- iOS: deployment target 15.0, iPhone + iPad, `MARKETING_VERSION 1.0`,
  `CURRENT_PROJECT_VERSION 1`; архив в Xcode → App Store Connect.
- Полный список ключей, скриншотов и полей магазинов — `docs/PUBLISH_CHECKLIST.md`.
- Тексты листинга, ключевые слова, возрастной рейтинг 9+ и Data safety —
  `docs/STORE_DESCRIPTION.md`.

## Какие скриншоты сделать

| # | Экран | Что показать |
| --- | --- | --- |
| 1 | Меню (RU) | заголовок, рейтинг/лига, золото, шесть режимов |
| 2 | Меню (EN) | тот же экран после переключателя языка |
| 3 | Партия | доска с экипированным скином, панели «Текущий ход» и «Сборка хода» |
| 4 | Коллекция | вкладка «Доски», карточки с ценой в золоте и «Экипировано» |
| 5 | Настройки | переключатель RU/EN, правовые ссылки, «Удалить аккаунт» |
| 6 | Профиль/лидерборд | график рейтинга и таблица сезона |

Размеры: iPhone 6.5" (1284×2778) и 5.5" (1242×2208), iPad 12.9" (2048×2732),
Android телефон ≥ 1080×1920; иконка 1024×1024 (App Store) / 512×512 (Play),
feature graphic 1024×500.

## Ограничения и следующий шаг

- Конструктор армии, обучение и лобби комнат ещё не переведены (см. выше).
- Prisma-миграция для косметики написана вручную: sandbox не может скачать
  schema-engine. На CI/dev с доступом к Prisma выполните `prisma validate`
  и `prisma migrate deploy`.
- Иконки/splash сгенерированы `@capacitor/assets`; перед публикацией стоит
  проверить их на реальных устройствах (safe-area на iPhone с вырезом).
