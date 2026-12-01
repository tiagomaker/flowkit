/** Actions the WhatsApp client sends to a Flow endpoint. */
export type FlowAction = "ping" | "INIT" | "BACK" | "data_exchange";

/** A decrypted request payload, as sent by the WhatsApp client. */
export interface FlowRequest<TData = Record<string, unknown>> {
  version: string;
  action: FlowAction;
  /** The screen the user is on. Absent for `ping` and for `INIT`. */
  screen?: string;
  /** Payload of the `data_exchange` action, or the error details of an error notification. */
  data?: TData;
  /** Opaque token you set when sending the Flow message. Absent for `ping`. */
  flow_token?: string;
  /**
   * HS256 JWT signed with your app secret that proves `flow_token` came from WhatsApp.
   * Sent with Flow JSON 7.3+ and `data_api_version` 4.0+; verified automatically when
   * `appSecret` is configured.
   */
  flow_token_signature?: string;
}

/** A plaintext response, before encryption. */
export type FlowResponse =
  | { screen: string; data: Record<string, unknown> }
  | { data: Record<string, unknown> }
  | { version: string; data: Record<string, unknown> };

const KIND = Symbol.for("flowkit.result");

/** Navigate to `screen`, passing `data` to it. */
export interface NextResult {
  readonly [KIND]: "next";
  screen: string;
  data: Record<string, unknown>;
}

/** Close the Flow and send `params` to your webhook in the `nfm_reply` message. */
export interface CompleteResult {
  readonly [KIND]: "complete";
  params: Record<string, unknown>;
}

/** Stay on the current screen and show `message` as an error snackbar. */
export interface FailResult {
  readonly [KIND]: "fail";
  message: string;
  data: Record<string, unknown>;
}

export type HandlerResult = NextResult | CompleteResult | FailResult | FlowResponse;

/** What a screen handler receives. */
export interface FlowContext<TData = Record<string, unknown>> {
  action: Exclude<FlowAction, "ping">;
  /** The screen that sent the request. For `INIT` this is an empty string. */
  screen: string;
  data: TData;
  flowToken: string;
  version: string;
  /** The full decrypted request. */
  request: FlowRequest<TData>;
}

export type MaybePromise<T> = T | Promise<T>;

export type ScreenHandler<TData = Record<string, unknown>> = (
  ctx: FlowContext<TData>,
) => MaybePromise<HandlerResult>;

/** Navigate to `screen` with `data`. */
export function next(screen: string, data: Record<string, unknown> = {}): NextResult {
  return { [KIND]: "next", screen, data };
}

/**
 * Close the Flow. `params` reach your webhook inside the `nfm_reply` message; `flow_token` is
 * added automatically when you omit it.
 */
export function complete(params: Record<string, unknown> = {}): CompleteResult {
  return { [KIND]: "complete", params };
}

/**
 * Keep the user on the current screen and show `message`. Extra `data` is merged into the
 * response, which lets you refresh dynamic fields at the same time.
 */
export function fail(message: string, data: Record<string, unknown> = {}): FailResult {
  return { [KIND]: "fail", message, data };
}

/** @internal */
export function resultKind(value: unknown): "next" | "complete" | "fail" | undefined {
  if (typeof value === "object" && value !== null && KIND in value) {
    return (value as { [KIND]: "next" | "complete" | "fail" })[KIND];
  }
  return undefined;
}
