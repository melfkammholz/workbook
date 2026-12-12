// A small CodeMirror stream mode for Prolog (CodeMirror ships none): comments, strings, quoted atoms, numbers,
// variables, the neck and other operators, and the built-ins a course uses most.
import type { StreamParser } from '@codemirror/language';

interface State {
  /** Inside a block comment. */
  comment: boolean;
}

const BUILTINS = new Set([
  'is', 'true', 'fail', 'false', 'not', 'call', 'findall', 'bagof', 'setof', 'forall', 'member', 'append', 'length',
  'between', 'succ', 'plus', 'atom', 'number', 'integer', 'var', 'nonvar', 'ground', 'functor', 'arg', 'copy_term',
  'assert', 'asserta', 'assertz', 'retract', 'write', 'writeln', 'print', 'nl', 'format', 'halt', 'msort', 'sort',
  'reverse', 'nth0', 'nth1', 'last', 'sum_list', 'max_list', 'min_list', 'maplist', 'foldl', 'include', 'exclude',
  'once', 'ignore', 'catch', 'throw', 'atom_codes', 'atom_chars', 'atom_length', 'number_codes', 'char_code',
]);

export const prolog: StreamParser<State> = {
  name: 'prolog',
  startState: () => ({ comment: false }),
  token(stream, state) {
    if (state.comment) {
      if (stream.skipTo('*/')) {
        stream.next();
        stream.next();
        state.comment = false;
      } else stream.skipToEnd();
      return 'comment';
    }
    if (stream.eatSpace()) return null;
    if (stream.match('%')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match('/*')) {
      state.comment = true;
      return 'comment';
    }
    // #ifdef TEMPLATE and friends, in a course's source files.
    if (stream.sol() && stream.match(/^#\w+/)) {
      stream.skipToEnd();
      return 'meta';
    }
    const ch = stream.peek()!;
    if (ch === '"' || ch === '`') {
      stream.next();
      let escaped = false;
      let c: string | void;
      while ((c = stream.next()) !== undefined) {
        if (c === ch && !escaped) break;
        escaped = !escaped && c === '\\';
      }
      return 'string';
    }
    if (ch === "'") {
      stream.next();
      let escaped = false;
      let c: string | void;
      while ((c = stream.next()) !== undefined) {
        if (c === "'" && !escaped) break;
        escaped = !escaped && c === '\\';
      }
      return 'atom';
    }
    if (stream.match(/^0'(\\.|.)/) || stream.match(/^0[xob][0-9a-fA-F]+/) || stream.match(/^\d[\d_]*(\.\d+)?([eE][+-]?\d+)?/)) return 'number';
    if (stream.match(/^[A-Z_][A-Za-z0-9_]*/)) return 'variableName.special';
    if (stream.match(/^[a-z][A-Za-z0-9_]*/)) {
      const w = stream.current();
      return BUILTINS.has(w) ? 'keyword' : stream.peek() === '(' ? 'variableName' : 'atom';
    }
    if (stream.match(':-') || stream.match('-->') || stream.match('?-')) return 'keyword';
    if (stream.match(/^[!;,|]/)) return 'keyword';
    if (stream.match(/^[+\-*/\\^<>=~:.?@#&$]+/)) return 'operator';
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: '%', block: { open: '/*', close: '*/' } } },
};
