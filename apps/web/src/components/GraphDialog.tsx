import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { graphCode, parseData, type GraphKind, type GraphSpec } from '../editor/graph-code';

interface Props {
  onInsert(code: string, kind: GraphKind): void;
  onClose(): void;
}

const KINDS: GraphKind[] = ['function', 'bar', 'line', 'pie'];
const SAMPLE: Record<Exclude<GraphKind, 'function'>, string> = {
  bar: '5-A; 28\n5-B; 31\n5-D; 25',
  line: '2022; 64\n2023; 71\n2024; 78\n2025; 83',
  pie: 'Aʼlo; 8\nYaxshi; 14\nQoniqarli; 6',
};

/** The graph wizard: a function graph or a chart of a small table, as pgfplots code. */
export function GraphDialog({ onInsert, onClose }: Props) {
  const { t } = useTranslation();
  const [spec, setSpec] = useState<GraphSpec>({
    kind: 'function',
    functions: 'x^2 - 2x - 3',
    xmin: -4,
    xmax: 6,
    ymin: '',
    ymax: '',
    grid: true,
    data: SAMPLE.bar,
    xlabel: 'x',
    ylabel: 'y',
    title: '',
  });
  const set = (patch: Partial<GraphSpec>) => setSpec((s) => ({ ...s, ...patch }));
  const code = useMemo(() => graphCode(spec), [spec]);
  const parsed = spec.kind === 'function' ? null : parseData(spec.data);
  const empty = spec.kind === 'function' ? !spec.functions.trim() || !(spec.xmax > spec.xmin) : parsed!.rows.length === 0;

  const changeKind = (kind: GraphKind) => {
    if (kind === spec.kind) return;
    const fromFunction = spec.kind === 'function';
    set({
      kind,
      ...(kind !== 'function' ? { data: SAMPLE[kind] } : {}),
      ...(kind === 'function' ? { xlabel: 'x', ylabel: 'y' } : fromFunction ? { xlabel: '', ylabel: '' } : {}),
    });
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal graph-dialog" role="dialog" aria-modal="true" aria-label={t('graph.title')} onMouseDown={(e) => e.stopPropagation()} data-testid="graph-dialog">
        <h2>{t('graph.title')}</h2>
        <div className="graph-kinds" role="tablist">
          {KINDS.map((k) => (
            <button key={k} role="tab" aria-selected={spec.kind === k} className={`small${spec.kind === k ? ' active' : ''}`} onClick={() => changeKind(k)} data-testid={`graph-kind-${k}`}>
              {t(`graph.kind.${k}`)}
            </button>
          ))}
        </div>

        {spec.kind === 'function' ? (
          <>
            <label className="graph-field">
              {t('graph.functions')}
              <textarea rows={3} value={spec.functions} onChange={(e) => set({ functions: e.target.value })} spellCheck={false} data-testid="graph-functions" />
              <span className="muted small-note">{t('graph.functionsHint')}</span>
            </label>
            <div className="graph-row">
              <label>
                x min <input type="number" value={spec.xmin} onChange={(e) => set({ xmin: Number(e.target.value) })} />
              </label>
              <label>
                x max <input type="number" value={spec.xmax} onChange={(e) => set({ xmax: Number(e.target.value) })} />
              </label>
              <label>
                y min <input value={spec.ymin} placeholder={t('graph.auto')} onChange={(e) => set({ ymin: e.target.value })} />
              </label>
              <label>
                y max <input value={spec.ymax} placeholder={t('graph.auto')} onChange={(e) => set({ ymax: e.target.value })} />
              </label>
            </div>
          </>
        ) : (
          <label className="graph-field">
            {t('graph.data')}
            <textarea rows={6} value={spec.data} onChange={(e) => set({ data: e.target.value })} spellCheck={false} data-testid="graph-data" />
            <span className="muted small-note">
              {t(spec.kind === 'line' ? 'graph.dataHintLine' : 'graph.dataHint')}
              {parsed!.bad.length > 0 && <strong> {t('graph.badRows', { lines: parsed!.bad.join(', ') })}</strong>}
            </span>
          </label>
        )}

        <div className="graph-row">
          <label>
            {t('graph.titleField')} <input value={spec.title} onChange={(e) => set({ title: e.target.value })} />
          </label>
          {spec.kind !== 'pie' && (
            <>
              <label>
                {t('graph.xlabel')} <input value={spec.xlabel} onChange={(e) => set({ xlabel: e.target.value })} />
              </label>
              <label>
                {t('graph.ylabel')} <input value={spec.ylabel} onChange={(e) => set({ ylabel: e.target.value })} />
              </label>
              <label className="check">
                <input type="checkbox" checked={spec.grid} onChange={(e) => set({ grid: e.target.checked })} /> {t('graph.grid')}
              </label>
            </>
          )}
        </div>

        <pre className="graph-code" data-testid="graph-code">{code}</pre>
        <p className="muted small-note">{t('graph.packageNote')}</p>

        <div className="modal-actions">
          <button onClick={onClose}>{t('share.close')}</button>
          <button className="primary" disabled={empty} onClick={() => onInsert(code, spec.kind)} data-testid="graph-insert">
            {t('graph.insert')}
          </button>
        </div>
      </div>
    </div>
  );
}
