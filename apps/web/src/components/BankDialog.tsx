import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BankQuestionDTO } from '@oversells/shared';
import { api, type BankFilter } from '../api/client';
import { errorMessage } from '../i18n';
import { useToast } from './Toast';
import { MathText } from './MathText';

interface Props {
  /** Text of the open .tex file (for "save its questions"), or null. */
  currentText: () => string | null;
  canInsert: boolean;
  onInsert(code: string): void;
  /** Writes the questions into a bank file of the project and opens the test dialog. */
  onMakeTest(code: string): Promise<void>;
  /** Makes an online test of the questions. */
  onOnline(code: string): Promise<void>;
  onClose(): void;
}

const GRADES = Array.from({ length: 11 }, (_, i) => i + 1);

/** "Savollar banki": the teacher's own questions kept outside projects, by topic, grade and difficulty. */
export function BankDialog({ currentText, canInsert, onInsert, onMakeTest, onOnline, onClose }: Props) {
  const { t } = useTranslation();
  const toast = useToast();
  const [filter, setFilter] = useState<BankFilter>({});
  const [list, setList] = useState<{ questions: BankQuestionDTO[]; total: number; topics: Array<{ topic: string; count: number }> } | null>(null);
  const [picked, setPicked] = useState<Map<string, BankQuestionDTO>>(new Map());
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [meta, setMeta] = useState<{ topic: string; grade: number | null; difficulty: 1 | 2 | 3 | null }>({ topic: '', grade: null, difficulty: null });

  const load = useCallback(async () => {
    try {
      setList(await api.bankList(filter));
    } catch (err) {
      toast(errorMessage(err));
    }
  }, [filter, toast]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), filter.q ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, filter.q]);

  const toggle = (q: BankQuestionDTO) =>
    setPicked((m) => {
      const next = new Map(m);
      if (next.has(q.id)) next.delete(q.id);
      else next.set(q.id, q);
      return next;
    });

  const pickRandom = async () => {
    try {
      const res = await api.bankRandom({ ...filter, q: undefined, count });
      setPicked(new Map(res.questions.map((q) => [q.id, q])));
      if (res.available < count) toast(t('bank.fewer', { count: res.available }));
    } catch (err) {
      toast(errorMessage(err));
    }
  };

  const saveCurrent = async () => {
    const text = currentText();
    if (!text) return;
    setBusy(true);
    try {
      const res = await api.bankImport({ text, topic: meta.topic || undefined, grade: meta.grade ?? undefined, difficulty: meta.difficulty ?? undefined });
      toast(
        res.problems.length
          ? t('bank.importedWithProblems', { added: res.added, skipped: res.skipped, lines: res.problems.map((p) => p.line).join(', ') })
          : t('bank.imported', { added: res.added, skipped: res.skipped }),
      );
      await load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (q: BankQuestionDTO) => {
    try {
      await api.bankDelete(q.id);
      setPicked((m) => {
        const next = new Map(m);
        next.delete(q.id);
        return next;
      });
      await load();
    } catch (err) {
      toast(errorMessage(err));
    }
  };

  const code = () => [...picked.values()].map((q) => q.source).join('\n\n') + '\n';
  const level = (d: number | null) => (d ? t(`bank.level${d}`) : '');

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal bank-dialog" role="dialog" aria-modal="true" aria-label={t('bank.title')} onMouseDown={(e) => e.stopPropagation()} data-testid="bank-dialog">
        <h2>{t('bank.title')}</h2>
        <p className="muted">{t('bank.intro')}</p>

        <div className="bank-filters">
          <input
            type="search"
            placeholder={t('bank.search')}
            value={filter.q ?? ''}
            onChange={(e) => setFilter({ ...filter, q: e.target.value || undefined })}
            data-testid="bank-search"
          />
          <select value={filter.topic ?? '\u0000'} onChange={(e) => setFilter({ ...filter, topic: e.target.value === '\u0000' ? undefined : e.target.value })} data-testid="bank-topic">
            <option value={'\u0000'}>{t('bank.allTopics')}</option>
            {list?.topics.map((x) => (
              <option key={x.topic} value={x.topic}>
                {x.topic || t('bank.noTopic')} ({x.count})
              </option>
            ))}
          </select>
          <select value={filter.grade ?? ''} onChange={(e) => setFilter({ ...filter, grade: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">{t('bank.allGrades')}</option>
            {GRADES.map((g) => (
              <option key={g} value={g}>
                {t('bank.grade', { grade: g })}
              </option>
            ))}
          </select>
          <select value={filter.difficulty ?? ''} onChange={(e) => setFilter({ ...filter, difficulty: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">{t('bank.allLevels')}</option>
            {[1, 2, 3].map((d) => (
              <option key={d} value={d}>
                {level(d)}
              </option>
            ))}
          </select>
        </div>

        <div className="bank-list" data-testid="bank-list">
          {list && list.questions.length === 0 && <p className="muted">{list.total === 0 && !filter.q && !filter.topic ? t('bank.empty') : t('bank.nothing')}</p>}
          {list?.questions.map((q) => (
            <label key={q.id} className={`bank-item${picked.has(q.id) ? ' picked' : ''}`} data-testid="bank-item">
              <input type="checkbox" checked={picked.has(q.id)} onChange={() => toggle(q)} />
              <MathText className="bank-text" text={q.text} />
              <span className="bank-tags">
                {q.topic && <span className="tag">{q.topic}</span>}
                {q.grade && <span className="tag">{t('bank.grade', { grade: q.grade })}</span>}
                {q.difficulty && <span className={`tag level-${q.difficulty}`}>{level(q.difficulty)}</span>}
                {q.hasParams && (
                  <span className="tag params" title={t('bank.paramsHint')}>
                    🎲
                  </span>
                )}
                <button
                  type="button"
                  className="small link"
                  title={t('bank.delete')}
                  onClick={(e) => {
                    e.preventDefault();
                    void remove(q);
                  }}
                >
                  ✕
                </button>
              </span>
            </label>
          ))}
          {list && list.total > list.questions.length && <p className="muted">{t('bank.more', { count: list.total - list.questions.length })}</p>}
        </div>

        <div className="bank-pick">
          <span>{t('bank.picked', { count: picked.size })}</span>
          <label>
            {t('bank.random')}{' '}
            <input type="number" min={1} max={200} value={count} onChange={(e) => setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} />
          </label>
          <button className="small" onClick={() => void pickRandom()} data-testid="bank-random">
            🎲 {t('bank.pickRandom')}
          </button>
          {picked.size > 0 && (
            <button className="small link" onClick={() => setPicked(new Map())}>
              {t('bank.clear')}
            </button>
          )}
        </div>

        <details className="bank-save">
          <summary>{t('bank.saveTitle')}</summary>
          <p className="muted">{t('bank.saveIntro')}</p>
          <div className="bank-filters">
            <input placeholder={t('bank.topic')} value={meta.topic} onChange={(e) => setMeta({ ...meta, topic: e.target.value })} data-testid="bank-save-topic" />
            <select value={meta.grade ?? ''} onChange={(e) => setMeta({ ...meta, grade: e.target.value ? Number(e.target.value) : null })}>
              <option value="">{t('bank.anyGrade')}</option>
              {GRADES.map((g) => (
                <option key={g} value={g}>
                  {t('bank.grade', { grade: g })}
                </option>
              ))}
            </select>
            <select value={meta.difficulty ?? ''} onChange={(e) => setMeta({ ...meta, difficulty: e.target.value ? (Number(e.target.value) as 1 | 2 | 3) : null })}>
              <option value="">{t('bank.anyLevel')}</option>
              {[1, 2, 3].map((d) => (
                <option key={d} value={d}>
                  {level(d)}
                </option>
              ))}
            </select>
            <button className="small" disabled={busy || currentText() === null} onClick={() => void saveCurrent()} data-testid="bank-save">
              {t('bank.save')}
            </button>
          </div>
        </details>

        <div className="modal-actions">
          <button onClick={onClose}>{t('share.close')}</button>
          <button disabled={!canInsert || picked.size === 0} onClick={() => onInsert(code())} data-testid="bank-insert">
            {t('bank.insert')}
          </button>
          <button
            disabled={busy || picked.size === 0}
            onClick={() => {
              setBusy(true);
              void onOnline(code()).finally(() => setBusy(false));
            }}
            title={t('online.makeHint')}
            data-testid="bank-online"
          >
            🌐 {t('online.make')}
          </button>
          <button
            className="primary"
            disabled={busy || picked.size === 0}
            onClick={() => {
              setBusy(true);
              void onMakeTest(code()).finally(() => setBusy(false));
            }}
            data-testid="bank-test"
          >
            📝 {t('bank.makeTest', { count: picked.size })}
          </button>
        </div>
      </div>
    </div>
  );
}
