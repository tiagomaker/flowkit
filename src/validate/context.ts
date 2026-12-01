import { isPlainObject } from "../flow/normalize.js";
import type { FlowComponent, FlowJSON, FlowScreen } from "../flow/types.js";
import { walkScreen } from "../flow/walk.js";
import { isInput } from "./components.js";
import type { Reporter } from "./diagnostics.js";

/** What the rules need to know about one screen, computed once up front. */
export interface ScreenInfo {
  screen: FlowScreen;
  index: number;
  /** JSON pointer of the screen, e.g. `/screens/2`. */
  path: string;
  id: string;
  /** Input components by their static `name`. */
  inputs: Map<string, FlowComponent>;
  /** Inputs of each `Form`, by name. */
  formInputs: Map<FlowComponent, Map<string, FlowComponent>>;
  /** Top-level keys of the screen's `data` declaration. */
  dataKeys: Set<string>;
  terminal: boolean;
}

export interface Context {
  r: Reporter;
  flow: FlowJSON;
  /** The Flow JSON version rules are checked against. */
  version: string;
  /** `data_api_version` is set: the Flow talks to an endpoint. */
  endpoint: boolean;
  screens: Map<string, ScreenInfo>;
  list: ScreenInfo[];
}

export function screenInfo(screen: FlowScreen, index: number): ScreenInfo {
  const inputs = new Map<string, FlowComponent>();
  const formInputs = new Map<FlowComponent, Map<string, FlowComponent>>();
  walkScreen(screen, index, ({ node, form }) => {
    if (form && !formInputs.has(form)) formInputs.set(form, new Map());
    if (node.type === "Form" && !formInputs.has(node)) formInputs.set(node, new Map());
    if (!isInput(node.type) || typeof node.name !== "string") return;
    if (!inputs.has(node.name)) inputs.set(node.name, node);
    if (form) formInputs.get(form)?.set(node.name, node);
  });
  return {
    screen,
    index,
    path: `/screens/${index}`,
    id: typeof screen.id === "string" ? screen.id : `#${index}`,
    inputs,
    formInputs,
    dataKeys: new Set(isPlainObject(screen.data) ? Object.keys(screen.data) : []),
    terminal: screen.terminal === true,
  };
}

export function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

/** JSON-schema style type check: integers are numbers too. */
export function matchesType(value: unknown, type: string): boolean {
  const actual = typeOf(value);
  if (type === "number") return actual === "number" || actual === "integer";
  return actual === type;
}

/** Characters as WhatsApp counts them (code points, not UTF-16 units). */
export function charLength(text: string): number {
  return [...text].length;
}

/** Closest known name, for "did you mean" hints. */
export function suggest(name: string, candidates: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  const lower = name.toLowerCase();
  for (const candidate of candidates) {
    const other = candidate.toLowerCase();
    // A truncated name ("hello_world" for "hello_world_text") is a likely slip too.
    const truncated = lower.length >= 4 && (other.startsWith(lower) || lower.startsWith(other));
    const score = truncated ? Math.min(1, distance(lower, other)) : distance(lower, other);
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best !== undefined && bestScore <= Math.max(2, Math.floor(name.length / 3))
    ? best
    : undefined;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = row[j] as number;
      row[j] = Math.min(
        (row[j] as number) + 1,
        (row[j - 1] as number) + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = temp;
    }
  }
  return row[b.length] as number;
}
