import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import type { FlowJSON } from "../../flow/types.js";
import { DEFAULT_VERSION } from "../../flow/versions.js";
import { startStudioServer } from "../../studio/server.js";
import { type Command, parse } from "../command.js";
import { abs, CliError, packageRoot, paint } from "../util.js";

/** What `flowkit studio` writes when the file does not exist yet: two screens to build on. */
export function starterFlow(): FlowJSON {
  return {
    version: DEFAULT_VERSION,
    screens: [
      {
        id: "WELCOME",
        title: "Welcome",
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextHeading", text: "Hi there" },
            { type: "TextBody", text: "Tell us a little about yourself to get started." },
            { type: "TextInput", name: "first_name", label: "First name", required: true },
            {
              type: "Footer",
              label: "Continue",
              "on-click-action": {
                name: "navigate",
                next: { type: "screen", name: "DONE" },
                payload: {},
              },
            },
          ],
        },
      },
      {
        id: "DONE",
        title: "All set",
        terminal: true,
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextHeading", text: "Thanks!" },
            { type: "TextBody", text: "We will reply in this chat shortly." },
            {
              type: "Footer",
              label: "Done",
              "on-click-action": {
                name: "complete",
                // biome-ignore lint/suspicious/noTemplateCurlyInString: a Flow binding, not JS
                payload: { first_name: "${screen.WELCOME.form.first_name}" },
              },
            },
          ],
        },
      },
    ],
  };
}

const EDITABLE = new Set([".json", ".yaml", ".yml"]);

export const studio: Command = {
  name: "studio",
  summary: "Design a Flow visually: screens, components and actions, saved to JSON or YAML",
  help: `Usage: flowkit studio [file] [options]

Opens a visual editor for a Flow JSON (or YAML) file. Add screens, drag components
from the palette, edit their properties and actions, and try the Flow on the phone
canvas as you go. The validator runs on every change. Saves go straight to the file,
and a change made to it by another program is never overwritten silently.

The file defaults to flow.json and is created with a starter Flow when it does not
exist. To move a design into a TypeScript project, use "Copy as TypeScript" in the
studio: it writes the same Flow with the defineFlow builders.

Options:
  -p, --port <port>   Port (default: 4646)
  --host <host>       Interface to listen on (default: 127.0.0.1)
  --no-open           Don't open the browser
  -h, --help          Show this help`,

  async run(args, io) {
    const { values, positionals } = parse("studio", args, {
      port: { type: "string", short: "p" },
      host: { type: "string" },
      "no-open": { type: "boolean" },
    });
    if (positionals.length > 1) {
      throw new CliError("Expected at most one Flow file.", {
        hint: "flowkit studio flow.json",
        exitCode: 2,
      });
    }
    const input = positionals[0] ?? "flow.json";
    const ext = extname(input).toLowerCase();
    if (!EDITABLE.has(ext)) {
      throw new CliError(`The studio edits Flow JSON or YAML files, not ${ext || input}.`, {
        hint:
          ext === ".ts" || ext === ".js" || ext === ".mts" || ext === ".mjs"
            ? "Builder code is yours to edit: preview it with `flowkit dev`, or design in a .json file and use Copy as TypeScript."
            : "flowkit studio flow.json",
        exitCode: 2,
      });
    }
    const port = values.port === undefined ? 4646 : Number(values.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new CliError(`--port must be a number between 0 and 65535, got "${values.port}".`, {
        exitCode: 2,
      });
    }

    const p = paint(io.color);
    const file = abs(io, input);
    const shown = relative(io.cwd, file) || input;
    if (!existsSync(file)) {
      const starter = starterFlow();
      const text =
        ext === ".json"
          ? `${JSON.stringify(starter, null, 2)}\n`
          : stringifyYaml(starter, { lineWidth: 0 });
      try {
        await writeFile(file, text, { flag: "wx" });
      } catch (error) {
        throw new CliError(`Cannot create ${shown}: ${(error as Error).message}`);
      }
      io.stderr(`${p.green("✓")} Created ${p.bold(shown)} with a starter Flow\n`);
    }

    const time = () => p.dim(new Date().toTimeString().slice(0, 8));
    let server: Awaited<ReturnType<typeof startStudioServer>>;
    try {
      server = await startStudioServer({
        file,
        port,
        ...(values.host ? { host: values.host } : {}),
        studioDir: join(packageRoot(), "studio"),
        previewDir: join(packageRoot(), "preview"),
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

    io.stderr(
      `\n  ${p.bold("flowkit studio")} ${p.dim(shown)}\n\n  ${p.green("➜")}  ${p.cyan(server.url)}\n\n  ${p.dim("Changes are saved to the file. Ctrl+C to stop.")}\n\n`,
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
