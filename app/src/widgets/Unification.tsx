// unification: the algorithm's table, filled in step by step. A round takes two steps: apply the substitution and find
// the disagreement, then compose the new binding from the left, which may also change old bindings.
import { useMemo, useState } from 'react';
import { Broken, cx, Frame, StepBar } from './kit.tsx';
import { useW } from './strings.ts';
import { equal, isVar, printBinding, printTerm, unify, type Round, type Term } from './unify/terms.ts';
import { Examples, MarkedTerm, readPairs, Say, SubstText } from './unify/view.tsx';

const SUB = '₀₁₂₃₄₅₆₇₈₉';
const sigma = (k: number) => `σ${[...String(k)].map((d) => SUB[Number(d)]).join('')}`;
const setOf = (a: Term, b: Term) => `{${printTerm(a)}, ${printTerm(b)}}`;

export function Unification({ config }: { config: string }) {
  const w = useW();
  const pairs = useMemo(() => readPairs(config), [config]);
  const [ex, setEx] = useState(0);
  const [at, setAt] = useState(0);
  const rounds = useMemo(() => (typeof pairs === 'string' ? [] : unify(...pairs[ex]!)), [pairs, ex]);
  if (typeof pairs === 'string') return <Broken message={w.unify.bad(pairs)} />;

  const steps = rounds.length * 2 - 1;
  const k = at >> 1;
  const composing = at % 2 === 1;
  return (
    <Frame role="derive" title={w.titles.steps} head={<StepBar at={at} count={steps} onGo={setAt} />}>
      <Examples
        count={pairs.length}
        at={ex}
        onPick={(i) => {
          setEx(i);
          setAt(0);
        }}
      />
      <Explain rounds={rounds} k={k} composing={composing} />
      <div className="w-scroll">
        <table className="w-u-table">
          <thead>
            <tr>
              <th>k</th>
              <th>σₖ</th>
              <th>σₖ(t₀), σₖ(t₁)</th>
              <th>ds</th>
            </tr>
          </thead>
          <tbody>
            {rounds.map((r, i) => {
              // Rows to come keep their room, so the table does not grow while stepping.
              const hasSigma = i <= k || (i === k + 1 && composing);
              const hasTerms = i <= k;
              const fresh = i === k + 1 && composing ? rounds[k] : null;
              const mark = (x: string) => {
                if (!fresh || fresh.end.k !== 'bind') return undefined;
                if (x === fresh.end.x) return 'w-u-new';
                return equal(fresh.sigma.get(x)!, r.sigma.get(x)!) ? undefined : 'w-u-changed';
              };
              return (
                <tr key={i} className={cx(i === k + (composing ? 1 : 0) && 'w-u-current')}>
                  <td className={cx(!hasSigma && 'w-invisible')}>{i}</td>
                  <td className={cx(!hasSigma && 'w-invisible')}>
                    <SubstText subst={r.sigma} mark={mark} />
                  </td>
                  <td className={cx('w-u-terms', !hasTerms && 'w-invisible')}>
                    <div>
                      <MarkedTerm term={r.a} at={r.ds?.path ?? null} />
                    </div>
                    <div>
                      <MarkedTerm term={r.b} at={r.ds?.path ?? null} />
                    </div>
                  </td>
                  <td className={cx(!hasTerms && 'w-invisible')}>{r.ds ? <mark className="w-u-ds">{setOf(r.ds.a, r.ds.b)}</mark> : '∅'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Frame>
  );
}

/** What the step does and why. The last one says how the algorithm ends. */
function Explain({ rounds, k, composing }: { rounds: Round[]; k: number; composing: boolean }) {
  const t = useW().unify;
  const r = rounds[k]!;
  const end = r.end;
  const text = (): string => {
    if (composing && end.k === 'bind') {
      const next = rounds[k + 1]!.sigma;
      const changed = [...r.sigma].filter(([x, old]) => !equal(old, next.get(x)!)).map(([x, old]) => [printBinding(x, old), printBinding(x, next.get(x)!)] as [string, string]);
      return [t.compose(end.x, printTerm(end.t), sigma(k + 1), sigma(k)), ...(changed.length ? [t.changed(changed)] : [])].join(' ');
    }
    const first = k === 0 ? t.start : t.applied(sigma(k));
    if (end.k === 'unified') return `${first} ${t.unified(sigma(k))}`;
    const ds = t.differ(setOf(r.ds!.a, r.ds!.b));
    if (end.k === 'bind') return `${first} ${ds}`;
    return `${first} ${ds} ${end.k === 'occurs' ? t.occurs(end.x, printTerm(end.t)) : clash(t, r.ds!.a, r.ds!.b)} ${t.fail}`;
  };
  return (
    <p aria-live="polite" className={cx('w-u-explain', !composing && end.k !== 'bind' && (end.k === 'unified' ? 'good' : 'bad'))}>
      <Say text={text()} />
    </p>
  );
}

/** Why two terms, neither a variable, cannot be made equal. */
export function clash(t: { clash: (f: string, g: string) => string; arity: (f: string, n: number, m: number) => string }, a: Term, b: Term): string {
  if (isVar(a) || isVar(b)) return '';
  return a.f === b.f ? t.arity(a.f, a.args.length, b.args.length) : t.clash(a.f, b.f);
}
