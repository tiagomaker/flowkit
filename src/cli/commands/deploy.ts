import { basename, extname } from "node:path";
import { loadFlow } from "../../flow/load.js";
import type { FlowCategory } from "../../flow/types.js";
import type { FlowValidationError } from "../../graph/client.js";
import { formatDiagnostics, validateFlow } from "../../validate/index.js";
import { type Command, parse } from "../command.js";
import { abs, CliError, graphClient, type Io, paint, setting } from "../util.js";

const CATEGORIES: readonly FlowCategory[] = [
  "SIGN_UP",
  "SIGN_IN",
  "APPOINTMENT_BOOKING",
  "LEAD_GENERATION",
  "CONTACT_US",
  "CUSTOMER_SUPPORT",
  "SURVEY",
  "SHOPPING",
  "OTHER",
];

/** Formats WhatsApp's own validation errors (returned by the assets upload). */
export function formatRemoteErrors(errors: FlowValidationError[], io: Io): string {
  const p = paint(io.color);
  return errors
    .map((e) => {
      const where =
        e.line_start !== undefined ? p.dim(` (line ${e.line_start}:${e.column_start ?? 0})`) : "";
      const path = e.pointers?.[0]?.path ? p.dim(` at ${e.pointers[0].path}`) : "";
      return `  ${p.red("✗")} ${p.bold(e.error)} ${e.message}${path}${where}`;
    })
    .join("\n");
}

export const deploy: Command = {
  name: "deploy",
  summary: "Create or update a Flow on your WhatsApp Business Account",
  help: `Usage: flowkit deploy <file> [options]

Validates the Flow locally, then creates it on your WhatsApp Business Account, or
updates the draft with the same name, uploads the Flow JSON and prints WhatsApp's
own validation result and a web preview link.

Options:
  --name <name>          Flow name (default: defineFlow({ name }) or the file name)
  --category <c>         Category, repeatable (default: defineFlow({ categories }) or OTHER)
  --endpoint-uri <url>   Data endpoint URL (default: defineFlow({ endpointUri }))
  --waba <id>            WhatsApp Business Account id (default: $WA_WABA_ID)
  --publish              Publish after a clean upload. Published Flows can't be edited
  --force                Upload even when local validation finds errors
  -h, --help             Show this help

Environment: WA_ACCESS_TOKEN (required), WA_WABA_ID`,

  async run(args, io) {
    const { values, positionals } = parse("deploy", args, {
      name: { type: "string" },
      category: { type: "string", multiple: true },
      "endpoint-uri": { type: "string" },
      waba: { type: "string" },
      publish: { type: "boolean" },
      force: { type: "boolean" },
    });
    const [input] = positionals;
    if (!input || positionals.length > 1) {
      throw new CliError("Expected exactly one Flow file.", {
        hint: "flowkit deploy flow.ts --publish",
        exitCode: 2,
      });
    }
    const p = paint(io.color);
    const waba = setting(io, values.waba, "WA_WABA_ID", "--waba", "WhatsApp Business Account id");
    const graph = graphClient(io);

    const loaded = await loadFlow(abs(io, input), io.alias ? { alias: io.alias } : {});
    const local = validateFlow(loaded.json, { minSeverity: "error" });
    if (!local.valid) {
      io.stderr(`${formatDiagnostics(local, { color: io.color, file: input })}\n`);
      if (!values.force) {
        throw new CliError("Not deploying a Flow with errors.", {
          hint: "Fix the errors above, or pass --force to let WhatsApp judge.",
        });
      }
    }

    const name =
      values.name ?? loaded.defined?.name ?? basename(input, extname(input)).replace(/\.flow$/, "");
    const categories = (values.category?.map((c) => c.toUpperCase()) ??
      loaded.defined?.categories ?? ["OTHER"]) as FlowCategory[];
    const unknown = categories.filter((c) => !CATEGORIES.includes(c));
    if (unknown.length > 0) {
      throw new CliError(
        `Unknown categor${unknown.length === 1 ? "y" : "ies"}: ${unknown.join(", ")}.`,
        {
          hint: `Use one or more of ${CATEGORIES.join(", ")}.`,
          exitCode: 2,
        },
      );
    }
    const endpointUri = values["endpoint-uri"] ?? loaded.defined?.endpointUri;

    const existing = await graph.findFlowByName(waba, name);
    let id: string;
    if (existing) {
      if (existing.status !== "DRAFT") {
        throw new CliError(
          `The Flow "${name}" (${existing.id}) is ${existing.status} and can no longer be edited.`,
          {
            hint: `Published Flows are immutable on WhatsApp. Deploy under a new name, e.g. --name "${name} v2".`,
          },
        );
      }
      id = existing.id;
      await graph.updateFlowMetadata(id, {
        categories,
        ...(endpointUri !== undefined ? { endpointUri } : {}),
      });
      io.stderr(`${p.dim("•")} Updating draft ${p.bold(name)} ${p.dim(id)}\n`);
    } else {
      const created = await graph.createFlow(waba, {
        name,
        categories,
        ...(endpointUri !== undefined ? { endpointUri } : {}),
      });
      id = created.id;
      io.stderr(`${p.green("+")} Created ${p.bold(name)} ${p.dim(id)}\n`);
    }

    const upload = await graph.uploadFlowJson(id, loaded.json);
    if (upload.validation_errors.length > 0) {
      io.stderr(
        `${p.red("✗")} WhatsApp rejected the Flow JSON:\n${formatRemoteErrors(upload.validation_errors, io)}\n`,
      );
      return 1;
    }
    io.stderr(`${p.green("✓")} Flow JSON accepted by WhatsApp\n`);

    if (values.publish) {
      await graph.publishFlow(id);
      io.stderr(`${p.green("✓")} Published\n`);
    }

    const preview = await graph.getPreviewUrl(id).catch(() => undefined);
    if (preview) io.stderr(`${p.dim("Preview:")} ${p.cyan(preview.preview_url)}\n`);
    io.stdout(`${id}\n`);
    return 0;
  },
};
