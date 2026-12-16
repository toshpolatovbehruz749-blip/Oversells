/**
 * The personal question bank ("Savollar banki"): \begin{savol} questions kept outside projects,
 * with a topic, a grade and a difficulty. In LaTeX the three live in the optional argument,
 *
 *   \begin{savol}[mavzu={Kasrlar}, sinf=5, qiyinlik=2]
 *
 * so a bank file taken out of the bank and put back keeps them (testlar.sty ignores it).
 */
import { parseBank, type BankProblem, type TestQuestion } from './test-generator.js';

export const BANK_DIFFICULTIES = [1, 2, 3] as const;
export type BankDifficulty = (typeof BANK_DIFFICULTIES)[number];
/** At most this many questions per user. */
export const MAX_BANK_QUESTIONS = 5000;

export interface BankMeta {
  topic: string;
  /** 1..11, or null. */
  grade: number | null;
  difficulty: BankDifficulty | null;
}

export interface BankQuestionDTO extends BankMeta {
  id: string;
  /** \begin{savol}[...] ... \end{savol} with the meta in the optional argument. */
  source: string;
  /** Plain text of the question, for lists and search. */
  text: string;
  options: number;
  /** Numbers change from variant to variant (\parametrlar). */
  hasParams: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BankEntry {
  /** The block without its optional argument. */
  body: string;
  meta: Partial<BankMeta>;
  question: TestQuestion;
  line: number;
}

/** Reads `mavzu=…, sinf=…, qiyinlik=…` (also topic/grade/difficulty). */
export function parseMeta(arg: string): Partial<BankMeta> {
  const meta: Partial<BankMeta> = {};
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of arg) {
    if (c === '{') depth++;
    if (c === '}') depth--;
    if (c === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  for (const part of parts) {
    const m = /^\s*([A-Za-zʻ']+)\s*=\s*(.*?)\s*$/s.exec(part);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.replace(/^\{([\s\S]*)\}$/, '$1').trim();
    if (key === 'mavzu' || key === 'topic') meta.topic = value.slice(0, 120);
    else if (key === 'sinf' || key === 'grade') {
      const n = Number(value);
      if (Number.isInteger(n) && n >= 1 && n <= 11) meta.grade = n;
    } else if (key === 'qiyinlik' || key === 'difficulty') {
      const n = Number(value);
      if (n === 1 || n === 2 || n === 3) meta.difficulty = n;
    }
  }
  return meta;
}

/** The optional argument for these values ("" when there is nothing to say). */
export function metaArg(meta: Partial<BankMeta>): string {
  const parts: string[] = [];
  if (meta.topic?.trim()) parts.push(`mavzu={${meta.topic.trim().replace(/[{}\\]/g, '')}}`);
  if (meta.grade) parts.push(`sinf=${meta.grade}`);
  if (meta.difficulty) parts.push(`qiyinlik=${meta.difficulty}`);
  return parts.length ? `[${parts.join(', ')}]` : '';
}

const BLOCK = /\\begin\{savol\}(?:\[([^\]]*)\])?([\s\S]*?)\\end\{savol\}/g;

/** Every usable question of a text with its own meta, and the problems of the others. */
export function bankEntries(text: string): { entries: BankEntry[]; problems: BankProblem[] } {
  const entries: BankEntry[] = [];
  const problems: BankProblem[] = [];
  const lineAt = (i: number) => text.slice(0, i).split('\n').length;
  for (const m of text.matchAll(BLOCK)) {
    const body = m[2]!.replace(/^\n+|\s+$/g, '');
    const parsed = parseBank(`\\begin{savol}\n${body}\n\\end{savol}`);
    const line = lineAt(m.index!);
    if (parsed.questions.length !== 1) {
      problems.push(...parsed.problems.map((p) => ({ ...p, line })));
      continue;
    }
    entries.push({ body, meta: parseMeta(m[1] ?? ''), question: parsed.questions[0]!, line });
  }
  return { entries, problems };
}

/** The block as it goes into a project file. */
export function bankSource(body: string, meta: Partial<BankMeta>): string {
  return `\\begin{savol}${metaArg(meta)}\n${body.replace(/^\n+|\s+$/g, '')}\n\\end{savol}`;
}

/** Readable text of a question's LaTeX, for search and lists (formulas kept as written). */
export function plainQuestion(q: TestQuestion): string {
  const clean = (s: string) =>
    s
      .replace(/\\(textbf|textit|emph|underline|text)\s*\{([^{}]*)\}/g, '$2')
      .replace(/\\(includegraphics|label)\s*(\[[^\]]*\])?\{[^}]*\}/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  return [clean(q.text), ...q.options.map((o) => `${o.correct ? '✓' : '○'} ${clean(o.text)}`)].join('\n').slice(0, 4000);
}
