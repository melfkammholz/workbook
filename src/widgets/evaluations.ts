// The Haskell expressions whose values the fold widgets and `bracketing` show. Every one is fixed by the widget's
// configuration, so the build evaluates them all and writes the results into the widget (`data-results`); the app
// looks them up by the expression's text. Both sides build the text with the functions here, so they always agree.

import { arg, fieldVars, foldSetup, parseValue, planFold, show, type FoldPlan, type Term } from './fold.ts';

export type Evaluation = { ok: true; value: string } | { ok: false; error: string };

/** What a widget asks: definitions to load (a module body, may be empty), then expressions to show. */
export interface Request {
  setup: string;
  exprs: string[];
}

/** The kinds whose results the build computes. */
export const EVALUATED = new Set(['fold-explorer', 'fold-tree', 'fold-steps', 'bracketing']);

// ───────────────────────── fold-explorer ─────────────────────────

export interface ExplorerConfig {
  values: string[];
  /** Type of the values, e.g. `Maybe Int`, so the interpreter need not guess. */
  type: string | null;
  /** Per result type: for each constructor, bodies of its function to choose from. */
  results: ({ type: string } & Record<string, string[] | string>)[];
  fold: string | null;
}

export const explorerOptions = (r: ExplorerConfig['results'][number], name: string): string[] => {
  const o = r[name];
  return Array.isArray(o) ? o : typeof o === 'string' ? [o] : [];
};

const fnOf = (body: string, vars: string[]) => (vars.length ? `(\\${vars.join(' ')} -> ${body})` : arg(body));

/** The fold applied to a value, with the picked answer for each constructor. */
export const explorerExpr = (plan: FoldPlan, cfg: ExplorerConfig, value: string, r: ExplorerConfig['results'][number], picks: number[]) =>
  `${plan.fold} ${plan.constructors.map((c, i) => fnOf(explorerOptions(r, c.name)[picks[i]!] ?? 'undefined', fieldVars(c.fields.length))).join(' ')} (${value}${cfg.type ? ` :: ${cfg.type}` : ''})`;

/** Every combination: there are few, and choosing then answers at once. */
export function explorerExprs(plan: FoldPlan, cfg: ExplorerConfig): string[] {
  const cons = plan.constructors;
  const out: string[] = [];
  for (const r of cfg.results) {
    const counts = cons.map((c) => Math.max(1, explorerOptions(r, c.name).length));
    const walk = (i: number, ps: number[]) => {
      if (i === cons.length) for (const v of cfg.values) out.push(explorerExpr(plan, cfg, v, r, ps));
      else for (let k = 0; k < counts[i]!; k++) walk(i + 1, [...ps, k]);
    };
    walk(0, []);
  }
  return out;
}

// ───────────────────────── trees ─────────────────────────

/** A node of the picture. Lists of subtrees are drawn as the subtrees themselves. */
export interface Node {
  term: Term;
  children: Node[];
}
export const nodeOf = (t: Term): Node => ({ term: t, children: t.children.flatMap((c) => (c.list ? c.children : [c])).map(nodeOf) });
/** Constructor nodes from the leaves up. */
export const postOrder = (n: Node): Node[] => [...n.children.flatMap(postOrder), ...(n.term.ci !== null ? [n] : [])];

// ───────────────────────── fold-tree ─────────────────────────

export interface TreeConfig {
  value: string;
  /** For each constructor, the function passed to the fold, e.g. the constructor itself. */
  functions: Record<string, string>;
  type: string | null;
  fold: string | null;
}

export const treeHasFunctions = (plan: FoldPlan, cfg: TreeConfig) => plan.constructors.every((c) => cfg.functions[c.name]);

/** The value of every constructor node, from the leaves up. */
export function treeExprs(plan: FoldPlan, cfg: TreeConfig, order: Node[]): string[] {
  if (!treeHasFunctions(plan, cfg)) return [];
  const fns = plan.constructors.map((c) => arg(cfg.functions[c.name] ?? 'undefined')).join(' ');
  return order.map((n) => `${plan.fold} ${fns} (${show(n.term)}${cfg.type ? ` :: ${cfg.type}` : ''})`);
}

// ───────────────────────── fold-steps ─────────────────────────

export interface StepsFold {
  name: string;
  /** For each constructor, the function passed for it. */
  functions: Record<string, string>;
  note?: string | null;
}

export interface StepsConfig {
  value: string;
  type: string | null;
  fold: string | null;
  folds: StepsFold[];
  /** Answers to offer before folding. The right one is whatever the interpreter computes. */
  predict: string[] | null;
}

/** A term with one subterm replaced by `undefined`: does the result still come out without it? */
export function without(t: Term, target: Term): Term {
  if (t === target) return { ci: null, text: 'undefined', children: [] };
  return { ...t, children: t.children.map((c) => without(c, target)) };
}

export const stepsFns = (plan: FoldPlan, fold: StepsFold) => plan.constructors.map((c) => arg(fold.functions[c.name] ?? 'undefined')).join(' ');

/**
 * For one fold: every subtree's value (in `order`), then for every subtree but the root whether the whole still comes
 * out without it (in `order` without the root).
 */
export function stepsExprs(plan: FoldPlan, cfg: StepsConfig, fold: StepsFold, root: Term, order: Node[], tree: Node): string[] {
  const fns = stepsFns(plan, fold);
  const typed = (src: string) => (cfg.type ? `(${src} :: ${cfg.type})` : arg(src));
  return [
    ...order.map((n) => `${plan.fold} ${fns} ${typed(show(n.term))}`),
    ...order.filter((n) => n !== tree).map((n) => `${plan.fold} ${fns} ${typed(show(without(root, n.term)))}`),
  ];
}

// ───────────────────────── bracketing ─────────────────────────

export interface BracketingOp {
  op: string;
  list: string[];
  assoc: boolean;
  starts: { value: string; neutral: boolean }[];
}

/** `foldr (+) 0 [1, 2, 3]` and its foldl twin. */
export const bracketingCall = (dir: 'foldr' | 'foldl', o: BracketingOp, start: string) => `${dir} (${o.op}) ${arg(start)} [${o.list.join(', ')}]`;

export const bracketingExprs = (ops: BracketingOp[]) =>
  ops.flatMap((o) => o.starts.flatMap((s) => [bracketingCall('foldr', o, s.value), bracketingCall('foldl', o, s.value)]));

// ───────────────────────── all of a widget ─────────────────────────

/**
 * What a widget needs computed, from its `data-*` attributes (`decl`, `config`), or null if it computes nothing or
 * cannot be read (the widget then says so itself).
 */
export function requestOf(kind: string, attrs: Record<string, string>): Request | null {
  if (!EVALUATED.has(kind)) return null;
  if (kind === 'bracketing') {
    try {
      const ops = (JSON.parse(attrs['config'] ?? '{}') as { ops?: BracketingOp[] }).ops ?? [];
      return { setup: '', exprs: bracketingExprs(ops) };
    } catch {
      return null;
    }
  }
  const decl = attrs['decl'] ?? '';
  let cfg: { fold?: string | null };
  try {
    cfg = JSON.parse(attrs['config'] ?? '{}');
  } catch {
    return null;
  }
  const plan = planFold(decl, cfg.fold ?? undefined);
  if ('error' in plan) return null;
  const setup = foldSetup(plan, decl);
  if (kind === 'fold-explorer') {
    const c = cfg as ExplorerConfig;
    return c.values?.length && c.results?.length ? { setup, exprs: explorerExprs(plan, c) } : null;
  }
  const c = cfg as TreeConfig & StepsConfig;
  const term = parseValue(c.value ?? '', plan);
  if ('error' in term) return null;
  const tree = nodeOf(term);
  const order = postOrder(tree);
  if (kind === 'fold-tree') return { setup, exprs: treeExprs(plan, c, order) };
  return { setup, exprs: (c.folds ?? []).flatMap((f) => stepsExprs(plan, c, f, term, order, tree)) };
}
