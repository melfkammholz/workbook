// The build checks the reference tree of every SLD exercise, and every tree drawn in a text, with sldcheck: the same WebAssembly module the app runs
// (runtime/sld/sldcheck.wasm), here under Node's WASI. A reference tree must have no error.
import path from 'node:path';
import { runWasi } from './wasi.ts';

export const SLDCHECK_WASM = process.env['WORKBOOK_SLDCHECK'] ?? path.resolve(import.meta.dirname, '../../runtime/sld/sldcheck.wasm');

export interface SldDiagnostic {
  severity: 'error' | 'warning' | 'info';
  code: string;
  /** In the tree, or in the program (`S002`, or sldcheck names the .pl file). */
  in: 'tree' | 'program';
  line: number;
  column: number;
  message: string;
}

/** What `sldcheck <mode> tree program` prints, as JSON; throws when it cannot be run or prints something else. */
async function run(mode: '--json' | '--tree', tree: string, program: string): Promise<Record<string, unknown>> {
  const { code, stdout } = await runWasi(SLDCHECK_WASM, 'build:sldcheck', [mode, '/work/tree.sld', '/work/program.pl'], { 'tree.sld': tree, 'program.pl': program });
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    json = null;
  }
  if (typeof json !== 'object' || json === null || !Array.isArray((json as { diagnostics?: unknown }).diagnostics)) throw new Error(`sldcheck stopped with status ${code} and printed: ${stdout.slice(0, 300)}`);
  return json as Record<string, unknown>;
}

/** Every problem sldcheck finds in a tree for this program. */
export async function checkTree(tree: string, program: string): Promise<SldDiagnostic[]> {
  const { diagnostics } = await run('--json', tree, program);
  return (diagnostics as Record<string, unknown>[]).map((d) => ({
    severity: d['severity'] as SldDiagnostic['severity'],
    code: String(d['code']),
    in: d['code'] === 'S002' || String(d['file'] ?? '').endsWith('.pl') ? 'program' : 'tree',
    line: Number(d['line']),
    column: Number(d['column']),
    message: String(d['message']),
  }));
}

/** The tree as the app's picture takes it (`SldTree` in app/src/sld/layout.ts), as JSON. For a tree that could be read. */
export async function readTree(tree: string, program: string): Promise<string> {
  const { tree: root, negations } = await run('--tree', tree, program);
  return JSON.stringify({ tree: root, negations });
}
