// disagreement: two terms as trees and as lined-up text, walked through together until they differ.
import { useMemo, useState } from 'react';
import { Broken, cx, Frame, StepBar } from './kit.tsx';
import { useW } from './strings.ts';
import { clash } from './Unification.tsx';
import { isVar, keyOf, printTerm, walk, type Path } from './unify/terms.ts';
import { drawn, Examples, lineUp, readPairs, Say, TermTree } from './unify/view.tsx';

export function Disagreement({ config }: { config: string }) {
  const w = useW();
  const t = w.unify;
  const pairs = useMemo(() => readPairs(config), [config]);
  const [ex, setEx] = useState(0);
  const [at, setAt] = useState(0);
  const visits = useMemo(() => (typeof pairs === 'string' ? [] : walk(...pairs[ex]!)), [pairs, ex]);
  if (typeof pairs === 'string') return <Broken message={t.bad(pairs)} />;

  const [a, b] = pairs[ex]!;
  const now = visits[at]!;
  const last = at === visits.length - 1;
  const seen = new Map(visits.slice(0, at + 1).map((v, i) => [keyOf(v.path), i]));
  const under = (p: Path) => now.path.every((x, i) => p[i] === x);
  const look = (p: Path) => {
    if (now.differ) {
      if (under(p)) return 'w-u-differ';
    } else if (keyOf(p) === keyOf(now.path)) return 'w-u-now';
    return seen.has(keyOf(p)) ? 'w-u-same' : undefined;
  };

  const text = (): string => {
    if (now.differ) {
      const why = isVar(now.a) || isVar(now.b) ? t.bindable : `${clash(t, now.a, now.b)} ${t.notUnifiable}`;
      return `${t.differ(`{${printTerm(now.a)}, ${printTerm(now.b)}}`)} ${why}`;
    }
    const same = isVar(now.a) || !now.a.args.length ? t.sameLeaf(printTerm(now.a)) : t.sameFunctor(now.a.f, now.a.args.length);
    return last ? `${same} ${t.noDifference}` : same;
  };
  const [up, down] = lineUp(a, b, look);

  return (
    <Frame role="derive" title={w.titles.steps} head={<StepBar at={at} count={visits.length} onGo={setAt} />}>
      <Examples
        count={pairs.length}
        at={ex}
        onPick={(i) => {
          setEx(i);
          setAt(0);
        }}
      />
      <p aria-live="polite" className={cx('w-u-explain', now.differ && 'differ', last && !now.differ && 'good')}>
        <Say text={text()} />
      </p>
      <div className="w-two">
        {[a, b].map((x, i) => (
          <div key={`${ex}-${i}`} className="w-column w-u-tree">
            <TermTree root={drawn(x, look)} aria={printTerm(x)} />
          </div>
        ))}
      </div>
      <div className="w-scroll">
        <pre className="w-u-lines">
          {up}
          {'\n'}
          {down}
        </pre>
      </div>
    </Frame>
  );
}
