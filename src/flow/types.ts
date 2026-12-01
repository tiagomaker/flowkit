/**
 * Loose structural types for Flow JSON. They describe the shape WhatsApp expects without trying
 * to encode every rule in the type system — `validateFlow` checks the rules.
 */

export type ActionName = "navigate" | "complete" | "data_exchange" | "update_data" | "open_url";

export interface FlowAction {
  name: ActionName;
  next?: { type: "screen"; name: string };
  payload?: Record<string, unknown>;
  url?: string;
}

export interface FlowComponent {
  type: string;
  [prop: string]: unknown;
}

export type DataType = "string" | "number" | "integer" | "boolean" | "object" | "array";

export interface DataSchema {
  type: DataType;
  __example__?: unknown;
  items?: DataSchema;
  properties?: Record<string, DataSchema>;
  [keyword: string]: unknown;
}

export interface FlowScreen {
  id: string;
  title?: string;
  terminal?: boolean;
  success?: boolean;
  data?: Record<string, DataSchema>;
  refresh_on_back?: boolean;
  sensitive?: string[];
  layout: { type: "SingleColumnLayout"; children: FlowComponent[] };
}

export interface FlowJSON {
  version: string;
  data_api_version?: string;
  routing_model?: Record<string, string[]>;
  data_channel_uri?: string;
  screens: FlowScreen[];
}

/** WhatsApp Flow categories accepted by the Graph API when creating a Flow. */
export type FlowCategory =
  | "SIGN_UP"
  | "SIGN_IN"
  | "APPOINTMENT_BOOKING"
  | "LEAD_GENERATION"
  | "CONTACT_US"
  | "CUSTOMER_SUPPORT"
  | "SURVEY"
  | "SHOPPING"
  | "OTHER";
