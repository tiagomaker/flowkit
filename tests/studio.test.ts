import { readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateKeyPair } from "../src/endpoint/index.js";
import { loadFlow } from "../src/flow/load.js";
import type { FlowJSON } from "../src/flow/types.js";
import { flowToTypeScript } from "../src/studio/codegen.js";
import { type StudioServer, startStudioServer } from "../src/studio/server.js";
import { ALIAS, repoPath } from "./helpers.js";

// The booking template's endpoint reads its key at import time.
process.env.FLOW_PRIVATE_KEY = generateKeyPair().privateKey;
delete process.env.FLOW_PASSPHRASE;

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowkit-studio-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

let counter = 0;
async function roundTrip(json: FlowJSON, name?: string) {
  const code = flowToTypeScript(json, name === undefined ? {} : { name });
  const file = join(dir, `flow${++counter}.ts`);
  await writeFile(file, code);
  const loaded = await loadFlow(file, { alias: ALIAS });
  return { code, loaded };
}

/** Type errors of a generated module, checked against the sources as a project would. */
function typeErrors(file: string): string[] {
  const program = ts.createProgram([file], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    types: ["node"],
    paths: { "wa-flowkit": [repoPath("src/index.ts")] },
  });
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

describe("flowToTypeScript", () => {
  for (const template of ["booking", "nps", "quote"]) {
    it(`round-trips the ${template} template through builder code`, async () => {
      const source = await loadFlow(repoPath(`templates/${template}/flow.ts`), { alias: ALIAS });
      const { code, loaded } = await roundTrip(source.json, template);
      expect(loaded.json).toEqual(source.json);
      expect(code).toContain("defineFlow({");
      expect(code).not.toContain("export default {");
      expect(loaded.defined?.name).toBe(template);
    });
  }

  const fixtures = readdirSync(repoPath("tests/fixtures")).filter((f) => f.endsWith(".json"));
  for (const fixture of fixtures) {
    it(`round-trips fixtures/${fixture}`, async () => {
      const json = JSON.parse(await readFile(repoPath(`tests/fixtures/${fixture}`), "utf8"));
      const { loaded } = await roundTrip(json);
      expect(loaded.json).toEqual(json);
    });
  }

  it("uses refs, action helpers and plain data examples", () => {
    const code = flowToTypeScript({
      version: "7.3",
      screens: [
        {
          id: "WELCOME",
          title: "Welcome",
          data: { first_name: { type: "string", __example__: "Ana" } },
          layout: {
            type: "SingleColumnLayout",
            children: [
              { type: "TextHeading", text: "${data.first_name}" },
              {
                type: "Footer",
                label: "Next",
                "on-click-action": {
                  name: "navigate",
                  next: { type: "screen", name: "DONE" },
                  payload: { name: "${screen.WELCOME.data.first_name}" },
                },
              },
            ],
          },
        },
        {
          id: "DONE",
          title: "Done",
          terminal: true,
          layout: {
            type: "SingleColumnLayout",
            children: [
              {
                type: "Footer",
                label: "Finish",
                "on-click-action": { name: "complete", payload: {} },
              },
            ],
          },
        },
      ],
    });
    expect(code).toContain(
      'import { $data, $screen, complete, defineFlow, navigate, screen, ui } from "wa-flowkit";',
    );
    expect(code).toContain("ui.heading($data.first_name)");
    expect(code).toContain('navigate("DONE", { name: $screen("WELCOME").data.first_name })');
    expect(code).toContain('ui.footer("Finish", complete())');
    expect(code).toContain('data: { first_name: "Ana" }');
    expect(code).toContain("const welcomeScreen = screen(");
  });

  it("keeps raw JSON when the builders cannot express the Flow", async () => {
    const json = {
      version: "7.3",
      data_channel_uri: "https://example.com",
      screens: [
        {
          id: "ONLY",
          terminal: true,
          layout: { type: "SingleColumnLayout", children: [] },
        },
      ],
    } as unknown as FlowJSON;
    const { code, loaded } = await roundTrip(json);
    expect(code).toContain("export default {");
    expect(loaded.json).toEqual(json);
  });

  it("keeps components the builders would rename as literals", async () => {
    const json: FlowJSON = {
      version: "7.3",
      screens: [
        {
          id: "ONLY",
          terminal: true,
          layout: {
            type: "SingleColumnLayout",
            children: [
              { type: "TextBody", text: "Hi", markdown: true },
              { type: "Mystery", someProp: 1 } as never,
            ],
          },
        },
      ],
    };
    const { loaded } = await roundTrip(json);
    expect(loaded.json).toEqual(json);
  });

  it("writes nested props the way the builders are typed", async () => {
    const json: FlowJSON = {
      version: "7.3",
      screens: [
        {
          id: "MENU",
          title: "Menu",
          layout: {
            type: "SingleColumnLayout",
            children: [
              {
                type: "NavigationList",
                name: "menu",
                "list-items": [
                  {
                    id: "stay",
                    "main-content": { title: "Book a stay", metadata: "2 min" },
                    start: { image: "iVBORw0KGgo=", "alt-text": "A bed" },
                    end: { title: "From $80" },
                    "on-click-action": {
                      name: "navigate",
                      next: { type: "screen", name: "STAY" },
                      payload: {},
                    },
                  },
                ],
              },
            ],
          },
        },
        {
          id: "STAY",
          title: "Stay",
          terminal: true,
          data: {
            init: {
              type: "object",
              properties: { guest: { type: "string" } },
              __example__: { guest: "Ana" },
            },
          },
          layout: {
            type: "SingleColumnLayout",
            children: [
              {
                type: "ImageCarousel",
                images: [
                  { src: "iVBORw0KGgo=", "alt-text": "The room" },
                  { src: "iVBORw0KGgo=", "alt-text": "The view" },
                ],
              },
              {
                type: "Form",
                name: "form",
                "init-values": "${data.init}",
                children: [
                  { type: "TextInput", name: "guest", label: "Guest" },
                  {
                    type: "CalendarPicker",
                    name: "dates",
                    mode: "range",
                    label: { "start-date": "Check-in", "end-date": "Check-out" },
                    "helper-text": { "start-date": "From 3 pm", "end-date": "Until 11 am" },
                    "error-message": { "start-date": "Pick a check-in date" },
                    required: { "start-date": true, "end-date": false },
                  },
                  {
                    type: "Footer",
                    label: "Book",
                    "on-click-action": {
                      name: "complete",
                      payload: { "guest-name": "${form.guest}", dates: "${form.dates}" },
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    };
    const { code, loaded } = await roundTrip(json);
    expect(loaded.json).toEqual(json);
    expect(code).toContain('mainContent: { title: "Book a stay", metadata: "2 min" }');
    expect(code).toContain('label: { startDate: "Check-in", endDate: "Check-out" }');
    // Payload keys are the Flow author's own and stay as written.
    expect(code).toContain('"guest-name": $form.guest');
    expect(typeErrors(join(dir, `flow${counter}.ts`))).toEqual([]);
  }, 60_000);

  it("writes markdown given as an array of lines", async () => {
    const json: FlowJSON = {
      version: "7.3",
      screens: [
        {
          id: "ONLY",
          title: "Only",
          terminal: true,
          layout: {
            type: "SingleColumnLayout",
            children: [
              { type: "TextBody", text: ["Bring:", "- your **ID**"], markdown: true },
              { type: "TextCaption", text: ["~~Free~~ Paid parking"], markdown: true },
              {
                type: "Footer",
                label: "Done",
                "on-click-action": { name: "complete", payload: {} },
              },
            ],
          },
        },
      ],
    };
    const { loaded } = await roundTrip(json);
    expect(loaded.json).toEqual(json);
    expect(typeErrors(join(dir, `flow${counter}.ts`))).toEqual([]);
  }, 60_000);

  it("keeps a data model without examples instead of dropping it", async () => {
    const json = {
      version: "7.3",
      screens: [
        {
          id: "ONLY",
          title: "Only",
          terminal: true,
          data: { name: { type: "string" } },
          layout: {
            type: "SingleColumnLayout",
            children: [{ type: "TextBody", text: "${data.name}" }],
          },
        },
      ],
    } as unknown as FlowJSON;
    const { loaded } = await roundTrip(json);
    expect(loaded.json).toEqual(json);
  });
});

describe("studio server", () => {
  let server: StudioServer;
  let file: string;
  const flow: FlowJSON = {
    version: "7.3",
    screens: [
      {
        id: "ONLY",
        title: "Only",
        terminal: true,
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "Footer", label: "Done", "on-click-action": { name: "complete", payload: {} } },
          ],
        },
      },
    ],
  };

  beforeAll(async () => {
    file = join(dir, "studio-flow.json");
    await writeFile(file, `${JSON.stringify(flow, null, 2)}\n`);
    server = await startStudioServer({
      file,
      port: 0,
      studioDir: repoPath("studio"),
      previewDir: repoPath("preview"),
    });
  });
  afterAll(() => server.close());

  const api = (path: string, init: RequestInit = {}) =>
    fetch(`${server.url}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...init.headers },
    });

  it("reads the document with diagnostics, routes and the component catalog", async () => {
    const res = await fetch(`${server.url}/api/doc`);
    const body = await res.json();
    expect(body.name).toBe("studio-flow");
    expect(body.json).toEqual(flow);
    expect(body.etag).toMatch(/^[0-9a-f]{16}$/);
    expect(body.routes).toEqual({ ONLY: [] });
    expect(body.catalog.components.TextInput.input).toBe(true);
    expect(body.catalog.defaultVersion).toBe("7.3");
  });

  it("saves with the current etag and refuses a stale one", async () => {
    const { etag } = await (await fetch(`${server.url}/api/doc`)).json();
    const next = structuredClone(flow);
    next.screens[0]!.title = "Renamed";
    const saved = await api("/api/doc", {
      method: "PUT",
      body: JSON.stringify({ json: next, etag }),
    });
    expect(saved.status).toBe(200);
    const result = await saved.json();
    expect(result.etag).not.toBe(etag);
    expect(JSON.parse(await readFile(file, "utf8")).screens[0].title).toBe("Renamed");

    const stale = await api("/api/doc", {
      method: "PUT",
      body: JSON.stringify({ json: flow, etag }),
    });
    expect(stale.status).toBe(409);
    expect((await stale.json()).etag).toBe(result.etag);
  });

  it("refuses a stale save when the file on disk no longer parses", async () => {
    const { etag } = await (await fetch(`${server.url}/api/doc`)).json();
    const broken = '{ "version": "7.3", "screens": [ oops';
    await writeFile(file, broken);
    const stale = await api("/api/doc", {
      method: "PUT",
      body: JSON.stringify({ json: flow, etag }),
    });
    expect(stale.status).toBe(409);
    expect(await readFile(file, "utf8")).toBe(broken);

    // "Keep mine" in the editor saves again with the etag of what is on disk.
    const kept = await api("/api/doc", {
      method: "PUT",
      body: JSON.stringify({ json: flow, etag: (await stale.json()).etag }),
    });
    expect(kept.status).toBe(200);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(flow);
  });

  it("validates and generates TypeScript without touching the file", async () => {
    const before = await readFile(file, "utf8");
    const invalid = JSON.stringify({ json: { version: "7.3" } });
    const checked = await (await api("/api/validate", { method: "POST", body: invalid })).json();
    expect(checked.diagnostics.some((d: { severity: string }) => d.severity === "error")).toBe(
      true,
    );

    const request = JSON.stringify({ json: flow, name: "demo" });
    const generated = await (await api("/api/codegen", { method: "POST", body: request })).json();
    expect(generated.code).toContain('name: "demo"');
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("rejects writes from other origins and foreign Host headers", async () => {
    const foreign = await api("/api/validate", {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: JSON.stringify({ json: flow }),
    });
    expect(foreign.status).toBe(403);

    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        `${server.url}/api/doc`,
        { headers: { host: "evil.example" } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.end();
    });
    expect(status).toBe(403);

    const plain = await fetch(`${server.url}/api/validate`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ json: flow }),
    });
    expect(plain.status).toBe(415);
  });

  it("serves the studio and the embedded canvas", async () => {
    for (const path of ["/", "/studio.js", "/studio.css", "/canvas", "/app.js", "/app.css"]) {
      const res = await fetch(`${server.url}${path}`);
      expect(res.status, path).toBe(200);
    }
    expect((await fetch(`${server.url}/nope`)).status).toBe(404);
  });
});
