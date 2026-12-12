// A CodeMirror stream mode for SLD trees in sldcheck's notation (https://github.com/melfkammholz/sldcheck): lines
// starting with `?-` are nodes, lines starting with `|` are steps, and what they hold is Prolog. The bars that give
// the tree its shape are operators, so they recede; the words of the notation are keywords; the names of nodes (`@c`)
// and the numbers of clauses (`#2`) are marked where they stand. After the old workbook's highlighter.
import type { StreamParser } from '@codemirror/language';
import { prolog } from './prologMode.ts';

interface State {
  comment: boolean;
  /** What the line is, from its first token. */
  line: 'node' | 'step' | 'other' | null;
}

export const sld: StreamParser<State> = {
  name: 'sld',
  startState: () => ({ comment: false, line: null }),
  token(stream, state) {
    if (stream.sol()) state.line = null;
    if (state.comment) return prolog.token(stream, state);
    if (stream.eatSpace()) return null;
    if (state.line === null) {
      // #ifndef TEMPLATE and friends, and comments, are Prolog's.
      if (stream.peek() === '#' || stream.peek() === '%' || stream.match('/*', false)) return prolog.token(stream, state);
      if (stream.match('?-')) {
        state.line = 'node';
        return 'operator';
      }
      if (stream.peek() === '|' && !stream.match(/^\|->/, false)) {
        stream.next();
        state.line = 'step';
        return 'operator';
      }
      state.line = 'other';
    }
    if (stream.match(/^@[A-Za-z0-9_]+/)) return 'typeName';
    if (stream.match('|->')) return 'operator';
    if (state.line === 'step') {
      // Not a word of a longer name, and not the start of a term such as `fails(x)` or `by.`.
      if (stream.match(/^(?:pruned|builtin|fails|by)(?![A-Za-z0-9_(.])/) || stream.match(/^no\s+rule(?![A-Za-z0-9_(.])/)) return 'keyword';
      if (stream.match(/^#\d+/)) return 'number';
    }
    return prolog.token(stream, state);
  },
  languageData: { commentTokens: { line: '%', block: { open: '/*', close: '*/' } } },
};
