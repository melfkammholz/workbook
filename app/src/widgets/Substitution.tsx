// substitution: applying σ to a term, one node at a time. σ stands before the whole term, goes through every functor
// into the arguments, and replaces the variables at the leaves.
import { useMemo, useState } from 'react';
import { Broken, cx, Frame, StepBar } from './kit.tsx';
import { useW } from './strings.ts';
import { apply, isVar, keyOf, parseTerm, printTerm, vars, type Path, type Subst, type Term } from './unify/terms.ts';
import { attempt, drawn, Say, SubstText, TermText, TermTree, type Drawn } from './unify/view.tsx';

/** The nodes in the order σ reaches them: parents first, left to right. */
const nodesOf = (t: Term, path: Path = []): { t: Term; path: Path }[] => [{ t, path }, ...(isVar(t) ? [] : t.args.flatMap((a, i) => nodesOf(a, [...path, i])))];

export function Substitution({ config }: { config: string }) {
  const w = useW();
  const t = w.unify;
  const spec = useMemo(
    () =>
      attempt(() => {
        const c = JSON.parse(config) as { term: string; subst: Record<string, string> };
        const term = parseTerm(c.term);
        const subst: Subst = new Map(Object.entries(c.subst).map(([x, s]) => [x, parseTerm(s)]));
        return { term, subst, nodes: nodesOf(term) };
      }),
    [config],
  );
  const [at, setAt] = useState(0);
  if (typeof spec === 'string') return <Broken message={t.bad(spec)} />;

  const { term, subst, nodes } = spec;
  const index = new Map(nodes.map((n, i) => [keyOf(n.path), i + 1]));
  /** σ has been worked out at this node. */
  const done = (p: Path) => index.get(keyOf(p))! <= at;
  /** σ stands before this node now. */
  const pending = (p: Path) => !done(p) && (!p.length || done(p.slice(0, -1)));

  // The text: what is done shows its result, and σ(…) stands around what comes next.
  const wrap = (p: Path, shown: React.ReactNode, x: Term) => {
    if (pending(p))
      return (
        <>
          <span className="w-u-sigma">σ(</span>
          {shown}
          <span className="w-u-sigma">)</span>
        </>
      );
    if (!isVar(x) || !done(p) || !subst.has(x.v)) return shown;
    return (
      <span className={cx('w-u-piece', index.get(keyOf(p)) === at ? 'w-u-now' : 'w-u-put')}>
        <TermText term={subst.get(x.v)!} />
      </span>
    );
  };

  // The tree has room for the result from the start: a variable stands where its term will be.
  const tree = (x: Term, p: Path): Drawn => {
    const here = index.get(keyOf(p)) === at;
    const badge = pending(p) ? 'σ' : undefined;
    if (!isVar(x)) return { label: x.f, look: here ? 'w-u-now' : undefined, badge, children: x.args.map((a, i) => tree(a, [...p, i])) };
    const into = subst.get(x.v);
    if (!into) return { label: x.v, look: here ? 'w-u-now' : undefined, badge, children: [] };
    const put = drawn(into, () => (here ? 'w-u-now' : 'w-u-put'));
    if (done(p)) return { ...put, widest: x.v };
    return { label: x.v, badge, widest: put.label, children: put.children.map((c) => ({ ...c, hidden: true })) };
  };

  const text = (): string => {
    if (at === 0) return t.sigmaStart;
    const x = nodes[at - 1]!.t;
    const step = isVar(x) ? (subst.has(x.v) ? t.sigmaVar(x.v, printTerm(subst.get(x.v)!)) : t.sigmaFree(x.v)) : x.args.length ? t.sigmaFunctor(x.f, x.args.length) : t.sigmaConst(x.f);
    if (at < nodes.length) return step;
    // A variable σ would replace may still be in the result: it came in with a replacement.
    const left = [...vars(apply(subst, term))].filter((v) => subst.has(v));
    return [step, t.sigmaDone(printTerm(apply(subst, term))), ...(left.length ? [t.sigmaOnce(left)] : [])].join(' ');
  };

  return (
    <Frame role="derive" title={w.titles.steps} head={<StepBar at={at} count={nodes.length + 1} onGo={setAt} />}>
      <p className="w-u-line">
        σ = <SubstText subst={subst} />
      </p>
      <p aria-live="polite" className="w-u-explain">
        <Say text={text()} />
      </p>
      <div className="w-column w-u-tree">
        <TermTree root={tree(term, [])} aria={printTerm(at === nodes.length ? apply(subst, term) : term)} />
      </div>
      <div className="w-scroll">
        <p className="w-u-line w-u-center">
          <TermText term={term} wrap={wrap} open={pending} />
        </p>
      </div>
    </Frame>
  );
}
