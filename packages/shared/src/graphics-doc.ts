import type { GraphicSnippet } from './latex-blocks.js';

/**
 * Formulas and drawings of a book set by LaTeX itself, for programs that cannot read LaTeX
 * (InDesign): one document with the book's own preamble (its fonts, sizes, macros, design) and
 * every snippet on a page of its own, cut to its box by the preview package. Each is measured
 * in a box first and its height, depth and width written to the log, so a formula can sit on
 * the text baseline.
 */

export interface SnippetSize {
  /** Points (1/72 in, as InDesign measures). */
  height: number;
  depth: number;
  width: number;
}

/** The book's preamble with preview loaded last, then every snippet in a preview environment. */
export function graphicsDocument(mainTex: string, snippets: GraphicSnippet[]): string {
  const begin = mainTex.indexOf('\\begin{document}');
  const preamble = begin === -1 ? '\\documentclass{article}\n' : mainTex.slice(0, begin);
  return [
    preamble.trimEnd(),
    '% Oversells: formulas and drawings for InDesign, one per page.',
    '\\usepackage[active,tightpage]{preview}',
    '\\setlength\\PreviewBorder{0pt}',
    '\\begin{document}',
    // Each snippet measured in a box first; the sizes go into the log (OVS-SNIP n height depth width).
    '\\newsavebox\\ovssnippet',
    ...snippets.map(
      (s, i) =>
        `\\begin{preview}\\sbox\\ovssnippet{${s.tex}}\\typeout{OVS-SNIP ${i + 1} \\the\\ht\\ovssnippet\\space\\the\\dp\\ovssnippet\\space\\the\\wd\\ovssnippet}\\usebox\\ovssnippet\\end{preview}`,
    ),
    '\\end{document}',
    '',
  ].join('\n');
}

const PT = 72 / 72.27;

/** Sizes of the snippets from the log lines OVS-SNIP (TeX points), in order; null when missing. */
export function snippetSizes(log: string, count: number): Array<SnippetSize | null> {
  const sizes: Array<SnippetSize | null> = Array.from({ length: count }, () => null);
  for (const m of log.matchAll(/OVS-SNIP (\d+) (-?[\d.]+)pt (-?[\d.]+)pt (-?[\d.]+)pt/g)) {
    const i = Number(m[1]) - 1;
    if (i < 0 || i >= count) continue;
    sizes[i] = { height: Number(m[2]) * PT, depth: Number(m[3]) * PT, width: Number(m[4]) * PT };
  }
  return sizes;
}
