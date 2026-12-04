import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { generateKeyPair, loadPrivateKey, publicKeyFromPrivate } from "../../endpoint/crypto.js";
import { type Command, parse } from "../command.js";
import { abs, CliError, graphClient, type Io, paint, setting } from "../util.js";

const HELP = `Usage: flowkit keys <generate|upload|status> [options]

Flows with a data endpoint encrypt every request with your business public key.

  generate   Create an RSA-2048 key pair
             --out <dir>          Where to write the PEM files (default: .)
             --passphrase <text>  Encrypt the private key (or set FLOW_PASSPHRASE)
             --force              Overwrite existing files
  upload     Register the public key for a phone number
             --public-key <file>  Default: flow-public.pem, or derived from FLOW_PRIVATE_KEY
             --phone-number-id <id>  Default: $WA_PHONE_NUMBER_ID
  status     Show the key registered for a phone number and its signature status
             --phone-number-id <id>  Default: $WA_PHONE_NUMBER_ID`;

/** The public half of `FLOW_PRIVATE_KEY`. */
function publicKeyFromEnv(io: Io): string {
  try {
    return publicKeyFromPrivate(
      loadPrivateKey(io.env.FLOW_PRIVATE_KEY ?? "", io.env.FLOW_PASSPHRASE || undefined),
    );
  } catch {
    throw new CliError("Could not load FLOW_PRIVATE_KEY.", {
      hint: "Check that it holds the PEM private key and that FLOW_PASSPHRASE matches it.",
    });
  }
}

async function generate(args: string[], io: Io): Promise<number> {
  const { values } = parse("keys", args, {
    out: { type: "string" },
    passphrase: { type: "string" },
    force: { type: "boolean" },
  });
  const p = paint(io.color);
  const dir = abs(io, values.out ?? ".");
  const privatePath = join(dir, "flow-private.pem");
  const publicPath = join(dir, "flow-public.pem");
  if (!values.force && (existsSync(privatePath) || existsSync(publicPath))) {
    throw new CliError(`${relative(io.cwd, privatePath) || privatePath} already exists.`, {
      hint: "Pass --force to replace it. Replacing a key breaks your endpoint until you upload the new one.",
    });
  }
  const passphrase = values.passphrase ?? io.env.FLOW_PASSPHRASE;
  const pair = generateKeyPair(passphrase || undefined);
  await mkdir(dir, { recursive: true });
  await writeFile(privatePath, pair.privateKey, { mode: 0o600 });
  await chmod(privatePath, 0o600);
  await writeFile(publicPath, pair.publicKey);
  const show = (path: string) => relative(io.cwd, path) || path;
  io.stderr(
    [
      `${p.green("✓")} Wrote ${p.bold(show(privatePath))} ${p.dim("(keep it secret, never commit it)")}`,
      `${p.green("✓")} Wrote ${p.bold(show(publicPath))}`,
      "",
      `Next: ${p.cyan("flowkit keys upload")} and set FLOW_PRIVATE_KEY for your endpoint.`,
      "",
    ].join("\n"),
  );
  return 0;
}

async function upload(args: string[], io: Io): Promise<number> {
  const { values } = parse("keys", args, {
    "public-key": { type: "string" },
    "phone-number-id": { type: "string" },
  });
  const phone = setting(
    io,
    values["phone-number-id"],
    "WA_PHONE_NUMBER_ID",
    "--phone-number-id",
    "phone number id",
  );
  let pem: string;
  const file = abs(io, values["public-key"] ?? "flow-public.pem");
  if (values["public-key"] || existsSync(file)) {
    try {
      pem = await readFile(file, "utf8");
    } catch {
      throw new CliError(`Could not read ${values["public-key"]}.`);
    }
  } else if (io.env.FLOW_PRIVATE_KEY) {
    pem = publicKeyFromEnv(io);
  } else {
    throw new CliError("No public key found.", {
      hint: "Run `flowkit keys generate`, pass --public-key, or set FLOW_PRIVATE_KEY.",
    });
  }
  if (!pem.includes("BEGIN PUBLIC KEY")) {
    throw new CliError("That file is not a PEM public key.", {
      hint: "Upload flow-public.pem, never the private key.",
    });
  }
  await graphClient(io).setBusinessPublicKey(phone, pem.trim());
  io.stderr(`${paint(io.color).green("✓")} Public key registered for ${phone}\n`);
  return 0;
}

async function status(args: string[], io: Io): Promise<number> {
  const { values } = parse("keys", args, { "phone-number-id": { type: "string" } });
  const phone = setting(
    io,
    values["phone-number-id"],
    "WA_PHONE_NUMBER_ID",
    "--phone-number-id",
    "phone number id",
  );
  const p = paint(io.color);
  const res = await graphClient(io).getBusinessPublicKey(phone);
  if (!res.business_public_key) {
    io.stdout(
      `${p.yellow("!")} No public key registered for ${phone}. Run \`flowkit keys upload\`.\n`,
    );
    return 1;
  }
  const valid = res.business_public_key_signature_status === "VALID";
  io.stdout(
    `${valid ? p.green("✓") : p.red("✗")} Signature ${res.business_public_key_signature_status ?? "UNKNOWN"}\n${res.business_public_key.trim()}\n`,
  );
  if (io.env.FLOW_PRIVATE_KEY) {
    const mine = publicKeyFromEnv(io);
    const same = mine.replace(/\s/g, "") === res.business_public_key.replace(/\s/g, "");
    io.stdout(
      same
        ? `${p.green("✓")} Matches FLOW_PRIVATE_KEY\n`
        : `${p.red("✗")} Does not match FLOW_PRIVATE_KEY: your endpoint can't decrypt requests\n`,
    );
    if (!same) return 1;
  }
  return valid ? 0 : 1;
}

export const keys: Command = {
  name: "keys",
  summary: "Generate, upload and check the endpoint encryption keys",
  help: HELP,
  async run(args, io) {
    const [sub, ...rest] = args;
    if (sub === "generate") return generate(rest, io);
    if (sub === "upload") return upload(rest, io);
    if (sub === "status") return status(rest, io);
    throw new CliError(sub ? `Unknown keys command "${sub}".` : "Missing a keys command.", {
      hint: "flowkit keys generate | upload | status",
      exitCode: 2,
    });
  },
};
