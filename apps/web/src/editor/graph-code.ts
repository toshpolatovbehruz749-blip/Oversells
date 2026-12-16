/**
 * LaTeX for the graph wizard: function graphs and charts of a small data table, with pgfplots
 * (and pgf-pie for pie charts). The code needs the packages of `graphPackages`.
 */

export type GraphKind = 'function' | 'bar' | 'line' | 'pie';

export interface GraphSpec {
  kind: GraphKind;
  /** One function of x per line (function graphs): x^2-3*x+1, sin(x), sqrt(x)... */
  functions: string;
  xmin: number;
  xmax: number;
  /** Empty: pgfplots chooses. */
  ymin: string;
  ymax: string;
  grid: boolean;
  /** Data rows "label; value" (bar, pie) or "x; y" (line). */
  data: string;
  xlabel: string;
  ylabel: string;
  title: string;
}

export const GRAPH_COLORS = ['blue', 'red', 'green!60!black', 'orange', 'violet', 'teal'];

export interface DataRow {
  label: string;
  value: number;
}

/** "label; value" or "label, value" or "label<TAB>value" per line; a decimal comma is allowed. */
export function parseData(text: string): { rows: DataRow[]; bad: number[] } {
  const rows: DataRow[] = [];
  const bad: number[] = [];
  text.split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    const m = /^(.*?)\s*(?:;|\t|:|,(?=\s*-?\d+(?:[.,]\d+)?\s*$))\s*(-?\d+(?:[.,]\d+)?)\s*$/.exec(line.trim());
    if (!m || !m[1]) {
      bad.push(i + 1);
      return;
    }
    rows.push({ label: m[1].trim(), value: Number(m[2]!.replace(',', '.')) });
  });
  return { rows, bad };
}

const texText = (s: string) => s.replace(/[\\{}$&#%_^~]/g, (c) => (c === '\\' ? '' : c === '~' || c === '^' ? '' : `\\${c}`));

/** A function as pgfplots reads it: ** and ^ powers, implicit 2x, ln, tg, |x|. */
export function pgfExpression(src: string): string {
  return src
    .trim()
    .replace(/\*\*/g, '^')
    .replace(/(\d)\s*([a-z(])/gi, '$1*$2')
    .replace(/\)\s*\(/g, ')*(')
    .replace(/\btg\b/g, 'tan')
    .replace(/\bctg\(([^()]*)\)/g, 'cot($1)')
    .replace(/\|([^|]+)\|/g, 'abs($1)')
    .replace(/\bx\b/g, '(\\x)');
}

/** The function as a formula for the legend: x^2-3*x -> x^{2}-3\cdot x. */
export function legendFormula(src: string): string {
  return src
    .trim()
    .replace(/\*\*/g, '^')
    .replace(/\^\s*(\([^()]*\)|-?[\w.]+)/g, (_, e: string) => `^{${e.replace(/^\((.*)\)$/, '$1')}}`)
    .replace(/\*/g, '\\cdot ')
    .replace(/\bsqrt\(([^()]*)\)/g, '\\sqrt{$1}')
    .replace(/\b(sin|cos|tg|ctg|ln|log)\b/g, '\\$1');
}

const num = (x: number) => String(Math.round(x * 1000) / 1000);

function axisOptions(spec: GraphSpec, extra: string[]): string[] {
  const o = [...extra];
  if (spec.title.trim()) o.push(`title={${texText(spec.title.trim())}}`);
  if (spec.xlabel.trim()) o.push(`xlabel={${spec.kind === 'function' ? `$${spec.xlabel.trim()}$` : texText(spec.xlabel.trim())}}`);
  if (spec.ylabel.trim()) o.push(`ylabel={${spec.kind === 'function' ? `$${spec.ylabel.trim()}$` : texText(spec.ylabel.trim())}}`);
  // Limits of y only for function graphs: charts start at their data.
  if (spec.kind === 'function' && spec.ymin.trim() && Number.isFinite(Number(spec.ymin.replace(',', '.')))) o.push(`ymin=${Number(spec.ymin.replace(',', '.'))}`);
  if (spec.kind === 'function' && spec.ymax.trim() && Number.isFinite(Number(spec.ymax.replace(',', '.')))) o.push(`ymax=${Number(spec.ymax.replace(',', '.'))}`);
  if (spec.grid) o.push('grid=major');
  return o;
}

const wrap = (body: string[]) => ['\\begin{center}', ...body, '\\end{center}'].join('\n');

export function graphCode(spec: GraphSpec): string {
  if (spec.kind === 'pie') {
    const { rows } = parseData(spec.data);
    const items = rows.map((r) => `${num(r.value)}/{${texText(r.label)}}`).join(', ');
    return wrap([
      '\\begin{tikzpicture}',
      `\\pie[radius=2.6, sum=auto, after number=, text=legend]{${items}}`,
      '\\end{tikzpicture}',
      ...(spec.title.trim() ? [`\\par\\smallskip\\textbf{${texText(spec.title.trim())}}`] : []),
    ]);
  }

  if (spec.kind === 'bar') {
    const { rows } = parseData(spec.data);
    const opts = axisOptions(spec, [
      'ybar',
      'width=0.85\\linewidth',
      'height=6cm',
      'bar width=0.6cm',
      `xtick={${rows.map((_, i) => i + 1).join(',')}}`,
      `xticklabels={${rows.map((r) => `{${texText(r.label)}}`).join(',')}}`,
      'nodes near coords',
      'ymin=0',
      'enlarge x limits=0.12',
      'axis lines*=left',
    ]);
    return wrap([
      '\\begin{tikzpicture}',
      `\\begin{axis}[${opts.join(', ')}]`,
      `\\addplot[fill=blue!40, draw=blue!70!black] coordinates {${rows.map((r, i) => `(${i + 1},${num(r.value)})`).join(' ')}};`,
      '\\end{axis}',
      '\\end{tikzpicture}',
    ]);
  }

  if (spec.kind === 'line') {
    const { rows } = parseData(spec.data);
    const numeric = rows.every((r) => Number.isFinite(Number(r.label.replace(',', '.'))));
    const opts = axisOptions(spec, [
      'width=0.85\\linewidth',
      'height=6cm',
      'axis lines*=left',
      // Years are not 2,022: no thousands separator.
      'x tick label style={/pgf/number format/1000 sep=}',
      'xtick=data',
      ...(numeric ? [] : [`xtick={${rows.map((_, i) => i + 1).join(',')}}`, `xticklabels={${rows.map((r) => `{${texText(r.label)}}`).join(',')}}`]),
    ]);
    const x = (r: DataRow, i: number) => (numeric ? num(Number(r.label.replace(',', '.'))) : String(i + 1));
    return wrap([
      '\\begin{tikzpicture}',
      `\\begin{axis}[${opts.join(', ')}]`,
      `\\addplot[thick, blue, mark=*] coordinates {${rows.map((r, i) => `(${x(r, i)},${num(r.value)})`).join(' ')}};`,
      '\\end{axis}',
      '\\end{tikzpicture}',
    ]);
  }

  const fns = spec.functions
    .split('\n')
    .map((f) => f.trim())
    .filter(Boolean);
  const opts = axisOptions(spec, [
    'axis lines=middle',
    'width=0.8\\linewidth',
    'height=7cm',
    `xmin=${num(spec.xmin)}`,
    `xmax=${num(spec.xmax)}`,
    'samples=200',
    `domain=${num(spec.xmin)}:${num(spec.xmax)}`,
    'trig format plots=rad',
    'restrict y to domain=-1000:1000',
    'unbounded coords=jump',
    ...(fns.length > 1 ? ['legend pos=outer north east', 'legend cell align=left'] : []),
  ]);
  return wrap([
    '\\begin{tikzpicture}',
    `\\begin{axis}[${opts.join(', ')}]`,
    ...fns.flatMap((f, i) => [
      `\\addplot[thick, ${GRAPH_COLORS[i % GRAPH_COLORS.length]}] {${pgfExpression(f)}};`,
      ...(fns.length > 1 ? [`\\addlegendentry{$y=${legendFormula(f)}$}`] : []),
    ]),
    '\\end{axis}',
    '\\end{tikzpicture}',
  ]);
}

/** Packages the code needs, for the preamble. */
export function graphPackages(kind: GraphKind): string[] {
  return kind === 'pie' ? ['\\usepackage{pgf-pie}'] : ['\\usepackage{pgfplots}', '\\pgfplotsset{compat=1.18}'];
}

/**
 * Edits that put the packages after \documentclass when the text has a preamble without them;
 * null when it has no \documentclass (an \input file: the main file must load them).
 */
export function preambleEdits(text: string, kind: GraphKind): { from: number; to: number; insert: string }[] | null {
  const m = /\\documentclass\s*(\[[^\]]*\])?\s*\{[^}]*\}[^\n]*\n?/.exec(text);
  if (!m) return null;
  const pkg = kind === 'pie' ? 'pgf-pie' : 'pgfplots';
  if (new RegExp(`\\\\usepackage\\s*(\\[[^\\]]*\\])?\\{[^}]*\\b${pkg}\\b`).test(text)) return [];
  const at = m.index + m[0].length;
  return [{ from: at, to: at, insert: graphPackages(kind).join('\n') + '\n' }];
}
