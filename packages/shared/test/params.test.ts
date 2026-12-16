import { describe, expect, it } from 'vitest';
import { formatFraction, formatNumber, instantiate, parseParams, ParamError, sampleParams } from '../src/params.js';
import { generateTest, parseBank, studentVariant } from '../src/test-generator.js';

const r = String.raw;
/** A fixed sequence of "random" numbers. */
const seq = (...xs: number[]) => {
  let i = 0;
  return () => xs[i++ % xs.length]!;
};

describe('parameters', () => {
  it('takes ranges, lists and formulas of earlier ones', () => {
    const spec = parseParams('a = 2..9, b = {3, 5, 7}; c = a*b + 1');
    expect(sampleParams(spec, seq(0, 0.99))).toEqual({ a: 2, b: 7, c: 15 });
    expect(sampleParams(parseParams('x = 0.5..2 qadam 0.5'), seq(0.99))).toEqual({ x: 2 });
  });

  it('keeps trying until the conditions hold', () => {
    const spec = parseParams('a = 1..10, b = 1..10', 'a != b; (a+b) % 2 == 0 va a > b');
    for (let i = 0; i < 20; i++) {
      const v = sampleParams(spec, Math.random)!;
      expect(v.a).not.toBe(v.b);
      expect((v.a! + v.b!) % 2).toBe(0);
      expect(v.a).toBeGreaterThan(v.b!);
    }
    expect(sampleParams(parseParams('a = 1..3', 'a > 5'), Math.random, 50)).toBeNull();
  });

  it('reports mistakes in Uzbek', () => {
    expect(() => parseParams('a = 2..9, c = a*b')).toThrow(ParamError);
    expect(() => parseParams('a = 9..2')).toThrow(/teskari/);
    expect(() => parseParams('a = foo(2)')).toThrow(/funksiya/);
    expect(() => parseParams('a 2..9')).toThrow(/nom = qiymat/);
  });

  it('writes numbers and fractions as a teacher does', () => {
    expect(formatNumber(12)).toBe('12');
    expect(formatNumber(2.5)).toBe('2{,}5');
    expect(formatNumber(1 / 3)).toBe('0{,}3333');
    expect(formatFraction(6, 8)).toBe(r`\frac{3}{4}`);
    expect(formatFraction(-10, 5)).toBe('-2');
    expect(instantiate(r`$\son{a}+\son{b}=\son{a+b}$, $\son{kasr(a, b)}$, $\son{ekub(a,b)}$`, { a: 4, b: 6 })).toBe(
      r`$4+6=10$, $\frac{2}{3}$, $2$`,
    );
  });
});

describe('tests with parameters', () => {
  const bank = r`
\begin{savol}[mavzu=Koʻpaytirish]
  \parametrlar{a = 2..9, b = 11..19, c = a*b}
  \shart{a != 5}
  $\son{a} \cdot \son{b}$ ni hisoblang.
  \togri{$\son{c}$}
  \variant{$\son{c + a}$}
  \variant{$\son{c - b}$}
  \variant{$\son{c + 10}$}
\end{savol}
\begin{savol}
  \parametrlar{a = 1..3}
  \shart{a > 7}
  Hech qachon.
  \togri{1}
  \variant{2}
\end{savol}`;

  it('parses the question without the parameter lines, and reports impossible conditions', () => {
    const { questions, problems } = parseBank(bank);
    expect(questions).toHaveLength(1);
    expect(questions[0]!.text).toBe(r`$\son{a} \cdot \son{b}$ ni hisoblang.`);
    expect(questions[0]!.params?.defs.map((d) => d.name)).toEqual(['a', 'b', 'c']);
    expect(problems).toEqual([{ line: 11, code: 'bad_params', message: 'Shartlarni qanoatlantiradigan sonlar topilmadi' }]);
  });

  it('gives every variant its own numbers with the right answer marked', () => {
    const { questions } = parseBank(bank);
    const test = generateTest(questions, {
      title: 'T',
      variants: 6,
      shuffleQuestions: false,
      shuffleOptions: true,
      answerSheet: false,
      answerKey: true,
      seed: 42,
      design: false,
    });
    const variants = test.tex.split('\\testvariant').slice(1);
    const asked = new Set<string>();
    variants.forEach((v, i) => {
      const m = /\$(\d) \\cdot (\d+)\$ ni hisoblang/.exec(v)!;
      const [a, b] = [Number(m[1]), Number(m[2])];
      expect(a).not.toBe(5);
      asked.add(`${a}x${b}`);
      // The letter in the key is the option with a·b.
      const letter = test.key[i]![0]!;
      expect(v).toContain(`\\testjavob{${letter}}{$${a * b}$}`);
      expect(v).not.toContain('\\son');
    });
    expect(asked.size).toBeGreaterThan(3);
  });
});

describe('online test variants', () => {
  it('gives each seed its own numbers and order, the key pointing at the right option', () => {
    const { questions } = parseBank(r`
\begin{savol}
  \parametrlar{a = 2..9, b = 11..19}
  $\son{a} \cdot \son{b}$
  \togri{$\son{a*b}$}
  \variant{$\son{a*b+1}$}
  \variant{$\son{a*b-1}$}
\end{savol}
\begin{savol}
  Ikki
  \togri{2}
  \variant{3}
\end{savol}`);
    const seen = new Set<string>();
    for (let seed = 1; seed <= 8; seed++) {
      const v = studentVariant(questions, seed, { shuffleQuestions: true, shuffleOptions: true });
      expect(v.questions).toHaveLength(2);
      v.questions.forEach((q, i) => {
        const m = /\$(\d) \\cdot (\d+)\$/.exec(q.text);
        expect(q.options[v.key[i]!]).toBe(m ? `$${Number(m[1]) * Number(m[2])}$` : '2');
        if (m) seen.add(q.text);
      });
      expect(studentVariant(questions, seed, { shuffleQuestions: true, shuffleOptions: true })).toEqual(v);
    }
    expect(seen.size).toBeGreaterThan(3);
  });
});
