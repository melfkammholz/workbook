// Fetches rootfs.tar.zst and unpacks it into an in-memory file system with bsdtar.wasm.
// With split, the image without .so files is used (see split-site.sh); fetchSo then serves them.
export async function loadRootfs({ PreopenDirectory, File, OpenFile, ConsoleStdout, WASI }, t0, { split = false } = {}) {
  const timing = {};
  const rootfs = new PreopenDirectory("/", []);
  const bsdtar = new WASI(["bsdtar.wasm", "-x"], [], [
    new OpenFile(new File(new Uint8Array(), { readonly: true })),
    ConsoleStdout.lineBuffered((m) => console.info(m)),
    ConsoleStdout.lineBuffered((m) => console.warn(m)),
    rootfs,
  ], { debug: false });
  const [{ instance }, bytes] = await Promise.all([
    WebAssembly.instantiateStreaming(fetch(new URL("./bsdtar.wasm", import.meta.url)), { wasi_snapshot_preview1: bsdtar.wasiImport }),
    fetch(new URL(split ? "./rootfs-noso.tar.zst" : "./rootfs.tar.zst", import.meta.url)).then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)),
  ]);
  timing.fetched = performance.now() - t0;
  bsdtar.fds[0] = new OpenFile(new File(bytes, { readonly: true }));
  bsdtar.start(instance);
  timing.unpacked = performance.now() - t0;
  return { rootfs, timing };
}

// Fetch /tmp/<path>.so from so/<path>.so, so that compileStreaming sees a real URL.
export const fetchSo = (p) => fetch(new URL(`./so/${p.replace(/^\/tmp\//, "")}.wasm`, import.meta.url));
