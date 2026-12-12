import { useEffect, useRef } from 'react';
import { loadKatex, mathRanges } from '../editor/math-preview';

/** Numbers that change per variant (\son{...}) show as a box with the formula. */
const MACROS = { '\\son': '\\boxed{\\mathtt{#1}}' };

/** Text with $...$ formulas drawn by KaTeX (plain text until KaTeX has loaded). */
export function MathText({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let live = true;
    void loadKatex().then((katex) => {
      const el = ref.current;
      if (!live || !el) return;
      el.textContent = '';
      let last = 0;
      for (const r of mathRanges(text)) {
        el.append(text.slice(last, r.from));
        const span = document.createElement('span');
        katex.render(r.tex, span, { displayMode: false, throwOnError: false, strict: 'ignore', trust: false, macros: { ...MACROS } });
        el.append(span);
        last = r.to;
      }
      el.append(text.slice(last));
    });
    return () => {
      live = false;
    };
  }, [text]);
  return (
    <span ref={ref} className={className}>
      {text}
    </span>
  );
}
