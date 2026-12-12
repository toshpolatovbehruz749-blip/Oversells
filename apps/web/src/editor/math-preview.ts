import { StateField, type EditorState, type Extension } from '@codemirror/state';
import { hoverTooltip, showTooltip, type Tooltip } from '@codemirror/view';

/**
 * A finished look of the formula under the cursor (while typing) or the mouse, drawn with
 * KaTeX, so the formula can be checked without compiling. KaTeX is loaded the first time.
 */

export interface MathRange {
  /** The whole formula with its delimiters. */
  from: number;
  to: number;
  /** What KaTeX draws. */
  tex: string;
  display: boolean;
}

const ENVS = 'equation|align|gather|multline|flalign|alignat|eqnarray|displaymath|math';
const ENV_RE = new RegExp(String.raw`^\\(begin|end)\{(${ENVS})(\*?)\}`);
/** How far around the cursor a formula is looked for. */
const WINDOW = 4000;

/** Formulas in text[from, to), with their delimiters. Comments are skipped. */
export function mathRanges(text: string, from = 0, to = text.length): MathRange[] {
  const out: MathRange[] = [];
  let open: { at: number; close: string; env?: string; display: boolean } | null = null;
  for (let i = from; i < to; i++) {
    const c = text[i]!;
    if (c === '%' && !open) {
      const nl = text.indexOf('\n', i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (c === '\\') {
      const env = ENV_RE.exec(text.slice(i, i + 40));
      if (env) {
        const name = env[2]! + env[3]!;
        if (env[1] === 'begin' && !open) open = { at: i, close: '', env: name, display: env[2] !== 'math' };
        else if (env[1] === 'end' && open?.env === name) {
          const end = i + env[0].length;
          out.push({ from: open.at, to: end, tex: envTex(name, text.slice(open.at, end)), display: open.display });
          open = null;
        }
        i += env[0].length - 1;
        continue;
      }
      const n = text[i + 1];
      if (!open && (n === '[' || n === '(')) {
        open = { at: i, close: n === '[' ? '\\]' : '\\)', display: n === '[' };
      } else if (open && !open.env && (n === ']' || n === ')') && text.startsWith(open.close, i)) {
        out.push({ from: open.at, to: i + 2, tex: text.slice(open.at + 2, i), display: open.display });
        open = null;
      }
      i++;
      continue;
    }
    if (c === '$') {
      const double = text[i + 1] === '$';
      if (!open) open = { at: i, close: double ? '$$' : '$', display: double };
      else if (!open.env && (open.close === '$' || open.close === '$$')) {
        const len = open.close.length;
        const end = i + (open.close === '$$' && double ? 2 : 1);
        out.push({ from: open.at, to: end, tex: text.slice(open.at + len, i), display: open.display });
        open = null;
      }
      if (double) i++;
    }
  }
  return out;
}

/** An environment as KaTeX takes it: numbering and labels are of no use in a preview. */
function envTex(name: string, whole: string): string {
  const body = whole.replace(/^\\begin\{[^}]+\}/, '').replace(/\\end\{[^}]+\}$/, '');
  const clean = body.replace(/\\(label|tag)\s*\{[^}]*\}|\\(nonumber|notag)\b/g, '');
  const base = name.replace('*', '');
  if (base === 'equation' || base === 'displaymath' || base === 'math') return clean;
  if (base === 'multline' || base === 'gather') return `\\begin{gathered}${clean}\\end{gathered}`;
  if (base === 'alignat') return `\\begin{aligned}${clean.replace(/^\s*\{\d+\}/, '')}\\end{aligned}`;
  return `\\begin{aligned}${clean}\\end{aligned}`;
}

/** The formula `pos` is in (delimiters included), or null. */
export function mathAt(text: string, pos: number): MathRange | null {
  const from = Math.max(0, text.lastIndexOf('\n\n', Math.max(0, pos - WINDOW)) + 1);
  const to = Math.min(text.length, pos + WINDOW);
  for (const r of mathRanges(text, from, to)) {
    if (r.from <= pos && pos <= r.to) return r.tex.trim() ? r : null;
    if (r.from > pos) break;
  }
  return null;
}

/** Commands of Uzbek/Russian textbooks and the design package that KaTeX does not know. */
const BASE_MACROS: Record<string, string> = {
  '\\tg': '\\operatorname{tg}',
  '\\ctg': '\\operatorname{ctg}',
  '\\arctg': '\\operatorname{arctg}',
  '\\arcctg': '\\operatorname{arcctg}',
  '\\sh': '\\operatorname{sh}',
  '\\ch': '\\operatorname{ch}',
  '\\th': '\\operatorname{th}',
  '\\cth': '\\operatorname{cth}',
  '\\cosec': '\\operatorname{cosec}',
  '\\R': '\\mathbb{R}',
  '\\N': '\\mathbb{N}',
  '\\Z': '\\mathbb{Z}',
  '\\Q': '\\mathbb{Q}',
  '\\C': '\\mathbb{C}',
};

/** Simple one-line \newcommand / \DeclareMathOperator definitions of the document. */
export function documentMacros(text: string): Record<string, string> {
  const macros: Record<string, string> = { ...BASE_MACROS };
  const head = text.slice(0, 200_000);
  for (const m of head.matchAll(/\\(?:re|provide)?newcommand\*?\s*\{?\\([A-Za-z]+)\}?\s*(?:\[(\d)\])?\s*\{(.*)\}\s*(?:%.*)?$/gm)) {
    macros[`\\${m[1]}`] = m[3]!;
  }
  for (const m of head.matchAll(/\\DeclareMathOperator(\*?)\s*\{?\\([A-Za-z]+)\}?\s*\{([^}]*)\}/g)) {
    macros[`\\${m[2]}`] = `\\operatorname${m[1]}{${m[3]}}`;
  }
  return macros;
}

type Katex = typeof import('katex').default;
let katexPromise: Promise<Katex> | null = null;
export function loadKatex(): Promise<Katex> {
  katexPromise ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => m.default);
  return katexPromise;
}

/** Draws the formula into `dom` once KaTeX is loaded. */
function render(dom: HTMLElement, range: MathRange, state: EditorState) {
  dom.className = 'cm-math-preview';
  dom.textContent = '…';
  const macros = documentMacros(state.doc.toString());
  void loadKatex().then((katex) => {
    try {
      katex.render(range.tex, dom, { displayMode: range.display, throwOnError: false, strict: 'ignore', trust: false, macros: { ...macros } });
    } catch {
      dom.textContent = range.tex;
    }
  });
}

function tooltipFor(range: MathRange, above: boolean): Tooltip {
  return {
    pos: range.from,
    above,
    arrow: true,
    create(view) {
      const dom = document.createElement('div');
      render(dom, range, view.state);
      return { dom };
    },
  };
}

/** The formula the cursor is in, shown while typing. */
const cursorFormula = StateField.define<{ range: MathRange; tooltip: Tooltip } | null>({
  create: () => null,
  update(value, tr) {
    if (!tr.docChanged && !tr.selection) return value;
    const sel = tr.state.selection.main;
    if (!sel.empty) return null;
    const range = mathAt(tr.state.doc.toString(), sel.head);
    if (!range) return null;
    if (value && value.range.from === range.from && value.range.tex === range.tex) return value;
    return { range, tooltip: tooltipFor(range, true) };
  },
  provide: (f) => showTooltip.compute([f], (state) => state.field(f)?.tooltip ?? null),
});

/** The formula under the mouse, unless the cursor already shows it. */
const hoverFormula = hoverTooltip(
  (view, pos) => {
    const range = mathAt(view.state.doc.toString(), pos);
    if (!range) return null;
    const shown = view.state.field(cursorFormula, false);
    if (shown && shown.range.from === range.from) return null;
    return tooltipFor(range, false);
  },
  { hoverTime: 350 },
);

export function mathPreview(): Extension {
  return [cursorFormula, hoverFormula];
}
