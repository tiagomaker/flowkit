import type { FlowJSON, FlowScreen } from "./types.js";
import { collectActions } from "./walk.js";

/** Screen ids reachable from `screen` through its own `navigate` actions. */
export function navigateTargets(screen: FlowScreen): string[] {
  const targets = new Set<string>();
  for (const { action } of collectActions(screen)) {
    if (action.name === "navigate" && typeof action.next?.name === "string") {
      targets.add(action.next.name);
    }
  }
  return [...targets];
}

export function usesDataExchange(screen: FlowScreen): boolean {
  return collectActions(screen).some(({ action }) => action.name === "data_exchange");
}

/**
 * Builds a routing model for an endpoint-powered Flow. Edges come from `navigate` actions, from
 * explicit `routes` hints and, for a non-terminal screen that talks to the endpoint without a
 * hint, from the next declared screen — the most common shape of a server-driven Flow.
 */
export function inferRoutingModel(
  screens: FlowScreen[],
  routes: Map<string, string[]> = new Map(),
): Record<string, string[]> {
  const model: Record<string, string[]> = {};
  screens.forEach((screen, index) => {
    const edges = new Set(navigateTargets(screen));
    const hinted = routes.get(screen.id);
    if (hinted) {
      for (const id of hinted) edges.add(id);
    } else if (!screen.terminal && usesDataExchange(screen)) {
      const next = screens[index + 1];
      if (next) edges.add(next.id);
    }
    edges.delete(screen.id);
    model[screen.id] = [...edges];
  });
  return model;
}

/**
 * The routing graph the linter reasons about: the explicit `routing_model` when present,
 * otherwise the edges implied by `navigate` actions.
 */
export function routingGraph(flow: FlowJSON): Record<string, string[]> {
  if (flow.routing_model && typeof flow.routing_model === "object") return flow.routing_model;
  const graph: Record<string, string[]> = {};
  for (const screen of flow.screens ?? []) {
    if (screen && typeof screen.id === "string") graph[screen.id] = navigateTargets(screen);
  }
  return graph;
}
