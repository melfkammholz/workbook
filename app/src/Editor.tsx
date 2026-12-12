// A code editor: CodeMirror 6 with a Haskell, Prolog or SLD-tree mode, coloured from the page's CSS variables. It can
// mark lines with problems, light up a line from outside, go to a line, and say where its cursor is.
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, StreamLanguage, bracketMatching, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { haskell } from '@codemirror/legacy-modes/mode/haskell';
import { EditorState, StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { useEffect, useRef } from 'react';
import type { Language } from '../../src/types.ts';
import { prolog } from './prologMode.ts';
import { sld } from './sldMode.ts';

const MODES = { haskell: StreamLanguage.define(haskell), prolog: StreamLanguage.define(prolog), sld: StreamLanguage.define(sld) };

/** A problem at a place in the text: its line is marked, and its range underlined. Lines and columns count from 1. */
export interface EditorMark {
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

const setMarks = StateEffect.define<{ marks: EditorMark[]; hover: number | null }>();

/** The marks and the line lit up from outside, as decorations; they move with edits until they are set again. */
const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setMarks)) deco = decorate(tr.state, e.value.marks, e.value.hover);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function decorate(state: EditorState, marks: EditorMark[], hover: number | null): DecorationSet {
  const doc = state.doc;
  const ranges: Range<Decoration>[] = [];
  const lineOf = (n: number) => doc.line(Math.min(Math.max(1, n), doc.lines));
  const worst = new Map<number, EditorMark>();
  for (const m of marks) {
    if (m.severity === 'info') continue;
    const prev = worst.get(m.line);
    if (!prev || (prev.severity === 'warning' && m.severity === 'error')) worst.set(m.line, m);
    const from = lineOf(m.line).from + Math.max(0, m.column - 1);
    const end = m.endLine !== undefined && m.endColumn !== undefined ? lineOf(m.endLine).from + Math.max(0, m.endColumn - 1) : lineOf(m.line).to;
    const to = Math.min(Math.max(end, from + 1), doc.length);
    if (from < to && from <= doc.length) ranges.push(Decoration.mark({ class: `cm-problem cm-problem-${m.severity}` }).range(from, to));
  }
  for (const [line, m] of worst) {
    const messages = marks.filter((x) => x.line === line && x.severity !== 'info').map((x) => x.message).join('\n');
    ranges.push(Decoration.line({ class: `cm-problem-line cm-problem-line-${m.severity}`, attributes: { title: messages } }).range(lineOf(line).from));
  }
  if (hover !== null && hover >= 1 && hover <= doc.lines) ranges.push(Decoration.line({ class: 'cm-hover-line' }).range(lineOf(hover).from));
  return Decoration.set(ranges, true);
}

const style = HighlightStyle.define([
  { tag: [tags.keyword, tags.operator, tags.definitionKeyword], color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.character], color: 'var(--code-string)' },
  { tag: [tags.number, tags.bool, tags.atom], color: 'var(--code-number)' },
  { tag: [tags.comment, tags.meta], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [tags.typeName, tags.className, tags.special(tags.variableName), tags.standard(tags.variableName)], color: 'var(--code-type)' },
]);

interface Props {
  value: string;
  onChange?: (text: string) => void;
  readOnly?: boolean;
  /** Ctrl/Cmd-Enter. */
  onRun?: () => void;
  label: string;
  language?: Language;
  /** Problems to mark. */
  marks?: EditorMark[];
  /** A line lit up from outside (what the pointer is at in a picture of the text). */
  hoverLine?: number | null;
  /** Puts the cursor at a line and focuses the editor; `seq` makes the same line a new request. */
  goTo?: { line: number; column?: number; seq: number } | null;
  /** The cursor's line, as it moves. */
  onCursorLine?: (line: number) => void;
}

export function Editor({ value, onChange, readOnly = false, onRun, label, language = 'haskell', marks, hoverLine = null, goTo, onCursorLine }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cb = useRef({ onChange, onRun, onCursorLine });
  cb.current = { onChange, onRun, onCursorLine };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          history(),
          bracketMatching(),
          highlightActiveLineGutter(),
          ...(readOnly ? [] : [highlightActiveLine()]),
          MODES[language],
          syntaxHighlighting(style),
          marksField,
          indentUnit.of('  '),
          EditorState.tabSize.of(2),
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({ 'aria-label': label }),
          keymap.of([
            { key: 'Mod-Enter', run: () => (cb.current.onRun?.(), true) },
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onChange?.(u.state.doc.toString());
            if (u.docChanged || u.selectionSet) cb.current.onCursorLine?.(u.state.doc.lineAt(u.state.selection.main.head).number);
          }),
        ],
      }),
    });
    view.current = v;
    // Line heights were measured with the fallback font; measure again once the code font is there.
    const remeasure = () => v.requestMeasure();
    void document.fonts.ready.then(remeasure);
    document.fonts.addEventListener('loadingdone', remeasure);
    return () => {
      document.fonts.removeEventListener('loadingdone', remeasure);
      v.destroy();
    };
    // The editor is created once; outside changes of `value` are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, language]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: setMarks.of({ marks: marks ?? [], hover: hoverLine }) });
  }, [marks, hoverLine, readOnly, language]);

  useEffect(() => {
    const v = view.current;
    if (!v || !goTo) return;
    const line = v.state.doc.line(Math.min(Math.max(1, goTo.line), v.state.doc.lines));
    const at = Math.min(line.from + Math.max(0, (goTo.column ?? 1) - 1), line.to);
    v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    v.focus();
  }, [goTo]);

  return <div className={`editor${readOnly ? ' editor-readonly' : ''}`} ref={host} />;
}
