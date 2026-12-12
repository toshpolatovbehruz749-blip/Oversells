import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { OnlineResultsDTO, OnlineTestDTO } from '@oversells/shared';
import { api } from '../api/client';
import { errorMessage } from '../i18n';
import { useToast } from '../components/Toast';
import { useDialog } from '../components/Dialog';
import { UserMenu } from '../components/UserMenu';
import { MathText } from '../components/MathText';

const linkOf = (token: string) => `${window.location.origin}/t/${token}`;
const local = () => /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);

/** The teacher's online tests: links to give out, open/closed, and who scored what. */
export function OnlineTestsPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const dialog = useDialog();
  const [tests, setTests] = useState<OnlineTestDTO[] | null>(null);
  const [shown, setShown] = useState<string | null>(() => window.location.hash.slice(1) || null);
  const [results, setResults] = useState<OnlineResultsDTO | null>(null);

  const loadList = useCallback(async () => {
    try {
      setTests(await api.onlineList());
    } catch (err) {
      toast(errorMessage(err));
    }
  }, [toast]);
  useEffect(() => void loadList(), [loadList]);

  const loadResults = useCallback(async () => {
    if (!shown) return setResults(null);
    try {
      setResults(await api.onlineResults(shown));
    } catch (err) {
      toast(errorMessage(err));
    }
  }, [shown, toast]);
  // Results come in while students hand in: refresh every 10 s.
  useEffect(() => {
    void loadResults();
    if (!shown) return;
    const timer = setInterval(() => void loadResults(), 10_000);
    return () => clearInterval(timer);
  }, [loadResults, shown]);

  const show = (id: string | null) => {
    setShown(id);
    window.history.replaceState(null, '', id ? `#${id}` : window.location.pathname);
  };

  const toggle = async (test: OnlineTestDTO) => {
    await api.onlineUpdate(test.id, { open: !test.open });
    await Promise.all([loadList(), loadResults()]);
  };

  const remove = async (test: OnlineTestDTO) => {
    if (!(await dialog.confirm(t('online.confirmDelete', { title: test.title })))) return;
    await api.onlineDelete(test.id);
    if (shown === test.id) show(null);
    await loadList();
  };

  const copy = async (token: string) => {
    await navigator.clipboard.writeText(linkOf(token)).catch(() => undefined);
    toast(t('online.copied'));
  };

  const csv = (r: OnlineResultsDTO) => {
    const rows = [[t('online.student'), t('online.score'), t('online.total'), '%', t('online.started'), t('online.finished')]];
    for (const a of r.attempts) {
      rows.push([a.name, String(a.score ?? ''), String(a.total), a.score === null ? '' : String(Math.round((a.score / a.total) * 100)), a.startedAt, a.finishedAt ?? '']);
    }
    const text = '﻿' + rows.map((row) => row.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = `${r.test.title}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const time = (iso: string) => new Date(iso).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <div className="page online-page">
      <header className="topbar">
        <div className="brand">
          <Link to="/" className="logo">
            Oversells
          </Link>
          <span className="tagline">{t('online.title')}</span>
        </div>
        <UserMenu />
      </header>
      <main className="online-main">
        <h1>{t('online.title')}</h1>
        <p className="muted">{t('online.intro')}</p>
        {local() && <p className="online-note">{t('online.localNote')}</p>}
        {tests && tests.length === 0 && <p className="muted">{t('online.none')}</p>}
        <div className="online-list">
          {tests?.map((test) => (
            <div key={test.id} className={`online-card${shown === test.id ? ' active' : ''}`} data-testid="online-card">
              <button className="online-card-title link" onClick={() => show(shown === test.id ? null : test.id)}>
                <b>{test.title}</b>
                <span className={`tag ${test.open ? 'open' : 'closed'}`}>{test.open ? t('online.open') : t('online.closedTag')}</span>
              </button>
              <div className="muted small-note">
                {t('online.summary', { count: test.questions, attempts: test.attempts })} · {t('online.average')}: {pct(test.average)}
                {test.timeLimitMin ? ` · ⏱ ${test.timeLimitMin} ${t('online.min')}` : ''}
              </div>
              <div className="online-link">
                <code data-testid="online-link">{linkOf(test.token)}</code>
                <button className="small" onClick={() => void copy(test.token)}>
                  {t('online.copy')}
                </button>
                <button className="small" onClick={() => void toggle(test)} data-testid="online-toggle">
                  {test.open ? t('online.close') : t('online.reopen')}
                </button>
                <button className="small link" onClick={() => void remove(test)}>
                  {t('online.delete')}
                </button>
              </div>
            </div>
          ))}
        </div>

        {results && (
          <section className="online-results" data-testid="online-results">
            <div className="online-results-head">
              <h2>{results.test.title}</h2>
              <button className="small" onClick={() => void loadResults()}>
                ↻ {t('online.refresh')}
              </button>
              <button className="small" disabled={results.attempts.length === 0} onClick={() => csv(results)}>
                ⬇ CSV
              </button>
            </div>
            {results.attempts.length === 0 ? (
              <p className="muted">{t('online.noAttempts')}</p>
            ) : (
              <table className="online-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t('online.student')}</th>
                    <th>{t('online.score')}</th>
                    <th>%</th>
                    <th>{t('online.started')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {results.attempts.map((a, i) => (
                    <tr key={a.id} data-testid="online-attempt">
                      <td>{i + 1}</td>
                      <td>{a.name}</td>
                      <td>{a.score === null ? <span className="muted">{t('online.solving')}</span> : `${a.score} / ${a.total}`}</td>
                      <td>{a.score === null ? '' : pct(a.score / a.total)}</td>
                      <td>
                        {time(a.startedAt)}
                        {a.late && <span className="tag closed"> {t('online.lateTag')}</span>}
                      </td>
                      <td>
                        <button
                          className="small link"
                          title={t('online.deleteAttempt')}
                          onClick={async () => {
                            if (!(await dialog.confirm(t('online.confirmDeleteAttempt', { name: a.name })))) return;
                            await api.onlineDeleteAttempt(results.test.id, a.id);
                            await loadResults();
                          }}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <h3>{t('online.byQuestion')}</h3>
            <ol className="online-questions">
              {results.questions.map((q, i) => {
                const share = q.answered ? q.right / q.answered : null;
                return (
                  <li key={i}>
                    <MathText className="online-q-text" text={q.text} />
                    <span className="online-bar" title={`${q.right} / ${q.answered}`}>
                      <span style={{ width: `${(share ?? 0) * 100}%` }} className={share !== null && share < 0.5 ? 'low' : ''} />
                    </span>
                    <span className="online-q-pct">{pct(share)}</span>
                  </li>
                );
              })}
            </ol>
          </section>
        )}
      </main>
    </div>
  );
}
