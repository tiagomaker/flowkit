import { isRef } from "./refs.js";

/** Objects produced by flowkit builders: already valid Flow JSON, never transformed again. */
const built = new WeakSet<object>();

export function markBuilt<T extends object>(value: T): T {
  built.add(value);
  return value;
}

export function isBuilt(value: unknown): boolean {
  return typeof value === "object" && value !== null && built.has(value);
}

/** `onClickAction` → `on-click-action`. Keys that are already kebab-case are left alone. */
export function kebab(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/** Keys whose object values hold user-chosen keys (field names, case values) that must be kept. */
export const VERBATIM_KEYS = new Set([
  "payload",
  "init-values",
  "error-messages",
  "cases",
  "__example__",
]);

/**
 * Converts builder input into Flow JSON: drops `undefined`, resolves refs to `${...}` strings and,
 * in `kebab` mode, converts camelCase keys to kebab-case.
 */
export function toJson(value: unknown, mode: "kebab" | "verbatim" = "kebab"): unknown {
  if (isRef(value)) return String(value);
  if (value === null || typeof value !== "object") return value;
  if (isBuilt(value)) return value;
  if (Array.isArray(value)) return value.map((item) => toJson(item, mode));
  const out: Record<string, unknown> = {};
  for (const [rawKey, child] of Object.entries(value)) {
    if (child === undefined) continue;
    const key = mode === "kebab" ? kebab(rawKey) : rawKey;
    if (VERBATIM_KEYS.has(key)) {
      // A ref (`initValues: $data.init`) is a proxy over a bare object: resolve it, don't walk it.
      out[key] =
        isPlainObject(child) && !isRef(child)
          ? toJsonVerbatimKeys(child, mode)
          : toJson(child, mode);
    } else {
      out[key] = toJson(child, mode);
    }
  }
  return out;
}

/** Keeps the object's own keys, while its values are still normalized. */
function toJsonVerbatimKeys(value: Record<string, unknown>, mode: "kebab" | "verbatim") {
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (child !== undefined) out[key] = toJson(child, mode === "kebab" ? "verbatim" : mode);
  }
  return out;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
