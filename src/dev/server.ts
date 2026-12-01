import { type FSWatcher, watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, extname, join } from "node:path";
import { type LoadedFlow, loadFlow } from "../flow/load.js";
import { routingGraph } from "../flow/routing.js";
import type { FlowJSON } from "../flow/types.js";
import { type Diagnostic, validateFlow } from "../validate/index.js";

export interface DevServerOptions {
  /** Absolute path of the Flow file. */
  file: string;
  /** Port to listen on. 0 picks a free one. Default 4545. */
  port?: number;
  /** Interface to bind. Default 127.0.0.1. */
  host?: string;
  /** Directory with the preview app (index.html, app.js, app.css). */
  previewDir: string;
  /** Module aliases forwarded to the flow loader. */
  alias?: Record<string, string>;
  /** Watch the Flow's directory and reload on change. Default true. */
  watch?: boolean;
  /** Log lines (endpoint exchanges, reloads, load errors). */
  log?: (line: string) => void;
}

export interface DevServer {
  url: string;
  /** Reloads the Flow now (the watcher calls this on change). */
  reload(): Promise<void>;
  close(): Promise<void>;
}

interface FlowState {
  file: string;
  name: string;
  version: number;
  json?: FlowJSON;
  routes?: Record<string, string[]>;
  diagnostics: Diagnostic[];
  hasEndpoint: boolean;
  error?: string;
}

const STATIC: Record<string, string> = {
  "/": "index.html",
  "/index.html": "index.html",
  "/app.js": "app.js",
  "/app.css": "app.css",
};

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

const MAX_BODY = 1024 * 1024;

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY) throw new Error("Request body too large");
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Serves the phone preview for one Flow file, reloads it on save and runs its `endpoint`
 * export in-process, without encryption, so data_exchange screens work locally.
 */
export async function startDevServer(options: DevServerOptions): Promise<DevServer> {
  const log = options.log ?? (() => {});
  const ignoreLoad = { current: 0 };
  let loaded: LoadedFlow | undefined;
  const state: FlowState = {
    file: options.file,
    name: basename(options.file),
    version: 0,
    diagnostics: [],
    hasEndpoint: false,
  };
  const clients = new Set<ServerResponse>();

  async function reload(): Promise<void> {
    const ticket = ++ignoreLoad.current;
    try {
      const next = await loadFlow(options.file, options.alias ? { alias: options.alias } : {});
      if (ticket !== ignoreLoad.current) return;
      loaded = next;
      const result = validateFlow(next.json);
      state.json = next.json;
      state.routes = routingGraph(next.json);
      state.diagnostics = result.diagnostics;
      state.hasEndpoint = next.endpoint !== undefined;
      delete state.error;
    } catch (error) {
      if (ticket !== ignoreLoad.current) return;
      state.error = describe(error);
      log(`load failed: ${state.error}`);
    }
    state.version += 1;
    for (const client of clients) client.write(`event: reload\ndata: ${state.version}\n\n`);
  }

  async function action(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let body: {
      action?: string;
      screen?: string;
      data?: Record<string, unknown>;
      flowToken?: string;
    };
    try {
      body = JSON.parse(await readBody(req)) as typeof body;
    } catch (error) {
      send(res, 400, { ok: false, error: `Bad request: ${describe(error)}` });
      return;
    }
    const endpoint = loaded?.endpoint;
    if (!endpoint) {
      send(res, 200, {
        ok: false,
        error: "This Flow file has no `endpoint` export, so data_exchange has nothing to call.",
      });
      return;
    }
    const request = {
      version: state.json?.data_api_version ?? "3.0",
      action: body.action ?? "data_exchange",
      ...(body.screen ? { screen: body.screen } : {}),
      ...(body.data ? { data: body.data } : {}),
      flow_token: body.flowToken ?? "flowkit-dev",
    };
    const started = performance.now();
    try {
      const response = await endpoint.dispatch(request);
      const ms = Math.round(performance.now() - started);
      log(`${request.action} ${request.screen ?? ""} -> ${summarize(response)} (${ms}ms)`);
      send(res, 200, { ok: true, request, response, ms });
    } catch (error) {
      log(`${request.action} ${request.screen ?? ""} -> error: ${describe(error)}`);
      send(res, 200, { ok: false, request, error: describe(error) });
    }
  }

  async function serveStatic(path: string, res: ServerResponse): Promise<void> {
    const file = STATIC[path];
    if (!file) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
      return;
    }
    try {
      const content = await readFile(join(options.previewDir, file));
      res.writeHead(200, {
        "content-type": MIME[extname(file)] ?? "application/octet-stream",
        "cache-control": "no-store",
      });
      res.end(content);
    } catch {
      res
        .writeHead(500, { "content-type": "text/plain; charset=utf-8" })
        .end("Preview app missing");
    }
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const route = `${req.method} ${url.pathname}`;
    if (route === "GET /api/flow") {
      send(res, 200, state);
      return;
    }
    if (route === "GET /api/events") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        connection: "keep-alive",
      });
      res.write(`event: hello\ndata: ${state.version}\n\n`);
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (route === "POST /api/action") {
      action(req, res).catch((error: unknown) =>
        send(res, 500, { ok: false, error: describe(error) }),
      );
      return;
    }
    if (req.method === "GET") {
      void serveStatic(url.pathname, res);
      return;
    }
    res.writeHead(405).end();
  });

  await reload();

  const watchers: FSWatcher[] = [];
  if (options.watch !== false) {
    let timer: NodeJS.Timeout | undefined;
    const watcher = watch(dirname(options.file), { recursive: true }, (_event, name) => {
      if (name && /(^|[\\/])(node_modules|\.git|dist)([\\/]|$)/.test(name)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        log(`reloading (${name ?? "change"})`);
        void reload();
      }, 120);
    });
    watcher.on("error", () => {});
    watchers.push(watcher);
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 4545, options.host ?? "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  const host = address.family === "IPv6" ? `[${address.address}]` : address.address;
  const shownHost = host === "0.0.0.0" || host === "[::]" ? "localhost" : host;

  return {
    url: `http://${shownHost}:${address.port}`,
    reload,
    async close() {
      for (const w of watchers) w.close();
      for (const client of clients) client.end();
      clients.clear();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function summarize(response: unknown): string {
  if (typeof response !== "object" || response === null) return "?";
  const r = response as { screen?: string; data?: Record<string, unknown> };
  if (r.screen === "SUCCESS") return "complete";
  if (r.screen) return r.data?.error_message ? `${r.screen} (error_message)` : r.screen;
  return "data";
}
