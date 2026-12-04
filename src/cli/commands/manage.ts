import type { GraphClient } from "../../graph/client.js";
import { type Command, parse } from "../command.js";
import { CliError, graphClient, type Io, paint, setting, table } from "../util.js";

/** A numeric argument is a Flow id; anything else is looked up by name. */
async function resolveFlowId(
  graph: GraphClient,
  io: Io,
  ref: string,
  waba: string | undefined,
): Promise<string> {
  if (/^\d+$/.test(ref)) return ref;
  const wabaId = setting(io, waba, "WA_WABA_ID", "--waba", "WhatsApp Business Account id");
  const found = await graph.findFlowByName(wabaId, ref);
  if (!found) {
    throw new CliError(`No Flow named "${ref}" on this WhatsApp Business Account.`, {
      hint: "Run `flowkit list` to see your Flows.",
    });
  }
  return found.id;
}

export const publish: Command = {
  name: "publish",
  summary: "Publish a draft Flow so it can be sent to anyone",
  help: `Usage: flowkit publish <id|name> [options]

Publishes a draft. Published Flows can't be edited any more: deploy changes under a
new name instead.

Options:
  --waba <id>   WhatsApp Business Account id, to look the Flow up by name (default: $WA_WABA_ID)
  -h, --help    Show this help`,

  async run(args, io) {
    const { values, positionals } = parse("publish", args, { waba: { type: "string" } });
    const [ref] = positionals;
    if (!ref || positionals.length > 1) {
      throw new CliError("Expected a Flow id or name.", {
        hint: 'flowkit publish "Book a table"',
        exitCode: 2,
      });
    }
    const graph = graphClient(io);
    const id = await resolveFlowId(graph, io, ref, values.waba);
    await graph.publishFlow(id);
    io.stderr(`${paint(io.color).green("✓")} Published ${id}\n`);
    return 0;
  },
};

const STATUS_COLOR = {
  DRAFT: "yellow",
  PUBLISHED: "green",
  DEPRECATED: "dim",
  BLOCKED: "red",
  THROTTLED: "red",
} as const;

export const list: Command = {
  name: "list",
  summary: "List the Flows on your WhatsApp Business Account",
  help: `Usage: flowkit list [options]

Options:
  --waba <id>   WhatsApp Business Account id (default: $WA_WABA_ID)
  --json        Print the raw API result
  -h, --help    Show this help`,

  async run(args, io) {
    const { values } = parse("list", args, { waba: { type: "string" }, json: { type: "boolean" } });
    const waba = setting(io, values.waba, "WA_WABA_ID", "--waba", "WhatsApp Business Account id");
    const flows = await graphClient(io).listFlows(waba);
    if (values.json) {
      io.stdout(`${JSON.stringify(flows, null, 2)}\n`);
      return 0;
    }
    if (flows.length === 0) {
      io.stdout("No Flows yet. Create one with `flowkit deploy flow.ts`.\n");
      return 0;
    }
    const p = paint(io.color);
    const rows = [
      ["ID", "STATUS", "NAME", "CATEGORIES"].map(p.dim),
      ...flows.map((f) => [
        f.id,
        p[STATUS_COLOR[f.status] ?? "dim"](f.status),
        f.validation_errors?.length
          ? `${f.name} ${p.red(`(${f.validation_errors.length} errors)`)}`
          : f.name,
        (f.categories ?? []).join(", "),
      ]),
    ];
    io.stdout(`${table(rows)}\n`);
    return 0;
  },
};

export const send: Command = {
  name: "send",
  summary: "Send a Flow to a phone number to try it for real",
  help: `Usage: flowkit send <id|name> --to <number> [options]

Sends an interactive Flow message. Use --draft to try a Flow before publishing it;
drafts only reach phone numbers registered on your Meta app.

Options:
  --to <number>          Recipient, international format (e.g. 5511999998888)
  --cta <text>           Button label (default: "Open")
  --body <text>          Message body (default: "Tap the button below to continue.")
  --header <text>        Header text
  --footer <text>        Footer text
  --draft                Send the draft version
  --screen <id>          Open on this screen (navigate). Without it the Flow calls your
                         endpoint's INIT (data_exchange)
  --data <json>          Initial data for --screen
  --token <token>        flow_token (default: none is sent; WhatsApp then uses "unused")
  --phone-number-id <id> Sending number (default: $WA_PHONE_NUMBER_ID)
  --waba <id>            To look the Flow up by name (default: $WA_WABA_ID)
  -h, --help             Show this help`,

  async run(args, io) {
    const { values, positionals } = parse("send", args, {
      to: { type: "string" },
      cta: { type: "string" },
      body: { type: "string" },
      header: { type: "string" },
      footer: { type: "string" },
      draft: { type: "boolean" },
      screen: { type: "string" },
      data: { type: "string" },
      token: { type: "string" },
      "phone-number-id": { type: "string" },
      waba: { type: "string" },
    });
    const [ref] = positionals;
    if (!ref || positionals.length > 1 || !values.to) {
      throw new CliError("Expected a Flow and a recipient.", {
        hint: 'flowkit send "Book a table" --to 5511999998888 --draft',
        exitCode: 2,
      });
    }
    const cta = values.cta ?? "Open";
    if (cta.length > 30) {
      throw new CliError(`--cta is ${cta.length} characters; WhatsApp allows 30.`, { exitCode: 2 });
    }
    let data: Record<string, unknown> | undefined;
    if (values.data !== undefined) {
      if (!values.screen) throw new CliError("--data needs --screen.", { exitCode: 2 });
      try {
        data = JSON.parse(values.data) as Record<string, unknown>;
      } catch {
        throw new CliError("--data is not valid JSON.", {
          hint: `--data '{"name":"Ana"}'`,
          exitCode: 2,
        });
      }
    }
    const phoneNumberId = setting(
      io,
      values["phone-number-id"],
      "WA_PHONE_NUMBER_ID",
      "--phone-number-id",
      "sending phone number id",
    );
    const graph = graphClient(io);
    const flowId = await resolveFlowId(graph, io, ref, values.waba);
    const res = await graph.sendFlow({
      phoneNumberId,
      to: values.to.replace(/[^\d]/g, ""),
      flowId,
      cta,
      body: values.body ?? "Tap the button below to continue.",
      ...(values.header ? { header: values.header } : {}),
      ...(values.footer ? { footer: values.footer } : {}),
      ...(values.token ? { flowToken: values.token } : {}),
      mode: values.draft ? "draft" : "published",
      action: values.screen
        ? { type: "navigate", screen: values.screen, ...(data ? { data } : {}) }
        : { type: "data_exchange" },
    });
    io.stderr(`${paint(io.color).green("✓")} Sent to ${values.to}\n`);
    io.stdout(`${res.messages[0]?.id ?? ""}\n`);
    return 0;
  },
};
