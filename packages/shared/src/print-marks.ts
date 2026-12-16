import { coverGeometry, type CoverSpec } from './cover.js';
import { escapeLatex } from './page-design.js';

/** Margin around each page for the marks, mm. */
export const PRINT_SLUG_MM = 12;

/**
 * A XeLaTeX document that puts every page of `pdf` (a file next to it) on a page 12 mm larger on
 * each side, with crop marks at the trim corners, the book name and page number in the margin, and
 * the TrimBox / BleedBox set to the page, as a printing house asks for.
 */
export function printMarksTex(pdf: string, title: string): string {
  const name = escapeLatex(title.slice(0, 120));
  return String.raw`\documentclass{article}
\usepackage{graphicx}
\usepackage{eso-pic}
\usepackage{fontspec}
\setsansfont{Noto Sans}
\pagestyle{empty}
\makeatletter
\newcount\ovspages \ovspages=\XeTeXpdfpagecount "${pdf}"\relax
\sbox0{\includegraphics[page=1]{${pdf}}}
\newdimen\ovsw \ovsw=\wd0
\newdimen\ovsh \ovsh=\ht0
\newdimen\ovss \ovss=${PRINT_SLUG_MM}mm
\paperwidth=\dimexpr\ovsw+2\ovss\relax
\paperheight=\dimexpr\ovsh+2\ovss\relax
\pdfpagewidth=\paperwidth \pdfpageheight=\paperheight
\textwidth=\paperwidth \textheight=\paperheight
\oddsidemargin=-1in \evensidemargin=-1in \topmargin=-1in
\headheight=0pt \headsep=0pt \footskip=0pt \parindent=0pt
\newcommand\ovsbp[1]{\strip@pt\dimexpr#1*7200/7227\relax}
% A mark: 8 mm long, 3 mm away from the trim.
\newcommand\ovsh@mark[2]{\put(\LenToUnit{#1},\LenToUnit{#2}){\rule{8mm}{0.25pt}}}
\newcommand\ovsv@mark[2]{\put(\LenToUnit{#1},\LenToUnit{#2}){\rule{0.25pt}{8mm}}}
\newcount\ovsi
\begin{document}
\ovsi=0
\loop\advance\ovsi by 1
\AddToShipoutPictureBG*{%
  \put(\LenToUnit{\ovss},\LenToUnit{\ovss}){\includegraphics[page=\the\ovsi]{${pdf}}}%
  \ovsh@mark{\dimexpr\ovss-11mm\relax}{\ovss}%
  \ovsh@mark{\dimexpr\ovss-11mm\relax}{\dimexpr\ovss+\ovsh\relax}%
  \ovsh@mark{\dimexpr\ovss+\ovsw+3mm\relax}{\ovss}%
  \ovsh@mark{\dimexpr\ovss+\ovsw+3mm\relax}{\dimexpr\ovss+\ovsh\relax}%
  \ovsv@mark{\ovss}{\dimexpr\ovss-11mm\relax}%
  \ovsv@mark{\dimexpr\ovss+\ovsw\relax}{\dimexpr\ovss-11mm\relax}%
  \ovsv@mark{\ovss}{\dimexpr\ovss+\ovsh+3mm\relax}%
  \ovsv@mark{\dimexpr\ovss+\ovsw\relax}{\dimexpr\ovss+\ovsh+3mm\relax}%
  \put(\LenToUnit{\dimexpr\ovss+4mm\relax},\LenToUnit{4mm}){\sffamily\fontsize{6}{7}\selectfont ${name} \textemdash\ \the\ovsi}%
}%
\special{pdf:put @thispage << /TrimBox [\ovsbp\ovss\space\ovsbp\ovss\space\ovsbp{\dimexpr\ovss+\ovsw\relax}\space\ovsbp{\dimexpr\ovss+\ovsh\relax}] /BleedBox [\ovsbp\ovss\space\ovsbp\ovss\space\ovsbp{\dimexpr\ovss+\ovsw\relax}\space\ovsbp{\dimexpr\ovss+\ovsh\relax}] >>}%
\null\newpage
\ifnum\ovsi<\ovspages\repeat
\end{document}
`;
}

/**
 * A XeLaTeX document of the cover PDF (`pdf`, next to it) with its guides drawn over it: the trim
 * (blue), the bleed or turn-in (red, dashed), the folds of the spine and hinges (magenta), the
 * safe area 10 mm inside the trim and the folds (green, dotted), each named in the margin. For
 * placing things in CorelDRAW; not for print.
 */
export function coverGuidesTex(pdf: string, spec: CoverSpec): string {
  const g = coverGeometry(spec);
  const r = (v: number) => Math.round(v * 10) / 10;
  const left = g.back;
  const right = g.front + g.panel.w;
  const top = g.top;
  const bottom = g.top + g.panel.h;
  const backEnd = g.back + g.panel.w;
  const folds = g.spine > 0 ? [g.spineX, g.spineX + g.spine] : [g.spineX];
  if (g.hinge) folds.push(backEnd, g.front);
  const hard = spec.binding === 'qattiq';
  const safe = [
    [left + 10, backEnd - 10],
    [g.front + 10, right - 10],
  ];
  const lines = [
    // Bleed / turn-in.
    `\\draw[red,dashed,line width=0.4pt] (${r(left - g.edge)},${r(top - g.edge)}) rectangle (${r(right + g.edge)},${r(bottom + g.edge)});`,
    // Trim.
    `\\draw[blue,line width=0.5pt] (${r(left)},${r(top)}) rectangle (${r(right)},${r(bottom)});`,
    ...folds.map((x) => `\\draw[magenta,line width=0.5pt] (${r(x)},${r(top - g.edge)}) -- (${r(x)},${r(bottom + g.edge)});`),
    ...safe.map(([a, b]) => `\\draw[green!50!black,dotted,line width=0.5pt] (${r(a!)},${r(top + 10)}) rectangle (${r(b!)},${r(bottom - 10)});`),
    `\\node[anchor=south west,blue] at (${r(left)},${r(g.slug - 1)}) {Kesiş çizig'i (${r(g.panel.w * 2 + g.spine + 2 * g.hinge)} × ${r(g.panel.h)} mm)};`,
    `\\node[anchor=south east,red] at (${r(right)},${r(g.slug - 1)}) {${hard ? `Qayrilma (${r(g.edge)} mm)` : `Bleed (${r(g.edge)} mm)`}};`,
    `\\node[anchor=north,magenta] at (${r(g.spineX + g.spine / 2)},${r(bottom + g.edge + 1)}) {${g.spine > 0 ? `Umurtqa ${r(g.spine)} mm` : 'Bukliş'}};`,
    `\\node[anchor=north west,green!50!black] at (${r(left)},${r(bottom + g.edge + 1)}) {Xavfsiz hudud: çetdan 10 mm};`,
  ];
  return String.raw`\documentclass{article}
\usepackage{graphicx}
\usepackage{eso-pic}
\usepackage{tikz}
\usepackage{fontspec}
\setsansfont{Noto Sans}
\usepackage[paperwidth=${g.page.w}mm,paperheight=${g.page.h}mm,margin=0mm]{geometry}
\pagestyle{empty}
\begin{document}
\AddToShipoutPictureBG*{%
  \AtPageLowerLeft{\includegraphics[width=\paperwidth,height=\paperheight]{${pdf}}}%
  \AtPageUpperLeft{\begin{tikzpicture}[overlay,x=1mm,y=-1mm,font=\sffamily\fontsize{7}{8}\selectfont]
${lines.join('\n')}
\end{tikzpicture}}%
}%
\null
\end{document}
`;
}
