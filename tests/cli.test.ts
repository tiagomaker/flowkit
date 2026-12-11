import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/cli/run.js";
import { packageVersion } from "../src/cli/util.js";
import { captureIo, mockFetch, type RecordedCall, repoPath } from "./helpers.js";

const GRAPH = "https://graph.test";
const ENV = { WA_ACCESS_TOKEN: "token", WA_WABA_ID: "waba-1", FLOWKIT_GRAPH_URL: GRAPH };

describe("flowkit (global)", () => {
  it("prints help with every command", async () => {
    const io = captureIo();
    expect(await run([], io)).toBe(0);
    for (const name of [
      "init",
      "dev",
      "studio",
      "validate",
      "build",
      "deploy",
      "publish",
      "list",
      "send",
      "keys",
    ]) {
      expect(io.stdoutText).toMatch(new RegExp(`^  ${name}\\s`, "m"));
    }
  });

  it("prints a command's help", async () => {
    const viaTopic = captureIo();
    expect(await run(["help", "deploy"], viaTopic)).toBe(0);
    expect(viaTopic.stdoutText).toContain("Usage: flowkit deploy <file>");

    const viaFlag = captureIo();
    expect(await run(["deploy", "--help"], viaFlag)).toBe(0);
    expect(viaFlag.stdoutText).toBe(viaTopic.stdoutText);
  });

  it("prints the version", async () => {
    const io = captureIo();
    expect(await run(["--version"], io)).toBe(0);
    expect(io.stdoutText).toBe(`${packageVersion()}\n`);
    expect(packageVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("exits 2 on an unknown command", async () => {
    const io = captureIo();
    expect(await run(["deplyo"], io)).toBe(2);
    expect(io.stderrText).toContain('Unknown command "deplyo"');
  });

  it("exits 2 on an unknown option", async () => {
    const io = captureIo();
    expect(await run(["validate", "--nope", "flow.ts"], io)).toBe(2);
  });
});

describe("flowkit validate", () => {
  it("passes a valid template", async () => {
    const io = captureIo({ cwd: repoPath(".") });
    expect(await run(["validate", "templates/nps/flow.ts"], io)).toBe(0);
    expect(io.stdoutText).toContain("Flow is valid");
  });

  it("fails a broken Flow JSON and reports it as JSON", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flowkit-validate-"));
    try {
      await writeFile(
        join(dir, "broken.json"),
        JSON.stringify({
          version: "7.2",
          screens: [{ id: "START", layout: { type: "SingleColumnLayout", children: [] } }],
        }),
      );
      const io = captureIo({ cwd: dir });
      expect(await run(["validate", "broken.json", "--json"], io)).toBe(1);
      const [report] = JSON.parse(io.stdoutText) as Array<{ file: string; valid: boolean }>;
      expect(report).toMatchObject({ file: "broken.json", valid: false });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("exits 2 on a --target that is not a Flow JSON version", async () => {
    const io = captureIo({ cwd: repoPath(".") });
    expect(await run(["validate", "templates/nps/flow.ts", "--target", "9.9"], io)).toBe(2);
    expect(io.stderrText).toContain('Unknown Flow JSON version "9.9" for --target.');
    expect(io.stderrText).toContain("Known versions: 2.1, ");
    expect(io.stdoutText).toBe("");

    const known = captureIo({ cwd: repoPath(".") });
    expect(await run(["validate", "templates/nps/flow.ts", "--target", "7.3"], known)).toBe(0);
  });
});

describe("flowkit init", () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "flowkit-init-"));
  });
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
  });

  it("scaffolds a project from a template", async () => {
    const io = captureIo({ cwd });
    expect(await run(["init", "My Shop!", "-t", "quote"], io)).toBe(0);
    const dir = join(cwd, "My Shop!");
    expect(existsSync(join(dir, ".gitignore"))).toBe(true);
    expect(existsSync(join(dir, ".env.example"))).toBe(true);
    expect(existsSync(join(dir, "flow.ts"))).toBe(true);
    const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    expect(manifest.name).toBe("my-shop");
    expect(manifest.dependencies["wa-flowkit"]).toBe(`^${packageVersion()}`);
    expect(io.stderrText).toContain("Created a quote Flow in My Shop!");
  });

  it("refuses a directory that isn't empty", async () => {
    await mkdir(join(cwd, "taken"));
    await writeFile(join(cwd, "taken", "keep.txt"), "mine");
    const io = captureIo({ cwd });
    expect(await run(["init", "taken"], io)).toBe(1);
    expect(io.stderrText).toContain("taken is not empty");
  });

  it("exits 2 on an unknown template", async () => {
    const io = captureIo({ cwd });
    expect(await run(["init", "x", "-t", "bogus"], io)).toBe(2);
    expect(io.stderrText).toContain('Unknown template "bogus"');
    expect(existsSync(join(cwd, "x"))).toBe(false);
  });
});

describe("flowkit deploy", () => {
  const flow = repoPath("templates/booking/flow.ts");

  /** A Graph API double for one WhatsApp Business Account. */
  function graph(
    existing: Array<{ id: string; name: string; status: string }>,
    upload: unknown = { success: true, validation_errors: [] },
  ) {
    return mockFetch((call: RecordedCall): [number, unknown] => {
      const path = `${call.method} ${call.url.pathname}`;
      if (path.endsWith("/waba-1/flows") && call.method === "GET") {
        return [
          200,
          { data: existing.map((f) => ({ categories: ["OTHER"], validation_errors: [], ...f })) },
        ];
      }
      if (path.endsWith("/waba-1/flows")) return [200, { id: "flow-new" }];
      if (path.endsWith("/assets")) return [200, upload];
      if (call.method === "GET" && call.url.searchParams.get("fields")?.startsWith("preview")) {
        return [
          200,
          {
            preview: {
              preview_url: "https://business.facebook.com/wa/manage/flows/x/preview",
              expires_at: "2030-01-01",
            },
          },
        ];
      }
      return [200, { success: true }];
    });
  }
  const routes = (calls: RecordedCall[]) => calls.map((c) => `${c.method} ${c.url.pathname}`);

  it("creates a new Flow and uploads its JSON", async () => {
    const api = graph([]);
    const io = captureIo({ env: ENV, fetch: api.fetch });
    expect(await run(["deploy", flow], io)).toBe(0);
    expect(io.stdoutText).toBe("flow-new\n");
    expect(routes(api.calls)).toEqual([
      expect.stringMatching(/^GET \/v[\d.]+\/waba-1\/flows$/),
      expect.stringMatching(/^POST \/v[\d.]+\/waba-1\/flows$/),
      expect.stringMatching(/^POST \/v[\d.]+\/flow-new\/assets$/),
      expect.stringMatching(/^GET \/v[\d.]+\/flow-new$/),
    ]);
    expect(api.calls[1]?.body).toMatchObject({
      name: "appointment-booking",
      categories: ["APPOINTMENT_BOOKING"],
    });
    expect(api.calls[0]?.url.searchParams.get("limit")).toBe("100");
    expect(io.stderrText).toContain("Flow JSON accepted by WhatsApp");
  });

  it("updates the draft with the same name and publishes on request", async () => {
    const api = graph([{ id: "flow-7", name: "appointment-booking", status: "DRAFT" }]);
    const io = captureIo({ env: ENV, fetch: api.fetch });
    expect(await run(["deploy", flow, "--publish"], io)).toBe(0);
    expect(routes(api.calls).map((r) => r.replace(/\/v[\d.]+/, ""))).toEqual([
      "GET /waba-1/flows",
      "POST /flow-7",
      "POST /flow-7/assets",
      "POST /flow-7/publish",
      "GET /flow-7",
    ]);
    expect(io.stdoutText).toBe("flow-7\n");
  });

  it("won't touch a published Flow", async () => {
    const api = graph([{ id: "flow-7", name: "appointment-booking", status: "PUBLISHED" }]);
    const io = captureIo({ env: ENV, fetch: api.fetch });
    expect(await run(["deploy", flow], io)).toBe(1);
    expect(io.stderrText).toContain("is PUBLISHED and can no longer be edited");
    expect(api.calls).toHaveLength(1);
  });

  it("reports WhatsApp's own validation errors", async () => {
    const api = graph([], {
      success: true,
      validation_errors: [
        {
          error: "INVALID_PROPERTY_VALUE",
          error_type: "FLOW_JSON_ERROR",
          message: "Bad value.",
          line_start: 4,
          column_start: 9,
        },
      ],
    });
    const io = captureIo({ env: ENV, fetch: api.fetch });
    expect(await run(["deploy", flow], io)).toBe(1);
    expect(io.stderrText).toContain("WhatsApp rejected the Flow JSON");
    expect(io.stderrText).toContain("INVALID_PROPERTY_VALUE Bad value. (line 4:9)");
    expect(io.stdoutText).toBe("");
  });

  it("surfaces Graph API errors", async () => {
    const api = mockFetch(() => [
      401,
      { error: { message: "Invalid OAuth access token.", code: 190, fbtrace_id: "trace" } },
    ]);
    const io = captureIo({ env: ENV, fetch: api.fetch });
    expect(await run(["deploy", flow], io)).toBe(1);
    expect(io.stderrText).toContain("Invalid OAuth access token.");
    expect(io.stderrText).toContain("Check WA_ACCESS_TOKEN");
  });

  it("asks for the account id", async () => {
    const io = captureIo({ env: { WA_ACCESS_TOKEN: "token" } });
    expect(await run(["deploy", flow], io)).toBe(1);
    expect(io.stderrText).toContain("Missing WhatsApp Business Account id.");
    expect(io.stderrText).toContain("Pass --waba or set WA_WABA_ID");
  });
});

describe("flowkit list", () => {
  it("prints a table", async () => {
    const api = mockFetch(() => [
      200,
      {
        data: [
          {
            id: "1",
            name: "signup",
            status: "PUBLISHED",
            categories: ["SIGN_UP"],
            validation_errors: [],
          },
          { id: "2", name: "survey", status: "DRAFT", categories: ["SURVEY"] },
        ],
      },
    ]);
    const io = captureIo({ env: ENV, fetch: api.fetch });
    expect(await run(["list"], io)).toBe(0);
    const lines = io.stdoutText.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^1\s+PUBLISHED\s+signup\s+SIGN_UP$/);
  });

  it("prints JSON", async () => {
    const flows = [
      { id: "1", name: "signup", status: "DRAFT", categories: [], validation_errors: [] },
    ];
    const io = captureIo({ env: ENV, fetch: mockFetch(() => [200, { data: flows }]).fetch });
    expect(await run(["list", "--json"], io)).toBe(0);
    expect(JSON.parse(io.stdoutText)).toEqual(flows);
  });

  it("points an empty account at deploy", async () => {
    const io = captureIo({ env: ENV, fetch: mockFetch(() => [200, { data: [] }]).fetch });
    expect(await run(["list"], io)).toBe(0);
    expect(io.stdoutText).toContain("flowkit deploy flow.ts");
  });
});

describe("flowkit send", () => {
  const env = { ...ENV, WA_PHONE_NUMBER_ID: "phone-1" };
  type Sent = { interactive: { action: { parameters: Record<string, unknown> } } };
  const parameters = (call: RecordedCall | undefined) =>
    (call?.body as Sent | undefined)?.interactive.action.parameters;

  it("sends a flow_token only when --token is given, as its help says", async () => {
    const api = mockFetch(() => [200, { messages: [{ id: "wamid.1" }] }]);
    const io = captureIo({ env, fetch: api.fetch });
    expect(await run(["send", "111", "--to", "5511999998888"], io)).toBe(0);
    expect(io.stdoutText).toBe("wamid.1\n");
    expect(parameters(api.calls[0])).toMatchObject({ flow_id: "111" });
    expect(parameters(api.calls[0])).not.toHaveProperty("flow_token");

    const withToken = captureIo({ env, fetch: api.fetch });
    expect(await run(["send", "111", "--to", "5511999998888", "--token", "abc"], withToken)).toBe(
      0,
    );
    expect(parameters(api.calls[1])).toMatchObject({ flow_token: "abc" });

    const help = captureIo();
    expect(await run(["send", "--help"], help)).toBe(0);
    expect(help.stdoutText).toContain("flow_token (default: none is sent");
  });
});

describe("flowkit keys", () => {
  it("explains a FLOW_PRIVATE_KEY that does not load", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flowkit-keys-"));
    try {
      const api = mockFetch(() => [200, { success: true }]);
      const io = captureIo({
        cwd: dir,
        env: { ...ENV, WA_PHONE_NUMBER_ID: "phone-1", FLOW_PRIVATE_KEY: "garbage" },
        fetch: api.fetch,
      });
      expect(await run(["keys", "upload"], io)).toBe(1);
      expect(io.stderrText).toContain("Could not load FLOW_PRIVATE_KEY.");
      expect(io.stderrText).toContain("FLOW_PASSPHRASE");
      expect(io.stderrText).not.toContain("Unexpected error");
      expect(api.calls).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

it.each(["dev", "studio"])("%s rejects an empty --port", async (command) => {
  const io = captureIo();
  expect(await run([command, "flow.json", "--port="], io)).toBe(2);
  expect(io.stderrText).toContain("--port");
});

describe("flowkit studio", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "flowkit-studio-cli-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const stopped = () => {
    const controller = new AbortController();
    controller.abort();
    return controller.signal;
  };

  it("creates a valid starter Flow and serves it", async () => {
    const opened: string[] = [];
    const io = captureIo({ cwd: dir, signal: stopped(), open: (url) => opened.push(url) });
    expect(await run(["studio", "--port", "0"], io)).toBe(0);
    expect(io.stderrText).toContain("Created flow.json with a starter Flow");
    expect(io.stderrText).toMatch(/flowkit studio flow\.json/);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const check = captureIo({ cwd: dir });
    expect(await run(["validate", "flow.json"], check)).toBe(0);
  });

  it("writes the starter as YAML for a .yaml file and leaves existing files alone", async () => {
    const io = captureIo({ cwd: dir, signal: stopped() });
    expect(await run(["studio", "flow.yaml", "-p", "0", "--no-open"], io)).toBe(0);
    const yaml = await readFile(join(dir, "flow.yaml"), "utf8");
    expect(yaml).toContain("id: WELCOME");

    await writeFile(join(dir, "flow.yaml"), yaml.replace("Hi there", "Hello"));
    const again = captureIo({ cwd: dir, signal: stopped() });
    expect(await run(["studio", "flow.yaml", "-p", "0", "--no-open"], again)).toBe(0);
    expect(again.stderrText).not.toContain("Created");
    expect(await readFile(join(dir, "flow.yaml"), "utf8")).toContain("Hello");
  });

  it("refuses builder code and bad ports", async () => {
    const code = captureIo({ cwd: dir });
    expect(await run(["studio", "flow.ts"], code)).toBe(2);
    expect(code.stderrText).toContain("Copy as TypeScript");
    expect(existsSync(join(dir, "flow.ts"))).toBe(false);

    const port = captureIo({ cwd: dir });
    expect(await run(["studio", "--port", "huge"], port)).toBe(2);
    expect(existsSync(join(dir, "flow.json"))).toBe(false);
  });
});
