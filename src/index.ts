/**
 * flowkit: build WhatsApp Flows in TypeScript, lint them like WhatsApp does, and preview them
 * before you upload.
 *
 * ```ts
 * import { $form, action, defineFlow, screen, ui, validateFlow } from "wa-flowkit";
 *
 * const flow = defineFlow({
 *   screens: [
 *     screen("SIGN_UP", {
 *       title: "Sign up",
 *       terminal: true,
 *       children: [
 *         ui.form("form", [
 *           ui.textInput("email", { label: "Email", inputType: "email", required: true }),
 *           ui.footer("Done", action.complete({ email: $form.email })),
 *         ]),
 *       ],
 *     }),
 *   ],
 * });
 *
 * validateFlow(flow).valid; // true
 * ```
 *
 * Endpoint SDK: `wa-flowkit/endpoint`. Graph API client: `wa-flowkit/graph`.
 *
 * @module wa-flowkit
 */

// DSL
export {
  action,
  complete,
  dataExchange,
  navigate,
  openUrl,
  type Payload,
  type ScreenTarget,
  updateData,
} from "./flow/actions.js";
export {
  type DefinedFlow,
  dataModel,
  defineFlow,
  type FlowDefinition,
  inferSchema,
  isDefinedFlow,
  type ScreenOptions,
  screen,
} from "./flow/builder.js";
export * from "./flow/components.js";
// Loading
export {
  FlowLoadError,
  type LoadedEndpoint,
  type LoadedFlow,
  type LoadFlowOptions,
  loadFlow,
} from "./flow/load.js";
// Flow JSON
export { toJson } from "./flow/normalize.js";
export { $data, $form, $screen, expr, isRef, type Ref, refPath } from "./flow/refs.js";
export { inferRoutingModel, routingGraph } from "./flow/routing.js";
export type {
  ActionName,
  DataSchema,
  DataType,
  FlowAction,
  FlowCategory,
  FlowComponent,
  FlowJSON,
  FlowScreen,
} from "./flow/types.js";
export {
  compareVersions,
  DATA_API_VERSIONS,
  type DataApiVersion,
  DEFAULT_DATA_API_VERSION,
  DEFAULT_VERSION,
  type FlowVersion,
  gte as versionAtLeast,
  isKnownVersion,
  isPublishableVersion,
  KNOWN_VERSIONS,
  PUBLISHABLE_VERSIONS,
} from "./flow/versions.js";

// Linting
export { type FormatOptions, formatDiagnostics, sortDiagnostics } from "./validate/format.js";
export {
  assertValidFlow,
  type Diagnostic,
  FlowValidationError,
  type Severity,
  type ValidateOptions,
  type ValidationResult,
  validateFlow,
} from "./validate/index.js";
