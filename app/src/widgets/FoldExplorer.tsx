import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { explorerExpr, explorerOptions, type ExplorerConfig } from '../../../src/widgets/evaluations.ts';
import { fieldVars, planFold, type FoldPlan } from '../../../src/widgets/fold.ts';
import { Broken, Choice, Code, cx, Frame, kClass, useResults } from './kit.tsx';
import { useW } from './strings.ts';

/**
 * Pick a value and an answer for every constructor: the fold picks the line, the line answers. The fold is written
 * from the declaration; the build computed every combination.
 */
export function FoldExplorer({ decl, config, results }: { decl: string; config: string; results: string | undefined }) {
  const t = useW();
  const cfg = useMemo(() => JSON.parse(config) as ExplorerConfig, [config]);
  const plan = useMemo(() => planFold(decl, cfg.fold ?? undefined), [decl, cfg.fold]);
  if ('error' in plan) return <Broken message={t.badDecl(plan.error)} />;
  if (!cfg.values?.length || !cfg.results?.length) return <Broken message={t.badDecl('values and results are needed')} />;
  return <Explorer plan={plan} cfg={cfg} results={results} />;
}

/** The constructor a value starts with. */
const headOf = (plan: FoldPlan, value: string) => plan.constructors.findIndex((c) => value.trim().split(/[\s(]/)[0] === c.name);
/** The fields of a value, as written: `Just 3` → `3`, `Left "abc"` → `"abc"`. */
function fieldsOf(value: string): string[] {
  const rest = value.trim().replace(/^\S+\s*/, '');
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  let quote = false;
  for (const ch of rest) {
    if (ch === '"') quote = !quote;
    if (!quote && (ch === '(' || ch === '[')) depth++;
    if (!quote && (ch === ')' || ch === ']')) depth--;
    if (!quote && depth === 0 && /\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
/** A body with the fields' names replaced by the values: `x + 1` with x = 3 → `3 + 1`. */
const substitute = (body: string, vars: string[], args: string[]) => vars.reduce((b, v, i) => b.replace(new RegExp(`(?<![\\w'])${v}(?![\\w'])`, 'g'), args[i] ?? v), body);

function Explorer({ plan, cfg, results }: { plan: FoldPlan; cfg: ExplorerConfig; results: string | undefined }) {
  const t = useW().explorer;
  const cons = plan.constructors;
  const [vi, setVi] = useState(Math.min(1, cfg.values.length - 1));
  const [ri, setRi] = useState(0);
  const [picks, setPicks] = useState<number[]>(() => cons.map(() => 0));
  const result = cfg.results[ri]!;
  const value = cfg.values[vi]!;
  const ci = headOf(plan, value);
  const args = fieldsOf(value);

  const lookup = useResults(results);
  const current = explorerExpr(plan, cfg, value, result, picks);
  const answer = lookup(current);

  // Arrows: value → the line that matches → result.
  const board = useRef<HTMLDivElement>(null);
  const valueBox = useRef<HTMLDivElement>(null);
  const resultBox = useRef<HTMLDivElement>(null);
  const lines = useRef<(HTMLDivElement | null)[]>([]);
  const [paths, setPaths] = useState<{ d: string; head: string; accent: boolean }[]>([]);
  const [tick, setTick] = useState(0);
  useLayoutEffect(() => {
    const el = board.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTick((n) => n + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = board.current;
    const line = lines.current[ci];
    if (!el || !line || !valueBox.current || !resultBox.current) return setPaths([]);
    const b = el.getBoundingClientRect();
    const side = (from: DOMRect, to: DOMRect, accent: boolean) => {
      const x1 = from.right - b.left;
      const y1 = from.top + from.height / 2 - b.top;
      const x2 = to.left - b.left - 7;
      const y2 = to.top + to.height / 2 - b.top;
      if (x2 < x1 + 10) return null; // stacked: the colours say enough
      const mx = (x1 + x2) / 2;
      return { d: `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, head: `${x2 + 7},${y2} ${x2},${y2 - 5} ${x2},${y2 + 5}`, accent };
    };
    const l = line.getBoundingClientRect();
    setPaths([side(valueBox.current.getBoundingClientRect(), l, false), side(l, resultBox.current.getBoundingClientRect(), true)].filter((x): x is NonNullable<typeof x> => x !== null));
  }, [ci, vi, ri, picks, tick]);

  const k = ci >= 0 ? kClass(ci) : 'w-kr';
  const shownValue = answer?.ok ? answer.value : '⚠';

  return (
    <Frame>
      <div className="w-explorer-controls">
        <span className="w-label">{t.input}</span>
        <Choice options={cfg.values} at={vi} onPick={setVi} code label={t.input} />
        {cfg.results.length > 1 ? (
          <>
            <span className="w-label">{t.resultType}</span>
            <Choice
              code
              label={t.resultType}
              options={cfg.results.map((r) => r.type)}
              at={ri}
              onPick={(i) => {
                setRi(i);
                setPicks(cons.map(() => 0));
              }}
            />
          </>
        ) : null}
        {cons.map((c, i) => (
          <ConstructorRow key={c.name} k={kClass(i)} head={[c.paramName, ...fieldVars(c.fields.length)].join(' ') + ' ='}>
            <Choice code label={c.paramName} options={explorerOptions(result, c.name)} at={picks[i]!} onPick={(p) => setPicks((ps) => ps.map((x, j) => (j === i ? p : x)))} />
          </ConstructorRow>
        ))}
      </div>

      <div className="w-scroll">
        <div ref={board} className="w-explorer-board">
          <div ref={valueBox} className={cx(k, 'w-explorer-value')}>
            <span className="w-big">{value}</span>
            {cfg.type ? <span className="w-type">:: {cfg.type}</span> : null}
          </div>
          <div className="w-explorer-fold">
            <span className="w-explorer-call">
              {plan.fold} {cons.map((c) => c.paramName).join(' ')}
            </span>
            {cons.map((c, i) => {
              const vars = fieldVars(c.fields.length);
              const on = i === ci;
              const body = explorerOptions(result, c.name)[picks[i]!] ?? '';
              return (
                <div
                  key={c.name}
                  ref={(el) => {
                    lines.current[i] = el;
                  }}
                  className={cx(kClass(i), 'w-explorer-line', on && 'on')}
                >
                  <span className="w-head">
                    {[c.name, ...(on ? args : vars)].join(' ')} -&gt; {[c.paramName, ...(on ? args : vars)].join(' ')}
                  </span>
                  <span className="w-mono">
                    <Code>{on ? substitute(body, vars, args) : body}</Code>
                    {on && answer?.ok ? <span className="w-muted"> = {answer.value}</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
          <div ref={resultBox} className="w-explorer-result" aria-live="polite">
            <span key={shownValue} className="w-flip w-big">
              {shownValue}
            </span>
            <span className="w-type">:: {result.type}</span>
          </div>
          <svg aria-hidden className={cx(k, 'w-overlay')}>
            {paths.map((p, i) => (
              <g key={`${i}-${ci}-${vi}`} className={p.accent ? 'w-kr' : undefined}>
                <path d={p.d} pathLength={1} className="w-arrow" />
                <polygon points={p.head} className="w-arrow-head" />
              </g>
            ))}
          </svg>
        </div>
      </div>

      <p className="w-call">
        <Code>{current.replace(/ :: [^)]*\)$/, ')')}</Code>
        {answer?.ok ? (
          <>
            {' '}
            = <b className="w-value">{answer.value}</b>
          </>
        ) : null}
      </p>
      {!answer?.ok ? <p className="w-small w-muted">{t.failed}</p> : null}
    </Frame>
  );
}

function ConstructorRow({ k, head, children }: { k: string; head: string; children: ReactNode }) {
  return (
    <>
      <span className={cx(k, 'w-head')}>{head}</span>
      {children}
    </>
  );
}
