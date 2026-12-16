import { describe, expect, it } from 'vitest';
import { tableCode } from './table-code';

describe('tableCode', () => {
  it('builds a bordered table with a caption', () => {
    expect(tableCode({ kind: 'table', cells: [['x', 'y'], ['1', '2']], borders: 'all', align: 'c', caption: 'Qiymatlar' })).toEqual({
      code: '\\begin{table}[h]\n\\centering\n\\begin{tabular}{|c|c|}\n  \\hline\n  x & y \\\\ \\hline\n  1 & 2 \\\\ \\hline\n\\end{tabular}\n\\caption{Qiymatlar}\n\\end{table}',
      math: false,
    });
  });

  it('rules only around the header without vertical lines, padding short rows', () => {
    expect(tableCode({ kind: 'table', cells: [['a', 'b'], ['c'], ['d', 'e']], borders: 'header', align: 'l' }).code).toBe(
      '\\begin{center}\n\\begin{tabular}{ll}\n  \\hline\n  a & b \\\\ \\hline\n  c &  \\\\\n  d & e \\\\ \\hline\n\\end{tabular}\n\\end{center}',
    );
  });

  it('builds matrices and systems as formulas', () => {
    expect(tableCode({ kind: 'vmatrix', cells: [['1', '2'], ['3', '4']], borders: 'none', align: 'c' })).toEqual({
      code: '\\begin{vmatrix}\n  1 & 2 \\\\\n  3 & 4\n\\end{vmatrix}',
      math: true,
    });
    expect(tableCode({ kind: 'cases', cells: [['x+y=5', ''], ['x-y=1', 'x>0']], borders: 'none', align: 'c' }).code).toBe(
      '\\begin{cases}\n  x+y=5 &  \\\\\n  x-y=1 & x>0\n\\end{cases}',
    );
  });
});
