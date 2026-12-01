import { isPlainObject } from "../../flow/normalize.js";
import { supports } from "../../flow/versions.js";
import { CHILD_KEYS, escapePointer, walkScreen } from "../../flow/walk.js";
import {
  type AnalyzedExpression,
  analyzeCondition,
  analyzeExpression,
  classifyValue,
  extractRefs,
  type ParsedRef,
} from "../bindings.js";
import { type Context, type ScreenInfo, suggest } from "../context.js";

/** Checks every dynamic value of every screen: syntax, version gates and what refs point to. */
export function checkBindings(ctx: Context): void {
  for (const info of ctx.list) {
    if (typeof info.screen.title === "string") {
      checkString(ctx, info, info.screen.title, `${info.path}/title`);
    }
    walkScreen(info.screen, info.index, ({ node, path }) => {
      for (const [key, value] of Object.entries(node)) {
        if (CHILD_KEYS.has(key)) continue;
        const valuePath = `${path}/${escapePointer(key)}`;
        if (node.type === "If" && key === "condition") {
          if (typeof value === "string") {
            checkRefs(ctx, info, analyzeCondition(value).refs, valuePath);
          }
          continue;
        }
        scan(ctx, info, value, valuePath);
      }
    });
  }
}

function scan(ctx: Context, info: ScreenInfo, value: unknown, path: string): void {
  if (typeof value === "string") {
    checkString(ctx, info, value, path);
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => {
      scan(ctx, info, item, `${path}/${i}`);
    });
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      scan(ctx, info, child, `${path}/${escapePointer(key)}`);
    }
  }
}

function checkString(ctx: Context, info: ScreenInfo, text: string, path: string): void {
  const opts = { screen: info.id };
  switch (classifyValue(text)) {
    case "static":
      return;
    case "ref":
      checkRefs(ctx, info, extractRefs(text), path);
      return;
    case "mixed":
      ctx.r.error(
        "INVALID_DYNAMIC_VALUE",
        path,
        `"${truncate(text)}" mixes text and references; a dynamic value must be a single \${...}.`,
        {
          ...opts,
          hint: supports(ctx.version, "nestedExpressions")
            ? `Use a nested expression: \`'Hello ' \${data.name}\` (backticks included).`
            : "Compute the full string in the data model, or upgrade to Flow JSON 6.0 for nested expressions.",
        },
      );
      checkRefs(ctx, info, extractRefs(text), path);
      return;
    case "expression": {
      if (!supports(ctx.version, "nestedExpressions")) {
        ctx.r.error(
          "UNSUPPORTED_EXPRESSION",
          path,
          `Nested expressions require Flow JSON 6.0 (this Flow is ${ctx.version}).`,
          { ...opts, hint: 'Set "version" to "6.0" or later.' },
        );
      }
      const analyzed: AnalyzedExpression = analyzeExpression(text);
      for (const problem of analyzed.problems) {
        ctx.r.error("INVALID_EXPRESSION", path, problem, opts);
      }
      checkRefs(ctx, info, analyzed.refs, path);
      return;
    }
  }
}

function checkRefs(
  ctx: Context,
  info: ScreenInfo,
  refs: Array<{ raw: string; ref: ParsedRef | null }>,
  path: string,
): void {
  for (const { raw, ref } of refs) {
    if (!ref) {
      ctx.r.error("INVALID_REFERENCE", path, `"${raw}" is not a valid reference.`, {
        screen: info.id,
        // biome-ignore lint/suspicious/noTemplateCurlyInString: Flow JSON syntax, not a JS template.
        hint: "Use ${data.<field>}, ${form.<input>} or ${screen.<SCREEN_ID>.(data|form).<field>}.",
      });
      continue;
    }
    checkRef(ctx, info, ref, path);
  }
}

function checkRef(ctx: Context, info: ScreenInfo, ref: ParsedRef, path: string): void {
  const opts = { screen: info.id };
  let target = info;
  if (ref.screen !== undefined) {
    if (!supports(ctx.version, "globalRefs")) {
      ctx.r.error(
        "UNSUPPORTED_GLOBAL_REFERENCE",
        path,
        `Global reference "${ref.raw}" requires Flow JSON 4.0 (this Flow is ${ctx.version}).`,
        { ...opts, hint: 'Set "version" to "4.0" or later.' },
      );
    }
    const other = ctx.screens.get(ref.screen);
    if (!other) {
      const guess = suggest(ref.screen, ctx.screens.keys());
      ctx.r.error(
        "INVALID_REFERENCE",
        path,
        `"${ref.raw}" refers to screen "${ref.screen}", which does not exist.`,
        { ...opts, ...(guess && { hint: `Did you mean "${guess}"?` }) },
      );
      return;
    }
    target = other;
  }
  const where = target === info ? "this screen" : `screen "${target.id}"`;
  if (ref.scope === "data") {
    if (target.dataKeys.has(ref.field)) return;
    const guess = suggest(ref.field, target.dataKeys);
    ctx.r.error(
      "INVALID_DATA_REFERENCE",
      path,
      `"${ref.raw}" reads "${ref.field}", which is not declared in the "data" of ${where}.`,
      {
        ...opts,
        hint: guess ? `Did you mean "${guess}"?` : `Declare "${ref.field}" in the data model.`,
      },
    );
    return;
  }
  if (target.inputs.has(ref.field)) return;
  const guess = suggest(ref.field, target.inputs.keys());
  ctx.r.error(
    "INVALID_FORM_REFERENCE",
    path,
    `"${ref.raw}" reads input "${ref.field}", which does not exist on ${where}.`,
    { ...opts, ...(guess && { hint: `Did you mean "${guess}"?` }) },
  );
}

function truncate(text: string, max = 60): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
