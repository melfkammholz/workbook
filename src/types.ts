// The data the build writes and the app reads: `data/course.json` (with the threads) and `data/chapters/<id>.json`.

/** A text compiled from Typst, with the marked parts split out (see format/typst.md). */
export interface ItemText {
  /** The body without the split-out asides. */
  html: string;
  /** Typst's own <style>, if the text needs one beyond the default. */
  css: string;
  /** Exercises only; lessons and checklists keep them inline. */
  remarks: string[];
  hints: string[];
  samples: string[];
  /** Checklists: the questions, id = hash of the question's HTML. */
  questions: { id: string; html: string }[];
}

/** `sld`: an SLD tree in sldcheck's notation, checked against a Prolog program (see Code.support).
 *  `eq`: an equational proof, checked by eqcheck against a theory (likewise). */
export type Language = 'haskell' | 'prolog' | 'sld' | 'eq';

export interface CodeFile {
  path: string;
  /** What the student starts with. */
  starter: string;
  /** The reference solution; null if the file has no TEMPLATE block. */
  solution: string | null;
}

export interface Code {
  language: Language;
  /** The shared file group the files belong to: the student's work is saved once per group. */
  group: { id: string; exercises: string[] } | null;
  /** The student's files. Empty for a scratch editor, which starts empty. */
  files: CodeFile[];
  /** Read-only files the student's code imports. For an SLD tree or a proof: the program or theory it is checked against, alone. */
  support: { path: string; text: string }[];
  /** The test program, with a `main`. Null for an SLD tree or a proof, which its program or theory tests. */
  check: { path: string; text: string } | null;
  /** Extra compiler flags. */
  options: string[];
}

interface ItemBase {
  id: string;
  title: string;
  /** The title as HTML: `code` in backticks becomes <code>. */
  titleHtml: string;
  text: ItemText;
}

export interface Exercise extends ItemBase {
  kind: 'exercise';
  level: 1 | 2 | 3;
  extra: boolean;
  code: Code | null;
}

export interface Lesson extends ItemBase {
  kind: 'lesson';
  extra: boolean;
}

export interface Checklist extends ItemBase {
  kind: 'checklist';
}

export interface Section {
  kind: 'section';
  title: string;
  titleHtml: string;
}

export type Item = Exercise | Lesson | Checklist | Section;

export interface Chapter {
  id: string;
  title: string;
  summary: string;
  intro: ItemText | null;
  scratch: Language | null;
  items: Item[];
}

/** An item as the navigation lists it, without its text. */
export type ItemRef =
  | { kind: 'section'; titleHtml: string }
  | { kind: 'exercise'; id: string; titleHtml: string; level: 1 | 2 | 3; extra: boolean; hasCode: boolean }
  | { kind: 'lesson'; id: string; titleHtml: string; extra: boolean }
  | { kind: 'checklist'; id: string; titleHtml: string };

export interface ChapterRef {
  id: string;
  title: string;
  summary: string;
  /** False for chapters not in this build (not ported yet): listed, but without items. */
  built: boolean;
  items: ItemRef[];
}

export interface Course {
  /** Changes with every build that changes the content; the app uses it to see an update. */
  version: string;
  title: string;
  language: string;
  landing: ItemText | null;
  parts: { title: string; summary: string; chapters: ChapterRef[] }[];
  /** Paths through items of several chapters, in the order `workbook.yml` lists them (see format/threads.md). */
  threads: ThreadRef[];
  /** Which runtimes the built chapters need, so the app knows what it can offer. */
  runtimes: Language[];
}

/** A thread: a path through items, across chapters. */
export interface ThreadRef {
  id: string;
  title: string;
  titleHtml: string;
  summary: string;
  /** Its items in order, each with its chapter; an item of a chapter not in this build is listed but not linked. */
  steps: { id: string; chapter: string; titleHtml: string }[];
}
