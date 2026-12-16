/**
 * What the open editor tells side panels (the outline, the word count) without re-rendering
 * the whole editor page on every key press: the panels subscribe and read what they need.
 */
export interface EditorSnapshot {
  /** The whole text (read lazily: large books). */
  text(): string;
  /** 1-based line of the cursor. */
  line: number;
  /** Grows with every change of the text. */
  version: number;
}

export interface EditorEvents {
  emit(s: EditorSnapshot): void;
  current(): EditorSnapshot | null;
  subscribe(fn: () => void): () => void;
}

export function createEditorEvents(): EditorEvents {
  let snap: EditorSnapshot | null = null;
  const listeners = new Set<() => void>();
  return {
    emit(s) {
      snap = s;
      for (const fn of listeners) fn();
    },
    current: () => snap,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
