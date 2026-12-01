import { type DefinedFlow, isDefinedFlow } from "../flow/builder.js";
import { isPlainObject } from "../flow/normalize.js";
import type { FlowJSON, FlowScreen } from "../flow/types.js";
import { DEFAULT_VERSION, isKnownVersion } from "../flow/versions.js";
import { type Context, type ScreenInfo, screenInfo } from "./context.js";
import { type Diagnostic, Reporter, type Severity, type ValidationResult } from "./diagnostics.js";
import { checkActions } from "./rules/actions.js";
import { checkBindings } from "./rules/bindings.js";
import { checkComponents } from "./rules/components.js";
import { checkRouting } from "./rules/routing.js";
import { checkScreens, checkTopLevel } from "./rules/structure.js";

export interface ValidateOptions {
  /**
   * Check against this Flow JSON version instead of the Flow's own `version`
   * (useful to see what breaks before upgrading).
   */
  version?: string;
  /** Drop diagnostics below this severity. Defaults to `"info"` (keep everything). */
  minSeverity?: Severity;
}

const RANK: Record<Severity, number> = { info: 0, warning: 1, error: 2 };

/**
 * Lints a Flow the way WhatsApp would, before you upload it: structure, components and their
 * limits, actions, `${data.*}` / `${form.*}` references, expressions, version gates and the
 * screen graph. Diagnostics carry Meta's error code where one exists, a JSON pointer and a hint.
 *
 * Accepts raw Flow JSON or the result of `defineFlow()`. Never throws on malformed input.
 */
export function validateFlow(
  input: FlowJSON | DefinedFlow | unknown,
  options: ValidateOptions = {},
): ValidationResult {
  const r = new Reporter();
  const raw: unknown = isDefinedFlow(input) ? input.json : input;
  if (!isPlainObject(raw)) {
    r.error("INVALID_FLOW_JSON", "", "A Flow must be a JSON object with `version` and `screens`.");
    return r.result();
  }
  const flow = raw as unknown as FlowJSON;
  const declared = options.version ?? (flow.version as unknown);
  const version =
    typeof declared === "string" && isKnownVersion(declared) ? declared : DEFAULT_VERSION;

  const list: ScreenInfo[] = [];
  const screens = new Map<string, ScreenInfo>();
  if (Array.isArray(flow.screens)) {
    flow.screens.forEach((screen: unknown, index) => {
      if (!isPlainObject(screen)) return; // reported by the structure rules
      const info = screenInfo(screen as unknown as FlowScreen, index);
      list.push(info);
      if (!screens.has(info.id)) screens.set(info.id, info);
    });
  }

  const ctx: Context = {
    r,
    flow,
    version,
    endpoint: flow.data_api_version !== undefined,
    screens,
    list,
  };
  checkTopLevel(ctx);
  checkScreens(ctx);
  checkComponents(ctx);
  checkActions(ctx);
  checkBindings(ctx);
  checkRouting(ctx);

  const result = r.result();
  const min = RANK[options.minSeverity ?? "info"];
  if (min === 0) return result;
  const diagnostics = result.diagnostics.filter((d) => RANK[d.severity] >= min);
  return { ...result, diagnostics };
}

/** Throws a `FlowValidationError` when the Flow has errors; returns the result otherwise. */
export function assertValidFlow(
  input: FlowJSON | DefinedFlow | unknown,
  options?: ValidateOptions,
): ValidationResult {
  const result = validateFlow(input, options);
  if (!result.valid) throw new FlowValidationError(result);
  return result;
}

export class FlowValidationError extends Error {
  override name = "FlowValidationError";
  readonly result: ValidationResult;

  constructor(result: ValidationResult) {
    const first = result.diagnostics.find((d) => d.severity === "error");
    super(
      `Flow is invalid: ${result.errors} error${result.errors === 1 ? "" : "s"}` +
        (first ? ` (first: ${first.code} at ${first.path || "/"}: ${first.message})` : ""),
    );
    this.result = result;
  }
}

export { type FormatOptions, formatDiagnostics } from "./format.js";
export type { Diagnostic, Severity, ValidationResult };
