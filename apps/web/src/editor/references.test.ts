import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { bibKeysIn, labelsIn, referenceCompletions } from './references';

const r = String.raw;

describe('labels and bib keys', () => {
  it('reads \\label names with their line, ignoring comments', () => {
    expect(labelsIn(r`\section{Kirish}\label{sec:kirish}` + '\n' + r`% \label{eski}`)).toEqual([{ name: 'sec:kirish', detail: r`\section{Kirish}` }]);
  });
  it('reads .bib keys with titles', () => {
    const bib = '@book{knuth84,\n  title = {The TeXbook},\n}\n@string{x = "y"}\n@article{ali2020, title="Algebra"}';
    expect(bibKeysIn(bib).map((k) => [k.name, k.detail])).toEqual([
      ['knuth84', 'The TeXbook'],
      ['ali2020', 'Algebra'],
    ]);
  });
});

describe('referenceCompletions', () => {
  const run = (doc: string) => {
    const state = EditorState.create({ doc });
    const source = referenceCompletions(() => ({ labels: [{ name: 'fig:boshqa', detail: '', file: 'bob2.tex' }], citations: [{ name: 'knuth84', detail: 'The TeXbook' }] }));
    return source(new CompletionContext(state, doc.length, false));
  };
  it('offers labels of this and other files inside \\ref{', () => {
    const res = run(r`\label{eq:1} Qarang: \eqref{eq`);
    expect(res?.options.map((o) => o.label)).toEqual(['eq:1', 'fig:boshqa']);
    expect(res?.from).toBe(r`\label{eq:1} Qarang: \eqref{`.length);
  });
  it('offers bib keys after a comma in \\cite', () => {
    expect(run(r`\cite[12-bet]{ali, kn`)?.options.map((o) => o.label)).toEqual(['knuth84']);
  });
  it('closes the brace when it is missing, and not twice', () => {
    for (const [doc, want] of [
      [r`\label{eq:1} \ref{e`, r`\label{eq:1} \ref{eq:1}`],
      [r`\label{eq:1} \ref{e}`, r`\label{eq:1} \ref{eq:1}`],
    ] as const) {
      const pos = doc.lastIndexOf('{e') + 2;
      // Just enough of an EditorView for the completion's apply().
      const view = {
        state: EditorState.create({ doc }),
        dispatch(spec: Parameters<EditorState['update']>[0]) {
          this.state = this.state.update(spec).state;
        },
      };
      const res = referenceCompletions(() => ({ labels: [], citations: [] }))(new CompletionContext(view.state, pos, false))!;
      const opt = res.options[0]!;
      (opt.apply as unknown as (v: typeof view, c: unknown, f: number, t: number) => void)(view, opt, res.from, pos);
      expect(view.state.doc.toString()).toBe(want);
    }
  });

  it('stays quiet elsewhere', () => {
    expect(run('oddiy matn')).toBeNull();
  });
});
