import { inferSchema } from "../flow/builder.js";
import { isPlainObject, kebab, toJson, VERBATIM_KEYS } from "../flow/normalize.js";
import { inferRoutingModel, usesDataExchange } from "../flow/routing.js";
import type { FlowJSON, FlowScreen } from "../flow/types.js";
import { DEFAULT_DATA_API_VERSION } from "../flow/versions.js";

/**
 * Turns Flow JSON into flowkit TypeScript that builds the same JSON. Anything the builders cannot
 * express exactly is kept as a literal, so loading the generated module always round-trips.
 */

export interface CodegenOptions {
  /** Flow name for `defineFlow({ name })`. */
  name?: string;
}

const WIDTH = 100;

type Node =
  | string
  | { t: "call"; callee: string; args: Node[] }
  | { t: "obj"; entries: Array<[string, Node]> }
  | { t: "arr"; items: Node[] };

class Ctx {
  readonly imports = new Set<string>();
  use(name: string): string {
    this.imports.add(name);
    return name;
  }
}

const call = (callee: string, args: Node[]): Node => ({ t: "call", callee, args });
const obj = (entries: Array<[string, Node]>): Node => ({ t: "obj", entries });
const arr = (items: Node[]): Node => ({ t: "arr", items });

// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

const IDENT = /^[A-Za-z_$][\w$]*$/;

function keyText(key: string): string {
  return IDENT.test(key) ? key : JSON.stringify(key);
}

function flat(node: Node): string {
  if (typeof node === "string") return node;
  if (node.t === "call") return `${node.callee}(${node.args.map(flat).join(", ")})`;
  if (node.t === "arr") return `[${node.items.map(flat).join(", ")}]`;
  if (node.entries.length === 0) return "{}";
  return `{ ${node.entries.map(([k, v]) => `${keyText(k)}: ${flat(v)}`).join(", ")} }`;
}

function pad(indent: number): string {
  return " ".repeat(indent);
}

/** Lays `node` out starting at column `column`, breaking groups that do not fit. */
function print(node: Node, indent: number, column: number, tail = 0): string {
  const inline = flat(node);
  if (column + inline.length + tail <= WIDTH || typeof node === "string") return inline;
  const inner = indent + 2;
  if (node.t === "obj") {
    const lines = node.entries.map(([k, v]) => {
      const head = `${pad(inner)}${keyText(k)}: `;
      return `${head}${print(v, inner, head.length, 1)},`;
    });
    return `{\n${lines.join("\n")}\n${pad(indent)}}`;
  }
  if (node.t === "arr") {
    const lines = node.items.map((item) => `${pad(inner)}${print(item, inner, inner, 1)},`);
    return `[\n${lines.join("\n")}\n${pad(indent)}]`;
  }
  // Calls: hug a trailing object or array when the arguments before it fit on the line.
  const last = node.args.at(-1);
  if (last !== undefined && typeof last !== "string" && last.t !== "call") {
    const before = node.args.slice(0, -1).map(flat);
    const head = `${node.callee}(${before.map((a) => `${a}, `).join("")}`;
    if (before.every((a) => !a.includes("\n")) && column + head.length < WIDTH - 10) {
      return `${head}${print(last, indent, column + head.length, tail + 1)})`;
    }
  }
  const lines = node.args.map((a) => `${pad(inner)}${print(a, inner, inner, 1)},`);
  return `${node.callee}(\n${lines.join("\n")}\n${pad(indent)})`;
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

const REF_SEGMENT = /^[A-Za-z_][\w]*$/;
const UNSAFE_SEGMENTS = new Set(["then", "toString", "toJSON", "valueOf", "constructor"]);

/** `"${data.user.name}"` → `$data.user.name`, when the string is exactly one reference. */
function refNode(text: string, ctx: Ctx): Node | undefined {
  const match = /^\$\{([^{}\s]+)\}$/.exec(text);
  if (!match) return undefined;
  const parts = match[1]!.split(".");
  const ok = (segments: string[]) =>
    segments.length > 0 && segments.every((s) => REF_SEGMENT.test(s) && !UNSAFE_SEGMENTS.has(s));
  if ((parts[0] === "data" || parts[0] === "form") && ok(parts.slice(1))) {
    return `${ctx.use(`$${parts[0]}`)}.${parts.slice(1).join(".")}`;
  }
  if (
    parts[0] === "screen" &&
    parts.length >= 4 &&
    /^[A-Za-z_]+$/.test(parts[1]!) &&
    (parts[2] === "data" || parts[2] === "form") &&
    ok(parts.slice(3))
  ) {
    return `${ctx.use("$screen")}(${JSON.stringify(parts[1])}).${parts.slice(2).join(".")}`;
  }
  return undefined;
}

/** Any JSON value. Strings that are a single reference become refs when `refs` is on. */
function literal(value: unknown, ctx: Ctx, refs: boolean): Node {
  if (typeof value === "string") return (refs && refNode(value, ctx)) || JSON.stringify(value);
  if (Array.isArray(value)) return arr(value.map((v) => literal(v, ctx, refs)));
  if (isPlainObject(value)) {
    return obj(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, k.endsWith("-action") ? action(v, ctx) : literal(v, ctx, refs)]),
    );
  }
  return JSON.stringify(value) ?? "null";
}

function sameKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((k) => k in value);
}

function action(value: unknown, ctx: Ctx): Node {
  if (!isPlainObject(value)) return literal(value, ctx, false);
  const payload = value.payload;
  const payloadNode = () => literal(payload, ctx, true);
  const emptyPayload = isPlainObject(payload) && Object.keys(payload).length === 0;
  switch (value.name) {
    case "navigate": {
      const next = value.next;
      if (
        sameKeys(value, ["name", "next", "payload"]) &&
        isPlainObject(payload) &&
        isPlainObject(next) &&
        sameKeys(next, ["type", "name"]) &&
        next.type === "screen" &&
        typeof next.name === "string"
      ) {
        const target = JSON.stringify(next.name);
        return call(ctx.use("navigate"), emptyPayload ? [target] : [target, payloadNode()]);
      }
      break;
    }
    case "complete":
    case "data_exchange": {
      if (sameKeys(value, ["name", "payload"]) && isPlainObject(payload)) {
        const fn = ctx.use(value.name === "complete" ? "complete" : "dataExchange");
        return call(fn, emptyPayload ? [] : [payloadNode()]);
      }
      break;
    }
    case "update_data": {
      if (sameKeys(value, ["name", "payload"]) && isPlainObject(payload)) {
        return call(ctx.use("updateData"), [payloadNode()]);
      }
      break;
    }
    case "open_url": {
      if (sameKeys(value, ["name", "url"]) && typeof value.url === "string") {
        return call(ctx.use("openUrl"), [literal(value.url, ctx, true)]);
      }
      break;
    }
  }
  return literal(value, ctx, true);
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

interface Shape {
  fn: string;
  /** Props passed positionally, in order. All must be present. */
  args: string[];
  /** Always pass the options object, even when empty (required by the builder's type). */
  options?: "always";
}

const TEXT = (fn: string): Shape => ({ fn, args: ["text"] });
const NAMED = (fn: string): Shape => ({ fn, args: ["name"], options: "always" });

const SHAPES: Record<string, Shape> = {
  TextHeading: TEXT("heading"),
  TextSubheading: TEXT("subheading"),
  TextBody: TEXT("body"),
  TextCaption: TEXT("caption"),
  RichText: TEXT("richText"),
  TextInput: NAMED("textInput"),
  TextArea: NAMED("textArea"),
  CheckboxGroup: NAMED("checkboxGroup"),
  RadioButtonsGroup: NAMED("radioButtons"),
  Dropdown: NAMED("dropdown"),
  ChipsSelector: NAMED("chips"),
  OptIn: NAMED("optIn"),
  DatePicker: NAMED("datePicker"),
  CalendarPicker: NAMED("calendarPicker"),
  PhotoPicker: NAMED("photoPicker"),
  DocumentPicker: NAMED("documentPicker"),
  Footer: { fn: "footer", args: ["label", "on-click-action"] },
  EmbeddedLink: { fn: "embeddedLink", args: ["text", "on-click-action"] },
  Image: { fn: "image", args: ["src"] },
  ImageCarousel: { fn: "imageCarousel", args: ["images"] },
  NavigationList: { fn: "navigationList", args: ["name", "list-items"] },
};

const KEBAB_KEY = /^[a-z][a-z0-9]*(-[a-z][a-z0-9]*)*$/;

/** `on-click-action` → `onClickAction`, or undefined when the builder could not recreate it. */
function camel(key: string): string | undefined {
  if (!KEBAB_KEY.test(key)) return undefined;
  const out = key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  return kebab(out) === key ? out : undefined;
}

function argNode(key: string, value: unknown, ctx: Ctx): Node {
  if (key.endsWith("-action")) return action(value, ctx);
  // Keys under these are the Flow author's own (field names, case values): keep them as they are.
  return VERBATIM_KEYS.has(key) ? literal(value, ctx, true) : propNode(value, ctx);
}

/**
 * A value handed to a builder. Nested keys are written in camelCase (`altText`, `mainContent`,
 * `startDate`), which is what the builders' types take and what they turn back into kebab-case.
 */
function propNode(value: unknown, ctx: Ctx): Node {
  if (Array.isArray(value)) return arr(value.map((v) => propNode(v, ctx)));
  if (!isPlainObject(value)) return literal(value, ctx, true);
  return obj(
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [camel(k) ?? k, argNode(k, v, ctx)]),
  );
}

function children(value: unknown, ctx: Ctx): Node {
  return Array.isArray(value)
    ? arr(value.map((c) => component(c, ctx)))
    : literal(value, ctx, true);
}

function component(c: unknown, ctx: Ctx): Node {
  if (!isPlainObject(c) || typeof c.type !== "string") return literal(c, ctx, false);
  const ui = (fn: string) => `${ctx.use("ui")}.${fn}`;

  if (c.type === "Form") {
    const extra = Object.keys(c).filter(
      (k) => !["type", "name", "children", "init-values", "error-messages"].includes(k),
    );
    if (extra.length > 0 || typeof c.name !== "string" || !Array.isArray(c.children)) {
      return literal(c, ctx, false);
    }
    const options: Array<[string, Node]> = [];
    if (c["init-values"] !== undefined) {
      options.push(["initValues", literal(c["init-values"], ctx, true)]);
    }
    if (c["error-messages"] !== undefined) {
      options.push(["errorMessages", literal(c["error-messages"], ctx, true)]);
    }
    const args: Node[] = [JSON.stringify(c.name), children(c.children, ctx)];
    if (options.length > 0) args.push(obj(options));
    return call(ui("form"), args);
  }

  if (c.type === "If") {
    const extra = Object.keys(c).filter((k) => !["type", "condition", "then", "else"].includes(k));
    if (extra.length > 0 || !("condition" in c) || !Array.isArray(c.then)) {
      return literal(c, ctx, false);
    }
    const args = [literal(c.condition, ctx, true), children(c.then, ctx)];
    if (c.else !== undefined) args.push(children(c.else, ctx));
    return call(ui("if"), args);
  }

  if (c.type === "Switch") {
    if (!sameKeys(c, ["type", "value", "cases"]) || !isPlainObject(c.cases)) {
      return literal(c, ctx, false);
    }
    const cases = Object.entries(c.cases).map(([k, v]): [string, Node] => [k, children(v, ctx)]);
    return call(ui("switch"), [literal(c.value, ctx, true), obj(cases)]);
  }

  const shape = SHAPES[c.type];
  if (!shape?.args.every((k) => k in c && c[k] !== undefined)) {
    return literal(c, ctx, false);
  }
  if (shape.args[0] === "name" && typeof c.name !== "string") return literal(c, ctx, false);
  const options: Array<[string, Node]> = [];
  for (const [key, value] of Object.entries(c)) {
    if (key === "type" || shape.args.includes(key) || value === undefined) continue;
    const name = camel(key);
    if (!name) return literal(c, ctx, false);
    options.push([name, argNode(key, value, ctx)]);
  }
  const args = shape.args.map((k) => argNode(k, c[k], ctx));
  if (options.length > 0 || shape.options === "always") args.push(obj(options));
  return call(ui(shape.fn), args);
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => k in b && deepEqual(a[k], b[k]));
  }
  return false;
}

const DATA_TYPES = new Set(["string", "number", "integer", "boolean", "object", "array"]);

function isRawSchema(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    typeof value.type === "string" &&
    DATA_TYPES.has(value.type) &&
    "__example__" in value
  );
}

/** The `data` option: example values where the schema is the inferred one, raw schemas otherwise. */
function dataNode(data: Record<string, unknown>, ctx: Ctx): Node | undefined {
  const entries: Array<[string, Node]> = [];
  for (const [key, schema] of Object.entries(data)) {
    if (!isRawSchema(schema)) return undefined;
    const { __example__: example, ...rest } = schema as Record<string, unknown>;
    let inferred: unknown;
    try {
      inferred = inferSchema(example);
    } catch {
      inferred = undefined;
    }
    const plain = inferred !== undefined && deepEqual(inferred, rest) && !isRawSchema(example);
    entries.push([key, literal(plain ? example : schema, ctx, false)]);
  }
  return obj(entries);
}

const SCREEN_KEYS = new Set([
  "id",
  "title",
  "terminal",
  "success",
  "data",
  "refresh_on_back",
  "sensitive",
  "layout",
]);

function screenNode(s: FlowScreen, ctx: Ctx): Node {
  const raw = s as unknown as Record<string, unknown>;
  const layout = raw.layout;
  // `false`: a data model `screen()` cannot recreate (it wants an example for every field).
  const data =
    raw.data === undefined
      ? undefined
      : ((isPlainObject(raw.data) && dataNode(raw.data, ctx)) ?? false);
  if (
    typeof raw.id !== "string" ||
    Object.keys(raw).some((k) => !SCREEN_KEYS.has(k)) ||
    !isPlainObject(layout) ||
    !sameKeys(layout, ["type", "children"]) ||
    layout.type !== "SingleColumnLayout" ||
    !Array.isArray(layout.children) ||
    data === false ||
    // The builder kebab-cases keys; skip it when that would change this screen's components.
    !deepEqual(toJson(layout.children), layout.children)
  ) {
    return literal(raw, ctx, false);
  }
  const options: Array<[string, Node]> = [];
  if (raw.title !== undefined) options.push(["title", literal(raw.title, ctx, false)]);
  if (raw.terminal !== undefined) options.push(["terminal", literal(raw.terminal, ctx, false)]);
  if (raw.success !== undefined) options.push(["success", literal(raw.success, ctx, false)]);
  if (data) options.push(["data", data]);
  if (raw.refresh_on_back !== undefined) {
    options.push(["refreshOnBack", literal(raw.refresh_on_back, ctx, false)]);
  }
  if (raw.sensitive !== undefined) options.push(["sensitive", literal(raw.sensitive, ctx, false)]);
  options.push(["children", arr(layout.children.map((c) => component(c, ctx)))]);
  return call(ctx.use("screen"), [JSON.stringify(raw.id), obj(options)]);
}

const RESERVED = new Set(
  (
    "break case catch class const continue debugger default delete do else enum export extends " +
    "false finally for function if import in instanceof new null return super switch this throw " +
    "true try typeof var void while with yield let static implements interface package private " +
    "protected public await flow"
  ).split(" "),
);

/** `WELCOME_SCREEN` → `welcomeScreen`, `SERVICE` → `serviceScreen`. */
function variableName(id: string, taken: Set<string>): string {
  const words = id
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  let base = words.map((w, i) => (i === 0 ? w : w[0]!.toUpperCase() + w.slice(1))).join("");
  if (!/^[a-z]/.test(base)) base = `s${base}`;
  if (!base.endsWith("Screen") && base !== "screen") base = `${base}Screen`;
  if (base === "screen") base = "screenScreen";
  let name = base;
  for (let i = 2; taken.has(name) || RESERVED.has(name); i++) name = `${base}${i}`;
  taken.add(name);
  return name;
}

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------

const HEADER = "// Generated by flowkit studio. Edit freely: this is plain flowkit code.";

function importLine(names: Set<string>): string {
  const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `import { ${sorted.join(", ")} } from "wa-flowkit";`;
}

function rawModule(json: unknown): string {
  return `${HEADER}\n// The Flow uses keys the builders cannot express, so it is kept as Flow JSON.\n\nexport default ${print(literal(json, new Ctx(), false), 0, 15, 1)};\n`;
}

const FLOW_KEYS = new Set(["version", "data_api_version", "routing_model", "screens"]);

export function flowToTypeScript(json: FlowJSON, options: CodegenOptions = {}): string {
  const raw = json as unknown as Record<string, unknown>;
  if (
    !isPlainObject(raw) ||
    typeof raw.version !== "string" ||
    !Array.isArray(raw.screens) ||
    Object.keys(raw).some((k) => !FLOW_KEYS.has(k))
  ) {
    return rawModule(json);
  }
  const screens = raw.screens as FlowScreen[];
  const needsEndpoint = screens.some(
    (s) => isPlainObject(s) && (s.refresh_on_back === true || safeUsesDataExchange(s)),
  );
  // defineFlow adds data_api_version for endpoint Flows, so a Flow without it stays JSON.
  if (needsEndpoint && raw.data_api_version === undefined) return rawModule(json);

  const ctx = new Ctx();
  ctx.use("defineFlow");
  const taken = new Set<string>();
  const constants: string[] = [];
  const refs: string[] = [];
  for (const s of screens) {
    const node = screenNode(s, ctx);
    const id = isPlainObject(s) && typeof s.id === "string" ? s.id : "screen";
    const name = variableName(id, taken);
    const head = `const ${name} = `;
    constants.push(`${head}${print(node, 0, head.length, 1)};`);
    refs.push(name);
  }

  const def: Array<[string, Node]> = [];
  if (options.name !== undefined) def.push(["name", JSON.stringify(options.name)]);
  def.push(["version", JSON.stringify(raw.version)]);
  // Leave out what defineFlow would fill in by itself, so the code reads like hand-written flowkit.
  const inferredApi = needsEndpoint && raw.data_api_version === DEFAULT_DATA_API_VERSION;
  if (raw.data_api_version !== undefined && !inferredApi) {
    def.push(["dataApiVersion", literal(raw.data_api_version, ctx, false)]);
  }
  if (
    raw.routing_model !== undefined &&
    raw.data_api_version !== undefined &&
    isInferred(screens, raw.routing_model)
  ) {
    // defineFlow infers the same graph.
  } else if (raw.routing_model !== undefined) {
    def.push(["routingModel", literal(raw.routing_model, ctx, false)]);
  } else if (raw.data_api_version !== undefined) {
    def.push(["routingModel", "false"]);
  }
  def.push(["screens", arr(refs)]);
  const head = "export default ";
  const body = `${head}${print(call("defineFlow", [obj(def)]), 0, head.length, 1)};`;

  return `${HEADER}\n${importLine(ctx.imports)}\n\n${constants.join("\n\n")}\n\n${body}\n`;
}

function isInferred(screens: FlowScreen[], model: unknown): boolean {
  try {
    return JSON.stringify(inferRoutingModel(screens)) === JSON.stringify(model);
  } catch {
    return false;
  }
}

function safeUsesDataExchange(s: FlowScreen): boolean {
  try {
    return usesDataExchange(s);
  } catch {
    return false;
  }
}
