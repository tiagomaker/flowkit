import { type AddressInfo, createServer } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { startDevServer } from "../src/dev/server.js";
import { ALIAS, repoPath } from "./helpers.js";

// The file watcher refuses to start, as it does when the system has no file watches left.
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  watch: () => {
    throw Object.assign(new Error("ENOSPC: System limit for number of file watchers reached"), {
      code: "ENOSPC",
    });
  },
}));

/** A port nothing is listening on. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

describe("dev server whose file watcher cannot start", () => {
  it("fails without leaving the server listening", async () => {
    const port = await freePort();
    await expect(
      startDevServer({
        file: repoPath("templates/nps/flow.ts"),
        port,
        previewDir: repoPath("preview"),
        alias: ALIAS,
        log: () => {},
      }),
    ).rejects.toMatchObject({ code: "ENOSPC" });
    // A server left listening would keep `flowkit dev` running after it reported the error.
    await expect(fetch(`http://127.0.0.1:${port}/api/flow`)).rejects.toThrow();
  });
});
