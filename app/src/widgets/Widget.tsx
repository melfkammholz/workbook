// The widgets in compiled text (see host.ts): one component per kind. Nothing a widget does is stored: it starts
// fresh on every visit, so a return visit works as a re-test. Ported from the old app's web/src/components/widgets.
import { useId, useRef, useState } from 'react';
import { Html } from '../ui.tsx';
import { Icon } from '../icons.tsx';
import { Bracketing } from './Bracketing.tsx';
import { Compare } from './Compare.tsx';
import { Disagreement } from './Disagreement.tsx';
import { EvalPath } from './EvalPath.tsx';
import { ExprTrees } from './ExprTrees.tsx';
import { Flow } from './Flow.tsx';
import { FoldExplorer } from './FoldExplorer.tsx';
import { FoldSignature } from './FoldSignature.tsx';
import { FoldSteps } from './FoldSteps.tsx';
import { FoldTree } from './FoldTree.tsx';
import type { Part, WidgetHost } from './host.ts';
import { Choice, cx, Frame, Message, Row, shake } from './kit.tsx';
import { Practice } from './Practice.tsx';
import { SldPicture } from './SldPicture.tsx';
import { useW } from './strings.ts';
import { Substitution } from './Substitution.tsx';
import { Unification } from './Unification.tsx';

/** The kinds this app brings to life. Any other stays as Typst wrote it: its parts one after another. */
export const KINDS = new Set(['quiz', 'steps', 'tabs', 'recipe', 'compare', 'practice', 'fold-signature', 'fold-explorer', 'fold-tree', 'fold-steps', 'expr-trees', 'bracketing', 'flow', 'open-question', 'eval-path', 'substitution', 'disagreement', 'unification', 'sld-tree', 'remark']);

export function Widget({ host }: { host: WidgetHost }) {
  const a = host.attrs;
  switch (host.kind) {
    case 'quiz':
      return <Quiz parts={host.parts} />;
    case 'steps':
      return <Steps parts={host.parts.filter((p) => p.name === 'step')} />;
    case 'tabs':
      return <Tabs parts={host.parts.filter((p) => p.name === 'tab')} label={a['label']} />;
    case 'recipe':
      return <Recipe parts={host.parts} />;
    case 'compare':
      return <Compare parts={host.parts} config={a['config'] ?? '{}'} />;
    case 'practice':
      return <Practice ids={(a['ids'] ?? '').split(',').filter(Boolean)} parts={host.parts} fallback={host.html} />;
    case 'fold-signature':
      return <FoldSignature decl={a['decl'] ?? ''} fold={a['fold']} given={a['given'] === 'true'} />;
    case 'fold-explorer':
      return <FoldExplorer decl={a['decl'] ?? ''} config={a['config'] ?? '{}'} results={a['results']} />;
    case 'fold-tree':
      return <FoldTree decl={a['decl'] ?? ''} config={a['config'] ?? '{}'} results={a['results']} />;
    case 'fold-steps':
      return <FoldSteps decl={a['decl'] ?? ''} config={a['config'] ?? '{}'} results={a['results']} />;
    case 'expr-trees':
      return <ExprTrees config={a['config'] ?? '{}'} />;
    case 'bracketing':
      return <Bracketing config={a['config'] ?? '{}'} results={a['results']} />;
    case 'flow':
      return <Flow config={a['config'] ?? '{}'} />;
    case 'eval-path':
      return <EvalPath defs={a['defs'] ?? ''} start={a['start'] ?? ''} config={a['config'] ?? '{}'} />;
    case 'substitution':
      return <Substitution config={a['config'] ?? '{}'} />;
    case 'disagreement':
      return <Disagreement config={a['config'] ?? '{}'} />;
    case 'unification':
      return <Unification config={a['config'] ?? '{}'} />;
    case 'sld-tree':
      return <SldPicture source={a['tree'] ?? ''} results={a['results']} />;
    case 'open-question':
      return <OpenQuestion parts={host.parts} />;
    case 'remark':
      return <Remark html={host.html} />;
    default:
      return <Html html={host.html} />;
  }
}

/** Compiled Typst inside a line, such as an answer on a button. */
function Inline({ html }: { html: string }) {
  return <span className="w-inline" dangerouslySetInnerHTML={{ __html: html }} />;
}

// ───────────────────────── quiz ─────────────────────────

/** The marker before an answer: a circle, then a tick or a cross once chosen. */
function Mark() {
  return (
    <svg className="w-qmark" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" />
      <path className="w-qmark-y" d="M5 8.3l2 2 4-4.3" />
      <path className="w-qmark-n" d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" />
    </svg>
  );
}

/** A question with answers to choose from. A wrong answer explains itself under it, and the student tries again. */
function Quiz({ parts }: { parts: Part[] }) {
  const t = useW();
  const question = parts.find((p) => p.name === 'question');
  const choices = parts
    .filter((p) => p.name === 'choice')
    .map((c) => ({ label: c.parts.find((p) => p.name === 'label')?.html ?? '', why: c.parts.find((p) => p.name === 'why')?.html ?? null, correct: c.attrs['correct'] === 'true' }));
  const [wrong, setWrong] = useState<number[]>([]);
  const [last, setLast] = useState<number | null>(null);
  const solved = last !== null && choices[last]?.correct;
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const pick = (i: number) => {
    if (solved) return;
    setLast(i);
    if (!choices[i]!.correct) {
      setWrong((w) => (w.includes(i) ? w : [...w, i]));
      shake(buttons.current[i]);
    }
  };

  return (
    <Frame role="ask" title={t.titles.quiz} className="w-quiz">
      {question ? <Html html={question.html} className="text w-question" /> : null}
      <ul className="w-answers">
        {choices.map((c, i) => (
          <li key={i}>
            <button
              ref={(el) => {
                buttons.current[i] = el;
              }}
              type="button"
              disabled={!!solved}
              onClick={() => pick(i)}
              className={cx('w-answer', solved && c.correct ? 'right' : wrong.includes(i) && 'wrong', solved && !c.correct && 'faded')}
            >
              <Mark />
              <Inline html={c.label} />
            </button>
            {/* The reason, under the answer it belongs to: only for the answer chosen last. */}
            {last === i ? (
              <div aria-live="polite" className={cx('w-feedback w-settle', c.correct ? 'good' : 'bad')}>
                <b>{c.correct ? t.right : t.notQuite}</b> {c.why ? <Inline html={c.why} /> : c.correct ? null : t.tryAgain}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {!solved ? (
        <div>
          <button type="button" className="w-action" onClick={() => setLast(choices.findIndex((c) => c.correct))}>
            <Icon name="eye" size={14} />
            {t.showAnswer}
          </button>
        </div>
      ) : null}
    </Frame>
  );
}

// ───────────────────────── open question ─────────────────────────

/** A question to think about, with no answer to pick: a hint under it, and the answer behind a button if there is one. */
function OpenQuestion({ parts }: { parts: Part[] }) {
  const t = useW();
  const [shown, setShown] = useState(false);
  const question = parts.find((p) => p.name === 'question');
  const hint = parts.find((p) => p.name === 'hint');
  const answer = parts.find((p) => p.name === 'answer');
  return (
    <Frame role="ask" title={t.titles.open} className="w-open-question">
      {question ? <Html html={question.html} className="text w-question" /> : null}
      {hint ? <Html html={hint.html} className="text w-muted" /> : null}
      {answer ? (
        shown ? (
          // The answer grows open from where the button was, so the frame does not jump to its new height.
          <div className="w-grow" aria-live="polite">
            <div>
              <div className="w-answer-shown">
                <Html html={answer.html} className="text" />
              </div>
            </div>
          </div>
        ) : (
          <div>
            <button type="button" className="w-action" onClick={() => setShown(true)}>
              <Icon name="eye" size={14} />
              {t.showAnswer}
            </button>
          </div>
        )
      ) : null}
    </Frame>
  );
}

// ───────────────────────── remark ─────────────────────────

/** A remark beside the text: context, a pointer to read on. */
export function Remark({ html }: { html: string }) {
  const t = useW();
  return (
    <Frame role="note" title={t.titles.remark} className="w-remark">
      <Html html={html} />
    </Frame>
  );
}

// ───────────────────────── steps ─────────────────────────

/** The steps of a derivation, all in view at once: numbered on the widget's line, which runs down beside them. */
function Steps({ parts }: { parts: Part[] }) {
  const t = useW();
  if (!parts.length) return null;
  return (
    <Frame role="derive" title={t.titles.steps}>
      <ol className="w-steps">
        {parts.map((p, i) => (
          <li key={i} className="w-step">
            <span className="w-step-n" aria-hidden="true">
              {i + 1}
            </span>
            {p.attrs['label'] ? (
              <p className="w-step-label">
                <Message text={p.attrs['label']} />
              </p>
            ) : null}
            <Html html={p.html} />
          </li>
        ))}
      </ol>
    </Frame>
  );
}

// ───────────────────────── tabs ─────────────────────────

/** The same thing several ways: one tab at a time. */
function Tabs({ parts, label }: { parts: Part[]; label?: string | undefined }) {
  const t = useW();
  const [at, setAt] = useState(0);
  const id = useId();
  if (!parts.length) return null;
  return (
    <Frame role="views" title={label ? <Message text={label} /> : t.examples}>
      <div role="tablist" className="w-tabs">
        {parts.map((p, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            id={`${id}-t${i}`}
            aria-selected={i === at}
            aria-controls={`${id}-p${i}`}
            tabIndex={i === at ? 0 : -1}
            onClick={() => setAt(i)}
            onKeyDown={(e) => {
              const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!d) return;
              const n = (at + d + parts.length) % parts.length;
              setAt(n);
              (e.currentTarget.parentElement?.children[n] as HTMLElement | undefined)?.focus();
            }}
          >
            <Message text={p.attrs['label'] ?? String(i + 1)} />
          </button>
        ))}
      </div>
      {/* Only the tab shown takes room: the frame is as tall as it, not as the tallest tab. */}
      {parts.map((p, i) => (
        <div key={i} role="tabpanel" id={`${id}-p${i}`} aria-labelledby={`${id}-t${i}`} hidden={i !== at} className="w-settle">
          <Html html={p.html} />
        </div>
      ))}
    </Frame>
  );
}

// ───────────────────────── recipe ─────────────────────────

/** A numbered procedure, each step next to what it gives for the chosen example. */
function Recipe({ parts }: { parts: Part[] }) {
  const t = useW();
  const steps = parts.filter((p) => p.name === 'step');
  const examples = parts.filter((p) => p.name === 'example');
  const [at, setAt] = useState(0);
  const example = examples[at];
  return (
    <Frame role="derive" title={t.titles.recipe}>
      {examples.length > 1 ? (
        <Row label={t.example}>
          <Choice options={examples.map((e, i) => e.attrs['label'] ?? String(i + 1))} at={at} onPick={setAt} code label={t.example} />
        </Row>
      ) : null}
      {/* One grid for all steps, so the code of every step starts in the same place. */}
      <div role="list" className="w-recipe">
        {steps.map((s, i) => (
          <div role="listitem" key={i} className="w-recipe-step">
            <span className="w-recipe-n">{i + 1}</span>
            <div>
              {s.attrs['label'] ? (
                <strong className="w-recipe-label">
                  <Message text={s.attrs['label']} />
                </strong>
              ) : null}
              <Html html={s.html} />
            </div>
            {example?.parts[i] ? (
              <div key={at} className="w-settle w-recipe-code">
                <Html html={example.parts[i]!.html} />
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </Frame>
  );
}
