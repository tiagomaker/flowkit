import type { ActionName } from "../flow/types.js";
import type { FlowVersion } from "../flow/versions.js";

/** Rules for one property of a component. */
export interface PropSpec {
  /** First Flow JSON version that accepts the property. */
  since?: FlowVersion;
  /** Maximum length of a static string value. */
  maxLength?: number;
  /** Allowed values of a static string. */
  enum?: readonly string[];
  /** Expected JSON type of a static value. Bindings (`${...}`) are always accepted. */
  type?: "string" | "number" | "integer" | "boolean" | "array" | "object";
  /** Property that, when set, lets this string also be an array of strings, one per line. */
  linesWith?: string;
  /** Inclusive bounds for numeric values. */
  min?: number;
  max?: number;
}

/** An action a property may hold, optionally from a given version. */
export interface AllowedAction {
  name: ActionName;
  since?: FlowVersion;
}

/** Rules for the items of a list property such as `data-source`. */
export interface ItemsSpec {
  prop: string;
  min: number;
  max: number;
  /** Item fields that must be present. */
  required: string[];
  fields: Record<string, PropSpec>;
  /** Actions allowed on each item, by property. */
  actions?: Record<string, AllowedAction[]>;
}

export interface ComponentSpec {
  /** First Flow JSON version that has the component. */
  since?: FlowVersion;
  /** Collects user input (has a `name` and belongs in a form). */
  input?: boolean;
  /** Required properties; a `since` makes a property required only from that version. */
  required: Array<string | { name: string; since: FlowVersion }>;
  props: Record<string, PropSpec>;
  /** Actions allowed per property. */
  actions?: Record<string, AllowedAction[]>;
  items?: ItemsSpec;
  /** Allowed as a child of `If`/`Switch` (from a version, when given). */
  conditional?: boolean | FlowVersion;
}

const STRING: PropSpec = { type: "string" };
const BOOL: PropSpec = { type: "boolean" };
const INT: PropSpec = { type: "integer" };
const text = (maxLength?: number): PropSpec => ({
  type: "string",
  ...(maxLength !== undefined && { maxLength }),
});

const COMMON: Record<string, PropSpec> = { type: STRING, visible: BOOL };
const INPUT_COMMON: Record<string, PropSpec> = {
  ...COMMON,
  name: STRING,
  required: BOOL,
  enabled: BOOL,
  "error-message": STRING,
};
const FONT_WEIGHT: PropSpec = { enum: ["bold", "italic", "bold_italic", "normal"] };
const LABEL_VARIANT: PropSpec = { since: "7.0", enum: ["large"] };
const MEDIA_SIZE: PropSpec = { enum: ["regular", "large"] };

const UPDATE_DATA: AllowedAction = { name: "update_data", since: "6.0" };
const SELECT_ACTIONS: Record<string, AllowedAction[]> = {
  "on-select-action": [{ name: "data_exchange" }, UPDATE_DATA],
  "on-unselect-action": [UPDATE_DATA],
};
const ITEM_ACTIONS: Record<string, AllowedAction[]> = {
  "on-select-action": [UPDATE_DATA],
  "on-unselect-action": [UPDATE_DATA],
};

function options(max: number, fields: Record<string, PropSpec>, min = 1): ItemsSpec {
  return {
    prop: "data-source",
    min,
    max,
    required: ["id", "title"],
    fields: {
      id: STRING,
      enabled: BOOL,
      image: STRING,
      "alt-text": STRING,
      color: STRING,
      "on-select-action": { since: "6.0", type: "object" },
      "on-unselect-action": { since: "6.0", type: "object" },
      ...fields,
    },
    actions: ITEM_ACTIONS,
  };
}

const DATE: PropSpec = { type: "string" };

export const COMPONENTS: Record<string, ComponentSpec> = {
  TextHeading: {
    required: ["text"],
    props: { ...COMMON, text: text(80) },
    conditional: true,
  },
  TextSubheading: {
    required: ["text"],
    props: { ...COMMON, text: text(80) },
    conditional: true,
  },
  TextBody: {
    required: ["text"],
    props: {
      ...COMMON,
      text: { ...text(4096), linesWith: "markdown" },
      "font-weight": FONT_WEIGHT,
      strikethrough: BOOL,
      markdown: { since: "5.1", type: "boolean" },
    },
    conditional: true,
  },
  TextCaption: {
    required: ["text"],
    props: {
      ...COMMON,
      text: { ...text(409), linesWith: "markdown" },
      "font-weight": FONT_WEIGHT,
      strikethrough: BOOL,
      markdown: { since: "5.1", type: "boolean" },
    },
    conditional: true,
  },
  RichText: {
    since: "5.1",
    required: ["text"],
    props: { ...COMMON, text: {} },
  },
  TextInput: {
    input: true,
    required: ["name", "label"],
    props: {
      ...INPUT_COMMON,
      label: text(20),
      "label-variant": LABEL_VARIANT,
      "input-type": { enum: ["text", "number", "email", "password", "passcode", "phone"] },
      pattern: { since: "6.2", type: "string" },
      "min-chars": INT,
      "max-chars": INT,
      "helper-text": text(80),
      "init-value": {},
      "error-message": text(30),
    },
    conditional: true,
  },
  TextArea: {
    input: true,
    required: ["name", "label"],
    props: {
      ...INPUT_COMMON,
      label: text(20),
      "label-variant": LABEL_VARIANT,
      "max-length": INT,
      "helper-text": text(80),
      "init-value": STRING,
    },
    conditional: true,
  },
  CheckboxGroup: {
    input: true,
    required: ["name", "data-source", { name: "label", since: "4.0" }],
    props: {
      ...INPUT_COMMON,
      label: text(30),
      description: text(300),
      "data-source": {},
      "min-selected-items": INT,
      "max-selected-items": INT,
      "init-value": {},
      "media-size": MEDIA_SIZE,
      "on-select-action": { type: "object" },
      "on-unselect-action": { since: "6.0", type: "object" },
    },
    actions: SELECT_ACTIONS,
    items: options(20, { title: text(30), description: text(300), metadata: text(20) }),
    conditional: true,
  },
  RadioButtonsGroup: {
    input: true,
    required: ["name", "data-source", { name: "label", since: "4.0" }],
    props: {
      ...INPUT_COMMON,
      label: text(30),
      description: text(300),
      "data-source": {},
      "init-value": STRING,
      "media-size": MEDIA_SIZE,
      "on-select-action": { type: "object" },
      "on-unselect-action": { since: "6.0", type: "object" },
    },
    actions: SELECT_ACTIONS,
    items: options(20, { title: text(30), description: text(300), metadata: text(20) }),
    conditional: true,
  },
  Dropdown: {
    input: true,
    required: ["name", "label", "data-source"],
    props: {
      ...INPUT_COMMON,
      label: text(20),
      "data-source": {},
      "init-value": STRING,
      "on-select-action": { type: "object" },
      "on-unselect-action": { since: "6.0", type: "object" },
    },
    actions: SELECT_ACTIONS,
    // 100 when any option has an image; checked separately.
    items: options(200, { title: text(30), description: text(300), metadata: text(20) }),
    conditional: true,
  },
  ChipsSelector: {
    since: "6.3",
    input: true,
    required: ["name", "label", "data-source"],
    props: {
      ...INPUT_COMMON,
      label: text(80),
      description: text(300),
      "data-source": {},
      "min-selected-items": INT,
      "max-selected-items": INT,
      "init-value": {},
      "on-select-action": { type: "object" },
      "on-unselect-action": { type: "object" },
    },
    actions: {
      "on-select-action": [{ name: "update_data", since: "7.1" }],
      "on-unselect-action": [{ name: "update_data", since: "7.1" }],
    },
    items: options(20, { title: text(30) }, 2),
    conditional: "7.1",
  },
  OptIn: {
    input: true,
    required: ["name", "label"],
    props: {
      ...INPUT_COMMON,
      label: text(120),
      "init-value": BOOL,
      "on-click-action": { type: "object" },
      "on-select-action": { since: "6.0", type: "object" },
      "on-unselect-action": { since: "6.0", type: "object" },
    },
    actions: {
      "on-click-action": [
        { name: "navigate" },
        { name: "data_exchange" },
        { name: "open_url", since: "6.0" },
      ],
      "on-select-action": [UPDATE_DATA],
      "on-unselect-action": [UPDATE_DATA],
    },
    conditional: true,
  },
  DatePicker: {
    input: true,
    required: ["name", "label"],
    props: {
      ...INPUT_COMMON,
      label: text(40),
      "helper-text": text(80),
      "error-message": text(80),
      "min-date": DATE,
      "max-date": DATE,
      "unavailable-dates": {},
      "init-value": DATE,
      "on-select-action": { type: "object" },
    },
    actions: { "on-select-action": [{ name: "data_exchange" }] },
    conditional: true,
  },
  CalendarPicker: {
    since: "6.1",
    input: true,
    required: ["name", "label"],
    props: {
      ...INPUT_COMMON,
      label: {},
      title: text(80),
      description: text(300),
      "helper-text": {},
      "error-message": {},
      mode: { enum: ["single", "range"] },
      "min-date": DATE,
      "max-date": DATE,
      "unavailable-dates": {},
      "include-days": { type: "array" },
      "min-days": INT,
      "max-days": INT,
      "init-value": {},
      "on-select-action": { type: "object" },
    },
    actions: { "on-select-action": [{ name: "data_exchange" }] },
  },
  PhotoPicker: {
    since: "4.0",
    input: true,
    required: ["name", "label"],
    props: {
      ...INPUT_COMMON,
      label: text(80),
      description: text(300),
      "photo-source": { enum: ["camera_gallery", "camera", "gallery"] },
      "max-file-size-kb": { type: "integer", min: 1, max: 25600 },
      "min-uploaded-photos": { type: "integer", min: 0, max: 30 },
      "max-uploaded-photos": { type: "integer", min: 1, max: 30 },
    },
  },
  DocumentPicker: {
    since: "4.0",
    input: true,
    required: ["name", "label"],
    props: {
      ...INPUT_COMMON,
      label: text(80),
      description: text(300),
      "max-file-size-kb": { type: "integer", min: 1, max: 25600 },
      "min-uploaded-documents": { type: "integer", min: 0, max: 30 },
      "max-uploaded-documents": { type: "integer", min: 1, max: 30 },
      "allowed-mime-types": { type: "array" },
    },
  },
  Footer: {
    required: ["label", "on-click-action"],
    props: {
      type: STRING,
      label: text(35),
      "left-caption": text(15),
      "center-caption": text(15),
      "right-caption": text(15),
      enabled: BOOL,
      "on-click-action": { type: "object" },
    },
    actions: {
      "on-click-action": [{ name: "navigate" }, { name: "complete" }, { name: "data_exchange" }],
    },
    conditional: true,
  },
  EmbeddedLink: {
    required: ["text", "on-click-action"],
    props: { ...COMMON, text: text(25), "on-click-action": { type: "object" } },
    actions: {
      "on-click-action": [
        { name: "navigate" },
        { name: "data_exchange" },
        { name: "open_url", since: "6.0" },
      ],
    },
    conditional: true,
  },
  Image: {
    required: ["src"],
    props: {
      ...COMMON,
      src: STRING,
      width: INT,
      height: INT,
      "scale-type": { enum: ["cover", "contain"] },
      "aspect-ratio": { type: "number" },
      "alt-text": STRING,
    },
    conditional: true,
  },
  ImageCarousel: {
    since: "7.1",
    required: ["images"],
    props: {
      ...COMMON,
      images: {},
      "aspect-ratio": { enum: ["4:3", "16:9"] },
      "scale-type": { enum: ["cover", "contain"] },
    },
    items: {
      prop: "images",
      min: 1,
      max: 3,
      required: ["src", "alt-text"],
      fields: { src: STRING, "alt-text": STRING },
    },
  },
  NavigationList: {
    since: "6.2",
    required: ["name", "list-items"],
    props: {
      ...COMMON,
      name: STRING,
      label: text(80),
      description: text(300),
      "list-items": {},
      "media-size": MEDIA_SIZE,
      "on-click-action": { type: "object" },
    },
    actions: { "on-click-action": [{ name: "navigate" }, { name: "data_exchange" }] },
    items: {
      prop: "list-items",
      min: 1,
      max: 20,
      required: ["id", "main-content"],
      fields: {
        id: STRING,
        "main-content": { type: "object" },
        start: { type: "object" },
        end: { type: "object" },
        badge: text(15),
        tags: { type: "array" },
        "on-click-action": { type: "object" },
      },
      actions: { "on-click-action": [{ name: "navigate" }, { name: "data_exchange" }] },
    },
  },
  Form: {
    required: ["name", "children"],
    props: {
      type: STRING,
      name: STRING,
      children: { type: "array" },
      "init-values": {},
      "error-messages": {},
    },
  },
  If: {
    since: "4.0",
    required: ["condition", "then"],
    // biome-ignore lint/suspicious/noThenProperty: "then" is the If component's real prop name.
    props: { type: STRING, condition: STRING, then: { type: "array" }, else: { type: "array" } },
    conditional: true,
  },
  Switch: {
    since: "4.0",
    required: ["value", "cases"],
    props: { type: STRING, value: STRING, cases: { type: "object" } },
    conditional: true,
  },
};

/** Components that may only appear inside `If` (Switch cannot hold `If`/`Switch`). */
export const SWITCH_FORBIDDEN = new Set(["If", "Switch"]);

/** Media pickers: one per screen, never mixed. */
export const PICKERS = new Set(["PhotoPicker", "DocumentPicker"]);

/** Per-screen maximums, counted along the worst-case render of the screen. */
export const SCREEN_LIMITS: Record<string, { max: number; code: string }> = {
  Footer: { max: 1, code: "MORE_THAN_ONE_FOOTER" },
  OptIn: { max: 5, code: "MAX_OPT_IN_PER_SCREEN" },
  EmbeddedLink: { max: 2, code: "MAX_EMBEDDED_LINK_PER_SCREEN" },
  Image: { max: 3, code: "MAX_IMAGE_PER_SCREEN" },
  ImageCarousel: { max: 2, code: "MAX_IMAGE_CAROUSEL_PER_SCREEN" },
  NavigationList: { max: 2, code: "MAX_NAVIGATION_LIST_PER_SCREEN" },
};

export const MAX_COMPONENTS_PER_SCREEN = 50;
export const MAX_IMAGE_CAROUSELS_PER_FLOW = 3;

export function getComponentSpec(type: string): ComponentSpec | undefined {
  return Object.hasOwn(COMPONENTS, type) ? COMPONENTS[type] : undefined;
}

export function isInput(type: string): boolean {
  return getComponentSpec(type)?.input === true;
}
