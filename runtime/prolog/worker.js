// SWI-Prolog (swipl-wasm) in a Worker, behind app/src/prolog.ts. Messages in: {id, op, ...}; replies: {id, ok, ...}.
//
//   init                            fetch and compile once, start the REPL instance with workbook_repl.pl
//   load  {files, targets}          write files to /work, (re)load each target in the REPL instance
//   query {line}                    one REPL line through workbook_repl:handle/1
//   test  {files, check, targets}   a fresh instance runs workbook_check:main, as `swipl … -- wb_tests.pl targets`
//
// Every reply carries `output`: the lines the call printed. Tests get a fresh instance each run, so nothing from an
// earlier run stays loaded; it is cheap, since the compiled module and the library image are reused. A call that
// does not come back (an endless query) is ended from outside: the page terminates this worker and starts another.
importScripts('swipl-web.js');

const DRIVERS = ['workbook_check.pl', 'workbook_load.pl', 'workbook_repl.pl'];
let wasmModule;
let dataBuf;
const drivers = {};
let repl;
const replOut = [];

async function instance(sink) {
  const swipl = await SWIPL({
    arguments: ['-q'],
    print: (s) => sink.push(s),
    printErr: (s) => sink.push(s),
    instantiateWasm: (imports, done) => {
      WebAssembly.instantiate(wasmModule, imports).then((i) => done(i, wasmModule));
      return {};
    },
    getPreloadedPackage: () => dataBuf.slice(0),
    locateFile: (p) => p,
  });
  swipl.FS.mkdirTree('/wb');
  swipl.FS.mkdirTree('/work');
  for (const [f, s] of Object.entries(drivers)) swipl.FS.writeFile(`/wb/${f}`, s);
  swipl.prolog.query("working_directory(_, '/work'), set_prolog_flag(stack_limit, 268435456)").once();
  return swipl;
}

function writeFiles(swipl, files) {
  for (const [p, src] of Object.entries(files)) {
    swipl.FS.mkdirTree(('/work/' + p).replace(/\/[^/]*$/, ''));
    swipl.FS.writeFile('/work/' + p, src);
  }
}

const take = (sink) => sink.splice(0).join('\n');

const ops = {
  async init() {
    const get = (f, how) => fetch(f).then((r) => (r.ok ? r[how]() : Promise.reject(new Error(`${f}: ${r.status}`))));
    const [w, d, ...ds] = await Promise.all([get('swipl-web.wasm', 'arrayBuffer'), get('swipl-web.data', 'arrayBuffer'), ...DRIVERS.map((f) => get(f, 'text'))]);
    DRIVERS.forEach((f, i) => (drivers[f] = ds[i]));
    dataBuf = d;
    wasmModule = await WebAssembly.compile(w);
    repl = await instance(replOut);
    repl.prolog.query("use_module('/wb/workbook_repl.pl')").once();
    return { output: take(replOut) };
  },
  load({ files, targets }) {
    writeFiles(repl, files);
    replOut.length = 0;
    for (const t of targets) repl.prolog.query('workbook_repl:handle(L), flush_output', { L: `@@WB-LOAD@@ ${t}` }).once();
    return { output: take(replOut) };
  },
  query({ line }) {
    replOut.length = 0;
    repl.prolog.query('workbook_repl:handle(L), flush_output', { L: line }).once();
    return { output: take(replOut) };
  },
  async test({ files, check, targets }) {
    const sink = [];
    const swipl = await instance(sink);
    writeFiles(swipl, { ...files, 'wb_tests.pl': check });
    const argv = ['swipl', '--', 'wb_tests.pl', ...targets].map((a) => `'${a.replace(/'/g, "\\'")}'`).join(',');
    swipl.prolog.query(`set_prolog_flag(argv, [${argv}]), use_module('/wb/workbook_check.pl'), workbook_check:main, flush_output`).once();
    return { output: take(sink) };
  },
};

onmessage = async ({ data }) => {
  try {
    postMessage({ id: data.id, ok: true, ...(await ops[data.op](data)) });
  } catch (e) {
    postMessage({ id: data.id, ok: false, error: String(e?.stack ?? e) });
  }
};
