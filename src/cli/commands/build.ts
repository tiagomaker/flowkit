import { mkdir, writeFile } from "node:fs/promises";
import { dirname, relative } from "node:path";
import { loadFlow } from "../../flow/load.js";
import { formatDiagnostics, validateFlow } from "../../validate/index.js";
import { type Command, parse } from "../command.js";
import { abs, CliError, paint } from "../util.js";

export const build: Command = {
  name: "build",
  summary: "Compile a Flow to the JSON you upload to WhatsApp",
  help: `Usage: flowkit build <file> [options]

Loads a Flow (TypeScript, JavaScript, JSON or YAML), validates it and prints the
Flow JSON, or writes it to a file. Refuses to build a Flow with errors.

Options:
  -o, --out <file>     Write to a file instead of stdout
  --minify             No indentation
  --force              Build even when the Flow has errors
  -h, --help           Show this help`,

  async run(args, io) {
    const { values, positionals } = parse("build", args, {
      out: { type: "string", short: "o" },
      minify: { type: "boolean" },
      force: { type: "boolean" },
    });
    const [input] = positionals;
    if (!input || positionals.length > 1) {
      throw new CliError("Expected exactly one Flow file.", {
        hint: "flowkit build flow.ts -o flow.json",
        exitCode: 2,
      });
    }
    const p = paint(io.color);
    const loaded = await loadFlow(abs(io, input), io.alias ? { alias: io.alias } : {});
    const result = validateFlow(loaded.json, { minSeverity: "error" });
    if (!result.valid) {
      io.stderr(`${formatDiagnostics(result, { color: io.color, file: input })}\n`);
      if (!values.force) {
        throw new CliError("Not building a Flow with errors.", {
          hint: "Fix the errors above, or pass --force to build anyway.",
        });
      }
    }
    const json = `${JSON.stringify(loaded.json, null, values.minify ? undefined : 2)}\n`;
    if (!values.out) {
      io.stdout(json);
      return 0;
    }
    const out = abs(io, values.out);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, json);
    io.stderr(
      `${p.green("✓")} Wrote ${relative(io.cwd, out) || out} ${p.dim(`(${loaded.json.screens.length} screens, ${Buffer.byteLength(json)} bytes)`)}\n`,
    );
    return 0;
  },
};
