// What the widgets share: highlighted code, the box, a choice of a few, the step bar, results computed by the build.
import { StreamLanguage } from '@codemirror/language';
import { haskell } from '@codemirror/legacy-modes/mode/haskell';
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';
import { createContext, useCallback, useContext, useId, useMemo, type ReactNode } from 'react';
import type { Evaluation } from '../../../src/widgets/evaluations.ts';
import { Icon } from '../icons.tsx';
import { useW } from './strings.ts';

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

// ── Haskell, highlighted in the browser with the editor's grammar: widgets put together code the build never saw.

const HASKELL = StreamLanguage.define(haskell);
const CLASSES = tagHighlighter([
  { tag: [tags.keyword, tags.operator, tags.definitionKeyword], class: 'hl-k' },
  { tag: [tags.string, tags.character], class: 'hl-s' },
  { tag: [tags.number, tags.bool, tags.atom], class: 'hl-n' },
  { tag: [tags.comment, tags.meta], class: 'hl-c' },
  { tag: [tags.typeName, tags.className, tags.special(tags.variableName), tags.standard(tags.variableName)], class: 'hl-t' },
]);
const highlighted = new Map<string, ReactNode[]>();

function highlight(text: string): ReactNode[] {
  let out = highlighted.get(text);
  if (out) return out;
  out = [];
  let pos = 0;
  highlightTree(HASKELL.parser.parse(text), CLASSES, (from, to, cls) => {
    if (from > pos) out!.push(text.slice(pos, from));
    out!.push(
      <span key={from} className={cls}>
        {text.slice(from, to)}
      </span>,
    );
    pos = to;
  });
  if (pos < text.length) out.push(text.slice(pos));
  highlighted.set(text, out);
  return out;
}

/** A piece of Haskell, highlighted. */
export function Code({ children, className }: { children: string; className?: string }) {
  return <span className={cx('w-code', className)}>{highlight(children)}</span>;
}

/** A message in which `backticks` mark code. */
export function Message({ text }: { text: string }) {
  return (
    <>
      {text.split(/`([^`]+)`/).map((piece, i) =>
        i % 2 ? (
          <Code key={i} className="w-inline-code">
            {piece}
          </Code>
        ) : (
          piece
        ),
      )}
    </>
  );
}

/** Shakes an element once, to say "not there". */
export function shake(el: Element | null | undefined) {
  if (!el) return;
  el.classList.remove('w-shake');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('w-shake');
}

/** The colour of the i-th constructor: four that stay apart, then again. */
export const kClass = (i: number) => `w-k${(i % 4) + 1}`;

const Nested = createContext(false);

/** What a widget is for. Each role has its colour and its icon. */
export type Role = 'views' | 'derive' | 'ask' | 'note' | 'practise' | 'explore';

const ROLE_ICON: Record<Role, ReactNode> = {
  // two cards, one behind the other: the same thing seen several ways
  views: (
    <>
      <rect x="2.5" y="5" width="9" height="8.5" rx="1.5" />
      <path d="M5 2.5h7A1.5 1.5 0 0 1 13.5 4v7" />
    </>
  ),
  // stairs: one step after another
  derive: <path d="M2.5 13.5h3.5V10h3.5V6.5H13V3" />,
  ask: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M6.3 6.4a1.8 1.8 0 1 1 2.5 1.6c-.5.2-.8.6-.8 1.1v.3" />
      <path d="M8 11.3v.01" />
    </>
  ),
  // a note with a folded corner
  note: <path d="M3 2.5h10v7l-4 4H3zM13 9.5H9v4M5.5 5.5h5M5.5 8h3" />,
  practise: (
    <>
      <path d="M10.5 2.5l3 3-7.5 7.5H3v-3z" />
      <path d="M9 4l3 3" />
    </>
  ),
  // two sliders: something to try out
  explore: (
    <>
      <path d="M2.5 5h2.2M7.9 5h5.6M2.5 11h6.6M12.3 11h1.2" />
      <circle cx="6.3" cy="5" r="1.6" />
      <circle cx="10.7" cy="11" r="1.6" />
    </>
  ),
};

/**
 * A widget: its icon and title on one line, a thin line in its colour dropping from the icon along the widget, the
 * body beside the line. `head`: controls at the end of the title line, such as a pager. Inside another widget it is
 * no widget of its own, only the layout.
 */
export function Frame({
  children,
  className,
  role = 'explore',
  title,
  head,
}: {
  children: ReactNode;
  className?: string | undefined;
  role?: Role;
  title?: ReactNode;
  head?: ReactNode;
}) {
  const nested = useContext(Nested);
  const t = useW();
  const id = useId();
  if (nested) return <div className={cx('w-frame', className)}>{children}</div>;
  return (
    <Nested.Provider value>
      <section aria-labelledby={id} className={cx('w-thread', `w-role-${role}`)}>
        <header className="w-top">
          <span className="w-badge" aria-hidden="true">
            <svg viewBox="0 0 16 16">{ROLE_ICON[role]}</svg>
          </span>
          <h3 id={id} className="w-heading">
            {title ?? t.titles.explore}
          </h3>
          {head ? <div className="w-top-end">{head}</div> : null}
        </header>
        <div className={cx('w-frame', className)}>{children}</div>
      </section>
    </Nested.Provider>
  );
}

/** "‹ Step 2 of 5 ›", for the title line of a widget that shows one step at a time. */
export function Pager({ at, count, onGo }: { at: number; count: number; onGo: (i: number) => void }) {
  const t = useW();
  return (
    <div className="w-pager">
      <button type="button" aria-label={t.back} title={t.back} disabled={at === 0} onClick={() => onGo(at - 1)}>
        <Icon name="left" size={15} />
      </button>
      <span aria-live="polite">{t.stepOf(at + 1, count)}</span>
      <button type="button" aria-label={t.next} title={t.next} disabled={at >= count - 1} onClick={() => onGo(at + 1)}>
        <Icon name="right" size={15} />
      </button>
    </div>
  );
}

/** A labelled line of controls: "Wert", "Schritt", "Beispiel" … */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="w-row">
      <span className="w-label">{label}</span>
      {children}
    </div>
  );
}

/** One of a few, always visible. With `code`, the options are code, and only the chosen one is highlighted. */
export function Choice({ options, at, onPick, code = false, label }: { options: string[]; at: number; onPick: (i: number) => void; code?: boolean; label?: string | undefined }) {
  return (
    <div role="group" aria-label={label} className="w-choice">
      {options.map((o, i) => (
        <button key={i} type="button" aria-pressed={i === at} onClick={() => onPick(i)} className={cx(code && 'w-mono')}>
          {code && i === at ? <Code>{o}</Code> : <Message text={o} />}
        </button>
      ))}
    </div>
  );
}

/** Shows the answer, or does a step for the student: an eye, out of the way until wanted. */
export function Reveal({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="w-icon-button">
      <Icon name="eye" size={17} />
    </button>
  );
}

/** Where one is in a sequence, with buttons back and forth. */
export function StepBar({
  at,
  count,
  label,
  labels,
  onGo,
  canNext = true,
  extra,
}: {
  at: number;
  count: number;
  label?: string | undefined;
  labels?: (string | undefined)[];
  onGo: (i: number) => void;
  /** False while the step still has to be done. */
  canNext?: boolean;
  /** Before the arrows: a play button, the eye that does a step for the student. */
  extra?: ReactNode;
}) {
  const t = useW();
  return (
    <div className="w-stepbar">
      <div className="w-dots" role="group" aria-label={t.stepOf(at + 1, count)}>
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            type="button"
            aria-label={labels?.[i]?.replace(/`/g, '') ?? t.stepOf(i + 1, count)}
            aria-current={i === at ? 'step' : undefined}
            title={labels?.[i]?.replace(/`/g, '')}
            onClick={() => onGo(i)}
            className={i === at ? 'now' : i < at ? 'past' : ''}
          />
        ))}
      </div>
      <span className="w-stepbar-label" aria-live="polite">
        {t.stepOf(at + 1, count)}
        {label ? (
          <b>
            {' · '}
            <Message text={label} />
          </b>
        ) : null}
      </span>
      <div className="w-stepbar-buttons">
        {extra}
        <button type="button" aria-label={t.back} title={t.back} disabled={at === 0} onClick={() => onGo(at - 1)} className="w-square">
          <Icon name="left" size={17} />
        </button>
        {at < count - 1 ? (
          <button type="button" aria-label={t.next} title={t.next} disabled={!canNext} onClick={() => onGo(at + 1)} className="w-square w-forward">
            <Icon name="right" size={17} />
          </button>
        ) : (
          <button type="button" aria-label={t.again} title={t.again} onClick={() => onGo(0)} className="w-square">
            <Icon name="restart" size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

/** The results the build computed for this widget (`data-results`), by expression. */
export function useResults(json: string | undefined): (expr: string) => Evaluation | undefined {
  const results = useMemo(() => {
    try {
      return JSON.parse(json ?? '{}') as Record<string, Evaluation>;
    } catch {
      return {};
    }
  }, [json]);
  return useCallback((expr: string) => results[expr], [results]);
}

/** How a result shows: its value, or ⚠ when it could not be computed. */
export const shown = (r: Evaluation | undefined) => (r?.ok ? r.value : '⚠');

/** Bad configuration: the widget says what is wrong instead of breaking the page. */
export function Broken({ message }: { message: string }) {
  return (
    <Frame>
      <p className="w-broken">{message}</p>
    </Frame>
  );
}
