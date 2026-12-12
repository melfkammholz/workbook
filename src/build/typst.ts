// Compiling Typst texts to HTML with typst.ts (no Typst CLI needed; spike 3).
//
// The workspace root is the course folder, so authors' absolute paths (`/chapters/…`) and `#import "/prelude.typ"`
// work. The prelude and the main file of each compile are shadow files: the build writes nothing into the course.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Work } from './bib.ts';

const require = createRequire(import.meta.url);
const { NodeCompiler } = require('@myriaddreamin/typst-ts-node-compiler') as typeof import('@myriaddreamin/typst-ts-node-compiler');

const PRELUDE = path.join(import.meta.dirname, '../../assets/typst/prelude.typ');

export interface Diagnostic {
  severity: 'error' | 'warning';
  /** Relative to the course folder. */
  file: string;
  /** 1-based, in the author's file. */
  line: number;
  column: number;
  message: string;
}

export interface Compiled {
  html: string | null;
  diagnostics: Diagnostic[];
}

export interface TextSource {
  /** Relative to the course folder. */
  file: string;
  /** Code that names no language is in this one. */
  codeLanguage: string | null;
  /** For `image(path)` relative to the text: the folder of `file`. */
  dir: string;
}

/** Typst's general warning about HTML export, on every compile. */
const GENERAL_WARNING = /^html export is under active development/;

export class TypstCompiler {
  readonly #root: string;
  readonly #language: string;
  readonly #works: Work[];
  readonly #c: InstanceType<typeof NodeCompiler>;
  readonly #hasOwnPrelude: boolean;
  #n = 0;

  constructor(root: string, language: string, works: Work[]) {
    this.#root = root;
    this.#language = language;
    this.#works = works;
    this.#c = NodeCompiler.create({ workspace: root });
    this.#c.mapShadow(path.join(root, '_workbook/prelude.typ'), fs.readFileSync(PRELUDE));
    this.#hasOwnPrelude = fs.existsSync(path.join(root, 'prelude.typ'));
  }

  #header(src: TextSource): string[] {
    const q = (s: string) => JSON.stringify(s);
    const works = this.#works.map(
      (w) => `${q(w.key)}: (title: ${q(w.title)}, authors: ${q(w.authors)}, year: ${w.year ?? 'none'}, venue: ${q(w.venue)}, doi: ${q(w.doi)}, url: ${q(w.url)})`,
    );
    const lines = ['#import "/_workbook/prelude.typ": *'];
    if (this.#hasOwnPrelude) lines.push('#import "/prelude.typ": *');
    lines.push(
      `#let _works = (${works.length ? works.join(', ') : ':'})`,
      '#let cite-work(key, body) = _cite-work(_works, key, body)',
      '#show: workbook',
      `#set text(lang: ${q(this.#language)})`,
    );
    if (src.codeLanguage) lines.push(`#set raw(lang: ${q(src.codeLanguage)})`);
    lines.push(`#let image(path, ..args) = std.image(${q('/' + src.dir + '/')} + path, ..args)`);
    return lines;
  }

  compile(src: TextSource): Compiled {
    const header = this.#header(src);
    const text = fs.readFileSync(path.join(this.#root, src.file), 'utf8');
    const main = path.join(this.#root, `_workbook/main-${this.#n++}.typ`);
    this.#c.mapShadow(main, Buffer.from(header.join('\n') + '\n' + text));
    try {
      const r = this.#c.compileHtml({ mainFilePath: main });
      const err = r.takeError();
      const warn = r.takeWarnings();
      const diagnostics = [...(err ? this.#c.fetchDiagnostics(err) : []), ...(warn ? this.#c.fetchDiagnostics(warn) : [])]
        .map((d) => this.#diagnostic(d, main, src.file, header.length))
        .filter((d): d is Diagnostic => d !== null);
      const html = r.result ? (this.#c.tryHtml(r.result).result?.html() ?? null) : null;
      return { html: diagnostics.some((d) => d.severity === 'error') ? null : html, diagnostics };
    } finally {
      this.#c.unmapShadow(main);
      this.#c.evictCache(10);
    }
  }

  #diagnostic(d: TypstRawDiagnostic, main: string, file: string, headerLines: number): Diagnostic | null {
    const severity = d.severity === 1 ? 'error' : 'warning';
    if (severity === 'warning' && GENERAL_WARNING.test(d.message)) return null;
    const start = d.range?.start;
    if (d.path === main) {
      return { severity, file, line: (start?.line ?? 0) - headerLines + 1, column: (start?.character ?? 0) + 1, message: d.message };
    }
    const rel = d.path ? path.relative(this.#root, d.path) : file;
    return { severity, file: rel, line: (start?.line ?? 0) + 1, column: (start?.character ?? 0) + 1, message: d.message };
  }
}

interface TypstRawDiagnostic {
  message: string;
  path: string;
  severity: number;
  range: { start: { line: number; character: number } } | null;
}
