import { isPlainObject, markBuilt, toJson } from "./normalize.js";
import { inferRoutingModel, usesDataExchange } from "./routing.js";
import type {
  DataSchema,
  DataType,
  FlowCategory,
  FlowComponent,
  FlowJSON,
  FlowScreen,
} from "./types.js";
import { DEFAULT_DATA_API_VERSION, DEFAULT_VERSION, type FlowVersion } from "./versions.js";

const DATA_TYPES = new Set<DataType>(["string", "number", "integer", "boolean", "object", "array"]);

/** Routing hints declared with `screen(..., { routes })`. Kept out of the Flow JSON itself. */
const routeHints = new WeakMap<FlowScreen, string[]>();

export interface ScreenOptions {
  title?: string;
  /** The last screen of a path. Needs a `Footer`; the only place `complete` is allowed. */
  terminal?: boolean;
  /** Whether finishing on this terminal screen counts as success. Defaults to `true`. */
  success?: boolean;
  /**
   * The screen's dynamic data. Give example values and flowkit infers the schema
   * (`{ name: "Ana" }` → `{ type: "string", __example__: "Ana" }`), or give a raw schema with
   * `type` and `__example__` to control it fully.
   */
  data?: Record<string, unknown>;
  /** Ask the endpoint for fresh data when the user navigates back to this screen. */
  refreshOnBack?: boolean;
  /** Input names whose values are masked in the response summary (Flow JSON 5.1+). */
  sensitive?: string[];
  /**
   * Screens your endpoint may send the user to from here. Only needed when the endpoint routes
   * somewhere other than the next declared screen; feeds the inferred routing model.
   */
  routes?: Array<string | { id: string }>;
  children: FlowComponent[];
}

function isRawSchema(value: unknown): value is DataSchema {
  return (
    isPlainObject(value) &&
    typeof value.type === "string" &&
    DATA_TYPES.has(value.type as DataType) &&
    "__example__" in value
  );
}

/** Infers a JSON schema (without `__example__`) from an example value. */
export function inferSchema(example: unknown, path = "data"): DataSchema {
  if (typeof example === "string") return { type: "string" };
  if (typeof example === "number") return { type: "number" };
  if (typeof example === "boolean") return { type: "boolean" };
  if (Array.isArray(example)) {
    if (example.length === 0) {
      throw new TypeError(
        `Cannot infer the item type of ${path} from an empty array. Give at least one example item, or a raw schema such as { type: "array", items: { type: "string" }, __example__: [] }.`,
      );
    }
    return { type: "array", items: inferSchema(example[0], `${path}[0]`) };
  }
  if (isPlainObject(example)) {
    const properties: Record<string, DataSchema> = {};
    for (const [key, value] of Object.entries(example)) {
      if (value !== undefined) properties[key] = inferSchema(value, `${path}.${key}`);
    }
    return { type: "object", properties };
  }
  throw new TypeError(
    `Cannot infer a schema for ${path} from ${example === null ? "null" : typeof example}. Use a string, number, boolean, array or object example.`,
  );
}

/** Turns `screen({ data })` input into a Flow JSON data model. */
export function dataModel(data: Record<string, unknown>): Record<string, DataSchema> {
  const model: Record<string, DataSchema> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (isRawSchema(value)) {
      model[key] = toJson(value, "verbatim") as DataSchema;
      continue;
    }
    const example = toJson(value, "verbatim");
    model[key] = { ...inferSchema(example, `data.${key}`), __example__: example };
  }
  return model;
}

/** Declares a screen. `id` may use letters and underscores only, e.g. `BOOKING_DETAILS`. */
export function screen(id: string, options: ScreenOptions): FlowScreen {
  const out: FlowScreen = {
    id,
    ...(options.title !== undefined && { title: options.title }),
    ...(options.terminal !== undefined && { terminal: options.terminal }),
    ...(options.success !== undefined && { success: options.success }),
    ...(options.data !== undefined && { data: dataModel(options.data) }),
    ...(options.refreshOnBack !== undefined && { refresh_on_back: options.refreshOnBack }),
    ...(options.sensitive !== undefined && { sensitive: options.sensitive }),
    layout: {
      type: "SingleColumnLayout",
      children: toJson(options.children) as FlowComponent[],
    },
  };
  if (options.routes) {
    routeHints.set(
      out,
      options.routes.map((r) => (typeof r === "string" ? r : r.id)),
    );
  }
  return markBuilt(out);
}

export interface FlowDefinition {
  /** Flow name in WhatsApp Manager. Used by `flowkit deploy`. */
  name?: string;
  /** Categories required by the Graph API when the Flow is created. Defaults to `["OTHER"]`. */
  categories?: FlowCategory[];
  /** Your endpoint's public URL. `flowkit deploy` sets it on the Flow. */
  endpointUri?: string;
  /** Flow JSON version. Defaults to the latest one flowkit knows. */
  version?: FlowVersion;
  /** Set automatically when a screen uses `dataExchange` or `refreshOnBack`. */
  dataApiVersion?: "3.0" | "4.0";
  /**
   * Allowed screen transitions. Inferred when the Flow uses an endpoint; pass it to override.
   * Pass `false` to leave it out.
   */
  routingModel?: Record<string, string[]> | false;
  screens: FlowScreen[];
}

/** A Flow plus the metadata `flowkit deploy` needs. `json` is exactly what WhatsApp receives. */
export interface DefinedFlow {
  name?: string;
  categories?: FlowCategory[];
  endpointUri?: string;
  json: FlowJSON;
}

/** Structural check, so flows built by another copy of flowkit (e.g. via the CLI loader) count. */
export function isDefinedFlow(value: unknown): value is DefinedFlow {
  if (!isPlainObject(value) || !isPlainObject(value.json)) return false;
  return typeof value.json.version === "string" && Array.isArray(value.json.screens);
}

/** Assembles screens into Flow JSON. Validate the result with `validateFlow(flow.json)`. */
export function defineFlow(definition: FlowDefinition): DefinedFlow {
  const screens = definition.screens;
  const needsEndpoint = screens.some((s) => s.refresh_on_back === true || usesDataExchange(s));
  const dataApiVersion =
    definition.dataApiVersion ?? (needsEndpoint ? DEFAULT_DATA_API_VERSION : undefined);

  let routingModel: Record<string, string[]> | undefined;
  if (definition.routingModel !== undefined && definition.routingModel !== false) {
    routingModel = definition.routingModel;
  } else if (definition.routingModel === undefined && dataApiVersion !== undefined) {
    const hints = new Map<string, string[]>();
    for (const s of screens) {
      const h = routeHints.get(s);
      if (h) hints.set(s.id, h);
    }
    routingModel = inferRoutingModel(screens, hints);
  }

  const json: FlowJSON = {
    version: definition.version ?? DEFAULT_VERSION,
    ...(dataApiVersion !== undefined && { data_api_version: dataApiVersion }),
    ...(routingModel !== undefined && { routing_model: routingModel }),
    screens,
  };
  const flow: DefinedFlow = {
    ...(definition.name !== undefined && { name: definition.name }),
    ...(definition.categories !== undefined && { categories: definition.categories }),
    ...(definition.endpointUri !== undefined && { endpointUri: definition.endpointUri }),
    json,
  };
  return flow;
}
