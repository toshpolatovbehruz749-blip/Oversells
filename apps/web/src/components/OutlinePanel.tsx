import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorEvents } from '../editor/events';
import { outline, textStats, type OutlineItem, type TextStats } from '../editor/outline';

const OPEN_KEY = 'oversells.outlineOpen';

interface Props {
  events: EditorEvents;
  onGoto(line: number): void;
  /** An \input{...} was clicked; returns false when no such file is in the project. */
  onOpenFile(name: string): boolean;
}

/**
 * «Mundarija»: the open file's parts, chapters and sections (and the files it pulls in), with
 * the one the cursor is in marked; a click jumps there. Below it, the file's word count.
 */
export function OutlinePanel({ events, onGoto, onOpenFile }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) !== '0');
  const [items, setItems] = useState<OutlineItem[]>([]);
  const [stats, setStats] = useState<TextStats | null>(null);
  const [line, setLine] = useState(1);
  const [missing, setMissing] = useState<string | null>(null);

  useEffect(() => {
    let version = -1;
    let first = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      const snap = events.current();
      if (!snap) return;
      setLine(snap.line);
      if (snap.version === version) return;
      version = snap.version;
      clearTimeout(timer);
      // Re-read the structure once typing pauses.
      timer = setTimeout(() => {
        const text = events.current()?.text() ?? '';
        setItems(outline(text));
        setStats(textStats(text));
      }, first ? 0 : 400);
      first = false;
    };
    read();
    const off = events.subscribe(read);
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [events]);

  const current = useMemo(() => {
    let at = -1;
    items.forEach((it, i) => {
      if (it.line <= line) at = i;
    });
    return at;
  }, [items, line]);

  const toggle = () => {
    setOpen((o) => {
      localStorage.setItem(OPEN_KEY, o ? '0' : '1');
      return !o;
    });
  };

  return (
    <section className={`outline-panel${open ? ' open' : ''}`} data-testid="outline-panel">
      <button className="outline-head" onClick={toggle} aria-expanded={open} data-testid="outline-toggle">
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> {t('outline.title')}
        {!open && items.length > 0 && <span className="muted"> ({items.length})</span>}
      </button>
      {open && (
        <>
          {items.length === 0 ? (
            <p className="outline-empty muted">{t('outline.empty')}</p>
          ) : (
            <ol className="outline-list" data-testid="outline-list">
              {items.map((it, i) => (
                <li key={`${it.line}:${i}`}>
                  <button
                    className={`outline-item level-${it.level}${it.file ? ' file' : ''}${i === current ? ' current' : ''}`}
                    style={{ paddingLeft: 8 + it.level * 12 }}
                    title={it.file ? t('outline.openFile', { file: it.file }) : t('outline.line', { line: it.line })}
                    onClick={() => {
                      if (it.file) setMissing(onOpenFile(it.file) ? null : it.file);
                      else onGoto(it.line);
                    }}
                    data-testid="outline-item"
                  >
                    {it.file ? <span aria-hidden="true">📄 </span> : null}
                    {it.title || '…'}
                    {it.starred && <span className="muted" title={t('outline.unnumbered')}> *</span>}
                  </button>
                </li>
              ))}
            </ol>
          )}
          {missing && <p className="outline-empty warning">{t('outline.noFile', { file: missing })}</p>}
          {stats && (
            <p className="outline-stats" data-testid="outline-stats" title={t('outline.statsHint')}>
              {t('outline.words', { count: stats.words, n: stats.words.toLocaleString() })} · {t('outline.formulas', { count: stats.formulas })}
            </p>
          )}
        </>
      )}
    </section>
  );
}
