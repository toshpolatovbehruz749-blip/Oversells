import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PALETTE } from '../editor/symbols';
import { uiText } from '../i18n/letters';

interface Props {
  /** Puts the symbol in (a formula is opened around it when the cursor is in text). */
  onInsert(tex: string): void;
  onTable(): void;
  onClose(): void;
}

/** «Σ Belgilar»: a bar over the editor with symbol groups; a click puts the LaTeX in. */
export function SymbolPalette({ onInsert, onTable, onClose }: Props) {
  const { t } = useTranslation();
  const [group, setGroup] = useState(() => localStorage.getItem('oversells.paletteGroup') ?? 'basic');
  const current = PALETTE.find((g) => g.id === group) ?? PALETTE[0]!;
  return (
    <div className="symbol-palette" data-testid="symbol-palette">
      <div className="symbol-tabs" role="tablist">
        {PALETTE.map((g) => (
          <button
            key={g.id}
            role="tab"
            aria-selected={g.id === current.id}
            className={g.id === current.id ? 'active' : ''}
            onClick={() => {
              setGroup(g.id);
              localStorage.setItem('oversells.paletteGroup', g.id);
            }}
          >
            {t(`palette.${g.id}`)}
          </button>
        ))}
        <button className="symbol-table" onClick={onTable} data-testid="palette-table" title={t('table.hint')}>
          ▦ {t('table.button')}
        </button>
        <button className="symbol-close" onClick={onClose} aria-label={t('share.close')} title={t('share.close')}>
          ✕
        </button>
      </div>
      <div className="symbol-grid" role="tabpanel">
        {current.symbols.map((sym) => (
          <button
            key={sym.tex}
            className="symbol"
            title={`${uiText(sym.name)} — ${sym.tex.replace(/#\{([^}]*)\}/g, '$1')}`}
            // Keep the editor's cursor and selection.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onInsert(sym.tex)}
            data-testid="palette-symbol"
          >
            {sym.show}
          </button>
        ))}
      </div>
    </div>
  );
}
