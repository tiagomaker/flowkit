import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { parse as parseYaml } from "yaml";
import { type DefinedFlow, isDefinedFlow } from "./builder.js";
import type { FlowJSON } from "./types.js";

/** Anything with the endpoint SDK's `dispatch` method — usually `createFlowEndpoint(...)`. */
export interface LoadedEndpoint {
  dispatch(request: unknown): Promise<unknown>;
}

export interface LoadedFlow {
  /** Absolute path of the source file. */
  file: string;
  /** The Flow JSON sent to WhatsApp. */
  json: FlowJSON;
  /** Deploy metadata, when the file exports a `defineFlow()` result. */
  defined?: DefinedFlow;
  /** The file's `endpoint` export, used by `flowkit dev` to run your handlers in-process. */
  endpoint?: LoadedEndpoint;
}

export interface LoadFlowOptions {
  /** Extra module aliases for script files, e.g. `{ "my-lib": "/abs/path/to/src/index.ts" }`. */
  alias?: Record<string, string>;
}

export class FlowLoadError extends Error {
  override name = "FlowLoadError";
}

const SCRIPT_EXTENSIONS = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);

/** Points `wa-flowkit` imports inside flow files at this very installation. */
function selfAliases(): Record<string, string> {
  const aliases: Record<string, string> = {};
  for (const spec of ["wa-flowkit/endpoint", "wa-flowkit/graph", "wa-flowkit"]) {
    try {
      aliases[spec] = fileURLToPath(import.meta.resolve(spec));
    } catch {
      // Not resolvable from here (e.g. running from source): jiti falls back to node resolution.
    }
  }
  return aliases;
}

function isEndpoint(value: unknown): value is LoadedEndpoint {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { dispatch?: unknown }).dispatch === "function"
  );
}

function asFlow(value: unknown, file: string): { json: FlowJSON; defined?: DefinedFlow } {
  if (isDefinedFlow(value)) return { json: value.json, defined: value };
  if (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { screens?: unknown }).screens)
  ) {
    return { json: value as FlowJSON };
  }
  throw new FlowLoadError(
    `${file} does not export a Flow. Export the result of defineFlow() as the default export (or as "flow"), or a Flow JSON object with "screens".`,
  );
}

/**
 * Loads a Flow from TypeScript/JavaScript (default export or named `flow`), JSON or YAML.
 * Script files are compiled on the fly and never cached, so reloading picks up edits.
 */
export async function loadFlow(path: string, options: LoadFlowOptions = {}): Promise<LoadedFlow> {
  const file = resolve(path);
  const ext = extname(file).toLowerCase();

  if (SCRIPT_EXTENSIONS.has(ext)) {
    const jiti = createJiti(import.meta.url, {
      moduleCache: false,
      fsCache: false,
      alias: { ...selfAliases(), ...options.alias },
    });
    let mod: Record<string, unknown>;
    try {
      mod = (await jiti.import(file)) as Record<string, unknown>;
    } catch (error) {
      throw new FlowLoadError(
        `Could not load ${file}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    const exported = mod.default ?? mod.flow;
    const flow = asFlow(exported, file);
    const endpoint = mod.endpoint;
    return { file, ...flow, ...(isEndpoint(endpoint) ? { endpoint } : {}) };
  }

  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    throw new FlowLoadError(`Could not read ${file}`, { cause: error });
  }
  let data: unknown;
  try {
    data = ext === ".yaml" || ext === ".yml" ? parseYaml(text) : JSON.parse(text);
  } catch (error) {
    throw new FlowLoadError(
      `${file} is not valid ${ext === ".json" ? "JSON" : "YAML"}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  return { file, ...asFlow(data, file) };
}
