import type { FlowCategory } from "../flow/types.js";

/** Default Graph API version. Override with the `version` option or `FLOWKIT_GRAPH_VERSION`. */
export const DEFAULT_GRAPH_VERSION = "v27.0";

export type { FlowCategory };

export type FlowStatus = "DRAFT" | "PUBLISHED" | "DEPRECATED" | "BLOCKED" | "THROTTLED";

/** A validation error reported by WhatsApp for an uploaded Flow JSON. */
export interface FlowValidationError {
  error: string;
  error_type: string;
  message: string;
  line_start?: number;
  line_end?: number;
  column_start?: number;
  column_end?: number;
  pointers?: Array<{
    line_start: number;
    line_end: number;
    column_start: number;
    column_end: number;
    path: string;
  }>;
}

export interface FlowSummary {
  id: string;
  name: string;
  status: FlowStatus;
  categories: FlowCategory[];
  validation_errors: FlowValidationError[];
}

export interface FlowDetails extends FlowSummary {
  json_version?: string;
  data_api_version?: string;
  endpoint_uri?: string;
  preview?: { preview_url: string; expires_at: string };
  health_status?: {
    can_send_message: "AVAILABLE" | "LIMITED" | "BLOCKED";
    entities?: Array<{
      entity_type: string;
      id: string;
      can_send_message: string;
      errors?: Array<{ error_code: number; error_description: string; possible_solution?: string }>;
    }>;
  };
  application?: { id: string; name?: string; link?: string };
  whatsapp_business_account?: { id: string; name?: string };
}

export interface GraphClientOptions {
  /** A system-user or user access token with `whatsapp_business_management`. */
  accessToken: string;
  /** Graph API version, e.g. `"v23.0"`. */
  version?: string;
  /** Override the base URL (tests, proxies). Defaults to `https://graph.facebook.com`. */
  baseUrl?: string;
  /** Custom fetch implementation. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

/** An error returned by the Graph API, with Meta's diagnostic fields preserved. */
export class GraphApiError extends Error {
  readonly status: number;
  readonly code: number | undefined;
  readonly subcode: number | undefined;
  readonly type: string | undefined;
  readonly userTitle: string | undefined;
  readonly userMessage: string | undefined;
  readonly fbtraceId: string | undefined;
  readonly details: unknown;

  constructor(status: number, body: unknown) {
    const err = (body as { error?: Record<string, unknown> } | undefined)?.error ?? {};
    const userMessage = err.error_user_msg as string | undefined;
    const message =
      (err.message as string | undefined) ?? `Graph API request failed with HTTP ${status}`;
    super(userMessage ? `${message} — ${userMessage}` : message);
    this.name = "GraphApiError";
    this.status = status;
    this.code = err.code as number | undefined;
    this.subcode = err.error_subcode as number | undefined;
    this.type = err.type as string | undefined;
    this.userTitle = err.error_user_title as string | undefined;
    this.userMessage = userMessage;
    this.fbtraceId = err.fbtrace_id as string | undefined;
    this.details = (err.error_data as unknown) ?? body;
  }
}

const DETAIL_FIELDS = [
  "id",
  "name",
  "status",
  "categories",
  "validation_errors",
  "json_version",
  "data_api_version",
  "endpoint_uri",
  "health_status",
  "application",
  "whatsapp_business_account",
].join(",");

export interface CreateFlowInput {
  name: string;
  categories: FlowCategory[];
  /** The Flow JSON. Objects are serialized for you. */
  flowJson?: string | object;
  endpointUri?: string;
  /** Publish immediately (only when the JSON has no validation errors). */
  publish?: boolean;
  /** Clone an existing Flow's JSON. */
  cloneFlowId?: string;
}

export interface SendFlowInput {
  /** The sending phone number id. */
  phoneNumberId: string;
  /** Recipient in international format, digits only. */
  to: string;
  flowId?: string;
  flowName?: string;
  /** Button label (max 30 characters). */
  cta: string;
  body: string;
  header?: string;
  footer?: string;
  flowToken?: string;
  /** `"draft"` lets you send an unpublished Flow to numbers registered on the app. */
  mode?: "draft" | "published";
  /** Open on `screen` with `data` (navigate), or call your endpoint's INIT (data_exchange). */
  action?:
    | { type: "navigate"; screen: string; data?: Record<string, unknown> }
    | { type: "data_exchange" };
}

/**
 * A small, dependency-free client for the WhatsApp Flows management API.
 *
 * ```ts
 * const graph = new GraphClient({ accessToken: process.env.WA_TOKEN! });
 * const { id } = await graph.createFlow(wabaId, { name: "booking", categories: ["APPOINTMENT_BOOKING"] });
 * const { validation_errors } = await graph.uploadFlowJson(id, flowJson);
 * ```
 */
export class GraphClient {
  readonly version: string;
  readonly baseUrl: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;

  constructor(options: GraphClientOptions) {
    if (!options.accessToken) throw new Error("GraphClient: accessToken is required");
    this.#token = options.accessToken;
    this.version = options.version ?? DEFAULT_GRAPH_VERSION;
    this.baseUrl = (options.baseUrl ?? "https://graph.facebook.com").replace(/\/$/, "");
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  /** Performs a raw Graph API call. `path` is relative to the version, e.g. `"/123/flows"`. */
  async request<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    options: { query?: Record<string, string>; json?: unknown; form?: FormData } = {},
  ): Promise<T> {
    const url = new URL(`${this.baseUrl}/${this.version}${path}`);
    for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { authorization: `Bearer ${this.#token}` };
    let body: string | FormData | undefined;
    if (options.form) body = options.form;
    else if (options.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(options.json);
    }
    const res = await this.#fetch(url, { method, headers, ...(body ? { body } : {}) });
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { error: { message: text } };
    }
    if (!res.ok || (parsed as { error?: unknown }).error)
      throw new GraphApiError(res.status, parsed);
    return parsed as T;
  }

  /** Lists the Flows of a WhatsApp Business Account (follows pagination). */
  async listFlows(wabaId: string): Promise<FlowSummary[]> {
    const out: FlowSummary[] = [];
    let after: string | undefined;
    do {
      const query: Record<string, string> = {
        fields: "id,name,status,categories,validation_errors",
        limit: "100",
      };
      if (after) query.after = after;
      const page = await this.request<{
        data: FlowSummary[];
        paging?: { cursors?: { after?: string }; next?: string };
      }>("GET", `/${wabaId}/flows`, { query });
      out.push(...page.data);
      after = page.paging?.next ? page.paging.cursors?.after : undefined;
    } while (after);
    return out;
  }

  /** Finds a Flow by exact name. */
  async findFlowByName(wabaId: string, name: string): Promise<FlowSummary | undefined> {
    return (await this.listFlows(wabaId)).find((f) => f.name === name);
  }

  async getFlow(flowId: string, fields: string = DETAIL_FIELDS): Promise<FlowDetails> {
    return this.request<FlowDetails>("GET", `/${flowId}`, { query: { fields } });
  }

  async createFlow(
    wabaId: string,
    input: CreateFlowInput,
  ): Promise<{ id: string; success?: boolean; validation_errors?: FlowValidationError[] }> {
    const json: Record<string, unknown> = { name: input.name, categories: input.categories };
    if (input.flowJson !== undefined) {
      json.flow_json =
        typeof input.flowJson === "string" ? input.flowJson : JSON.stringify(input.flowJson);
    }
    if (input.endpointUri) json.endpoint_uri = input.endpointUri;
    if (input.publish) json.publish = true;
    if (input.cloneFlowId) json.clone_flow_id = input.cloneFlowId;
    return this.request("POST", `/${wabaId}/flows`, { json });
  }

  /** Updates metadata (name, categories, endpoint URI, application). */
  async updateFlowMetadata(
    flowId: string,
    input: {
      name?: string;
      categories?: FlowCategory[];
      endpointUri?: string;
      applicationId?: string;
    },
  ): Promise<{ success: boolean }> {
    const json: Record<string, unknown> = {};
    if (input.name) json.name = input.name;
    if (input.categories) json.categories = input.categories;
    if (input.endpointUri !== undefined) json.endpoint_uri = input.endpointUri;
    if (input.applicationId) json.application_id = input.applicationId;
    return this.request("POST", `/${flowId}`, { json });
  }

  /** Uploads (replaces) the Flow JSON asset and returns WhatsApp's validation errors. */
  async uploadFlowJson(
    flowId: string,
    flowJson: string | object,
  ): Promise<{ success: boolean; validation_errors: FlowValidationError[] }> {
    const text = typeof flowJson === "string" ? flowJson : JSON.stringify(flowJson, null, 2);
    const form = new FormData();
    form.set("name", "flow.json");
    form.set("asset_type", "FLOW_JSON");
    form.set("file", new Blob([text], { type: "application/json" }), "flow.json");
    const res = await this.request<{ success: boolean; validation_errors?: FlowValidationError[] }>(
      "POST",
      `/${flowId}/assets`,
      { form },
    );
    return { success: res.success, validation_errors: res.validation_errors ?? [] };
  }

  /** Downloads the current Flow JSON of a Flow (parsed). */
  async downloadFlowJson(flowId: string): Promise<unknown> {
    const assets = await this.request<{
      data: Array<{ name: string; asset_type: string; download_url: string }>;
    }>("GET", `/${flowId}/assets`);
    const asset = assets.data.find((a) => a.asset_type === "FLOW_JSON");
    if (!asset) return undefined;
    const res = await this.#fetch(asset.download_url);
    if (!res.ok)
      throw new GraphApiError(res.status, { error: { message: "Failed to download Flow JSON" } });
    return res.json();
  }

  async publishFlow(flowId: string): Promise<{ success: boolean }> {
    return this.request("POST", `/${flowId}/publish`);
  }

  async deprecateFlow(flowId: string): Promise<{ success: boolean }> {
    return this.request("POST", `/${flowId}/deprecate`);
  }

  /** Deletes a Flow. Only drafts can be deleted. */
  async deleteFlow(flowId: string): Promise<{ success: boolean }> {
    return this.request("DELETE", `/${flowId}`);
  }

  /** Returns a web preview URL, valid for 30 days. Pass `invalidate` to rotate it. */
  async getPreviewUrl(
    flowId: string,
    invalidate = false,
  ): Promise<{ preview_url: string; expires_at: string }> {
    const res = await this.request<{ preview: { preview_url: string; expires_at: string } }>(
      "GET",
      `/${flowId}`,
      { query: { fields: `preview.invalidate(${invalidate})` } },
    );
    return res.preview;
  }

  /** Uploads the business public key used to encrypt endpoint traffic for a phone number. */
  async setBusinessPublicKey(
    phoneNumberId: string,
    publicKeyPem: string,
  ): Promise<{ success: boolean }> {
    const form = new FormData();
    form.set("business_public_key", publicKeyPem);
    return this.request("POST", `/${phoneNumberId}/whatsapp_business_encryption`, { form });
  }

  async getBusinessPublicKey(phoneNumberId: string): Promise<{
    business_public_key?: string;
    business_public_key_signature_status?: "VALID" | "MISMATCH";
  }> {
    const res = await this.request<{
      data: Array<{
        business_public_key?: string;
        business_public_key_signature_status?: "VALID" | "MISMATCH";
      }>;
    }>("GET", `/${phoneNumberId}/whatsapp_business_encryption`);
    return res.data[0] ?? {};
  }

  /** Sends an interactive Flow message — handy for testing drafts on your own phone. */
  async sendFlow(input: SendFlowInput): Promise<{ messages: Array<{ id: string }> }> {
    if (!input.flowId && !input.flowName)
      throw new Error("sendFlow: flowId or flowName is required");
    const action = input.action ?? { type: "navigate" as const, screen: "" };
    const parameters: Record<string, unknown> = {
      flow_message_version: "3",
      flow_cta: input.cta,
      flow_action: action.type,
    };
    if (input.flowId) parameters.flow_id = input.flowId;
    else parameters.flow_name = input.flowName;
    if (input.flowToken) parameters.flow_token = input.flowToken;
    if (input.mode === "draft") parameters.mode = "draft";
    if (action.type === "navigate" && action.screen) {
      parameters.flow_action_payload = {
        screen: action.screen,
        ...(action.data ? { data: action.data } : {}),
      };
    }
    const interactive: Record<string, unknown> = {
      type: "flow",
      body: { text: input.body },
      action: { name: "flow", parameters },
    };
    if (input.header) interactive.header = { type: "text", text: input.header };
    if (input.footer) interactive.footer = { text: input.footer };
    return this.request("POST", `/${input.phoneNumberId}/messages`, {
      json: {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: input.to,
        type: "interactive",
        interactive,
      },
    });
  }
}
