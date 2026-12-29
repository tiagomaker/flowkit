import { isPlainObject } from "../../flow/normalize.js";
import type { FlowComponent } from "../../flow/types.js";
import { gte } from "../../flow/versions.js";
import { collectActions, escapePointer, type FoundAction } from "../../flow/walk.js";
import { extractRefs } from "../bindings.js";
import { type AllowedAction, getComponentSpec, PICKERS } from "../components.js";
import { type Context, type ScreenInfo, suggest } from "../context.js";

const ACTION_NAMES = ["navigate", "complete", "data_exchange", "update_data", "open_url"];
const MAX_UPLOADED: Record<string, string> = {
  PhotoPicker: "max-uploaded-photos",
  DocumentPicker: "max-uploaded-documents",
};
const DEFAULT_MAX_UPLOADED = 30;

export function checkActions(ctx: Context): void {
  for (const info of ctx.list) {
    for (const found of collectActions(info.screen, info.index)) checkAction(ctx, info, found);
  }
}

function checkAction(ctx: Context, info: ScreenInfo, found: FoundAction): void {
  const { action, prop, path } = found;
  const opts = { screen: info.id };
  const name = action.name as unknown;
  if (typeof name !== "string") {
    ctx.r.error("INVALID_ACTION", path, `The action in "${prop}" has no "name".`, opts);
    return;
  }
  if (!ACTION_NAMES.includes(name)) {
    const guess = suggest(name, ACTION_NAMES);
    ctx.r.error("INVALID_ACTION", `${path}/name`, `Unknown action "${name}".`, {
      ...opts,
      hint: guess ? `Did you mean "${guess}"?` : `Use one of: ${ACTION_NAMES.join(", ")}.`,
    });
    return;
  }
  checkAllowed(ctx, info, found, name);

  if (action.payload !== undefined && !isPlainObject(action.payload)) {
    ctx.r.error(
      "INVALID_ACTION_PAYLOAD",
      `${path}/payload`,
      "An action payload must be an object.",
      opts,
    );
  }

  switch (name) {
    case "navigate":
      checkNavigate(ctx, info, found);
      break;
    case "complete":
      if (!info.terminal) {
        ctx.r.error(
          "INVALID_COMPLETE_ACTION",
          path,
          `"complete" can only be used on a terminal screen; "${info.id}" is not terminal.`,
          {
            ...opts,
            hint: 'Mark the screen with "terminal": true, or navigate to a terminal screen.',
          },
        );
      }
      break;
    case "data_exchange":
      if (!ctx.endpoint) {
        ctx.r.error(
          "MISSING_ENDPOINT",
          path,
          '"data_exchange" needs an endpoint, but the Flow has no "data_api_version".',
          { ...opts, hint: 'Set "data_api_version" and a "routing_model", or use "navigate".' },
        );
      }
      break;
    case "update_data":
      checkUpdateData(ctx, info, found);
      break;
    case "open_url":
      if (typeof action.url !== "string" || action.url === "") {
        ctx.r.error("INVALID_OPEN_URL_ACTION", path, '"open_url" requires a "url".', opts);
      }
      if (action.payload !== undefined) {
        ctx.r.error(
          "INVALID_OPEN_URL_ACTION",
          `${path}/payload`,
          '"open_url" does not take a payload.',
          opts,
        );
      }
      break;
  }
  checkPickerRefs(ctx, info, found, name);
}

/** The action must be one the component accepts for that property, in this version. */
function checkAllowed(ctx: Context, info: ScreenInfo, found: FoundAction, name: string): void {
  const type = found.component.type;
  const spec = getComponentSpec(type);
  if (!spec) return; // unknown components are reported by the component rules
  const table = found.item ? spec.items?.actions : spec.actions;
  const allowed: AllowedAction[] | undefined = table?.[found.prop];
  const where = found.item ? `items of ${type}` : type;
  if (!allowed) {
    // The property itself is reported as unknown/unsupported by the component rules.
    return;
  }
  const match = allowed.find((a) => a.name === name);
  if (!match) {
    ctx.r.error(
      "INVALID_ACTION",
      `${found.path}/name`,
      `"${name}" is not allowed in "${found.prop}" of ${where}.`,
      { screen: info.id, hint: `Allowed: ${allowed.map((a) => a.name).join(", ")}.` },
    );
    return;
  }
  if (match.since && !gte(ctx.version, match.since)) {
    ctx.r.error(
      "UNSUPPORTED_ACTION",
      `${found.path}/name`,
      `"${name}" in "${found.prop}" of ${where} requires Flow JSON ${match.since} (this Flow is ${ctx.version}).`,
      { screen: info.id, hint: `Set "version" to "${match.since}" or later.` },
    );
  }
}

function checkNavigate(ctx: Context, info: ScreenInfo, found: FoundAction): void {
  const { action, path } = found;
  const opts = { screen: info.id };
  const next = action.next as unknown;
  if (!isPlainObject(next) || typeof next.name !== "string") {
    ctx.r.error(
      "INVALID_NAVIGATE_ACTION_NEXT_SCREEN_NAME",
      `${path}/next`,
      '"navigate" requires "next": { "type": "screen", "name": "<SCREEN_ID>" }.',
      opts,
    );
    return;
  }
  if (next.type !== undefined && next.type !== "screen") {
    ctx.r.error(
      "INVALID_NAVIGATE_ACTION",
      `${path}/next/type`,
      'The "next.type" must be "screen".',
      opts,
    );
  }
  const target = ctx.screens.get(next.name);
  if (!target) {
    const guess = suggest(next.name, ctx.screens.keys());
    ctx.r.error(
      "INVALID_NAVIGATE_ACTION_NEXT_SCREEN_NAME",
      `${path}/next/name`,
      `"navigate" points to "${next.name}", which is not a screen of this Flow.`,
      { ...opts, ...(guess && { hint: `Did you mean "${guess}"?` }) },
    );
  } else if (target === info) {
    ctx.r.error(
      "INVALID_NAVIGATE_ACTION_NEXT_SCREEN_NAME",
      `${path}/next/name`,
      "Same screen navigation is not allowed.",
      opts,
    );
  }
  if (info.terminal && found.component.type === "Footer") {
    ctx.r.error(
      "INVALID_NAVIGATE_ACTION",
      path,
      `The Footer of terminal screen "${info.id}" cannot use "navigate".`,
      { ...opts, hint: 'Use "complete" to end the Flow, or make the screen non-terminal.' },
    );
  }
  if (target && target !== info && isPlainObject(action.payload)) {
    for (const key of Object.keys(action.payload)) {
      if (target.dataKeys.has(key)) continue;
      const guess = suggest(key, target.dataKeys);
      ctx.r.error(
        "INVALID_NAVIGATE_ACTION_PAYLOAD",
        `${path}/payload/${escapePointer(key)}`,
        `"${key}" is not declared in the "data" of screen "${target.id}".`,
        {
          ...opts,
          hint: guess
            ? `Did you mean "${guess}"?`
            : `Declare "${key}" in the data model of "${target.id}".`,
        },
      );
    }
  }
}

function checkUpdateData(ctx: Context, info: ScreenInfo, found: FoundAction): void {
  const { action, path } = found;
  if (!isPlainObject(action.payload)) {
    ctx.r.error("INVALID_ACTION_PAYLOAD", path, '"update_data" requires a payload.', {
      screen: info.id,
    });
    return;
  }
  for (const key of Object.keys(action.payload)) {
    if (info.dataKeys.has(key)) continue;
    const guess = suggest(key, info.dataKeys);
    ctx.r.error(
      "INVALID_ACTION_PAYLOAD_PROPERTY",
      `${path}/payload/${escapePointer(key)}`,
      `"update_data" sets "${key}", which is not declared in the "data" of screen "${info.id}".`,
      {
        screen: info.id,
        hint: guess ? `Did you mean "${guess}"?` : `Declare "${key}" in the screen data model.`,
      },
    );
  }
}

/** Media pickers: never in navigate, top-level only, and at most one file with complete. */
function checkPickerRefs(ctx: Context, info: ScreenInfo, found: FoundAction, name: string): void {
  if (!isPlainObject(found.action.payload)) return;
  const pickers = new Map<string, FlowComponent>();
  for (const [inputName, node] of info.inputs) {
    if (PICKERS.has(node.type)) pickers.set(inputName, node);
  }
  if (pickers.size === 0) return;
  const opts = { screen: info.id };
  const visit = (value: unknown, path: string, topLevel: boolean): void => {
    if (typeof value === "string") {
      for (const { ref } of extractRefs(value)) {
        if (ref?.scope !== "form" || ref.screen !== undefined) continue;
        const picker = pickers.get(ref.field);
        if (!picker) continue;
        if (name === "navigate") {
          ctx.r.error(
            "INVALID_NAVIGATE_ACTION_PAYLOAD",
            path,
            `${picker.type} "${ref.field}" cannot be sent in a "navigate" payload.`,
            { ...opts, hint: 'Send media with "data_exchange" or "complete".' },
          );
          continue;
        }
        if (!topLevel || value !== ref.raw) {
          ctx.r.error(
            "INVALID_ACTION_PAYLOAD",
            path,
            `${picker.type} "${ref.field}" must be a top-level payload value on its own.`,
            { ...opts, hint: `Use "${ref.field}": "${ref.raw}".` },
          );
        }
        if (name === "complete") {
          const prop = MAX_UPLOADED[picker.type] as string;
          const max = picker[prop] ?? DEFAULT_MAX_UPLOADED;
          if (typeof max === "number" && max > 1) {
            ctx.r.error(
              "INVALID_COMPLETE_ACTION",
              path,
              `${picker.type} "${ref.field}" in a "complete" payload must set "${prop}" to 1 (it allows ${max}).`,
              { ...opts, hint: `Set "${prop}": 1, or send the files with "data_exchange".` },
            );
          }
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => {
        visit(v, `${path}/${i}`, false);
      });
    } else if (isPlainObject(value)) {
      for (const [k, v] of Object.entries(value)) visit(v, `${path}/${escapePointer(k)}`, false);
    }
  };
  for (const [key, value] of Object.entries(found.action.payload)) {
    visit(value, `${found.path}/payload/${escapePointer(key)}`, true);
  }
}
