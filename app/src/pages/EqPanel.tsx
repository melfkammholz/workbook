// An equational proof to write, checked by eqcheck against the exercise's theory (see eq/checker.ts). Laid out like the
// code panel: the files on top (the theory read-only), the editor, the dock with the check, and the footer.
import { useMemo, useState } from 'react';
import type { EqFinding, EqReport } from '../../../src/eqReport.ts';
import type { Code, Exercise } from '../../../src/types.ts';
import { Editor, type EditorMark } from '../Editor.tsx';
import { eqcheck } from '../eq/checker.ts';
import { Icon } from '../icons.tsx';
import { useT } from '../i18n.ts';
import { Splitter } from '../Splitter.tsx';
import { useItem } from '../store.ts';
import { Saved, SolutionParts, SolutionToggle } from './ExercisePage.tsx';

type Check = { status: 'idle' } | { status: 'running' } | { status: 'done'; report: EqReport; text: string } | { status: 'failed'; message: string; text: string };

export function EqPanel({ ex, code }: { ex: Exercise; code: Code }) {
  const t = useT();
  const [state, update] = useItem(ex.id);
  const file = code.files[0]!;
  const theory = code.support[0]!;
  const [tab, setTab] = useState(file.path);
  const [showSolution, setShowSolution] = useState(false);
  const [check, setCheck] = useState<Check>({ status: 'idle' });
  const [goTo, setGoTo] = useState<{ line: number; column?: number; seq: number } | null>(null);

  const text = state.files[file.path] ?? file.starter;
  const solutionShown = showSolution && file.solution !== null;
  const outdated = (check.status === 'done' || check.status === 'failed') && check.text !== text;

  const doCheck = async () => {
    if (check.status === 'running') return;
    setCheck({ status: 'running' });
    const o = await eqcheck(text, theory.text);
    if (o.kind === 'report') setCheck({ status: 'done', report: o.report, text });
    else if (o.kind === 'failed') setCheck({ status: 'failed', message: o.message, text });
  };
  const marks = useMemo<EditorMark[]>(
    () => (check.status === 'done' && !outdated ? check.report.diagnostics.map((d) => ({ line: d.line, column: d.column, severity: 'error', message: d.message })) : []),
    [check, outdated],
  );
  const select = (f: EqFinding) => {
    setShowSolution(false);
    setTab(file.path);
    setGoTo({ line: f.line, column: f.column, seq: Date.now() });
  };
  const startOver = () => {
    if (confirm(t.startOverConfirm)) update(() => ({ files: {} }));
  };

  return (
    <section className="code-panel eq-panel" aria-label={t.code}>
      <div className="code-head work-head">
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === file.path} className={tab === file.path ? 'active' : ''} onClick={() => setTab(file.path)}>
            {file.path}
          </button>
          <button role="tab" aria-selected={tab === theory.path} className={`given${tab === theory.path ? ' active' : ''}`} onClick={() => setTab(theory.path)} title={t.readOnlyFile}>
            <Icon name="lock" />
            {theory.path}
          </button>
        </div>
        <div className="code-actions">
          <button type="button" className="tool" onClick={startOver} title={t.startOver}>
            <Icon name="restart" />
            <span>{t.startOver}</span>
          </button>
          {file.solution !== null && <SolutionToggle shown={showSolution} onToggle={() => setShowSolution((v) => !v)} />}
        </div>
      </div>
      {tab === theory.path ? (
        <Editor key="theory" label={`${theory.path} (${t.readOnlyFile})`} value={theory.text} readOnly language="eq" />
      ) : solutionShown ? (
        <div className="solution">
          <div className="solution-note">{t.solution}</div>
          <SolutionParts
            samples={ex.text.samples}
            code={<Editor key="solution" label={`${t.solution}: ${file.path}`} value={file.solution!} readOnly language="eq" />}
          />
        </div>
      ) : (
        <Editor
          key="proof"
          label={file.path}
          language="eq"
          value={text}
          onChange={(v) => update((s) => ({ files: { ...s.files, [file.path]: v } }))}
          onRun={doCheck}
          marks={marks}
          goTo={goTo}
        />
      )}
      <Splitter name="work-split" axis="column" label={t.resize} />
      <div className="dock">
        <div className="dock-body">
          <Report check={check} outdated={outdated} onSelect={select} />
        </div>
      </div>
      <div className="run-bar foot">
        <Saved />
        {check.status === 'running' ? (
          <span className="runtime-note">{t.sldChecking}</span>
        ) : (
          <span className="foot-note">
            <kbd className="shortcut">Ctrl</kbd> <kbd className="shortcut">Enter</kbd> {t.eqRuns}
          </span>
        )}
        <span className="gap" />
        <button type="button" className="primary run" onClick={doCheck} disabled={check.status === 'running'}>
          <Icon name="play" />
          <span>{t.eqRun}</span>
        </button>
      </div>
    </section>
  );
}

/** Which laws the proof shows, and its mistakes; a click goes to the line. */
function Report({ check, outdated, onSelect }: { check: Check; outdated: boolean; onSelect: (f: EqFinding) => void }) {
  const t = useT();
  if (check.status === 'idle') return <p className="dock-empty">{t.eqNoCheck}</p>;
  if (check.status === 'running') return <p className="dock-empty">{t.sldChecking}</p>;
  if (check.status === 'failed')
    return (
      <div className="test-report" role="status">
        <div className="report-head bad">{t.sldFailed}</div>
        <pre className="ghc-output">{check.message}</pre>
      </div>
    );
  const { goals, diagnostics } = check.report;
  const proven = goals.filter((g) => g.status === 'proven').length;
  const good = proven === goals.length && diagnostics.length === 0;
  return (
    <div className={`test-report sld-findings${outdated ? ' stale' : ''}`} role="status">
      <div className={`report-head ${good ? 'good' : 'bad'}`}>{good ? t.eqCorrect : t.eqSummary(proven, goals.length)}</div>
      {outdated && <p className="report-note">{t.sldOutdated}</p>}
      <ul className="eq-goals">
        {goals.map((g) => (
          <li key={g.name} className={`eq-${g.status}`}>
            <span className="sld-sev" aria-hidden="true">
              {g.status === 'proven' ? '✓' : g.status === 'open' ? '·' : '✗'}
            </span>
            <span>{g.name}</span>
            <span className="eq-status">
              {t.eqStatus[g.status]}
              {g.case && `: ${g.case.replaceAll('`', '')}`}
            </span>
          </li>
        ))}
      </ul>
      {diagnostics.length > 0 && (
        <>
          <ul className="results">
            {diagnostics.map((d, i) => (
              <li key={i} className="sld-finding sld-error eq-finding">
                <button type="button" onClick={() => onSelect(d)}>
                  <span className="sld-sev" aria-label="error">
                    ✗
                  </span>
                  <span className="sld-where">
                    {t.eqLine} {d.line}
                  </span>
                  <span className="sld-text">{d.message}</span>
                </button>
              </li>
            ))}
          </ul>
          {t.eqEnglish && <p className="report-note sld-english">{t.eqEnglish}</p>}
        </>
      )}
    </div>
  );
}
