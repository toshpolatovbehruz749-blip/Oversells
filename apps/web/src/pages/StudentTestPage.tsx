import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { OnlineAttemptStart, OnlineResult } from '@oversells/shared';
import { api } from '../api/client';
import { errorMessage } from '../i18n';
import { MathText } from '../components/MathText';

const LETTERS = 'ABCDEF';
const saved = (token: string) => `oversells.online.${token}`;

/** LaTeX text formatting a student should not see as code. */
const tidy = (s: string) =>
  s
    .replace(/\\(textbf|textit|emph|underline|text)\s*\{([^{}]*)\}/g, '$2')
    .replace(/\\\\|\\newline|\\par\b/g, '\n')
    .replace(/~/g, ' ');

/** /t/<token>: a student types a name, solves an own variant on the phone and sees the score. */
export function StudentTestPage() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const [info, setInfo] = useState<{ title: string; questions: number; timeLimitMin: number | null; open: boolean } | null>(null);
  const [attempt, setAttempt] = useState<OnlineAttemptStart | null>(null);
  const [answers, setAnswers] = useState<Array<number | null>>([]);
  const [result, setResult] = useState<OnlineResult | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const handedIn = useRef(false);

  // Back to an attempt of this browser (a reload, a closed tab), else the test's front page.
  useEffect(() => {
    const keep = localStorage.getItem(saved(token));
    const load = async () => {
      if (keep) {
        try {
          const { attemptId, secret } = JSON.parse(keep) as { attemptId: string; secret: string };
          const a = await api.onlineResume(attemptId, secret);
          setAttempt(a);
          setResult(a.result);
          const draft = localStorage.getItem(`${saved(token)}.answers`);
          setAnswers(draft ? (JSON.parse(draft) as Array<number | null>) : a.questions.map(() => null));
          return;
        } catch {
          localStorage.removeItem(saved(token));
        }
      }
      try {
        setInfo(await api.onlineInfo(token));
      } catch (err) {
        setError(errorMessage(err));
      }
    };
    void load();
  }, [token]);

  useEffect(() => {
    if (!attempt?.timeLimitMin || result) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [attempt, result]);

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      const a = await api.onlineStart(token, name.trim());
      localStorage.setItem(saved(token), JSON.stringify({ attemptId: a.attemptId, secret: a.secret }));
      setAttempt(a);
      setAnswers(a.questions.map(() => null));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const choose = (q: number, o: number) =>
    setAnswers((prev) => {
      const next = [...prev];
      next[q] = o;
      localStorage.setItem(`${saved(token)}.answers`, JSON.stringify(next));
      return next;
    });

  const submit = useCallback(async () => {
    if (!attempt || handedIn.current) return;
    handedIn.current = true;
    setBusy(true);
    try {
      setResult(await api.onlineSubmit(attempt.attemptId, attempt.secret, answers));
      localStorage.removeItem(`${saved(token)}.answers`);
      window.scrollTo(0, 0);
    } catch (err) {
      handedIn.current = false;
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [attempt, answers, token]);

  const left = attempt?.timeLimitMin ? new Date(attempt.startedAt).getTime() + attempt.timeLimitMin * 60_000 - now : null;
  // Time is up: hand in what there is.
  useEffect(() => {
    if (left !== null && left <= 0 && !result) void submit();
  }, [left, result, submit]);

  const unanswered = answers.filter((a) => a === null).length;

  if (attempt) {
    return (
      <div className="student-test">
        <header className="student-head">
          <div>
            <h1>{attempt.title}</h1>
            <span className="muted">{attempt.name}</span>
          </div>
          {left !== null && !result && (
            <span className={`student-timer${left < 60_000 ? ' urgent' : ''}`} data-testid="student-timer">
              ⏱ {Math.max(0, Math.floor(left / 60_000))}:{String(Math.max(0, Math.floor((left % 60_000) / 1000))).padStart(2, '0')}
            </span>
          )}
        </header>

        {result && (
          <div className="student-result" data-testid="student-result">
            <div className="student-score">
              {result.score} / {result.total}
            </div>
            <div>{t('online.percent', { percent: Math.round((result.score / Math.max(1, result.total)) * 100) })}</div>
            {result.late && <div className="muted">{t('online.late')}</div>}
            {!result.answers && <div className="muted">{t('online.noAnswersShown')}</div>}
          </div>
        )}

        <ol className="student-questions">
          {attempt.questions.map((q, i) => {
            const shown = result?.answers?.[i];
            return (
              <li key={i} className="student-question" data-testid="student-question">
                <MathText className="student-q-text" text={tidy(q.text)} />
                <div className="student-options">
                  {q.options.map((o, j) => {
                    const chosen = (shown ? shown.chosen : answers[i]) === j;
                    const mark = shown ? (j === shown.right ? ' right' : chosen ? ' wrong' : '') : '';
                    return (
                      <button
                        key={j}
                        type="button"
                        className={`student-option${chosen ? ' chosen' : ''}${mark}`}
                        disabled={!!result}
                        onClick={() => choose(i, j)}
                        data-testid="student-option"
                      >
                        <b>{LETTERS[j]})</b> <MathText text={tidy(o)} />
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ol>

        {!result && (
          <div className="student-submit">
            {unanswered > 0 && <span className="muted">{t('online.unanswered', { count: unanswered })}</span>}
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                if (unanswered === 0 || window.confirm(t('online.confirmSubmit', { count: unanswered }))) void submit();
              }}
              data-testid="student-submit"
            >
              {t('online.submit')}
            </button>
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  return (
    <div className="student-test">
      {info ? (
        <form
          className="student-start"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <h1>{info.title}</h1>
          <p className="muted">
            {t('online.about', { count: info.questions })}
            {info.timeLimitMin ? ` ${t('online.aboutTime', { minutes: info.timeLimitMin })}` : ''}
          </p>
          {info.open ? (
            <>
              <label>
                {t('online.name')}
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus required minLength={2} data-testid="student-name" />
              </label>
              <button className="primary" disabled={busy || name.trim().length < 2} data-testid="student-start">
                {t('online.start')}
              </button>
            </>
          ) : (
            <p>{t('online.closed')}</p>
          )}
        </form>
      ) : (
        !error && <p className="muted">…</p>
      )}
      {error && <p className="error">{error}</p>}
      <p className="student-brand muted">Oversells</p>
    </div>
  );
}
