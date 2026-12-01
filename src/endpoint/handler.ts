import type { KeyObject } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  decryptRequest,
  encryptResponse,
  loadPrivateKey,
  verifyFlowTokenSignature,
  verifySignature,
} from "./crypto.js";
import { FlowEndpointError, InvalidFlowTokenError } from "./errors.js";
import {
  type CompleteResult,
  type FailResult,
  type FlowContext,
  type FlowRequest,
  type FlowResponse,
  type HandlerResult,
  type MaybePromise,
  type NextResult,
  resultKind,
  type ScreenHandler,
} from "./types.js";

/** Details of a client-side error notification (a bad response from your endpoint). */
export interface ErrorNotification {
  error: string;
  errorMessage?: string;
  screen?: string;
  flowToken?: string;
  request: FlowRequest;
}

export interface FlowEndpointOptions {
  /**
   * PEM (string or Buffer) or KeyObject. Literal `\n` sequences from env vars are handled.
   *
   * May be `undefined` (e.g. an unset env var): `dispatch()` keeps working, which is all
   * `flowkit dev` needs, while `handle()` answers HTTP 500 until a key is configured.
   */
  privateKey: string | Buffer | KeyObject | undefined;
  /** Passphrase of an encrypted private key. */
  passphrase?: string;
  /**
   * Meta app secret. When set, `X-Hub-Signature-256` is verified on every request and mismatches
   * are answered with HTTP 432. Strongly recommended in production. Pass several secrets while
   * rotating: a request signed with any of them is accepted.
   *
   * It is also used to verify `flow_token_signature` (Flow JSON 7.3+, data API 4.0+): a forged
   * or mismatched signature is answered with HTTP 427.
   */
  appSecret?: string | readonly string[];
  /** Return `false` (or throw `InvalidFlowTokenError`) to reject a token with HTTP 427. */
  validateFlowToken?: (flowToken: string, request: FlowRequest) => MaybePromise<boolean>;
  /** Called for the `INIT` action (the Flow was opened with `flow_action: "data_exchange"`). */
  init?: ScreenHandler;
  /** Called for the `BACK` action (the screen declares `refresh_on_back: true`). */
  back?: ScreenHandler;
  /** `data_exchange` handlers, keyed by screen id. */
  screens?: Record<string, ScreenHandler>;
  /** Fallback for `data_exchange` from a screen without its own handler. */
  dataExchange?: ScreenHandler;
  /** Called when the client reports that one of your responses was invalid. */
  onErrorNotification?: (notification: ErrorNotification) => MaybePromise<void>;
  /** Called for unexpected errors (they are answered with HTTP 500). */
  onError?: (error: unknown, request?: FlowRequest) => void;
}

/** Framework-agnostic request shape accepted by `endpoint.handle()`. */
export interface RawRequest {
  /** The raw body exactly as received. Required for signature verification. */
  body: string | Buffer | Uint8Array;
  headers?: Record<string, string | string[] | undefined> | Headers;
}

export interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface FlowEndpoint {
  /** Decrypts, routes and encrypts one request. Never throws. */
  handle(request: RawRequest): Promise<RawResponse>;
  /** A Node.js `http` / Express / Fastify-compatible `(req, res)` handler. */
  node(): (
    req: IncomingMessage & { body?: unknown; rawBody?: unknown },
    res: ServerResponse,
  ) => Promise<void>;
  /** A Fetch API handler for Hono, Bun, Deno, Cloudflare Workers, Next.js route handlers, … */
  fetch(request: Request): Promise<Response>;
  /** Routes an already-decrypted request and returns the plaintext response. */
  dispatch(request: FlowRequest): Promise<FlowResponse>;
}

const TEXT = { "content-type": "text/plain; charset=utf-8" };

function header(headers: RawRequest["headers"], name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  const record = headers as Record<string, string | string[] | undefined>;
  const value = record[name] ?? record[name.toLowerCase()];
  if (value !== undefined) return Array.isArray(value) ? value[0] : value;
  const key = Object.keys(record).find((k) => k.toLowerCase() === name.toLowerCase());
  const found = key ? record[key] : undefined;
  return Array.isArray(found) ? found[0] : found;
}

function toBuffer(body: RawRequest["body"]): Buffer {
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
}

/** Converts a handler result to the wire format. */
export function toFlowResponse(result: HandlerResult, request: FlowRequest): FlowResponse {
  switch (resultKind(result)) {
    case "next": {
      const r = result as NextResult;
      return { screen: r.screen, data: r.data };
    }
    case "complete": {
      const r = result as CompleteResult;
      return {
        screen: "SUCCESS",
        data: {
          extension_message_response: {
            params: { flow_token: request.flow_token, ...r.params },
          },
        },
      };
    }
    case "fail": {
      const r = result as FailResult;
      if (!request.screen) {
        throw new Error("fail() cannot be used for INIT: there is no current screen to stay on");
      }
      return { screen: request.screen, data: { ...r.data, error_message: r.message } };
    }
    default:
      return result as FlowResponse;
  }
}

function isErrorNotification(request: FlowRequest): boolean {
  const data = request.data as Record<string, unknown> | undefined;
  return typeof data?.error === "string" && request.action !== "ping";
}

/**
 * Creates a WhatsApp Flows data endpoint.
 *
 * ```ts
 * const endpoint = createFlowEndpoint({
 *   privateKey: process.env.FLOW_PRIVATE_KEY!,
 *   passphrase: process.env.FLOW_PASSPHRASE,
 *   appSecret: process.env.META_APP_SECRET,
 *   init: () => next("PICK_DATE", { dates: await availableDates() }),
 *   screens: {
 *     PICK_DATE: ({ data }) => next("CONFIRM", { date: data.date }),
 *     CONFIRM: ({ data }) => complete({ booking_id: book(data) }),
 *   },
 * });
 * app.post("/flow", endpoint.node());
 * ```
 */
export function createFlowEndpoint(options: FlowEndpointOptions): FlowEndpoint {
  const privateKey = options.privateKey
    ? loadPrivateKey(options.privateKey, options.passphrase)
    : undefined;

  async function dispatch(request: FlowRequest): Promise<FlowResponse> {
    if (request.action === "ping") return { data: { status: "active" } };

    if (isErrorNotification(request)) {
      const data = request.data as Record<string, unknown>;
      const notification: ErrorNotification = {
        error: data.error as string,
        request,
      };
      if (typeof data.error_message === "string") notification.errorMessage = data.error_message;
      if (request.screen) notification.screen = request.screen;
      if (request.flow_token) notification.flowToken = request.flow_token;
      await options.onErrorNotification?.(notification);
      return { data: { acknowledged: true } };
    }

    const flowToken = request.flow_token ?? "";
    if (options.appSecret && typeof request.flow_token_signature === "string") {
      verifyFlowTokenSignature(request.flow_token_signature, options.appSecret, flowToken);
    }
    if (options.validateFlowToken && !(await options.validateFlowToken(flowToken, request))) {
      throw new InvalidFlowTokenError();
    }

    let handler: ScreenHandler | undefined;
    if (request.action === "INIT") handler = options.init;
    else if (request.action === "BACK") handler = options.back;
    else if (request.action === "data_exchange") {
      handler = (request.screen && options.screens?.[request.screen]) || options.dataExchange;
    }
    if (!handler) {
      const where = request.screen ? ` on screen "${request.screen}"` : "";
      throw new Error(`No handler registered for action "${request.action}"${where}`);
    }

    const ctx: FlowContext = {
      action: request.action,
      screen: request.screen ?? "",
      data: (request.data ?? {}) as Record<string, unknown>,
      flowToken,
      version: request.version,
      request,
    };
    return toFlowResponse(await handler(ctx), request);
  }

  async function handle(raw: RawRequest): Promise<RawResponse> {
    let request: FlowRequest | undefined;
    try {
      if (!privateKey) {
        const error = new Error(
          "flowkit: the endpoint has no private key, so it cannot decrypt requests. Set `privateKey`.",
        );
        options.onError?.(error);
        return { status: 500, headers: TEXT, body: error.message };
      }
      const body = toBuffer(raw.body);
      if (options.appSecret) {
        verifySignature(body, header(raw.headers, "x-hub-signature-256"), options.appSecret);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.toString("utf8"));
      } catch {
        return { status: 400, headers: TEXT, body: "Request body is not valid JSON" };
      }
      const { payload, aesKey, iv } = decryptRequest<FlowRequest>(parsed, privateKey);
      request = payload;
      const response = await dispatch(payload);
      return { status: 200, headers: TEXT, body: encryptResponse(response, aesKey, iv) };
    } catch (error) {
      if (error instanceof FlowEndpointError) {
        return { status: error.status, headers: TEXT, body: error.message };
      }
      options.onError?.(error, request);
      return { status: 500, headers: TEXT, body: "Internal error" };
    }
  }

  function node(): ReturnType<FlowEndpoint["node"]> {
    return async (req, res) => {
      if (req.method && req.method !== "POST") {
        res.writeHead(405, { ...TEXT, allow: "POST" }).end("Method Not Allowed");
        return;
      }
      let body: string | Buffer;
      if (typeof req.rawBody === "string" || Buffer.isBuffer(req.rawBody)) body = req.rawBody;
      else if (typeof req.body === "string" || Buffer.isBuffer(req.body)) body = req.body;
      else if (req.body !== undefined && req.body !== null) {
        if (options.appSecret) {
          res
            .writeHead(500, TEXT)
            .end(
              "flowkit: the body was already parsed as JSON, so its signature cannot be verified. " +
                "Mount the endpoint with express.raw({ type: '*/*' }) or before express.json().",
            );
          return;
        }
        body = JSON.stringify(req.body);
      } else {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk as Buffer));
        body = Buffer.concat(chunks);
      }
      const out = await handle({ body, headers: req.headers });
      res.writeHead(out.status, out.headers).end(out.body);
    };
  }

  async function fetchHandler(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { ...TEXT, allow: "POST" },
      });
    }
    const body = Buffer.from(await request.arrayBuffer());
    const out = await handle({ body, headers: request.headers });
    return new Response(out.body, { status: out.status, headers: out.headers });
  }

  return { handle, node, fetch: fetchHandler, dispatch };
}
