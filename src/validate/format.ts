import type { Diagnostic, ValidationResult } from "./diagnostics.js";

export interface FormatOptions {
  /** ANSI colours. Defaults to on for a TTY, off when `NO_COLOR` is set. */
  color?: boolean;
  /** Shown before each diagnostic, e.g. the file name. */
  file?: string;
}

const ANSI = {
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  green: "\x1b[32m",
  reset: "\x1b[0m",
} as const;

function defaultColor(): boolean {
  if (typeof process === "undefined") return false;
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0") return true;
  return process.stdout?.isTTY === true;
}

/** Human-readable report, one block per diagnostic, grouped by screen, with a summary line. */
export function formatDiagnostics(result: ValidationResult, options: FormatOptions = {}): string {
  const useColor = options.color ?? defaultColor();
  const paint = (style: keyof typeof ANSI, text: string) =>
    useColor ? `${ANSI[style]}${text}${ANSI.reset}` : text;

  const lines: string[] = [];
  let lastScreen: string | undefined | null = null;
  for (const d of sortDiagnostics(result.diagnostics)) {
    if (d.screen !== lastScreen) {
      if (lines.length > 0) lines.push("");
      lines.push(paint("bold", d.screen ? `screen ${d.screen}` : "flow"));
      lastScreen = d.screen;
    }
    const label =
      d.severity === "error"
        ? paint("red", "error")
        : d.severity === "warning"
          ? paint("yellow", "warn ")
          : paint("blue", "info ");
    const where = options.file ? `${options.file}#${d.path || "/"}` : d.path || "/";
    lines.push(`  ${label} ${d.message} ${paint("dim", d.code)}`);
    lines.push(`        ${paint("dim", `at ${where}`)}`);
    if (d.hint) lines.push(`        ${paint("green", "→")} ${d.hint}`);
  }

  const summary =
    result.errors === 0 && result.warnings === 0
      ? paint("green", "✓ Flow is valid")
      : `${result.errors === 0 ? paint("green", "✓") : paint("red", "✗")} ${plural(result.errors, "error")}, ${plural(result.warnings, "warning")}`;
  if (lines.length > 0) lines.push("");
  lines.push(summary);
  return lines.join("\n");
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

const ORDER = { error: 0, warning: 1, info: 2 } as const;

/** Flow-level findings first, then screens in document order, errors before warnings. */
export function sortDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const rank = new Map<string, number>();
  diagnostics.forEach((d, i) => {
    if (d.screen === undefined) return;
    const m = /^\/screens\/(\d+)/.exec(d.path);
    const r = m ? Number(m[1]) : 1e6 + i;
    rank.set(d.screen, Math.min(rank.get(d.screen) ?? Number.POSITIVE_INFINITY, r));
  });
  const group = (d: Diagnostic) => (d.screen === undefined ? -1 : (rank.get(d.screen) ?? 0));
  return diagnostics
    .map((d, i) => ({ d, i }))
    .sort(
      (a, b) => group(a.d) - group(b.d) || ORDER[a.d.severity] - ORDER[b.d.severity] || a.i - b.i,
    )
    .map(({ d }) => d);
}
