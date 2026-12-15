// Prolog terms for the unification widgets: a parser, applying and composing substitutions, the disagreement set and
// the unification algorithm as chapter 17 teaches them (always on the original terms, new binding composed from the left).

/** A variable, or a functor with arguments (a constant has none). A list cell is the functor CONS. */
export type Term = { v: string } | { f: string; args: Term[] };
/** A position in a term: which argument to go into, from the root. */
export type Path = number[];
/** Bindings in the order they are written; identities are never in it. */
export type Subst = Map<string, Term>;

export const CONS = '[|]';
export const NIL = '[]';
export class TermError extends Error {}

export const isVar = (t: Term): t is { v: string } => 'v' in t;
export const isCons = (t: Term): t is { f: string; args: [Term, Term] } => !isVar(t) && t.f === CONS && t.args.length === 2;
export const keyOf = (p: Path) => p.join('.');

// ── parsing

/** Reads a term in Prolog's plain notation: variables, atoms, numbers, `f(…)` and lists; no operators. */
export function parseTerm(src: string): Term {
  let i = 0;
  const fail = (what: string): never => {
    throw new TermError(`${src}: ${what}`);
  };
  const space = () => {
    while (/\s/.test(src[i] ?? '')) i++;
  };
  const eat = (c: string) => {
    space();
    if (src[i] !== c) return false;
    i++;
    return true;
  };
  const expect = (c: string) => eat(c) || fail(`"${c}" expected at ${i + 1}`);
  const list = (): Term => {
    if (eat(']')) return { f: NIL, args: [] };
    const items = [term()];
    while (eat(',')) items.push(term());
    const tail: Term = eat('|') ? term() : { f: NIL, args: [] };
    expect(']');
    return items.reduceRight<Term>((t, h) => ({ f: CONS, args: [h, t] }), tail);
  };
  const term = (): Term => {
    if (eat('[')) return list();
    space();
    const name = /^[\p{L}\p{N}_]+/u.exec(src.slice(i))?.[0] ?? fail(`a term expected at ${i + 1}`);
    i += name.length;
    if (/^[\p{Lu}_]/u.test(name)) return { v: name };
    if (src[i] !== '(') return { f: name, args: [] };
    i++;
    const args = [term()];
    while (eat(',')) args.push(term());
    expect(')');
    return { f: name, args };
  };
  const t = term();
  space();
  if (i < src.length) fail(`unexpected "${src[i]}" at ${i + 1}`);
  return t;
}

export function printTerm(t: Term): string {
  if (isVar(t)) return t.v;
  if (isCons(t)) {
    const items = [printTerm(t.args[0])];
    let tail = t.args[1];
    while (isCons(tail)) {
      items.push(printTerm(tail.args[0]));
      tail = tail.args[1];
    }
    const end = !isVar(tail) && tail.f === NIL ? '' : `|${printTerm(tail)}`;
    return `[${items.join(', ')}${end}]`;
  }
  return t.args.length ? `${t.f}(${t.args.map(printTerm).join(', ')})` : t.f;
}

export const printBinding = (x: string, t: Term) => `${x} ↦ ${printTerm(t)}`;
export const printSubst = (s: Subst) => (s.size ? `{${[...s].map(([x, t]) => printBinding(x, t)).join(', ')}}` : '∅');

// ── substitutions

export const equal = (a: Term, b: Term): boolean => printTerm(a) === printTerm(b);

export const vars = (t: Term): Set<string> => new Set(isVar(t) ? [t.v] : t.args.flatMap((a) => [...vars(a)]));

export const apply = (s: Subst, t: Term): Term => (isVar(t) ? (s.get(t.v) ?? t) : { f: t.f, args: t.args.map((a) => apply(s, a)) });

/** `p ∘ s`: first s, then p. */
export function compose(p: Subst, s: Subst): Subst {
  const out: Subst = new Map();
  for (const [x, t] of s) out.set(x, apply(p, t));
  for (const [x, t] of p) if (!s.has(x)) out.set(x, t);
  for (const [x, t] of out) if (isVar(t) && t.v === x) out.delete(x);
  return out;
}

// ── the disagreement set

/** The pairs met on the way through both terms, parents before children, left to right; the last is the disagreement, if there is one. */
export interface Visit {
  path: Path;
  a: Term;
  b: Term;
  differ: boolean;
}

export function walk(a: Term, b: Term, path: Path = []): Visit[] {
  const differ = isVar(a) || isVar(b) ? !equal(a, b) : a.f !== b.f || a.args.length !== b.args.length;
  const out: Visit[] = [{ path, a, b, differ }];
  if (differ || isVar(a) || isVar(b)) return out;
  for (let i = 0; i < a.args.length; i++) {
    out.push(...walk(a.args[i]!, b.args[i]!, [...path, i]));
    if (out.at(-1)!.differ) break;
  }
  return out;
}

/** Where two terms differ first, or null when they are equal. */
export function disagreement(a: Term, b: Term): Visit | null {
  const last = walk(a, b).at(-1)!;
  return last.differ ? last : null;
}

// ── the algorithm

export interface Round {
  sigma: Subst;
  a: Term;
  b: Term;
  ds: Visit | null;
  /** What the round ends with: a new binding, or the algorithm stops. */
  end: { k: 'bind'; x: string; t: Term } | { k: 'unified' } | { k: 'clash' } | { k: 'occurs'; x: string; t: Term };
}

/** Every round of the algorithm. A variable of the left term is bound to the right one's subterm, unless only the right one is a variable. */
export function unify(t0: Term, t1: Term): Round[] {
  const rounds: Round[] = [];
  let sigma: Subst = new Map();
  for (;;) {
    const a = apply(sigma, t0);
    const b = apply(sigma, t1);
    const ds = disagreement(a, b);
    if (!ds) return [...rounds, { sigma, a, b, ds, end: { k: 'unified' } }];
    const [x, t] = isVar(ds.a) ? [ds.a, ds.b] : [ds.b, ds.a];
    if (!isVar(x)) return [...rounds, { sigma, a, b, ds, end: { k: 'clash' } }];
    const occurs = vars(t).has(x.v);
    rounds.push({ sigma, a, b, ds, end: { k: occurs ? 'occurs' : 'bind', x: x.v, t } });
    if (occurs) return rounds;
    sigma = compose(new Map([[x.v, t]]), sigma);
  }
}
