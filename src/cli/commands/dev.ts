import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { startDevServer } from "../../dev/server.js";
import { type Command, parse } from "../command.js";
import { abs, CliError, packageRoot, paint } from "../util.js";

export const dev: Command = {
  name: "dev",
  summary: "Preview a Flow on a simulated phone, with live reload and your endpoint",
  help: `Usage: flowkit dev <file> [options]

Opens a local preview of the Flow: every component rendered on a phone, a map of the
screens, the validator's findings and a log of each endpoint exchange. When the file
exports an \`endpoint\` (createFlowEndpoint), data_exchange actions run against it
in-process, unencrypted, so you can build screens and business logic together.
Saving any file next to the Flow reloads the preview.

Options:
  -p, --port <port>   Port (default: 4545)
  --host <host>       Interface to listen on (default: 127.0.0.1)
  --no-open           Don't open the browser
  -h, --help          Show this help`,

  async run(args, io) {
    const { values, positionals } = parse("dev", args, {
      port: { type: "string", short: "p" },
      host: { type: "string" },
      "no-open": { type: "boolean" },
    });
    const [input] = positionals;
    if (!input || positionals.length > 1) {
      throw new CliError("Expected exactly one Flow file.", {
        hint: "flowkit dev flow.ts",
        exitCode: 2,
      });
    }
    const port = values.port === undefined ? 4545 : Number(values.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new CliError(`--port must be a number between 0 and 65535, got "${values.port}".`, {
        exitCode: 2,
      });
    }
    const file = abs(io, input);
    if (!existsSync(file)) {
      throw new CliError(`${input} does not exist.`, { hint: "Create one with `flowkit init`." });
    }

    const p = paint(io.color);
    const time = () => p.dim(new Date().toTimeString().slice(0, 8));
    let server: Awaited<ReturnType<typeof startDevServer>>;
    try {
      server = await startDevServer({
        file,
        port,
        ...(values.host ? { host: values.host } : {}),
        previewDir: join(packageRoot(), "preview"),
        ...(io.alias ? { alias: io.alias } : {}),
        log: (line) => io.stderr(`${time()} ${line}\n`),
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
        throw new CliError(`Port ${port} is already in use.`, {
          hint: "Pass another one with --port.",
        });
      }
      throw error;
    }

    const shown = relative(io.cwd, file) || input;
    io.stderr(
      `\n  ${p.bold("flowkit dev")} ${p.dim(shown)}\n\n  ${p.green("➜")}  ${p.cyan(server.url)}\n\n  ${p.dim("Save the file to reload. Ctrl+C to stop.")}\n\n`,
    );
    if (!values["no-open"]) io.open?.(server.url);

    await new Promise<void>((resolve) => {
      if (!io.signal) return;
      if (io.signal.aborted) resolve();
      else io.signal.addEventListener("abort", () => resolve(), { once: true });
    });
    await server.close();
    return 0;
  },
};
