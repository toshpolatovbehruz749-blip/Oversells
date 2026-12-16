import { describe, expect, it } from 'vitest';
import {
  defaultPageDesign,
  estimatePages,
  formulaText,
  graphicsDocument,
  idmlToLatex,
  latexToBlocks,
  pageSetupFromLatex,
  parseFontList,
  parseXml,
  projectToIdml,
  snippetSizes,
  type PageDesignSpec,
  type TableRun,
} from '../src/index.js';

const MAIN = String.raw`\documentclass[11pt,twoside]{book}
\usepackage[paperwidth=145mm,paperheight=200mm,inner=18mm,outer=14mm,top=16mm,bottom=20mm]{geometry}
\usepackage{fontspec}
\setmainfont{Noto Serif}
\usepackage{sahifa}
\begin{document}
\chapter{Qishloq tongi}
Tong otar-otmas % izoh, ko'rinmaydi
qishloq uygʻondi --- \textbf{qalin} va \emph{kursiv} soʻz, 50\% \& narsa.\footnote{Izoh matni.}

\begin{uslub}{iqtibos}
Oʻz yurtingni sevmoq.
\end{uslub}

Formula $a^2+b^2=c^2$ va \matnuslubi{urgu}{muhim soʻz}.
\section{Daryo boʻyida}
\begin{itemize}
\item birinchi
\item ikkinchi
\end{itemize}
\rasmramka[en=60mm]{rasmlar/daryo.png}{Daryo manzarasi}
\input{boblar/ikki}
\end{document}
`;
const IKKI = String.raw`\chapter{Ikkinchi bob}
\begin{tikzpicture}\draw (0,0)--(1,1);\end{tikzpicture}
Oxirgi xatboshi.`;
const read = (p: string) => (p === 'boblar/ikki.tex' ? IKKI : null);

const design = (): PageDesignSpec => {
  const d = defaultPageDesign('Ona yurt');
  d.paragraphStyles = [
    { id: 'iqtibos', name: 'Iqtibos', italic: true, leftIndent: 10, size: 10, leading: 13, color: '1F3A5F' },
    { id: 'sarlavha', name: 'Bob sarlavhasi', heading: 1, size: 20, bold: true, align: 'center' },
  ];
  d.characterStyles = [{ id: 'urgu', name: 'Urgʻu', italic: true, color: 'C0392B' }];
  return d;
};

describe('LaTeX to paragraphs', () => {
  const r = latexToBlocks(MAIN, read);

  it('finds headings, styles, lists, pictures and the files it inputs', () => {
    expect(r.chapters).toBe(true);
    const kinds = r.blocks.map((b) => (b.kind === 'heading' ? `h${b.level}` : b.kind === 'style' ? `style:${b.style}` : b.kind));
    expect(kinds).toEqual(['h1', 'body', 'style:iqtibos', 'body', 'h2', 'list', 'list', 'body', 'caption', 'h1', 'body', 'body']);
    expect(r.pictures).toEqual(['rasmlar/daryo.png']);
    expect(r.formulas).toBe(1);
    expect(r.drawings).toBe(1);
  });

  it('keeps the text with its marks, and drops comments', () => {
    const body = r.blocks[1]!;
    const text = body.runs.map((x) => (x.type === 'text' ? x.text : x.type === 'footnote' ? '[fn]' : '')).join('');
    expect(text).toBe('Tong otar-otmas qishloq uygʻondi — qalin va kursiv soʻz, 50% & narsa.[fn]');
    expect(body.runs).toContainEqual({ type: 'text', text: 'qalin', bold: true });
    expect(body.runs).toContainEqual({ type: 'text', text: 'kursiv', italic: true });
    const fn = body.runs.find((x) => x.type === 'footnote');
    expect(fn).toMatchObject({ paragraphs: [{ runs: [{ type: 'text', text: 'Izoh matni.' }] }] });
    const formula = r.blocks[3]!.runs;
    expect(formula).toContainEqual({ type: 'text', text: 'a²+b²=c²', formula: true });
    expect(formula).toContainEqual({ type: 'text', text: 'muhim soʻz', charStyle: 'urgu' });
    expect(r.blocks[5]!.runs[0]).toMatchObject({ text: '•\tbirinchi' });
    expect(r.blocks[7]!.runs[0]).toEqual({ type: 'picture', file: 'rasmlar/daryo.png', widthMm: 60 });
  });

  it('reads the page setup from the preamble', () => {
    expect(pageSetupFromLatex(MAIN)).toMatchObject({ widthMm: 145, heightMm: 200, inner: 18, outer: 14, top: 16, bottom: 20, facing: true, fontSize: 11, mainFont: 'Noto Serif' });
    expect(pageSetupFromLatex('\\documentclass[a5paper]{article}\\begin{document}x')).toMatchObject({ widthMm: 148, heightMm: 210, facing: false, fontSize: 10 });
  });
});

describe('IDML export', () => {
  const picture = (p: string) => (p === 'rasmlar/daryo.png' ? { uri: 'file:Links/daryo.png', widthPx: 1200, heightPx: 800, ppi: 300, format: 'png' as const } : null);
  const r = projectToIdml({ title: 'Ona yurt', mainTex: MAIN, readFile: read, design: design(), pages: 12, picture });

  it('writes well-formed parts that the designmap lists', () => {
    expect(r.parts.mimetype).toBe('application/vnd.adobe.indesign-idml-package');
    for (const [path, xml] of Object.entries(r.parts)) if (path.endsWith('.xml')) expect(() => parseXml(xml), path).not.toThrow();
    const dm = r.parts['designmap.xml']!;
    for (const src of dm.matchAll(/src="([^"]+)"/g)) expect(r.parts[src[1]!], src[1]).toBeDefined();
    expect(r.pages).toBeGreaterThanOrEqual(12);
    expect(r.warnings).toEqual(expect.arrayContaining([{ kind: 'formulas', count: 1 }, { kind: 'drawings', count: 1 }]));
  });

  it('threads one story through a frame on every page', () => {
    const spreads = Object.entries(r.parts).filter(([p]) => p.startsWith('Spreads/')).map(([, x]) => x).join('');
    const frames = [...spreads.matchAll(/<TextFrame Self="([^"]+)" ParentStory="([^"]+)" PreviousTextFrame="([^"]+)" NextTextFrame="([^"]+)"/g)];
    expect(frames).toHaveLength(r.pages);
    expect(new Set(frames.map((f) => f[2])).size).toBe(1);
    expect(frames[0]![3]).toBe('n');
    expect(frames.at(-1)![4]).toBe('n');
    for (let i = 1; i < frames.length; i++) expect(frames[i]![3]).toBe(frames[i - 1]![1]);
    expect(r.parts['Resources/Preferences.xml']).toContain('PagesPerDocument="1"');
  });

  it('puts running heads with a page number and the chapter variable on the masters', () => {
    const masters = Object.entries(r.parts).filter(([p]) => p.startsWith('MasterSpreads/'));
    expect(masters).toHaveLength(design().masters.length);
    const stories = Object.values(r.parts).join('');
    expect(stories).toContain('<?ACE 18?>');
    expect(r.parts['designmap.xml']).toContain('VariableType="MatchParagraphStyleType"');
  });

  it('links the picture with its size from the pixels and ppi', () => {
    const story = Object.entries(r.parts).find(([p, x]) => p.startsWith('Stories/') && x.includes('<Rectangle'))![1];
    expect(story).toContain('LinkResourceURI="file:Links/daryo.png"');
    // 1200 px at 300 ppi = 288 pt wide; the frame is 60 mm = 170.08 pt.
    expect(story).toMatch(/Right="288" Bottom="192"/);
    expect(story).toMatch(/ItemTransform="0\.59\d* 0 0 0\.59\d* 0 0"/);
  });

  it('comes back through the IDML import with its text, styles and page', () => {
    const back = idmlToLatex(r.parts, 'Ona yurt');
    const tex = back.mainTex;
    expect(tex).toContain('\\section{Qishloq tongi}');
    expect(tex).toContain('\\subsection{Daryo boʻyida}');
    expect(tex).toContain('qalin');
    expect(tex).toContain('\\footnote{Izoh matni.}');
    expect(tex).toContain('Oxirgi xatboshi.');
    // Running heads are not body text.
    expect(tex).not.toMatch(/Ona yurt\s*\n\n.*Qishloq tongi[\s\S]*Ona yurt$/);
    const styles = Object.fromEntries(back.design.paragraphStyles.map((s) => [s.name, s]));
    expect(styles['Iqtibos']).toMatchObject({ italic: true, leftIndent: 10, size: 10, leading: 13, color: '1F3A5F' });
    expect(styles['Sarlavha 1']).toMatchObject({ heading: 1, size: 20, bold: true, align: 'center' });
    expect(back.design.characterStyles).toContainEqual(expect.objectContaining({ name: 'Urgʻu', italic: true, color: 'C0392B' }));
    expect(tex).toMatch(/\\begin\{uslub\}\{iqtibos\}\nOʻz yurtingni sevmoq\.\n\\end\{uslub\}/);
    expect(tex).toContain('paperwidth=145mm,paperheight=200mm');
    expect(back.design.page).toMatchObject({ inner: 18, outer: 14, top: 16, bottom: 20 });
    expect(back.warnings).toContainEqual({ kind: 'picture', name: 'daryo.png' });
  });

  it('puts a picture back in its place when its file came with the IDML', () => {
    const back = idmlToLatex(r.parts, 'Ona yurt', { picture: (n) => (n === 'daryo.png' ? 'rasmlar/daryo.png' : null) });
    // 60 mm wide frame (\\rasmramka[en=60mm]).
    expect(back.mainTex).toContain('\\includegraphics[width=60mm]{rasmlar/daryo.png}');
    expect(back.mainTex).toContain('\\usepackage{graphicx}');
    expect(back.warnings.find((w) => w.kind === 'picture')).toBeUndefined();
    expect(back.mainTex).not.toContain('% Rasm');
  });

  it('notes a picture that is not in the project', () => {
    const r2 = projectToIdml({ title: 'X', mainTex: MAIN, readFile: read });
    expect(r2.warnings).toContainEqual({ kind: 'missingPicture', name: 'rasmlar/daryo.png' });
  });
});

describe('typography and ornaments in InDesign', () => {
  const styled = () => {
    const d = design();
    d.microtype = true;
    d.widowControl = true;
    d.chapterHeadOrnament = 'fleuron';
    d.chapterEndOrnament = 'stars';
    return d;
  };
  const r = projectToIdml({ title: 'Ona yurt', mainTex: MAIN, readFile: read, design: styled(), pages: 12 });
  const mainStory = () => Object.entries(r.parts).filter(([p]) => p.startsWith('Stories/')).map(([, x]) => x).find((x) => x.includes('Qishloq tongi'))!;

  it('sets the text as a book designer would', () => {
    const styles = r.parts['Resources/Styles.xml']!;
    const normal = /<ParagraphStyle Self="ParagraphStyle\/\$ID\/NormalParagraphStyle"[^>]*>/.exec(styles)![0];
    expect(normal).toContain('Composer="HL Composer"');
    expect(normal).toContain('MinimumWordSpacing="80"');
    expect(normal).toContain('MaximumWordSpacing="133"');
    expect(normal).toContain('HyphenateLadderLimit="2"');
    expect(normal).toContain('KeepFirstLines="2"');
    expect(normal).toContain('MaximumGlyphScaling="102"');
    expect(styles).toMatch(/Name="Sarlavha 1"[^>]*KerningMethod="\$ID\/Optical"/);
    expect(mainStory()).toContain('OpticalMarginAlignment="true"');
    // Without microtype: no optical margins, no glyph scaling.
    const plain = projectToIdml({ title: 'Ona yurt', mainTex: MAIN, readFile: read, design: design(), pages: 12 });
    expect(Object.values(plain.parts).join('')).toContain('OpticalMarginAlignment="false"');
    expect(plain.parts['Resources/Styles.xml']).not.toContain('MaximumGlyphScaling');
  });

  it('puts the chapter ornaments where sahifa.sty puts them', () => {
    const story = mainStory();
    const order = [...story.matchAll(/AppliedParagraphStyle="ParagraphStyle\/(?:Bezaklar%3a)?(Sarlavha 1|Bob bezagi [^"]+)"/g)].map((m) => m[1]);
    expect(order).toEqual([
      'Sarlavha 1',
      'Bob bezagi (sarlavha ostida)',
      'Bob bezagi (bob oxirida)',
      'Sarlavha 1',
      'Bob bezagi (sarlavha ostida)',
      'Bob bezagi (bob oxirida)',
    ]);
    expect(story).toContain('❧');
    expect(story).toContain('* * *');
    // The book ends with the ornament, with no empty paragraph after it.
    expect(story.trimEnd()).toMatch(/\*<\/Content><\/CharacterStyleRange><\/ParagraphStyleRange>\n<\/Story>/);
  });

  it('comes back from InDesign as settings, not text', () => {
    const back = idmlToLatex(r.parts, 'Ona yurt');
    expect(back.design).toMatchObject({ chapterHeadOrnament: 'fleuron', chapterEndOrnament: 'stars', microtype: true });
    expect(back.mainTex).not.toContain('❧');
    expect(back.design.paragraphStyles.map((s) => s.name).join()).not.toContain('bezagi');
  });

  it('draws the rule ornament as a 30 mm paragraph rule', () => {
    const d = design();
    d.chapterHeadOrnament = 'rule';
    const styles = projectToIdml({ title: 'Ona yurt', mainTex: MAIN, readFile: read, design: d, pages: 12 }).parts['Resources/Styles.xml']!;
    const rule = /<ParagraphStyle [^>]*Name="Bob bezagi \(sarlavha ostida\)"[^>]*>/.exec(styles)![0];
    expect(rule).toContain('RuleAbove="true"');
    // Column 145 − 18 − 14 = 113 mm; (113 − 30) / 2 = 41.5 mm = 117.64 pt each side.
    expect(rule).toMatch(/RuleAboveLeftIndent="117\.6\d*"/);
  });
});

describe('the style kit in InDesign', () => {
  const r = projectToIdml({ title: 'Ona yurt', mainTex: MAIN, readFile: read, design: design(), pages: 12 });
  const styles = r.parts['Resources/Styles.xml']!;

  it('keeps the headings on top and the other styles in folders', () => {
    expect(() => parseXml(styles)).not.toThrow();
    const groups = [...styles.matchAll(/<ParagraphStyleGroup Self="[^"]+" Name="([^"]+)">/g)].map((m) => m[1]);
    // The headings come before the first folder.
    expect(styles.indexOf('Name="Sarlavha 1"')).toBeLessThan(styles.indexOf('<ParagraphStyleGroup'));
    expect(groups).toEqual(['Matn', 'Izohlar', 'Jadvallar', 'Mundarija', 'Sahifa']);
    expect(styles).toContain('Self="ParagraphStyle/Matn%3aIqtibos" Name="Iqtibos"');
    expect(styles).toContain('Self="ParagraphStyle/Sarlavha 1" Name="Sarlavha 1"');
    // Every style a story uses is defined.
    const defined = new Set([...styles.matchAll(/<ParagraphStyle Self="([^"]+)"/g)].map((m) => m[1]));
    for (const x of Object.values(r.parts)) for (const m of x.matchAll(/AppliedParagraphStyle="([^"]+)"/g)) expect(defined.has(m[1]), m[1]).toBe(true);
  });

  it('has a table of contents style for the three heading levels', () => {
    expect(styles).toMatch(/<TOCStyle Self="TOCStyle\/Mundarija"[^>]*Title="Mundarija" TitleStyle="ParagraphStyle\/Mundarija%3aMundarija sarlavhasi"/);
    expect([...styles.matchAll(/<TOCStyleEntry Name="([^"]+)" FormatStyle="([^"]+)" Level="(\d)"/g)].map((m) => [m[1], m[2], m[3]])).toEqual([
      ['Sarlavha 1', 'ParagraphStyle/Mundarija%3aMundarija 1', '1'],
      ['Sarlavha 2', 'ParagraphStyle/Mundarija%3aMundarija 2', '2'],
      ['Sarlavha 3', 'ParagraphStyle/Mundarija%3aMundarija 3', '3'],
    ]);
    // A dotted leader to a right tab at the column's edge: 145 − 18 − 14 = 113 mm.
    expect(styles).toMatch(/Name="Mundarija 1"[\s\S]*?<Leader type="string">\. <\/Leader><Position type="unit">320\.3\d*<\/Position>/);
  });

  it('gives pictures and formulas their object styles', () => {
    expect(styles).toContain('<ObjectStyle Self="ObjectStyle/Formula" Name="Formula"');
    const picture = (p: string) => (p === 'rasmlar/daryo.png' ? { uri: 'file:Links/daryo.png', widthPx: 1200, heightPx: 800, ppi: 300, format: 'png' as const } : null);
    const withPic = projectToIdml({ title: 'Ona yurt', mainTex: MAIN, readFile: read, design: design(), pages: 12, picture });
    expect(Object.values(withPic.parts).join('')).toMatch(/<Rectangle [^>]*AppliedObjectStyle="ObjectStyle\/Rasm"/);
  });

  it('leaves its own table, contents and running head styles out of an import', () => {
    const back = idmlToLatex(r.parts, 'Ona yurt');
    const names = back.design.paragraphStyles.map((s) => s.name);
    expect(names).toContain('Iqtibos');
    for (const own of ['Jadval matni', 'Mundarija 1', 'Mundarija sarlavhasi', 'Sahifa yozuvi', 'Izoh', 'Roʻyxat', 'Kitob nomi']) expect(names).not.toContain(own);
    // Exported and imported again: no «Izoh 2».
    const again = idmlToLatex(projectToIdml({ title: 'Ona yurt', mainTex: back.mainTex, design: back.design, pages: 12 }).parts, 'Ona yurt');
    expect(again.design.paragraphStyles.map((s) => s.name).sort()).toEqual(names.sort());
  });
});

describe('formulas as text', () => {
  it('turns what has a plain form into characters and keeps the rest', () => {
    expect(formulaText('\\label{eq:a} x_{1,2} = \\frac{-b \\pm \\sqrt{D}}{2a}')).toBe('x_{1,2} = (-b ± √D)/2a');
    expect(formulaText('\\displaystyle\\int_0^1 x^2\\,dx = \\left. \\frac{x^3}{3}\\right|_0^1')).toBe('∫₀¹ x² dx = x³/3|₀¹');
    expect(formulaText('\\sin^2\\alpha+\\cos^2\\alpha=1')).toBe('sin²α+cos²α=1');
    expect(formulaText('D = b^2 - 4ac \\geq 0')).toBe('D = b² - 4ac ≥ 0');
    expect(formulaText('\\overline{AB}')).toBe('\\overline{AB}');
  });
});

describe('environments with names and titles', () => {
  it('drops a language argument and keeps a theorem title in bold', () => {
    const r = latexToBlocks('\\begin{document}\\begin{otherlanguage}{uzbekcyr}Кирилл матн\\end{otherlanguage}\n\n\\begin{teorema}[Viyet]Yigʻindi\\end{teorema}\\end{document}');
    expect(r.blocks.map((b) => b.runs)).toEqual([
      [{ type: 'text', text: 'Кирилл матн' }],
      [{ type: 'text', text: 'Viyet', bold: true }, { type: 'text', text: '. Yigʻindi' }],
    ]);
  });
});

describe('page estimate', () => {
  it('counts chapters on odd pages and long text', () => {
    const text = (n: number) => ({ kind: 'body' as const, runs: [{ type: 'text' as const, text: 'x'.repeat(n) }] });
    const h1 = { kind: 'heading' as const, level: 1 as const, runs: [{ type: 'text' as const, text: 'Bob' }] };
    const m = { lineChars: 60, lines: 30, chapters: true, oddChapters: true };
    // Two chapters of half a page each: pages 1, then 3 (odd) → 3 pages, with room to spare.
    expect(estimatePages([h1, text(600), h1, text(600)], m)).toBe(Math.ceil(3 * 1.15));
    expect(estimatePages([text(60 * 30 * 4)], m)).toBeGreaterThanOrEqual(4);
  });
});

describe('formulas and drawings as LaTeX-set pictures', () => {
  const TEX = String.raw`\documentclass[11pt]{article}
\usepackage{amsmath,tikz}
\begin{document}
Ildizlar $x_{1,2} = \frac{-b \pm \sqrt{D}}{2a}$ va yana $x^2$, keyin $x^2$.
\begin{equation}\label{eq:a} \int_0^1 x^2\,dx = \frac{1}{3} \end{equation}
\begin{align*} a &= b + c \\ d &= e \end{align*}
\begin{tikzpicture} \draw (0,0) -- (1,1); \end{tikzpicture}
\end{document}
`;

  it('collects each formula and drawing once, as a snippet of natural width', () => {
    const r = latexToBlocks(TEX, () => null, { graphics: true });
    expect(r.graphics!.map((g) => g.tex)).toEqual([
      '$x_{1,2} = \\frac{-b \\pm \\sqrt{D}}{2a}$',
      '$x^2$',
      '$\\displaystyle \\int_0^1 x^2\\,dx = \\frac{1}{3}$',
      '$\\displaystyle\\begin{aligned}a &= b + c \\\\ d &= e\\end{aligned}$',
      '\\begin{tikzpicture} \\draw (0,0) -- (1,1); \\end{tikzpicture}',
    ]);
    expect(r.graphics!.map((g) => g.kind)).toEqual(['formula', 'formula', 'formula', 'formula', 'drawing']);
    // Without the option nothing changes.
    expect(latexToBlocks(TEX).graphics).toBeUndefined();
  });

  it('makes one document with the book preamble and reads the sizes from its log', () => {
    const r = latexToBlocks(TEX, () => null, { graphics: true });
    const doc = graphicsDocument(TEX, r.graphics!);
    expect(doc.startsWith('\\documentclass[11pt]{article}\n\\usepackage{amsmath,tikz}')).toBe(true);
    expect(doc).toContain('\\usepackage[active,tightpage]{preview}');
    expect(doc.match(/\\begin\{preview\}/g)).toHaveLength(5);
    const sizes = snippetSizes('x\nOVS-SNIP 1 11.8097pt 3.776pt 65.77095pt\nOVS-SNIP 3 16.89317pt 9.9293pt 64.79076pt\n', 3);
    expect(sizes[0]!.width).toBeCloseTo(65.53, 1);
    expect(sizes[0]!.depth).toBeCloseTo(3.762, 2);
    expect(sizes[1]).toBeNull();
    expect(sizes[2]!.height).toBeCloseTo(16.83, 1);
  });

  it('places them inline from a page of the linked PDF, an inline formula on the baseline', () => {
    const graphic = (i: number) => (i === 1 ? null : { uri: 'file:Links/formulalar.pdf', page: i + 1, width: 60, height: 12, depth: 4 });
    const r = projectToIdml({ title: 'F', mainTex: TEX, graphic });
    const story = Object.entries(r.parts).find(([p, x]) => p.startsWith('Stories/') && x.includes('<PDF'))![1];
    expect(() => parseXml(story)).not.toThrow();
    expect(story).toContain('<PDFAttribute PageNumber="1" PDFCrop="CropMedia"');
    expect(story).toContain('<PDFAttribute PageNumber="5"');
    expect(story).not.toContain('PageNumber="2"');
    expect(story.match(/LinkResourceURI="file:Links\/formulalar\.pdf"/g)).toHaveLength(4);
    // Inline: lowered by its depth; displayed ones are not.
    expect(story.match(/AnchorYoffset="-4"/g)).toHaveLength(1);
    // $x^2$ had no picture: text, and the only formula warned about (twice: both places).
    expect(story).toContain('<Content>x²</Content>');
    expect(r.warnings).toContainEqual({ kind: 'formulas', count: 2 });
    expect(r.warnings.find((w) => w.kind === 'drawings')).toBeUndefined();
  });

  it('comes back from InDesign as the LaTeX it was', () => {
    const graphic = (i: number) => ({ uri: 'file:Links/formulalar.pdf', page: i + 1, width: 60, height: 12, depth: 4 });
    const back = idmlToLatex(projectToIdml({ title: 'F', mainTex: TEX, graphic }).parts, 'F');
    expect(back.mainTex).toContain('$x_{1,2} = \\frac{-b \\pm \\sqrt{D}}{2a}$');
    expect(back.mainTex).toContain('\\begin{equation}\\label{eq:a} \\int_0^1 x^2\\,dx = \\frac{1}{3} \\end{equation}');
    expect(back.mainTex).toContain('\\begin{align*} a &= b + c \\\\ d &= e \\end{align*}');
    expect(back.mainTex).toContain('\\begin{tikzpicture} \\draw (0,0) -- (1,1); \\end{tikzpicture}');
    expect(back.warnings.find((w) => w.kind === 'picture')).toBeUndefined();
    // Their PDF is not a picture to bring back.
    expect(back.links).not.toContain('formulalar.pdf');
  });
});

describe('tables as InDesign tables', () => {
  const TEX = String.raw`\documentclass{article}
\begin{document}
\begin{tabular}{|l|c|r|}
\hline
\textbf{Ism} & Yosh & Ball \\ \hline
Ali & 12 & 95,5 \\
\multicolumn{2}{|c|}{Jami} & 190 \\ \cline{2-3}
\multirow{2}{*}{Guruh} & a\&b & 1 \\
 & c & 2 \\ \hline
\end{tabular}

\begin{tabular}{p{4cm}l}
\toprule
Uzun matn katagi & x \\
\midrule
a & $y^2$ \\
\bottomrule
\end{tabular}
\end{document}
`;

  it('reads the grid, merged cells and rules of a tabular', () => {
    const t = latexToBlocks(TEX).blocks.flatMap((b) => b.runs).filter((r) => r.type === 'table') as TableRun[];
    expect(t).toHaveLength(2);
    expect(t[0]!.columns.map((c) => c.align)).toEqual(['left', 'center', 'right']);
    expect(t[0]!.rows).toBe(5);
    expect(t[0]!.vrules).toEqual([true, true, true, true]);
    expect(t[0]!.hrules[3]).toEqual([0, 0.4, 0.4]);
    expect(t[0]!.cells.find((c) => c.row === 2 && c.col === 0)).toMatchObject({ colSpan: 2, align: 'center' });
    expect(t[0]!.cells.find((c) => c.row === 3 && c.col === 0)).toMatchObject({ rowSpan: 2 });
    // The \multirow keeps its place in the row below empty: «c» is in the second column.
    expect(t[0]!.cells.find((c) => c.row === 4 && c.col === 0)).toBeUndefined();
    expect(t[0]!.cells.find((c) => c.row === 4 && c.col === 1)!.paragraphs).toEqual([[{ type: 'text', text: 'c' }]]);
    expect(t[1]!.columns[0]).toMatchObject({ align: 'justify', widthMm: 40 });
    expect(t[1]!.hrules.map((h) => h[0])).toEqual([0.8, 0.5, 0.8]);
  });

  it('writes them as InDesign tables with merged cells, strokes and widths', () => {
    const r = projectToIdml({ title: 'T', mainTex: TEX });
    expect(r.warnings.find((w) => w.kind === 'tables')).toBeUndefined();
    const story = Object.values(r.parts).find((x) => x.includes('<Table Self'))!;
    expect(() => parseXml(story)).not.toThrow();
    expect(story.match(/<Table Self/g)).toHaveLength(2);
    expect(story).toContain('BodyRowCount="5" ColumnCount="3"');
    expect(story).toMatch(/<Cell [^>]*Name="0:2" RowSpan="1" ColumnSpan="2"/);
    expect(story).toMatch(/<Cell [^>]*Name="0:3" RowSpan="2" ColumnSpan="1"/);
    // Covered places have no cell: 3 × 5 − 1 − 1.
    expect(story.slice(0, story.indexOf('</Table>')).match(/<Cell /g)).toHaveLength(13);
    // p{4cm}: 40 mm and the insets.
    expect(story).toContain('SingleColumnWidth="119.386"');
    expect(story).toContain('TopEdgeStrokeWeight="0.8"');
  });

  it('styles them: a booktabs head row repeats with its own cell style', () => {
    const r = projectToIdml({ title: 'T', mainTex: TEX });
    const story = Object.values(r.parts).find((x) => x.includes('<Table Self'))!;
    const [first, second] = story.split('</Table>');
    // \hline tables have no head row (every row has the same rule).
    expect(first).toContain('HeaderRowCount="0" FooterRowCount="0" BodyRowCount="5"');
    expect(first).not.toContain('Sarlavha katagi');
    expect(second).toContain('HeaderRowCount="1" FooterRowCount="0" BodyRowCount="1"');
    expect(second).toMatch(/<Cell [^>]*Name="0:0"[^>]*AppliedCellStyle="CellStyle\/Sarlavha katagi"/);
    expect(second).toMatch(/<Cell [^>]*Name="0:1"[^>]*AppliedCellStyle="CellStyle\/Oddiy katak"/);
    expect(story).toContain('AppliedTableStyle="TableStyle/Oversells jadval"');
    expect(story).toContain('AppliedParagraphStyle="ParagraphStyle/Jadvallar%3aJadval sarlavhasi"');
    const styles = r.parts['Resources/Styles.xml']!;
    expect(styles).toContain('HeaderRegionCellStyle="CellStyle/Sarlavha katagi" BodyRegionCellStyle="CellStyle/Oddiy katak"');
    expect(styles).toMatch(/<CellStyle Self="CellStyle\/Sarlavha katagi"[^>]*AppliedParagraphStyle="ParagraphStyle\/Jadvallar%3aJadval sarlavhasi"[^>]*FillTint="8"/);
  });

  it('comes back from InDesign as the same tabular', () => {
    const tex = idmlToLatex(projectToIdml({ title: 'T', mainTex: TEX }).parts, 'T').mainTex;
    expect(tex).toContain(
      [
        '\\begin{tabular}{|l|c|r|}',
        '\\hline',
        '\\textbf{Ism} & Yosh & Ball \\\\',
        '\\hline',
        'Ali & 12 & 95,5 \\\\',
        '\\multicolumn{2}{|c|}{Jami} & 190 \\\\',
        '\\cline{2-3}',
        '\\multirow{2}{*}{Guruh} & a\\&b & 1 \\\\',
        ' & c & 2 \\\\',
        '\\hline',
        '\\end{tabular}',
      ].join('\n'),
    );
    expect(tex).toContain('\\begin{tabular}{p{40mm}l}\n\\toprule');
    expect(tex).toContain('\\usepackage{multirow}');
    expect(tex).toContain('\\usepackage{booktabs}');
  });
});

describe('font list of the sandbox', () => {
  it('reads names and files, refusing paths', () => {
    expect(parseFontList('NotoSerif-Bold\tNotoSerif-Bold.ttf\nCMR10\t-\nEvil\t../../etc/x.ttf\n\n')).toEqual([
      { name: 'NotoSerif-Bold', file: 'NotoSerif-Bold.ttf' },
      { name: 'CMR10', file: null },
      { name: 'Evil', file: null },
    ]);
  });
});
