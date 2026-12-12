// Where foldr and foldl put the brackets and the start value, for a few operations to choose from. The results come
// from the build (`data-results`), like the fold widgets'.
import { Fragment, useMemo, useState } from 'react';
import { bracketingCall, type BracketingOp } from '../../../src/widgets/evaluations.ts';
import { Broken, Choice, Code, cx, Frame, Message, Row, shown, useResults } from './kit.tsx';
import { useW } from './strings.ts';

export function Bracketing({ config, results }: { config: string; results: string | undefined }) {
  const t = useW().bracketing;
  const ops = useMemo(() => {
    try {
      return (JSON.parse(config) as { ops?: BracketingOp[] }).ops ?? [];
    } catch {
      return null;
    }
  }, [config]);
  const result = useResults(results);
  const [oi, setOi] = useState(0);
  const [si, setSi] = useState(0);
  if (!ops?.length) return <Broken message="bracketing: no operations" />;
  const op = ops[oi]!;
  const start = op.starts[si] ?? op.starts[0]!;
  const rCall = bracketingCall('foldr', op, start.value);
  const lCall = bracketingCall('foldl', op, start.value);
  const rRes = result(rCall);
  const lRes = result(lCall);
  const equal = rRes?.ok && lRes?.ok ? rRes.value === lRes.value : null;

  // foldr: x1 op (x2 op (x3 op e)); foldl: ((e op x1) op x2) op x3
  let r = start.value;
  op.list.slice().reverse().forEach((x, i) => (r = `${x} ${op.op} ${i ? `(${r})` : r}`));
  let l = start.value;
  op.list.forEach((x, i) => (l = `${i ? `(${l})` : l} ${op.op} ${x}`));

  const chip = (label: string, ok: boolean | null) => (
    <span className={cx('w-chip', ok === null ? '' : ok ? 'yes' : 'no')}>
      {label}: {ok === null ? '⚠' : ok ? t.yes : t.no}
    </span>
  );
  const message = !op.assoc ? t.notAssociative(op.op) : start.neutral ? t.monoid : equal ? t.commutative(op.op) : t.notNeutral;

  return (
    <Frame>
      <Row label={t.operation}>
        <Choice
          code
          options={ops.map((o) => `(${o.op})`)}
          at={oi}
          onPick={(i) => {
            setOi(i);
            setSi(0);
          }}
          label={t.operation}
        />
      </Row>
      <Row label={t.start}>
        <Choice code options={op.starts.map((s) => s.value)} at={si} onPick={setSi} label={t.start} />
      </Row>
      <div className="w-trace">
        {(
          [
            ['foldr', rCall, r, rRes],
            ['foldl', lCall, l, lRes],
          ] as const
        ).map(([label, call, expr, res]) => (
          <Fragment key={label}>
            <span className="w-trace-label">{label}</span>
            <span className="w-trace-expr">
              <Code>{call}</Code>
              <span className="w-muted"> = </span>
              <Code>{expr}</Code>
              <span className="w-muted"> = </span>
              <b className="w-value">{shown(res)}</b>
            </span>
          </Fragment>
        ))}
      </div>
      <div className="w-chips">
        {chip(t.associative, op.assoc)}
        {chip(t.neutral, start.neutral)}
        {chip(t.equal, equal)}
      </div>
      <p aria-live="polite">
        <Message text={message} />
      </p>
    </Frame>
  );
}
