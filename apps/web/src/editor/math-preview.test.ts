import { describe, expect, it } from 'vitest';
import { documentMacros, mathAt, mathRanges } from './math-preview';

const r = String.raw;

describe('mathRanges / mathAt', () => {
  it('finds inline, display and environment formulas with their delimiters', () => {
    const text = r`Narx 5\$ va $a^2+b^2$, keyin \[x=\frac{1}{2}\] va $$y$$ % $izoh$` + '\n' + r`\begin{align*} a &= b \label{e1}\\ c &= d \end{align*} \(z\)`;
    const found = mathRanges(text).map((m) => [text.slice(m.from, m.to), m.tex, m.display]);
    expect(found).toEqual([
      ['$a^2+b^2$', 'a^2+b^2', false],
      [r`\[x=\frac{1}{2}\]`, r`x=\frac{1}{2}`, true],
      ['$$y$$', 'y', true],
      [r`\begin{align*} a &= b \label{e1}\\ c &= d \end{align*}`, r`\begin{aligned} a &= b \\ c &= d \end{aligned}`, true],
      [r`\(z\)`, 'z', false],
    ]);
  });

  it('gives the formula the position is in, or null outside or when empty', () => {
    const text = r`Matn $\sqrt{x}$ matn $ $`;
    expect(mathAt(text, text.indexOf('sqrt'))?.tex).toBe(r`\sqrt{x}`);
    expect(mathAt(text, 2)).toBeNull();
    expect(mathAt(text, text.length - 1)).toBeNull();
  });
});

describe('documentMacros', () => {
  it('knows textbook functions and the document\'s simple definitions', () => {
    const m = documentMacros(r`\newcommand{\ve}[1]{\vec{#1}}` + '\n' + r`\DeclareMathOperator{\sgn}{sgn}`);
    expect(m[r`\tg`]).toBe(r`\operatorname{tg}`);
    expect(m[r`\ve`]).toBe(r`\vec{#1}`);
    expect(m[r`\sgn`]).toBe(r`\operatorname{sgn}`);
  });
});
