// What `eqcheck --json` prints, read by the build and the app (eqcheck/README.md).

export interface EqFinding {
  line: number;
  column: number;
  message: string;
}

export interface EqGoal {
  name: string;
  status: 'proven' | 'open' | 'errors' | 'missing-case';
  /** For `missing-case`: the case no chain covers. */
  case?: string;
}

export interface EqReport {
  diagnostics: EqFinding[];
  goals: EqGoal[];
}

/** Throws when the theory is wrong (the author's mistake) or the output is not a report. */
export function parseReport(stdout: string): EqReport {
  let json: Partial<EqReport> & { theoryError?: EqFinding };
  try {
    json = JSON.parse(stdout) as typeof json;
  } catch {
    throw new Error(`eqcheck printed something unexpected: ${stdout.slice(0, 300)}`);
  }
  if (json.theoryError) throw new Error(`the theory is wrong, line ${json.theoryError.line}: ${json.theoryError.message}`);
  if (!Array.isArray(json.diagnostics) || !Array.isArray(json.goals)) throw new Error(`eqcheck printed something unexpected: ${stdout.slice(0, 300)}`);
  return { diagnostics: json.diagnostics, goals: json.goals };
}
