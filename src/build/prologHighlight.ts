// Prolog in texts, coloured by the editor's own Prolog mode (`app/src/prologMode.ts`): Shiki's Prolog grammar leaves
// most of a program plain (terms, queries), and this way a text and the editor colour Prolog alike.
import { StringStream } from '@codemirror/language';
import { prolog } from '../../app/src/prologMode.ts';

/** The editor's colours (`HighlightStyle` in `app/src/Editor.tsx`), as the page's CSS variables. */
const STYLE: Record<string, string> = {
  keyword: 'color:var(--code-keyword)',
  operator: 'color:var(--code-keyword)',
  string: 'color:var(--code-string)',
  number: 'color:var(--code-number)',
  atom: 'color:var(--code-number)',
  comment: 'color:var(--code-comment);font-style:italic',
  meta: 'color:var(--code-comment);font-style:italic',
  'variableName.special': 'color:var(--code-type)',
};

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The inside of a <code> element: one `<span class="line">` per line, joined by newlines, as Shiki writes it. */
export function highlightProlog(text: string): string {
  const state = prolog.startState!(2);
  return text
    .split('\n')
    .map((line) => {
      const stream = new StringStream(line, 2, 2);
      let out = '';
      while (!stream.eol()) {
        const kind = prolog.token(stream, state);
        if (stream.pos === stream.start) stream.next();
        const part = escape(stream.current());
        const style = kind ? STYLE[kind] : undefined;
        out += style ? `<span style="${style}">${part}</span>` : part;
        stream.start = stream.pos;
      }
      return `<span class="line">${out}</span>`;
    })
    .join('\n');
}
