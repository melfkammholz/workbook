// How the unification widgets show terms: as text with parts marked, two terms lined up, and as a tree.
import { Fragment, type ReactNode } from 'react';
import { Choice, Code, cx, Row } from '../kit.tsx';
import { useW } from '../strings.ts';
import { isCons, isVar, keyOf, NIL, parseTerm, printTerm, TermError, type Path, type Subst, type Term } from './terms.ts';

export type Pair = [string, string];

/** Reads a widget's configuration; a term that cannot be read becomes a message. */
export function attempt<T>(f: () => T): T | string {
  try {
    return f();
  } catch (e) {
    if (e instanceof TermError || e instanceof SyntaxError) return e.message;
    throw e;
  }
}

export const readPairs = (config: string) => attempt(() => (JSON.parse(config) as { pairs: Pair[] }).pairs.map(([a, b]) => [parseTerm(a), parseTerm(b)] as const));

/** "Example 1 2 3", only when there are several. */
export function Examples({ count, at, onPick }: { count: number; at: number; onPick: (i: number) => void }) {
  const t = useW();
  if (count < 2) return null;
  return (
    <Row label={t.example}>
      <Choice options={Array.from({ length: count }, (_, i) => String(i + 1))} at={at} onPick={onPick} label={t.example} />
    </Row>
  );
}

/** The code font has no ↦, and the fallback's is tiny: it comes from the math font. */
const Maps = () => <span className="w-u-maps">↦</span>;

/** A sentence in which `backticks` mark terms and substitutions. */
export function Say({ text }: { text: string }) {
  return (
    <>
      {text.split(/`([^`]+)`/).map((piece, i) =>
        i % 2 ? (
          <span key={i} className="w-inline-code">
            {piece.split('↦').map((s, j) => (
              <Fragment key={j}>
                {j ? <Maps /> : null}
                <Code>{s}</Code>
              </Fragment>
            ))}
          </span>
        ) : (
          piece
        ),
      )}
    </>
  );
}

const isNil = (t: Term) => !isVar(t) && t.f === NIL;

/** A variable or a constant, coloured as in code. */
const Leaf = ({ text }: { text: string }) => <span className={cx(/^[\p{Lu}_]/u.test(text) ? 'hl-t' : /^\d/.test(text) && 'hl-n')}>{text}</span>;

/**
 * A term as text. `wrap` may put something around the subterm at a path. A list's rest has no text of its own in
 * `[1, 2]`, so where `open` says that it is needed, the list is written `[1|[2]]`.
 */
export function TermText({ term, path = [], wrap, open }: { term: Term; path?: Path; wrap?: (path: Path, shown: ReactNode, term: Term) => ReactNode; open?: (path: Path) => boolean }) {
  const sub = (t: Term, p: Path) => <TermText term={t} path={p} {...(wrap && { wrap })} {...(open && { open })} />;
  const shown = ((): ReactNode => {
    if (isVar(term)) return <Leaf text={term.v} />;
    if (isCons(term)) {
      const items: ReactNode[] = [sub(term.args[0], [...path, 0])];
      let tail = term.args[1];
      let p = [...path, 1];
      while (isCons(tail) && !open?.(p)) {
        items.push(', ', sub(tail.args[0], [...p, 0]));
        tail = tail.args[1];
        p = [...p, 1];
      }
      if (!isNil(tail) || open?.(p)) items.push('|', sub(tail, p));
      return (
        <>
          [
          {items.map((x, i) => (
            <Fragment key={i}>{x}</Fragment>
          ))}
          ]
        </>
      );
    }
    if (!term.args.length) return <Leaf text={term.f} />;
    return (
      <>
        {term.f}(
        {term.args.map((a, i) => (
          <Fragment key={i}>
            {i ? ', ' : ''}
            {sub(a, [...path, i])}
          </Fragment>
        ))}
        )
      </>
    );
  })();
  return <>{wrap ? wrap(path, shown, term) : shown}</>;
}

/** A term with the subterm at one path marked. */
export function MarkedTerm({ term, at }: { term: Term; at: Path | null }) {
  const key = at && keyOf(at);
  return <TermText term={term} open={(p) => keyOf(p) === key} wrap={(p, shown) => (keyOf(p) === key ? <mark className="w-u-ds">{shown}</mark> : shown)} />;
}

/** `{X ↦ a, Y ↦ b}` or `∅`; a binding never breaks in two. `mark` colours single bindings. */
export function SubstText({ subst, mark }: { subst: Subst; mark?: (x: string) => string | undefined }) {
  if (!subst.size) return <>∅</>;
  const last = subst.size - 1;
  return (
    <>
      {[...subst].map(([x, t], i) => (
        <Fragment key={x}>
          {i ? ' ' : ''}
          <span className="w-u-binding">
            {i ? '' : '{'}
            <span className={mark?.(x)}>
              <Leaf text={x} /> <Maps /> <TermText term={t} />
            </span>
            {i < last ? ',' : '}'}
          </span>
        </Fragment>
      ))}
    </>
  );
}

// ── trees

/** What a node of a drawn tree shows. A hidden subtree still takes its room, so nothing moves when it appears. */
export interface Drawn {
  label: string;
  look?: string | undefined;
  hidden?: boolean;
  /** A small sign at the node's corner. */
  badge?: string | undefined;
  /** The widest label the node will have. */
  widest?: string;
  children: Drawn[];
}

/** Draws a term; `look` gives the node at a path its class. */
export const drawn = (t: Term, look: (path: Path) => string | undefined, path: Path = []): Drawn =>
  isVar(t) ? { label: t.v, look: look(path), children: [] } : { label: t.f, look: look(path), children: t.args.map((a, i) => drawn(a, look, [...path, i])) };

const CHAR = 8.6;
const LEVEL = 52;
const GAP = 12;

export function TermTree({ root, aria }: { root: Drawn; aria: string }) {
  const width = (n: Drawn) => Math.max(30, n.label.length * CHAR + 16);
  const room = (n: Drawn) => Math.max(width(n), (n.widest?.length ?? 0) * CHAR + 16);
  const inner = (n: Drawn): number => n.children.reduce((s, c) => s + span(c), GAP * Math.max(0, n.children.length - 1));
  const span = (n: Drawn): number => Math.max(room(n), inner(n));
  const placed: { n: Drawn; x: number; y: number; parent?: { x: number; y: number }; hidden: boolean }[] = [];
  const place = (n: Drawn, left: number, depth: number, hidden: boolean, parent?: { x: number; y: number }) => {
    const at = { x: left + span(n) / 2, y: 25 + depth * LEVEL };
    const gone = hidden || !!n.hidden;
    placed.push({ n, ...at, ...(parent && { parent }), hidden: gone });
    let x = left + (span(n) - inner(n)) / 2;
    for (const c of n.children) {
      place(c, x, depth + 1, gone, at);
      x += span(c) + GAP;
    }
  };
  place(root, 8, 0, false);
  const W = span(root) + 16;
  const H = Math.max(...placed.map((p) => p.y)) + 20;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={aria} className="w-tree" style={{ maxWidth: W }}>
      {placed.map((p, i) => p.parent && <line key={i} x1={p.parent.x} y1={p.parent.y + 14} x2={p.x} y2={p.y - 14} className="w-edge" style={{ opacity: p.hidden ? 0 : 1 }} />)}
      {placed.map(({ n, x, y, hidden }, i) => {
        const w = width(n);
        return (
          <g key={i} className={cx('w-u-node', n.look)} style={{ opacity: hidden ? 0 : 1 }} transform={`translate(${x} ${y})`}>
            <rect x={-w / 2} y={-14} width={w} height={28} rx={8} />
            <text textAnchor="middle" dominantBaseline="central" className={cx(/^[\p{Lu}_]/u.test(n.label) && 'w-u-var')}>
              {n.label}
            </text>
            {n.badge ? (
              <g className="w-u-badge" transform={`translate(${-w / 2} -13)`}>
                <circle r={9} />
                <text textAnchor="middle" dominantBaseline="central">
                  {n.badge}
                </text>
              </g>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

// ── two terms lined up

/**
 * Two terms as text, one above the other, with equal parts in the same columns. Spaces fill up the shorter side where
 * the terms differ. `look` marks what stands at a path: the functor of a structure, or all of a leaf or of a difference.
 */
export function lineUp(a: Term, b: Term, look: (path: Path) => string | undefined): [ReactNode, ReactNode] {
  interface Piece {
    text: string;
    cls?: string | undefined;
  }
  const up: Piece[] = [];
  const down: Piece[] = [];
  const both = (text: string, cls?: string) => {
    up.push({ text, cls });
    down.push({ text, cls });
  };
  const apart = (s: string, t: string, cls?: string) => {
    const w = Math.max(s.length, t.length);
    const fill = (out: Piece[], x: string) => {
      const l = Math.floor((w - x.length) / 2);
      out.push({ text: ' '.repeat(l) }, { text: x, cls }, { text: ' '.repeat(w - x.length - l) });
    };
    fill(up, s);
    fill(down, t);
  };
  const go = (x: Term, y: Term, p: Path) => {
    if (isCons(x) && isCons(y)) {
      both('[', look(p));
      go(x.args[0], y.args[0], [...p, 0]);
      let [s, t, q]: [Term, Term, Path] = [x.args[1], y.args[1], [...p, 1]];
      while (isCons(s) && isCons(t)) {
        both(', ', look(q));
        go(s.args[0], t.args[0], [...q, 0]);
        [s, t, q] = [s.args[1], t.args[1], [...q, 1]];
      }
      if (!(isNil(s) && isNil(t))) {
        both('|');
        go(s, t, q);
        both(']');
      } else both(']', look(q));
    } else if (!isVar(x) && !isVar(y) && x.f === y.f && x.args.length === y.args.length && x.args.length) {
      both(x.f, look(p));
      both('(');
      x.args.forEach((c, i) => {
        if (i) both(', ');
        go(c, y.args[i]!, [...p, i]);
      });
      both(')');
    } else apart(printTerm(x), printTerm(y), look(p));
  };
  go(a, b, []);
  const render = (ps: Piece[]) =>
    ps.map((p, i) =>
      p.cls ? (
        <span key={i} className={cx('w-u-piece', p.cls)}>
          {p.text}
        </span>
      ) : (
        <Fragment key={i}>{p.text}</Fragment>
      ),
    );
  return [render(up), render(down)];
}
