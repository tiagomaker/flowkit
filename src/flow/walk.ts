import type { FlowAction, FlowComponent, FlowJSON, FlowScreen } from "./types.js";

/** One arm of a conditional: the `If`/`Switch` node's path plus `then`, `else` or a case key. */
export interface BranchStep {
  node: string;
  arm: string;
}

export interface Visit {
  node: FlowComponent;
  /** JSON pointer from the Flow root, e.g. `/screens/0/layout/children/2`. */
  path: string;
  screen: FlowScreen;
  screenIndex: number;
  /** How many `If` components enclose this node. */
  ifDepth: number;
  /** Enclosing components, outermost first. */
  parents: FlowComponent[];
  /** Conditional arms enclosing this node, outermost first. */
  branches: BranchStep[];
  /** The enclosing `Form`, when there is one. */
  form?: FlowComponent;
}

/** Child slots of container components. They are walked, never searched for actions. */
export const CHILD_KEYS = new Set(["children", "then", "else", "cases"]);

export function escapePointer(segment: string | number): string {
  return String(segment).replace(/~/g, "~0").replace(/\//g, "~1");
}

function isComponent(value: unknown): value is FlowComponent {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function walkList(
  list: unknown,
  path: string,
  ctx: Omit<Visit, "node" | "path">,
  visit: (v: Visit) => void,
): void {
  if (!Array.isArray(list)) return;
  list.forEach((child, i) => {
    if (isComponent(child)) walkNode(child, `${path}/${i}`, ctx, visit);
  });
}

function walkNode(
  node: FlowComponent,
  path: string,
  ctx: Omit<Visit, "node" | "path">,
  visit: (v: Visit) => void,
): void {
  visit({ ...ctx, node, path });
  const parents = [...ctx.parents, node];
  const next = { ...ctx, parents };
  switch (node.type) {
    case "Form":
      walkList(node.children, `${path}/children`, { ...next, form: node }, visit);
      break;
    case "If": {
      const inner = { ...next, ifDepth: ctx.ifDepth + 1 };
      for (const arm of ["then", "else"] as const) {
        walkList(
          node[arm],
          `${path}/${arm}`,
          { ...inner, branches: [...ctx.branches, { node: path, arm }] },
          visit,
        );
      }
      break;
    }
    case "Switch": {
      const cases = node.cases;
      if (isComponent(cases)) {
        for (const [key, list] of Object.entries(cases)) {
          walkList(
            list,
            `${path}/cases/${escapePointer(key)}`,
            { ...next, branches: [...ctx.branches, { node: path, arm: key }] },
            visit,
          );
        }
      }
      break;
    }
    default:
      if (Array.isArray(node.children)) walkList(node.children, `${path}/children`, next, visit);
  }
}

/** Visits every component of a screen, depth first, in document order. */
export function walkScreen(
  screen: FlowScreen,
  screenIndex: number,
  visit: (v: Visit) => void,
): void {
  const children = screen?.layout?.children;
  walkList(
    children,
    `/screens/${screenIndex}/layout/children`,
    { screen, screenIndex, ifDepth: 0, parents: [], branches: [] },
    visit,
  );
}

/** Visits every component of every screen. */
export function walkFlow(flow: FlowJSON, visit: (v: Visit) => void): void {
  if (!Array.isArray(flow.screens)) return;
  flow.screens.forEach((screen, i) => {
    if (isComponent(screen)) walkScreen(screen, i, visit);
  });
}

/** True when two nodes sit in different arms of the same conditional, so never render together. */
export function mutuallyExclusive(a: BranchStep[], b: BranchStep[]): boolean {
  for (const stepA of a) {
    const stepB = b.find((s) => s.node === stepA.node);
    if (stepB && stepB.arm !== stepA.arm) return true;
  }
  return false;
}

export interface FoundAction {
  action: FlowAction;
  /** The property holding the action, e.g. `on-click-action`. */
  prop: string;
  /** JSON pointer to the action object. */
  path: string;
  /** The component that owns the action. */
  component: FlowComponent;
  /** Set when the action lives on a nested item (data-source option, list item). */
  item?: Record<string, unknown>;
  visit: Visit;
}

function searchActions(
  value: unknown,
  path: string,
  visit: Visit,
  out: FoundAction[],
  item?: Record<string, unknown>,
): void {
  if (Array.isArray(value)) {
    value.forEach((child, i) => {
      searchActions(child, `${path}/${i}`, visit, out, isComponent(child) ? child : item);
    });
    return;
  }
  if (!isComponent(value)) return;
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}/${escapePointer(key)}`;
    if (key.endsWith("-action") && isComponent(child)) {
      out.push({
        action: child as unknown as FlowAction,
        prop: key,
        path: childPath,
        component: visit.node,
        visit,
        ...(item ? { item } : {}),
      });
    } else if (typeof child === "object" && child !== null) {
      searchActions(child, childPath, visit, out, item);
    }
  }
}

/** Every action declared by components on the screen, including item-level actions. */
export function collectActions(screen: FlowScreen, screenIndex = 0): FoundAction[] {
  const out: FoundAction[] = [];
  walkScreen(screen, screenIndex, (visit) => {
    for (const [key, value] of Object.entries(visit.node)) {
      if (CHILD_KEYS.has(key)) continue;
      const path = `${visit.path}/${escapePointer(key)}`;
      if (key.endsWith("-action") && isComponent(value)) {
        out.push({
          action: value as unknown as FlowAction,
          prop: key,
          path,
          component: visit.node,
          visit,
        });
      } else if (typeof value === "object" && value !== null) {
        searchActions(value, path, visit, out);
      }
    }
  });
  return out;
}
