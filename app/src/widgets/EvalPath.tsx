// eval-path: a small program evaluated one reduction at a time, ported from the old app. The current term shows its
// redexes as buttons; under a rule the student clicks the one the rule picks (a wrong click costs nothing). With
// `map`, or rule "show", the map of all paths is drawn below. Everything runs in the browser: the language is tiny.
import { useMemo, useState, type ReactNode } from 'react';
import { Icon } from '../icons.tsx';
import { buildMap, findRedexes, loadSpec, modelMatters, pickRedex, printState, reduce, stateKey, STRATEGY_IDS, type EvalMap, type Model, type Pos, type Redex, type State, type StrategyId } from './evalpath/eval.ts';
import { EvalPathError, printTerm, termLevel, type Program, type Term } from './evalpath/term.ts';
import { Choice, cx, Frame, Message, shake } from './kit.tsx';
import { useW } from './strings.ts';

interface Config {
  rule: StrategyId | 'free' | 'show';
  map?: boolean;
  explain?: { inner?: string; outer?: string; left?: string; done?: string };
}

const posKey = (p: Pos) => `${p.bind ?? 'b'}:${p.path.join('.')}`;

function attempt<T>(f: () => T): T | string {
  try {
    return f();
  } catch (e) {
    if (e instanceof EvalPathError) return e.message;
    throw e;
  }
}

export function EvalPath({ defs, start, config }: { defs: string; start: string; config: string }) {
  const t = useW().evalPath;
  const cfg = useMemo(() => JSON.parse(config) as Config, [config]);
  const spec = useMemo(() => attempt(() => loadSpec(defs, start)), [defs, start]);
  const map = useMemo(() => (typeof spec === 'string' || !(cfg.rule === 'show' || cfg.map) ? undefined : attempt(() => buildMap(spec.prog, spec.start))), [spec, cfg]);
  const [walked, setWalked] = useState<State[]>(() => (typeof spec === 'string' ? [] : [spec.start]));
  const broken = typeof spec === 'string' ? spec : typeof map === 'string' ? map : null;
  if (broken !== null || typeof spec === 'string' || typeof map === 'string')
    return (
      <Frame>
        <p className="w-bad-text">{t.bad(broken ?? '')}</p>
      </Frame>
    );
  if (cfg.rule === 'show')
    return (
      <Frame>
        <p className="w-eval-term">{printTerm(spec.start.body)}</p>
        <p className="w-muted w-note">{t.showLead}</p>
        {map && <EvalMapView map={map} walked={[]} />}
      </Frame>
    );
  return (
    <Frame>
      <Walk prog={spec.prog} first={spec.start} cfg={cfg} onWalk={setWalked} />
      {map && <EvalMapView map={map} walked={walked} />}
    </Frame>
  );
}

function Walk({ prog, first, cfg, onWalk }: { prog: Program; first: State; cfg: Config; onWalk: (w: State[]) => void }) {
  const t = useW().evalPath;
  const [cur, setCur] = useState(first);
  const [history, setHistory] = useState<State[]>([]);
  const [share, setShare] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const free = cfg.rule === 'free';
  const redexes = useMemo(() => findRedexes(cur), [cur]);
  const byKey = useMemo(() => new Map(redexes.map((r) => [posKey(r.pos), r])), [redexes]);
  const finished = redexes.length === 0;
  const model: Model = cfg.rule === 'outermostShared' || (free && share) ? 'share' : 'copy';

  const click = (r: Redex, el: Element | null) => {
    if (finished) return;
    if (!free) {
      const want = pickRedex(cfg.rule as StrategyId, cur)!;
      const wantR = byKey.get(posKey(want.pos))!;
      if (posKey(want.pos) !== posKey(r.pos)) {
        setMsg(
          cfg.rule === 'innermost'
            ? r.depth < wantR.depth
              ? (cfg.explain?.inner ?? t.inner)
              : (cfg.explain?.left ?? t.left)
            : r.depth > wantR.depth
              ? (cfg.explain?.outer ?? t.outer)
              : (cfg.explain?.left ?? t.left),
        );
        shake(el);
        return;
      }
    }
    const next = reduce(prog, cur, r.pos, model);
    setHistory([...history, cur]);
    setCur(next);
    onWalk([...history, cur, next]);
    setMsg(null);
    setHover(null);
  };

  const reset = () => {
    setCur(first);
    setHistory([]);
    setMsg(null);
    onWalk([first]);
  };

  const view = (term: Term, bind: number | null, path: number[], need: number): ReactNode => {
    const pos: Pos = { bind, path };
    const r = byKey.get(posKey(pos));
    const inner = ((): ReactNode => {
      switch (term.k) {
        case 'num':
        case 'var':
          return printTerm(term);
        case 'app':
          return (
            <>
              {term.f}
              {term.args.map((a, i) => (
                <span key={i}> {view(a, bind, [...path, i], 4)}</span>
              ))}
            </>
          );
        case 'op':
          return (
            <>
              {view(term.l, bind, [...path, 0], 3)} {term.op} {view(term.r, bind, [...path, 1], 3)}
            </>
          );
        default:
          return null;
      }
    })();
    const wrapped = termLevel(term) < need ? <>({inner})</> : inner;
    if (!r || finished) return wrapped;
    const k = posKey(pos);
    return (
      <span
        role="button"
        tabIndex={0}
        aria-label={printTerm(term)}
        onMouseOver={(e) => {
          e.stopPropagation();
          setHover(k);
        }}
        onMouseOut={() => setHover(null)}
        onFocus={(e) => {
          e.stopPropagation();
          setHover(k);
        }}
        onBlur={() => setHover(null)}
        onClick={(e) => {
          e.stopPropagation();
          click(r, e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            click(r, e.currentTarget);
          }
        }}
        className={cx('w-redex', hover === k && 'on')}
      >
        {wrapped}
      </span>
    );
  };

  const canShareChoice = free && redexes.some((r) => r.kind === 'call' && modelMatters(cur, r.pos));
  const value = printTerm(cur.body);

  return (
    <>
      <p className="w-muted w-note">{t.rules[cfg.rule as Exclude<Config['rule'], 'show'>]}</p>
      <div className="w-eval-term" aria-live="polite">
        <div>{view(cur.body, null, [], 0)}</div>
        {cur.binds.length > 0 && (
          <div className="w-eval-binds">
            {cur.binds.map((b, i) => (
              <div key={b.name}>
                <span className="w-eval-shared">{t.shared}</span>
                {b.name} = {view(b.term, i, [], 0)}
              </div>
            ))}
          </div>
        )}
      </div>
      {finished ? (
        <p className="w-eval-done">
          <Message text={cfg.explain?.done ?? t.done(value)} /> {free && t.doneFree}
        </p>
      ) : (
        <p className={cx('w-eval-msg', msg ? 'w-bad-text' : 'w-muted')}>{msg ?? (free ? t.leadFree : t.lead)}</p>
      )}
      <div className="w-row">
        {canShareChoice && !finished && <Choice options={[t.copy, t.share]} at={share ? 1 : 0} onPick={(i) => setShare(i === 1)} />}
        <button type="button" className="w-action" onClick={reset} disabled={history.length === 0}>
          <Icon name="restart" size={14} /> {t.reset}
        </button>
      </div>
    </>
  );
}

// ── the map of all paths

const COLORS: Record<StrategyId, string> = { innermost: 'var(--k1)', outermost: 'var(--k3)', outermostShared: 'var(--k4)' };
const CHAR = 8.4;
const ROW = 74;
const NODE_H = 26;
const GAP = 22;

interface Placed {
  id: string;
  x: number;
  y: number;
  w: number;
  label: string;
  normal: boolean;
}

/** Layers by distance from the start; order inside a layer by the mean position of the parents (two sweeps). */
function layout(map: EvalMap): { placed: Map<string, Placed>; width: number; height: number } {
  const layers: string[][] = [];
  for (const n of map.nodes) (layers[n.layer] ??= []).push(n.id);
  const parents = new Map<string, string[]>();
  for (const e of map.edges) parents.set(e.to, [...(parents.get(e.to) ?? []), e.from]);
  const layerOf = new Map(map.nodes.map((n) => [n.id, n.layer]));
  const order = new Map<string, number>();
  layers.forEach((l) => l.forEach((id, i) => order.set(id, i)));
  for (let pass = 0; pass < 2; pass++)
    for (let i = 1; i < layers.length; i++) {
      const bary = (id: string) => {
        const ps = (parents.get(id) ?? []).filter((p) => layerOf.get(p)! < i);
        return ps.length ? ps.reduce((s, p) => s + order.get(p)!, 0) / ps.length : order.get(id)!;
      };
      layers[i]!.sort((a, b) => bary(a) - bary(b));
      layers[i]!.forEach((id, k) => order.set(id, k));
    }
  const label = new Map(map.nodes.map((n) => [n.id, printState(n.state)]));
  const normal = new Map(map.nodes.map((n) => [n.id, n.normal]));
  const widthOf = (l: string[]) => l.reduce((s, id) => s + label.get(id)!.length * CHAR + 20 + GAP, -GAP);
  const width = Math.max(...layers.map(widthOf)) + 8;
  const placed = new Map<string, Placed>();
  layers.forEach((l, i) => {
    let x = (width - widthOf(l)) / 2;
    for (const id of l) {
      const w = label.get(id)!.length * CHAR + 20;
      placed.set(id, { id, x, y: i * ROW + 4, w, label: label.get(id)!, normal: normal.get(id)! });
      x += w + GAP;
    }
  });
  return { placed, width, height: layers.length * ROW - ROW + NODE_H + 8 };
}

/** Every term reachable from the start, every reduction an arrow; strategy paths per chip, the student's own path as walked. */
function EvalMapView({ map, walked }: { map: EvalMap; walked: State[] }) {
  const t = useW().evalPath;
  const [on, setOn] = useState<Set<StrategyId>>(new Set());
  const { placed, width, height } = useMemo(() => layout(map), [map]);
  const idOf = useMemo(() => new Map(map.nodes.map((n) => [stateKey(n.state), n.id])), [map]);
  const walkedIds = walked.map((s) => idOf.get(stateKey(s))).filter((x): x is string => !!x);
  const walkedEdges = new Set<number>();
  for (let i = 0; i + 1 < walkedIds.length; i++) {
    const e = map.edges.find((e) => e.from === walkedIds[i] && e.to === walkedIds[i + 1]);
    if (e) walkedEdges.add(e.id);
  }
  const toggle = (s: StrategyId) =>
    setOn((p) => {
      const n = new Set(p);
      if (!n.delete(s)) n.add(s);
      return n;
    });
  const active = STRATEGY_IDS.filter((s) => on.has(s));
  const curve = (a: Placed, b: Placed, dx: number) => {
    const x1 = a.x + a.w / 2 + dx;
    const y1 = a.y + NODE_H;
    const x2 = b.x + b.w / 2 + dx;
    const y2 = b.y - 2;
    const my = (y1 + y2) / 2;
    return `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`;
  };
  return (
    <div className="w-evalmap">
      <div className="w-chips">
        {STRATEGY_IDS.map((s) => (
          <button key={s} type="button" aria-pressed={on.has(s)} onClick={() => toggle(s)} className="w-toggle">
            <span className="w-dot" style={{ background: COLORS[s], opacity: on.has(s) ? 1 : 0.4 }} />
            {t.strategies[s]}
          </button>
        ))}
      </div>
      <div className="w-evalmap-scroll">
        <svg width={width} height={height} role="img" aria-label={t.mapLabel}>
          <defs>
            <marker id="evm-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
              <path d="M0,0 L8,4 L0,8 z" fill="context-stroke" />
            </marker>
          </defs>
          {map.edges.map((e) => (
            <path key={e.id} d={curve(placed.get(e.from)!, placed.get(e.to)!, 0)} fill="none" stroke="var(--rule-strong)" strokeWidth={1.5} markerEnd="url(#evm-arrow)">
              <title>{e.redex}</title>
            </path>
          ))}
          {map.edges.map((e) => walkedEdges.has(e.id) && <path key={`w${e.id}`} d={curve(placed.get(e.from)!, placed.get(e.to)!, 0)} fill="none" stroke="var(--accent)" strokeWidth={3.5} markerEnd="url(#evm-arrow)" />)}
          {active.map((s, si) =>
            map.strategies[s].map((id) => {
              const e = map.edges[id]!;
              const dx = (si - (active.length - 1) / 2) * 5;
              return <path key={`${s}${id}`} d={curve(placed.get(e.from)!, placed.get(e.to)!, dx)} fill="none" stroke={COLORS[s]} strokeWidth={2.5} strokeDasharray={s === 'outermostShared' ? '6 3' : undefined} markerEnd="url(#evm-arrow)" />;
            }),
          )}
          {[...placed.values()].map((p) => {
            const seen = walkedIds.includes(p.id);
            return (
              <g key={p.id}>
                <rect x={p.x} y={p.y} width={p.w} height={NODE_H} rx={6} fill="var(--surface)" stroke={seen ? 'var(--accent)' : p.normal ? 'var(--good)' : 'var(--rule-strong)'} strokeWidth={seen || p.normal ? 2 : 1} />
                <text x={p.x + p.w / 2} y={p.y + NODE_H / 2 + 4.5} textAnchor="middle" fill="var(--ink)">
                  {p.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="w-muted w-note">{t.mapNote}</p>
    </div>
  );
}
