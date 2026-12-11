import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { GraphClient } from "../graph/client.js";

/** Everything a command touches outside its arguments, so tests can run the CLI in-process. */
export interface Io {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
  env: Record<string, string | undefined>;
  /** Colours on or off. */
  color: boolean;
  /** Replaces the global fetch for Graph API calls. */
  fetch?: typeof fetch;
  /** Extra module aliases for flow files (tests run against the sources). */
  alias?: Record<string, string>;
  /** Opens a URL in the browser. No-op when absent. */
  open?: (url: string) => void;
  /** Long-running commands (`dev`) stop when this aborts. Without it they run until killed. */
  signal?: AbortSignal;
}

/** A failure the user can fix: printed without a stack trace. */
export class CliError extends Error {
  override name = "CliError";
  readonly exitCode: number;
  readonly hint: string | undefined;

  constructor(message: string, options: { hint?: string; exitCode?: number } = {}) {
    super(message);
    this.hint = options.hint;
    this.exitCode = options.exitCode ?? 1;
  }
}

export function parsePort(value: string | undefined, defaultPort: number): number {
  if (value === undefined) return defaultPort;
  const port = Number(value);
  if (value.trim() === "" || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CliError(`--port must be a number between 0 and 65535, got "${value}".`, {
      exitCode: 2,
    });
  }
  return port;
}

export interface Paint {
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  green(text: string): string;
  yellow(text: string): string;
  cyan(text: string): string;
}

export function paint(enabled: boolean): Paint {
  const wrap = (open: number, close: number) => (text: string) =>
    enabled ? `\x1b[${open}m${text}\x1b[${close}m` : text;
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    green: wrap(32, 39),
    yellow: wrap(33, 39),
    cyan: wrap(36, 39),
  };
}

/** Colour default shared by the CLI and the formatter: TTY on, `NO_COLOR` off, `FORCE_COLOR` on. */
export function colorEnabled(env: Record<string, string | undefined>, isTTY: boolean): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0") return true;
  return isTTY;
}

let cachedRoot: string | undefined;

/**
 * The installed package's root (where `templates/` and `preview/` live). Works from `src/`
 * during development and from any chunk under `dist/` once built.
 */
export function packageRoot(): string {
  if (cachedRoot) return cachedRoot;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      try {
        const pkg = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string };
        if (pkg.name === "wa-flowkit") {
          cachedRoot = dir;
          return dir;
        }
      } catch {
        // keep walking up
      }
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error("flowkit: could not locate its own package.json");
    dir = parent;
  }
}

export function packageVersion(): string {
  const pkg = JSON.parse(readFileSync(join(packageRoot(), "package.json"), "utf8")) as {
    version: string;
  };
  return pkg.version;
}

/** Reads a required setting from a flag or an environment variable. */
export function setting(
  io: Io,
  value: string | undefined,
  envName: string,
  flag: string,
  what: string,
): string {
  const found = value ?? io.env[envName];
  if (found) return found;
  throw new CliError(`Missing ${what}.`, {
    hint: `Pass ${flag} or set ${envName} (a .env file in the current directory works too).`,
  });
}

export function graphClient(io: Io): GraphClient {
  const accessToken = io.env.WA_ACCESS_TOKEN;
  if (!accessToken) {
    throw new CliError("Missing a Graph API access token.", {
      hint: "Set WA_ACCESS_TOKEN to a system-user token with the whatsapp_business_management permission (and whatsapp_business_messaging to send).",
    });
  }
  return new GraphClient({
    accessToken,
    ...(io.env.FLOWKIT_GRAPH_VERSION ? { version: io.env.FLOWKIT_GRAPH_VERSION } : {}),
    ...(io.env.FLOWKIT_GRAPH_URL ? { baseUrl: io.env.FLOWKIT_GRAPH_URL } : {}),
    ...(io.fetch ? { fetch: io.fetch } : {}),
  });
}

/** Resolves a user path against the CLI's working directory. */
export function abs(io: Io, path: string): string {
  return resolve(io.cwd, path);
}

/** Pads columns for a plain-text table. Widths ignore ANSI codes. */
export function table(rows: string[][]): string {
  const visible = (s: string) => stripVTControlCharacters(s).length;
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, i) => {
      widths[i] = Math.max(widths[i] ?? 0, visible(cell));
    });
  }
  return rows
    .map((row) =>
      row
        .map((cell, i) =>
          i === row.length - 1 ? cell : cell + " ".repeat((widths[i] ?? 0) - visible(cell)),
        )
        .join("  "),
    )
    .join("\n");
}
