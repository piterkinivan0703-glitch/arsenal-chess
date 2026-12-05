import { useI18n } from './i18n';

/**
 * Правовые страницы для сторов: /privacy и /terms (этап 6).
 *
 * Текст намеренно короткий и честный:
 * - email нужен только для аккаунта (на этом этапе аккаунт анонимный);
 * - игровая статистика используется для рейтинга и истории партий;
 * - данные не продаются и не передаются третьим лицам;
 * - косметика — только за игровое золото, без реальных денег;
 * - аккаунт можно удалить в настройках.
 */

export type LegalKind = 'privacy' | 'terms';

type Section = { title: string; paragraphs: string[] };

const PRIVACY_RU: Section[] = [
  {
    title: 'Какие данные мы собираем',
    paragraphs: [
      'Email — только если вы создаёте аккаунт. На этом этапе аккаунт может быть анонимным: игра создаёт локальный идентификатор игрока.',
      'Игровая статистика: партии, результат, рейтинг Glicko-2, лига, история ходов (реплеи), золото и купленная косметика.',
      'Технические данные соединения: время запросов и идентификатор WebSocket-сессии — чтобы переподключать вас к партии после обрыва связи.',
    ],
  },
  {
    title: 'Зачем мы это собираем',
    paragraphs: [
      'Чтобы работали аккаунт, рейтинг, лидерборд, реплеи, восстановление партии после обрыва и косметическая коллекция.',
      'Мы не используем данные для рекламы и не строим рекламные профили.',
    ],
  },
  {
    title: 'Кому передаются данные',
    paragraphs: [
      'Мы не продаём и не передаём ваши данные третьим лицам.',
      'Данные хранятся на нашем сервере и в базе данных Postgres. Доступ есть только у команды проекта.',
      'По требованию закона мы можем раскрыть данные уполномоченным органам — в минимальном необходимом объёме.',
    ],
  },
  {
    title: 'Хранение и удаление',
    paragraphs: [
      'Данные хранятся, пока существует аккаунт. Вы можете удалить аккаунт в любой момент: «Настройки» → «Удалить аккаунт».',
      'Удаление необратимо: вместе с аккаунтом удаляются рейтинг, история партий и косметика. Локальные данные на устройстве также очищаются.',
    ],
  },
  {
    title: 'Дети',
    paragraphs: [
      'Игра предназначена для игроков 9+. Мы не собираем данные детей сверх минимально необходимых для игры.',
      'Если вы родитель и хотите удалить аккаунт ребёнка, используйте настройки на устройстве или напишите нам.',
    ],
  },
  {
    title: 'Контакты',
    paragraphs: [
      'По вопросам конфиденциальности: privacy@arsenal.app',
      'Дата последнего обновления: 5 декабря 2026 года.',
    ],
  },
];

const TERMS_RU: Section[] = [
  {
    title: 'Игра бесплатная',
    paragraphs: [
      '«Арсенал» — бесплатная игра. Все игровые режимы доступны без покупок.',
      'Косметика приобретается только за игровое золото, которое начисляется за партии и ежедневный вход. Реальных денег, подписок и лутбоксов нет.',
    ],
  },
  {
    title: 'Никакого pay-to-win',
    paragraphs: [
      'Фигуры, способности и параметры не продаются. Косметические предметы меняют только внешний вид: цвет доски, глифы фигур, эффект взятия и эмодзи.',
      'Покупка косметики не влияет на баланс, ману, урон, матчмейкинг или рейтинг.',
    ],
  },
  {
    title: 'Аккаунт и честная игра',
    paragraphs: [
      'Вы отвечаете за сохранность доступа к устройству и аккаунту. Не передавайте аккаунт третьим лицам.',
      'Запрещены читы, автоматизация игры, накрутка рейтинга и оскорбительные ники. Нарушения могут привести к блокировке.',
      'Аккаунт можно удалить в настройках — это необратимо.',
    ],
  },
  {
    title: 'Рейтинг и сезоны',
    paragraphs: [
      'Рейтинг считается по Glicko-2. Первые 10 партий — калибровка. Сезон длится около двух месяцев; в конце сезона рейтинг мягко сбрасывается, а лига фиксируется как награда.',
      'Сервер — источник истины: результат партии и рейтинг определяет он, а не клиент.',
    ],
  },
  {
    title: 'Контакты',
    paragraphs: ['Поддержка: support@arsenal.app', 'Дата последнего обновления: 5 декабря 2026 года.'],
  },
];

const PRIVACY_EN: Section[] = [
  {
    title: 'What we collect',
    paragraphs: [
      'Email — only if you create an account. In this version the account can be anonymous: the game generates a local player ID.',
      'Game statistics: games, results, Glicko-2 rating, league, move history (replays), gold and purchased cosmetics.',
      'Connection metadata: request timing and the WebSocket session ID — so we can reconnect you to a game after a network drop.',
    ],
  },
  {
    title: 'Why we collect it',
    paragraphs: [
      'To run your account, rating, leaderboard, replays, reconnect and the cosmetic collection.',
      'We never use your data for advertising and never build ad profiles.',
    ],
  },
  {
    title: 'Who receives data',
    paragraphs: [
      'We do not sell or share your data with third parties.',
      'Data is stored on our server and in a Postgres database. Only the project team has access.',
      'We may disclose data to authorities when required by law, limited to the minimum necessary.',
    ],
  },
  {
    title: 'Retention and deletion',
    paragraphs: [
      'Data is kept while the account exists. You can delete your account at any time: Settings → Delete account.',
      'Deletion is permanent: rating, game history and cosmetics are removed together with the account. Local data on the device is cleared too.',
    ],
  },
  {
    title: 'Children',
    paragraphs: [
      'The game is intended for players aged 9+. We do not collect children’s data beyond what is minimally necessary to play.',
      'If you are a parent and want to delete a child’s account, use the in-app settings or contact us.',
    ],
  },
  {
    title: 'Contact',
    paragraphs: [
      'Privacy questions: privacy@arsenal.app',
      'Last updated: 5 December 2026.',
    ],
  },
];

const TERMS_EN: Section[] = [
  {
    title: 'The game is free',
    paragraphs: [
      'Arsenal is free to play. All game modes are available without purchases.',
      'Cosmetics are bought only with in-game gold earned by playing and daily login. There is no real money, no subscriptions and no loot boxes.',
    ],
  },
  {
    title: 'No pay-to-win',
    paragraphs: [
      'Pieces, abilities and stats are never sold. Cosmetics change appearance only: board colours, piece glyphs, capture effect and emoji.',
      'Buying cosmetics never affects balance, mana, damage, matchmaking or rating.',
    ],
  },
  {
    title: 'Account and fair play',
    paragraphs: [
      'You are responsible for access to your device and account. Do not share your account with third parties.',
      'Cheats, automation, rating manipulation and offensive nicknames are prohibited. Violations may lead to a ban.',
      'You can delete your account in Settings — this is permanent.',
    ],
  },
  {
    title: 'Rating and seasons',
    paragraphs: [
      'Rating uses Glicko-2. The first 10 games are calibration. A season lasts about two months; at the end the rating is softly reset and your league is recorded as a reward.',
      'The server is the source of truth: it decides the game result and rating, not the client.',
    ],
  },
  {
    title: 'Contact',
    paragraphs: ['Support: support@arsenal.app', 'Last updated: 5 December 2026.'],
  },
];

export default function Legal({ kind, onBack }: { kind: LegalKind; onBack: () => void }) {
  const { t, lang } = useI18n();
  const isPrivacy = kind === 'privacy';
  const sections = isPrivacy
    ? lang === 'en'
      ? PRIVACY_EN
      : PRIVACY_RU
    : lang === 'en'
      ? TERMS_EN
      : TERMS_RU;
  return (
    <main className="legal-page page">
      <div className="game-heading">
        <div>
          <div className="eyebrow">
            {isPrivacy ? t('legal.privacyEyebrow') : t('legal.termsEyebrow')}
          </div>
          <h1>
            {isPrivacy ? t('legal.privacyTitle1') : t('legal.termsTitle1')}{' '}
            <em>{isPrivacy ? t('legal.privacyTitle2') : t('legal.termsTitle2')}</em>
          </h1>
        </div>
        <button className="text-button" onClick={onBack} aria-label={t('legal.back')}>
          {t('legal.back')}
        </button>
      </div>

      <article className="legal-card">
        <p className="legal-lead">
          {isPrivacy ? t('legal.privacyLead') : t('legal.termsLead')}
        </p>
        {sections.map((section) => (
          <section key={section.title} className="legal-section">
            <h2>{section.title}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </section>
        ))}
      </article>
    </main>
  );
}
