import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { stripComment } from './outline';

/**
 * Completion of \ref{...}-like commands with the project's \label names, and of \cite{...}
 * with the keys of its .bib files. The open file is read live; the other files come from
 * `others` (read by the editor page when the project opens).
 */

export interface RefName {
  name: string;
  /** Where it is: the line around it, shortened. */
  detail: string;
  file?: string;
}

export interface ProjectRefs {
  labels: RefName[];
  citations: RefName[];
}

const short = (s: string) => (s.length > 48 ? `${s.slice(0, 47)}…` : s);

/** \label{...} names in a .tex text, each with its line for a hint. */
export function labelsIn(text: string, file?: string): RefName[] {
  const out: RefName[] = [];
  for (const line of text.split('\n')) {
    const code = stripComment(line);
    for (const m of code.matchAll(/\\label\s*\{([^}]+)\}/g)) {
      out.push({ name: m[1]!.trim(), detail: short(code.replace(/\\label\s*\{[^}]*\}/g, '').trim()), ...(file ? { file } : {}) });
    }
  }
  return out;
}

/** Entry keys of a .bib text, with the title as the hint. */
export function bibKeysIn(text: string, file?: string): RefName[] {
  const out: RefName[] = [];
  const entries = text.split(/(?=@\w+\s*[{(])/);
  for (const entry of entries) {
    const m = /^@(\w+)\s*[{(]\s*([^,\s]+)\s*,/.exec(entry);
    if (!m || /^(string|comment|preamble)$/i.test(m[1]!)) continue;
    const title = /\btitle\s*=\s*[{"]+([^}"]*)/i.exec(entry)?.[1] ?? m[1]!;
    out.push({ name: m[2]!, detail: short(title.trim()), ...(file ? { file } : {}) });
  }
  return out;
}

const REF = /\\(?:ref|eqref|pageref|autoref|cref|Cref|nameref|vref|hyperref\[)\{?[^}\s\]]*$/;
const CITE = /\\(?:cite|citep|citet|parencite|textcite|autocite|footcite|nocite)\*?(?:\[[^\]]*\])*\{(?:[^}]*,)?\s*[^},\s]*$/;

export function referenceCompletions(others: () => ProjectRefs) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const isRef = REF.exec(before);
    const isCite = !isRef && CITE.exec(before);
    if (!isRef && !isCite) return null;
    const typed = /[^{,\s[]*$/.exec(before)![0];
    const from = ctx.pos - typed.length;
    const names = isRef ? [...labelsIn(ctx.state.doc.toString()), ...others().labels] : [...bibKeysIn(ctx.state.doc.toString()), ...others().citations];
    const seen = new Set<string>();
    const options: Completion[] = [];
    for (const n of names) {
      if (seen.has(n.name)) continue;
      seen.add(n.name);
      options.push({
        label: n.name,
        detail: n.file ? `${n.file}: ${n.detail}` : n.detail,
        type: isRef ? 'variable' : 'text',
        boost: 50,
        // Closes the brace when it is not there yet (typed without auto-closing).
        apply: (view, _c, from, to) => {
          const closed = /^[^\n{]*\}/.test(view.state.sliceDoc(to, to + 200));
          const insert = closed ? n.name : `${n.name}}`;
          view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
        },
      });
    }
    return options.length ? { from, options, validFor: /^[^}\s,\]]*$/ } : null;
  };
}
