/** LaTeX for the table / matrix wizard. */

export type TableKind = 'table' | 'pmatrix' | 'bmatrix' | 'vmatrix' | 'cases';
export type Borders = 'all' | 'header' | 'none';

export interface TableSpec {
  kind: TableKind;
  /** cells[row][col]; LaTeX as typed. */
  cells: string[][];
  borders: Borders;
  align: 'l' | 'c' | 'r';
  caption?: string;
}

export interface TableCode {
  code: string;
  /** A formula (matrix, system): goes into $…$ / \[…\] when the cursor is in text. */
  math: boolean;
}

const row = (cells: string[]) => cells.map((c) => c.trim()).join(' & ');

export function tableCode(spec: TableSpec): TableCode {
  const rows = spec.cells.filter((r) => r.length > 0);
  if (spec.kind !== 'table') {
    const env = spec.kind;
    const cells = env === 'cases' ? rows.map((r) => r.slice(0, 2)) : rows;
    return {
      code: `\\begin{${env}}\n${cells.map((r) => `  ${row(r)}`).join(' \\\\\n')}\n\\end{${env}}`,
      math: true,
    };
  }
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const colSpec = spec.borders === 'all' ? `|${Array(cols).fill(spec.align).join('|')}|` : Array(cols).fill(spec.align).join('');
  const lines: string[] = [];
  if (spec.borders !== 'none') lines.push('  \\hline');
  rows.forEach((r, i) => {
    const full = [...r, ...Array(cols - r.length).fill('')];
    const rule = spec.borders === 'all' || (spec.borders === 'header' && (i === 0 || i === rows.length - 1)) ? ' \\hline' : '';
    lines.push(`  ${row(full)} \\\\${rule}`);
  });
  const tabular = `\\begin{tabular}{${colSpec}}\n${lines.join('\n')}\n\\end{tabular}`;
  const caption = spec.caption?.trim();
  const code = caption
    ? `\\begin{table}[h]\n\\centering\n${tabular}\n\\caption{${caption}}\n\\end{table}`
    : `\\begin{center}\n${tabular}\n\\end{center}`;
  return { code, math: false };
}
