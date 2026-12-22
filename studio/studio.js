// flowkit studio: build a WhatsApp Flow by picking screens and components.
// The Flow lives in memory, is saved back to the file through /api/doc and is
// drawn by the canvas iframe (/canvas?embed=studio) over postMessage.

const $ = (id) => document.getElementById(id);

const SAVE_DELAY = 600;
const VALIDATE_DELAY = 250;
const UNDO_LIMIT = 100;
const COALESCE_MS = 1200;
const SCREEN_ID = /^[A-Za-z_]+$/;
const DEFAULT_TRUE = new Set(["visible", "enabled"]);
const BEHAVIOUR = new Set(["required", "visible", "enabled"]);
const STRUCTURE_KEYS = new Set(["type", "children", "then", "else", "cases"]);
const PICKERS = new Set(["PhotoPicker", "DocumentPicker"]);
const PAYLOAD_ACTIONS = new Set(["navigate", "complete", "data_exchange", "update_data"]);
const PLACEHOLDER_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAADAAAAAbCAIAAAC1C5slAAAAbUlEQVR42mO48uLuoEIMow4adRBtHfTlZjcyGmAHobmGPm4addCog0ZULhvUBaNcfSgdXAO0hQQHQRDtnAJBJDuI6s5CM5lMB1HFWVjNpMhB5LkMv1HUcRAuV5Khi4YOIg+NOmjUQaMOGnEOAgAov774doMlOAAAAABJRU5ErkJggg==";

const LABELS = {
  TextHeading: "Heading",
  TextSubheading: "Subheading",
  TextBody: "Body",
  TextCaption: "Caption",
  RichText: "Rich text",
  TextInput: "Text input",
  TextArea: "Text area",
  CheckboxGroup: "Checkboxes",
  RadioButtonsGroup: "Radio buttons",
  Dropdown: "Dropdown",
  ChipsSelector: "Chips",
  OptIn: "Opt-in",
  DatePicker: "Date picker",
  CalendarPicker: "Calendar",
  Image: "Image",
  ImageCarousel: "Carousel",
  PhotoPicker: "Photo picker",
  DocumentPicker: "Document picker",
  Footer: "Footer button",
  EmbeddedLink: "Link",
  NavigationList: "Navigation list",
  Form: "Form",
  If: "If",
  Switch: "Switch",
};

const DESCRIPTIONS = {
  TextHeading: "Large title text",
  TextSubheading: "Section title text",
  TextBody: "Paragraph text",
  TextCaption: "Small supporting text",
  RichText: "Markdown with headings, lists and links",
  TextInput: "A one-line answer",
  TextArea: "A longer answer over several lines",
  CheckboxGroup: "Pick any number of options",
  RadioButtonsGroup: "Pick exactly one option",
  Dropdown: "Pick one option from a list",
  ChipsSelector: "Pick options shown as chips",
  OptIn: "A checkbox to agree to something",
  DatePicker: "Pick a date",
  CalendarPicker: "Pick a date or a range on a calendar",
  Image: "A picture embedded in the Flow",
  ImageCarousel: "Up to three pictures to swipe through",
  PhotoPicker: "Take or upload photos",
  DocumentPicker: "Upload files",
  Footer: "The main button at the bottom of the screen",
  EmbeddedLink: "A text link that runs an action",
  NavigationList: "A list people tap to move on",
  Form: "Groups the answers of the screen",
  If: "Shows components while a condition is true",
  Switch: "Shows the components of the matching case",
};

const GROUPS = [
  ["Text", ["TextHeading", "TextSubheading", "TextBody", "TextCaption", "RichText"]],
  ["Text entry", ["TextInput", "TextArea"]],
  ["Selection", ["CheckboxGroup", "RadioButtonsGroup", "Dropdown", "ChipsSelector", "OptIn"]],
  ["Date", ["DatePicker", "CalendarPicker"]],
  ["Media", ["Image", "ImageCarousel", "PhotoPicker", "DocumentPicker"]],
  ["Navigation", ["Footer", "EmbeddedLink", "NavigationList"]],
  ["Structure", ["Form", "If", "Switch"]],
];

const ACTION_LABELS = {
  navigate: "Go to a screen",
  complete: "Finish the Flow",
  data_exchange: "Send to your endpoint",
  update_data: "Change screen data",
  open_url: "Open a link",
};

const PAYLOAD_LABELS = {
  navigate: "Data for the next screen",
  complete: "Data sent back to you",
  data_exchange: "Data sent to your endpoint",
  update_data: "Data to change",
};

const ITEM_TITLES = { "data-source": "Options", "list-items": "List items", images: "Images" };
const ITEM_NOUNS = { "data-source": "option", "list-items": "item", images: "image" };

const KEY_LABELS = {
  "input-type": "Input type",
  "init-value": "Initial value",
  "init-values": "Initial values",
  "error-message": "Error message",
  "error-messages": "Error messages",
  "helper-text": "Helper text",
  "label-variant": "Label style",
  "font-weight": "Font weight",
  "min-chars": "Minimum characters",
  "max-chars": "Maximum characters",
  "max-length": "Maximum length",
  "min-date": "Earliest date",
  "max-date": "Latest date",
  "unavailable-dates": "Unavailable dates",
  "include-days": "Days to include",
  "min-days": "Minimum days",
  "max-days": "Maximum days",
  "photo-source": "Photo source",
  "max-file-size-kb": "Largest file (KB)",
  "min-uploaded-photos": "Fewest photos",
  "max-uploaded-photos": "Most photos",
  "min-uploaded-documents": "Fewest documents",
  "max-uploaded-documents": "Most documents",
  "allowed-mime-types": "Allowed file types",
  "scale-type": "Scale",
  "aspect-ratio": "Aspect ratio",
  "alt-text": "Alt text",
  "left-caption": "Left caption",
  "center-caption": "Center caption",
  "right-caption": "Right caption",
  "media-size": "Media size",
  "min-selected-items": "Fewest selected",
  "max-selected-items": "Most selected",
  "main-content": "Main content",
  "on-click-action": "On tap",
  "on-select-action": "On select",
  "on-unselect-action": "On unselect",
  "data-source": "Options",
  "list-items": "List items",
  markdown: "Markdown",
  strikethrough: "Strikethrough",
};

const NOTES = {
  "init-value": "Filled in when the screen opens. ${data.x} reads it from screen data.",
  "alt-text": "Read aloud by screen readers.",
  pattern: "A regular expression the answer must match.",
  "helper-text": "Shown under the field.",
  condition: "For example ${data.is_member} or ${form.age} > 17.",
  value: "The case whose name matches this value is shown.",
};

const ICONS = {
  up: "M10 15V5M5.5 9.5 10 5l4.5 4.5",
  down: "M10 5v10M5.5 10.5 10 15l4.5-4.5",
  trash: "M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10",
  copy: "M7 7h9v9H7zM4 13V4h9",
  close: "m5 5 10 10M15 5 5 15",
  plus: "M10 4v12M4 10h12",
};

const state = {
  json: null,
  etag: null,
  file: "",
  name: "",
  catalog: null,
  diagnostics: [],
  routes: {},
  sel: { kind: "flow" },
  mode: "design",
  dirty: false,
  saving: false,
  saveAgain: false,
  saveError: null,
  conflict: false,
  remoteEtag: null,
  canvasReady: false,
  canvasScreen: null,
  undo: [],
  redo: [],
  version: 0,
  lastCoalesce: null,
  openItems: new Set(),
  problemsOpen: false,
  drag: null,
};

// Fields drawn by the inspector, so its problem list only shows what no field shows.
let fieldPtrs = new Set();
let deepPtrs = new Set();
let diagRefreshers = [];
let inspectorKey = "";
let layersKey = "";

// ---------------------------------------------------------------------------------------------
// DOM helpers

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const kid of kids.flat(Number.POSITIVE_INFINITY)) {
    if (kid === null || kid === undefined || kid === false || kid === "") continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "text") el.textContent = value;
    else if (key === "value" || key === "checked") el[key] = value;
    else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2), value);
    } else el.setAttribute(key, value === true ? "" : String(value));
  }
  return el;
}

function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

function iconBtn(name, label, run, disabled = false) {
  const onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    run();
  };
  return h(
    "button",
    { type: "button", class: "icon-btn", title: label, "aria-label": label, disabled, onclick },
    icon(name),
  );
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const label = (type) => (Object.hasOwn(LABELS, type) ? LABELS[type] : String(type));
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function humanize(key) {
  if (Object.hasOwn(KEY_LABELS, key)) return KEY_LABELS[key];
  const words = String(key).replace(/[-_]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function toast(message, action = null) {
  const box = $("toasts");
  while (box.children.length > 2) box.firstElementChild.remove();
  const el = h("div", { class: "toast", role: "status" }, h("span", { text: message }));
  if (action) {
    const run = () => {
      el.remove();
      action.run();
    };
    el.append(h("button", { type: "button", text: action.label, onclick: run }));
  }
  box.append(el);
  setTimeout(() => el.remove(), action ? 7000 : 3800);
}

// ---------------------------------------------------------------------------------------------
// Versions, catalog and JSON pointers

const comps = () => state.catalog?.components || {};
const flowVersion = () => state.json?.version || state.catalog?.defaultVersion || "7.3";

function vcmp(a, b) {
  const [am, an] = String(a).split(".").map(Number);
  const [bm, bn] = String(b).split(".").map(Number);
  return am - bm || an - bn;
}

const sinceOk = (since) => !since || vcmp(flowVersion(), since) >= 0;
const has = (feature) => sinceOk(state.catalog?.features?.[feature]);

const esc = (s) => String(s).replaceAll("~", "~0").replaceAll("/", "~1");
const unesc = (s) => s.replaceAll("~1", "/").replaceAll("~0", "~");
const parsePtr = (ptr) => (ptr ? ptr.slice(1).split("/").map(unesc) : []);
const toPtr = (parts) => parts.map((part) => `/${esc(part)}`).join("");

function getAt(root, parts) {
  let node = root;
  for (const part of parts) {
    if (node === null || typeof node !== "object") return undefined;
    node = node[part];
  }
  return node;
}

function ensurePath(root, parts) {
  let node = root;
  for (const part of parts) {
    if (node[part] === null || typeof node[part] !== "object") node[part] = {};
    node = node[part];
  }
  return node;
}

function ensureList(root, listParts) {
  const parent = ensurePath(root, listParts.slice(0, -1));
  if (listParts.length === 4 && !parent.type) parent.type = "SingleColumnLayout";
  const key = listParts.at(-1);
  if (!Array.isArray(parent[key])) parent[key] = [];
  return parent[key];
}

function pathOf(root, ref) {
  const stack = [[root, []]];
  while (stack.length) {
    const [node, parts] = stack.pop();
    if (node === ref) return parts;
    if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        if (value && typeof value === "object") stack.push([value, [...parts, key]]);
      }
    }
  }
  return null;
}

function childLists(node) {
  if (!isObject(node)) return [];
  if (node.type === "Form") return [{ key: ["children"], label: null }];
  if (node.type === "If") {
    return [
      { key: ["then"], label: "Then" },
      { key: ["else"], label: "Else" },
    ];
  }
  if (node.type === "Switch") {
    const cases = isObject(node.cases) ? Object.keys(node.cases) : [];
    return cases.map((name) => ({ key: ["cases", name], label: `Case ${name}` }));
  }
  return [];
}

function isComponentPath(parts) {
  if (parts[0] !== "screens" || parts[2] !== "layout" || parts.length < 5) return false;
  if (!/^\d+$/.test(parts.at(-1))) return false;
  const key = parts.at(-2);
  return key === "children" || key === "then" || key === "else" || parts.at(-3) === "cases";
}

function deepestComponent(parts) {
  for (let n = parts.length; n >= 5; n -= 1) {
    const sub = parts.slice(0, n);
    const node = getAt(state.json, sub);
    if (isObject(node) && typeof node.type === "string" && isComponentPath(sub)) {
      return { node, parts: sub };
    }
  }
  return null;
}

function ownerOfList(listParts) {
  const cut = listParts.at(-2) === "cases" ? 2 : 1;
  const owner = listParts.slice(0, -cut);
  return owner.length >= 5 ? owner : null;
}

// ---------------------------------------------------------------------------------------------
// Screens and components

const screens = () => (Array.isArray(state.json?.screens) ? state.json.screens : []);
const screenIndex = (id) => screens().findIndex((screen) => screen?.id === id);

function currentScreenId() {
  if (state.sel.kind === "screen") return state.sel.id;
  if (state.sel.kind === "component") {
    const parts = parsePtr(state.sel.path);
    return screens()[Number(parts[1])]?.id ?? null;
  }
  if (state.canvasScreen && screenIndex(state.canvasScreen) >= 0) return state.canvasScreen;
  return screens()[0]?.id ?? null;
}

const currentScreenIndex = () => screenIndex(currentScreenId());

function walkList(list, base, visit) {
  if (!Array.isArray(list)) return;
  for (let i = 0; i < list.length; i += 1) {
    const node = list[i];
    const parts = [...base, String(i)];
    visit(node, parts);
    for (const sub of childLists(node))
      walkList(getAt(node, sub.key), [...parts, ...sub.key], visit);
  }
}

function eachComponent(sIdx, visit) {
  const list = screens()[sIdx]?.layout?.children;
  walkList(list, ["screens", String(sIdx), "layout", "children"], visit);
}

function screenStats(sIdx) {
  const counts = new Map();
  let total = 0;
  eachComponent(sIdx, (node) => {
    total += 1;
    const type = node?.type;
    counts.set(type, (counts.get(type) || 0) + 1);
  });
  return { counts, total };
}

function flowCount(type) {
  let n = 0;
  for (let i = 0; i < screens().length; i += 1) {
    eachComponent(i, (node) => {
      if (node?.type === type) n += 1;
    });
  }
  return n;
}

function inputNames(sIdx) {
  const names = [];
  eachComponent(sIdx, (node) => {
    if (isObject(node) && comps()[node.type]?.input && typeof node.name === "string") {
      names.push(node.name);
    }
  });
  return names;
}

function takenNames(screen) {
  const taken = new Set();
  const visit = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
    } else if (isObject(node)) {
      if (typeof node.type === "string" && typeof node.name === "string") taken.add(node.name);
      for (const value of Object.values(node)) visit(value);
    }
  };
  visit(screen?.layout);
  return taken;
}

function freshName(base, taken) {
  const stem = String(base).replace(/_\d+$/, "") || "field";
  let n = 1;
  while (taken.has(`${stem}_${n}`)) n += 1;
  const name = `${stem}_${n}`;
  taken.add(name);
  return name;
}

function renameInputs(node, taken) {
  if (Array.isArray(node)) {
    for (const item of node) renameInputs(item, taken);
    return;
  }
  if (!isObject(node)) return;
  const named = typeof node.type === "string" && typeof node.name === "string";
  if (named && (comps()[node.type]?.input || node.type === "Form" || node.name)) {
    node.name = freshName(node.name, taken);
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") renameInputs(value, taken);
  }
}

function nodeSummary(node) {
  if (!isObject(node)) return "";
  let value;
  if (node.type === "If") value = node.condition;
  else if (node.type === "Switch") value = node.value;
  else value = node.text ?? node.label ?? node.name ?? node["alt-text"];
  if (Array.isArray(value)) return value.join(" ");
  if (typeof value === "string") return value;
  return value === undefined ? "" : JSON.stringify(value);
}

function uniqueScreenId() {
  const taken = new Set(screens().map((screen) => screen?.id));
  for (let n = 0; ; n += 1) {
    let letters = "";
    let k = n;
    do {
      letters = String.fromCharCode(65 + (k % 26)) + letters;
      k = Math.floor(k / 26) - 1;
    } while (k >= 0);
    const id = `SCREEN_${letters}`;
    if (!taken.has(id)) return id;
  }
}

function nextScreenId(sIdx) {
  const list = screens();
  return list[sIdx + 1]?.id ?? list.find((_, i) => i !== sIdx)?.id ?? "";
}

function newAction(name, sIdx) {
  if (!name) return undefined;
  if (name === "navigate") {
    return { name, next: { type: "screen", name: nextScreenId(sIdx) }, payload: {} };
  }
  if (name === "open_url") return { name, url: "https://example.com" };
  return { name, payload: {} };
}

function optionList(count, prefix = "Option") {
  return Array.from({ length: count }, (_, i) => ({
    id: `option_${i + 1}`,
    title: `${prefix} ${i + 1}`,
  }));
}

function makeComponent(type, sIdx) {
  const taken = takenNames(screens()[sIdx]);
  const name = (base) => freshName(base, taken);
  const footerAction = screens()[sIdx + 1]
    ? newAction("navigate", sIdx)
    : { name: "complete", payload: {} };
  switch (type) {
    case "TextHeading":
      return { type, text: "Heading" };
    case "TextSubheading":
      return { type, text: "Subheading" };
    case "TextBody":
      return { type, text: "Write what people read here." };
    case "TextCaption":
      return { type, text: "A short note" };
    case "RichText":
      return { type, text: ["## Title", "Text with **bold** and *italic* words."] };
    case "TextInput":
      return { type, name: name("text_input"), label: "Your answer", "input-type": "text" };
    case "TextArea":
      return { type, name: name("text_area"), label: "Tell us more" };
    case "CheckboxGroup":
      return { type, name: name("checkboxes"), label: "Pick any", "data-source": optionList(3) };
    case "RadioButtonsGroup":
      return { type, name: name("choice"), label: "Pick one", "data-source": optionList(3) };
    case "Dropdown":
      return { type, name: name("dropdown"), label: "Choose", "data-source": optionList(3) };
    case "ChipsSelector":
      return { type, name: name("chips"), label: "Pick topics", "data-source": optionList(3) };
    case "OptIn":
      return { type, name: name("opt_in"), label: "I agree to the terms" };
    case "DatePicker":
      return { type, name: name("date"), label: "Date" };
    case "CalendarPicker":
      return { type, name: name("calendar"), label: "Date", mode: "single" };
    case "Image":
      return {
        type,
        src: PLACEHOLDER_PNG,
        height: 120,
        "scale-type": "contain",
        "alt-text": "Image",
      };
    case "ImageCarousel":
      return {
        type,
        images: [
          { src: PLACEHOLDER_PNG, "alt-text": "First image" },
          { src: PLACEHOLDER_PNG, "alt-text": "Second image" },
        ],
      };
    case "PhotoPicker":
      return { type, name: name("photos"), label: "Add photos", "max-uploaded-photos": 3 };
    case "DocumentPicker":
      return { type, name: name("documents"), label: "Add documents", "max-uploaded-documents": 3 };
    case "Footer":
      return { type, label: "Continue", "on-click-action": footerAction };
    case "EmbeddedLink":
      return { type, text: "Learn more", "on-click-action": footerAction };
    case "NavigationList":
      return {
        type,
        name: name("menu"),
        "list-items": [
          { id: "item_1", "main-content": { title: "First item" } },
          { id: "item_2", "main-content": { title: "Second item" } },
        ],
        "on-click-action": screens()[sIdx + 1]
          ? newAction("navigate", sIdx)
          : { name: "data_exchange", payload: {} },
      };
    case "Form":
      return { type, name: name("form"), children: [] };
    case "If":
      return {
        type,
        condition: "${data.show_details}",
        then: [{ type: "TextBody", text: "Shown while the condition is true." }],
      };
    case "Switch":
      return {
        type,
        value: "${data.plan}",
        cases: {
          basic: [{ type: "TextBody", text: "Basic plan" }],
          pro: [{ type: "TextBody", text: "Pro plan" }],
        },
      };
    default:
      return { type };
  }
}

function requiredProps(spec) {
  return (spec?.required || [])
    .filter((entry) => typeof entry === "string" || sinceOk(entry.since))
    .map((entry) => (typeof entry === "string" ? entry : entry.name));
}

// Why a component cannot be added to a screen, or null.
function availability(type, sIdx) {
  const cat = state.catalog;
  const spec = comps()[type];
  if (!spec) return "This component is not known to flowkit.";
  if (!sinceOk(spec.since)) {
    return `Needs Flow JSON ${spec.since} or newer. This Flow uses ${flowVersion()}.`;
  }
  if (sIdx < 0) return "Add a screen first.";
  const { counts, total } = screenStats(sIdx);
  if (total >= cat.maxComponentsPerScreen) {
    return `A screen holds at most ${cat.maxComponentsPerScreen} components.`;
  }
  const limit = Object.hasOwn(cat.screenLimits, type) ? cat.screenLimits[type] : null;
  if (limit && (counts.get(type) || 0) >= limit.max) {
    return limit.max === 1
      ? `A screen has one ${label(type).toLowerCase()}.`
      : `A screen holds at most ${limit.max} of these.`;
  }
  if (PICKERS.has(type) && (counts.get("PhotoPicker") || counts.get("DocumentPicker"))) {
    return "A screen can have one photo or document picker.";
  }
  if (type === "ImageCarousel" && flowCount("ImageCarousel") >= cat.maxImageCarousels) {
    return `A Flow holds at most ${cat.maxImageCarousels} carousels.`;
  }
  if (type === "Form" && counts.get("Form")) return "A screen has one form.";
  return null;
}

function ownersOf(listParts) {
  const owners = [];
  let node = state.json;
  for (let i = 0; i < listParts.length; i += 1) {
    node = node?.[listParts[i]];
    if (i >= 4 && isObject(node) && typeof node.type === "string") owners.push(node);
  }
  return owners;
}

// Why a component of this type cannot sit in that list, or null.
function placeProblem(type, listParts) {
  const owners = ownersOf(listParts);
  const direct = owners.at(-1);
  if (type === "Form" && owners.length) return "A form goes at the top level of the screen.";
  if (owners.some((owner) => owner.type === "If" || owner.type === "Switch")) {
    const conditional = comps()[type]?.conditional;
    const ok = conditional === true || (typeof conditional === "string" && sinceOk(conditional));
    if (!ok) return `${label(type)} cannot go inside If or Switch.`;
  }
  if (direct?.type === "Switch" && (type === "If" || type === "Switch")) {
    return "A Switch cannot hold If or Switch.";
  }
  return null;
}

function insertCandidates(type, sIdx) {
  const screen = screens()[sIdx];
  const root = ["screens", String(sIdx), "layout", "children"];
  const listAt = (parts) => {
    const value = getAt(state.json, parts);
    return Array.isArray(value) ? value : [];
  };
  const endOf = (parts) => {
    const list = listAt(parts);
    if (type === "Footer") return list.length;
    const footer = list.findIndex((node) => node?.type === "Footer");
    return footer < 0 ? list.length : footer;
  };
  const out = [];
  const sel = state.sel;
  if (sel.kind === "component" && type !== "Footer") {
    const parts = parsePtr(sel.path);
    const node = getAt(state.json, parts);
    if (Number(parts[1]) === sIdx && isObject(node)) {
      const lists = childLists(node);
      if (lists.length && type !== "Form") {
        const inner = [...parts, ...lists[0].key];
        out.push({ listParts: inner, index: endOf(inner), where: `inside ${label(node.type)}` });
      }
      const index = Number(parts.at(-1));
      const isFooter = node.type === "Footer";
      out.push({
        listParts: parts.slice(0, -1),
        index: isFooter ? index : index + 1,
        where: `${isFooter ? "before" : "after"} ${label(node.type)}`,
      });
    }
  }
  const form = (screen?.layout?.children || []).findIndex((node) => node?.type === "Form");
  if (form >= 0 && type !== "Form") {
    const inner = [...root, String(form), "children"];
    out.push({ listParts: inner, index: endOf(inner), where: "at the end of the form" });
  }
  out.push({ listParts: root, index: endOf(root), where: "at the end of the screen" });
  return out;
}

function insertTarget(type, sIdx) {
  return insertCandidates(type, sIdx).find((spot) => !placeProblem(type, spot.listParts)) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Editing, history and selection

function commitJson(next, opts = {}) {
  const before = JSON.stringify(state.json);
  if (JSON.stringify(next) === before) {
    if (opts.sel && typeof opts.sel !== "function") select(opts.sel);
    return false;
  }
  const now = Date.now();
  const last = state.lastCoalesce;
  const merge = opts.coalesce && last?.key === opts.coalesce && now - last.at < COALESCE_MS;
  if (!merge) {
    state.undo.push({ json: before, sel: state.sel });
    if (state.undo.length > UNDO_LIMIT) state.undo.shift();
  }
  state.lastCoalesce = opts.coalesce ? { key: opts.coalesce, at: now } : null;
  state.redo = [];
  state.json = next;
  if (opts.sel) state.sel = typeof opts.sel === "function" ? opts.sel() : opts.sel;
  changed(opts);
  return true;
}

function commit(mutate, opts = {}) {
  const draft = JSON.parse(JSON.stringify(state.json));
  mutate(draft);
  return commitJson(draft, opts);
}

function setValue(ptrParts, value, { coalesce = null, rebuild = false } = {}) {
  commit(
    (draft) => {
      const parent = ensurePath(draft, ptrParts.slice(0, -1));
      const key = ptrParts.at(-1);
      if (value === undefined) delete parent[key];
      else parent[key] = value;
    },
    { coalesce, keepInspector: !rebuild },
  );
}

function changed(opts = {}) {
  state.dirty = true;
  state.version += 1;
  state.saveError = null;
  fixSelection();
  scheduleSave();
  scheduleValidate();
  renderAll({ inspector: !opts.keepInspector });
}

function restore(entry) {
  state.json = JSON.parse(entry.json);
  state.sel = entry.sel;
  state.lastCoalesce = null;
  changed();
}

function undo() {
  const entry = state.undo.pop();
  if (!entry) return;
  state.redo.push({ json: JSON.stringify(state.json), sel: state.sel });
  restore(entry);
}

function redo() {
  const entry = state.redo.pop();
  if (!entry) return;
  state.undo.push({ json: JSON.stringify(state.json), sel: state.sel });
  restore(entry);
}

function fixSelection() {
  if (state.sel.kind === "component") {
    const parts = parsePtr(state.sel.path);
    const node = getAt(state.json, parts);
    if (isObject(node) && typeof node.type === "string" && isComponentPath(parts)) return;
    const screen = screens()[Number(parts[1])];
    state.sel = screen ? { kind: "screen", id: screen.id } : { kind: "flow" };
  }
  if (state.sel.kind === "screen" && screenIndex(state.sel.id) < 0) {
    state.sel = screens()[0] ? { kind: "screen", id: screens()[0].id } : { kind: "flow" };
  }
}

function select(sel) {
  state.sel = sel;
  state.lastCoalesce = null;
  fixSelection();
  renderAll();
}

const selKey = (sel) => `${sel.kind}:${sel.id ?? sel.path ?? ""}`;

// ---------------------------------------------------------------------------------------------
// Operations

function addComponent(type, target = null) {
  const sIdx = target ? Number(target.listParts[1]) : currentScreenIndex();
  const why = availability(type, sIdx);
  if (why) {
    toast(why);
    return;
  }
  const spot = target ?? insertTarget(type, sIdx);
  const problem = spot ? placeProblem(type, spot.listParts) : "There is no place for it here.";
  if (problem) {
    toast(problem);
    return;
  }
  const node = makeComponent(type, sIdx);
  commit(
    (draft) => {
      ensureList(draft, spot.listParts).splice(spot.index, 0, node);
    },
    { sel: { kind: "component", path: toPtr([...spot.listParts, String(spot.index)]) } },
  );
}

function moveNode(fromParts, target) {
  let moved = null;
  commit(
    (draft) => {
      const source = getAt(draft, fromParts.slice(0, -1));
      const index = Number(fromParts.at(-1));
      const dest = ensureList(draft, target.listParts);
      const anchor = dest[target.index];
      const [node] = source.splice(index, 1);
      moved = node;
      let at = dest.length;
      if (anchor === node) at = index;
      else if (anchor !== undefined) at = dest.indexOf(anchor);
      dest.splice(at, 0, node);
    },
    {
      sel: () => {
        const parts = pathOf(state.json, moved);
        return parts ? { kind: "component", path: toPtr(parts) } : state.sel;
      },
    },
  );
}

function moveComponent(path, delta) {
  const parts = parsePtr(path);
  const listParts = parts.slice(0, -1);
  const list = getAt(state.json, listParts);
  const from = Number(parts.at(-1));
  const to = from + delta;
  if (!Array.isArray(list) || to < 0 || to >= list.length) return;
  commit(
    (draft) => {
      const arr = getAt(draft, listParts);
      const [node] = arr.splice(from, 1);
      arr.splice(to, 0, node);
    },
    { sel: { kind: "component", path: toPtr([...listParts, String(to)]) } },
  );
}

function deleteComponent(path) {
  const parts = parsePtr(path);
  const listParts = parts.slice(0, -1);
  const list = getAt(state.json, listParts);
  const index = Number(parts.at(-1));
  const node = list?.[index];
  if (!node) return;
  let sel;
  if (list.length > 1) {
    sel = {
      kind: "component",
      path: toPtr([...listParts, String(Math.min(index, list.length - 2))]),
    };
  } else {
    const owner = ownerOfList(listParts);
    sel = owner
      ? { kind: "component", path: toPtr(owner) }
      : { kind: "screen", id: screens()[Number(parts[1])]?.id };
  }
  commit(
    (draft) => {
      getAt(draft, listParts).splice(index, 1);
    },
    { sel },
  );
  toast(`Deleted ${label(node.type)}`, { label: "Undo", run: undo });
}

function duplicateComponent(path) {
  const parts = parsePtr(path);
  const node = getAt(state.json, parts);
  if (!isObject(node)) return;
  const sIdx = Number(parts[1]);
  const why = availability(node.type, sIdx);
  if (why) {
    toast(why);
    return;
  }
  const copy = JSON.parse(JSON.stringify(node));
  renameInputs(copy, takenNames(screens()[sIdx]));
  const listParts = parts.slice(0, -1);
  const index = Number(parts.at(-1)) + 1;
  commit(
    (draft) => {
      getAt(draft, listParts).splice(index, 0, copy);
    },
    { sel: { kind: "component", path: toPtr([...listParts, String(index)]) } },
  );
}

function addScreen() {
  const id = uniqueScreenId();
  const at = currentScreenIndex() >= 0 ? currentScreenIndex() + 1 : screens().length;
  let children = [
    { type: "TextHeading", text: "New screen" },
    { type: "Footer", label: "Done", "on-click-action": { name: "complete", payload: {} } },
  ];
  if (!has("optionalForm")) children = [{ type: "Form", name: "form", children }];
  commit(
    (draft) => {
      if (!Array.isArray(draft.screens)) draft.screens = [];
      draft.screens.splice(at, 0, {
        id,
        title: "New screen",
        terminal: true,
        layout: { type: "SingleColumnLayout", children },
      });
      if (isObject(draft.routing_model)) draft.routing_model[id] = [];
    },
    { sel: { kind: "screen", id } },
  );
  state.canvasScreen = id;
  renderAll({ inspector: false });
}

function moveScreen(index, delta) {
  const to = index + delta;
  if (to < 0 || to >= screens().length) return;
  commit((draft) => {
    const [screen] = draft.screens.splice(index, 1);
    draft.screens.splice(to, 0, screen);
  });
}

function deleteScreen(id) {
  const index = screenIndex(id);
  if (index < 0 || screens().length <= 1) return;
  const next = screens()[index + 1] ?? screens()[index - 1];
  commit(
    (draft) => {
      draft.screens.splice(index, 1);
      const model = draft.routing_model;
      if (isObject(model)) {
        delete model[id];
        for (const key of Object.keys(model)) {
          if (Array.isArray(model[key])) model[key] = model[key].filter((to) => to !== id);
        }
      }
    },
    { sel: { kind: "screen", id: next.id } },
  );
  if (state.canvasScreen === id) state.canvasScreen = next.id;
  toast(`Deleted ${id}`, { label: "Undo", run: undo });
}

function screenIdProblem(id, current) {
  if (!id) return "Give the screen an ID.";
  if (!SCREEN_ID.test(id)) return "Use letters and underscores only, without digits or spaces.";
  if (id !== current && screenIndex(id) >= 0) return "Another screen already uses this ID.";
  return null;
}

function renameScreen(oldId, newId) {
  if (oldId === newId || screenIdProblem(newId, oldId)) return;
  const token = `\${screen.${oldId}.`;
  const replacement = `\${screen.${newId}.`;
  const rewrite = (node) => {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        if (typeof node[i] === "string") node[i] = node[i].replaceAll(token, replacement);
        else rewrite(node[i]);
      }
      return;
    }
    if (!isObject(node)) return;
    if (isObject(node.next) && node.next.type === "screen" && node.next.name === oldId) {
      node.next.name = newId;
    }
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === "string") node[key] = value.replaceAll(token, replacement);
      else rewrite(value);
    }
  };
  commit(
    (draft) => {
      const screen = draft.screens.find((item) => item?.id === oldId);
      screen.id = newId;
      rewrite(draft.screens);
      const model = draft.routing_model;
      if (isObject(model)) {
        const renamed = {};
        for (const [key, targets] of Object.entries(model)) {
          const list = Array.isArray(targets)
            ? targets.map((to) => (to === oldId ? newId : to))
            : targets;
          renamed[key === oldId ? newId : key] = list;
        }
        draft.routing_model = renamed;
      }
    },
    { sel: { kind: "screen", id: newId } },
  );
  if (state.canvasScreen === oldId) state.canvasScreen = newId;
}

// Renaming an input also updates ${form.old} on its screen.
function renameInput(ptrParts, oldName, newName) {
  const sIdx = Number(ptrParts[1]);
  const pattern = new RegExp(
    `(\\bform\\.)${oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
    "g",
  );
  const rewrite = (node) => {
    if (Array.isArray(node) || isObject(node)) {
      for (const [key, value] of Object.entries(node)) {
        if (typeof value === "string") node[key] = value.replace(pattern, `$1${newName}`);
        else rewrite(value);
      }
    }
  };
  commit((draft) => {
    const parent = getAt(draft, ptrParts.slice(0, -1));
    if (newName) parent[ptrParts.at(-1)] = newName;
    else delete parent[ptrParts.at(-1)];
    if (oldName && newName) rewrite(draft.screens[sIdx]);
  });
}

function setDataApi(version) {
  commit((draft) => {
    if (!version) {
      delete draft.data_api_version;
      delete draft.routing_model;
      return;
    }
    draft.data_api_version = version;
    if (!isObject(draft.routing_model)) {
      const ids = new Set(draft.screens.map((screen) => screen?.id));
      draft.routing_model = Object.fromEntries(
        draft.screens.map((screen) => [
          screen.id,
          (state.routes[screen.id] || []).filter((to) => to !== screen.id && ids.has(to)),
        ]),
      );
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Server: load, validate, save

async function api(method, url, body) {
  const init = { method, cache: "no-store" };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  let data = {};
  try {
    data = (await res.json()) || {};
  } catch {
    data = {};
  }
  return { ok: res.ok, status: res.status, data };
}

function adopt(data) {
  state.json = data.json;
  state.etag = data.etag;
  state.diagnostics = data.diagnostics || [];
  state.routes = data.routes || {};
  state.dirty = false;
  state.conflict = false;
  state.saveError = null;
  hideBanner();
  fixSelection();
  renderAll();
}

function showFatal(title, text) {
  $("fatal-title").textContent = title;
  $("fatal-text").textContent = text;
  $("fatal").hidden = false;
}

async function load() {
  let res;
  try {
    res = await api("GET", "/api/doc");
  } catch {
    showFatal("The studio server is not running", "Start it again with: npx flowkit studio <file>");
    return;
  }
  const data = res.data;
  state.file = data.file || "";
  state.name = data.name || "";
  if (data.catalog) state.catalog = data.catalog;
  if (!isObject(data.json) || !state.catalog) {
    const title = data.catalog
      ? "The Flow file is not valid JSON"
      : "The Flow file cannot be opened";
    showFatal(title, `${data.error || "Unknown error"}. Fix the file in your editor, then reload.`);
    return;
  }
  const first = Array.isArray(data.json.screens) ? data.json.screens[0] : null;
  state.sel = first?.id ? { kind: "screen", id: first.id } : { kind: "flow" };
  state.canvasScreen = first?.id ?? null;
  adopt(data);
}

let validateTimer = 0;
let validateSeq = 0;

function scheduleValidate() {
  clearTimeout(validateTimer);
  validateTimer = setTimeout(validate, VALIDATE_DELAY);
}

async function validate() {
  validateSeq += 1;
  const seq = validateSeq;
  try {
    const { ok, data } = await api("POST", "/api/validate", { json: state.json });
    if (ok && seq === validateSeq) applyReport(data);
  } catch {
    // The next save reports the server problem.
  }
}

function applyReport(data) {
  state.diagnostics = data.diagnostics || [];
  state.routes = data.routes || {};
  renderAll({ inspector: false });
  refreshIssues();
}

let saveTimer = 0;

function scheduleSave(delay = SAVE_DELAY) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, delay);
}

async function save() {
  clearTimeout(saveTimer);
  if (!state.json || state.conflict) return;
  if (state.saving) {
    state.saveAgain = true;
    return;
  }
  if (!state.dirty) return;
  state.saving = true;
  renderTop();
  const version = state.version;
  let res;
  try {
    res = await api("PUT", "/api/doc", { json: state.json, etag: state.etag });
  } catch {
    res = { ok: false, status: 0, data: { error: "the studio server is not reachable" } };
  }
  state.saving = false;
  if (res.ok) {
    state.etag = res.data.etag;
    state.saveError = null;
    if (state.version === version) {
      state.dirty = false;
      applyReport(res.data);
    }
  } else if (res.status === 409) {
    state.conflict = true;
    state.remoteEtag = res.data.etag ?? null;
    showConflict();
  } else {
    state.saveError = res.data.error || `the server answered ${res.status}`;
    toast(`Not saved: ${state.saveError}.`);
  }
  renderTop();
  if (state.saveAgain) {
    state.saveAgain = false;
    if (state.dirty && !state.conflict && !state.saveError) scheduleSave(0);
  }
}

function hideBanner() {
  const banner = $("banner");
  banner.hidden = true;
  banner.replaceChildren();
}

function showConflict() {
  const banner = $("banner");
  banner.replaceChildren(
    h("p", {
      text: "The file changed on disk while you were editing. Saving is paused until you pick a version.",
    }),
    h("button", { type: "button", class: "btn small", text: "Load the file", onclick: loadRemote }),
    h("button", {
      type: "button",
      class: "btn small primary",
      text: "Keep mine",
      onclick: keepMine,
    }),
  );
  banner.hidden = false;
  renderTop();
}

async function loadRemote() {
  const { data } = await api("GET", "/api/doc");
  if (!isObject(data.json)) {
    toast(`The file on disk cannot be read: ${data.error || "unknown error"}.`);
    return;
  }
  state.undo.push({ json: JSON.stringify(state.json), sel: state.sel });
  state.redo = [];
  adopt(data);
  toast("Loaded the file from disk.", { label: "Undo", run: undo });
}

function keepMine() {
  if (state.remoteEtag) state.etag = state.remoteEtag;
  state.conflict = false;
  state.dirty = true;
  hideBanner();
  save();
}

async function checkDisk() {
  if (!state.json || state.saving || state.conflict) return;
  let data;
  try {
    ({ data } = await api("GET", "/api/doc"));
  } catch {
    return;
  }
  if (!data.etag || data.etag === state.etag || !isObject(data.json) || state.saving) return;
  if (state.dirty) {
    state.conflict = true;
    state.remoteEtag = data.etag;
    showConflict();
    return;
  }
  state.undo.push({ json: JSON.stringify(state.json), sel: state.sel });
  state.redo = [];
  adopt(data);
  toast("The file changed on disk. Loaded the new version.", { label: "Undo", run: undo });
}

// ---------------------------------------------------------------------------------------------
// Diagnostics

const isError = (d) => d.severity === "error";
const isWarning = (d) => d.severity === "warning";
const sevClass = (d) => {
  if (isError(d)) return "";
  return isWarning(d) ? "warning" : "info";
};

function screenDiags(index) {
  const base = `/screens/${index}`;
  const id = screens()[index]?.id;
  return state.diagnostics.filter((d) =>
    d.path ? d.path === base || d.path.startsWith(`${base}/`) : d.screen === id,
  );
}

function diagsUnder(ptr) {
  return state.diagnostics.filter((d) => d.path === ptr || d.path?.startsWith(`${ptr}/`));
}

function dotFor(list) {
  if (!list.length) return null;
  const cls = list.some(isError) ? "issue-dot" : "issue-dot warning";
  return h("span", { class: cls, title: plural(list.length, "problem") });
}

function claimed(d) {
  if (!d.path) return false;
  if (fieldPtrs.has(d.path)) return true;
  for (const ptr of deepPtrs) if (d.path.startsWith(`${ptr}/`)) return true;
  return false;
}

function diagBlock(filter) {
  const box = h("div", {});
  const refresh = () => {
    const list = state.diagnostics.filter((d) => filter(d) && !claimed(d));
    const items = list.map((d) =>
      h(
        "li",
        { class: `diag ${sevClass(d)}`.trim() },
        d.message,
        d.hint ? h("span", { class: "hint-text", text: d.hint }) : null,
      ),
    );
    box.replaceChildren(...(items.length ? [h("ul", { class: "diag-list" }, items)] : []));
  };
  diagRefreshers.push(refresh);
  return box;
}

function refreshIssues() {
  for (const el of $("inspector").querySelectorAll("[data-ptr]")) {
    const ptr = el.dataset.ptr;
    const deep = el.dataset.deep === "1";
    const found = state.diagnostics.filter(
      (d) => d.path === ptr || (deep && d.path?.startsWith(`${ptr}/`)),
    );
    for (const old of el.querySelectorAll(":scope > .field-issue:not(.parse-note)")) old.remove();
    const bad = el.querySelector(":scope > .parse-note") !== null;
    el.classList.toggle("invalid", bad || found.some(isError));
    for (const d of found) {
      const cls = isError(d) ? "field-issue" : "field-issue warning";
      el.append(h("div", { class: cls, text: d.hint ? `${d.message} ${d.hint}` : d.message }));
    }
  }
  for (const refresh of diagRefreshers) refresh();
}

function setBad(box, message) {
  let note = box.querySelector(":scope > .parse-note");
  if (message && !note) {
    note = h("div", { class: "field-issue parse-note" });
    box.append(note);
  }
  if (note && message) note.textContent = message;
  else if (note) note.remove();
  const issues = box.querySelector(":scope > .field-issue:not(.warning)");
  box.classList.toggle("invalid", Boolean(message) || issues !== null);
}

function whereText(d) {
  const parts = parsePtr(d.path || "");
  if (parts[0] !== "screens") return d.screen || "Flow";
  const screen = screens()[Number(parts[1])];
  const comp = deepestComponent(parts);
  const id = screen?.id ?? d.screen ?? "Screen";
  return comp ? `${id} › ${label(comp.node.type)}` : id;
}

function goTo(d) {
  const parts = parsePtr(d.path || "");
  const screen = parts[0] === "screens" ? screens()[Number(parts[1])] : null;
  if (screen) {
    const comp = deepestComponent(parts);
    if (comp) {
      const rest = parts.slice(comp.parts.length);
      const items = comps()[comp.node.type]?.items;
      if (items && rest[0] === items.prop && rest[1] !== undefined) {
        state.openItems.add(toPtr([...comp.parts, rest[0], rest[1]]));
      }
      select({ kind: "component", path: toPtr(comp.parts) });
    } else select({ kind: "screen", id: screen.id });
  } else if (d.screen && screenIndex(d.screen) >= 0) select({ kind: "screen", id: d.screen });
  else select({ kind: "flow" });
  if (!d.path) return;
  const target = $("inspector").querySelector(`[data-ptr="${CSS.escape(d.path)}"]`);
  if (target) {
    target.scrollIntoView({ block: "center" });
    target.querySelector("input, textarea, select")?.focus({ preventScroll: true });
  }
}

// ---------------------------------------------------------------------------------------------
// Rendering

function renderAll({ inspector = true, canvas = true } = {}) {
  if (!state.json) return;
  renderTop();
  renderRoute();
  renderLayers();
  renderPalette();
  renderProblems();
  renderCrumbs();
  if (inspector) renderInspector();
  if (canvas) postCanvas();
}

function renderTop() {
  $("file-name").textContent = state.file.split(/[\\/]/).pop();
  $("file-name").title = state.file;
  const status = $("status");
  let text = "Saved";
  let cls = "status";
  if (state.conflict) {
    text = "Changed on disk";
    cls += " error";
  } else if (state.saveError) {
    text = "Save failed";
    cls += " error";
  } else if (state.saving) {
    text = "Saving…";
    cls += " dirty";
  } else if (state.dirty) {
    text = "Unsaved changes";
    cls += " dirty";
  }
  status.textContent = text;
  status.className = cls;
  status.title = state.saveError || "";
  $("undo").disabled = state.undo.length === 0;
  $("redo").disabled = state.redo.length === 0;
  $("save").disabled = state.conflict || state.saving || (!state.dirty && !state.saveError);
  $("mode-design").setAttribute("aria-pressed", String(state.mode === "design"));
  $("mode-try").setAttribute("aria-pressed", String(state.mode === "try"));
  const errors = state.diagnostics.filter(isError).length;
  const warnings = state.diagnostics.filter(isWarning).length;
  const btn = $("problems-btn");
  btn.classList.toggle("has-errors", errors > 0);
  btn.classList.toggle("has-warnings", errors === 0 && warnings > 0);
  btn.setAttribute("aria-expanded", String(state.problemsOpen));
  const parts = [];
  if (errors) parts.push(plural(errors, "error"));
  if (warnings) parts.push(plural(warnings, "warning"));
  $("problems-count").textContent = parts.length ? parts.join(", ") : "No problems";
  document.title = `${state.dirty ? "• " : ""}${state.name || "Flow"} – flowkit studio`;
}

function renderRoute() {
  const list = screens();
  const routes = state.routes || {};
  const incoming = new Set();
  for (const [from, targets] of Object.entries(routes)) {
    for (const to of targets || []) if (to !== from) incoming.add(to);
  }
  const current = state.sel.kind === "flow" ? null : currentScreenId();
  const items = list.map((screen, index) => {
    const id = screen?.id ?? "";
    const end = screen?.terminal === true;
    const classes = ["stop"];
    if (index === 0) classes.push("start");
    if (end) classes.push("end");
    if (id === current) classes.push("selected");
    if (index > 0 && !incoming.has(id)) classes.push("unreached");
    if (end && index < list.length - 1) classes.push("after-end");
    const pick = () => {
      state.canvasScreen = id;
      select({ kind: "screen", id });
    };
    const hops = (routes[id] || [])
      .filter((to) => to !== id)
      .map((to) =>
        h("span", { class: screenIndex(to) < 0 ? "hop missing" : "hop", text: `→ ${to}` }),
      );
    let hint = "No screen leads here";
    if (index === 0) hint = "People start here";
    else if (incoming.has(id)) hint = null;
    return h(
      "li",
      { class: classes.join(" "), "data-screen": id },
      h("button", {
        type: "button",
        class: "stop-mark",
        tabindex: "-1",
        "aria-hidden": "true",
        title: hint,
        onclick: pick,
      }),
      h(
        "button",
        {
          type: "button",
          class: "stop-body",
          onclick: pick,
          "aria-current": id === current ? "true" : null,
        },
        h(
          "span",
          { class: "stop-id" },
          h("span", { class: "stop-name", title: id || null, text: id || "(no id)" }),
          index === 0 ? h("span", { class: "tag start", text: "Start" }) : null,
          end ? h("span", { class: "tag", text: "End" }) : null,
          dotFor(screenDiags(index)),
        ),
        h("span", { class: "stop-title", text: screen?.title || "Untitled" }),
        hops.length ? h("span", { class: "hops" }, hops) : null,
      ),
      h(
        "div",
        { class: "stop-tools" },
        iconBtn("up", "Move up", () => moveScreen(index, -1), index === 0),
        iconBtn("down", "Move down", () => moveScreen(index, 1), index === list.length - 1),
        iconBtn("trash", "Delete screen", () => deleteScreen(id), list.length <= 1),
      ),
    );
  });
  if (!items.length)
    items.push(h("li", { class: "empty", text: "No screens yet. Add one to start." }));
  $("route").replaceChildren(...items);
  $("flow-settings").classList.toggle("selected", state.sel.kind === "flow");
}

function renderLayers() {
  const ul = $("layers");
  const sIdx = currentScreenIndex();
  const screen = screens()[sIdx];
  const { total } = sIdx >= 0 ? screenStats(sIdx) : { total: 0 };
  $("layers-title").textContent = screen ? `Layers of ${screen.id}` : "Layers";
  $("layers-count").textContent = total ? plural(total, "component") : "";
  const list = screen?.layout?.children;
  if (!screen) {
    ul.replaceChildren(h("li", { class: "empty", text: "Pick a screen to see its components." }));
    return;
  }
  if (!Array.isArray(list) || list.length === 0) {
    ul.replaceChildren(
      h("li", { class: "empty", text: "This screen is empty. Add a component below." }),
    );
    return;
  }
  ul.replaceChildren(...layerItems(list, ["screens", String(sIdx), "layout", "children"]));
  const key = selKey(state.sel);
  if (key !== layersKey) {
    layersKey = key;
    ul.querySelector(".layer.selected")?.scrollIntoView({ block: "nearest" });
  }
}

function layerItems(list, base) {
  return list.map((node, index) => {
    const parts = [...base, String(index)];
    const path = toPtr(parts);
    const type = isObject(node) ? node.type : "?";
    const selected = state.sel.kind === "component" && state.sel.path === path;
    const lists = childLists(node);
    const own = state.diagnostics.filter((d) => {
      if (d.path !== path && !d.path?.startsWith(`${path}/`)) return false;
      return !lists.some((sub) => d.path.startsWith(`${toPtr([...parts, ...sub.key])}/`));
    });
    const btn = h(
      "button",
      {
        type: "button",
        class: selected ? "layer selected" : "layer",
        draggable: "true",
        "aria-current": selected ? "true" : null,
        "data-path": path,
        onclick: () => select({ kind: "component", path }),
      },
      h("span", { class: "layer-type", text: label(type) }),
      h("span", { class: "layer-text", text: nodeSummary(node) }),
      dotFor(own),
    );
    const kids = [];
    for (const sub of lists) {
      const subParts = [...parts, ...sub.key];
      const arr = getAt(node, sub.key);
      if (sub.label) kids.push(h("li", null, h("div", { class: "branch", text: sub.label })));
      if (Array.isArray(arr) && arr.length) kids.push(...layerItems(arr, subParts));
      else {
        kids.push(
          h(
            "li",
            null,
            h("div", { class: "empty", "data-list": toPtr(subParts), text: "Empty, drop here" }),
          ),
        );
      }
    }
    return h("li", null, btn, kids.length ? h("ul", null, kids) : null);
  });
}

function renderPalette() {
  const sIdx = currentScreenIndex();
  const groups = GROUPS.map(([title, types]) => {
    const pieces = types
      .filter((type) => comps()[type])
      .map((type) => {
        const why = availability(type, sIdx);
        return h("button", {
          type: "button",
          class: "piece",
          text: label(type),
          disabled: Boolean(why),
          title: why || `${DESCRIPTIONS[type] || label(type)}. Click to add, or drag into Layers.`,
          draggable: why ? null : "true",
          onclick: () => addComponent(type),
          ondragstart: (event) => {
            state.drag = { kind: "new", type };
            event.dataTransfer.effectAllowed = "copy";
            event.dataTransfer.setData("text/plain", type);
          },
          ondragend: () => {
            state.drag = null;
            clearDrop();
          },
        });
      });
    return [h("h3", { text: title }), h("div", { class: "palette-row" }, pieces)];
  });
  $("palette").replaceChildren(...groups.flat());
  const spot = sIdx >= 0 ? insertCandidates(null, sIdx)[0] : null;
  $("insert-hint").textContent = spot
    ? `Click adds a component ${spot.where}. Drag one into Layers to place it anywhere.`
    : "Add a screen first.";
}

function renderProblems() {
  const drawer = $("problems");
  drawer.hidden = !state.problemsOpen;
  if (!state.problemsOpen) return;
  const order = { error: 0, warning: 1, info: 2 };
  const list = [...state.diagnostics].sort(
    (a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3),
  );
  if (!list.length) {
    $("problem-list").replaceChildren(
      h("li", { class: "empty", text: "No problems. WhatsApp will accept this Flow." }),
    );
    return;
  }
  $("problem-list").replaceChildren(
    ...list.map((d) =>
      h(
        "li",
        {},
        h(
          "button",
          { type: "button", class: "problem", onclick: () => goTo(d) },
          h("span", { class: `issue-dot ${sevClass(d)}`.trim() }),
          h("div", {}, d.message, d.hint ? h("small", { text: d.hint }) : null),
          h("span", { class: "where", text: whereText(d) }),
        ),
      ),
    ),
  );
}

function renderCrumbs() {
  const sel = state.sel;
  const crumbs = [];
  const sep = () => h("span", { class: "sep", "aria-hidden": "true", text: "›" });
  if (sel.kind === "flow") {
    crumbs.push(h("span", { class: "here", text: "Flow settings" }));
  } else {
    crumbs.push(
      h("button", { type: "button", text: "Flow", onclick: () => select({ kind: "flow" }) }),
    );
    const id = currentScreenId();
    crumbs.push(sep());
    if (sel.kind === "screen") crumbs.push(h("span", { class: "here", text: id }));
    else {
      crumbs.push(
        h("button", { type: "button", text: id, onclick: () => select({ kind: "screen", id }) }),
      );
      const parts = parsePtr(sel.path);
      for (let n = 5; n < parts.length; n += 1) {
        const sub = parts.slice(0, n);
        const node = getAt(state.json, sub);
        if (isComponentPath(sub) && isObject(node)) {
          const path = toPtr(sub);
          crumbs.push(
            sep(),
            h("button", {
              type: "button",
              text: label(node.type),
              onclick: () => select({ kind: "component", path }),
            }),
          );
        }
      }
      crumbs.push(sep(), h("span", { class: "here", text: label(getAt(state.json, parts)?.type) }));
    }
  }
  $("crumbs").replaceChildren(...crumbs);
}

// ---------------------------------------------------------------------------------------------
// Inspector

const bindingList = h("datalist", { id: "bindings" });
document.body.append(bindingList);

function updateBindings() {
  const sIdx = currentScreenIndex();
  const screen = screens()[sIdx];
  const values = [];
  if (screen) {
    for (const name of inputNames(sIdx)) values.push(`\${form.${name}}`);
    if (isObject(screen.data)) {
      for (const key of Object.keys(screen.data)) values.push(`\${data.${key}}`);
    }
  }
  bindingList.replaceChildren(...values.map((value) => h("option", { value })));
}

function renderInspector() {
  const box = $("inspector");
  const pane = box.parentElement;
  const active = document.activeElement;
  const focusKey = box.contains(active) ? active.dataset?.key : null;
  const caret =
    focusKey && typeof active.selectionStart === "number"
      ? [active.selectionStart, active.selectionEnd]
      : null;
  const key = selKey(state.sel);
  const same = key === inspectorKey;
  inspectorKey = key;
  const scroll = pane.scrollTop;
  fieldPtrs = new Set();
  deepPtrs = new Set();
  diagRefreshers = [];
  updateBindings();
  let content;
  try {
    if (state.sel.kind === "component") content = componentInspector(state.sel.path);
    else if (state.sel.kind === "screen") content = screenInspector(state.sel.id);
    else content = flowInspector();
  } catch (error) {
    console.error(error);
    content = [
      h("div", { class: "diag", text: `This part cannot be edited here: ${error.message}` }),
    ];
  }
  box.replaceChildren(...content);
  refreshIssues();
  if (!same) {
    pane.scrollTop = 0;
    return;
  }
  pane.scrollTop = scroll;
  if (!focusKey) return;
  const el = box.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
  if (!el) return;
  el.focus({ preventScroll: true });
  if (caret && typeof el.setSelectionRange === "function") {
    try {
      el.setSelectionRange(caret[0], caret[1]);
    } catch {
      // Not a text control.
    }
  }
}

function head(title, subtitle, tools = []) {
  return h(
    "div",
    { class: "inspector-head" },
    h("div", {}, h("h2", { text: title }), subtitle ? h("p", { text: subtitle }) : null),
    tools.length ? h("div", { class: "inspector-tools" }, tools) : null,
  );
}

function group(title, ...fields) {
  const kids = fields.flat().filter(Boolean);
  if (!kids.length) return null;
  return h("fieldset", { class: "group" }, h("legend", { text: title }), kids);
}

function fieldBox(ptr, labelText, opts, ...controls) {
  const { required = false, counter = null, note = null, tag = "label", deep = false } = opts;
  fieldPtrs.add(ptr);
  if (deep) deepPtrs.add(ptr);
  return h(
    tag,
    { class: "field", "data-ptr": ptr, "data-deep": deep ? "1" : null },
    h(
      "span",
      { class: "field-label" },
      h(
        "span",
        {},
        labelText,
        required ? h("span", { class: "req", title: "Required", text: "*" }) : null,
      ),
      counter,
    ),
    controls,
    note ? h("div", { class: "field-note", text: note }) : null,
  );
}

function toggleField(ptr, labelText, checked, onChange, note = null) {
  fieldPtrs.add(ptr);
  const input = h("input", {
    type: "checkbox",
    role: "switch",
    "data-key": ptr,
    checked,
    onchange: (event) => onChange(event.target.checked),
  });
  const row = h(
    "label",
    { class: "toggle", "data-ptr": ptr },
    h("span", { text: labelText }),
    input,
  );
  return note ? [row, h("div", { class: "field-note", text: note })] : row;
}

function textField(ptrParts, value, labelText, opts = {}) {
  const { required = false, max = null, note = null, lines = false, multiline = false } = opts;
  const ptr = toPtr(ptrParts);
  if (value !== undefined && typeof value !== "string" && !(lines && Array.isArray(value))) {
    return jsonField(ptrParts, value, labelText, { required, note, loose: true });
  }
  const shown = Array.isArray(value) ? value.join("\n") : (value ?? "");
  const counter = max ? h("span", { class: "counter" }) : null;
  const updateCounter = (text) => {
    if (!counter) return;
    if (text.includes("${")) {
      counter.textContent = "";
      return;
    }
    const length = [...text].length;
    counter.textContent = `${length}/${max}`;
    counter.classList.toggle("over", length > max);
  };
  const area = lines || multiline || (max && max > 80);
  const control = area
    ? h("textarea", {
        class: "textarea",
        rows: Math.min(8, Math.max(2, shown.split("\n").length)),
        "data-key": ptr,
        value: shown,
      })
    : h("input", { class: "input", "data-key": ptr, value: shown, list: "bindings" });
  control.addEventListener("input", () => {
    const text = control.value;
    updateCounter(text);
    opts.after?.(text);
    let next = text === "" ? undefined : text;
    if (next !== undefined && lines && Array.isArray(value)) next = text.split("\n");
    if (opts.onValue) opts.onValue(next);
    else setValue(ptrParts, next, { coalesce: ptr });
  });
  updateCounter(shown);
  return fieldBox(ptr, labelText, { required, counter, note }, control);
}

function jsonField(ptrParts, value, labelText, opts = {}) {
  const { required = false, note = null, loose = false } = opts;
  const ptr = toPtr(ptrParts);
  let shown = "";
  if (value !== undefined)
    shown = loose && typeof value === "string" ? value : JSON.stringify(value, null, 2);
  const area = h("textarea", {
    class: "textarea code",
    spellcheck: "false",
    rows: Math.min(12, Math.max(2, shown.split("\n").length)),
    "data-key": ptr,
    value: shown,
  });
  const box = fieldBox(ptr, labelText, { required, note, deep: true }, area);
  area.addEventListener("input", () => {
    const text = area.value;
    if (text.trim() === "") {
      setBad(box, null);
      setValue(ptrParts, undefined, { coalesce: ptr });
      return;
    }
    let parsed;
    let ok = true;
    try {
      parsed = JSON.parse(text);
    } catch {
      ok = false;
    }
    if (!ok && (loose || text.trim().startsWith("${"))) {
      parsed = text;
      ok = true;
    }
    setBad(box, ok ? null : "Not valid JSON yet.");
    if (ok) setValue(ptrParts, parsed, { coalesce: ptr });
  });
  return box;
}

function enumField(ptrParts, value, labelText, pspec, required) {
  const ptr = toPtr(ptrParts);
  const choices = [...pspec.enum];
  if (typeof value === "string" && !choices.includes(value)) choices.push(value);
  const select = h(
    "select",
    {
      class: "select",
      "data-key": ptr,
      value: value ?? "",
      onchange: (event) => setValue(ptrParts, event.target.value || undefined),
    },
    h("option", { value: "", text: required ? "Choose…" : "Default" }),
    choices.map((choice) => h("option", { value: choice, text: choice })),
  );
  return fieldBox(ptr, labelText, { required, note: NOTES[ptrParts.at(-1)] }, select);
}

function boolField(ptrParts, value, labelText, required) {
  const key = ptrParts.at(-1);
  if (typeof value === "string") {
    return textField(ptrParts, value, labelText, {
      required,
      note: "Read from data. Clear it to use a switch again.",
    });
  }
  const fallback = DEFAULT_TRUE.has(key);
  return toggleField(toPtr(ptrParts), labelText, value ?? fallback, (on) => {
    setValue(ptrParts, on === fallback && !required ? undefined : on);
  });
}

function numberField(ptrParts, value, labelText, pspec, required) {
  const ptr = toPtr(ptrParts);
  const integer = pspec.type === "integer";
  let range = null;
  if (pspec.min !== undefined && pspec.max !== undefined) range = `${pspec.min} to ${pspec.max}`;
  else if (pspec.min !== undefined) range = `${pspec.min} or more`;
  else if (pspec.max !== undefined) range = `Up to ${pspec.max}`;
  const input = h("input", {
    class: "input",
    inputmode: integer ? "numeric" : "decimal",
    placeholder: range,
    list: "bindings",
    "data-key": ptr,
    value: value === undefined ? "" : String(value),
  });
  const box = fieldBox(ptr, labelText, { required }, input);
  input.addEventListener("input", () => {
    const text = input.value.trim();
    if (text === "" || text.includes("${")) {
      setBad(box, null);
      setValue(ptrParts, text || undefined, { coalesce: ptr });
      return;
    }
    const n = Number(text);
    const ok = Number.isFinite(n) && (!integer || Number.isInteger(n));
    let message = null;
    if (!ok) message = integer ? "Enter a whole number." : "Enter a number.";
    setBad(box, message);
    if (ok) setValue(ptrParts, n, { coalesce: ptr });
  });
  return box;
}

function imageMime(base64) {
  if (base64.startsWith("/9j/")) return "image/jpeg";
  if (base64.startsWith("R0lGOD")) return "image/gif";
  if (base64.startsWith("UklGR")) return "image/webp";
  return "image/png";
}

async function readImage(file, ptrParts) {
  if (!file) return;
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  if (file.size > 300 * 1024)
    toast("Large images make the Flow slower to open. Try one under 300 KB.");
  setValue(ptrParts, url.slice(url.indexOf(",") + 1), { rebuild: true });
}

function imageField(ptrParts, value, required) {
  const ptr = toPtr(ptrParts);
  const bound = typeof value === "string" && value.includes("${");
  const embedded = typeof value === "string" && value !== "" && !bound;
  const picker = h("input", {
    type: "file",
    accept: "image/png,image/jpeg,image/webp,image/gif",
    hidden: true,
    onchange: (event) => readImage(event.target.files?.[0], ptrParts),
  });
  const thumb = embedded
    ? h("img", { class: "thumb", alt: "", src: `data:${imageMime(value)};base64,${value}` })
    : h("div", { class: "thumb empty-thumb", text: bound ? "From data" : "No image" });
  const size = embedded ? Math.max(1, Math.round((value.length * 3) / 4 / 1024)) : 0;
  const bind = h("input", {
    class: "input code",
    list: "bindings",
    placeholder: "${data.picture}",
    "aria-label": "Read the image from data",
    "data-key": ptr,
    value: bound ? value : "",
  });
  bind.addEventListener("input", () => {
    const text = bind.value.trim();
    if (text) setValue(ptrParts, text, { coalesce: ptr });
  });
  return fieldBox(
    ptr,
    "Image",
    { required, tag: "div" },
    h(
      "div",
      { class: "img-field" },
      thumb,
      h(
        "div",
        {},
        h("button", {
          type: "button",
          class: "btn small",
          text: embedded ? "Replace image" : "Choose image",
          onclick: () => picker.click(),
        }),
        h("div", { class: "field-note", text: size ? `Embedded, ${size} KB` : "PNG, JPG or WebP" }),
      ),
    ),
    picker,
    h("div", { class: "field-note", text: "Or read it from data:" }),
    bind,
  );
}

function propField(parts, key, value, pspec, required, extra = {}) {
  const ptrParts = [...parts, key];
  const labelText = humanize(key);
  const note = Object.hasOwn(NOTES, key) ? NOTES[key] : null;
  if (key === "src") return imageField(ptrParts, value, required);
  if (extra.lines) {
    return textField(ptrParts, value, labelText, {
      required,
      lines: true,
      max: pspec.maxLength,
      note,
    });
  }
  if (pspec.enum) return enumField(ptrParts, value, labelText, pspec, required);
  if (pspec.type === "boolean") return boolField(ptrParts, value, labelText, required);
  if (pspec.type === "integer" || pspec.type === "number") {
    return numberField(ptrParts, value, labelText, pspec, required);
  }
  if (pspec.type === "string") {
    if (key === "name" && extra.input) return nameField(ptrParts, value, required);
    return textField(ptrParts, value, labelText, {
      required,
      max: pspec.maxLength,
      note,
      after: extra.after,
    });
  }
  return jsonField(ptrParts, value, labelText, { required, note, loose: !pspec.type });
}

function nameField(ptrParts, value, required) {
  const ptr = toPtr(ptrParts);
  const input = h("input", {
    class: "input code",
    spellcheck: "false",
    "data-key": ptr,
    value: value ?? "",
  });
  const box = fieldBox(
    ptr,
    "Name",
    { required, note: "The key of the answer. Renaming it updates ${form.…} on this screen." },
    input,
  );
  input.addEventListener("input", () => {
    const text = input.value.trim();
    setBad(box, /^[A-Za-z0-9_]*$/.test(text) ? null : "Use letters, digits and underscores.");
  });
  input.addEventListener("change", () => {
    const text = input.value.trim();
    if (/^[A-Za-z0-9_]*$/.test(text)) renameInput(ptrParts, value ?? "", text);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") input.blur();
  });
  return box;
}

function allowedNow(allowed) {
  return (allowed || []).filter((entry) => sinceOk(entry.since)).map((entry) => entry.name);
}

function screenSelect(ptrParts, current, sIdx) {
  const ptr = toPtr(ptrParts);
  const ids = screens()
    .map((screen) => screen?.id)
    .filter((id, index) => id && index !== sIdx);
  if (current && !ids.includes(current)) ids.push(current);
  const select = h(
    "select",
    {
      class: "select",
      "data-key": ptr,
      value: current ?? "",
      onchange: (event) => {
        setValue(ptrParts, { type: "screen", name: event.target.value }, { rebuild: true });
      },
    },
    current ? null : h("option", { value: "", text: "Choose a screen…" }),
    ids.map((id) => h("option", { value: id, text: id })),
  );
  return fieldBox(toPtr([...ptrParts, "name"]), "Screen", { required: true }, select);
}

function parseLoose(text) {
  const trimmed = text.trim();
  if (/^(-?\d+(\.\d+)?|true|false|null|\{[\s\S]*\}|\[[\s\S]*\])$/.test(trimmed)) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return text;
    }
  }
  return text;
}

function pairsField(ptrParts, obj, actionName, sIdx) {
  const ptr = toPtr(ptrParts);
  const labelText = PAYLOAD_LABELS[actionName] || "Payload";
  if (obj !== undefined && !isObject(obj)) {
    return jsonField(ptrParts, obj, labelText, { loose: true });
  }
  const rows = h("div", { class: "pairs" });
  const read = () => {
    const out = {};
    for (const row of rows.children) {
      const [keyInput, valueInput] = row.querySelectorAll("input");
      const key = keyInput.value.trim();
      if (key) out[key] = parseLoose(valueInput.value);
    }
    return out;
  };
  const save = () => setValue(ptrParts, read(), { coalesce: ptr });
  const addRow = (key, value) => {
    const row = h(
      "div",
      { class: "row" },
      h("input", {
        class: "input code",
        placeholder: "key",
        "aria-label": "Key",
        value: key,
        oninput: save,
      }),
      h("input", {
        class: "input code",
        placeholder: "value",
        "aria-label": "Value",
        list: "bindings",
        value,
        oninput: save,
      }),
    );
    row.append(
      iconBtn("trash", "Remove field", () => {
        row.remove();
        save();
      }),
    );
    rows.append(row);
    return row;
  };
  for (const [key, value] of Object.entries(obj || {})) {
    addRow(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  const add = h("button", {
    type: "button",
    class: "btn small ghost",
    text: "Add field",
    onclick: () => {
      const taken = new Set(Object.keys(read()));
      const names = inputNames(sIdx).filter((name) => !taken.has(name));
      const key = names[0] ?? freshName("field", taken);
      const row = addRow(key, names[0] ? `\${form.${names[0]}}` : "value");
      save();
      row.querySelectorAll("input")[1].focus();
    },
  });
  fieldPtrs.add(ptr);
  deepPtrs.add(ptr);
  return h(
    "div",
    { class: "field", "data-ptr": ptr, "data-deep": "1" },
    h("span", { class: "field-label" }, h("span", { text: labelText })),
    rows,
    add,
  );
}

function actionField(parts, key, value, allowed, required) {
  const ptrParts = [...parts, key];
  const ptr = toPtr(ptrParts);
  const sIdx = Number(parts[1]);
  const names = allowedNow(allowed);
  const current = isObject(value) ? value.name : undefined;
  if (current && !names.includes(current)) names.push(current);
  if (!names.length) return null;
  const select = h(
    "select",
    {
      class: "select",
      "data-key": ptr,
      value: current ?? "",
      onchange: (event) =>
        setValue(ptrParts, newAction(event.target.value, sIdx), { rebuild: true }),
    },
    required && current ? null : h("option", { value: "", text: required ? "Choose…" : "Nothing" }),
    names.map((name) =>
      h("option", {
        value: name,
        text: Object.hasOwn(ACTION_LABELS, name) ? ACTION_LABELS[name] : name,
      }),
    ),
  );
  const body = [fieldBox(ptr, "Action", { required }, select)];
  if (current === "navigate")
    body.push(screenSelect([...ptrParts, "next"], value.next?.name, sIdx));
  if (current === "open_url") {
    body.push(textField([...ptrParts, "url"], value.url, "Link", { required: true }));
  }
  if (PAYLOAD_ACTIONS.has(current)) {
    body.push(pairsField([...ptrParts, "payload"], value.payload, current, sIdx));
  }
  return h(
    "div",
    { class: "action" },
    h("div", { class: "group-title", text: humanize(key) }),
    body,
  );
}

function itemName(item, index, noun) {
  const text =
    item?.title ?? item?.["main-content"]?.title ?? item?.["alt-text"] ?? item?.id ?? null;
  return typeof text === "string" && text ? text : `${noun} ${index + 1}`;
}

function newItem(spec, list) {
  const key = spec.prop;
  const ids = new Set(list.map((item) => item?.id));
  const noun = ITEM_NOUNS[key] || "item";
  let n = list.length + 1;
  while (ids.has(`${noun}_${n}`)) n += 1;
  if (key === "images") return { src: PLACEHOLDER_PNG, "alt-text": `Image ${n}` };
  if (key === "list-items") return { id: `item_${n}`, "main-content": { title: `Item ${n}` } };
  const item = { id: `${noun}_${n}` };
  if (spec.fields.title) item.title = `Option ${n}`;
  return item;
}

function moveItem(listParts, from, delta) {
  commit(
    (draft) => {
      const list = getAt(draft, listParts);
      const to = from + delta;
      if (!Array.isArray(list) || to < 0 || to >= list.length) return;
      const [item] = list.splice(from, 1);
      list.splice(to, 0, item);
    },
    { keepInspector: false },
  );
}

function removeItem(listParts, index) {
  commit((draft) => {
    getAt(draft, listParts)?.splice(index, 1);
  });
}

function addItem(listParts, spec) {
  const list = getAt(state.json, listParts);
  const item = newItem(spec, Array.isArray(list) ? list : []);
  const index = Array.isArray(list) ? list.length : 0;
  state.openItems.add(toPtr([...listParts, String(index)]));
  commit((draft) => {
    ensureList(draft, listParts).push(item);
  });
}

function mainContentFields(ptrParts, value, nameEl) {
  if (value !== undefined && !isObject(value)) return [jsonField(ptrParts, value, "Main content")];
  const obj = value || {};
  return [
    textField([...ptrParts, "title"], obj.title, "Title", {
      required: true,
      max: 30,
      after: (text) => {
        nameEl.textContent = text || "Untitled";
      },
    }),
    textField([...ptrParts, "description"], obj.description, "Description", { max: 20 }),
    textField([...ptrParts, "metadata"], obj.metadata, "Metadata", { max: 80 }),
  ];
}

function itemFields(itemParts, item, spec, nameEl) {
  const actionKeys = Object.keys(spec.actions || {});
  const fieldKeys = Object.keys(spec.fields).filter(
    (key) =>
      !actionKeys.includes(key) && (sinceOk(spec.fields[key].since) || item[key] !== undefined),
  );
  const order = [
    ...spec.required.filter((key) => fieldKeys.includes(key)),
    ...fieldKeys.filter((key) => !spec.required.includes(key)),
  ];
  const out = [];
  for (const key of order) {
    const required = spec.required.includes(key);
    if (key === "main-content") {
      out.push(...mainContentFields([...itemParts, key], item[key], nameEl));
      continue;
    }
    const after =
      key === "title" || key === "alt-text"
        ? (text) => {
            nameEl.textContent = text || "Untitled";
          }
        : null;
    out.push(propField(itemParts, key, item[key], spec.fields[key], required, { after }));
  }
  for (const key of actionKeys) {
    const field = actionField(itemParts, key, item[key], spec.actions[key], false);
    if (field) out.push(field);
  }
  for (const key of Object.keys(item)) {
    if (!Object.hasOwn(spec.fields, key) && !actionKeys.includes(key)) {
      out.push(jsonField([...itemParts, key], item[key], humanize(key), { loose: true }));
    }
  }
  return out;
}

function itemsEditor(parts, node, spec) {
  const key = spec.prop;
  const listParts = [...parts, key];
  const value = node[key];
  const fromData = typeof value === "string";
  const noun = ITEM_NOUNS[key] || "item";
  const dataKey = key === "data-source" ? "options" : key.replace(/-/g, "_");
  const toList = () => {
    if (!fromData) return;
    const list = [];
    for (let i = 0; i < Math.max(spec.min, 2) && i < spec.max; i += 1)
      list.push(newItem(spec, list));
    setValue(listParts, list, { rebuild: true });
  };
  const toData = () => {
    if (!fromData) setValue(listParts, `\${data.${dataKey}}`, { rebuild: true });
  };
  const seg = h(
    "div",
    { class: "seg", role: "group", "aria-label": `Where the ${noun}s come from` },
    h("button", {
      type: "button",
      "aria-pressed": String(!fromData),
      text: "List",
      onclick: toList,
    }),
    h("button", {
      type: "button",
      "aria-pressed": String(fromData),
      text: "From data",
      onclick: toData,
    }),
  );
  const content = [seg];
  if (fromData) {
    content.push(
      textField(listParts, value, "Data reference", {
        required: true,
        note: `An array of ${noun}s in the screen data, such as \${data.${dataKey}}.`,
      }),
    );
  } else {
    const list = Array.isArray(value) ? value : [];
    const cards = list.map((raw, index) => {
      const item = isObject(raw) ? raw : {};
      const itemParts = [...listParts, String(index)];
      const ptr = toPtr(itemParts);
      const nameEl = h("span", { class: "item-name", text: itemName(item, index, humanize(noun)) });
      const toggle = (event) => {
        if (event.target.open) state.openItems.add(ptr);
        else state.openItems.delete(ptr);
      };
      return h(
        "details",
        { class: "item", open: state.openItems.has(ptr), ontoggle: toggle },
        h(
          "summary",
          {},
          nameEl,
          item.id && item.id !== nameEl.textContent
            ? h("span", { class: "item-id", text: item.id })
            : null,
          dotFor(diagsUnder(ptr)),
          iconBtn("up", "Move up", () => moveItem(listParts, index, -1), index === 0),
          iconBtn(
            "down",
            "Move down",
            () => moveItem(listParts, index, 1),
            index === list.length - 1,
          ),
          iconBtn(
            "trash",
            `Remove ${noun}`,
            () => removeItem(listParts, index),
            list.length <= spec.min,
          ),
        ),
        h("div", { class: "item-body" }, itemFields(itemParts, item, spec, nameEl)),
      );
    });
    content.push(h("div", { class: "items" }, cards));
    const full = list.length >= spec.max;
    content.push(
      h("button", {
        type: "button",
        class: "btn small",
        text: `Add ${noun}`,
        disabled: full,
        onclick: () => addItem(listParts, spec),
      }),
    );
    const range = spec.min > 1 ? `${spec.min} to ${spec.max}` : `Up to ${spec.max}`;
    content.push(h("div", { class: "field-note", text: `${range} ${noun}s.` }));
    fieldPtrs.add(toPtr(listParts));
  }
  return group(Object.hasOwn(ITEM_TITLES, key) ? ITEM_TITLES[key] : humanize(key), content);
}

function casesEditor(parts, node) {
  const cases = isObject(node.cases) ? node.cases : {};
  const names = Object.keys(cases);
  const casesParts = [...parts, "cases"];
  const rename = (from, to) => {
    if (!to || to === from) return;
    if (Object.hasOwn(cases, to)) {
      toast(`There is already a case called ${to}.`);
      renderInspector();
      return;
    }
    commit((draft) => {
      const old = getAt(draft, casesParts);
      const next = {};
      for (const [name, list] of Object.entries(old)) next[name === from ? to : name] = list;
      getAt(draft, parts).cases = next;
    });
  };
  const rows = names.map((name) =>
    h(
      "div",
      { class: "row" },
      h("input", {
        class: "input code",
        "aria-label": "Case value",
        "data-key": `${toPtr(casesParts)}#${name}`,
        value: name,
        onchange: (event) => rename(name, event.target.value.trim()),
      }),
      iconBtn(
        "trash",
        "Remove case",
        () =>
          commit((draft) => {
            delete getAt(draft, casesParts)[name];
          }),
        names.length <= 1,
      ),
    ),
  );
  const add = h("button", {
    type: "button",
    class: "btn small ghost",
    text: "Add case",
    onclick: () =>
      commit((draft) => {
        const target = ensurePath(draft, casesParts);
        target[freshName("case", new Set(Object.keys(target)))] = [];
      }),
  });
  fieldPtrs.add(toPtr(casesParts));
  return group(
    "Cases",
    h("div", { class: "pairs" }, rows),
    add,
    h("div", { class: "field-note", text: "The case whose name equals the value is shown." }),
  );
}

function rawJsonEditor(parts, node) {
  const key = `${toPtr(parts)}#json`;
  const area = h("textarea", {
    class: "textarea code",
    rows: 14,
    spellcheck: "false",
    value: JSON.stringify(node, null, 2),
  });
  const message = h("div", { class: "field-note" });
  const apply = () => {
    let parsed;
    try {
      parsed = JSON.parse(area.value);
    } catch (error) {
      message.className = "field-issue";
      message.textContent = `Not valid JSON: ${error.message}`;
      return;
    }
    if (!isObject(parsed) || typeof parsed.type !== "string") {
      message.className = "field-issue";
      message.textContent = "A component is an object with a type.";
      return;
    }
    commit((draft) => {
      getAt(draft, parts.slice(0, -1))[parts.at(-1)] = parsed;
    });
  };
  const toggle = (event) => {
    if (event.target.open) state.openItems.add(key);
    else state.openItems.delete(key);
  };
  return h(
    "details",
    { class: "item raw", open: state.openItems.has(key), ontoggle: toggle },
    h("summary", {}, h("span", { class: "item-name", text: "Edit as JSON" })),
    h(
      "div",
      { class: "item-body" },
      area,
      message,
      h("button", { type: "button", class: "btn small", text: "Apply JSON", onclick: apply }),
    ),
  );
}

function componentInspector(path) {
  const parts = parsePtr(path);
  const node = getAt(state.json, parts);
  const type = node.type;
  const spec = comps()[type];
  const list = getAt(state.json, parts.slice(0, -1));
  const index = Number(parts.at(-1));
  const tools = [
    iconBtn("up", "Move up (Alt+↑)", () => moveComponent(path, -1), index === 0),
    iconBtn("down", "Move down (Alt+↓)", () => moveComponent(path, 1), index === list.length - 1),
    iconBtn("copy", "Duplicate (Ctrl+D)", () => duplicateComponent(path)),
    iconBtn("trash", "Delete (Delete)", () => deleteComponent(path)),
  ];
  const nested = childLists(node).map((sub) => `${toPtr([...parts, ...sub.key])}/`);
  const mine = (d) =>
    (d.path === path || d.path?.startsWith(`${path}/`)) &&
    !nested.some((prefix) => d.path.startsWith(prefix));
  const out = [
    head(
      label(type),
      spec ? DESCRIPTIONS[type] || type : `${type} is not known to flowkit.`,
      tools,
    ),
    diagBlock(mine),
  ];
  if (!spec) {
    out.push(rawJsonEditor(parts, node));
    return out;
  }
  if (!sinceOk(spec.since)) {
    out.push(
      h(
        "ul",
        { class: "diag-list" },
        h("li", {
          class: "diag warning",
          text: `${label(type)} needs Flow JSON ${spec.since}. Raise the version in Flow settings.`,
        }),
      ),
    );
  }
  const actionKeys = Object.keys(spec.actions || {});
  const skip = new Set([...STRUCTURE_KEYS, ...actionKeys]);
  if (spec.items) skip.add(spec.items.prop);
  const required = requiredProps(spec);
  const keys = Object.keys(spec.props).filter(
    (key) => !skip.has(key) && (sinceOk(spec.props[key].since) || node[key] !== undefined),
  );
  const ordered = [
    ...required.filter((key) => keys.includes(key)),
    ...keys.filter((key) => !required.includes(key)),
  ];
  const fieldsFor = (key) =>
    propField(parts, key, node[key], spec.props[key], required.includes(key), {
      lines:
        (type === "RichText" && key === "text") ||
        (Array.isArray(node[key]) && Boolean(node[spec.props[key].linesWith])),
      input: spec.input,
    });
  out.push(group("Properties", ordered.filter((key) => !BEHAVIOUR.has(key)).map(fieldsFor)));
  if (spec.items) out.push(itemsEditor(parts, node, spec.items));
  if (type === "Switch") out.push(casesEditor(parts, node));
  const actions = actionKeys
    .map((key) => actionField(parts, key, node[key], spec.actions[key], required.includes(key)))
    .filter(Boolean);
  if (actions.length) out.push(group("Actions", actions));
  out.push(group("Behaviour", ordered.filter((key) => BEHAVIOUR.has(key)).map(fieldsFor)));
  const extra = Object.keys(node).filter(
    (key) =>
      !STRUCTURE_KEYS.has(key) &&
      !Object.hasOwn(spec.props, key) &&
      !actionKeys.includes(key) &&
      key !== spec.items?.prop,
  );
  if (extra.length) {
    out.push(
      group(
        "Other properties",
        extra.map((key) => jsonField([...parts, key], node[key], key, { loose: true })),
      ),
    );
  }
  out.push(rawJsonEditor(parts, node));
  return out.filter(Boolean);
}

function screenInspector(id) {
  const index = screenIndex(id);
  const screen = screens()[index];
  const parts = ["screens", String(index)];
  const base = toPtr(parts);
  const count = screens().length;
  let subtitle = `Screen ${index + 1} of ${count}`;
  if (index === 0) subtitle = "The first screen people see";
  else if (screen.terminal) subtitle = "Ends the Flow";
  const tools = [
    iconBtn("up", "Move up (Alt+↑)", () => moveScreen(index, -1), index === 0),
    iconBtn("down", "Move down (Alt+↓)", () => moveScreen(index, 1), index === count - 1),
    iconBtn("trash", "Delete screen", () => deleteScreen(id), count <= 1),
  ];
  const idPtr = `${base}/id`;
  const idInput = h("input", {
    class: "input code",
    spellcheck: "false",
    "data-key": idPtr,
    value: screen.id,
  });
  const idBox = fieldBox(
    idPtr,
    "Screen ID",
    { required: true, note: "Letters and underscores. Renaming it updates every link to it." },
    idInput,
  );
  idInput.addEventListener("input", () => setBad(idBox, screenIdProblem(idInput.value.trim(), id)));
  idInput.addEventListener("change", () => {
    const next = idInput.value.trim();
    if (!screenIdProblem(next, id)) renameScreen(id, next);
  });
  idInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") idInput.blur();
  });

  const behaviour = [
    toggleField(`${base}/terminal`, "Ends the Flow", screen.terminal === true, (on) => {
      setValue([...parts, "terminal"], on ? true : undefined, { rebuild: true });
    }),
  ];
  if (screen.terminal && has("success")) {
    behaviour.push(
      toggleField(
        `${base}/success`,
        "Counts as a success",
        screen.success !== false,
        (on) => setValue([...parts, "success"], on ? undefined : false),
        "Turn off when this ending means the person did not finish.",
      ),
    );
  }
  if (state.json.data_api_version || screen.refresh_on_back !== undefined) {
    behaviour.push(
      toggleField(
        `${base}/refresh_on_back`,
        "Ask the endpoint again on back",
        screen.refresh_on_back === true,
        (on) => setValue([...parts, "refresh_on_back"], on ? true : undefined),
      ),
    );
  }
  const fields = [
    idBox,
    textField([...parts, "title"], screen.title, "Title", {
      note: "Shown at the top of the screen.",
    }),
  ];
  if (has("sensitive") || screen.sensitive !== undefined) {
    const shown = Array.isArray(screen.sensitive) ? screen.sensitive.join(", ") : "";
    fields.push(
      textField([...parts, "sensitive"], shown || undefined, "Sensitive fields", {
        note: "Answers hidden from the chat summary, separated by commas.",
        onValue: (text) => {
          const names = (text || "")
            .split(",")
            .map((name) => name.trim())
            .filter(Boolean);
          setValue([...parts, "sensitive"], names.length ? names : undefined, {
            coalesce: `${base}/sensitive`,
          });
        },
      }),
    );
  }
  const own = (d) => {
    if (!d.path) return d.screen === id;
    return (
      (d.path === base || d.path.startsWith(`${base}/`)) && !d.path.startsWith(`${base}/layout/`)
    );
  };
  const inside = screenDiags(index).filter((d) => d.path?.startsWith(`${base}/layout/`)).length;
  return [
    head(screen.id, subtitle, tools),
    diagBlock(own),
    inside
      ? h(
          "p",
          { class: "field-note" },
          h("button", {
            type: "button",
            class: "btn small ghost",
            text: `${plural(inside, "problem")} in components`,
            onclick: () => {
              state.problemsOpen = true;
              renderAll({ inspector: false, canvas: false });
            },
          }),
        )
      : null,
    group("Screen", fields),
    group("Behaviour", behaviour),
    group(
      "Data",
      jsonField([...parts, "data"], screen.data, "Screen data", {
        note: "What this screen receives, with an __example__ for each value. Components read it as ${data.name}.",
      }),
    ),
    h(
      "div",
      { class: "danger-zone" },
      h("button", {
        type: "button",
        class: "btn small danger",
        text: "Delete screen",
        disabled: count <= 1,
        onclick: () => deleteScreen(id),
      }),
    ),
  ].filter(Boolean);
}

function flowInspector() {
  const json = state.json;
  const cat = state.catalog;
  let total = 0;
  for (let i = 0; i < screens().length; i += 1) total += screenStats(i).total;
  const versions = [...cat.versions].reverse();
  if (json.version && !versions.includes(json.version)) versions.unshift(json.version);
  const versionSelect = h(
    "select",
    {
      class: "select",
      "data-key": "/version",
      value: json.version ?? "",
      onchange: (event) =>
        setValue(["version"], event.target.value || undefined, { rebuild: true }),
    },
    json.version ? null : h("option", { value: "", text: "Choose…" }),
    versions.map((v) => {
      let text = v;
      if (v === cat.defaultVersion) text = `${v} (latest)`;
      else if (!cat.publishableVersions.includes(v)) text = `${v} (cannot be published)`;
      return h("option", { value: v, text });
    }),
  );
  const apiSelect = h(
    "select",
    {
      class: "select",
      "data-key": "/data_api_version",
      value: json.data_api_version ?? "",
      onchange: (event) => setDataApi(event.target.value),
    },
    h("option", { value: "", text: "No endpoint" }),
    cat.dataApiVersions.map((v) => h("option", { value: v, text: `Data API ${v}` })),
  );
  const endpoint = [
    fieldBox(
      "/data_api_version",
      "Endpoint",
      { note: "Use an endpoint when screens need data from your server." },
      apiSelect,
    ),
  ];
  if (json.data_api_version || json.routing_model !== undefined) {
    endpoint.push(
      jsonField(["routing_model"], json.routing_model, "Routing model", {
        note: "Which screens each screen may open. WhatsApp checks your endpoint against it.",
      }),
    );
  }
  const flowLevel = (d) => !d.path?.startsWith("/screens/") && !d.screen;
  return [
    head("Flow settings", `${plural(screens().length, "screen")}, ${plural(total, "component")}`),
    diagBlock(flowLevel),
    group(
      "Version",
      fieldBox(
        "/version",
        "Flow JSON version",
        {
          required: true,
          note: `Newer versions unlock more components. WhatsApp accepts ${cat.publishableVersions[0]} and newer.`,
        },
        versionSelect,
      ),
    ),
    group("Endpoint", endpoint),
  ];
}

// ---------------------------------------------------------------------------------------------
// Canvas

function postCanvas() {
  if (!state.canvasReady || !state.json) return;
  const win = $("canvas").contentWindow;
  if (!win) return;
  const trying = state.mode === "try";
  win.postMessage(
    {
      type: "flow",
      json: state.json,
      name: state.name,
      routes: state.routes,
      diagnostics: state.diagnostics,
      screen: trying ? state.canvasScreen : currentScreenId(),
      selected: !trying && state.sel.kind === "component" ? state.sel.path : null,
      interactive: trying,
    },
    location.origin,
  );
}

function onCanvasMessage(event) {
  if (event.source !== $("canvas").contentWindow || event.origin !== location.origin) return;
  const message = event.data;
  if (!isObject(message)) return;
  if (message.type === "ready") {
    state.canvasReady = true;
    postCanvas();
  } else if (message.type === "select" && typeof message.path === "string") {
    const parts = parsePtr(message.path);
    if (parts.length === 2 && parts[0] === "screens") {
      const screen = screens()[Number(parts[1])];
      if (screen) select({ kind: "screen", id: screen.id });
    } else if (isComponentPath(parts)) select({ kind: "component", path: message.path });
  } else if (message.type === "screen") {
    state.canvasScreen = message.id ?? null;
    if (state.mode === "try" && message.id && screenIndex(message.id) >= 0) {
      state.sel = { kind: "screen", id: message.id };
      renderAll({ canvas: false });
    }
  }
}

function setMode(mode) {
  if (state.mode === mode) return;
  state.mode = mode;
  if (mode === "try") state.canvasScreen = screens()[0]?.id ?? null;
  renderTop();
  postCanvas();
}

// ---------------------------------------------------------------------------------------------
// Drag and drop in Layers

function clearDrop() {
  for (const el of document.querySelectorAll(".drop-before, .drop-after, .drop-inside")) {
    el.classList.remove("drop-before", "drop-after", "drop-inside");
  }
}

function layerDropTarget(event) {
  if (!state.drag || !state.json) return null;
  const el = event.target.closest?.(".layer, .empty[data-list], .layers");
  if (!el) return null;
  if (el.classList.contains("layer")) {
    const parts = parsePtr(el.dataset.path);
    const node = getAt(state.json, parts);
    const rect = el.getBoundingClientRect();
    const y = (event.clientY - rect.top) / rect.height;
    const lists = childLists(node);
    if (lists.length && y > 0.28 && y < 0.72) {
      const inner = [...parts, ...lists[0].key];
      const arr = getAt(state.json, inner);
      return { listParts: inner, index: Array.isArray(arr) ? arr.length : 0, where: "inside", el };
    }
    const listParts = parts.slice(0, -1);
    const index = Number(parts.at(-1));
    if (y < 0.5) return { listParts, index, where: "before", el };
    return { listParts, index: index + 1, where: "after", el };
  }
  if (el.dataset.list)
    return { listParts: parsePtr(el.dataset.list), index: 0, where: "inside", el };
  const sIdx = currentScreenIndex();
  if (sIdx < 0) return null;
  const type =
    state.drag.kind === "new" ? state.drag.type : getAt(state.json, state.drag.parts)?.type;
  const spot = insertCandidates(type, sIdx).at(-1);
  return { ...spot, where: "inside", el };
}

function dropProblem(target) {
  const drag = state.drag;
  if (!drag) return "Nothing is being dragged.";
  if (drag.kind === "new") {
    return (
      availability(drag.type, Number(target.listParts[1])) ||
      placeProblem(drag.type, target.listParts)
    );
  }
  const from = toPtr(drag.parts);
  const into = toPtr(target.listParts);
  if (into === from || into.startsWith(`${from}/`)) return "A component cannot go inside itself.";
  return placeProblem(getAt(state.json, drag.parts)?.type, target.listParts);
}

function wireLayers() {
  const ul = $("layers");
  ul.addEventListener("dragstart", (event) => {
    const el = event.target.closest?.(".layer");
    if (!el) return;
    state.drag = { kind: "move", parts: parsePtr(el.dataset.path) };
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", el.dataset.path);
    el.classList.add("dragging");
  });
  ul.addEventListener("dragend", () => {
    state.drag = null;
    clearDrop();
    for (const el of ul.querySelectorAll(".dragging")) el.classList.remove("dragging");
  });
  ul.addEventListener("dragover", (event) => {
    const target = layerDropTarget(event);
    clearDrop();
    if (!target || dropProblem(target)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = state.drag.kind === "new" ? "copy" : "move";
    target.el.classList.add(`drop-${target.where}`);
  });
  ul.addEventListener("dragleave", (event) => {
    if (!ul.contains(event.relatedTarget)) clearDrop();
  });
  ul.addEventListener("drop", (event) => {
    const target = layerDropTarget(event);
    clearDrop();
    if (!target || dropProblem(target)) return;
    event.preventDefault();
    const drag = state.drag;
    state.drag = null;
    if (drag.kind === "new") addComponent(drag.type, target);
    else moveNode(drag.parts, target);
  });
}

// ---------------------------------------------------------------------------------------------
// Toolbar and keyboard

async function copyTypeScript() {
  let res;
  try {
    res = await api("POST", "/api/codegen", { json: state.json, name: state.name });
  } catch {
    toast("The studio server is not reachable.");
    return;
  }
  if (!res.ok) {
    toast(res.data.error || "Could not write the TypeScript.");
    return;
  }
  const code = res.data.code || "";
  $("code-text").textContent = code;
  $("code").showModal();
  try {
    await navigator.clipboard.writeText(code);
    toast("Copied the TypeScript.");
  } catch {
    toast("Select the code to copy it.");
  }
}

function exportJson() {
  const blob = new Blob([`${JSON.stringify(state.json, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = h("a", { href: url, download: `${state.name || "flow"}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importJson(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    toast(`${file.name} is not valid JSON.`);
    return;
  }
  if (!isObject(parsed) || !Array.isArray(parsed.screens)) {
    toast(`${file.name} is not a Flow: it has no screens list.`);
    return;
  }
  const first = parsed.screens[0]?.id;
  commitJson(parsed, { sel: first ? { kind: "screen", id: first } : { kind: "flow" } });
  toast(`Imported ${file.name}.`, { label: "Undo", run: undo });
}

function toggleProblems(open = !state.problemsOpen) {
  state.problemsOpen = open;
  renderTop();
  renderProblems();
}

function onKey(event) {
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (mod && key === "s") {
    event.preventDefault();
    state.saveError = null;
    save();
    return;
  }
  if (document.querySelector("dialog[open]") || !state.json) return;
  const typing = event.target.closest?.("input, textarea, select, [contenteditable]");
  if (typing) return;
  const sel = state.sel;
  if (mod && key === "z") {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  } else if (mod && key === "y") {
    event.preventDefault();
    redo();
  } else if (mod && key === "d" && sel.kind === "component") {
    event.preventDefault();
    duplicateComponent(sel.path);
  } else if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    event.preventDefault();
    const delta = event.key === "ArrowUp" ? -1 : 1;
    if (sel.kind === "component") moveComponent(sel.path, delta);
    else if (sel.kind === "screen") moveScreen(screenIndex(sel.id), delta);
  } else if (event.key === "Delete" || event.key === "Backspace") {
    if (sel.kind === "component") deleteComponent(sel.path);
    else if (sel.kind === "screen") deleteScreen(sel.id);
    else return;
    event.preventDefault();
  } else if (event.key === "Escape") {
    if (state.problemsOpen) toggleProblems(false);
    else if (sel.kind === "component") select({ kind: "screen", id: currentScreenId() });
  } else if (event.key === "?") {
    $("help").showModal();
  }
}

function wire() {
  $("undo").addEventListener("click", undo);
  $("redo").addEventListener("click", redo);
  $("save").addEventListener("click", () => {
    state.saveError = null;
    save();
  });
  $("mode-design").addEventListener("click", () => setMode("design"));
  $("mode-try").addEventListener("click", () => setMode("try"));
  $("problems-btn").addEventListener("click", () => toggleProblems());
  $("problems-close").addEventListener("click", () => toggleProblems(false));
  $("copy-ts").addEventListener("click", copyTypeScript);
  $("export-json").addEventListener("click", exportJson);
  $("import-json").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", importJson);
  $("help-btn").addEventListener("click", () => $("help").showModal());
  $("add-screen").addEventListener("click", addScreen);
  $("flow-settings").addEventListener("click", () => select({ kind: "flow" }));
  $("fatal-reload").addEventListener("click", () => location.reload());
  $("canvas").addEventListener("load", () => {
    state.canvasReady = false;
  });
  window.addEventListener("message", onCanvasMessage);
  document.addEventListener("keydown", onKey);
  window.addEventListener("focus", checkDisk);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.dirty) save();
  });
  window.addEventListener("beforeunload", (event) => {
    if (state.dirty || state.saving) event.preventDefault();
  });
  wireLayers();
}

wire();
load();
