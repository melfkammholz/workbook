import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { asArgument, distractors, mix, planFold, type FoldPlan } from '../../../src/widgets/fold.ts';
import { Icon } from '../icons.tsx';
import { Broken, Code, cx, Frame, kClass, Message, Reveal, shake, StepBar } from './kit.tsx';
import { useW, type WidgetStrings } from './strings.ts';
import { useDrag } from './useDrag.tsx';

type FoldStrings = WidgetStrings['fold'];
/** A message is worked out when it is shown, so it follows a change of language. */
type Say = (t: FoldStrings) => string;

/**
 * From a data declaration to the signature of its fold, in three steps the student does: write the constructors'
 * types, replace the declared type by `r`, assemble the signature. Everything, including the wrong pieces offered, is
 * worked out from the declaration.
 */
export function FoldSignature({ decl, fold, given }: { decl: string; fold?: string | undefined; given: boolean }) {
  const t = useW();
  const plan = useMemo(() => planFold(decl, fold), [decl, fold]);
  if ('error' in plan) return <Broken message={t.badDecl(plan.error)} />;
  return <Machine plan={plan} given={given} />;
}

interface Tile {
  id: number;
  text: string;
  used: boolean;
}

/** Code in a message. */
const q = (s: string) => `\`${s}\``;
/** A field as it reads after its constructor's name: `Cons a (List a)`. */
const atomic = (f: string) => (/\s/.test(f) && !/^[[(]/.test(f) ? `(${f})` : f);
const tilesOf = (texts: string[]): Tile[] => mix(texts).map((text, id) => ({ id, text, used: false }));

/** The declaration with one colour per constructor. */
function Declaration({ plan }: { plan: FoldPlan }) {
  return (
    <div className="w-decl">
      <Code>{`data ${plan.self} =`}</Code>{' '}
      {plan.constructors.map((c, i) => (
        <span key={c.name}>
          {i ? <span className="w-muted"> | </span> : null}
          <span className={cx(kClass(i), 'w-decl-con')}>{c.infix ? `${atomic(c.fields[0]!)} ${c.name.slice(1, -1)} ${atomic(c.fields[1]!)}` : [c.name, ...c.fields.map(atomic)].join(' ')}</span>
        </span>
      ))}
    </div>
  );
}

function Machine({ plan, given }: { plan: FoldPlan; given: boolean }) {
  const t = useW().fold;
  const cons = plan.constructors;
  const need = useMemo(() => cons.map((c) => [...c.fields.map(asArgument), plan.self]), [cons, plan.self]);
  const tokens = useMemo(
    () => cons.map((c) => [...c.fields.map((f, k) => ({ text: asArgument(f), folded: asArgument(c.folded[k]!), self: c.recursive[k]! })), { text: plan.self, folded: 'r', self: true }]),
    [cons, plan.self],
  );
  const extra = useMemo(() => distractors(plan), [plan]);

  const [step, setStep] = useState(0);
  const [built, setBuilt] = useState<boolean[][]>(() => need.map((n) => n.map(() => given)));
  const [buildPool, setBuildPool] = useState<Tile[]>(() => (given ? [] : tilesOf([...need.flat(), 'r'])));
  const [flipped, setFlipped] = useState<boolean[][]>(() => tokens.map((ts) => ts.map(() => false)));
  const [sigFilled, setSigFilled] = useState<boolean[]>(() => plan.signature.map(() => false));
  const [sigPool, setSigPool] = useState<Tile[]>(() => tilesOf([...plan.signature, ...extra]));
  const complete = [built.every((row) => row.every(Boolean)), tokens.every((ts, ci) => ts.every((x, k) => !x.self || flipped[ci]![k])), sigFilled.every(Boolean)];
  /** A step can be visited once every step before it is done. */
  const reachable = (i: number) => complete.slice(0, i).every(Boolean);

  // Only a wrong try gets words; a right one gets a tick where it landed.
  const [hint, setHint] = useState<{ m: Say } | null>(null);
  const message = (m: Say) => setHint({ m });
  const [tick, setTick] = useState<{ key: string; n: number } | null>(null);
  const correct = (key: string | null) => {
    setHint(null);
    if (key) setTick((x) => ({ key, n: (x?.n ?? 0) + 1 }));
  };
  const ticked = (key: string) => (tick?.key === key ? <Tick key={tick.n} /> : null);

  const pool = step === 0 && !complete[0] ? buildPool : step === 2 && !complete[2] ? sigPool : null;
  const drag = useDrag((id, key, el) => {
    const [a, b] = key.split(':').map(Number) as [number, number];
    if (step === 0) place(id, a, b, el);
    else if (step === 2) fill(id, a, el);
  });
  const go = (i: number) => {
    if (i < 0 || i > 2 || !reachable(i)) return;
    drag.setSelected(null);
    setHint(null);
    setTick(null);
    setStep(i);
  };

  // ── step 1: the constructors' types
  const place = (id: number, ci: number, k: number, el: HTMLElement) => {
    const tile = buildPool.find((x) => x.id === id);
    if (!tile || built[ci]![k]) return;
    const c = cons[ci]!;
    const piece = tile.text;
    if (piece !== need[ci]![k]) {
      shake(el);
      const last = k === need[ci]!.length - 1;
      message(
        piece === 'r'
          ? (t) => t.wrongR
          : last
            ? (t) => t.wrongResult(q(c.name), q(plan.self))
            : need[ci]!.slice(0, -1).includes(piece)
              ? (t) => t.wrongOrder(q(piece), q(c.name))
              : piece === plan.self
                ? (t) => t.wrongSelf(q(plan.self), q(c.name))
                : (t) => t.notAField(q(piece), q(c.name)),
      );
      return;
    }
    setBuilt(built.map((row, i) => (i === ci ? row.map((v, j) => v || j === k) : row)));
    setBuildPool((p) => p.map((x) => (x.id === id ? { ...x, used: true } : x)));
    correct(`b${ci}:${k}`);
  };

  // ── step 2: the declared type becomes r
  const flip = (ci: number, k: number, el: HTMLElement) => {
    const tok = tokens[ci]![k]!;
    if (!tok.self) {
      shake(el);
      message((t) => t.keep(q(tok.text)));
      return;
    }
    if (flipped[ci]![k]) return;
    el.classList.add('w-flip');
    setFlipped(flipped.map((row, i) => (i === ci ? row.map((v, j) => v || j === k) : row)));
    correct(`r${ci}:${k}`);
  };

  // ── step 3: the signature
  const fill = (id: number, i: number, el: HTMLElement) => {
    const tile = sigPool.find((x) => x.id === id);
    if (!tile || sigFilled[i]) return;
    const piece = tile.text;
    if (piece !== plan.signature[i]) {
      shake(el);
      message(
        piece === extra[0] && piece.startsWith('(r ->')
          ? (t) => t.reversed
          : extra.includes(piece)
            ? (t) => t.wrapped
            : i < cons.length
              ? (t) => t.wrongParam(q(cons[i]!.name))
              : i === cons.length
                ? (t) => t.wrongValue
                : (t) => t.wrongResultSlot,
      );
      return;
    }
    setSigFilled(sigFilled.map((v, j) => v || j === i));
    setSigPool((p) => p.map((x) => (x.id === id ? { ...x, used: true } : x)));
    // A parameter gets its arrow; that says enough.
    correct(i < cons.length ? null : `s${i}`);
  };

  /** Does the open step for the student. */
  const doForMe = () => {
    setHint(null);
    if (step === 0) setBuilt(need.map((n) => n.map(() => true)));
    if (step === 1) setFlipped(tokens.map((ts) => ts.map((x) => x.self)));
    if (step === 2) setSigFilled(plan.signature.map(() => true));
    drag.setSelected(null);
  };

  // ── arrows from each constructor to its parameter
  const box = useRef<HTMLDivElement>(null);
  const cards = useRef<(HTMLDivElement | null)[]>([]);
  const slots = useRef<(HTMLButtonElement | null)[]>([]);
  const [arrows, setArrows] = useState<{ i: number; d: string; head: string }[]>([]);
  const [resized, setResized] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setResized((n) => n + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (step !== 2) return setArrows([]);
    const b = el.getBoundingClientRect();
    const out: { i: number; d: string; head: string }[] = [];
    cons.forEach((_, i) => {
      const from = cards.current[i]?.getBoundingClientRect();
      const to = slots.current[i]?.getBoundingClientRect();
      if (!sigFilled[i] || !from || !to) return;
      const x1 = from.left + from.width / 2 - b.left;
      const y1 = from.bottom - b.top + 2;
      const x2 = to.left + to.width / 2 - b.left;
      const y2 = to.top - b.top - 7;
      if (y2 <= y1 + 8) return; // stacked on a narrow screen: the colours say enough
      const my = (y1 + y2) / 2;
      out.push({ i, d: `M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}`, head: `${x2},${y2 + 7} ${x2 - 5},${y2} ${x2 + 5},${y2}` });
    });
    setArrows(out);
  }, [sigFilled, resized, step, cons]);

  const done = complete[step]!;
  const instruction =
    step === 0 ? (given ? t.given(q(plan.self)) : done ? t.builtAll : t.build) : step === 1 ? (done ? t.replacedAll : t.replace(q(plan.self))) : done ? t.done : t.assemble;
  const forMe = done ? null : step === 0 ? t.buildForMe : step === 1 ? t.replaceForMe : t.assembleForMe;
  const active = drag.selected !== null || drag.dragging;

  return (
    <Frame head={<StepBar at={step} count={3} onGo={go} canNext={done} extra={forMe ? <Reveal label={forMe} onClick={doForMe} /> : null} />}>
      <p className="w-step-label" aria-live="polite">
        <Message text={t.steps[step]!} />
      </p>

      <Declaration plan={plan} />

      <p className="w-instruction" aria-live="polite">
        <Message text={instruction} />
      </p>

      <div className="w-scroll">
        <div ref={box} className="w-sig-board">
          <div className="w-cards">
            {cons.map((c, ci) => (
              <div
                key={c.name}
                ref={(el) => {
                  cards.current[ci] = el;
                }}
                className={cx(kClass(ci), 'w-con-card')}
              >
                <span className="w-con-name">{c.name} ::</span>
                <span className="w-con-type">
                  {step === 0
                    ? need[ci]!.map((n, k) => (
                        <Piece key={k} first={k === 0}>
                          {built[ci]![k] ? (
                            <span className="w-slot w-slot-built">
                              <Code>{n}</Code>
                              {ticked(`b${ci}:${k}`)}
                            </span>
                          ) : (
                            <button
                              type="button"
                              aria-label={`${c.name}: ${k === need[ci]!.length - 1 ? t.builds : t.field(k + 1)}`}
                              {...drag.target(`${ci}:${k}`)}
                              className={cx('w-slot w-gap', active && 'w-gap-ready')}
                            />
                          )}
                        </Piece>
                      ))
                    : tokens[ci]!.map((tok, k) => {
                        const isR = flipped[ci]![k];
                        return (
                          <Piece key={k} first={k === 0}>
                            <button
                              type="button"
                              disabled={step !== 1 || isR}
                              onClick={(e) => flip(ci, k, e.currentTarget)}
                              onAnimationEnd={(e) => e.currentTarget.classList.remove('w-flip')}
                              className={cx('w-slot w-token', isR && 'w-token-r', step === 1 && !isR && 'w-token-live')}
                            >
                              {isR ? tok.folded : <Code>{tok.text}</Code>}
                              {step === 1 ? ticked(`r${ci}:${k}`) : null}
                            </button>
                          </Piece>
                        );
                      })}
                </span>
              </div>
            ))}
          </div>

          <div className={cx('w-signature', step === 2 && 'w-signature-open')}>
            <span className="w-signature-name">{plan.fold} ::</span>
            {plan.signature.map((sig, i) => {
              const k = i < cons.length ? kClass(i) : i === cons.length + 1 ? 'w-kr' : null;
              const label = i < cons.length ? cons[i]!.name : i === cons.length ? t.value : t.result;
              const filled = step === 2 && sigFilled[i];
              return (
                <span key={i} className="w-sig-part">
                  {i ? <span className="w-arrow-text">-&gt;</span> : null}
                  <span className="w-sig-slot">
                    <button
                      type="button"
                      ref={(el) => {
                        slots.current[i] = el;
                      }}
                      aria-label={filled ? `${label}: ${sig}` : label}
                      disabled={step !== 2 || filled}
                      {...(step === 2 && !filled ? drag.target(`${i}:0`) : {})}
                      className={cx('w-slot', filled ? cx(k, 'w-slot-filled', !k && 'w-slot-plain') : cx('w-gap', step === 2 && active && 'w-gap-ready'), step !== 2 && 'w-slot-idle')}
                    >
                      {filled ? <Code>{sig}</Code> : null}
                      {filled ? ticked(`s${i}`) : null}
                    </button>
                    <span className="w-slot-label">{label}</span>
                  </span>
                </span>
              );
            })}
          </div>

          <svg aria-hidden className="w-overlay">
            {arrows.map((a) => (
              <g key={a.i} className={kClass(a.i)}>
                <path d={a.d} pathLength={1} className="w-arrow" />
                <polygon points={a.head} className="w-arrow-head" />
              </g>
            ))}
          </svg>
        </div>
      </div>

      {pool && pool.some((x) => !x.used) ? (
        <div role="group" aria-label={t.pieces} className="w-pool">
          {pool
            .filter((x) => !x.used)
            .map((x) => (
              <button key={x.id} type="button" {...drag.piece(x.id)} className={cx('w-piece', drag.selected === x.id && 'selected')}>
                <Code>{x.text}</Code>
              </button>
            ))}
        </div>
      ) : null}
      {drag.layer}

      <p aria-live="polite" className={cx('w-hint', !hint && 'w-sr-only')}>
        {hint ? <Message text={hint.m(t)} /> : null}
      </p>
    </Frame>
  );
}

/** A tick that pops up in the corner of what was placed right, and floats away. */
function Tick() {
  return (
    <span aria-hidden className="w-tick">
      <Icon name="check" size={11} />
    </span>
  );
}

function Piece({ first, children }: { first: boolean; children: ReactNode }) {
  return (
    <>
      {first ? null : <span className="w-arrow-text">-&gt;</span>}
      {children}
    </>
  );
}
