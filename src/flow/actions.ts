import { markBuilt, toJson } from "./normalize.js";
import type { Ref } from "./refs.js";
import type { FlowAction } from "./types.js";

/** Action payload values: literals, refs (`$form.email`) or nested objects of them. */
export type Payload = Record<string, unknown>;

/** Anything with an `id`, such as the result of `screen()`, can be a navigation target. */
export type ScreenTarget = string | { id: string };

function build(action: FlowAction): FlowAction {
  return markBuilt(toJson(action, "verbatim") as FlowAction);
}

/** Moves to another screen, passing `payload` as that screen's `data`. */
export function navigate(screen: ScreenTarget, payload: Payload = {}): FlowAction {
  const name = typeof screen === "string" ? screen : screen.id;
  return build({ name: "navigate", next: { type: "screen", name }, payload });
}

/** Ends the Flow and sends `payload` to your business in the `nfm_reply` webhook. */
export function complete(payload: Payload = {}): FlowAction {
  return build({ name: "complete", payload });
}

/** Sends `payload` to your Flow endpoint, which answers with the next screen. */
export function dataExchange(payload: Payload = {}): FlowAction {
  return build({ name: "data_exchange", payload });
}

/** Updates the current screen's data without a server round trip (Flow JSON 6.0+). */
export function updateData(payload: Payload): FlowAction {
  return build({ name: "update_data", payload });
}

/** Opens a URL in the device browser (Flow JSON 6.0+, `EmbeddedLink` and `OptIn` only). */
export function openUrl(url: string | Ref): FlowAction {
  return build({ name: "open_url", url: String(url) });
}

/**
 * Every action builder under one name. Handy when `complete` would clash with the endpoint SDK's
 * `complete` response helper.
 */
export const action = { navigate, complete, dataExchange, updateData, openUrl } as const;
