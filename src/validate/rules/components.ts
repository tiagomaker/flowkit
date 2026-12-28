import { isPlainObject } from "../../flow/normalize.js";
import type { FlowComponent } from "../../flow/types.js";
import { gte, supports } from "../../flow/versions.js";
import { escapePointer, mutuallyExclusive, type Visit, walkScreen } from "../../flow/walk.js";
import { analyzeCondition, isDynamic } from "../bindings.js";
import {
  COMPONENTS,
  type ComponentSpec,
  getComponentSpec,
  isInput,
  MAX_COMPONENTS_PER_SCREEN,
  MAX_IMAGE_CAROUSELS_PER_FLOW,
  PICKERS,
  type PropSpec,
  SCREEN_LIMITS,
  SWITCH_FORBIDDEN,
} from "../components.js";
import {
  type Context,
  charLength,
  matchesType,
  type ScreenInfo,
  suggest,
  typeOf,
} from "../context.js";
import type { ReportOptions } from "../diagnostics.js";

const CONTAINERS = new Set(["Form", "If", "Switch"]);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_PROPS = ["min-date", "max-date", "init-value"];
const RANGES: Array<[string, string]> = [
  ["min-chars", "max-chars"],
  ["min-selected-items", "max-selected-items"],
  ["min-uploaded-photos", "max-uploaded-photos"],
  ["min-uploaded-documents", "max-uploaded-documents"],
  ["min-days", "max-days"],
  ["min-date", "max-date"],
];
const MAX_IF_DEPTH = 3;

export function checkComponents(ctx: Context): void {
  let carousels = 0;
  for (const info of ctx.list) {
    walkScreen(info.screen, info.index, (visit) => {
      checkComponent(ctx, info, visit);
      if (visit.node.type === "ImageCarousel") carousels++;
    });
    checkScreenCounts(ctx, info);
    checkForms(ctx, info);
    checkNavigationLists(ctx, info);
  }
  if (carousels > MAX_IMAGE_CAROUSELS_PER_FLOW) {
    ctx.r.error(
      "MAX_IMAGE_CAROUSEL_PER_FLOW",
      "/screens",
      `A Flow can have at most ${MAX_IMAGE_CAROUSELS_PER_FLOW} ImageCarousels (found ${carousels}).`,
    );
  }
}

function checkComponent(ctx: Context, info: ScreenInfo, visit: Visit): void {
  const { r } = ctx;
  const { node, path } = visit;
  const opts: ReportOptions = { screen: info.id };

  if (typeof node.type !== "string") {
    r.error("MISSING_REQUIRED_PROPERTY", `${path}/type`, "Every component needs a `type`.", opts);
    return;
  }
  const spec = getComponentSpec(node.type);
  if (!spec) {
    const near = suggest(node.type, Object.keys(COMPONENTS));
    r.error("UNKNOWN_COMPONENT", `${path}/type`, `Unknown component \`${node.type}\`.`, {
      ...opts,
      ...(near && { hint: `Did you mean \`${near}\`?` }),
    });
    return;
  }
  if (spec.since && !gte(ctx.version, spec.since)) {
    r.error(
      "UNSUPPORTED_COMPONENT",
      `${path}/type`,
      `${node.type} needs Flow JSON ${spec.since} (this Flow is ${ctx.version}).`,
      opts,
    );
  }

  checkParent(ctx, info, visit, spec);
  checkProps(ctx, info, node, path, spec);
  if (spec.items) checkItems(ctx, info, node, path, spec);
  checkSpecifics(ctx, info, visit);
}

/** Required, unknown and version-gated properties, plus static value checks. */
function checkProps(
  ctx: Context,
  info: ScreenInfo,
  node: FlowComponent,
  path: string,
  spec: ComponentSpec,
): void {
  const { r } = ctx;
  const opts: ReportOptions = { screen: info.id };

  for (const req of spec.required) {
    const name = typeof req === "string" ? req : req.name;
    if (typeof req !== "string" && !gte(ctx.version, req.since)) continue;
    if (node[name] === undefined) {
      r.error(
        "MISSING_REQUIRED_PROPERTY",
        `${path}/${escapePointer(name)}`,
        `${node.type} requires \`${name}\`.`,
        opts,
      );
    }
  }

  for (const [key, value] of Object.entries(node)) {
    const propPath = `${path}/${escapePointer(key)}`;
    const prop = spec.props[key];
    if (!prop) {
      const near = suggest(key, Object.keys(spec.props));
      r.warn("UNKNOWN_PROPERTY", propPath, `${node.type} has no property \`${key}\`.`, {
        ...opts,
        ...(near && { hint: `Did you mean \`${near}\`?` }),
      });
      continue;
    }
    if (prop.since && !gte(ctx.version, prop.since)) {
      r.error(
        "UNSUPPORTED_PROPERTY",
        propPath,
        `\`${key}\` on ${node.type} needs Flow JSON ${prop.since}.`,
        opts,
      );
    }
    // The per-date form has its own check in checkSpecifics.
    if (isRangeRequired(node, key, value)) continue;
    if (prop.linesWith && node[prop.linesWith] && Array.isArray(value)) {
      checkLines(ctx, info, value, prop, propPath, `\`${key}\``);
      continue;
    }
    checkValue(ctx, info, value, prop, propPath, `\`${key}\``);
  }
}

/** The keys of a value set per date on a CalendarPicker in range mode. */
const RANGE_DATES = ["start-date", "end-date"];

/** `required: { "start-date": true, "end-date": false }` on a CalendarPicker in range mode. */
function isRangeRequired(node: FlowComponent, key: string, value: unknown): boolean {
  return (
    node.type === "CalendarPicker" &&
    node.mode === "range" &&
    key === "required" &&
    isPlainObject(value)
  );
}

/** Type, enum, length and range checks for a static value. Dynamic values are skipped. */
function checkValue(
  ctx: Context,
  info: ScreenInfo,
  value: unknown,
  prop: PropSpec,
  path: string,
  label: string,
): void {
  if (isDynamic(value)) return;
  const { r } = ctx;
  const opts: ReportOptions = { screen: info.id };

  if (prop.type && !matchesType(value, prop.type)) {
    r.error(
      "INVALID_PROPERTY_TYPE",
      path,
      `${label} must be ${article(prop.type)}, got ${typeOf(value)}.`,
      opts,
    );
    return;
  }
  if (prop.enum && typeof value === "string" && !prop.enum.includes(value)) {
    const near = suggest(value, prop.enum);
    r.error(
      "INVALID_PROPERTY_VALUE",
      path,
      `${label} must be one of ${prop.enum.map((v) => `"${v}"`).join(", ")}.`,
      { ...opts, ...(near && { hint: `Did you mean "${near}"?` }) },
    );
  }
  if (prop.maxLength !== undefined && typeof value === "string") {
    const length = charLength(value);
    if (length > prop.maxLength) {
      r.error(
        "MAX_LENGTH_EXCEEDED",
        path,
        `${label} is ${length} characters; the limit is ${prop.maxLength}.`,
        opts,
      );
    }
  }
  if (typeof value === "number") {
    if (prop.min !== undefined && value < prop.min) {
      r.error("INVALID_PROPERTY_VALUE", path, `${label} must be at least ${prop.min}.`, opts);
    }
    if (prop.max !== undefined && value > prop.max) {
      r.error("INVALID_PROPERTY_VALUE", path, `${label} must be at most ${prop.max}.`, opts);
    }
  }
}

/** Markdown sent as an array of strings: each line is a string, and the limit is for them all. */
function checkLines(
  ctx: Context,
  info: ScreenInfo,
  lines: unknown[],
  prop: PropSpec,
  path: string,
  label: string,
): void {
  const { maxLength: _, ...line } = prop;
  lines.forEach((value, i) => {
    checkValue(ctx, info, value, line, `${path}/${i}`, `Each line of ${label}`);
  });
  if (lines.every((value) => typeof value === "string" && !isDynamic(value))) {
    checkValue(ctx, info, lines.join("\n"), prop, path, label);
  }
}

function article(type: string): string {
  return /^[aeiou]/.test(type) ? `an ${type}` : `a ${type}`;
}

/** `data-source`, `list-items` and `images`: counts, required fields, field values, unique ids. */
function checkItems(
  ctx: Context,
  info: ScreenInfo,
  node: FlowComponent,
  path: string,
  spec: ComponentSpec,
): void {
  const items = spec.items;
  if (!items) return;
  const { r } = ctx;
  const opts: ReportOptions = { screen: info.id };
  const list = node[items.prop];
  const listPath = `${path}/${escapePointer(items.prop)}`;
  if (list === undefined || isDynamic(list)) return;
  if (!Array.isArray(list)) {
    r.error(
      "INVALID_PROPERTY_TYPE",
      listPath,
      `\`${items.prop}\` must be an array or a \${data...} reference.`,
      opts,
    );
    return;
  }

  let max = items.max;
  if (
    node.type === "Dropdown" &&
    list.some((item) => isPlainObject(item) && item.image !== undefined)
  ) {
    max = 100;
  }
  if (list.length < items.min) {
    r.error(
      "MIN_ITEMS_REQUIRED",
      listPath,
      `${node.type} needs at least ${items.min} item${items.min === 1 ? "" : "s"} in \`${items.prop}\`.`,
      opts,
    );
  }
  if (list.length > max) {
    r.error(
      "MAX_ITEMS_EXCEEDED",
      listPath,
      `${node.type} accepts at most ${max} items in \`${items.prop}\` (found ${list.length}).`,
      opts,
    );
  }

  const ids = new Map<string, number>();
  list.forEach((item, i) => {
    const itemPath = `${listPath}/${i}`;
    if (!isPlainObject(item)) {
      r.error("INVALID_PROPERTY_TYPE", itemPath, "Each item must be an object.", opts);
      return;
    }
    for (const field of items.required) {
      if (item[field] === undefined) {
        r.error(
          "MISSING_REQUIRED_PROPERTY",
          `${itemPath}/${escapePointer(field)}`,
          `Item ${i} of \`${items.prop}\` requires \`${field}\`.`,
          opts,
        );
      }
    }
    for (const [key, value] of Object.entries(item)) {
      const fieldPath = `${itemPath}/${escapePointer(key)}`;
      const field = items.fields[key];
      if (!field) {
        r.warn(
          "UNKNOWN_PROPERTY",
          fieldPath,
          `Items of ${node.type} have no field \`${key}\`.`,
          opts,
        );
        continue;
      }
      if (field.since && !gte(ctx.version, field.since)) {
        r.error(
          "UNSUPPORTED_PROPERTY",
          fieldPath,
          `\`${key}\` on items needs Flow JSON ${field.since}.`,
          opts,
        );
      }
      checkValue(ctx, info, value, field, fieldPath, `\`${key}\``);
    }
    if (typeof item.id === "string") {
      const first = ids.get(item.id);
      if (first !== undefined) {
        r.error(
          "DUPLICATE_ITEM_IDS",
          `${itemPath}/id`,
          `Item id "${item.id}" is already used by item ${first}.`,
          opts,
        );
      } else {
        ids.set(item.id, i);
      }
    }
  });
}

/** Where a component sits: inside `If`/`Switch`, nesting depth and nested forms. */
function checkParent(ctx: Context, info: ScreenInfo, visit: Visit, spec: ComponentSpec): void {
  const { r } = ctx;
  const { node, path } = visit;
  const opts: ReportOptions = { screen: info.id };
  const parent = visit.parents.at(-1);

  if (node.type === "Form" && visit.form) {
    r.error("INVALID_FORM_NESTING", path, "A Form cannot contain another Form.", opts);
  }
  if (node.type === "If" && visit.ifDepth >= MAX_IF_DEPTH) {
    r.error(
      "MAX_IF_NESTING_EXCEEDED",
      path,
      `If components can be nested at most ${MAX_IF_DEPTH} levels deep.`,
      opts,
    );
  }
  if (!parent || (parent.type !== "If" && parent.type !== "Switch")) return;

  const allowed =
    spec.conditional === true ||
    (typeof spec.conditional === "string" && gte(ctx.version, spec.conditional));
  if (!allowed || (parent.type === "Switch" && SWITCH_FORBIDDEN.has(node.type))) {
    r.error(
      "INVALID_CONDITIONAL_CHILD",
      path,
      `${node.type} cannot be placed inside ${parent.type}.`,
      {
        ...opts,
        ...(typeof spec.conditional === "string" && {
          hint: `Allowed from Flow JSON ${spec.conditional}.`,
        }),
      },
    );
  }
}

function hasFooter(list: unknown): boolean {
  if (!Array.isArray(list)) return false;
  return list.some((child) => {
    if (!isPlainObject(child)) return false;
    if (child.type === "Footer") return true;
    if (child.type === "If") return hasFooter(child.then) || hasFooter(child.else);
    if (child.type === "Switch" && isPlainObject(child.cases)) {
      return Object.values(child.cases).some(hasFooter);
    }
    return false;
  });
}

/** Rules specific to one component type. */
function checkSpecifics(ctx: Context, info: ScreenInfo, visit: Visit): void {
  const { r } = ctx;
  const { node, path } = visit;
  const opts: ReportOptions = { screen: info.id };

  switch (node.type) {
    case "If": {
      if (Array.isArray(node.then) && node.then.length === 0) {
        r.error("EMPTY_CONDITIONAL_BRANCH", `${path}/then`, "`then` cannot be empty.", opts);
      }
      if (typeof node.condition === "string") {
        for (const problem of analyzeCondition(node.condition).problems) {
          r.error("INVALID_CONDITION", `${path}/condition`, problem, opts);
        }
      } else if (node.condition !== undefined && typeof node.condition !== "boolean") {
        r.error(
          "INVALID_CONDITION",
          `${path}/condition`,
          "`condition` must be a string or boolean.",
          opts,
        );
      }
      const thenFooter = hasFooter(node.then);
      const elseFooter = hasFooter(node.else);
      if (thenFooter !== elseFooter) {
        r.error(
          "MISSING_FOOTER_IN_IF_ELSE_BRANCHES",
          path,
          "When one branch of an If has a Footer, the other branch needs one too.",
          { ...opts, hint: "Add an `else` branch with its own Footer." },
        );
      }
      break;
    }
    case "Switch": {
      if (!isPlainObject(node.cases)) break;
      const cases = Object.entries(node.cases);
      if (cases.length === 0) {
        r.error("EMPTY_CONDITIONAL_BRANCH", `${path}/cases`, "`cases` cannot be empty.", opts);
      }
      for (const [key, list] of cases) {
        if (!Array.isArray(list)) {
          r.error(
            "INVALID_PROPERTY_TYPE",
            `${path}/cases/${escapePointer(key)}`,
            `Case "${key}" must be an array of components.`,
            opts,
          );
        }
      }
      const withFooter = cases.filter(([, list]) => hasFooter(list)).length;
      if (withFooter > 0 && withFooter < cases.length) {
        r.error(
          "MISSING_FOOTER_IN_SWITCH_BRANCHES",
          path,
          "When one case of a Switch has a Footer, every case needs one.",
          opts,
        );
      }
      break;
    }
    case "TextInput": {
      if (typeof node.pattern === "string" && !isDynamic(node.pattern)) {
        try {
          new RegExp(node.pattern);
        } catch {
          r.error(
            "INVALID_PATTERN",
            `${path}/pattern`,
            "`pattern` is not a valid regular expression.",
            opts,
          );
        }
      }
      break;
    }
    case "Footer": {
      const left = node["left-caption"] !== undefined;
      const right = node["right-caption"] !== undefined;
      const center = node["center-caption"] !== undefined;
      if ((center && (left || right)) || left !== right) {
        r.error(
          "INVALID_DEPENDENCIES",
          path,
          "Use `left-caption` with `right-caption`, or `center-caption` alone.",
          opts,
        );
      }
      break;
    }
    case "NavigationList":
      checkNavigationListItems(ctx, info, node, path);
      break;
    case "CalendarPicker": {
      if (!isRangeRequired(node, "required", node.required)) break;
      for (const [key, value] of Object.entries(node.required as Record<string, unknown>)) {
        const at = `${path}/required/${escapePointer(key)}`;
        if (!RANGE_DATES.includes(key)) {
          // A misspelt key would leave that date optional without a word.
          const near = suggest(key, RANGE_DATES);
          r.warn(
            "UNKNOWN_PROPERTY",
            at,
            `\`required\` takes \`start-date\` and \`end-date\`, not \`${key}\`.`,
            { ...opts, ...(near && { hint: `Did you mean \`${near}\`?` }) },
          );
        } else if (typeof value !== "boolean" && !isDynamic(value)) {
          r.error(
            "INVALID_PROPERTY_TYPE",
            at,
            `\`required.${key}\` must be a boolean, got ${typeOf(value)}.`,
            opts,
          );
        }
      }
      break;
    }
  }

  if (
    supports(ctx.version, "isoDates") &&
    (node.type === "DatePicker" || node.type === "CalendarPicker")
  ) {
    for (const key of DATE_PROPS) {
      const value = node[key];
      if (typeof value === "string" && !isDynamic(value) && !ISO_DATE.test(value)) {
        r.error(
          "INVALID_DATE_FORMAT",
          `${path}/${key}`,
          `\`${key}\` must be a date in YYYY-MM-DD format from Flow JSON 5.0.`,
          opts,
        );
      }
    }
  }

  for (const [minKey, maxKey] of RANGES) {
    const min = node[minKey];
    const max = node[maxKey];
    const comparable =
      (typeof min === "number" && typeof max === "number") ||
      (typeof min === "string" &&
        typeof max === "string" &&
        ISO_DATE.test(min) &&
        ISO_DATE.test(max));
    if (comparable && (min as number | string) > (max as number | string)) {
      r.error(
        "INVALID_RANGE",
        `${path}/${minKey}`,
        `\`${minKey}\` is greater than \`${maxKey}\`.`,
        opts,
      );
    }
  }
}

function checkNavigationListItems(
  ctx: Context,
  info: ScreenInfo,
  node: FlowComponent,
  path: string,
): void {
  const { r } = ctx;
  const opts: ReportOptions = { screen: info.id };
  const items = node["list-items"];
  if (!Array.isArray(items)) return;
  const large = node["media-size"] === "large";
  const componentAction = node["on-click-action"] !== undefined;
  let badges = 0;

  const limits = (value: unknown, fields: Record<string, number>, at: string) => {
    if (!isPlainObject(value)) return;
    for (const [field, max] of Object.entries(fields)) {
      const text = value[field];
      if (typeof text === "string" && !isDynamic(text) && charLength(text) > max) {
        r.error(
          "MAX_LENGTH_EXCEEDED",
          `${at}/${field}`,
          `\`${field}\` is limited to ${max} characters.`,
          opts,
        );
      }
    }
  };

  items.forEach((item, i) => {
    if (!isPlainObject(item)) return;
    const at = `${path}/list-items/${i}`;
    limits(
      item["main-content"],
      { title: 30, description: 20, metadata: 80 },
      `${at}/main-content`,
    );
    limits(item.end, { title: 10, description: 10, metadata: 10 }, `${at}/end`);
    if (item.badge !== undefined) badges++;
    if (item.end !== undefined && large) {
      r.error(
        "INVALID_DEPENDENCIES",
        `${at}/end`,
        '`end` cannot be used when `media-size` is "large".',
        opts,
      );
    }
    if (Array.isArray(item.tags)) {
      if (item.tags.length > 3) {
        r.error("MAX_ITEMS_EXCEEDED", `${at}/tags`, "An item can have at most 3 tags.", opts);
      }
      item.tags.forEach((tag, t) => {
        if (typeof tag === "string" && !isDynamic(tag) && charLength(tag) > 15) {
          r.error(
            "MAX_LENGTH_EXCEEDED",
            `${at}/tags/${t}`,
            "Tags are limited to 15 characters.",
            opts,
          );
        }
      });
    }
    if (componentAction && item["on-click-action"] !== undefined) {
      r.error(
        "INVALID_DEPENDENCIES",
        `${at}/on-click-action`,
        "Set `on-click-action` on the NavigationList or on its items, not both.",
        opts,
      );
    }
  });
  if (badges > 1) {
    r.error(
      "MAX_BADGES_EXCEEDED",
      `${path}/list-items`,
      "Only one item of a NavigationList can have a badge.",
      opts,
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Worst-case counts: a conditional contributes the largest of its branches.

type Counts = Map<string, number>;

function merge(into: Counts, from: Counts, mode: "sum" | "max"): void {
  for (const [type, n] of from) {
    const current = into.get(type) ?? 0;
    into.set(type, mode === "sum" ? current + n : Math.max(current, n));
  }
}

function countList(list: unknown): Counts {
  const counts: Counts = new Map();
  if (!Array.isArray(list)) return counts;
  for (const child of list) {
    if (!isPlainObject(child) || typeof child.type !== "string") continue;
    const own: Counts = new Map();
    if (child.type === "If") {
      merge(own, countList(child.then), "max");
      merge(own, countList(child.else), "max");
    } else if (child.type === "Switch") {
      if (isPlainObject(child.cases)) {
        for (const branch of Object.values(child.cases)) merge(own, countList(branch), "max");
      }
    } else {
      own.set(child.type, 1);
      if (child.type === "Form") merge(own, countList(child.children), "sum");
    }
    merge(counts, own, "sum");
  }
  return counts;
}

function checkScreenCounts(ctx: Context, info: ScreenInfo): void {
  const { r } = ctx;
  const opts: ReportOptions = { screen: info.id };
  const at = `${info.path}/layout/children`;
  const counts = countList(info.screen.layout?.children);

  let total = 0;
  for (const [type, n] of counts) if (!CONTAINERS.has(type)) total += n;
  if (total > MAX_COMPONENTS_PER_SCREEN) {
    r.error(
      "MAX_COMPONENTS_PER_SCREEN",
      at,
      `A screen can render at most ${MAX_COMPONENTS_PER_SCREEN} components (found ${total}).`,
      opts,
    );
  }
  for (const [type, limit] of Object.entries(SCREEN_LIMITS)) {
    const n = counts.get(type) ?? 0;
    if (n > limit.max) {
      r.error(limit.code, at, `A screen can have at most ${limit.max} ${type} (found ${n}).`, opts);
    }
  }
  const photos = counts.get("PhotoPicker") ?? 0;
  const documents = counts.get("DocumentPicker") ?? 0;
  if (photos > 0 && documents > 0) {
    r.error(
      "INVALID_PICKER_COMBINATION",
      at,
      "PhotoPicker and DocumentPicker cannot be used on the same screen.",
      opts,
    );
  } else if (photos > 1 || documents > 1) {
    r.error("MAX_PICKERS_PER_SCREEN", at, "A screen can have only one media picker.", opts);
  }
}

// ---------------------------------------------------------------------------------------------
// Forms

function checkForms(ctx: Context, info: ScreenInfo): void {
  const { r } = ctx;
  const opts: ReportOptions = { screen: info.id };
  const hasForm = info.formInputs.size > 0;
  const formRequired = !supports(ctx.version, "optionalForm");
  const byName = new Map<string, Visit>();

  walkScreen(info.screen, info.index, (visit) => {
    const { node, path } = visit;
    if (!isInput(node.type)) return;
    if (!visit.form && (formRequired || hasForm)) {
      r.error(
        "COMPONENTS_OUTSIDE_FORM",
        path,
        formRequired
          ? `${node.type} must be inside a Form before Flow JSON 4.0.`
          : `${node.type} is outside the screen's Form; once a screen has a Form, every input belongs in it.`,
        opts,
      );
    }
    if (typeof node.name !== "string" || isDynamic(node.name)) return;
    const first = byName.get(node.name);
    if (first && !mutuallyExclusive(first.branches, visit.branches)) {
      r.error(
        "DUPLICATE_FORM_COMPONENT_NAMES",
        `${path}/name`,
        `Another input on this screen is already named \`${node.name}\`.`,
        opts,
      );
    } else if (!first) {
      byName.set(node.name, visit);
    }
    if (visit.form && (node["init-value"] !== undefined || node["error-message"] !== undefined)) {
      r.warn(
        "FORM_PROPERTY_ON_COMPONENT",
        path,
        `Inside a Form, set initial values and errors through the Form's \`init-values\` and \`error-messages\`.`,
        opts,
      );
    }
  });

  for (const [form, inputs] of info.formInputs) {
    for (const key of ["init-values", "error-messages"] as const) {
      const value = form[key];
      if (value === undefined || isDynamic(value)) continue;
      const path = findFormPath(info, form, key);
      if (!isPlainObject(value)) {
        r.error(
          "INVALID_PROPERTY_TYPE",
          path,
          `\`${key}\` must be an object or a \${data...} reference.`,
          opts,
        );
        continue;
      }
      for (const name of Object.keys(value)) {
        const input = inputs.get(name);
        const at = `${path}/${escapePointer(name)}`;
        if (!input) {
          const near = suggest(name, inputs.keys());
          r.error("UNKNOWN_FIELD", at, `The Form has no input named \`${name}\`.`, {
            ...opts,
            ...(near && { hint: `Did you mean \`${near}\`?` }),
          });
        } else if (key === "init-values" && PICKERS.has(input.type)) {
          r.error(
            "NATIVE_COMPONENT_IN_FORM_INIT_VALUES",
            at,
            `${input.type} cannot have an initial value.`,
            opts,
          );
        }
      }
    }
  }
}

function findFormPath(info: ScreenInfo, form: FlowComponent, key: string): string {
  let found = `${info.path}/layout`;
  walkScreen(info.screen, info.index, ({ node, path }) => {
    if (node === form) found = path;
  });
  return `${found}/${key}`;
}

// ---------------------------------------------------------------------------------------------
// NavigationList placement

function checkNavigationLists(ctx: Context, info: ScreenInfo): void {
  const lists: Visit[] = [];
  const others: Visit[] = [];
  walkScreen(info.screen, info.index, (visit) => {
    if (visit.node.type === "NavigationList") lists.push(visit);
    else others.push(visit);
  });
  if (lists.length === 0) return;
  const opts: ReportOptions = { screen: info.id };
  for (const list of lists) {
    if (info.terminal) {
      ctx.r.error(
        "NAVIGATION_LIST_ON_TERMINAL_SCREEN",
        list.path,
        "NavigationList cannot be used on a terminal screen.",
        opts,
      );
    }
  }
  const first = others[0];
  if (first) {
    ctx.r.error(
      "INVALID_NAVIGATION_LIST_SCREEN",
      first.path,
      `A screen with a NavigationList cannot have other components (found ${first.node.type}).`,
      opts,
    );
  }
}
