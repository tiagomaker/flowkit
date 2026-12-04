import { relative } from "node:path";
import { FlowLoadError, loadFlow } from "../../flow/load.js";
import { isKnownVersion, KNOWN_VERSIONS } from "../../flow/versions.js";
import { formatDiagnostics, validateFlow } from "../../validate/index.js";
import { type Command, parse } from "../command.js";
import { abs, CliError, paint } from "../util.js";

export const validate: Command = {
  name: "validate",
  summary: "Lint Flow files the way WhatsApp would",
  help: `Usage: flowkit validate <file...> [options]

Lints Flows written in TypeScript/JavaScript (defineFlow), JSON or YAML: structure,
components and their limits, actions, \${data.*}/\${form.*} references, version gates
and the screen graph. Exits with 1 when any file has errors.

Options:
  --json               Print machine-readable results
  --strict             Treat warnings as errors
  --target <version>   Check against another Flow JSON version (e.g. 6.0)
  --quiet              Only print errors
  -h, --help           Show this help`,

  async run(args, io) {
    const { values, positionals } = parse("validate", args, {
      json: { type: "boolean" },
      strict: { type: "boolean" },
      target: { type: "string" },
      quiet: { type: "boolean" },
    });
    if (positionals.length === 0) {
      throw new CliError("No Flow file given.", { hint: "flowkit validate flow.ts", exitCode: 2 });
    }
    if (values.target !== undefined && !isKnownVersion(values.target)) {
      throw new CliError(`Unknown Flow JSON version "${values.target}" for --target.`, {
        hint: `Known versions: ${KNOWN_VERSIONS.join(", ")}.`,
        exitCode: 2,
      });
    }
    const p = paint(io.color);
    const report: Array<Record<string, unknown>> = [];
    let failed = false;

    for (const input of positionals) {
      const file = abs(io, input);
      const shown = relative(io.cwd, file) || input;
      let loaded: Awaited<ReturnType<typeof loadFlow>>;
      try {
        loaded = await loadFlow(file, io.alias ? { alias: io.alias } : {});
      } catch (error) {
        if (!(error instanceof FlowLoadError)) throw error;
        failed = true;
        if (values.json) report.push({ file: shown, valid: false, loadError: error.message });
        else io.stderr(`${p.red("✗")} ${error.message}\n`);
        continue;
      }
      const result = validateFlow(loaded.json, {
        ...(values.target ? { version: values.target } : {}),
        ...(values.quiet ? { minSeverity: "error" as const } : {}),
      });
      const ok = result.valid && !(values.strict && result.warnings > 0);
      if (!ok) failed = true;
      if (values.json) {
        report.push({ file: shown, ...result, valid: ok });
      } else {
        if (positionals.length > 1) io.stdout(`${p.bold(shown)}\n`);
        io.stdout(`${formatDiagnostics(result, { color: io.color, file: shown })}\n`);
        if (positionals.length > 1) io.stdout("\n");
      }
    }

    if (values.json) io.stdout(`${JSON.stringify(report, null, 2)}\n`);
    return failed ? 1 : 0;
  },
};
