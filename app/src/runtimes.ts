// The runtime an exercise's code runs in, by its language. Both have the same interface. An SLD tree and a
// proof run in none: sldcheck and eqcheck check them (sld/checker.ts, eq/checker.ts).
import type { Language } from '../../src/types.ts';
import * as haskell from './haskell.ts';
import * as prolog from './prolog.ts';

/** The languages that run: everything but SLD trees and proofs. */
export type RunLanguage = Exclude<Language, 'sld' | 'eq'>;

export interface LanguageRuntime {
  runTests: typeof haskell.runTests;
  loadRepl: typeof haskell.loadRepl;
  replExec: typeof haskell.replExec;
  /** Feeds the running statement's stdin, where the language reads it from the REPL. */
  input?: typeof haskell.input;
  startedBefore: () => boolean;
  /** The file a scratch editor (code without a file) is saved and loaded as. */
  scratchFile: string;
  /** The REPL's prompt. */
  prompt: string;
  /** The language's name, for messages. */
  name: string;
}

export const RUNTIMES: Record<RunLanguage, LanguageRuntime> = {
  haskell: { runTests: haskell.runTests, loadRepl: haskell.loadRepl, replExec: haskell.replExec, input: haskell.input, startedBefore: haskell.startedBefore, scratchFile: 'Scratch.hs', prompt: 'λ>', name: 'Haskell' },
  prolog: { runTests: prolog.runTests, loadRepl: prolog.loadRepl, replExec: prolog.replExec, startedBefore: prolog.startedBefore, scratchFile: 'Scratch.pl', prompt: '?-', name: 'Prolog' },
};

/** The state of the language's runtime, re-rendering when it changes. */
export function useRuntimeState(language: RunLanguage) {
  const h = haskell.useRuntimeState();
  const p = prolog.useRuntimeState();
  return language === 'prolog' ? p : h;
}
