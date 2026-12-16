// Runs a checker compiled to WebAssembly (sldcheck, eqcheck) under Node's WASI: the same modules the app runs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const compiled = new Map<string, Promise<WebAssembly.Module>>();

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

/** Runs `wasm` with the texts as files in /work; `script` is the npm script that builds it. */
export async function runWasi(wasm: string, script: string, args: string[], files: Record<string, string>): Promise<{ code: number; stdout: string }> {
  const name = path.basename(wasm, '.wasm');
  if (!fs.existsSync(wasm)) throw new Error(`${name} is missing (${wasm}); run \`npm run ${script}\` in the base`);
  if (!compiled.has(wasm)) compiled.set(wasm, WebAssembly.compile(fs.readFileSync(wasm)));
  const { WASI } = await loadWasi();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `workbook-${name}-`));
  const out = path.join(dir, 'stdout');
  try {
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
    const fd = fs.openSync(out, 'w');
    let code: number;
    try {
      const wasi = new WASI({ version: 'preview1', args: [name, ...args], preopens: { '/work': dir }, stdout: fd, returnOnExit: true });
      const instance = await WebAssembly.instantiate(await compiled.get(wasm)!, wasi.getImportObject() as WebAssembly.Imports);
      code = wasi.start(instance);
    } finally {
      fs.closeSync(fd);
    }
    return { code, stdout: fs.readFileSync(out, 'utf8') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
