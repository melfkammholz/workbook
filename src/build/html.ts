// What the build does to Typst's HTML: split out the marked asides, make it safe, fill in xref titles, highlight code.
// The marker contract is in format/typst.md.

import crypto from 'node:crypto';
import { HTMLElement, parse } from 'node-html-parser';
import { highlightHtml } from '../../app/src/highlight.ts';
import type { ItemText } from '../types.ts';
import { checkTree, readTree } from './sldcheck.ts';
import { requestOf, type Evaluation } from '../widgets/evaluations.ts';

const FORBIDDEN = 'script, iframe, object, embed, link, meta, base, form, frame, frameset';
const URL_ATTRS = /^(href|src|xlink:href|action|formaction|poster)$/i;
const DANGEROUS_URL = /^(javascript|vbscript|data:text\/html)/i;

/** All Typst comes from the author now, so this is a safety net only. */
function sanitize(root: HTMLElement): void {
  for (const el of root.querySelectorAll(FORBIDDEN)) el.remove();
  for (const el of root.querySelectorAll('*')) {
    for (const name of Object.keys(el.attributes)) {
      if (/^on/i.test(name)) el.removeAttribute(name);
      else if (URL_ATTRS.test(name)) {
        const url = (el.getAttribute(name) ?? '').replace(/[\s\u0000-\u001f]/g, '');
        if (DANGEROUS_URL.test(url)) el.removeAttribute(name);
      }
    }
  }
}

/**
 * Typst sends `f'` as `<msup><mi>f</mi><mo>′</mo></msup>`. Browsers then shrink the prime and raise it a second time,
 * because U+2032 is already a raised glyph. `<mrow>f′</mrow>` is how it is meant to look.
 */
function flattenPrimes(root: HTMLElement): void {
  for (const sup of root.querySelectorAll('msup')) {
    const kids = sup.childNodes.filter((n) => n instanceof HTMLElement) as HTMLElement[];
    const last = kids[1];
    if (!last || kids.length !== 2 || last.tagName.toLowerCase() !== 'mo' || !/^[′″‴⁗]+$/.test(last.text.trim())) continue;
    sup.tagName = 'mrow';
  }
}

/**
 * Typst draws pictures in black, on white where a shape is filled with it. Both follow the theme instead: black is the
 * colour of the text around the picture, white the page (`.wb-page-fill` and `.wb-page-stroke` in styles.css). Other colours are the author's.
 */
function themePictures(root: HTMLElement): void {
  for (const el of root.querySelectorAll('svg *')) {
    for (const name of ['fill', 'stroke']) {
      const colour = el.getAttribute(name)?.toLowerCase();
      if (colour === '#000000') el.setAttribute(name, 'currentColor');
      else if (colour === '#ffffff') el.classList.add(`wb-page-${name}`);
    }
  }
}

/** HTML with the pretty-printing whitespace of typst.ts taken out, so a hash does not depend on it. */
/** By default node-html-parser keeps <pre> as raw text, which would hide the <code> inside from queries. */
const PARSE = { comment: false, blockTextElements: { script: true, style: true, noscript: true } };

const normalized = (html: string) => html.replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A title from chapter.yml as HTML: `code` in backticks becomes <code>. */
export const titleHtml = (title: string) => escapeHtml(title).replace(/`([^`]+)`/g, '<code>$1</code>');

export interface XrefTarget {
  titleHtml: string;
  /** False when its chapter is not in this build: the link is shown, but not as a link. */
  built: boolean;
}

export interface Post {
  /** Id → title, for every item of the course. */
  xref: (id: string) => XrefTarget | undefined;
  highlighter: CodeHighlighter;
  /** Language of code that names none. */
  codeLanguage: string | null;
  /** Works out Haskell expressions for the widgets that show computed values. */
  evaluate: (setup: string, exprs: string[]) => Promise<Evaluation[]>;
}

export interface Problem {
  severity: 'error' | 'warning';
  message: string;
}

/**
 * Splits a compiled document into an ItemText. `inlineRemarks`: lessons and checklists keep their remarks where the
 * author put them.
 */
export async function splitDocument(html: string, o: { inlineRemarks: boolean }, post: Post): Promise<{ text: ItemText; css: string; problems: Problem[] }> {
  const doc = parse(html, PARSE);
  const css = doc
    .querySelectorAll('head style')
    .map((s) => s.rawText)
    .join('\n');
  const body = doc.querySelector('body') ?? doc;
  sanitize(body);
  themePictures(body);
  const problems: Problem[] = [];
  await prepareWidgets(body, post, problems);

  const take = (kind: string) => {
    const out: HTMLElement[] = [];
    for (const el of body.querySelectorAll(`aside[data-wb="${kind}"]`)) {
      out.push(el);
      el.remove();
    }
    return out;
  };
  const remarks = o.inlineRemarks ? [] : take('remark');
  const hints = take('hint');
  const samples = take('sample');
  const questions = take('question');
  take('draft');

  const finish = async (el: HTMLElement) => {
    flattenPrimes(el);
    fillXrefs(el, post, problems);
    await highlightCode(el, post);
    return el.innerHTML.trim();
  };
  // A question's id is the hash of its HTML as written (before titles and highlighting are filled in).
  const text: ItemText = {
    html: await finish(body),
    css: '',
    remarks: await Promise.all(remarks.map(finish)),
    hints: await Promise.all(hints.map(finish)),
    samples: await Promise.all(samples.map(finish)),
    questions: await Promise.all(
      questions.map(async (q) => ({ id: crypto.createHash('sha1').update(normalized(q.innerHTML)).digest('hex').slice(0, 12), html: await finish(q) })),
    ),
  };
  return { text, css, problems };
}

/** A widget's `data-*` attributes by their names without `data-`, as the app reads them (`dataset`). */
function datasetOf(el: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(el.attributes)) {
    if (name.startsWith('data-')) out[name.slice(5).replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())] = value;
  }
  return out;
}

/**
 * What the build does for widgets: computes the results a widget shows (`data-results`, expression → result), checks
 * and reads the tree of an `sld-tree` (`data-results`, what the picture is drawn from), and turns the marks `[[id|text]]` in a `compare`'s code into private-use characters, which survive highlighting and
 * which the app wraps (U+E101 + n opens mark n, U+E0FF closes it).
 */
async function prepareWidgets(root: HTMLElement, post: Post, problems: Problem[]): Promise<void> {
  for (const el of root.querySelectorAll('div[data-widget]')) {
    const kind = el.getAttribute('data-widget') ?? '';
    const attrs = datasetOf(el);
    const request = requestOf(kind, attrs);
    if (request?.exprs.length) {
      const exprs = [...new Set(request.exprs)];
      const results = (await post.evaluate(request.setup, exprs)).map((r) => (r.ok ? r : { ok: false as const, error: r.error.split('\n')[0]! }));
      if (results.every((r) => !r.ok)) {
        const first = results[0] as { error: string };
        problems.push({ severity: 'warning', message: `${kind}: none of its ${exprs.length} result(s) could be computed: ${first.error.split('\n')[0]}` });
      }
      el.setAttribute('data-results', JSON.stringify(Object.fromEntries(exprs.map((e, i) => [e, results[i]]))));
    }
    if (kind === 'sld-tree') {
      const [tree, program] = [attrs['tree'] ?? '', attrs['program'] ?? ''];
      try {
        const wrong = (await checkTree(tree, program)).filter((d) => d.severity === 'error');
        for (const d of wrong) problems.push({ severity: 'error', message: `sld-tree: ${d.in}, line ${d.line}: ${d.code} ${d.message}` });
        if (!wrong.length) el.setAttribute('data-results', await readTree(tree, program));
      } catch (e) {
        problems.push({ severity: 'error', message: `sld-tree: ${(e as Error).message}` });
      }
    }
    if (kind === 'compare') {
      let ids: string[] = [];
      try {
        ids = Object.keys(JSON.parse(attrs['config'] ?? '{}').pairs ?? {});
      } catch {
        problems.push({ severity: 'error', message: 'compare: its configuration is not JSON' });
      }
      for (const code of el.querySelectorAll('code')) {
        const text = code.text;
        const marked = text.replace(/\[\[([\w-]+)\|([\s\S]*?)\]\]/g, (_all, id: string, inner: string) => {
          const i = ids.indexOf(id);
          if (i < 0) problems.push({ severity: 'error', message: `compare: the mark "${id}" is not in pairs` });
          return i < 0 ? inner : `${String.fromCharCode(0xe101 + i)}${inner}\ue0ff`;
        });
        if (marked !== text) code.set_content(escapeHtml(marked));
      }
    }
  }
}

/** `a.wb-xref[data-xref]`: the id must exist; an empty link gets the target's title. */
function fillXrefs(root: HTMLElement, post: Post, problems: Problem[]): void {
  for (const a of root.querySelectorAll('a.wb-xref')) {
    const id = a.getAttribute('data-xref') ?? '';
    const target = post.xref(id);
    if (!target) {
      problems.push({ severity: 'error', message: `xref: unknown id "${id}"` });
      continue;
    }
    if (!a.innerHTML.trim()) a.set_content(target.titleHtml);
    a.setAttribute('href', `#/item/${id}`);
    if (!target.built) {
      a.tagName = 'span';
      a.removeAttribute('href');
      a.classList.add('wb-xref-pending');
      a.setAttribute('title', 'not in this build yet');
    }
  }
}

async function highlightCode(root: HTMLElement, post: Post): Promise<void> {
  for (const code of root.querySelectorAll('code')) {
    const lang = code.getAttribute('data-lang') ?? post.codeLanguage;
    if (!lang) continue;
    const highlighted = await post.highlighter.inner(code.text, lang);
    if (highlighted !== null) {
      code.set_content(highlighted);
      code.classList.add('wb-hl');
    }
  }
}

const PLAIN = new Set(['text', 'txt', 'plain']);

/** Code in texts, coloured by the editor's own modes (`app/src/highlight.ts`), so that both colour code alike. */
export class CodeHighlighter {
  /** Languages without a mode, for a warning. */
  unknown = new Set<string>();

  /** The inside of a <code> element for this text, or null for a language without a mode. */
  async inner(text: string, lang: string): Promise<string | null> {
    // `text` (and `txt`, `plain`) ask for no highlighting.
    if (PLAIN.has(lang)) return null;
    const html = highlightHtml(text, lang);
    if (html === null) this.unknown.add(lang);
    return html;
  }
}
