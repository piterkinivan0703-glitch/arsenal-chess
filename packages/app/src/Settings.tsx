/** Настройки: звук, титул игрока и повторное прохождение обучения. */

type Props = {
  mute: boolean;
  title: string;
  toggleMute: () => void;
  onBack: () => void;
  onReplayTutorial: () => void;
};

export default function Settings({ mute, title, toggleMute, onBack, onReplayTutorial }: Props) {
  return (
    <main className="settings-page page">
      <div className="game-heading">
        <div>
          <div className="eyebrow">НАСТРОЙКИ</div>
          <h1>
            Всё <em>под рукой.</em>
          </h1>
        </div>
        <button className="text-button" onClick={onBack}>
          ← В меню
        </button>
      </div>

      <div className="settings-list">
        <div className="settings-row">
          <div>
            <strong>Звук</strong>
            <small>Эффекты ходов, кастов и шаха</small>
          </div>
          <label className="pass-toggle settings-toggle">
            <span>{mute ? "Выключен" : "Включён"}</span>
            <input type="checkbox" checked={!mute} onChange={toggleMute} />
            <i />
          </label>
        </div>

        <div className="settings-row">
          <div>
            <strong>Обучение</strong>
            <small>8 шагов на реальном движке: мат, мана, КД, конструктор</small>
          </div>
          <button className="primary settings-action" onClick={onReplayTutorial}>
            Пройти обучение заново
          </button>
        </div>

        <div className="settings-row">
          <div>
            <strong>Титул</strong>
            <small>Награда за пройденное обучение и партии</small>
          </div>
          <b className="settings-title">{title}</b>
        </div>
      </div>
    </main>
  );
}
