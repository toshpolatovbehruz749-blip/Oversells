import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AiChatTurn, AiLanguage } from '@oversells/shared';
import { api } from '../api/client';
import { errorMessage, uiText } from '../i18n';

/** The robot of «AI oʻqituvchi»: our own drawing, a friendly round head with a glowing visor. */
export function RobotAvatar({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="ai-teacher-robot">
      <defs>
        <radialGradient id="ovs-robot-bg" cx="0.5" cy="0.35" r="0.75">
          <stop offset="0" stopColor="#3b2f8f" />
          <stop offset="1" stopColor="#120f2e" />
        </radialGradient>
        <linearGradient id="ovs-robot-head" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#d9def0" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="12" fill="url(#ovs-robot-bg)" />
      <circle cx="9" cy="10" r="0.8" fill="#fff" opacity="0.7" />
      <circle cx="39" cy="14" r="0.6" fill="#fff" opacity="0.6" />
      <circle cx="36" cy="40" r="0.7" fill="#fff" opacity="0.5" />
      {/* Antenna, ears, head, visor, eyes, body. */}
      <line x1="24" y1="6.5" x2="24" y2="10.5" stroke="#cfd5ec" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="24" cy="6" r="1.6" fill="#a78bfa" />
      <rect x="9.5" y="17" width="3.4" height="8" rx="1.7" fill="#b9c0de" />
      <rect x="35.1" y="17" width="3.4" height="8" rx="1.7" fill="#b9c0de" />
      <rect x="12" y="10.5" width="24" height="21" rx="10" fill="url(#ovs-robot-head)" />
      <rect x="15" y="15" width="18" height="11" rx="5.5" fill="#1b1640" />
      <ellipse cx="20.3" cy="20.5" rx="2.1" ry="2.5" fill="#a78bfa" />
      <ellipse cx="27.7" cy="20.5" rx="2.1" ry="2.5" fill="#a78bfa" />
      <ellipse cx="20.3" cy="20.5" rx="3.6" ry="3.8" fill="#a78bfa" opacity="0.18" />
      <ellipse cx="27.7" cy="20.5" rx="3.6" ry="3.8" fill="#a78bfa" opacity="0.18" />
      <path d="M15 37.5c0-3.6 4-6 9-6s9 2.4 9 6v4.5H15z" fill="url(#ovs-robot-head)" />
      <circle cx="24" cy="37.2" r="1.8" fill="#a78bfa" />
    </svg>
  );
}

interface Turn extends AiChatTurn {
  latex?: string | null;
}

/**
 * «AI oʻqituvchi»: a button that stays in the corner of the editor and opens a small chat.
 * Questions go with the last turns and the place in the document the cursor is at; an answer
 * with LaTeX can be put into the document at the cursor. A yellow dot marks an unread answer.
 */
export function AiTeacher({
  projectId,
  lang,
  remaining,
  canEdit,
  context,
  onInsert,
  onAsked,
}: {
  projectId: string;
  lang: AiLanguage;
  /** AI requests left today (null: unknown). */
  remaining: number | null;
  canEdit: boolean;
  /** The text around the cursor, or the selection, when the question is sent. */
  context: () => string | null;
  onInsert(latex: string): void;
  /** After each answer (the quota changed). */
  onAsked(): void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [turns, busy]);
  useEffect(() => {
    if (open) {
      setUnread(false);
      input.current?.focus();
    }
  }, [open]);

  const ask = async (text = question) => {
    const q = text.trim();
    if (!q || busy) return;
    setQuestion('');
    setError(null);
    const history = turns.map(({ role, text }) => ({ role, text }));
    setTurns((all) => [...all, { role: 'user', text: q }]);
    setBusy(true);
    try {
      const r = await api.aiChat(projectId, { question: q, history, context: context(), lang });
      setTurns((all) => [...all, { role: 'assistant', text: r.answer, latex: r.latex }]);
      if (!open) setUnread(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      onAsked();
    }
  };

  const examples = [t('aiTeacher.example1'), t('aiTeacher.example2'), t('aiTeacher.example3')];

  return (
    <div className="ai-teacher" data-testid="ai-teacher">
      {open && (
        <section className="ai-teacher-panel" role="dialog" aria-label={t('aiTeacher.name')} data-testid="ai-teacher-panel">
          <header className="ai-teacher-head">
            <RobotAvatar size={34} />
            <div>
              <strong>{t('aiTeacher.name')}</strong>
              <span className="ai-teacher-sub">
                {remaining !== null ? t('aiTeacher.remaining', { count: remaining }) : t('aiTeacher.subtitle')}
              </span>
            </div>
            {turns.length > 0 && (
              <button className="ai-teacher-icon" onClick={() => setTurns([])} title={t('aiTeacher.clear')} aria-label={t('aiTeacher.clear')}>
                ⟲
              </button>
            )}
            <button className="ai-teacher-icon" onClick={() => setOpen(false)} aria-label={t('dialog.cancel')} data-testid="ai-teacher-close">
              ✕
            </button>
          </header>
          <div className="ai-teacher-list" ref={list}>
            {turns.length === 0 && (
              <div className="ai-teacher-hello">
                <p>{t('aiTeacher.hello')}</p>
                {examples.map((e) => (
                  <button key={e} className="ai-teacher-example" onClick={() => void ask(e)} disabled={busy}>
                    {e}
                  </button>
                ))}
              </div>
            )}
            {turns.map((m, i) => (
              <div key={i} className={`ai-teacher-msg ${m.role}`} data-testid={`ai-teacher-${m.role}`}>
                <p>{m.role === 'assistant' ? uiText(m.text) : m.text}</p>
                {m.latex && (
                  <div className="ai-teacher-code">
                    <pre>{m.latex}</pre>
                    <div className="ai-teacher-code-actions">
                      {canEdit && (
                        <button className="small primary" onClick={() => onInsert(m.latex!)} data-testid="ai-teacher-insert">
                          {t('aiTeacher.insert')}
                        </button>
                      )}
                      <button className="small" onClick={() => void navigator.clipboard?.writeText(m.latex!)}>
                        {t('aiTeacher.copy')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
            {busy && (
              <div className="ai-teacher-msg assistant thinking" aria-live="polite">
                <span className="ai-teacher-dots">
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            )}
            {error && (
              <p className="error-message" role="alert">
                {error}
              </p>
            )}
          </div>
          <form
            className="ai-teacher-form"
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <textarea
              ref={input}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void ask();
                }
              }}
              placeholder={t('aiTeacher.placeholder')}
              rows={2}
              maxLength={4000}
              data-testid="ai-teacher-input"
            />
            <button className="primary" type="submit" disabled={busy || !question.trim()} aria-label={t('aiTeacher.send')} data-testid="ai-teacher-send">
              ➤
            </button>
          </form>
        </section>
      )}
      <button
        className={`ai-teacher-button${open ? ' open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        data-testid="ai-teacher-button"
      >
        <RobotAvatar size={40} />
        <span className="ai-teacher-label">{t('aiTeacher.name')}</span>
        {(unread || (!open && turns.length === 0)) && <span className="ai-teacher-dot" aria-hidden="true" />}
      </button>
    </div>
  );
}
