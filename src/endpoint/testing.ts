import { createClientCipher, signPayload } from "./crypto.js";
import type { FlowEndpoint } from "./handler.js";
import type { FlowAction, FlowRequest, FlowResponse } from "./types.js";

export interface FlowTestClientOptions {
  /** The endpoint under test. */
  endpoint: FlowEndpoint;
  /** The public key paired with the endpoint's private key. */
  publicKey: string;
  /** Signs requests with this app secret, like Meta does. */
  appSecret?: string;
  /** Flow token used when a request does not set one. Defaults to `"flowkit-test-token"`. */
  flowToken?: string;
  /** Data API version. Defaults to `"3.0"`. */
  version?: string;
}

export interface FlowTestResponse<T = FlowResponse> {
  status: number;
  /** The decrypted response when `status` is 200, otherwise `undefined`. */
  body: T | undefined;
  /** The raw (encrypted or error) response body. */
  raw: string;
}

/**
 * Simulates the WhatsApp client against an endpoint, end to end: requests are encrypted (and
 * signed), responses decrypted. No phone, no tunnel, no Meta app required.
 *
 * ```ts
 * const client = createFlowTestClient({ endpoint, publicKey });
 * const res = await client.init();
 * expect(res.body).toEqual({ screen: "PICK_DATE", data: { dates: [...] } });
 * ```
 */
export function createFlowTestClient(options: FlowTestClientOptions) {
  const cipher = createClientCipher(options.publicKey);
  const version = options.version ?? "3.0";
  const flowToken = options.flowToken ?? "flowkit-test-token";

  async function send<T = FlowResponse>(request: Partial<FlowRequest> & { action: FlowAction }) {
    const payload: FlowRequest = { version, flow_token: flowToken, ...request };
    if (payload.action === "ping") delete payload.flow_token;
    const { body, aesKey, iv } = cipher.encrypt(payload);
    const json = JSON.stringify(body);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (options.appSecret) headers["x-hub-signature-256"] = signPayload(json, options.appSecret);
    const res = await options.endpoint.handle({ body: json, headers });
    const result: FlowTestResponse<T> = {
      status: res.status,
      body: res.status === 200 ? cipher.decrypt<T>(res.body, aesKey, iv) : undefined,
      raw: res.body,
    };
    return result;
  }

  return {
    send,
    ping: () => send({ action: "ping" }),
    init: (data?: Record<string, unknown>) => send({ action: "INIT", ...(data ? { data } : {}) }),
    back: (screen: string, data?: Record<string, unknown>) =>
      send({ action: "BACK", screen, ...(data ? { data } : {}) }),
    exchange: (screen: string, data: Record<string, unknown> = {}) =>
      send({ action: "data_exchange", screen, data }),
  };
}
