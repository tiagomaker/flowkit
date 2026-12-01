import { isPlainObject } from "../../flow/normalize.js";
import { navigateTargets } from "../../flow/routing.js";
import { escapePointer } from "../../flow/walk.js";
import { type Context, suggest } from "../context.js";

const MAX_BRANCHES = 10;
const CODE = "INVALID_ROUTING_MODEL";

/**
 * Checks the screen graph: the explicit `routing_model` when the Flow has one, otherwise the
 * graph Meta infers from `navigate` actions. Either way there must be a single entry screen,
 * no loops, no unreachable screens, and every path must end at a terminal screen.
 */
export function checkRouting(ctx: Context): void {
  const model = ctx.flow.routing_model as unknown;
  if (model === undefined) {
    // Endpoint Flows without a model are reported by the structure rules.
    if (ctx.endpoint) return;
    analyzeGraph(ctx, navigateGraph(ctx), "/screens", "navigate");
    return;
  }
  if (!isPlainObject(model)) return; // shape is reported by the structure rules
  const graph = checkModel(ctx, model);
  analyzeGraph(ctx, graph, "/routing_model", "routing_model");
}

function navigateGraph(ctx: Context): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const info of ctx.list) {
    graph.set(
      info.id,
      navigateTargets(info.screen).filter((id) => ctx.screens.has(id) && id !== info.id),
    );
  }
  return graph;
}

/** Validates the model's shape and returns its edges between known screens. */
function checkModel(ctx: Context, model: Record<string, unknown>): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const [id, routes] of Object.entries(model)) {
    const path = `/routing_model/${escapePointer(id)}`;
    if (!ctx.screens.has(id)) {
      const guess = suggest(id, ctx.screens.keys());
      ctx.r.error(
        CODE,
        path,
        `The routing model has an entry for "${id}", which is not a screen.`,
        {
          ...(guess && { hint: `Did you mean "${guess}"?` }),
        },
      );
      continue;
    }
    if (!Array.isArray(routes)) {
      ctx.r.error(CODE, path, `Routes of "${id}" must be an array of screen ids.`, { screen: id });
      continue;
    }
    const edges: string[] = [];
    routes.forEach((target, i) => {
      const targetPath = `${path}/${i}`;
      if (typeof target !== "string" || !ctx.screens.has(target)) {
        const guess = typeof target === "string" ? suggest(target, ctx.screens.keys()) : undefined;
        ctx.r.error(CODE, targetPath, `"${String(target)}" is not a screen of this Flow.`, {
          screen: id,
          ...(guess && { hint: `Did you mean "${guess}"?` }),
        });
        return;
      }
      if (target === id) {
        ctx.r.error(CODE, targetPath, `Screen "${id}" cannot route to itself.`, { screen: id });
        return;
      }
      if (!edges.includes(target)) edges.push(target);
    });
    if (edges.length > MAX_BRANCHES) {
      ctx.r.error(
        CODE,
        path,
        `Screen "${id}" has ${edges.length} routes; the limit is ${MAX_BRANCHES}.`,
        { screen: id },
      );
    }
    graph.set(id, edges);
  }

  for (const info of ctx.list) {
    // A screen left out of the model has no forward routes (Meta's examples omit leaf screens).
    if (!graph.has(info.id)) graph.set(info.id, []);
    // Every navigate needs a direct route.
    const routes = graph.get(info.id) ?? [];
    for (const target of navigateTargets(info.screen)) {
      if (target === info.id || !ctx.screens.has(target) || routes.includes(target)) continue;
      ctx.r.error(
        CODE,
        `/routing_model/${escapePointer(info.id)}`,
        `Screen "${info.id}" navigates to "${target}", but the routing model has no such route.`,
        { screen: info.id, hint: `Add "${target}" to the routes of "${info.id}".` },
      );
    }
  }
  return graph;
}

function analyzeGraph(
  ctx: Context,
  graph: Map<string, string[]>,
  basePath: string,
  source: "routing_model" | "navigate",
): void {
  if (ctx.list.length === 0) return;
  const pathOf = (id: string) =>
    source === "routing_model"
      ? `${basePath}/${escapePointer(id)}`
      : (ctx.screens.get(id)?.path ?? basePath);

  const inbound = new Map<string, number>([...graph.keys()].map((id) => [id, 0]));
  for (const edges of graph.values()) {
    for (const target of edges) inbound.set(target, (inbound.get(target) ?? 0) + 1);
  }
  const entries = ctx.list.filter((s) => (inbound.get(s.id) ?? 0) === 0).map((s) => s.id);

  if (entries.length === 0) {
    ctx.r.error(
      CODE,
      basePath,
      "The Flow has no entry screen: every screen is the target of a route.",
      {
        hint: "The first screen must not be routed to from any other screen.",
      },
    );
  } else if (entries.length > 1) {
    ctx.r.error(
      CODE,
      basePath,
      `The Flow has ${entries.length} entry screens (${entries.join(", ")}); it must have exactly one.`,
      {
        hint:
          source === "navigate"
            ? "Connect the extra screens with navigate actions, or remove them."
            : "Route to the extra screens from another screen, or remove them.",
      },
    );
  }

  // Loops.
  const state = new Map<string, 1 | 2>();
  const reported = new Set<string>();
  const stack: string[] = [];
  const dfs = (id: string): void => {
    state.set(id, 1);
    stack.push(id);
    for (const next of graph.get(id) ?? []) {
      const s = state.get(next);
      if (s === 1) {
        const cycle = [...stack.slice(stack.indexOf(next)), next];
        const key = [...cycle].sort().join("|");
        if (!reported.has(key)) {
          reported.add(key);
          ctx.r.error(CODE, pathOf(id), `Loop detected: ${cycle.join(" → ")}.`, {
            screen: id,
            hint: "Routes must only go forward; going back is implicit.",
          });
        }
      } else if (s === undefined) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const id of entries) if (!state.has(id)) dfs(id);
  const reachable = new Set(state.keys());
  for (const info of ctx.list) if (!state.has(info.id)) dfs(info.id);

  // Unreachable screens (only meaningful when there is a single entry).
  if (entries.length === 1) {
    for (const info of ctx.list) {
      if (reachable.has(info.id)) continue;
      ctx.r.error(
        CODE,
        pathOf(info.id),
        `Screen "${info.id}" cannot be reached from the entry screen "${entries[0]}".`,
        { screen: info.id },
      );
    }
  }

  // Dead ends. Legitimate for "detour" screens the user leaves with Back (Meta's own examples
  // have them), so this is informational; a Flow with no terminal screen at all is an error
  // reported by the structure rules.
  for (const info of ctx.list) {
    if (info.terminal || (graph.get(info.id)?.length ?? 0) > 0) continue;
    ctx.r.info(
      "DEAD_END_SCREEN",
      pathOf(info.id),
      `Screen "${info.id}" is not terminal and has no route forward; users can only go back from it.`,
      {
        screen: info.id,
        hint:
          source === "navigate"
            ? 'If it should lead on, add a "navigate" action or mark it "terminal": true.'
            : 'If it should lead on, add a route or mark it "terminal": true.',
      },
    );
  }
}
