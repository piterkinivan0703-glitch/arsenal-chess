import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { SHAPE_IDS, siteThemeVars } from '@arsenal/cosmetics';
import type { CaptureEffect as CaptureEffectType, CosmeticItem, FigurePalette, FigureSet, SiteTheme } from '@arsenal/cosmetics';
import Glyph from './Glyph';
import CaptureEffect from './CaptureEffect';
import { useI18n } from './i18n';

export type FigurePreviewData = { skin?: FigureSet; shapes?: string | null; palette?: FigurePalette | null };
type Props = { title: string; figures?: FigurePreviewData; theme?: SiteTheme; themeId?: string; effect?: CaptureEffectType; onClose: () => void };

function themePreviewStyle(theme: SiteTheme): CSSProperties {
  const hex = theme.accent.replace('#', '');
  const rgb = [0,2,4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = rgb.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const luminance = .2126 * linear[0]! + .7152 * linear[1]! + .0722 * linear[2]!;
  return {...siteThemeVars(theme), colorScheme: theme.mode, '--preview-accent-text': luminance > .179 ? '#000000' : '#ffffff'} as CSSProperties;
}

/** A read-only preview: no account, purchase, equip or game callbacks. */
export default function PreviewModal({title, figures, theme, themeId, effect, onClose}: Props) {
  const {t} = useI18n();
  const [play, setPlay] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.querySelector<HTMLButtonElement>('[data-testid="preview-close"]')?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); return; }
      if (event.key !== 'Tab') return;
      const nodes = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])') ?? [])];
      if (!nodes.length) { event.preventDefault(); dialog.current?.focus(); return; }
      const current = nodes.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && current <= 0) { event.preventDefault(); nodes[nodes.length-1]!.focus(); }
      else if (!event.shiftKey && (current === -1 || current === nodes.length-1)) { event.preventDefault(); nodes[0]!.focus(); }
    };
    document.addEventListener('keydown', handleKey, true);
    return () => { document.removeEventListener('keydown', handleKey, true); if (previous?.isConnected) previous.focus(); };
  }, []);
  return <div className="cosmetic-preview-overlay" role="presentation">
    <div ref={dialog} className="cosmetic-preview-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} data-testid="preview-modal">
      <header className="cosmetic-preview-header"><h2 id={titleId}>{title}</h2><button type="button" data-testid="preview-close" className="cosmetic-preview-close" aria-label={t('preview.close')} onClick={onClose}>×</button></header>
      {effect && <section className="preview-effect" aria-label={t('preview.effect')}>
        <h3>{t('preview.effect')}</h3>
        <div className="preview-effect-board game-board" data-testid="effect-preview-cell">
          <div className="square dark preview-effect-square">
            <span className={play ? 'preview-effect-piece captured' : 'preview-effect-piece'} key={`piece-${play}`}><Glyph type="knight" color="black" detail="board"/></span>
            {play > 0 && <CaptureEffect key={`effect-${play}`} effect={effect}/>}
          </div>
        </div>
        <button type="button" className="primary preview-effect-play" data-testid="effect-preview-play" onClick={() => setPlay(n => n + 1)}>{t('preview.playCapture')}</button>
      </section>}
      {figures && <section className="preview-figures" aria-label={t('preview.figures')}><h3>{t('preview.figures')}</h3><div className="preview-figure-grid">
        {SHAPE_IDS.map(id => <div className="preview-figure" key={id} data-testid="preview-figure" data-piece-id={id}>
          <div className="preview-glyph-pair"><Glyph type={id} color="white" skin={figures.skin} shapes={figures.shapes} palette={figures.palette} detail="full"/><Glyph type={id} color="black" skin={figures.skin} shapes={figures.shapes} palette={figures.palette} detail="full"/></div><span>{t(`piece.${id}`)}</span>
        </div>)}
      </div></section>}
      {theme && <section className="preview-theme-section" aria-label={t('preview.theme')}><h3>{t('preview.theme')}</h3><div className="preview-theme-sample" data-testid="preview-theme" data-preview-theme={themeId} style={themePreviewStyle(theme)}>
        <div className="preview-theme-top" data-testid="theme-mock-header"><b>✳ {t('preview.game')}</b><span className="preview-theme-nav"><span>{t('menu.hotseat')}</span><span>{t('menu.collection')}</span></span></div>
        <div className="preview-theme-content">
          <div className="preview-theme-intro" data-testid="theme-mock-text"><strong>{t('menu.headline1')}</strong><p>{t('menu.intro')}</p></div>
          <div className="preview-theme-panels">
            <div className="preview-theme-panel" data-testid="theme-mock-card"><b>{t('preview.turn')}</b><small>{t('preview.hint')}</small><span className="preview-theme-secondary">{t('preview.open')} ↗</span></div>
            <div className="preview-theme-panel" data-testid="theme-mock-card"><b>{t('preview.selected')}</b><small>{t('piece.knight')}</small><span className="preview-theme-secondary">{t('codex.title')} ↗</span></div>
            <div className="preview-theme-panel" data-testid="theme-mock-card"><b>{t('preview.move')}</b><small>{t('preview.hint')}</small><span className="preview-theme-button" data-testid="theme-mock-primary">{t('preview.confirm')}</span></div>
          </div>
        </div>
      </div></section>}
    </div>
  </div>;
}

export function figurePreviewFromItem(item: CosmeticItem): FigurePreviewData {
  return { skin: item.figures, shapes: item.shapes, palette: item.figurePalette };
}
