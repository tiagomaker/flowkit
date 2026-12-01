/**
 * Typed-feeling references to Flow JSON dynamic values.
 *
 * ```ts
 * $data.user.name          // "${data.user.name}"
 * $form.email              // "${form.email}"
 * $screen("WELCOME").form.name  // "${screen.WELCOME.form.name}"
 * `${$form.age} > 17`      // "${form.age} > 17"  (refs work inside template literals)
 * expr`Hello ${$form.name}!`  // "`'Hello ' ${form.name} '!'`"  (Flow JSON 6.0+ nested expression)
 * ```
 */

const REF = Symbol.for("flowkit.ref");

interface RefBase {
  readonly [REF]: string;
  toString(): string;
  toJSON(): string;
}

/**
 * A nested reference. Typed loosely on purpose: an index signature returning `Ref` would read as
 * `Ref | undefined` under `noUncheckedIndexedAccess`, forcing `$data.user!.name!` everywhere.
 */
// biome-ignore lint/suspicious/noExplicitAny: see above; every nested access is still a Ref at runtime.
type NestedRef = any;

/** A reference to a dynamic value. Any property access extends the path. */
export type Ref = RefBase & { readonly [key: string]: NestedRef };

function makeRef(path: string): Ref {
  const render = () => `\${${path}}`;
  return new Proxy(Object.create(null) as Ref, {
    get(_target, key) {
      if (key === REF) return path;
      if (key === "toString" || key === "toJSON" || key === "valueOf") return render;
      if (key === Symbol.toPrimitive) return render;
      if (typeof key === "symbol" || key === "then") return undefined;
      return makeRef(`${path}.${key}`);
    },
    has(_target, key) {
      return key === REF;
    },
    ownKeys() {
      return [];
    },
  });
}

/** References to the current screen's `data` model: `$data.field` → `${data.field}`. */
export const $data: Ref = makeRef("data");

/** References to inputs on the current screen: `$form.email` → `${form.email}`. */
export const $form: Ref = makeRef("form");

/** Global references to another screen's data or form (Flow JSON 4.0+). */
export function $screen(id: string): { data: Ref; form: Ref } {
  return { data: makeRef(`screen.${id}.data`), form: makeRef(`screen.${id}.form`) };
}

export function isRef(value: unknown): value is Ref {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    REF in (value as object)
  );
}

/** The dotted path of a ref, e.g. `data.user.name`. */
export function refPath(ref: Ref): string {
  return ref[REF];
}

function quote(text: string): string {
  return `'${text.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

function operand(value: unknown): string {
  if (isRef(value)) return String(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return quote(String(value));
}

/**
 * Builds a Flow JSON 6.0+ nested expression from a template literal. Static text becomes quoted
 * string literals and refs become dynamic operands, so mixing text and data is valid.
 *
 * ```ts
 * expr`Total: ${$data.total} USD` // "`'Total: ' ${data.total} ' USD'`"
 * ```
 */
export function expr(strings: TemplateStringsArray, ...values: unknown[]): string {
  const parts: string[] = [];
  strings.forEach((text, i) => {
    if (text !== "") parts.push(quote(text));
    if (i < values.length) parts.push(operand(values[i]));
  });
  return `\`${parts.join(" ")}\``;
}
