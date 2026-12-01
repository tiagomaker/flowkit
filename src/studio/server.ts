import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { basename, dirname, extname, join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { describe, listen, notFound, readBody, send, serveFile, shutdown } from "../dev/http.js";
import { isPlainObject } from "../flow/normalize.js";
import { routingGraph } from "../flow/routing.js";
import type { FlowJSON } from "../flow/types.js";
import {
  DATA_API_VERSIONS,
  DEFAULT_DATA_API_VERSION,
  DEFAULT_VERSION,
  FEATURES,
  KNOWN_VERSIONS,
  PUBLISHABLE_VERSIONS,
} from "../flow/versions.js";
import {
  COMPONENTS,
  MAX_COMPONENTS_PER_SCREEN,
  MAX_IMAGE_CAROUSELS_PER_FLOW,
  SCREEN_LIMITS,
} from "../validate/components.js";
import { type Diagnostic, validateFlow } from "../validate/index.js";
import { flowToTypeScript } from "./codegen.js";

export interface StudioServerOptions {
  /** Absolute path of the Flow JSON or YAML file the studio edits. */
  file: string;
  /** Port to listen on. 0 picks a free one. Default 4646. */
  port?: number;
  /** Interface to bind. Default 127.0.0.1. */
  host?: string;
  /** Directory with the studio app (index.html, studio.js, studio.css). */
  studioDir: string;
  /** Directory with the preview app, embedded as the canvas. */
  previewDir: string;
  /** Log lines (saves, conflicts, rejected requests). */
  log?: (line: string) => void;
}

export interface StudioServer {
  url: string;
  close(): Promise<void>;
}

/** Everything the editor needs to know about components and versions, sent once with the doc. */
export const CATALOG = {
  components: COMPONENTS,
  screenLimits: SCREEN_LIMITS,
  maxComponentsPerScreen: MAX_COMPONENTS_PER_SCREEN,
  maxImageCarousels: MAX_IMAGE_CAROUSELS_PER_FLOW,
  versions: KNOWN_VERSIONS,
  publishableVersions: PUBLISHABLE_VERSIONS,
  defaultVersion: DEFAULT_VERSION,
  dataApiVersions: DATA_API_VERSIONS,
  defaultDataApiVersion: DEFAULT_DATA_API_VERSION,
  features: FEATURES,
};

const STATIC: Record<string, [dir: "studio" | "preview", file: string]> = {
  "/": ["studio", "index.html"],
  "/index.html": ["studio", "index.html"],
  "/studio.js": ["studio", "studio.js"],
  "/studio.css": ["studio", "studio.css"],
  "/canvas": ["preview", "index.html"],
  "/app.js": ["preview", "app.js"],
  "/app.css": ["preview", "app.css"],
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isYaml(file: string): boolean {
  const ext = extname(file).toLowerCase();
  return ext === ".yaml" || ext === ".yml";
}

function etagOf(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

function analyse(json: unknown): { diagnostics: Diagnostic[]; routes: Record<string, string[]> } {
  const { diagnostics } = validateFlow(json);
  let routes: Record<string, string[]> = {};
  try {
    routes = routingGraph(json as FlowJSON);
  } catch {
    // Malformed screens: the validator already explains what is wrong.
  }
  return { diagnostics, routes };
}

/**
 * Serves the visual Flow editor for one JSON or YAML file. The editor reads and writes the file
 * through a small JSON API; writes carry the etag they were based on, so an edit made in another
 * program meanwhile is never overwritten silently.
 */
export async function startStudioServer(options: StudioServerOptions): Promise<StudioServer> {
  const log = options.log ?? (() => {});
  const file = options.file;
  const name = basename(file, extname(file));
  const yaml = isYaml(file);
  const bindHost = options.host ?? "127.0.0.1";
  const anyHost = bindHost === "0.0.0.0" || bindHost === "::";
  let writing: Promise<unknown> = Promise.resolve();

  async function readDoc(): Promise<{ text: string; json: unknown }> {
    const text = await readFile(file, "utf8");
    return { text, json: yaml ? parseYaml(text) : JSON.parse(text) };
  }

  function serialize(json: unknown): string {
    return yaml ? stringifyYaml(json, { lineWidth: 0 }) : `${JSON.stringify(json, null, 2)}\n`;
  }

  async function getDoc(res: ServerResponse): Promise<void> {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      send(res, 200, { file, name, error: `Cannot read the file: ${describe(error)}` });
      return;
    }
    let json: unknown;
    try {
      json = yaml ? parseYaml(text) : JSON.parse(text);
    } catch (error) {
      send(res, 200, {
        file,
        name,
        etag: etagOf(text),
        error: `The file is not valid ${yaml ? "YAML" : "JSON"}: ${describe(error)}`,
        catalog: CATALOG,
      });
      return;
    }
    send(res, 200, { file, name, etag: etagOf(text), json, ...analyse(json), catalog: CATALOG });
  }

  async function putDoc(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await jsonBody(req, res);
    if (!body) return;
    const { json, etag } = body as { json?: unknown; etag?: unknown };
    if (!isPlainObject(json)) {
      send(res, 400, { error: "Expected { json, etag } with the Flow as an object." });
      return;
    }
    // Serialize writes so two quick saves cannot interleave their read-compare-write.
    const job = writing.then(async () => {
      let current: string | undefined;
      try {
        current = (await readDoc()).text;
      } catch {
        current = undefined; // deleted or unreadable: let the save recreate it
      }
      if (current !== undefined && etag !== etagOf(current)) {
        log("save rejected: the file changed on disk");
        send(res, 409, {
          error: "The file changed on disk since it was opened.",
          etag: etagOf(current),
        });
        return;
      }
      const text = serialize(json);
      const temp = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
      await writeFile(temp, text);
      await rename(temp, file);
      log(`saved ${basename(file)}`);
      send(res, 200, { etag: etagOf(text), ...analyse(json) });
    });
    writing = job.catch(() => {});
    await job;
  }

  async function jsonBody(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
    if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
      send(res, 415, { error: "Send application/json." });
      return undefined;
    }
    try {
      return JSON.parse(await readBody(req)) as unknown;
    } catch (error) {
      send(res, 400, { error: `Bad request: ${describe(error)}` });
      return undefined;
    }
  }

  async function validate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = (await jsonBody(req, res)) as { json?: unknown } | undefined;
    if (body) send(res, 200, analyse(body.json));
  }

  async function codegen(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = (await jsonBody(req, res)) as { json?: unknown; name?: unknown } | undefined;
    if (!body) return;
    if (!isPlainObject(body.json)) {
      send(res, 400, { error: "Expected { json } with the Flow as an object." });
      return;
    }
    const flowName = typeof body.name === "string" && body.name ? body.name : name;
    send(res, 200, {
      code: flowToTypeScript(body.json as unknown as FlowJSON, { name: flowName }),
    });
  }

  /** Blocks DNS rebinding (foreign Host) and cross-site writes (foreign Origin). */
  function allowed(req: IncomingMessage): boolean {
    const host = req.headers.host ?? "";
    const hostname = host.replace(/:\d+$/, "");
    if (!anyHost && !LOCAL_HOSTS.has(hostname) && hostname !== bindHost) return false;
    if (req.method === "GET" || req.method === "HEAD") return true;
    const origin = req.headers.origin;
    return origin === undefined || origin === `http://${host}`;
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!allowed(req)) {
      log(`rejected ${req.method} ${url.pathname} from ${req.headers.origin ?? req.headers.host}`);
      send(res, 403, { error: "Forbidden" });
      return;
    }
    const route = `${req.method} ${url.pathname}`;
    const fail = (error: unknown) => {
      if (!res.headersSent) send(res, 500, { error: describe(error) });
    };
    switch (route) {
      case "GET /api/doc":
        getDoc(res).catch(fail);
        return;
      case "PUT /api/doc":
        putDoc(req, res).catch(fail);
        return;
      case "POST /api/validate":
        validate(req, res).catch(fail);
        return;
      case "POST /api/codegen":
        codegen(req, res).catch(fail);
        return;
    }
    if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    const entry = STATIC[url.pathname];
    if (!entry) {
      notFound(res);
      return;
    }
    const [where, asset] = entry;
    const dir = where === "studio" ? options.studioDir : options.previewDir;
    void serveFile(res, join(dir, asset), "Studio app missing");
  });

  const href = await listen(server, options.port ?? 4646, bindHost);
  return {
    url: href,
    close: () => shutdown(server),
  };
}
