// The build checks the reference proof of every `.eq` exercise with eqcheck (runtime/eq/eqcheck.wasm), as the app does.
import path from 'node:path';
import { parseReport, type EqReport } from '../eqReport.ts';
import { runWasi } from './wasi.ts';

export const EQCHECK_WASM = path.resolve(import.meta.dirname, '../../runtime/eq/eqcheck.wasm');

export async function checkProof(proof: string, theory: string): Promise<EqReport> {
  return parseReport((await runWasi(EQCHECK_WASM, 'build:eqcheck', ['--json', '/work/theory.eqt', '/work/proof.eq'], { 'theory.eqt': theory, 'proof.eq': proof })).stdout);
}
