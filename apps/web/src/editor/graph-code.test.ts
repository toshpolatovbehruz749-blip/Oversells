import { describe, expect, it } from 'vitest';
import { graphCode, legendFormula, parseData, pgfExpression, preambleEdits, type GraphSpec } from './graph-code';

const base: GraphSpec = { kind: 'function', functions: '', xmin: -5, xmax: 5, ymin: '', ymax: '', grid: true, data: '', xlabel: 'x', ylabel: 'y', title: '' };

describe('graph wizard', () => {
  it('reads data rows with ; tab : or a comma before the number', () => {
    expect(parseData('Dushanba; 12\nSeshanba\t7,5\n\nChorshanba, 3\nbuzuq')).toEqual({
      rows: [
        { label: 'Dushanba', value: 12 },
        { label: 'Seshanba', value: 7.5 },
        { label: 'Chorshanba', value: 3 },
      ],
      bad: [5],
    });
  });

  it('turns school notation into pgfplots and legend formulas', () => {
    expect(pgfExpression('2x^2 - 3x + 1')).toBe(String.raw`2*(\x)^2 - 3*(\x) + 1`);
    expect(pgfExpression('tg(x) + |x|')).toBe(String.raw`tan((\x)) + abs((\x))`);
    expect(legendFormula('x**2 - 3*x')).toBe(String.raw`x^{2} - 3\cdot x`);
    expect(legendFormula('sqrt(x)+sin(x)')).toBe(String.raw`\sqrt{x}+\sin(x)`);
  });

  it('draws functions, bars, lines and pies', () => {
    const fn = graphCode({ ...base, functions: 'x^2\nsin(x)' });
    expect(fn).toContain(String.raw`\addplot[thick, blue] {(\x)^2};`);
    expect(fn).toContain(String.raw`\addlegendentry{$y=\sin(x)$}`);
    expect(fn).toContain('domain=-5:5');
    expect(fn).toContain('xlabel={$x$}');

    const bar = graphCode({ ...base, kind: 'bar', data: 'A sinf; 25\nB_sinf; 30', xlabel: '', ylabel: 'Oʻquvchilar' });
    expect(bar).toContain(String.raw`xticklabels={{A sinf},{B\_sinf}}`);
    expect(bar).toContain('coordinates {(1,25) (2,30)}');
    expect(bar).toContain('ylabel={Oʻquvchilar}');

    expect(graphCode({ ...base, kind: 'line', data: '2020; 5\n2021; 7', xlabel: '', ylabel: '' })).toContain('coordinates {(2020,5) (2021,7)}');
    expect(graphCode({ ...base, kind: 'pie', data: 'Ha; 60\nYoʻq; 40' })).toContain(String.raw`\pie[radius=2.6, sum=auto, after number=, text=legend]{60/{Ha}, 40/{Yoʻq}}`);
  });

  it('adds the package after \\documentclass once', () => {
    const doc = '\\documentclass{article}\n\\begin{document}\n';
    expect(preambleEdits(doc, 'bar')).toEqual([{ from: 24, to: 24, insert: '\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n' }]);
    expect(preambleEdits('\\documentclass{article}\n\\usepackage{pgfplots}\n', 'function')).toEqual([]);
    expect(preambleEdits('Faqat matn', 'pie')).toBeNull();
  });
});
