import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type DevServer, startDevServer } from "../src/dev/server.js";
import { generateKeyPair } from "../src/endpoint/index.js";
import { ALIAS, repoPath } from "./helpers.js";

// The booking endpoint reads its key at import time.
process.env.FLOW_PRIVATE_KEY = generateKeyPair().privateKey;
delete process.env.FLOW_PASSPHRASE;

function serve(file: string): Promise<DevServer> {
  return startDevServer({
    file,
    port: 0,
    watch: false,
    previewDir: repoPath("preview"),
    alias: ALIAS,
    log: () => {},
  });
}

async function act(server: DevServer, body: unknown) {
  const res = await fetch(`${server.url}/api/action`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("dev server with an endpoint", () => {
  let server: DevServer;
  beforeAll(async () => {
    server = await serve(repoPath("templates/booking/flow.ts"));
  });
  afterAll(() => server.close());

  it("serves the Flow, its routes and its diagnostics", async () => {
    const res = await fetch(`${server.url}/api/flow`);
    expect(res.status).toBe(200);
    const state = (await res.json()) as Record<string, unknown>;
    expect(state).toMatchObject({
      name: "flow.ts",
      version: 1,
      hasEndpoint: true,
      diagnostics: [],
    });
    expect(state.error).toBeUndefined();
    const json = state.json as { screens: Array<{ id: string }> };
    expect(json.screens.map((s) => s.id)).toEqual(["SERVICE", "SLOT", "DETAILS", "SUMMARY"]);
    expect(state.routes).toMatchObject({ SERVICE: ["SLOT"] });
  });

  it("runs endpoint actions in-process", async () => {
    const { status, body } = await act(server, { action: "INIT" });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      request: { action: "INIT", flow_token: "flowkit-dev" },
    });
    expect((body.response as { screen: string }).screen).toBe("SERVICE");
    expect(typeof body.ms).toBe("number");
  });

  it("rejects a malformed action", async () => {
    const { status, body } = await act(server, "{nope");
    expect(status).toBe(400);
    expect(body.ok).toBe(false);
    expect(String(body.error)).toMatch(/^Bad request:/);
  });

  it("serves the preview app and nothing else", async () => {
    const page = await fetch(`${server.url}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    await page.arrayBuffer();

    for (const asset of ["/app.js", "/app.css"]) {
      const res = await fetch(`${server.url}${asset}`);
      expect(res.status, asset).toBe(200);
      await res.arrayBuffer();
    }

    const missing = await fetch(`${server.url}/../package.json`);
    expect(missing.status).toBe(404);
    await missing.arrayBuffer();
    expect((await fetch(`${server.url}/nope`)).status).toBe(404);
  });

  it("pushes a reload event to the preview", async () => {
    const controller = new AbortController();
    const res = await fetch(`${server.url}/api/events`, { signal: controller.signal });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = "";
    const read = async (until: string) => {
      while (!text.includes(until)) text += decoder.decode((await reader.read()).value);
    };
    await read("event: hello");
    const before = Number(/event: hello\ndata: (\d+)/.exec(text)?.[1]);
    await server.reload();
    await read("event: reload");
    expect(text).toContain(`event: reload\ndata: ${before + 1}`);
    controller.abort();
  });
});

describe("dev server without an endpoint", () => {
  let server: DevServer;
  beforeAll(async () => {
    server = await serve(repoPath("templates/nps/flow.ts"));
  });
  afterAll(() => server.close());

  it("explains that data_exchange has nothing to call", async () => {
    const { body } = await act(server, { action: "data_exchange", screen: "RATE", data: {} });
    expect(body.ok).toBe(false);
    expect(String(body.error)).toContain("no `endpoint` export");
  });
});

describe("dev server with a broken Flow file", () => {
  let dir: string;
  let server: DevServer;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "flowkit-dev-"));
    await writeFile(join(dir, "flow.ts"), "export default {;\n");
    server = await serve(join(dir, "flow.ts"));
  });
  afterAll(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps running and reports the error, then recovers", async () => {
    const broken = (await (await fetch(`${server.url}/api/flow`)).json()) as Record<
      string,
      unknown
    >;
    expect(typeof broken.error).toBe("string");
    expect(broken.json).toBeUndefined();

    await writeFile(join(dir, "flow.ts"), JSON_FLOW);
    await server.reload();
    const fixed = (await (await fetch(`${server.url}/api/flow`)).json()) as Record<string, unknown>;
    expect(fixed.error).toBeUndefined();
    expect(fixed.diagnostics).toEqual([]);
  });
});

describe("dev server on a port that is taken", () => {
  it("fails without leaving a file watcher behind", async () => {
    const file = repoPath("templates/nps/flow.ts");
    const first = await serve(file);
    const watchers = () =>
      process.getActiveResourcesInfo().filter((name) => name === "FSEventWrap").length;
    const before = watchers();
    try {
      await expect(
        startDevServer({
          file,
          port: Number(new URL(first.url).port),
          previewDir: repoPath("preview"),
          alias: ALIAS,
        }),
      ).rejects.toMatchObject({ code: "EADDRINUSE" });
      // An open watcher would keep `flowkit dev` running after it reported the error.
      expect(watchers()).toBe(before);
    } finally {
      await first.close();
    }
  });
});

describe("dev server watching the Flow file", () => {
  let dir: string;
  let file: string;
  let server: DevServer;
  const flowTitled = (title: string) =>
    JSON.stringify({
      version: "7.3",
      screens: [
        {
          id: "HELLO",
          title,
          terminal: true,
          success: true,
          layout: {
            type: "SingleColumnLayout",
            children: [
              {
                type: "Footer",
                label: "Done",
                "on-click-action": { name: "complete", payload: {} },
              },
            ],
          },
        },
      ],
    });
  const titleBecomes = (title: string) =>
    vi.waitFor(
      async () => {
        const state = (await (await fetch(`${server.url}/api/flow`)).json()) as {
          json?: { screens: Array<{ title: string }> };
        };
        expect(state.json?.screens[0]?.title).toBe(title);
      },
      { timeout: 8000, interval: 50 },
    );

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "flowkit-dev-"));
    file = join(dir, "flow.json");
    await writeFile(file, flowTitled("One"));
    server = await startDevServer({
      file,
      port: 0,
      previewDir: repoPath("preview"),
      alias: ALIAS,
    });
  });
  afterAll(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("reloads on an in-place write that follows an atomic save", async () => {
    await titleBecomes("One");
    // An atomic save: write a sibling file, then rename it over the Flow.
    await writeFile(`${file}.tmp`, flowTitled("Two"));
    await rename(`${file}.tmp`, file);
    await titleBecomes("Two");
    // On Linux the directory watcher alone no longer sees this file after the rename.
    await writeFile(file, flowTitled("Three"));
    await titleBecomes("Three");
  }, 30_000);
});

const JSON_FLOW = `export default {
  version: "7.2",
  screens: [
    {
      id: "HELLO",
      title: "Hello",
      terminal: true,
      layout: {
        type: "SingleColumnLayout",
        children: [
          { type: "TextBody", text: "Hi there" },
          { type: "Footer", label: "Done", "on-click-action": { name: "complete", payload: {} } },
        ],
      },
    },
  ],
};
`;
