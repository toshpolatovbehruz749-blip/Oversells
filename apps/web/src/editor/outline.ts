/**
 * The document's structure for the «Mundarija» panel (parts, chapters, sections... and the
 * files pulled in with \input / \include) and the word count shown under it.
 */

export interface OutlineItem {
  /** 0 part, 1 chapter, 2 section, 3 subsection, 4 subsubsection, 5 paragraph; files take the next level. */
  level: number;
  title: string;
  /** 1-based line. */
  line: number;
  /** For \input / \include / \subfile: the file it pulls in, as written. */
  file?: string;
  /** Starred (unnumbered) heading. */
  starred?: boolean;
}

const LEVELS: Record<string, number> = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 };
const HEADING = /\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)\s*(?:\[[^\]]*\]\s*)?\{/g;
const FILE = /\\(input|include|subfile)\s*\{([^}]+)\}/g;
const DEFINITION = /\\(re)?newcommand|\\def\\|\\(New|Renew|Declare)DocumentCommand|\\titleformat|\\let\\/;

/** The line without its comment (an unescaped % and what follows). */
export function stripComment(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') {
      i++;
      continue;
    }
    if (line[i] === '%') return line.slice(0, i);
  }
  return line;
}

/** The text of a {group} that starts right after `open` (the index after "{"), or null if unbalanced. */
function group(text: string, open: number): string | null {
  let depth = 1;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(open, i);
  }
  return null;
}

/** A heading's LaTeX made readable: commands dropped, their arguments kept. */
export function plainTitle(tex: string): string {
  return tex
    .replace(/\\(label|index|footnote)\s*\{[^}]*\}/g, '')
    .replace(/\\\\|\\newline/g, ' ')
    .replace(/~/g, ' ')
    .replace(/\\([&%$#_{}])/g, '$1')
    .replace(/\\[A-Za-z]+\*?\s*(\[[^\]]*\])?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function outline(text: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  const lines = text.split('\n');
  let inVerbatim = false;
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n]!;
    if (/\\begin\{(verbatim|lstlisting|minted|comment)\}/.test(raw)) inVerbatim = true;
    if (inVerbatim) {
      if (/\\end\{(verbatim|lstlisting|minted|comment)\}/.test(raw)) inVerbatim = false;
      continue;
    }
    const line = stripComment(raw);
    if (!line.includes('\\') || DEFINITION.test(line)) continue;
    const found: Array<{ at: number; item: OutlineItem }> = [];
    for (const m of line.matchAll(HEADING)) {
      // A title may run over the next lines: \section{Long
      //   title}
      const rest = [line.slice(m.index! + m[0].length), ...lines.slice(n + 1, n + 4).map(stripComment)].join(' ');
      const body = group(rest, 0);
      if (body === null) continue;
      found.push({ at: m.index!, item: { level: LEVELS[m[1]!]!, title: plainTitle(body), line: n + 1, ...(m[2] ? { starred: true } : {}) } });
    }
    for (const m of line.matchAll(FILE)) {
      const file = m[2]!.trim();
      found.push({ at: m.index!, item: { level: -1, title: file, line: n + 1, file } });
    }
    found.sort((a, b) => a.at - b.at);
    for (const f of found) items.push(f.item);
  }
  // Files sit one level under the heading before them.
  let last = 0;
  for (const it of items) {
    if (it.level === -1) it.level = Math.min(last + 1, 5);
    else last = it.level;
  }
  return items;
}

/** Finds the project file an \input{...} means: as written, with .tex, relative to the root. */
export function resolveInput(name: string, paths: string[]): string | undefined {
  const clean = name.replace(/^\.\//, '');
  return paths.find((p) => p === clean) ?? paths.find((p) => p === `${clean}.tex`);
}

export interface TextStats {
  words: number;
  formulas: number;
  /** Letters, digits and spaces of the readable text. */
  characters: number;
}

/** Commands whose arguments are not words of the text. */
const NO_TEXT_ARGS =
  /\\(label|ref|eqref|pageref|autoref|cref|Cref|cite\w*|includegraphics|input|include|subfile|usepackage|documentclass|begin|end|vspace\*?|hspace\*?|setlength|addtolength|setcounter|newcommand|renewcommand|bibliography\w*|url|href|color|textcolor|pagestyle|thispagestyle|geometry|definecolor|hypersetup|graphicspath|tikzset|pgfplotsset)\s*(\[[^\]]*\])?(\{[^{}]*\})*/g;

/** Words in the text: comments, the preamble, commands and formulas left out; formulas counted apart. */
export function textStats(text: string): TextStats {
  let s = text
    .split('\n')
    .map(stripComment)
    .join('\n');
  const begin = s.indexOf('\\begin{document}');
  if (begin !== -1) s = s.slice(begin + '\\begin{document}'.length);
  const end = s.indexOf('\\end{document}');
  if (end !== -1) s = s.slice(0, end);
  let formulas = 0;
  const count = () => {
    formulas++;
    return ' ';
  };
  s = s
    .replace(/\\begin\{(tikzpicture|axis)\}[\s\S]*?\\end\{\1\}/g, ' ')
    .replace(/\\begin\{(equation|align|gather|multline|flalign|eqnarray|displaymath|math)(\*?)\}[\s\S]*?\\end\{\1\2\}/g, count)
    .replace(/\$\$[\s\S]*?\$\$/g, count)
    .replace(/\\\[[\s\S]*?\\\]/g, count)
    .replace(/\\\([\s\S]*?\\\)/g, count)
    .replace(/(^|[^\\])\$(?:[^$\\]|\\[\s\S])+\$/g, (_m, pre: string) => (count(), `${pre} `))
    .replace(NO_TEXT_ARGS, ' ')
    .replace(/\\[A-Za-z]+\*?/g, ' ')
    .replace(/\\./g, ' ')
    .replace(/[{}[\]&~]/g, ' ');
  const words = s.match(/[\p{L}\p{N}][\p{L}\p{N}ʻʼ'’-]*/gu) ?? [];
  const characters = s.replace(/\s+/g, ' ').trim().length;
  return { words: words.length, formulas, characters };
}
