import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tableCode, type Borders, type TableCode, type TableKind } from '../editor/table-code';

interface Props {
  onInsert(code: TableCode): void;
  onClose(): void;
}

const KINDS: TableKind[] = ['table', 'pmatrix', 'bmatrix', 'vmatrix', 'cases'];
const MAX = 12;

const resize = (cells: string[][], rows: number, cols: number) =>
  Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => cells[r]?.[c] ?? ''));

/** The table / matrix wizard: choose the size, fill the cells, see the code, put it in. */
export function TableDialog({ onInsert, onClose }: Props) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<TableKind>('table');
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [cells, setCells] = useState<string[][]>(() => resize([], 3, 3));
  const [borders, setBorders] = useState<Borders>('all');
  const [align, setAlign] = useState<'l' | 'c' | 'r'>('c');
  const [caption, setCaption] = useState('');
  const shownCols = kind === 'cases' ? 2 : cols;
  const grid = resize(cells, rows, shownCols);
  const code = useMemo(
    () => {
      // An empty matrix cell takes its name (a₁₂), as in the placeholder.
      const filled = kind.endsWith('matrix') ? grid.map((row, r) => row.map((c, k) => c.trim() || `a_{${r + 1}${k + 1}}`)) : grid;
      return tableCode({ kind, cells: filled, borders, align, caption: kind === 'table' ? caption : undefined });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kind, JSON.stringify(grid), borders, align, caption],
  );

  const setSize = (r: number, c: number) => {
    const nr = Math.min(MAX, Math.max(1, r || 1));
    const nc = Math.min(MAX, Math.max(1, c || 1));
    setRows(nr);
    setCols(nc);
    setCells((old) => resize(old, nr, nc));
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal table-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        data-testid="table-dialog"
      >
        <h2 id="table-title">▦ {t('table.title')}</h2>
        <div className="table-options">
          <label>
            {t('table.kind')}
            <select value={kind} onChange={(e) => setKind(e.target.value as TableKind)} data-testid="table-kind">
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`table.kinds.${k}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('table.rows')}
            <input type="number" min={1} max={MAX} value={rows} onChange={(e) => setSize(Number(e.target.value), cols)} data-testid="table-rows" />
          </label>
          {kind !== 'cases' && (
            <label>
              {t('table.cols')}
              <input type="number" min={1} max={MAX} value={cols} onChange={(e) => setSize(rows, Number(e.target.value))} data-testid="table-cols" />
            </label>
          )}
          {kind === 'table' && (
            <>
              <label>
                {t('table.borders')}
                <select value={borders} onChange={(e) => setBorders(e.target.value as Borders)}>
                  {(['all', 'header', 'none'] as const).map((b) => (
                    <option key={b} value={b}>
                      {t(`table.bordersKinds.${b}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('table.align')}
                <select value={align} onChange={(e) => setAlign(e.target.value as 'l' | 'c' | 'r')}>
                  {(['l', 'c', 'r'] as const).map((a) => (
                    <option key={a} value={a}>
                      {t(`table.aligns.${a}`)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
        <div className="table-grid" style={{ gridTemplateColumns: `repeat(${shownCols}, minmax(60px, 1fr))` }}>
          {grid.map((row, r) =>
            row.map((cell, c) => (
              <input
                key={`${r}:${c}`}
                value={cell}
                placeholder={kind === 'table' ? '' : kind === 'cases' ? (c === 0 ? 'x+y=5' : '') : `a_{${r + 1}${c + 1}}`}
                onChange={(e) =>
                  setCells((old) => {
                    const next = resize(old, rows, Math.max(cols, shownCols));
                    next[r]![c] = e.target.value;
                    return next;
                  })
                }
                aria-label={t('table.cell', { row: r + 1, col: c + 1 })}
                data-testid="table-cell"
              />
            )),
          )}
        </div>
        {kind === 'table' && (
          <label className="table-caption">
            {t('table.caption')}
            <input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder={t('table.captionPlaceholder')} />
          </label>
        )}
        <pre className="table-code" data-testid="table-code">{code.code}</pre>
        <div className="modal-actions">
          <button onClick={onClose}>{t('share.close')}</button>
          <button className="primary" onClick={() => onInsert(code)} data-testid="table-insert">
            {t('ai.insert')}
          </button>
        </div>
      </div>
    </div>
  );
}
