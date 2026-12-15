// The build checks the reference tree of every SLD exercise, and every tree drawn in a text, with sldcheck: the same WebAssembly module the app runs
// (runtime/sld/sldcheck.wasm), here under Node's WASI. A reference tree must have no error.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

let compiled: Promise<WebAssembly.Module> | null = null;

/** Node's WASI says it is experimental, once, on stderr: not worth saying in every build. */
async function loadWasi(): Promise<typeof import('node:wasi')> {
  const emit = process.emitWarning;
  process.emitWarning = ((w: string | Error, ...rest: unknown[]) => {
    if (!String(typeof w === 'string' ? w : w.message).includes('WASI')) (emit as (...a: unknown[]) => void).call(process, w, ...rest);
  }) as typeof process.emitWarning;
  try {
    return await import('node:wasi');
  } finally {
    process.emitWarning = emit;
  }
}

/** What `sldcheck <mode> tree program` prints, as JSON; throws when it cannot be run or prints something else. */
async function run(mode: '--json' | '--tree', tree: string, program: string): Promise<Record<string, unknown>> {
  if (!fs.existsSync(SLDCHECK_WASM)) throw new Error(`sldcheck is missing (${SLDCHECK_WASM}); run \`npm run build:sldcheck\` in the base`);
  compiled ??= WebAssembly.compile(fs.readFileSync(SLDCHECK_WASM));
  const { WASI } = await loadWasi();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbook-sld-'));
  const out = path.join(dir, 'out.json');
  try {
    fs.writeFileSync(path.join(dir, 'tree.sld'), tree);
    fs.writeFileSync(path.join(dir, 'program.pl'), program);
    const fd = fs.openSync(out, 'w');
    let code: number;
    try {
      const wasi = new WASI({ version: 'preview1', args: ['sldcheck', mode, '/work/tree.sld', '/work/program.pl'], preopens: { '/work': dir }, stdout: fd, returnOnExit: true });
      const instance = await WebAssembly.instantiate(await compiled, wasi.getImportObject() as WebAssembly.Imports);
      code = wasi.start(instance);
    } finally {
      fs.closeSync(fd);
    }
    const text = fs.readFileSync(out, 'utf8');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (typeof json !== 'object' || json === null || !Array.isArray((json as { diagnostics?: unknown }).diagnostics)) throw new Error(`sldcheck stopped with status ${code} and printed: ${text.slice(0, 300)}`);
    return json as Record<string, unknown>;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
