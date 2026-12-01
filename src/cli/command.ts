import { type ParseArgsConfig, parseArgs } from "node:util";
import { CliError, type Io } from "./util.js";

export interface Command {
  name: string;
  /** One line for `flowkit --help`. */
  summary: string;
  /** Full help text for `flowkit <command> --help`. */
  help: string;
  run(args: string[], io: Io): Promise<number>;
}

type Options = NonNullable<ParseArgsConfig["options"]>;

/** `node:util` parseArgs with friendly errors. */
export function parse<O extends Options>(command: string, args: string[], options: O) {
  try {
    return parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError(message.replace(/^TypeError \[[A-Z_]+\]: /, ""), {
      hint: `Run \`flowkit ${command} --help\` for usage.`,
      exitCode: 2,
    });
  }
}
