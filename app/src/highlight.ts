// How code is coloured, the same in the editor and in texts: the editor's CodeMirror modes find the tokens, and one
// table gives each kind of token a class (`tok-…`), which styles.css colours from the page's CSS variables. The build
// (`src/build/html.ts`) colours the code in texts with these, so a text and the editor never disagree.
import { StreamLanguage, type Language } from '@codemirror/language';
import { java } from '@codemirror/legacy-modes/mode/clike';
import { haskell } from '@codemirror/legacy-modes/mode/haskell';
import { python } from '@codemirror/legacy-modes/mode/python';
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';
import { prolog } from './prologMode.ts';
import { sld } from './sldMode.ts';

const HASKELL = StreamLanguage.define(haskell);
const PROLOG = StreamLanguage.define(prolog);

/** The modes by the names a text or a chapter may give a language. The editor uses `haskell`, `prolog`, `sld` and `eq` (proofs, which are Haskell expressions). */
export const MODES: Record<string, Language> = {
  haskell: HASKELL,
  hs: HASKELL,
  prolog: PROLOG,
  pl: PROLOG,
  sld: StreamLanguage.define(sld),
  eq: HASKELL,
  java: StreamLanguage.define(java),
  python: StreamLanguage.define(python),
  py: StreamLanguage.define(python),
};

/** Token kinds to classes. A token without a rule of its own takes its parent's (`definitionKeyword` → `keyword`). */
export const highlighter = tagHighlighter([
  { tag: [tags.keyword, tags.operator, tags.definitionKeyword], class: 'tok-keyword' },
  { tag: [tags.string, tags.character], class: 'tok-string' },
  { tag: [tags.number, tags.bool, tags.atom], class: 'tok-number' },
  { tag: [tags.comment, tags.meta], class: 'tok-comment' },
  { tag: [tags.typeName, tags.className, tags.special(tags.variableName), tags.standard(tags.variableName)], class: 'tok-type' },
]);

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The inside of a <code> element for this text: one `<span class="line">` per line, joined by newlines, the tokens in
 * `<span class="tok-…">`. Null for a language without a mode.
 */
export function highlightHtml(text: string, lang: string): string | null {
  const mode = MODES[lang];
  if (!mode) return null;
  const tree = mode.parser.parse(text);
  // Classes per character range, in order; the gaps are plain.
  const parts: { from: number; to: number; cls: string | null }[] = [];
  let pos = 0;
  highlightTree(tree, highlighter, (from, to, cls) => {
    if (from > pos) parts.push({ from: pos, to: from, cls: null });
    parts.push({ from, to, cls });
    pos = to;
  });
  if (pos < text.length) parts.push({ from: pos, to: text.length, cls: null });
  // A token may run over a line break (a block comment): each line gets its own piece of it.
  const lines: string[] = [''];
  for (const p of parts) {
    text
      .slice(p.from, p.to)
      .split('\n')
      .forEach((piece, i) => {
        if (i > 0) lines.push('');
        if (piece) lines[lines.length - 1] += p.cls ? `<span class="${p.cls}">${escape(piece)}</span>` : escape(piece);
      });
  }
  return lines.map((l) => `<span class="line">${l}</span>`).join('\n');
}
