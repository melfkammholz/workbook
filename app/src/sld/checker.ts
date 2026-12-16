// sldcheck in a Web Worker (wasiTool.ts): `tree` reads the tree for drawing it, `check` checks it against the program.
import { WasiTool } from '../wasiTool.ts';
import { outcomeOf, type SldOutcome } from './parse.ts';

export type CheckOutcome = SldOutcome | { kind: 'superseded' };

type Mode = 'tree' | 'check';

const FLAG: Record<Mode, string> = { tree: '--tree', check: '--json' };
const TIMEOUT: Record<Mode, number> = { tree: 10_000, check: 30_000 };

class Checker {
  #tool = new WasiTool('sldcheck', 'sld');

  async run(mode: Mode, tree: string, program: string): Promise<CheckOutcome> {
    const out = await this.#tool.run(mode, [FLAG[mode], '/work/tree.sld', '/work/program.pl'], { 'tree.sld': tree, 'program.pl': program }, TIMEOUT[mode]);
    if (!out) return { kind: 'superseded' };
    return 'error' in out ? { kind: 'failed', message: out.error } : outcomeOf(mode, out);
  }
}

let checker: Checker | null = null;
/** The one checker of the page, made on first use. */
export const sldcheck = (): Checker => (checker ??= new Checker());
