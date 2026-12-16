import { describe, expect, it } from 'vitest';
import { outline, plainTitle, resolveInput, textStats } from './outline';

const r = String.raw;

describe('outline', () => {
  it('lists headings and included files with levels and lines', () => {
    const doc = [
      r`\documentclass{book}`,
      r`\newcommand{\mavzu}[1]{\section{#1}}`,
      r`\begin{document}`,
      r`\chapter{Sonlar \textbf{olami}}\label{ch:son}`,
      r`\section*{Kirish}`,
      r`% \section{Eski}`,
      r`\input{boblar/bob1}`,
      r`\subsection[Qisqa]{Uzun`,
      r`  sarlavha}`,
      r`\begin{verbatim}`,
      r`\section{Kod}`,
      r`\end{verbatim}`,
      r`\section{Foiz 50\%} % izoh`,
      r`\end{document}`,
    ].join('\n');
    expect(outline(doc)).toEqual([
      { level: 1, title: 'Sonlar olami', line: 4 },
      { level: 2, title: 'Kirish', line: 5, starred: true },
      { level: 3, title: 'boblar/bob1', line: 7, file: 'boblar/bob1' },
      { level: 3, title: 'Uzun sarlavha', line: 8 },
      { level: 2, title: 'Foiz 50%', line: 13 },
    ]);
  });

  it('keeps formulas readable in titles', () => {
    expect(plainTitle(r`Kvadrat tenglama $ax^2+bx+c=0$~va \emph{Viet}`)).toBe('Kvadrat tenglama $ax^2+bx+c=0$ va Viet');
  });

  it('finds the file an \\input means', () => {
    const paths = ['main.tex', 'boblar/bob1.tex', 'rasm.tex'];
    expect(resolveInput('boblar/bob1', paths)).toBe('boblar/bob1.tex');
    expect(resolveInput('./rasm.tex', paths)).toBe('rasm.tex');
    expect(resolveInput('yoq', paths)).toBeUndefined();
  });
});

describe('textStats', () => {
  it('counts words of the text, not commands, the preamble or formulas', () => {
    const doc = [
      r`\documentclass{article}\usepackage{amsmath}`,
      r`\begin{document}`,
      r`\section{Pifagor teoremasi}\label{sec:p}`,
      r`Toʻgʻri burchakli uchburchakda $a^2+b^2=c^2$ boʻladi. % izoh soʻzlari`,
      r`\begin{equation} S = \frac{ab}{2} \end{equation}`,
      r`\includegraphics[width=3cm]{rasm1} \textbf{Misol} \ref{sec:p}.`,
      r`\end{document}`,
    ].join('\n');
    expect(textStats(doc)).toMatchObject({ words: 7, formulas: 2 });
  });
});
