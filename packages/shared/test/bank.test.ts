import { describe, expect, it } from 'vitest';
import { bankEntries, bankSource, metaArg, parseMeta, plainQuestion } from '../src/bank.js';

const r = String.raw;

describe('question bank', () => {
  it('reads and writes the meta in the optional argument', () => {
    expect(parseMeta('mavzu={Kasrlar, oʻnli}, sinf=5, qiyinlik=2')).toEqual({ topic: 'Kasrlar, oʻnli', grade: 5, difficulty: 2 });
    expect(parseMeta('sinf=14, qiyinlik=7, boshqa=1')).toEqual({});
    expect(metaArg({ topic: 'Kasrlar', grade: 5, difficulty: 2 })).toBe('[mavzu={Kasrlar}, sinf=5, qiyinlik=2]');
    expect(metaArg({ topic: '', grade: null, difficulty: null })).toBe('');
  });

  it('splits a file into questions with their own meta, reporting broken ones', () => {
    const text = [
      r`\begin{savol}[mavzu=Kasrlar, sinf=5]`,
      r`  $\frac12+\frac14$ = ?`,
      r`  \togri{$\frac34$}`,
      r`  \variant{$\frac26$}`,
      r`\end{savol}`,
      '',
      r`\begin{savol}`,
      r`  Javobsiz savol`,
      r`  \variant{1}`,
      r`  \variant{2}`,
      r`\end{savol}`,
    ].join('\n');
    const { entries, problems } = bankEntries(text);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.meta).toEqual({ topic: 'Kasrlar', grade: 5 });
    expect(entries[0]!.body).toBe(r`  $\frac12+\frac14$ = ?` + '\n' + r`  \togri{$\frac34$}` + '\n' + r`  \variant{$\frac26$}`);
    expect(problems).toEqual([{ line: 7, code: 'no_correct' }]);
    expect(bankSource(entries[0]!.body, { topic: 'Kasrlar', grade: 6, difficulty: 1 })).toBe(
      [r`\begin{savol}[mavzu={Kasrlar}, sinf=6, qiyinlik=1]`, r`  $\frac12+\frac14$ = ?`, r`  \togri{$\frac34$}`, r`  \variant{$\frac26$}`, r`\end{savol}`].join('\n'),
    );
    expect(plainQuestion(entries[0]!.question)).toBe(r`$\frac12+\frac14$ = ?` + '\n' + r`✓ $\frac34$` + '\n' + r`○ $\frac26$`);
  });
});
