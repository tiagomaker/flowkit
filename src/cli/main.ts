#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { run } from "./run.js";
import { colorEnabled, type Io } from "./util.js";

/** Loads ./.env without overriding variables that are already set. */
function loadDotenv(cwd: string): void {
  const file = join(cwd, ".env");
  if (!existsSync(file)) return;
  try {
    const parsed = parseEnv(readFileSync(file, "utf8")) as Record<string, string>;
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    process.stderr.write("flowkit: ignoring an unreadable .env file\n");
  }
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args as string[], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // No browser available: the URL is printed anyway.
  }
}

const cwd = process.cwd();
loadDotenv(cwd);

const controller = new AbortController();
let interrupted = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    controller.abort();
  });
}

const io: Io = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  cwd,
  env: process.env,
  color: colorEnabled(process.env, Boolean(process.stderr.isTTY)),
  open: openBrowser,
  signal: controller.signal,
};

process.exitCode = await run(process.argv.slice(2), io);
