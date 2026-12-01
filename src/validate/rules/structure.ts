import { isPlainObject } from "../../flow/normalize.js";
import {
  DATA_API_VERSIONS,
  gte,
  isKnownVersion,
  isPublishableVersion,
  supports,
} from "../../flow/versions.js";
import { escapePointer, walkScreen } from "../../flow/walk.js";
import { type Context, matchesType, type ScreenInfo, suggest, typeOf } from "../context.js";

const TOP_LEVEL_KEYS = ["version", "data_api_version", "routing_model", "screens"];
const SCREEN_KEYS = [
  "id",
  "title",
  "terminal",
  "success",
  "data",
  "layout",
  "refresh_on_back",
  "sensitive",
];
const DATA_TYPES = ["string", "number", "integer", "boolean", "object", "array"];

const MAX_SCREENS = 100;
const MAX_FLOW_BYTES = 10 * 1024 * 1024;
const SCREEN_ID = /^[A-Za-z_]+$/;

/** Top-level keys, version and endpoint settings. */
export function checkTopLevel(ctx: Context): void {
  const { r, flow } = ctx;

  for (const key of Object.keys(flow)) {
    if (key === "data_channel_uri") {
      if (gte(ctx.version, "3.0")) {
        r.error(
          "INVALID_PROPERTY_KEY",
          "/data_channel_uri",
          "`data_channel_uri` was removed in Flow JSON 3.0.",
          { hint: "Set the endpoint URI on the Flow itself (`endpoint_uri` in the Graph API)." },
        );
      }
      continue;
    }
    if (!TOP_LEVEL_KEYS.includes(key)) {
      const near = suggest(key, TOP_LEVEL_KEYS);
      r.warn(
        "UNKNOWN_PROPERTY",
        `/${escapePointer(key)}`,
        `Unknown top-level property \`${key}\`.`,
        {
          ...(near && { hint: `Did you mean \`${near}\`?` }),
        },
      );
    }
  }

  if (flow.version === undefined) {
    r.error("MISSING_REQUIRED_PROPERTY", "/version", "`version` is required.");
  } else if (typeof flow.version !== "string") {
    r.error("INVALID_PROPERTY_TYPE", "/version", '`version` must be a string such as "7.3".');
  } else if (!isKnownVersion(flow.version)) {
    r.warn(
      "UNKNOWN_VERSION",
      "/version",
      `flowkit does not know Flow JSON version ${flow.version}; checks run against ${ctx.version}.`,
    );
  } else if (!isPublishableVersion(flow.version)) {
    r.warn(
      "VERSION_NOT_PUBLISHABLE",
      "/version",
      `Flow JSON ${flow.version} is frozen: WhatsApp no longer accepts new Flows on it.`,
      { hint: "Move to a current version (7.3 at the time of writing)." },
    );
  }

  const api = flow.data_api_version;
  if (api !== undefined && !(DATA_API_VERSIONS as readonly unknown[]).includes(api)) {
    r.error(
      "INVALID_PROPERTY_VALUE",
      "/data_api_version",
      `\`data_api_version\` must be one of ${DATA_API_VERSIONS.join(", ")}.`,
    );
  }
  if (api !== undefined && flow.routing_model === undefined) {
    r.error(
      "MISSING_REQUIRED_PROPERTY",
      "/routing_model",
      "`routing_model` is required when `data_api_version` is set.",
      { hint: "List, for every screen, the screens it can lead to." },
    );
  }
  // Flows without an endpoint may declare a routing_model too (Meta's own examples do); it is
  // then checked like any other.
  if (flow.routing_model !== undefined && !isPlainObject(flow.routing_model)) {
    r.error("INVALID_PROPERTY_TYPE", "/routing_model", "`routing_model` must be an object.");
  }

  if (!Array.isArray(flow.screens)) {
    r.error("MISSING_REQUIRED_PROPERTY", "/screens", "`screens` must be a non-empty array.");
  } else if (flow.screens.length === 0) {
    r.error("MISSING_REQUIRED_PROPERTY", "/screens", "A Flow needs at least one screen.");
  } else if (flow.screens.length > MAX_SCREENS) {
    r.error(
      "MAX_SCREENS_EXCEEDED",
      "/screens",
      `A Flow can have at most ${MAX_SCREENS} screens (found ${flow.screens.length}).`,
    );
  }

  const bytes = Buffer.byteLength(JSON.stringify(flow));
  if (bytes > MAX_FLOW_BYTES) {
    r.error("FLOW_JSON_TOO_LARGE", "", `Flow JSON is ${bytes} bytes; the limit is 10 MB.`);
  }
}

/** Screen properties, ids, terminal screens and data declarations. */
export function checkScreens(ctx: Context): void {
  const { r, flow } = ctx;
  const seen = new Map<string, number>();

  if (Array.isArray(flow.screens)) {
    flow.screens.forEach((screen, i) => {
      if (!isPlainObject(screen)) {
        r.error("INVALID_PROPERTY_TYPE", `/screens/${i}`, "Each screen must be an object.");
      }
    });
  }

  for (const info of ctx.list) {
    const { screen, path } = info;
    const opts = { screen: info.id };

    for (const key of Object.keys(screen)) {
      if (!SCREEN_KEYS.includes(key)) {
        const near = suggest(key, SCREEN_KEYS);
        r.warn(
          "UNKNOWN_PROPERTY",
          `${path}/${escapePointer(key)}`,
          `Unknown screen property \`${key}\`.`,
          {
            ...opts,
            ...(near && { hint: `Did you mean \`${near}\`?` }),
          },
        );
      }
    }

    const id = screen.id as unknown;
    if (id === undefined) {
      r.error("MISSING_REQUIRED_PROPERTY", `${path}/id`, "Every screen needs an `id`.", opts);
    } else if (typeof id !== "string" || !SCREEN_ID.test(id)) {
      r.error(
        "PATTERN_MISMATCH",
        `${path}/id`,
        `Screen id ${JSON.stringify(id)} must only consist of letters and underscores.`,
        { ...opts, hint: "Use an id such as `BOOKING_DETAILS`." },
      );
    } else {
      if (id === "SUCCESS") {
        r.error(
          "SCREEN_ID_IS_RESERVED_KEYWORD",
          `${path}/id`,
          "`SUCCESS` is reserved: the endpoint returns it to close the Flow.",
          opts,
        );
      }
      const first = seen.get(id);
      if (first !== undefined) {
        r.error(
          "DUPLICATE_SCREEN_IDS",
          `${path}/id`,
          `Screen id \`${id}\` is already used by /screens/${first}.`,
          opts,
        );
      } else {
        seen.set(id, info.index);
      }
    }

    if (screen.title !== undefined && typeof screen.title !== "string") {
      r.error("INVALID_PROPERTY_TYPE", `${path}/title`, "`title` must be a string.", opts);
    }
    for (const key of ["terminal", "success", "refresh_on_back"] as const) {
      if (screen[key] !== undefined && typeof screen[key] !== "boolean") {
        r.error("INVALID_PROPERTY_TYPE", `${path}/${key}`, `\`${key}\` must be a boolean.`, opts);
      }
    }
    if (screen.success !== undefined) {
      if (!supports(ctx.version, "success")) {
        r.error("UNSUPPORTED_PROPERTY", `${path}/success`, "`success` needs Flow JSON 3.1.", opts);
      }
      if (!info.terminal) {
        r.error(
          "INVALID_PROPERTY_KEY",
          `${path}/success`,
          "`success` only applies to terminal screens.",
          opts,
        );
      }
    }
    if (screen.refresh_on_back !== undefined && !ctx.endpoint) {
      r.error(
        "INVALID_PROPERTY_KEY",
        `${path}/refresh_on_back`,
        "`refresh_on_back` needs an endpoint (`data_api_version`).",
        opts,
      );
    }
    checkSensitive(ctx, info);
    checkLayout(ctx, info);
    checkDataModel(ctx, info);
  }

  const terminals = ctx.list.filter((s) => s.terminal);
  if (ctx.list.length > 0 && terminals.length === 0) {
    r.error(
      "MISSING_TERMINAL_SCREEN",
      "/screens",
      "At least one screen must be `terminal: true`.",
      {
        hint: "Mark the screen that ends the Flow as terminal and give it a Footer with `complete`.",
      },
    );
  }
  if (
    supports(ctx.version, "success") &&
    terminals.length > 0 &&
    terminals.every((s) => s.screen.success === false)
  ) {
    r.error(
      "INVALID_PROPERTY_VALUE",
      "/screens",
      "At least one terminal screen must have `success` set to true.",
    );
  }
}

function checkSensitive(ctx: Context, info: ScreenInfo): void {
  const { r } = ctx;
  const value = info.screen.sensitive as unknown;
  if (value === undefined) return;
  const path = `${info.path}/sensitive`;
  const opts = { screen: info.id };
  if (!supports(ctx.version, "sensitive")) {
    r.error("UNSUPPORTED_PROPERTY", path, "`sensitive` needs Flow JSON 5.1.", opts);
  }
  if (!Array.isArray(value)) {
    r.error("INVALID_PROPERTY_TYPE", path, "`sensitive` must be an array of field names.", opts);
    return;
  }
  value.forEach((name, i) => {
    if (typeof name !== "string") {
      r.error("INVALID_PROPERTY_TYPE", `${path}/${i}`, "Field names must be strings.", opts);
    } else if (!info.inputs.has(name)) {
      const near = suggest(name, info.inputs.keys());
      r.warn("UNKNOWN_FIELD", `${path}/${i}`, `No input named \`${name}\` on this screen.`, {
        ...opts,
        ...(near && { hint: `Did you mean \`${near}\`?` }),
      });
    }
  });
}

function checkLayout(ctx: Context, info: ScreenInfo): void {
  const { r } = ctx;
  const layout = info.screen.layout as unknown;
  const path = `${info.path}/layout`;
  const opts = { screen: info.id };
  if (!isPlainObject(layout)) {
    r.error("MISSING_REQUIRED_PROPERTY", path, "Every screen needs a `layout`.", opts);
    return;
  }
  if (layout.type !== "SingleColumnLayout") {
    r.error(
      "INVALID_PROPERTY_VALUE",
      `${path}/type`,
      "`layout.type` must be `SingleColumnLayout`.",
      opts,
    );
  }
  if (!Array.isArray(layout.children)) {
    r.error(
      "MISSING_REQUIRED_PROPERTY",
      `${path}/children`,
      "`layout.children` must be an array.",
      opts,
    );
    return;
  }
  if (info.terminal) {
    let footer = false;
    walkScreen(info.screen, info.index, ({ node }) => {
      if (node.type === "Footer") footer = true;
    });
    if (!footer) {
      r.error(
        "MISSING_FOOTER_ON_TERMINAL_SCREEN",
        `${path}/children`,
        "A terminal screen needs a Footer.",
        { ...opts, hint: 'Add a Footer whose on-click-action is "complete".' },
      );
    }
  }
}

function checkDataModel(ctx: Context, info: ScreenInfo): void {
  const data = info.screen.data as unknown;
  if (data === undefined) return;
  const path = `${info.path}/data`;
  if (!isPlainObject(data)) {
    ctx.r.error("INVALID_SCREEN_DATA", path, "`data` must be an object.", { screen: info.id });
    return;
  }
  for (const [key, schema] of Object.entries(data)) {
    checkSchema(ctx, info, schema, `${path}/${escapePointer(key)}`, key, true);
  }
}

function checkSchema(
  ctx: Context,
  info: ScreenInfo,
  schema: unknown,
  path: string,
  name: string,
  requireExample: boolean,
): void {
  const { r } = ctx;
  const opts = { screen: info.id };
  if (!isPlainObject(schema)) {
    r.error("INVALID_SCREEN_DATA", path, `Declaration of \`${name}\` must be an object.`, opts);
    return;
  }
  const type = schema.type;
  if (typeof type !== "string" || !DATA_TYPES.includes(type)) {
    r.error(
      "INVALID_SCREEN_DATA",
      `${path}/type`,
      `\`${name}\` needs a \`type\` (one of ${DATA_TYPES.join(", ")}).`,
      opts,
    );
    return;
  }
  if (requireExample && !("__example__" in schema)) {
    r.error("INVALID_SCREEN_DATA", path, `\`${name}\` needs an \`__example__\` value.`, {
      ...opts,
      hint: "The example is what the preview renders; it must match the declared type.",
    });
  } else if (requireExample && !matchesType(schema.__example__, type)) {
    r.warn(
      "INVALID_SCREEN_DATA",
      `${path}/__example__`,
      `\`__example__\` of \`${name}\` is ${typeOf(schema.__example__)}, but the type is ${type}.`,
      opts,
    );
  }
  if (type === "array") {
    if (schema.items === undefined) {
      r.error("INVALID_SCREEN_DATA", path, `Array \`${name}\` needs an \`items\` schema.`, opts);
    } else {
      checkSchema(ctx, info, schema.items, `${path}/items`, `${name}[]`, false);
    }
  }
  if (type === "object" && schema.properties !== undefined) {
    if (!isPlainObject(schema.properties)) {
      r.error("INVALID_SCREEN_DATA", `${path}/properties`, "`properties` must be an object.", opts);
    } else {
      for (const [key, sub] of Object.entries(schema.properties)) {
        checkSchema(
          ctx,
          info,
          sub,
          `${path}/properties/${escapePointer(key)}`,
          `${name}.${key}`,
          false,
        );
      }
    }
  }
}
