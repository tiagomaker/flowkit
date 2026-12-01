import { FlowLoadError } from "../flow/load.js";
import { GraphApiError } from "../graph/client.js";
import type { Command } from "./command.js";
import { build } from "./commands/build.js";
import { deploy } from "./commands/deploy.js";
import { dev } from "./commands/dev.js";
import { init } from "./commands/init.js";
import { keys } from "./commands/keys.js";
import { list, publish, send } from "./commands/manage.js";
import { studio } from "./commands/studio.js";
import { validate } from "./commands/validate.js";
import { CliError, type Io, packageVersion, paint } from "./util.js";

export const COMMANDS: readonly Command[] = [
  init,
  dev,
  studio,
  validate,
  build,
  deploy,
  publish,
  list,
  send,
  keys,
];

function globalHelp(io: Io): string {
  const p = paint(io.color);
  const width = Math.max(...COMMANDS.map((c) => c.name.length));
  return `${p.bold("flowkit")} ${p.dim(packageVersion())}  Build, preview and ship WhatsApp Flows

Usage: flowkit <command> [options]

Commands:
${COMMANDS.map((c) => `  ${c.name.padEnd(width)}  ${c.summary}`).join("\n")}

Options:
  -h, --help     Show help (also: flowkit <command> --help)
  -v, --version  Print the version

Docs: https://github.com/tiagomaker/flowkit`;
}

function report(error: unknown, io: Io): number {
  const p = paint(io.color);
  if (error instanceof CliError) {
    io.stderr(`${p.red("error")} ${error.message}\n`);
    if (error.hint) io.stderr(`${p.dim(error.hint)}\n`);
    return error.exitCode;
  }
  if (error instanceof GraphApiError) {
    const code = [error.code, error.subcode].filter((c) => c !== undefined).join("/");
    io.stderr(`${p.red("Graph API error")}${code ? p.dim(` (${code})`) : ""} ${error.message}\n`);
    if (error.status === 401 || error.code === 190) {
      io.stderr(`${p.dim("The access token is invalid or expired. Check WA_ACCESS_TOKEN.")}\n`);
    }
    if (error.fbtraceId) io.stderr(`${p.dim(`fbtrace_id ${error.fbtraceId}`)}\n`);
    return 1;
  }
  if (error instanceof FlowLoadError) {
    io.stderr(`${p.red("error")} ${error.message}\n`);
    return 1;
  }
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  io.stderr(`${p.red("Unexpected error")} ${detail}\n`);
  io.stderr(`${p.dim("Please report it: https://github.com/tiagomaker/flowkit/issues")}\n`);
  return 1;
}

/** Runs the CLI in-process and returns the exit code. */
export async function run(argv: string[], io: Io): Promise<number> {
  const [first, ...rest] = argv;
  if (first === undefined || first === "-h" || first === "--help" || first === "help") {
    const topic = first === "help" ? COMMANDS.find((c) => c.name === rest[0]) : undefined;
    io.stdout(`${topic ? topic.help : globalHelp(io)}\n`);
    return 0;
  }
  if (first === "-v" || first === "--version") {
    io.stdout(`${packageVersion()}\n`);
    return 0;
  }
  const command = COMMANDS.find((c) => c.name === first);
  if (!command) {
    const p = paint(io.color);
    io.stderr(`${p.red("error")} Unknown command "${first}".\n`);
    io.stderr(`${p.dim("Run `flowkit --help` to see the commands.")}\n`);
    return 2;
  }
  if (rest.includes("-h") || rest.includes("--help")) {
    io.stdout(`${command.help}\n`);
    return 0;
  }
  try {
    return await command.run(rest, io);
  } catch (error) {
    return report(error, io);
  }
}
