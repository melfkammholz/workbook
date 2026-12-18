import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Code, Exercise } from '../../../src/types.ts';
import { Editor } from '../Editor.tsx';
import type { OnOutput, ReplLoad, ReplResult, RuntimeState, TestRun } from '../haskell.ts';
import { Icon } from '../icons.tsx';
import { useT } from '../i18n.ts';
import { RUNTIMES, useRuntimeState, type LanguageRuntime, type RunLanguage } from '../runtimes.ts';
import { useItem } from '../store.ts';
import { Html } from '../ui.tsx';
import { EqPanel } from './EqPanel.tsx';
import { SldPanel } from './SldPanel.tsx';
import { Remark } from '../widgets/Widget.tsx';
import { Splitter } from '../Splitter.tsx';

export function ExerciseBody({ ex, title }: { ex: Exercise; title: ReactNode }) {
  const t = useT();
  return (
    <div className="split">
      <section className="sheet pane pane-task" aria-label={t.task}>
        {title}
        <Html html={ex.text.html} />
        {ex.text.remarks.length > 0 && (
          <aside className="remarks" aria-label={t.remarks}>
            {ex.text.remarks.map((r, i) => (
              <Remark key={i} html={r} />
            ))}
          </aside>
        )}
        <Hints hints={ex.text.hints} />
      </section>
      <Splitter name="task-split" axis="row" label={t.resize} min={0.25} max={0.7} />
      <div className="sheet pane pane-work">
        {!ex.code ? <WrittenAnswer id={ex.id} samples={ex.text.samples} /> : ex.code.language === 'sld' ? <SldPanel ex={ex} code={ex.code} /> : ex.code.language === 'eq' ? <EqPanel ex={ex} code={ex.code} /> : <CodePanel ex={ex} code={ex.code as RunCode} />}
      </div>
    </div>
  );
}

// Hints and the suggested solution start closed on every visit: whether a student opened them is not kept.
function Hints({ hints }: { hints: string[] }) {
  const t = useT();
  const [open, setOpen] = useState(0);
  if (!hints.length) return null;
  return (
    <section className="hints">
      {hints.slice(0, open).map((h, i) => (
        <div key={i} className="hint">
          <div className="hint-label">{t.hint(i + 1, hints.length)}</div>
          <Html html={h} />
        </div>
      ))}
      {open < hints.length && (
        <button type="button" className="quiet" onClick={() => setOpen((n) => Math.min(n + 1, hints.length))}>
          {t.showHint(open + 1)}
        </button>
      )}
    </section>
  );
}

/** The button that shows and hides an exercise's suggested solution, the same in every kind of work pane. */
export function SolutionToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <button type="button" className={`tool${shown ? ' on' : ''}`} aria-pressed={shown} onClick={onToggle} title={shown ? t.hideSolution : t.showSolution}>
      <Icon name={shown ? 'eyeOff' : 'eye'} />
      <span>{shown ? t.hideSolution : t.showSolution}</span>
    </button>
  );
}

/** The written part of a suggested solution (the task's `#sample`s), above its code if it has any. */
export function SolutionText({ samples }: { samples: string[] }) {
  if (!samples.length) return null;
  return (
    <div className="solution-text">
      {samples.map((s, i) => (
        <Html key={i} html={s} />
      ))}
    </div>
  );
}

/** A suggested solution with code: the written part, if any, above the code, with a handle between them to share the room. */
export function SolutionParts({ samples, code }: { samples: string[]; code: ReactNode }) {
  const t = useT();
  if (!samples.length) return code;
  return (
    <div className="solution-parts">
      <SolutionText samples={samples} />
      <Splitter name="solution-split" axis="column" label={t.resize} min={0.1} max={0.9} />
      {code}
    </div>
  );
}

/** A written answer, laid out like the code: a head, the page to write on, and a footer. */
function WrittenAnswer({ id, samples }: { id: string; samples: string[] }) {
  const t = useT();
  const [state, update] = useItem(id);
  const [showSolution, setShowSolution] = useState(false);
  return (
    <section className="answer" aria-label={t.yourAnswer}>
      <div className="work-head">
        <label className="work-name" htmlFor={`answer-${id}`}>
          <Icon name="pencil" />
          {t.yourAnswer}
        </label>
        <div className="code-actions">
          {state.answer && (
            <button type="button" className="tool" onClick={() => confirm(t.startOverAnswerConfirm) && update(() => ({ answer: '' }))} title={t.startOver}>
              <Icon name="restart" />
              <span>{t.startOver}</span>
            </button>
          )}
          {samples.length > 0 && <SolutionToggle shown={showSolution} onToggle={() => setShowSolution((v) => !v)} />}
        </div>
      </div>
      {showSolution ? (
        <div className="solution">
          <div className="solution-note">{t.solution}</div>
          <SolutionText samples={samples} />
        </div>
      ) : (
        <textarea
          id={`answer-${id}`}
          className="write"
          value={state.answer}
          onChange={(e) => update(() => ({ answer: e.target.value }))}
        />
      )}
      <div className="run-bar foot">
        <Saved />
        <span className="gap" />
        {state.status === 'done' ? (
          <span className="foot-done">
            <Icon name="check" />
            {t.markedDone}
          </span>
        ) : (
          <button type="button" className="primary run" disabled={!state.answer.trim()} onClick={() => update(() => ({ status: 'done' }))}>
            <Icon name="check" />
            <span>{t.markDone}</span>
          </button>
        )}
      </div>
    </section>
  );
}

export function Saved() {
  const t = useT();
  return (
    <span className="saved" title={t.saved}>
      {t.savedShort}
    </span>
  );
}

/** Code in a language that runs: Haskell or Prolog. */
type RunCode = Code & { language: RunLanguage };

function CodePanel({ ex, code }: { ex: Exercise; code: RunCode }) {
  const t = useT();
  const rt = RUNTIMES[code.language];
  const { runTests, loadRepl, replExec } = rt;
  // The student's code: saved with the exercise, or once for a shared group, whose exercises all work in it.
  const [state, update] = useItem(code.group ? `group:${code.group.id}` : ex.id);
  const paths = code.files.length ? code.files.map((f) => f.path) : [rt.scratchFile];
  const main = paths[0]!;
  const [tab, setTab] = useState(main);
  const [showSolution, setShowSolution] = useState(false);
  const [run, setRun] = useState<TestRun | null>(null);
  const [testing, setTesting] = useState(false);
  const stopTests = useRef<AbortController | null>(null);
  const [dock, setDock] = useState<'repl' | 'tests'>('repl');
  const [lines, setLines] = useState<ReplLine[]>([]);
  // Haskell starts by itself once it has been started in this browser before; else when the student starts working.
  const [wanted, setWanted] = useState(rt.startedBefore);
  const [load, setLoad] = useState<{ pending: boolean; result: ReplLoad | null }>({ pending: false, result: null });
  const replInput = useRef<HTMLInputElement>(null);
  const runtime = useRuntimeState(code.language);

  const starter = (p: string) => code.files.find((f) => f.path === p)?.starter ?? '';
  const files = Object.fromEntries(paths.map((p) => [p, state.files[p] ?? starter(p)]));
  const filesKey = JSON.stringify(files);
  const latest = useRef(files);
  latest.current = files;
  const file = code.files.find((f) => f.path === tab);
  // Support files (given modules the student's code imports) are shown read-only, after the student's files.
  const given = code.support.find((f) => f.path === tab);
  const samples = ex.text.samples;
  const hasSolution = samples.length > 0 || code.files.some((f) => f.solution !== null);

  // The REPL always has the code as it is now: loaded again a moment after each change, and after the tests.
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const timer = setTimeout(
      () => {
        setLoad((l) => ({ ...l, pending: true }));
        loadRepl(code, latest.current, main).then(
          (result) => live && setLoad({ pending: false, result }),
          (e) => live && setLoad({ pending: false, result: { ok: false, messages: String((e as Error).message ?? e) } }),
        );
      },
      load.result ? 700 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, filesKey, run, code, main]);

  const doTests = async () => {
    if (!code.check || testing) return;
    setWanted(true);
    setTesting(true);
    setDock('tests');
    const stop = (stopTests.current = new AbortController());
    try {
      setRun(await runTests(code, files, stop.signal));
    } catch (e) {
      setRun({ compiled: true, diagnostics: '', results: [], stdout: '', problem: String((e as Error).message ?? e), timedOut: false });
    } finally {
      stopTests.current = null;
      setTesting(false);
    }
  };
  // Leaving the page stops a run nobody waits for any more.
  useEffect(() => () => stopTests.current?.abort(), []);
  const toRepl = () => {
    setWanted(true);
    setDock('repl');
    requestAnimationFrame(() => replInput.current?.focus());
  };
  const startOver = () => {
    const others = (code.group?.exercises.length ?? 1) - 1;
    if (confirm(others > 0 ? t.startOverGroupConfirm(others) : t.startOverConfirm)) update(() => ({ files: {} }));
  };
  const passed = run?.results.filter((r) => r.status === 'pass').length ?? 0;
  // The written part of the solution is shown with every file's code, and alone where a file has none.
  const solutionShown = showSolution && (file?.solution != null || samples.length > 0);

  return (
    <section className="code-panel" aria-label={t.code} onFocus={() => setWanted(true)}>
      <div className="code-head work-head">
        {code.files.length ? (
          <div className="tabs" role="tablist">
            {paths.map((p) => (
              <button key={p} role="tab" aria-selected={p === tab} className={p === tab ? 'active' : ''} onClick={() => setTab(p)}>
                {p}
              </button>
            ))}
            {code.support.map(({ path: p }) => (
              <button key={p} role="tab" aria-selected={p === tab} className={`given${p === tab ? ' active' : ''}`} onClick={() => setTab(p)} title={t.readOnlyFile}>
                <Icon name="lock" />
                {p}
              </button>
            ))}
          </div>
        ) : (
          <span className="work-name">
            <Icon name="file" />
            {rt.scratchFile}
          </span>
        )}
        <div className="code-actions">
          {code.files.length > 0 && (
            <button type="button" className="tool" onClick={startOver} title={t.startOver}>
              <Icon name="restart" />
              <span>{t.startOver}</span>
            </button>
          )}
          {hasSolution && <SolutionToggle shown={showSolution} onToggle={() => setShowSolution((v) => !v)} />}
        </div>
      </div>
      {given ? (
        <Editor key={`given:${tab}`} label={`${tab} (${t.readOnlyFile})`} value={given.text} readOnly language={code.language} />
      ) : solutionShown ? (
        <div className="solution">
          <div className="solution-note">{(code.group?.exercises.indexOf(ex.id) ?? 0) > 0 && file?.solution != null ? t.solutionWithEarlier : t.solution}</div>
          {file?.solution != null ? (
            <SolutionParts
              samples={samples}
              code={<Editor key={`solution:${tab}`} label={`${t.solution}: ${tab}`} value={file.solution} readOnly language={code.language} />}
            />
          ) : (
            <SolutionText samples={samples} />
          )}
        </div>
      ) : (
        <Editor
          key={tab}
          label={tab}
          language={code.language}
          value={files[tab] ?? ''}
          onChange={(text) => update((s) => ({ files: { ...s.files, [tab]: text } }))}
          onRun={code.check ? doTests : toRepl}
        />
      )}
      <Splitter name="work-split" axis="column" label={t.resize} />
      <div className="dock">
        <div className="dock-tabs" role="tablist">
          <button role="tab" aria-selected={dock === 'repl'} className={dock === 'repl' ? 'active' : ''} onClick={toRepl}>
            {t.repl}
            <span className={`load-dot${load.pending ? ' pending' : load.result ? (load.result.ok ? ' ok' : ' bad') : ''}`} aria-hidden="true" />
          </button>
          {code.check && (
            <button role="tab" aria-selected={dock === 'tests'} className={dock === 'tests' ? 'active' : ''} onClick={() => setDock('tests')}>
              {t.tests}
              {run && run.results.length > 0 && <span className={`count ${passed === run.results.length ? 'good' : 'bad'}`}>{`${passed}/${run.results.length}`}</span>}
              {run && !run.compiled && <span className="count bad">✗</span>}
            </button>
          )}
        </div>
        <div className="dock-body">
          {dock === 'tests' && code.check ? (
            run ? <TestReport run={run} stale={testing} prolog={code.language === 'prolog'} /> : <p className="dock-empty">{testing ? t.running : t.noRun}</p>
          ) : (
            <Repl
              rt={rt}
              lines={lines}
              setLines={setLines}
              load={load}
              started={wanted}
              inputRef={replInput}
              onStart={() => setWanted(true)}
              exec={(stmt, signal, onOutput, onInput) =>
                replExec(code, latest.current, main, stmt, signal, onOutput, onInput).then((r) => {
                  setLoad({ pending: false, result: r.load });
                  return r;
                })
              }
            />
          )}
        </div>
      </div>
      <div className="run-bar foot">
        <Saved />
        {testing ? (
          <span className="runtime-note">{t.running}</span>
        ) : (
          <span className="foot-note">
            <kbd className="shortcut">Ctrl</kbd> <kbd className="shortcut">Enter</kbd> {code.check ? t.runsTests : t.goesToRepl}
          </span>
        )}
        <RuntimeNote state={runtime} rt={rt} />
        <span className="gap" />
        {code.check &&
          (testing ? (
            <button type="button" className="run stop" onClick={() => stopTests.current?.abort()}>
              <Icon name="stop" />
              <span>{t.stop}</span>
            </button>
          ) : (
            <button type="button" className="primary run" onClick={doTests}>
              <Icon name="play" />
              <span>{t.runTests}</span>
            </button>
          ))}
      </div>
    </section>
  );
}

function RuntimeNote({ state, rt }: { state: RuntimeState; rt: LanguageRuntime }) {
  const t = useT();
  if (state.state === 'booting') return <span className="runtime-note">{rt.startedBefore() ? t.booting(rt.name) : t.bootingFirst}</span>;
  if (state.state === 'restarting') return <span className="runtime-note">{t.booting(rt.name)}</span>;
  if (state.state === 'failed')
    return (
      <span className="runtime-note bad">
        {t.bootFailed(rt.name)}: {state.error}
      </span>
    );
  return null;
}

function TestReport({ run, stale, prolog }: { run: TestRun; stale: boolean; prolog: boolean }) {
  const t = useT();
  const passed = run.results.filter((r) => r.status === 'pass').length;
  // Most often every failing test says the same ("not implemented yet"): say it once.
  const failing = run.results.filter((r) => r.status !== 'pass');
  const shared = failing.length > 1 && failing.every((r) => r.message === failing[0]!.message) ? failing[0]!.message : null;
  return (
    <div className={`test-report${stale ? ' stale' : ''}`} role="status" aria-busy={stale}>
      {!run.compiled && <div className="report-head bad">{prolog ? t.notCompiledProlog : t.notCompiled}</div>}
      {run.testsBroken && <div className="report-head bad">{prolog ? t.testsBrokenProlog : t.testsBroken}</div>}
      {run.compiled && run.results.length > 0 && (
        <div className={`report-head ${passed === run.results.length ? 'good' : 'bad'}`}>{t.testsPassed(passed, run.results.length)}</div>
      )}
      {shared && <p className="report-note">{shared}</p>}
      {run.timedOut && <div className="report-head bad">{t.timedOut}</div>}
      {run.stopped && <div className="report-head">{t.testsStopped}</div>}
      {run.diagnostics && <pre className="ghc-output">{run.diagnostics.trim()}</pre>}
      {run.problem && <pre className="ghc-output">{run.problem}</pre>}
      {run.results.length > 0 && (
        <ul className="results">
          {run.results.map((r, i) => (
            <li key={i} className={`result result-${r.status}`}>
              <span className="result-mark" aria-label={r.status}>
                {r.status === 'pass' ? '✓' : r.status === 'timeout' ? '⏱' : '✗'}
              </span>
              <span className="result-name">{r.name}</span>
              {r.message && r.message !== shared && <pre className="result-message">{r.message}</pre>}
            </li>
          ))}
        </ul>
      )}
      {run.stdout && <pre className="ghc-output">{run.stdout}</pre>}
    </div>
  );
}

interface ReplLine {
  /** in: a statement typed at the prompt; stdin: a line typed for the running statement. */
  kind: 'in' | 'stdin' | 'out' | 'err' | 'note';
  text: string;
}

/** How many lines of one evaluation's output the REPL keeps: the last ones. */
const KEEP_LINES = 2000;

/** The output of one evaluation as it comes, in order, stdout and stderr apart; only the last KEEP_LINES lines. */
class OutputTail {
  chunks: { kind: 'out' | 'err' | 'stdin'; lines: string[] }[] = [];
  count = 0;
  dropped = 0;
  push(kind: 'out' | 'err' | 'stdin', text: string) {
    const last = this.chunks.at(-1);
    if (last?.kind === kind) last.lines.push(text);
    else this.chunks.push({ kind, lines: [text] });
    // Trimmed in batches: an endless loop prints many thousands of lines a second.
    if (++this.count > 2 * KEEP_LINES) this.trim();
  }
  trim() {
    let over = this.count - KEEP_LINES;
    if (over <= 0) return;
    this.dropped += over;
    this.count = KEEP_LINES;
    while (over > 0) {
      const first = this.chunks[0]!;
      if (first.lines.length <= over) {
        over -= first.lines.length;
        this.chunks.shift();
      } else {
        first.lines.splice(0, over);
        over = 0;
      }
    }
  }
  lines(omitted: (n: number) => string): ReplLine[] {
    this.trim();
    return [
      ...(this.dropped ? [{ kind: 'note' as const, text: omitted(this.dropped) }] : []),
      // An empty line typed for the program is input too (it ends a list of names, say).
      ...this.chunks.map((c) => ({ kind: c.kind, text: c.kind === 'stdin' ? c.lines.join('\n') : c.lines.join('\n').trimEnd() })).filter((l) => l.kind === 'stdin' || l.text.trim()),
    ];
  }
}

function Repl({
  rt,
  lines,
  setLines,
  load,
  started,
  inputRef,
  onStart,
  exec,
}: {
  rt: LanguageRuntime;
  lines: ReplLine[];
  setLines: (f: (l: ReplLine[]) => ReplLine[]) => void;
  load: { pending: boolean; result: ReplLoad | null };
  started: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onStart: () => void;
  exec: (stmt: string, signal: AbortSignal, onOutput: OnOutput, onInput: () => void) => Promise<ReplResult>;
}) {
  const t = useT();
  const notLoaded = rt.prompt === '?-' ? t.replNotLoadedProlog : t.replNotLoaded;
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  // What the evaluation in progress has printed so far, redrawn at most once a frame.
  const [live, setLive] = useState<ReplLine[]>([]);
  // The evaluation in progress: its output so far, and how to redraw it.
  const running = useRef<{ tail: OutputTail; redraw: () => void } | null>(null);
  // It waits for a line of stdin.
  const [waiting, setWaiting] = useState(false);
  const canType = !!rt.input;
  const stopRef = useRef<AbortController | null>(null);
  const stop = () => stopRef.current?.abort();
  useEffect(() => () => stopRef.current?.abort(), []);
  const [history, setHistory] = useState<string[]>([]);
  const [pos, setPos] = useState(-1);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    log.current?.scrollTo(0, log.current.scrollHeight);
  }, [lines, load, live]);

  /** A line for the running statement's stdin, shown in the log as typed; null ends its input (Ctrl+D). */
  const send = (text: string | null) => {
    const r = running.current;
    if (!r || !rt.input) return;
    if (text !== null) {
      r.tail.push('stdin', text);
      r.redraw();
    }
    rt.input(text);
    setWaiting(false);
    setInput('');
  };

  const submit = async () => {
    if (busy) {
      if (canType) send(input);
      return;
    }
    const stmt = input.trim();
    if (!stmt) return;
    setInput('');
    setHistory((h) => [stmt, ...h.filter((x) => x !== stmt)].slice(0, 50));
    setPos(-1);
    setLines((l) => [...l, { kind: 'in', text: stmt }]);
    setBusy(true);
    const ctl = (stopRef.current = new AbortController());
    const tail = new OutputTail();
    let frame = 0;
    const redraw = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        setLive(tail.lines(t.linesOmitted));
      });
    };
    running.current = { tail, redraw };
    const onOutput: OnOutput = (stream, text) => {
      tail.push(stream === 'stdout' ? 'out' : 'err', text);
      redraw();
    };
    const r = await exec(stmt, ctl.signal, onOutput, () => setWaiting(true)).catch(
      (e): ReplResult => ({ load: { ok: true, messages: '' }, out: '', err: '', error: String(e), timedOut: false, stopped: false }),
    );
    cancelAnimationFrame(frame);
    // Nothing came as it was printed (it was not run, say): take the output from the result.
    if (!tail.count) {
      for (const l of r.out ? r.out.split('\n') : []) tail.push('out', l);
      for (const l of r.err ? r.err.split('\n') : []) tail.push('err', l);
    }
    stopRef.current = null;
    running.current = null;
    setBusy(false);
    setWaiting(false);
    setLive([]);
    setInput('');
    requestAnimationFrame(() => inputRef.current?.focus());
    setLines((l) => [
      ...l,
      ...(!r.load.ok ? [{ kind: 'err' as const, text: notLoaded }] : []),
      ...tail.lines(t.linesOmitted),
      ...(r.error.trim() ? [{ kind: 'err' as const, text: r.error.trim() }] : []),
      ...(r.timedOut ? [{ kind: 'err' as const, text: t.timedOut }] : []),
      ...(r.stopped ? [{ kind: 'err' as const, text: t.interrupted }] : []),
    ]);
  };

  const status = !started ? (
    <p className="repl-status">{t.replStarts}</p>
  ) : !load.result ? (
    <p className="repl-status">{t.replLoading}</p>
  ) : load.result.ok ? (
    <>
      {!lines.length && <p className="repl-status">{rt.prompt === '?-' ? t.replLoadedProlog : t.replLoaded}</p>}
      {load.result.messages && <pre className="ghc-output">{load.result.messages}</pre>}
    </>
  ) : (
    <>
      <p className="repl-status bad">{notLoaded}</p>
      <pre className="ghc-output">{load.result.messages}</pre>
    </>
  );

  return (
    <div className="repl" onClick={onStart}>
      <div className="repl-log" ref={log} aria-live="polite">
        {lines.map((l, i) => (
          <pre key={i} className={`repl-${l.kind}`}>
            {l.kind === 'in' ? `${rt.prompt} ${l.text}` : l.text}
          </pre>
        ))}
        {live.map((l, i) => (
          <pre key={`live${i}`} className={`repl-${l.kind}`}>
            {l.text}
          </pre>
        ))}
        {status}
      </div>
      <form
        className="repl-input"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <span aria-hidden="true" className={busy ? 'hidden-prompt' : undefined}>
          {rt.prompt}
        </span>
        <input
          ref={inputRef}
          value={input}
          readOnly={busy && !canType}
          aria-busy={busy && !waiting}
          aria-label={busy && canType ? t.replStdin : t.repl}
          data-state={waiting ? 'waiting' : busy ? 'busy' : 'ready'}
          title={waiting ? t.replWaiting : busy ? t.replBusy : undefined}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            // Ctrl+C interrupts, as in GHCi; with text selected it copies.
            if (busy && e.key === 'c' && (e.ctrlKey || e.metaKey) && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
              stop();
              e.preventDefault();
            } else if (busy && canType && e.key === 'd' && e.ctrlKey) {
              // Ctrl+D ends the input, as in a terminal; what is typed goes first.
              if (input) send(input);
              send(null);
              e.preventDefault();
            } else if (busy) {
              return;
            } else if (e.key === 'ArrowUp' && history.length) {
              const p = Math.min(pos + 1, history.length - 1);
              setPos(p);
              setInput(history[p]!);
              e.preventDefault();
            } else if (e.key === 'ArrowDown') {
              const p = pos - 1;
              setPos(Math.max(p, -1));
              setInput(p < 0 ? '' : history[p]!);
              e.preventDefault();
            }
          }}
        />
        {busy && (
          <button type="button" className="tool repl-stop" onClick={stop} title={`${t.stop} (Ctrl+C)`}>
            <Icon name="stop" />
            <span>{t.stop}</span>
          </button>
        )}
      </form>
    </div>
  );
}
