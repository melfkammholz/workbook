import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { nodeOf, postOrder, treeExprs, treeHasFunctions, type Node, type TreeConfig } from '../../../src/widgets/evaluations.ts';
import { arg, parseValue, planFold, show, type FoldPlan, type Term } from '../../../src/widgets/fold.ts';
import { Icon } from '../icons.tsx';
import { Broken, Choice, Code, cx, Frame, kClass, Row, shown, useResults } from './kit.tsx';
import { useW } from './strings.ts';

/**
 * A value as a tree of constructors next to what a fold makes of it: every constructor becomes a function, the
 * functions are filled in, and (unless they are the constructors themselves) the tree folds together from the leaves.
 * The values were computed by the build.
 */
export function FoldTree({ decl, config, results }: { decl: string; config: string; results: string | undefined }) {
  const t = useW();
  const cfg = useMemo(() => JSON.parse(config) as TreeConfig, [config]);
  const plan = useMemo(() => planFold(decl, cfg.fold ?? undefined), [decl, cfg.fold]);
  const term = useMemo(() => ('error' in plan ? plan : parseValue(cfg.value, plan)), [plan, cfg.value]);
  if ('error' in plan) return <Broken message={t.badDecl(plan.error)} />;
  if ('error' in term) return <Broken message={t.badDecl(term.error)} />;
  return <Fold plan={plan} cfg={cfg} root={term} results={results} />;
}

const within = (n: Node, of: Node): boolean => n === of || of.children.some((c) => within(n, c));

function Fold({ plan, cfg, root, results }: { plan: FoldPlan; cfg: TreeConfig; root: Term; results: string | undefined }) {
  const t = useW().tree;
  const cons = plan.constructors;
  const tree = useMemo(() => nodeOf(root), [root]);
  const order = useMemo(() => postOrder(tree), [tree]);
  const hasFunctions = treeHasFunctions(plan, cfg);
  const identity = hasFunctions && cons.every((c) => cfg.functions[c.name]!.trim() === c.name);
  const stages = t.stages.slice(0, !hasFunctions ? 2 : identity ? 3 : 4);
  const [stage, setStage] = useState(0);
  const [computed, setComputed] = useState(0);

  const result = useResults(results);
  const exprs = useMemo(() => treeExprs(plan, cfg, order), [plan, cfg, order]);
  const valueOf = (n: Node) => shown(result(exprs[order.indexOf(n)] ?? ''));

  const value = show(root);
  const call = (params: string) => `${plan.fold} ${params} ${arg(value)}`;
  const short = (f: string) => (f.length <= 10 ? f : null);
  const fnLabel = (n: Node) => {
    const c = cons[n.term.ci!]!;
    return stage === 1 ? c.paramName : (short(cfg.functions[c.name] ?? '') ?? c.paramName);
  };
  const done = stage === 3 ? new Set(order.slice(0, computed)) : new Set<Node>();
  /** Every label a node can have here, so both pictures are laid out for the widest from the start. */
  const widest = (n: Node) => {
    if (n.term.ci === null) return n.term.text;
    const c = cons[n.term.ci]!;
    const labels = [n.term.text, c.paramName, short(cfg.functions[c.name] ?? '') ?? '', hasFunctions ? valueOf(n) : ''];
    return labels.reduce((a, b) => (b.length > a.length ? b : a), '');
  };

  const explain = stage === 0 ? t.value : stage === 1 ? t.replace : stage === 2 ? (identity ? t.identity : t.insert) : t.compute(computed, order.length);
  const pick = (s: number) => {
    setStage(s);
    setComputed(s === 3 ? 0 : computed);
  };

  return (
    <Frame>
      <Row label={t.step}>
        <Choice options={stages} at={stage} onPick={pick} label={t.step} />
      </Row>
      <div className="w-two">
        <Column caption={<Code>{value}</Code>}>
          <TreePicture tree={tree} label={(n) => n.term.text} done={new Set()} valueOf={valueOf} aria={value} widest={widest} />
        </Column>
        {stage === 0 ? (
          <div className="w-placeholder">{t.hold}</div>
        ) : (
          <Column
            caption={
              stage === 1 ? (
                <Code>{call(cons.map((c) => c.paramName).join(' '))}</Code>
              ) : stage === 2 ? (
                <>
                  <Code>{call(cons.map((c) => arg(cfg.functions[c.name]!)).join(' '))}</Code>
                  {identity ? <span className="w-muted"> = {valueOf(tree)}</span> : null}
                </>
              ) : (
                <Expression tree={tree} done={done} head={fnLabel} valueOf={valueOf} />
              )
            }
          >
            <TreePicture tree={tree} label={(n) => (n.term.ci === null ? n.term.text : fnLabel(n))} done={done} valueOf={valueOf} aria={value} widest={widest} />
          </Column>
        )}
      </div>

      {stage === 3 ? (
        <div className="w-nodes">
          <button type="button" aria-label={t.node(computed, order.length)} disabled={computed === 0} onClick={() => setComputed(computed - 1)} className="w-square">
            <Icon name="left" size={17} />
          </button>
          <span>{t.node(computed, order.length)}</span>
          <button type="button" aria-label={t.node(computed + 1, order.length)} disabled={computed === order.length} onClick={() => setComputed(computed + 1)} className="w-square w-forward">
            <Icon name="right" size={17} />
          </button>
        </div>
      ) : null}

      {stage >= 2 ? <Functions plan={plan} functions={cfg.functions} /> : null}
      <p className="w-explain" aria-live="polite">
        {explain}
      </p>
      {stage === 3 && order.length > 1 ? <p className="w-small w-muted">{t.lazy}</p> : null}
    </Frame>
  );
}

/** `fnothing = Nothing   fjust = Just`: the function passed for each constructor, in its colour. */
export function Functions({ plan, functions }: { plan: FoldPlan; functions: Record<string, string> }) {
  return (
    <p className="w-functions">
      {plan.constructors.map((c, i) => (
        <span key={c.name} className={kClass(i)}>
          {c.paramName} = {functions[c.name]}
        </span>
      ))}
    </p>
  );
}

function Column({ caption, children }: { caption: ReactNode; children: ReactNode }) {
  return (
    <div className="w-column">
      {children}
      <p className="w-caption">{caption}</p>
    </div>
  );
}

/** What the tree stands for, with computed subtrees replaced by their values. */
function Expression({ tree, done, head, valueOf }: { tree: Node; done: Set<Node>; head: (n: Node) => string; valueOf: (n: Node) => string }) {
  const expr = (n: Node, nested: boolean): ReactNode => {
    if (done.has(n)) {
      const v = valueOf(n);
      return <b className="w-value">{nested && /\s/.test(v) ? `(${v})` : v}</b>;
    }
    if (n.term.ci === null) return <Code>{n.term.text}</Code>;
    const parts: ReactNode[] = [
      <span key="h" className={cx(kClass(n.term.ci), 'w-head')}>
        {head(n)}
      </span>,
    ];
    let c = 0;
    n.term.children.forEach((f, i) => {
      parts.push(' ');
      if (f.list) {
        const items = f.children.map(() => n.children[c++]!);
        parts.push(
          <Fragment key={i}>
            [
            {items.map((x, j) => (
              <Fragment key={j}>
                {j ? ', ' : ''}
                {expr(x, false)}
              </Fragment>
            ))}
            ]
          </Fragment>,
        );
        return;
      }
      const child = n.children[c++]!;
      const compound = !done.has(child) && child.term.ci !== null && child.term.children.length > 0;
      parts.push(
        <Fragment key={i}>
          {compound ? '(' : ''}
          {expr(child, true)}
          {compound ? ')' : ''}
        </Fragment>,
      );
    });
    return <>{parts}</>;
  };
  return done.has(tree) ? <>= {expr(tree, false)}</> : <>{expr(tree, false)}</>;
}

const CHAR = 8.2;
const LEVEL = 64;
const GAP = 16;

/** The tree: leaves side by side, each node above its children. */
export function TreePicture({
  tree,
  label,
  done,
  valueOf,
  aria,
  dim,
  now,
  gone,
  widest,
}: {
  tree: Node;
  label: (n: Node) => string;
  done: Set<Node>;
  valueOf: (n: Node) => string;
  aria: string;
  /** Never needed: shown faintly. */
  dim?: Set<Node>;
  /** What the last step changed. */
  now?: Node | null;
  /** Taken into another node, e.g. a field a function has been applied to: no longer drawn. */
  gone?: Set<Node>;
  /** The widest label a node will ever have. The layout is made for that once, so nothing moves while labels change. */
  widest?: (n: Node) => string;
}) {
  const text = (n: Node) => (done.has(n) ? valueOf(n) : label(n));
  const width = (n: Node) => Math.max(38, text(n).length * CHAR + 20);
  /** The highest computed node above (or at) n stands for it: in post-order, the last one that contains n. */
  const collapsedAt = (n: Node): Node | null => {
    let best: Node | null = null;
    for (const c of done) if (within(n, c)) best = c;
    return best;
  };
  // Laid out once for the whole tree and the widest labels: folding moves nodes into their parent, nothing else.
  const room = (n: Node) => Math.max(width(n), widest ? Math.max(38, widest(n).length * CHAR + 20) : 0);
  const pos = new Map<Node, { x: number; y: number }>();
  const span = (n: Node): number => {
    const sum = n.children.reduce((s, c) => s + span(c), 0) + GAP * Math.max(0, n.children.length - 1);
    return Math.max(room(n) + 8, sum);
  };
  const place = (n: Node, left: number, depth: number) => {
    const s = span(n);
    pos.set(n, { x: left + s / 2, y: 24 + depth * LEVEL });
    const sum = n.children.reduce((acc, c) => acc + span(c), 0) + GAP * Math.max(0, n.children.length - 1);
    let x = left + (s - sum) / 2;
    for (const c of n.children) {
      place(c, x, depth + 1);
      x += span(c) + GAP;
    }
  };
  place(tree, 0, 0);
  const home = new Map(pos);
  const parent = new Map<Node, Node>();
  for (const n of pos.keys()) for (const c of n.children) parent.set(c, n);
  // What is folded sits where it was folded into; a field a function took moves into the node that took it.
  for (const n of pos.keys()) {
    const c = collapsedAt(n);
    if (c && c !== n) pos.set(n, home.get(c)!);
    else if (gone?.has(n) && parent.has(n)) pos.set(n, home.get(parent.get(n)!)!);
  }
  const W = Math.max(220, span(tree));
  const H = Math.max(...[...home.values()].map((p) => p.y)) + 26;
  const offset = (W - span(tree)) / 2;
  const nodes: Node[] = [];
  const walk = (n: Node) => {
    nodes.push(n);
    n.children.forEach(walk);
  };
  walk(tree);
  const hidden = (n: Node) => {
    const c = collapsedAt(n);
    return (c !== null && c !== n) || !!gone?.has(n);
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={aria} className="w-tree" style={{ maxWidth: Math.max(W, 260) }}>
      <g transform={`translate(${offset} 0)`}>
        {nodes.flatMap((n, ni) =>
          n.children.map((c, i) => {
            const a = home.get(n)!;
            const b = home.get(c)!;
            // From the parent's bottom to the child's top, curved: a line between centres would cross the boxes beside the child.
            const mid = (a.y + b.y) / 2;
            return <path key={`${ni}-${i}`} d={`M${a.x} ${a.y + 15} C ${a.x} ${mid + 4}, ${b.x} ${mid - 4}, ${b.x} ${b.y - 15}`} className="w-edge" style={{ opacity: hidden(c) ? 0 : 1 }} />;
          }),
        )}
        {/* Children first, so a node folded into its parent slides under it rather than over it. */}
        {nodes
          .map((n, i) => [n, i] as const)
          .reverse()
          .map(([n, i]) => {
            const p = pos.get(n)!;
            const value = done.has(n) && collapsedAt(n) === n;
            const k = n.term.ci === null ? null : kClass(n.term.ci);
            const w = width(n);
            return (
              <g
                key={i}
                className={cx('w-node', k ?? 'w-leaf', value && 'w-node-value', dim?.has(n) && 'w-node-dim')}
                style={{
                  transform: `translate(${p.x}px, ${p.y}px)`,
                  opacity: hidden(n) ? 0 : dim?.has(n) ? 0.35 : 1,
                  // Going in, it is seen to slide under its parent before it fades; coming back, it is there at once.
                  transition: hidden(n) ? 'transform 500ms cubic-bezier(0.4, 0, 0.2, 1), opacity 180ms 340ms' : 'transform 500ms cubic-bezier(0.4, 0, 0.2, 1), opacity 200ms',
                }}
              >
                {n === now ? <rect x={-w / 2 - 4} y={-19} width={w + 8} height={38} rx={12} className="w-node-halo" /> : null}
                <rect x={-w / 2} y={-13} width={w} height={30} rx={9} className="w-node-drop" />
                <rect x={-w / 2} y={-15} width={w} height={30} rx={9} className="w-node-box" />
                <text textAnchor="middle" dominantBaseline="central" className="w-node-text">
                  {text(n)}
                </text>
              </g>
            );
          })}
      </g>
    </svg>
  );
}
