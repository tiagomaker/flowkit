/** Flow JSON versions WhatsApp still accepts for publishing. Older versions are frozen. */
export const PUBLISHABLE_VERSIONS = [
  "5.1",
  "6.0",
  "6.1",
  "6.2",
  "6.3",
  "7.0",
  "7.1",
  "7.2",
  "7.3",
] as const;

/** Every Flow JSON version flowkit understands, oldest first. */
export const KNOWN_VERSIONS = ["2.1", "3.0", "3.1", "4.0", "5.0", ...PUBLISHABLE_VERSIONS] as const;

export type FlowVersion = (typeof KNOWN_VERSIONS)[number];

/** The version `defineFlow` emits when none is given. */
export const DEFAULT_VERSION: FlowVersion = "7.3";

/** Data API versions accepted in `data_api_version`. */
export const DATA_API_VERSIONS = ["3.0", "4.0"] as const;
export type DataApiVersion = (typeof DATA_API_VERSIONS)[number];
export const DEFAULT_DATA_API_VERSION: DataApiVersion = "4.0";

function parse(version: string): [number, number] {
  const [major = "0", minor = "0"] = version.split(".");
  return [Number(major), Number(minor)];
}

/** Compares two `major.minor` version strings. */
export function compareVersions(a: string, b: string): number {
  const [aMajor, aMinor] = parse(a);
  const [bMajor, bMinor] = parse(b);
  return aMajor === bMajor ? aMinor - bMinor : aMajor - bMajor;
}

/** `true` when `version` is `min` or newer. */
export function gte(version: string, min: string): boolean {
  return compareVersions(version, min) >= 0;
}

export function isKnownVersion(version: string): version is FlowVersion {
  return (KNOWN_VERSIONS as readonly string[]).includes(version);
}

export function isPublishableVersion(version: string): boolean {
  return (PUBLISHABLE_VERSIONS as readonly string[]).includes(version);
}

/** Features gated by Flow JSON version, with the first version that supports each. */
export const FEATURES = {
  success: "3.1",
  conditionals: "4.0",
  globalRefs: "4.0",
  optionalForm: "4.0",
  mediaPickers: "4.0",
  initValuePerComponent: "4.0",
  isoDates: "5.0",
  richText: "5.1",
  markdown: "5.1",
  sensitive: "5.1",
  nestedExpressions: "6.0",
  updateData: "6.0",
  openUrl: "6.0",
  itemActions: "6.0",
  noEmptyStrings: "6.0",
  calendarPicker: "6.1",
  navigationList: "6.2",
  textInputPattern: "6.2",
  chipsSelector: "6.3",
  richTextWithFooter: "6.3",
  labelVariant: "7.0",
  typedInitValues: "7.0",
  imageCarousel: "7.1",
  chipsInConditionals: "7.1",
  chipsRootActions: "7.1",
  actionExpressionsInDataModel: "7.2",
  flowTokenSignature: "7.3",
} as const satisfies Record<string, FlowVersion>;

export type Feature = keyof typeof FEATURES;

/** `true` when `version` supports `feature`. */
export function supports(version: string, feature: Feature): boolean {
  return gte(version, FEATURES[feature]);
}
