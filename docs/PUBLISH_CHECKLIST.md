# Чек-лист публикации «Арсенала» (iOS + Android, v1.0)

Обновлено: 5 декабря 2026 · Бандл: `com.arsenal.chess` · Версия: 1.0 (build 1)
Платформы: iOS 15+ (iPhone/iPad), Android 7.0+ (minSdk 24, targetSdk 36)

---

## 0. Аккаунты разработчика и юридическая рамка

- [ ] **Apple Developer Program** — $99/год. Если владельцу меньше 18 лет,
      аккаунт оформляет родитель/опекун и указывает себя как legal owner.
      В App Store Connect продавцом будет это лицо.
- [ ] **Google Play Console** — $25 единоразово. Для несовершеннолетнего
      аккаунт также оформляет родитель/опекун; нужен платёжный профиль.
- [ ] Пройти верификацию личности (Apple ID + документы; Google Identity).
- [ ] Заполнить налоговые и банковские данные (даже для бесплатного приложения
      с нулевым доходом — иначе выплаты/публикация могут блокироваться).
- [ ] Подписать соглашения: Paid Applications (Apple), Developer Distribution
      Agreement (Google).
- [ ] Подготовить публичные URL:
      - Политика конфиденциальности: `https://arsenal.app/privacy`
      - Условия использования: `https://arsenal.app/terms`
      - Удаление аккаунта: `https://arsenal.app/privacy#delete` (и в приложении:
        «Настройки» → «Удалить аккаунт»)
      - Поддержка: `https://arsenal.app/support`, `support@arsenal.app`
- [ ] Проверить, что SPA-хостинг отдаёт `index.html` на `/privacy` и `/terms`
      (rewrite/fallback), иначе прямые ссылки дадут 404.

## 1. Ключи подписи и сертификаты

### Android

- [ ] Создать upload keystore **один раз** и сохранить в менеджере секретов:
      ```bash
      keytool -genkeypair -v -keystore arsenal-upload.jks \
        -alias arsenal -keyalg RSA -keysize 2048 -validity 10000
      ```
- [ ] Не коммитить `.jks`/`.keystore` и пароли в Git (они уже в `.gitignore`
      Android-шаблона, но проверьте `git status`).
- [ ] Включить **Play App Signing** (Google хранит app signing key, вы —
      upload key).
- [ ] Настроить `android/keystore.properties` локально (не в Git):
      ```properties
      storeFile=../../arsenal-upload.jks
      storePassword=...
      keyAlias=arsenal
      keyPassword=...
      ```
      и подключить в `android/app/build.gradle` для `release`.
- [ ] Собрать `.aab` (App Bundle), не APK:
      ```bash
      cd packages/app
      npm run build:mobile
      cd android && ./gradlew bundleRelease
      # packages/app/android/app/build/outputs/bundle/release/app-release.aab
      ```

### iOS

- [ ] Bundle ID `com.arsenal.chess` зарегистрировать в Apple Developer →
      Identifiers.
- [ ] В Xcode: Team = ваша команда, Signing = Automatically manage signing.
- [ ] Создать App Store Connect запись (New App), SKU `arsenal-chess-1`.
- [ ] Проверить `MARKETING_VERSION = 1.0`, `CURRENT_PROJECT_VERSION = 1`.
- [ ] Собрать Archive: Product → Archive → Distribute App → App Store Connect.
- [ ] Загрузить сборку в TestFlight, пройти внутреннее тестирование.
- [ ] Ответить на Export Compliance: только стандартный HTTPS/WSS →
      `ITSAppUsesNonExemptEncryption = NO`.

## 2. Иконки и графика

- [ ] Мастер-иконка **1024×1024** без альфы (App Store) — сгенерирована из
      `packages/app/assets/icon.svg`:
      `packages/app/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`
- [ ] Android adaptive icon: foreground/background в
      `packages/app/android/app/src/main/res/mipmap-*` (уже сгенерировано).
- [ ] Google Play: иконка **512×512** PNG (экспорт из 1024×1024) и
      **feature graphic 1024×500**.
- [ ] Splash: графит + янтарный глиф, fade-out 300 мс (уже в конфиге Capacitor).
- [ ] Перегенерировать ассеты после изменения логотипа:
      ```bash
      npm run assets:generate -w @arsenal/app
      ```

## 3. Скриншоты (обязательные размеры)

### App Store

- [ ] **iPhone 6.5"** — 1242×2688 или 1284×2778, 3–10 шт.
      Минимум: меню, конструктор, партия, рейтинг, коллекция, обучение.
- [ ] **iPhone 5.5"** — 1242×2208, 3–10 шт. (те же экраны).
- [ ] **iPad 12.9"** — 2048×2732, 3–10 шт. (проект поддерживает iPad:
      `TARGETED_DEVICE_FAMILY = "1,2"`). Если iPad не нужен — переключить на
      `1` **до** отправки и убрать требование.
- [ ] Без альфа-канала, без скруглений и рамок устройства (Apple отклоняет
      «сырые» скриншоты с прозрачностью).

### Google Play

- [ ] Телефон: минимум 2, лучше 6 скриншотов 1080×1920 (9:16).
- [ ] 7" планшет: 1200×1920 (если заявляете поддержку планшетов).
- [ ] 10" планшет: 1600×2560 (если заявляете поддержку планшетов).
- [ ] Feature graphic 1024×500.
- [ ] Иконка 512×512.
- [ ] Короткое описание ≤ 80 символов, полное ≤ 4000.
      Готовые тексты: `docs/STORE_DESCRIPTION.md`.

## 4. Сборка и тесты перед загрузкой

```bash
# из корня репозитория
npm ci
npm run typecheck          # tsc -b, strict
npm test                   # 491+ тест (включая косметику и удаление аккаунта)
npm run build              # tsc -b + vite build (dist)
npm run mobile:sync        # build + npx cap sync (android/ios)
```

- [ ] `npm run typecheck` — 0 ошибок.
- [ ] `npm test` — все тесты зелёные.
- [ ] `npm run build` — `packages/app/dist` собран.
- [ ] `npx cap sync` — плагины Haptics/StatusBar/SplashScreen скопированы в
      Android и iOS.
- [ ] Проверить веб-версию: `npm run dev` — Capacitor не ломает браузер.
- [ ] Проверить на реальном iPhone с вырезом: safe-area, статус-бар, splash.
- [ ] Проверить на Android: статус-бар, кнопка «назад», вибрация при взятии/
      шахе/мате.
- [ ] Проверить офлайн-режим (бот, хотсит) и онлайн (комната по коду).
- [ ] Проверить покупку косметики, экипировку и применение в партии.
- [ ] Проверить удаление аккаунта: модалка → сервер удаляет User → приложение
      перезагружается с чистым профилем.

## 5. Метаданные сторов

- [ ] Название ≤ 30 символов: «Арсенал: шахматы-конструктор».
- [ ] Подзаголовок (Apple) ≤ 30: «Конструктор армий и тактик».
- [ ] Ключевые слова ≤ 100 символов (RU/EN) — см. `docs/STORE_DESCRIPTION.md`.
- [ ] Возрастной рейтинг:
      - Apple: **9+** (mild fantasy violence + online interactions).
      - Google: анкета IARC → **Everyone 10+ / 9+**.
- [ ] Категория: Games → Strategy / Игры → Стратегии.
- [ ] Встроенные покупки: **нет**. Реклама: **нет**.
- [ ] Privacy Policy URL заполнен в обоих кабинетах.
- [ ] Google Play → Data safety: player ID + game stats, encrypted in transit,
      deletion available; no ads/no third-party analytics SDK.
- [ ] Apple → App Privacy: «Data Not Linked to You» для идентификатора игрока и
      статистики; трекинга нет (App Tracking Transparency не нужен).
- [ ] iOS Export Compliance: стандартное шифрование HTTPS/WSS.
- [ ] Copyright: `© 2026 Arsenal Chess`.
- [ ] Поддержка: email и URL отвечают.

## 6. Ревью-заметки для модераторов

- [ ] Аккаунт не обязателен: игра доступна без регистрации/логина.
- [ ] Тестовый сценарий:
      1. «Игра с ботом» → «Новичок» → сделать ход.
      2. «Коллекция» → купить «Графит» за 50 золота → экипировать → начать
         партию (доска меняет цвет).
      3. «Настройки» → «Политика конфиденциальности» / «Условия» открываются.
      4. «Настройки» → «Удалить аккаунт» → подтвердить.
- [ ] Пояснить: косметика — только за золото за партии; реальных платежей нет,
      pay-to-win отсутствует.
- [ ] Указать, что свободного чата нет: только комнаты по коду и никнеймы.

## 7. Публикация и после релиза

- [ ] Google Play: Internal testing → Closed testing (12+ тестеров, 14 дней
      для новых личных аккаунтов) → Production staged rollout 10% → 100%.
- [ ] App Store: TestFlight internal → external (если нужно) → Submit for Review
      → Released manually/automatically.
- [ ] Включить Crashlytics/аналитику позже (сейчас `analytics.ts` — заглушка в
      console; при подключении Firebase обновить Data safety/App Privacy).
- [ ] После релиза: проверить ссылки политики, удаление аккаунта, миграции
      Prisma (`npm run prisma:deploy -w @arsenal/server`), бэкап БД.
- [ ] Мониторить отзывы и краши первые 7 дней.

---

## Быстрые команды

```bash
# веб-разработка
npm run dev

# полная проверка
npm run typecheck && npm test && npm run build

# Android Studio (после сборки и sync)
npm run mobile:android

# Xcode (macOS, после сборки и sync)
npm run mobile:ios

# только синхронизация
npm run mobile:sync

# перегенерация иконок и splash
npm run assets:generate
```
