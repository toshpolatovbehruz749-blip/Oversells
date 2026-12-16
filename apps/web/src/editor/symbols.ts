/**
 * The symbol palette: what a button shows, the LaTeX it puts in (CodeMirror snippet syntax:
 * #{} is a place to type, reached with Tab) and its Uzbek name.
 */
export interface PaletteSymbol {
  show: string;
  tex: string;
  name: string;
}

export interface PaletteGroup {
  id: string;
  symbols: PaletteSymbol[];
}

const s = (show: string, tex: string, name: string): PaletteSymbol => ({ show, tex, name });
const r = String.raw;

export const PALETTE: PaletteGroup[] = [
  {
    id: 'basic',
    symbols: [
      s('a/b', r`\frac{#{}}{#{}}`, 'kasr'),
      s('√', r`\sqrt{#{}}`, 'kvadrat ildiz'),
      s('ⁿ√', r`\sqrt[#{n}]{#{}}`, 'n-darajali ildiz'),
      s('x²', r`^{2}`, 'kvadrat'),
      s('xⁿ', r`^{#{}}`, 'daraja'),
      s('xₙ', r`_{#{}}`, 'indeks'),
      s('|x|', r`\left| #{} \right|`, 'modul'),
      s('( )', r`\left( #{} \right)`, 'katta qavslar'),
      s('±', r`\pm`, 'plyus-minus'),
      s('∓', r`\mp`, 'minus-plyus'),
      s('×', r`\times`, 'koʻpaytirish (×)'),
      s('·', r`\cdot`, 'koʻpaytirish (nuqta)'),
      s('÷', r`\div`, 'boʻlish'),
      s('°', r`^{\circ}`, 'gradus'),
      s('%', r`\%`, 'foiz'),
      s('…', r`\ldots`, 'koʻp nuqta'),
    ],
  },
  {
    id: 'relations',
    symbols: [
      s('≠', r`\neq`, 'teng emas'),
      s('≈', r`\approx`, 'taxminan teng'),
      s('≡', r`\equiv`, 'aynan teng'),
      s('≤', r`\leq`, 'kichik yoki teng'),
      s('≥', r`\geq`, 'katta yoki teng'),
      s('≪', r`\ll`, 'juda kichik'),
      s('≫', r`\gg`, 'juda katta'),
      s('∼', r`\sim`, 'oʻxshash'),
      s('≅', r`\cong`, 'kongruent'),
      s('∝', r`\propto`, 'proporsional'),
      s('⊥', r`\perp`, 'perpendikulyar'),
      s('∥', r`\parallel`, 'parallel'),
    ],
  },
  {
    id: 'greek',
    symbols: [
      ...[
        ['α', 'alpha'], ['β', 'beta'], ['γ', 'gamma'], ['δ', 'delta'], ['ε', 'varepsilon'], ['θ', 'theta'], ['λ', 'lambda'], ['μ', 'mu'],
        ['π', 'pi'], ['ρ', 'rho'], ['σ', 'sigma'], ['τ', 'tau'], ['φ', 'varphi'], ['ω', 'omega'], ['Δ', 'Delta'], ['Γ', 'Gamma'],
        ['Θ', 'Theta'], ['Λ', 'Lambda'], ['Π', 'Pi'], ['Σ', 'Sigma'], ['Φ', 'Phi'], ['Ω', 'Omega'],
      ].map(([g, n]) => s(g!, `\\${n}`, n!)),
    ],
  },
  {
    id: 'sets',
    symbols: [
      s('∈', r`\in`, 'tegishli'),
      s('∉', r`\notin`, 'tegishli emas'),
      s('⊂', r`\subset`, 'qism toʻplam'),
      s('⊆', r`\subseteq`, 'qism yoki teng'),
      s('∪', r`\cup`, 'birlashma'),
      s('∩', r`\cap`, 'kesishma'),
      s('∖', r`\setminus`, 'ayirma'),
      s('∅', r`\varnothing`, 'boʻsh toʻplam'),
      s('ℕ', r`\mathbb{N}`, 'natural sonlar'),
      s('ℤ', r`\mathbb{Z}`, 'butun sonlar'),
      s('ℚ', r`\mathbb{Q}`, 'ratsional sonlar'),
      s('ℝ', r`\mathbb{R}`, 'haqiqiy sonlar'),
      s('∀', r`\forall`, 'har qanday'),
      s('∃', r`\exists`, 'mavjud'),
      s('¬', r`\neg`, 'inkor'),
      s('∧', r`\wedge`, 'va'),
      s('∨', r`\vee`, 'yoki'),
    ],
  },
  {
    id: 'arrows',
    symbols: [
      s('→', r`\to`, 'strelka'),
      s('←', r`\leftarrow`, 'chapga strelka'),
      s('↔', r`\leftrightarrow`, 'ikki tomonlama'),
      s('⇒', r`\Rightarrow`, 'kelib chiqadi'),
      s('⇐', r`\Leftarrow`, 'chapga kelib chiqadi'),
      s('⇔', r`\Leftrightarrow`, 'teng kuchli'),
      s('↦', r`\mapsto`, 'akslantiradi'),
      s('↑', r`\uparrow`, 'yuqoriga'),
      s('↓', r`\downarrow`, 'pastga'),
    ],
  },
  {
    id: 'geometry',
    symbols: [
      s('∠', r`\angle #{A}`, 'burchak'),
      s('△', r`\triangle #{ABC}`, 'uchburchak'),
      s('AB⃗', r`\overrightarrow{#{AB}}`, 'vektor'),
      s('AB̄', r`\overline{#{AB}}`, 'kesma'),
      s('⌒', r`\overset{\frown}{#{AB}}`, 'yoy'),
      s('□', r`\square`, 'kvadrat belgisi'),
      s('⊙', r`\odot`, 'aylana belgisi'),
      s('S', r`S_{#{ABC}}`, 'yuza'),
    ],
  },
  {
    id: 'analysis',
    symbols: [
      s('∞', r`\infty`, 'cheksizlik'),
      s('∑', r`\sum_{#{i=1}}^{#{n}}`, 'yigʻindi'),
      s('∏', r`\prod_{#{i=1}}^{#{n}}`, 'koʻpaytma'),
      s('∫', r`\int_{#{a}}^{#{b}} #{} \,d#{x}`, 'aniq integral'),
      s('∫dx', r`\int #{} \,d#{x}`, 'aniqmas integral'),
      s('lim', r`\lim_{#{x} \to #{\infty}}`, 'limit'),
      s('f′', r`#{f}'(#{x})`, 'hosila'),
      s('∂', r`\partial`, 'xususiy hosila'),
      s('∇', r`\nabla`, 'nabla'),
      s('sin', r`\sin`, 'sinus'),
      s('cos', r`\cos`, 'kosinus'),
      s('tg', r`\operatorname{tg}`, 'tangens'),
      s('ctg', r`\operatorname{ctg}`, 'kotangens'),
      s('log', r`\log_{#{a}}`, 'logarifm'),
      s('ln', r`\ln`, 'natural logarifm'),
      s('lg', r`\lg`, 'oʻnli logarifm'),
    ],
  },
];
