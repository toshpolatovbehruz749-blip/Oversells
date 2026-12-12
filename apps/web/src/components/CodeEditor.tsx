import { isPicture } from '../images/prepare';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Compartment, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  type DecorationSet,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import {
  StreamLanguage,
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import {
  autocompletion,
  snippet,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import type { FileSession } from '../collab/session';
import type { SpellLanguage } from '@oversells/shared';
import type { SpellClient } from '../spell/client';
import { spellcheck, type SpellMenuRequest } from '../spell/extension';
import { inMath, latexCompletions } from '../editor/latex-completions';
import { mathPreview } from '../editor/math-preview';
import { referenceCompletions, type ProjectRefs } from '../editor/references';
import type { EditorEvents } from '../editor/events';
import { oneDark } from '@codemirror/theme-one-dark';

export interface CodeEditorHandle {
  /** Moves the cursor to the given 1-based line and focuses the editor. */
  gotoLine(line: number): void;
  /** Selects and shows a character range. */
  showRange(from: number, to: number): void;
  /** Current main selection. */
  selection(): { from: number; to: number };
  /** 1-based line of the cursor. */
  cursorLine(): number;
  /** Replaces [from, to) if it still contains `expected`; returns false otherwise. */
  replaceRange(from: number, to: number, text: string, expected?: string): boolean;
  /** Inserts text at the cursor (replacing the selection). */
  insertAtCursor(text: string): void;
  /** Applies non-overlapping edits in one step if the text is still `expected`. */
  applyEdits(edits: { from: number; to: number; insert: string }[], expected: string): boolean;
  /** The whole document text. */
  text(): string;
  /**
   * Puts in a formula piece (snippet syntax: #{} is a place to type, Tab goes to the next);
   * opens $…$ around it when the cursor is in text, or \[…\] for a multi-line piece.
   */
  insertMath(template: string): void;
}

/** A comment range to highlight. */
export interface CommentRange {
  id: string;
  from: number;
  to: number;
  active: boolean;
}

interface Props {
  /** The collaboratively edited file (Y.Text + provider). Remount the component per file. */
  session: FileSession;
  /** Viewers get a read-only editor. */
  readOnly?: boolean;
  comments: CommentRange[];
  /** Spell checking (fixed for the component's lifetime; remount to change the language). */
  spell?: { client: SpellClient; language: SpellLanguage; onMenu(r: SpellMenuRequest): void };
  onCommentClick?(id: string): void;
  onCompile(): void;
  /** Pictures dropped or pasted into the text, with the position they go to. */
  onPictures?(files: File[], pos: number): void;
  /** Tells side panels (outline, word count) about changes and the cursor line. */
  events?: EditorEvents;
  /** \label names and .bib keys of the project's other files, for \ref{ and \cite{. */
  refs?(): ProjectRefs;
  /** Dark colours for the code. */
  dark?: boolean;
}

const NO_REFS: ProjectRefs = { labels: [], citations: [] };
const themeSlot = new Compartment();

const setComments = StateEffect.define<CommentRange[]>();

/** Comment highlights; mapped through edits until the next refresh from Yjs positions. */
const commentField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setComments)) continue;
      const len = tr.state.doc.length;
      deco = Decoration.set(
        e.value
          .filter((r) => r.to > r.from && r.to <= len)
          .map((r) =>
            Decoration.mark({
              class: r.active ? 'cm-comment cm-comment-active' : 'cm-comment',
              attributes: { 'data-comment-id': r.id },
            }).range(r.from, r.to),
          ),
        true,
      );
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function extensions(
  props: Props,
  handlers: { current: Pick<Props, 'onCompile' | 'onCommentClick' | 'spell' | 'onPictures' | 'readOnly' | 'events' | 'refs'> },
): Extension[] {
  const { session, readOnly = false } = props;
  return [
    ...(readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    foldGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    bracketMatching(),
    closeBrackets(),
    autocompletion({
      override: [referenceCompletions(() => handlers.current.refs?.() ?? NO_REFS), latexCompletions],
      icons: false,
      maxRenderedOptions: 60,
    }),
    mathPreview(),
    themeSlot.of(props.dark ? oneDark : []),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    StreamLanguage.define(stex),
    EditorView.lineWrapping,
    commentField,
    EditorView.updateListener.of((u) => {
      if (u.docChanged || u.selectionSet) emit(u.view, handlers.current.events, u.docChanged);
    }),
    ...(props.spell ? [spellcheck(props.spell.client, props.spell.language, (r) => handlers.current.spell?.onMenu(r))] : []),
    // Shared editing: Y.Text <-> editor, remote cursors with names, Yjs undo.
    yCollab(session.text, session.provider.awareness, { undoManager: session.undoManager }),
    keymap.of([
      { key: 'Mod-Enter', run: () => (handlers.current.onCompile(), true), preventDefault: true },
      // Saving is continuous; swallow the browser's "save page" dialog.
      { key: 'Mod-s', run: () => true, preventDefault: true },
      ...yUndoManagerKeymap,
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...foldKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
    EditorView.domEventHandlers({
      drop: (event, view) => {
        const files = [...(event.dataTransfer?.files ?? [])].filter(isPicture);
        if (files.length === 0 || !handlers.current.onPictures || handlers.current.readOnly) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
        handlers.current.onPictures(files, pos);
        return true;
      },
      paste: (event, view) => {
        const files = [...(event.clipboardData?.files ?? [])].filter(isPicture);
        if (files.length === 0 || !handlers.current.onPictures || handlers.current.readOnly) return false;
        event.preventDefault();
        handlers.current.onPictures(files, view.state.selection.main.head);
        return true;
      },
      click: (event) => {
        const id = (event.target as HTMLElement).closest('[data-comment-id]')?.getAttribute('data-comment-id');
        if (id) handlers.current.onCommentClick?.(id);
        return false;
      },
    }),
  ];
}

let version = 0;
function emit(view: EditorView, events: EditorEvents | undefined, changed: boolean) {
  if (!events) return;
  if (changed) version++;
  const state = view.state;
  events.emit({ text: () => state.doc.toString(), line: state.doc.lineAt(state.selection.main.head).number, version });
}

/**
 * CodeMirror 6 editor with LaTeX highlighting bound to a shared Y.Text
 * (y-codemirror.next): edits from other people appear live with their
 * cursors; undo/redo only touches your own changes.
 */
export const CodeEditor = forwardRef<CodeEditorHandle, Props>(function CodeEditor(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef(props);
  handlers.current = props;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: props.session.text.toString(), extensions: extensions(props, handlers) }),
    });
    view.current = v;
    version++;
    emit(v, handlers.current.events, true);
    v.focus();
    return () => {
      v.destroy();
      view.current = null;
    };
    // The component is keyed by file; session and readOnly are fixed for its lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: setComments.of(props.comments) });
  }, [props.comments]);

  useEffect(() => {
    view.current?.dispatch({ effects: themeSlot.reconfigure(props.dark ? oneDark : []) });
  }, [props.dark]);

  useImperativeHandle(ref, () => ({
    gotoLine(line: number) {
      const v = view.current;
      if (!v) return;
      const target = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
      v.dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: 'center' }) });
      v.focus();
    },
    showRange(from: number, to: number) {
      const v = view.current;
      if (!v) return;
      const len = v.state.doc.length;
      const a = Math.min(from, len);
      const b = Math.min(to, len);
      v.dispatch({ selection: { anchor: a, head: b }, effects: EditorView.scrollIntoView(a, { y: 'center' }) });
      v.focus();
    },
    replaceRange(from: number, to: number, text: string, expected?: string) {
      const v = view.current;
      if (!v || to > v.state.doc.length) return false;
      if (expected !== undefined && v.state.sliceDoc(from, to) !== expected) return false;
      v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
      v.focus();
      return true;
    },
    insertAtCursor(text: string) {
      const v = view.current;
      if (!v) return;
      const { from, to } = v.state.selection.main;
      v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
      v.focus();
    },
    applyEdits(edits: { from: number; to: number; insert: string }[], expected: string) {
      const v = view.current;
      if (!v || v.state.doc.toString() !== expected) return false;
      v.dispatch({ changes: [...edits].sort((a, b) => a.from - b.from) });
      v.focus();
      return true;
    },
    text() {
      return view.current?.state.doc.toString() ?? '';
    },
    insertMath(template: string) {
      const v = view.current;
      if (!v) return;
      const { from, to } = v.state.selection.main;
      let t = template;
      if (!inMath(v.state.doc.toString(), from)) t = template.includes('\n') ? `\\[\n${template}\n\\]` : `$${template}$`;
      // A selection becomes the first place to type: select "x+1", click √ -> \sqrt{x+1}.
      const selected = v.state.sliceDoc(from, to);
      if (selected && /#\{[^}]*\}/.test(t)) t = t.replace(/#\{[^}]*\}/, `#{${selected.replace(/[{}]/g, (b) => `\\${b}`)}}`);
      snippet(t)(v, { label: '' }, from, to);
      v.focus();
    },
    cursorLine() {
      const v = view.current;
      return v ? v.state.doc.lineAt(v.state.selection.main.head).number : 1;
    },
    selection() {
      const sel = view.current?.state.selection.main;
      return { from: sel?.from ?? 0, to: sel?.to ?? 0 };
    },
  }));

  return <div className="code-editor" ref={host} data-testid="code-editor" />;
});
