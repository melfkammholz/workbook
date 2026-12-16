// eqcheck in a Web Worker (wasiTool.ts): checks a proof, chains of equations, against a theory.
import { parseReport, type EqReport } from '../../../src/eqReport.ts';
import { WasiTool } from '../wasiTool.ts';

export type EqOutcome = { kind: 'report'; report: EqReport } | { kind: 'superseded' } | { kind: 'failed'; message: string };

let tool: WasiTool | null = null;

export async function eqcheck(proof: string, theory: string): Promise<EqOutcome> {
  tool ??= new WasiTool('eqcheck', 'eq');
  const out = await tool.run('check', ['--json', '/work/theory.eqt', '/work/proof.eq'], { 'theory.eqt': theory, 'proof.eq': proof }, 30_000);
  if (!out) return { kind: 'superseded' };
  if ('error' in out) return { kind: 'failed', message: out.error };
  try {
    return { kind: 'report', report: parseReport(out.stdout) };
  } catch (e) {
    return { kind: 'failed', message: out.stderr.trim() || String((e as Error).message) };
  }
}
