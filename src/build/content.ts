// Reads a course (workbook.yml, chapter.yml files) and compiles the chosen chapters into the data the app reads.
// Formats: format/chapter-yml.md, format/threads.md and format/typst.md.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { Chapter, ChapterRef, Code, Course, Item, ItemRef, ItemText, Language, ThreadRef } from '../types.ts';
import { fromBibtex, type Work } from './bib.ts';
import { splitTemplate, TemplateError } from './code.ts';
import { checkProof } from './eqcheck.ts';
import { checkTree } from './sldcheck.ts';
import type { Evaluator } from './evaluate.ts';
import { CodeHighlighter, splitDocument, titleHtml, type XrefTarget } from './html.ts';
import { TypstCompiler, type Diagnostic } from './typst.ts';

export interface Message {
  severity: 'error' | 'warning';
  file: string;
  line?: number;
  column?: number;
  message: string;
}

export interface BuildResult {
  course: Course;
  chapters: Chapter[];
  /** The Typst CSS most texts share, written once. */
  typstCss: string;
  messages: Message[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

const KINDS = ['section', 'lesson', 'exercise', 'checklist'] as const;
type Kind = (typeof KINDS)[number];
const LANGUAGES: Record<string, Language> = { haskell: 'haskell', prolog: 'prolog' };
const EXTENSIONS: Record<string, Language> = { '.hs': 'haskell', '.pl': 'prolog', '.sld': 'sld', '.eq': 'eq' };

interface RawItem {
  kind: Kind;
  /** Id, or the heading for a section. */
  head: string;
  fields: Obj;
}

interface RawChapter {
  id: string;
  dir: string;
  file: string;
  title: string;
  summary: string;
  intro: string | null;
  scratch: Language | null;
  /** The shared file groups it declares, by name. */
  shared: Map<string, { files: string[]; support: string[] }>;
  items: RawItem[];
}

/** `evaluator` works out what widgets show (see evaluate.ts); the caller closes it. */
export async function buildContent(root: string, o: { chapters?: string[]; evaluator: Evaluator }): Promise<BuildResult> {
  const messages: Message[] = [];
  const err = (file: string, message: string, line?: number) => messages.push({ severity: 'error', file, message, ...(line ? { line } : {}) });
  const warn = (file: string, message: string) => messages.push({ severity: 'warning', file, message });

  // ── workbook.yml ──
  const wb = readYaml(root, 'workbook.yml', err);
  const language = str(wb['language']) || 'de';
  const parts = Array.isArray(wb['parts']) ? wb['parts'].filter(isObj) : [];
  if (!str(wb['title'])) err('workbook.yml', 'missing "title"');
  if (!parts.length) err('workbook.yml', 'missing "parts"');

  // ── every chapter.yml: ids and titles of the whole course, for links ──
  const allChapters: RawChapter[] = [];
  for (const part of parts) {
    for (const id of Array.isArray(part['chapters']) ? part['chapters'].map(str) : []) {
      const ch = readChapter(root, id, err);
      if (ch) allChapters.push(ch);
    }
  }
  const known = new Set(allChapters.map((c) => c.id));
  for (const id of o.chapters ?? []) if (!known.has(id)) err('workbook.yml', `--chapters: no chapter "${id}" in parts`);
  const selected = new Set(o.chapters?.length ? o.chapters : allChapters.map((c) => c.id));

  const groups = groupOrder(allChapters);
  const targets = new Map<string, XrefTarget & { chapter: string }>();
  for (const ch of allChapters) {
    for (const it of ch.items) {
      if (it.kind === 'section') continue;
      if (targets.has(it.head)) err(ch.file, `duplicate id "${it.head}" (also in ${targets.get(it.head)!.chapter})`);
      else targets.set(it.head, { titleHtml: titleHtml(str(it.fields['title']) || it.head), built: selected.has(ch.id), chapter: ch.id });
    }
  }

  const threads = readThreads(root, wb, targets, err, warn);

  // ── references ──
  let works: Work[] = [];
  if (fs.existsSync(path.join(root, 'references.bib'))) {
    works = fromBibtex(fs.readFileSync(path.join(root, 'references.bib'), 'utf8'));
    const seen = new Set<string>();
    for (const w of works) {
      if (seen.has(w.key)) err('references.bib', `duplicate key "${w.key}"`);
      seen.add(w.key);
      if (!w.title) err('references.bib', `"${w.key}" has no title`);
    }
  }

  // ── compile ──
  const typst = new TypstCompiler(root, language, works);
  const highlighter = new CodeHighlighter();
  const styles = new Map<string, number>();
  const textCss = new Map<ItemText, string>();

  const compileText = async (file: string, kind: 'exercise' | 'lesson' | 'checklist' | 'page', codeLanguage: string | null): Promise<ItemText | null> => {
    if (!fs.existsSync(path.join(root, file))) {
      err(file, 'text file not found');
      return null;
    }
    const r = typst.compile({ file, codeLanguage, dir: path.dirname(file) });
    for (const d of r.diagnostics) messages.push(fromTypst(d));
    if (r.html === null) return null;
    const post = { xref: (id: string) => targets.get(id), highlighter, codeLanguage, evaluate: (setup: string, exprs: string[]) => o.evaluator.evaluate(setup, exprs) };
    const { text, css, problems } = await splitDocument(r.html, { inlineRemarks: kind !== 'exercise' }, post);
    for (const p of problems) messages.push({ ...p, file });
    if (kind === 'checklist' && !text.questions.length) warn(file, 'a checklist without #question');
    if (kind !== 'checklist' && text.questions.length) err(file, '#question belongs in a checklist');
    styles.set(css, (styles.get(css) ?? 0) + 1);
    textCss.set(text, css);
    return text;
  };
  const empty: ItemText = { html: '', css: '', remarks: [], hints: [], samples: [], questions: [] };

  const landingFile = str(wb['landing']);
  const landing = landingFile ? await compileText(landingFile, 'page', null) : null;

  const chapters: Chapter[] = [];
  const cited = new Set<string>();
  for (const ch of allChapters) {
    if (!selected.has(ch.id)) continue;
    const rel = (f: string) => path.posix.join('chapters', ch.id, f);
    for (const f of [ch.intro, ...ch.items.map((i) => str(i.fields['text']) || `${i.head}.typ`)]) {
      if (f && fs.existsSync(path.join(root, rel(f)))) for (const k of citedKeys(fs.readFileSync(path.join(root, rel(f)), 'utf8'))) cited.add(k);
    }
    const items: Item[] = [];
    for (const it of ch.items) {
      const title = str(it.fields['title']);
      if (it.kind === 'section') {
        items.push({ kind: 'section', title: it.head, titleHtml: titleHtml(it.head) });
        continue;
      }
      const id = it.head;
      if (!ID.test(id)) err(ch.file, `id "${id}": lowercase letters, digits and hyphens only`);
      if (it.kind !== 'checklist' && !title) err(ch.file, `${it.kind} "${id}" has no title`);
      const textFile = rel(str(it.fields['text']) || `${id}.typ`);
      if (it.kind === 'exercise') {
        const code = readCode(root, ch, id, it.fields['code'], err, { chapters: allChapters, ids: targets, groups });
        if (code?.language === 'sld') await checkReferenceTree(code, `${ch.file} (${id})`, err);
        if (code?.language === 'eq') await checkReferenceProof(code, `${ch.file} (${id})`, err);
        // Code in an SLD exercise's text is the program's, in Prolog; in a proof's, it is Haskell.
        const inText = { sld: 'prolog', eq: 'haskell' } as const;
        const text = (await compileText(textFile, 'exercise', code ? (code.language === 'sld' || code.language === 'eq' ? inText[code.language] : code.language) : ch.scratch)) ?? empty;
        const level = Number(it.fields['level'] ?? 1);
        if (![1, 2, 3].includes(level)) err(ch.file, `exercise "${id}": level must be 1, 2 or 3`);
        items.push({ kind: 'exercise', id, title, titleHtml: titleHtml(title), text, level: level as 1 | 2 | 3, extra: it.fields['extra'] === true, code });
      } else if (it.kind === 'lesson') {
        const text = (await compileText(textFile, 'lesson', ch.scratch)) ?? empty;
        items.push({ kind: 'lesson', id, title, titleHtml: titleHtml(title), text, extra: it.fields['extra'] === true });
      } else {
        const t = title || (language === 'de' ? 'Selbstevaluation' : 'Self-evaluation');
        const text = (await compileText(textFile, 'checklist', ch.scratch)) ?? empty;
        items.push({ kind: 'checklist', id, title: t, titleHtml: titleHtml(t), text });
      }
    }
    const intro = ch.intro ? await compileText(rel(ch.intro), 'page', ch.scratch) : null;
    chapters.push({ id: ch.id, title: ch.title, summary: ch.summary, intro, scratch: ch.scratch, items });
  }
  // Which exercises of this build work in each shared group.
  const members = new Map<string, string[]>();
  for (const c of chapters) for (const i of c.items) if (i.kind === 'exercise' && i.code?.group) members.set(i.code.group.id, [...(members.get(i.code.group.id) ?? []), i.id]);
  for (const c of chapters) for (const i of c.items) if (i.kind === 'exercise' && i.code?.group) i.code.group.exercises = members.get(i.code.group.id)!;
  for (const w of works) if (!cited.has(w.key) && selected.size === allChapters.length) warn('references.bib', `"${w.key}" is cited nowhere`);
  for (const lang of highlighter.unknown) warn('', `code in language "${lang}" is not highlighted (the editor has no mode for it)`);

  // The CSS most texts share goes into one file; a text keeps its own only if it differs.
  const typstCss = [...styles.entries()].filter(([css]) => css).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  for (const [text, css] of textCss) text.css = css === typstCss ? '' : css;

  const chapterRef = (raw: RawChapter): ChapterRef => {
    const built = chapters.find((c) => c.id === raw.id);
    return { id: raw.id, title: raw.title, summary: raw.summary, built: !!built, items: built ? built.items.map(itemRef) : [] };
  };
  const course: Course = {
    version: '',
    title: str(wb['title']),
    language,
    landing,
    parts: parts.map((p) => ({
      title: str(p['title']),
      summary: str(p['summary']),
      chapters: (Array.isArray(p['chapters']) ? p['chapters'].map(str) : []).flatMap((id) => {
        const raw = allChapters.find((c) => c.id === id);
        return raw ? [chapterRef(raw)] : [];
      }),
    })),
    threads,
    runtimes: [...new Set(chapters.flatMap((c) => c.items.flatMap((i) => (i.kind === 'exercise' && i.code ? [i.code.language] : []))))],
  };
  course.version = crypto.createHash('sha1').update(JSON.stringify([course, chapters, typstCss])).digest('hex').slice(0, 12);
  return { course, chapters, typstCss, messages };
}

function itemRef(i: Item): ItemRef {
  switch (i.kind) {
    case 'section':
      return { kind: 'section', titleHtml: i.titleHtml };
    case 'exercise':
      return { kind: 'exercise', id: i.id, titleHtml: i.titleHtml, level: i.level, extra: i.extra, hasCode: i.code !== null };
    case 'lesson':
      return { kind: 'lesson', id: i.id, titleHtml: i.titleHtml, extra: i.extra };
    case 'checklist':
      return { kind: 'checklist', id: i.id, titleHtml: i.titleHtml };
  }
}

const fromTypst = (d: Diagnostic): Message => ({ severity: d.severity, file: d.file, line: d.line, column: d.column, message: d.message });

const citedKeys = (typst: string) => [...typst.matchAll(/#?cite-work\s*\(\s*"([^"]*)"/g)].map((m) => m[1]!);

function readYaml(root: string, file: string, err: (file: string, message: string, line?: number) => void): Obj {
  const p = path.join(root, file);
  if (!fs.existsSync(p)) {
    err(file, 'not found');
    return {};
  }
  try {
    const v: unknown = YAML.parse(fs.readFileSync(p, 'utf8'));
    if (isObj(v)) return v;
    err(file, 'expected a map at the top');
  } catch (e) {
    const line = (e as { linePos?: { line: number }[] }).linePos?.[0]?.line;
    err(file, `invalid YAML: ${(e as Error).message.split('\n')[0]}`, line);
  }
  return {};
}

function readChapter(root: string, id: string, err: (file: string, message: string, line?: number) => void): RawChapter | null {
  const file = path.posix.join('chapters', id, 'chapter.yml');
  const y = readYaml(root, file, err);
  if (!Object.keys(y).length) return null;
  const scratch = str(y['scratch']);
  if (scratch && !LANGUAGES[scratch]) err(file, `scratch: "${scratch}" is not haskell or prolog`);
  const items: RawItem[] = [];
  for (const raw of Array.isArray(y['items']) ? y['items'] : []) {
    if (!isObj(raw)) {
      err(file, 'an item that is not a map');
      continue;
    }
    const [first] = Object.keys(raw);
    if (!first || !(KINDS as readonly string[]).includes(first)) {
      err(file, `an item's first key must be one of ${KINDS.join(', ')}, not "${first ?? ''}"`);
      continue;
    }
    items.push({ kind: first as Kind, head: str(raw[first]), fields: raw });
  }
  if (!str(y['title'])) err(file, 'missing "title"');
  const shared = new Map<string, { files: string[]; support: string[] }>();
  if (y['shared'] !== undefined && !isObj(y['shared'])) err(file, '"shared" must be a map of group names');
  for (const [name, g] of Object.entries(isObj(y['shared']) ? y['shared'] : {})) {
    const files = isObj(g) && Array.isArray(g['files']) ? g['files'].map(str).filter(Boolean) : [];
    if (!files.length) err(file, `shared group "${name}" lists no "files"`);
    shared.set(name, { files, support: isObj(g) && Array.isArray(g['support']) ? g['support'].map(str).filter(Boolean) : [] });
  }
  return { id, shared, dir: path.join(root, 'chapters', id), file, title: str(y['title']), summary: str(y['summary']), intro: str(y['intro']) || null, scratch: LANGUAGES[scratch] ?? null, items };
}

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The threads `workbook.yml` lists, from `threads/<id>.yml`; their steps must be items of the course. */
function readThreads(
  root: string,
  wb: Obj,
  targets: Map<string, XrefTarget & { chapter: string }>,
  err: (file: string, message: string, line?: number) => void,
  warn: (file: string, message: string) => void,
): ThreadRef[] {
  const raw = wb['threads'];
  if (raw !== undefined && !Array.isArray(raw)) err('workbook.yml', '"threads" must be a list of thread ids');
  const ids = Array.isArray(raw) ? raw.map(str) : [];
  const out: ThreadRef[] = [];
  for (const id of ids) {
    if (!ID.test(id)) err('workbook.yml', `thread id "${id}": lowercase letters, digits and hyphens only`);
    if (out.some((t) => t.id === id)) {
      err('workbook.yml', `thread "${id}" is listed twice`);
      continue;
    }
    const file = path.posix.join('threads', `${id}.yml`);
    const y = readYaml(root, file, err);
    if (!Object.keys(y).length) continue;
    const title = str(y['title']);
    if (!title) err(file, 'missing "title"');
    const steps: ThreadRef['steps'] = [];
    if (!Array.isArray(y['steps']) || !y['steps'].length) err(file, '"steps" must be a list of item ids');
    for (const s of Array.isArray(y['steps']) ? y['steps'] : []) {
      const step = str(s);
      const target = targets.get(step);
      if (!step) err(file, 'a step that is not an item id');
      else if (!target) err(file, `step "${step}": there is no lesson, exercise or checklist with this id`);
      else if (steps.some((x) => x.id === step)) err(file, `step "${step}" is listed twice`);
      else steps.push({ id: step, chapter: target.chapter, titleHtml: target.titleHtml });
    }
    out.push({ id, title, titleHtml: titleHtml(title), summary: str(y['summary']), steps });
  }
  // A thread file nobody lists is likely a forgotten one.
  const dir = path.join(root, 'threads');
  if (fs.existsSync(dir))
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.yml')).sort())
      if (!ids.includes(f.slice(0, -4))) warn(path.posix.join('threads', f), 'not listed under "threads" in workbook.yml, so not built');
  return out;
}

interface CodeContext {
  chapters: RawChapter[];
  /** Every item id of the course, to check the names in TEMPLATE blocks. */
  ids: Map<string, unknown>;
  /** The exercises of each shared group, in course order, whichever chapters are built. */
  groups: Map<string, string[]>;
}

/** The group id a `code.shared` names, `chapter/name`; a bare name is the chapter's own. */
const groupId = (ch: RawChapter, shared: string) => (shared.includes('/') ? shared : `${ch.id}/${shared}`);

/** Every shared group's exercises, in course order. */
function groupOrder(chapters: RawChapter[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const ch of chapters) {
    for (const it of ch.items) {
      const shared = isObj(it.fields['code']) ? str(it.fields['code']['shared']) : '';
      if (it.kind === 'exercise' && shared) out.set(groupId(ch, shared), [...(out.get(groupId(ch, shared)) ?? []), it.head]);
    }
  }
  return out;
}

function readCode(root: string, ch: RawChapter, id: string, raw: unknown, err: (file: string, message: string, line?: number) => void, ctx: CodeContext): Code | null {
  if (raw === undefined) return null;
  const where = `${ch.file} (${id})`;
  if (!isObj(raw)) {
    err(where, '"code" must be a map');
    return null;
  }
  const read = (dir: string, f: string): string | null => {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) {
      err(where, `file not found: ${f}`);
      return null;
    }
    return fs.readFileSync(p, 'utf8');
  };

  // A shared group: its files are the student's, from the chapter that declares it.
  const sharedName = str(raw['shared']);
  let group: { chapter: RawChapter; name: string; files: string[]; support: string[] } | null = null;
  if (sharedName) {
    const [chapterId, name] = sharedName.includes('/') ? sharedName.split('/', 2) as [string, string] : [ch.id, sharedName];
    const owner = ctx.chapters.find((c) => c.id === chapterId);
    const g = owner?.shared.get(name);
    if (!owner || !g) err(where, `code.shared: no shared group "${name}" in chapter ${chapterId}`);
    else group = { chapter: owner, name, ...g };
    if (raw['file'] !== undefined) err(where, 'code.shared and code.file do not go together: the group names the files');
  }

  const file = str(raw['file']);
  const paths = group ? group.files : file ? [file] : [];
  let language: Language | undefined;
  if (paths.length) {
    const langs = new Set(paths.map((f) => EXTENSIONS[path.extname(f)]));
    language = langs.size === 1 ? [...langs][0] : undefined;
    if (!language) err(where, `${paths.join(', ')}: only .hs, .pl, .sld or .eq files, not mixed`);
  } else if (!sharedName) {
    language = LANGUAGES[str(raw['language'])];
    if (!language) err(where, 'code needs a "file", "shared" or a "language" (haskell or prolog)');
  }
  if (!language) return null;

  const dir = group ? group.chapter.dir : ch.dir;
  const files: Code['files'] = [];
  for (const f of paths) {
    const text = read(dir, f);
    if (text === null) continue;
    try {
      const names = new Map<string, number>();
      // In a group, the solution is this exercise's with the earlier ones' solved too, as a student working in order has it.
      const order = group ? (ctx.groups.get(`${group.chapter.id}/${group.name}`) ?? [id]) : [];
      const reveal = group ? new Set(order.slice(0, order.indexOf(id) + 1)) : undefined;
      const { starter, solution } = splitTemplate(text, reveal, names);
      files.push({ path: path.posix.basename(f), starter, solution });
      const fileRel = path.posix.join('chapters', group ? group.chapter.id : ch.id, f);
      if (!group && names.size) err(fileRel, `a TEMPLATE block names an exercise ("${[...names.keys()][0]}"), but the file is in no shared group`, [...names.values()][0]);
      for (const [n, line] of names) if (!ctx.ids.has(n)) err(fileRel, `TEMPLATE ${n}: there is no exercise "${n}"`, line);
    } catch (e) {
      if (e instanceof TemplateError) err(path.posix.join('chapters', group ? group.chapter.id : ch.id, f), e.message, e.line);
      else throw e;
    }
  }
  const supportPaths = [...(group?.support ?? []), ...(Array.isArray(raw['support']) ? raw['support'].map(str) : [])];
  const support = supportPaths.flatMap((f, i) => {
    const text = read(i < (group?.support.length ?? 0) ? dir : ch.dir, f);
    return text === null ? [] : [{ path: path.posix.basename(f), text }];
  });
  const checkFile = str(raw['check']);
  const checkText = checkFile ? read(ch.dir, checkFile) : null;
  // An SLD tree is checked against its program, which the student sees read-only, as support files are.
  const programFile = str(raw['program']);
  if (language === 'sld') {
    if (group) err(where, 'an SLD tree cannot be in a shared group');
    if (paths.length !== 1) err(where, 'an SLD exercise has one file, the tree');
    if (checkFile) err(where, 'an SLD tree has no "check": its program is the test');
    if (support.length) err(where, 'an SLD tree has no "support" files, only its "program"');
    if (!programFile) err(where, 'an SLD tree needs the "program" it is checked against');
    else if (path.extname(programFile) !== '.pl') err(where, `program: ${programFile} must be a .pl file`);
    else {
      const text = read(ch.dir, programFile);
      if (text !== null) support.push({ path: path.posix.basename(programFile), text });
    }
  } else if (programFile) err(where, '"program" goes only with an SLD tree (a .sld file)');
  // So is a proof against its theory.
  const theoryFile = str(raw['theory']);
  if (language === 'eq') {
    if (group) err(where, 'a proof cannot be in a shared group');
    if (paths.length !== 1) err(where, 'a proof exercise has one file, the proof');
    if (checkFile) err(where, 'a proof has no "check": its theory says what to prove');
    if (support.length) err(where, 'a proof has no "support" files, only its "theory"');
    if (!theoryFile) err(where, 'a proof needs the "theory" it is checked against');
    else if (path.extname(theoryFile) !== '.eqt') err(where, `theory: ${theoryFile} must be a .eqt file`);
    else {
      const text = read(ch.dir, theoryFile);
      if (text !== null) support.push({ path: path.posix.basename(theoryFile), text });
    }
  } else if (theoryFile) err(where, '"theory" goes only with a proof (a .eq file)');
  const options = Array.isArray(raw['options']) ? raw['options'].map(str) : [];
  return {
    language,
    group: group ? { id: `${group.chapter.id}/${group.name}`, exercises: [] } : null,
    files,
    support,
    check: checkText === null ? null : { path: path.posix.basename(checkFile), text: checkText },
    options,
  };
}

/** The reference tree must be correct: sldcheck finds no error in it. */
async function checkReferenceTree(code: Code, where: string, err: (file: string, message: string, line?: number) => void): Promise<void> {
  const tree = code.files[0];
  const program = code.support[0];
  if (!tree || !program) return;
  if (tree.solution === null) return err(where, `${tree.path}: an SLD tree needs its reference solution (a TEMPLATE block)`);
  try {
    const found = await checkTree(tree.solution, program.text);
    // Lines count in the solution, the file without its #ifndef and #endif lines.
    for (const d of found.filter((x) => x.severity === 'error'))
      err(where, `the reference tree is wrong (${d.in === 'program' ? program.path : `${tree.path}, line ${d.line} of the solution`}): ${d.code} ${d.message}`);
  } catch (e) {
    err(where, String((e as Error).message ?? e));
  }
}

/** The reference proof must be complete: eqcheck finds no error in it, and every law is proven. */
async function checkReferenceProof(code: Code, where: string, err: (file: string, message: string, line?: number) => void): Promise<void> {
  const proof = code.files[0];
  const theory = code.support[0];
  if (!proof || !theory) return;
  if (proof.solution === null) return err(where, `${proof.path}: a proof needs its reference solution (a TEMPLATE block)`);
  try {
    const { diagnostics, goals } = await checkProof(proof.solution, theory.text);
    for (const d of diagnostics) err(where, `the reference proof is wrong (${proof.path}, line ${d.line} of the solution): ${d.message}`);
    for (const g of goals) if (g.status === 'open' || g.status === 'missing-case') err(where, `the reference proof does not show "${g.name}"${g.case ? `: the case ${g.case} is missing` : ''}`);
  } catch (e) {
    err(where, `${theory.path}: ${String((e as Error).message ?? e)}`);
  }
}
