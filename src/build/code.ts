// Starter and solution from one source file (format/chapter-yml.md, "Starter and solution"):
//
//   #ifdef TEMPLATE [exercise]     the starter's part
//   #else
//                                  the solution's part
//   #endif
//
// Only `#ifdef TEMPLATE`, `#ifndef TEMPLATE`, `#else` and `#endif` are understood, in .hs and .pl alike.
// In a shared file group a block names the exercise whose solution it is (`#ifdef TEMPLATE all-major`): that
// exercise's "show solution" reveals it, and so does every later exercise of the group, which builds on it; the
// earlier ones see the starter's part.

export interface Split {
  starter: string;
  /** Null when the file has no TEMPLATE block: there is nothing to reveal. */
  solution: string | null;
}

export class TemplateError extends Error {
  line: number;
  constructor(line: number, message: string) {
    super(message);
    this.line = line;
  }
}

const DIRECTIVE = /^#(ifdef|ifndef|else|endif)\b\s*(\S*)?\s*(\S*)?\s*$/;

/**
 * Splits a file. `exercises` undefined: every unnamed block is the solution (a file of one exercise). `exercises`
 * given: only the blocks named by one of them are (a shared file, as an exercise shows it with the group's earlier
 * exercises solved); unnamed blocks are never revealed. `names` collects the exercise names the blocks use.
 */
export function splitTemplate(source: string, exercises?: ReadonlySet<string>, names?: Map<string, number>): Split {
  const starter: string[] = [];
  const solution: string[] = [];
  // For each open block: does the starter see the current branch?
  const stack: { inStarter: boolean; sawElse: boolean; line: number; reveal: boolean }[] = [];
  let blocks = 0;
  const lines = source.split('\n');
  lines.forEach((line, i) => {
    const m = DIRECTIVE.exec(line.trimEnd());
    if (!m) {
      const starterSees = stack.every((b) => b.inStarter);
      // A block that is not revealed shows its starter's part in the solution too.
      const solutionSees = stack.every((b) => (b.reveal ? !b.inStarter : b.inStarter));
      if (starterSees) starter.push(line);
      if (solutionSees) solution.push(line);
      return;
    }
    const [, kind, symbol, name] = m;
    if (kind === 'ifdef' || kind === 'ifndef') {
      if (symbol !== 'TEMPLATE') throw new TemplateError(i + 1, `only TEMPLATE can be tested, not "${symbol ?? ''}"`);
      if (stack.length) throw new TemplateError(i + 1, 'TEMPLATE blocks cannot be nested');
      if (name && !names?.has(name)) names?.set(name, i + 1);
      const reveal = exercises === undefined ? !name : !!name && exercises.has(name);
      stack.push({ inStarter: kind === 'ifdef', sawElse: false, line: i + 1, reveal });
      if (reveal) blocks++;
    } else if (kind === 'else') {
      const top = stack.at(-1);
      if (!top) throw new TemplateError(i + 1, '#else without #ifdef TEMPLATE');
      if (top.sawElse) throw new TemplateError(i + 1, 'a second #else');
      top.sawElse = true;
      top.inStarter = !top.inStarter;
    } else {
      if (!stack.pop()) throw new TemplateError(i + 1, '#endif without #ifdef TEMPLATE');
    }
  });
  const open = stack.at(-1);
  if (open) throw new TemplateError(open.line, '#ifdef TEMPLATE is never closed by #endif');
  return { starter: starter.join('\n'), solution: blocks ? solution.join('\n') : null };
}
