export type Severity = "error" | "warning" | "info";

/** One finding of the linter. */
export interface Diagnostic {
  /**
   * Meta's error code when the rule maps to one (e.g. `MISSING_FOOTER_ON_TERMINAL_SCREEN`),
   * otherwise a flowkit code. Stable: safe to filter on.
   */
  code: string;
  severity: Severity;
  message: string;
  /** JSON pointer to the offending value, e.g. `/screens/0/layout/children/2/label`. */
  path: string;
  /** Id of the screen the finding belongs to, when there is one. */
  screen?: string;
  /** How to fix it. */
  hint?: string;
}

export interface ValidationResult {
  /** `true` when there are no errors. Warnings do not make a Flow invalid. */
  valid: boolean;
  diagnostics: Diagnostic[];
  errors: number;
  warnings: number;
}

export interface ReportOptions {
  screen?: string;
  hint?: string;
}

/** Collects diagnostics while the rules run. */
export class Reporter {
  readonly diagnostics: Diagnostic[] = [];
  private readonly seen = new Set<string>();

  add(severity: Severity, code: string, path: string, message: string, opts: ReportOptions = {}) {
    const key = `${severity}|${code}|${path}|${message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.diagnostics.push({
      code,
      severity,
      message,
      path,
      ...(opts.screen !== undefined && { screen: opts.screen }),
      ...(opts.hint !== undefined && { hint: opts.hint }),
    });
  }

  error(code: string, path: string, message: string, opts?: ReportOptions): void {
    this.add("error", code, path, message, opts);
  }

  warn(code: string, path: string, message: string, opts?: ReportOptions): void {
    this.add("warning", code, path, message, opts);
  }

  info(code: string, path: string, message: string, opts?: ReportOptions): void {
    this.add("info", code, path, message, opts);
  }

  result(): ValidationResult {
    const errors = this.diagnostics.filter((d) => d.severity === "error").length;
    const warnings = this.diagnostics.filter((d) => d.severity === "warning").length;
    return { valid: errors === 0, diagnostics: this.diagnostics, errors, warnings };
  }
}
