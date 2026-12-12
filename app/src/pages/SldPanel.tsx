// An SLD tree to draw as text, in sldcheck's notation, checked against the exercise's program (see sld/checker.ts).
// Laid out like the code panel: the files on top, the editor, the dock below it, and the footer. The dock shows the
// tree as it is written, drawn as the student types, and the check: every problem sldcheck finds, marked in the
// editor and in the picture. While the student writes, only syntax errors are shown; the missing branches of a tree
// that is half drawn would give away what the exercise asks.
import { useEffect, useMemo, useState } from 'react';
import type { Code, Exercise } from '../../../src/types.ts';
import { Splitter } from '../Splitter.tsx';
import { Editor, type EditorMark } from '../Editor.tsx';
import { Icon } from '../icons.tsx';
import { useT } from '../i18n.ts';
import { sldcheck } from '../sld/checker.ts';
import type { SldTree } from '../sld/layout.ts';
import { isBlank, type Finding, type InputProblem } from '../sld/parse.ts';
import { SldTreeView } from '../sld/SldTreeView.tsx';
import { useItem } from '../store.ts';
import { Saved } from './ExercisePage.tsx';

/** The tree as it is written: the last one that could be read, and why the text now cannot be, if it cannot. */
interface Preview {
  tree: SldTree | null;
  /** The text now cannot be read: `tree` is from before. */
  stale: boolean;
  problem: InputProblem | null;
  failure: string | null;
}

type Check = { status: 'idle' } | { status: 'running' } | { status: 'done'; findings: Finding[]; text: string } | { status: 'failed'; message: string; text: string };

const EMPTY: Preview = { tree: null, stale: false, problem: null, failure: null };
const ORDER = { error: 0, warning: 1, info: 2 } as const;

const asFinding = (p: InputProblem): Finding => ({ in: p.in, severity: 'error', code: p.in === 'tree' ? 'S001' : 'S002', line: p.line, column: p.column, message: p.message, ...(p.endLine !== undefined && p.endColumn !== undefined ? { endLine: p.endLine, endColumn: p.endColumn } : {}) });
const asMark = (f: Finding): EditorMark => ({ line: f.line, column: f.column, severity: f.severity, message: `${f.code} ${f.message}`, ...(f.endLine !== undefined && f.endColumn !== undefined ? { endLine: f.endLine, endColumn: f.endColumn } : {}) });

export function SldPanel({ ex, code }: { ex: Exercise; code: Code }) {
  const t = useT();
  const [state, update] = useItem(ex.id);
  const file = code.files[0]!;
  const program = code.support[0]!;
  const [tab, setTab] = useState(file.path);
  const [showSolution, setShowSolution] = useState(false);
  const [dock, setDock] = useState<'tree' | 'check'>('tree');
  const [check, setCheck] = useState<Check>({ status: 'idle' });
  const [cursorLine, setCursorLine] = useState(1);
  const [hoverLine, setHoverLine] = useState<number | null>(null);
  const [goTo, setGoTo] = useState<{ line: number; column?: number; seq: number } | null>(null);

  const text = state.files[file.path] ?? file.starter;
  const solutionShown = showSolution && file.solution !== null;
  // The picture is of what the editor shows: the student's tree, or the solution.
  const shown = solutionShown ? file.solution! : text;
  const preview = usePreview(program.text, shown);

  const doCheck = async () => {
    if (check.status === 'running') return;
    setDock('check');
    setCheck({ status: 'running' });
    const o = await sldcheck().run('check', text, program.text);
    switch (o.kind) {
      case 'superseded':
        return;
      case 'findings':
        return setCheck({ status: 'done', findings: o.findings, text });
      case 'syntax':
      case 'program':
        return setCheck({ status: 'done', findings: [asFinding(o.problem)], text });
      case 'tree':
        return setCheck({ status: 'failed', message: 'sldcheck printed a tree where findings were expected.', text });
      case 'failed':
        return setCheck({ status: 'failed', message: o.message, text });
    }
  };
  const outdated = (check.status === 'done' || check.status === 'failed') && check.text !== text;
  const findings = check.status === 'done' ? check.findings : null;

  // In the editor: what the check found, or else the syntax error of the text as it is now.
  const marks = useMemo<EditorMark[]>(() => {
    if (solutionShown) return [];
    const where = tab === file.path ? 'tree' : 'program';
    const syntax = preview.problem && preview.problem.in === where ? [asFinding(preview.problem)] : [];
    const found = findings && !outdated ? findings.filter((f) => f.in === where) : [];
    return [...syntax, ...found.filter((f) => !(syntax.length && (f.code === 'S001' || f.code === 'S002')))].map(asMark);
  }, [findings, outdated, preview.problem, tab, file.path, solutionShown]);
  const problems = useMemo(() => (findings && !outdated && !solutionShown ? findings.filter((f) => f.in === 'tree').map((f) => ({ line: f.line, severity: f.severity })) : []), [findings, outdated, solutionShown]);

  const select = (where: 'tree' | 'program', line: number, column?: number) => {
    setTab(where === 'tree' ? file.path : program.path);
    setGoTo({ line, ...(column !== undefined ? { column } : {}), seq: Date.now() });
  };
  const startOver = () => {
    if (confirm(t.startOverConfirm)) update(() => ({ files: {} }));
  };
  const errors = findings?.filter((f) => f.severity === 'error').length ?? 0;

  return (
    <section className="code-panel sld-panel" aria-label={t.code}>
      <div className="code-head work-head">
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === file.path} className={tab === file.path ? 'active' : ''} onClick={() => setTab(file.path)}>
            {file.path}
          </button>
          <button role="tab" aria-selected={tab === program.path} className={`given${tab === program.path ? ' active' : ''}`} onClick={() => setTab(program.path)} title={t.readOnlyFile}>
            <Icon name="lock" />
            {program.path}
          </button>
        </div>
        <div className="code-actions">
          <button type="button" className="tool" onClick={startOver} title={t.startOver}>
            <Icon name="restart" />
            <span>{t.startOver}</span>
          </button>
          {file.solution !== null && (
            <button type="button" className={`tool${showSolution ? ' on' : ''}`} aria-pressed={showSolution} onClick={() => setShowSolution((v) => !v)} title={showSolution ? t.hideSolution : t.showSolution}>
              <Icon name={showSolution ? 'eyeOff' : 'eye'} />
              <span>{showSolution ? t.hideSolution : t.showSolution}</span>
            </button>
          )}
        </div>
      </div>
      {tab === program.path ? (
        <Editor key="program" label={`${program.path} (${t.readOnlyFile})`} value={program.text} readOnly language="prolog" marks={marks} goTo={goTo} />
      ) : solutionShown ? (
        <div className="solution">
          <div className="solution-note">{t.solution}</div>
          <Editor key="solution" label={`${t.solution}: ${file.path}`} value={file.solution!} readOnly language="sld" hoverLine={hoverLine} goTo={goTo} onCursorLine={setCursorLine} />
        </div>
      ) : (
        <Editor
          key="tree"
          label={file.path}
          language="sld"
          value={text}
          onChange={(v) => update((s) => ({ files: { ...s.files, [file.path]: v } }))}
          onRun={doCheck}
          marks={marks}
          hoverLine={hoverLine}
          goTo={goTo}
          onCursorLine={setCursorLine}
        />
      )}
      <Splitter name="sld-split" axis="column" label={t.resize} />
      <div className="dock dock-sld">
        <div className="dock-tabs" role="tablist">
          <button role="tab" aria-selected={dock === 'tree'} className={dock === 'tree' ? 'active' : ''} onClick={() => setDock('tree')}>
            {t.sldTree}
            {preview.problem && <span className="count bad">!</span>}
          </button>
          <button role="tab" aria-selected={dock === 'check'} className={dock === 'check' ? 'active' : ''} onClick={() => setDock('check')}>
            {t.sldCheck}
            {findings && !outdated && <span className={`count ${errors ? 'bad' : 'good'}`}>{errors ? errors : '✓'}</span>}
          </button>
        </div>
        <div className="dock-body">
          {dock === 'tree' ? (
            <>
              {(preview.problem || preview.failure) && (
                <div className="sld-problem" role="status">
                  {preview.problem ? (
                    <button type="button" className="quiet" onClick={() => select(preview.problem!.in, preview.problem!.line, preview.problem!.column)}>
                      {t.sldSyntax(preview.problem.in, preview.problem.line, preview.problem.column)}
                    </button>
                  ) : (
                    t.sldFailed
                  )}
                  <pre>{preview.problem?.message ?? preview.failure}</pre>
                </div>
              )}
              <SldTreeView
                tree={preview.tree}
                stale={preview.stale}
                problems={problems}
                cursorLine={cursorLine}
                source={shown}
                onSelectLine={(line) => select('tree', line)}
                onHoverLine={setHoverLine}
              />
            </>
          ) : (
            <Findings check={check} outdated={outdated} onSelect={(f) => select(f.in, f.line, f.column)} />
          )}
        </div>
      </div>
      <div className="run-bar foot">
        <Saved />
        {check.status === 'running' ? (
          <span className="runtime-note">{t.sldChecking}</span>
        ) : (
          <span className="foot-note">
            <kbd className="shortcut">Ctrl</kbd> <kbd className="shortcut">Enter</kbd> {t.sldRuns}
          </span>
        )}
        <span className="gap" />
        <button type="button" className="primary run" onClick={doCheck} disabled={check.status === 'running'}>
          <Icon name="play" />
          <span>{t.sldRun}</span>
        </button>
      </div>
    </section>
  );
}

/** The tree read again a moment after each change (`--tree`). While the text cannot be read, the last tree that could stays, marked stale. */
function usePreview(program: string, tree: string): Preview {
  const [state, setState] = useState<Preview>(EMPTY);
  const [first, setFirst] = useState(true);
  useEffect(() => {
    if (isBlank(tree)) {
      setState(EMPTY);
      return;
    }
    let live = true;
    const timer = setTimeout(
      () => {
        setFirst(false);
        void sldcheck()
          .run('tree', tree, program)
          .then((o) => {
            if (!live) return;
            switch (o.kind) {
              case 'superseded':
                return;
              case 'tree':
                return setState({ tree: o.tree, stale: false, problem: null, failure: null });
              case 'syntax':
                return setState((s) => ({ ...s, stale: s.tree !== null, problem: o.problem, failure: null }));
              case 'program':
                return setState((s) => ({ ...s, stale: false, problem: o.problem, failure: null }));
              case 'failed':
                return setState((s) => ({ ...s, failure: o.message }));
              case 'findings':
                return setState((s) => ({ ...s, failure: 'sldcheck printed findings where a tree was expected.' }));
            }
          });
      },
      // The first reading needs no wait: it is what the page opens with.
      first ? 0 : 150,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program, tree]);
  return state;
}

/** What the last check found, a line each, the program's first; a click goes to where it is. */
function Findings({ check, outdated, onSelect }: { check: Check; outdated: boolean; onSelect: (f: Finding) => void }) {
  const t = useT();
  if (check.status === 'idle') return <p className="dock-empty">{t.sldNoCheck}</p>;
  if (check.status === 'running') return <p className="dock-empty">{t.sldChecking}</p>;
  if (check.status === 'failed')
    return (
      <div className="test-report" role="status">
        <div className="report-head bad">{t.sldFailed}</div>
        <pre className="ghc-output">{check.message}</pre>
      </div>
    );
  const list = [...check.findings].sort((a, b) => (a.in === b.in ? 0 : a.in === 'program' ? -1 : 1) || ORDER[a.severity] - ORDER[b.severity] || a.line - b.line || a.column - b.column);
  const errors = list.filter((f) => f.severity === 'error').length;
  const warnings = list.filter((f) => f.severity === 'warning').length;
  return (
    <div className={`test-report sld-findings${outdated ? ' stale' : ''}`} role="status">
      <div className={`report-head ${errors ? 'bad' : 'good'}`}>{errors ? t.sldSummary(errors, warnings) : t.sldCorrect}</div>
      {!errors && warnings > 0 && <p className="report-note">{t.sldSummary(0, warnings)}</p>}
      {outdated && <p className="report-note">{t.sldOutdated}</p>}
      {list.length > 0 && (
        <>
          <ul className="results">
            {list.map((f, i) => (
              <li key={i} className={`sld-finding sld-${f.severity}`}>
                <button type="button" onClick={() => onSelect(f)}>
                  <span className="sld-sev" aria-label={f.severity}>
                    {f.severity === 'error' ? '✗' : f.severity === 'warning' ? '!' : 'i'}
                  </span>
                  <span className="sld-where">
                    {f.in === 'tree' ? t.sldInTree : t.sldInProgram} {f.line}:{f.column}
                  </span>
                  <span className="sld-code">{f.code}</span>
                  <span className="sld-text">{f.message}</span>
                </button>
              </li>
            ))}
          </ul>
          {t.sldEnglish && <p className="report-note sld-english">{t.sldEnglish}</p>}
        </>
      )}
    </div>
  );
}
