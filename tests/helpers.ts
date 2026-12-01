import { fileURLToPath } from "node:url";
import type { Io } from "../src/cli/util.js";

const src = (path: string) => fileURLToPath(new URL(`../src/${path}`, import.meta.url));

/** Points flow files at the sources, the same way vitest.config.ts does for test files. */
export const ALIAS: Record<string, string> = {
  "wa-flowkit": src("index.ts"),
  "wa-flowkit/endpoint": src("endpoint/index.ts"),
  "wa-flowkit/graph": src("graph/index.ts"),
};

export const repoPath = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

export interface CapturedIo extends Io {
  out: string[];
  err: string[];
  readonly stdoutText: string;
  readonly stderrText: string;
}

/** An in-process Io that records everything the CLI prints. */
export function captureIo(overrides: Partial<Io> = {}): CapturedIo {
  const out: string[] = [];
  const err: string[] = [];
  return {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    cwd: process.cwd(),
    env: {},
    color: false,
    alias: ALIAS,
    ...overrides,
    out,
    err,
    get stdoutText() {
      return out.join("");
    },
    get stderrText() {
      return err.join("");
    },
  };
}

export interface RecordedCall {
  method: string;
  url: URL;
  body: unknown;
}

/** A fetch double: `responder` returns `[status, json]` for each call. */
export function mockFetch(responder: (call: RecordedCall) => [number, unknown]) {
  const calls: RecordedCall[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    let body: unknown = init?.body;
    if (typeof body === "string") body = JSON.parse(body);
    const call = { method: init?.method ?? "GET", url, body };
    calls.push(call);
    const [status, json] = responder(call);
    return new Response(JSON.stringify(json), { status });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
