import { existsSync } from "node:fs";
import { cp, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { type Command, parse } from "../command.js";
import { abs, CliError, packageRoot, packageVersion, paint } from "../util.js";

export const TEMPLATES = {
  nps: "Net Promoter Score survey: a static Flow, no endpoint needed",
  quote: "Insurance quote: dynamic pricing computed by your endpoint",
  booking: "Appointment booking: live availability, validation errors and a summary",
} as const;

type Template = keyof typeof TEMPLATES;

function packageName(dir: string): string {
  const name = basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[-_.]+$/g, "");
  return name || "my-flow";
}

export const init: Command = {
  name: "init",
  summary: "Start a new Flow project from a template",
  help: `Usage: flowkit init [dir] [options]

Creates a project with a typed Flow, an endpoint server, a .env template and scripts
for dev, validate and deploy.

Options:
  -t, --template <name>   ${Object.keys(TEMPLATES).join(" | ")} (default: booking)
  -h, --help              Show this help

Templates:
${Object.entries(TEMPLATES)
  .map(([name, text]) => `  ${name.padEnd(9)} ${text}`)
  .join("\n")}`,

  async run(args, io) {
    const { values, positionals } = parse("init", args, {
      template: { type: "string", short: "t" },
    });
    if (positionals.length > 1) {
      throw new CliError("Expected at most one directory.", {
        hint: "flowkit init my-flow",
        exitCode: 2,
      });
    }
    const template = (values.template ?? "booking") as Template;
    if (!(template in TEMPLATES)) {
      throw new CliError(`Unknown template "${values.template}".`, {
        hint: `Use one of: ${Object.keys(TEMPLATES).join(", ")}.`,
        exitCode: 2,
      });
    }
    const dir = abs(io, positionals[0] ?? ".");
    if (existsSync(dir) && (await readdir(dir)).length > 0) {
      throw new CliError(`${relative(io.cwd, dir) || "The current directory"} is not empty.`, {
        hint: "Pick a new directory: flowkit init my-flow",
      });
    }

    await cp(join(packageRoot(), "templates", template), dir, { recursive: true });
    for (const dotfile of ["gitignore", "env.example"]) {
      if (existsSync(join(dir, dotfile)))
        await rename(join(dir, dotfile), join(dir, `.${dotfile}`));
    }
    const manifestPath = join(dir, "package.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      name: string;
      dependencies?: Record<string, string>;
    };
    manifest.name = packageName(dir);
    if (manifest.dependencies?.["wa-flowkit"]) {
      manifest.dependencies["wa-flowkit"] = `^${packageVersion()}`;
    }
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

    const p = paint(io.color);
    const where = relative(io.cwd, dir);
    const steps = [where ? `cd ${where}` : undefined, "npm install", "npm run dev"].filter(Boolean);
    io.stderr(
      [
        `${p.green("✓")} Created a ${p.bold(template)} Flow in ${p.bold(where || ".")}`,
        "",
        "Next:",
        ...steps.map((s) => `  ${p.cyan(String(s))}`),
        "",
        `Then read ${p.bold("README.md")} to deploy it to WhatsApp.`,
        "",
      ].join("\n"),
    );
    return 0;
  },
};
