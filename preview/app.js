// flowkit dev preview. A dependency-free renderer for WhatsApp Flow JSON that talks to the
// dev server: GET /api/flow, GET /api/events (SSE) and POST /api/action.

const $ = (id) => document.getElementById(id);
const OPEN = "$" + "{";
const REF = /\$\{([^}]+)\}/g;

const state = {
  /** Last payload of GET /api/flow. */
  flow: null,
  mode: "endpoint",
  /** Screen history: { id, data, form }. The last entry is on screen. */
  stack: [],
  /** Set when the Flow completed: { params, source }. */
  done: null,
  banner: null,
  busy: false,
  visited: new Set(),
  flowToken: `flowkit-dev-${Math.random().toString(36).slice(2, 10)}`,
};

// Inside `flowkit studio` the preview is the canvas of an editor: it runs in an iframe at
// /canvas?embed=studio, gets the Flow over postMessage and reports which element was picked.
const EMBED = new URLSearchParams(location.search).get("embed") === "studio";
const embed = {
  /** Component object to its JSON pointer in the Flow, rebuilt for every Flow received. */
  paths: new WeakMap(),
  selected: null,
  interactive: false,
  reported: null,
  revision: 0,
};
if (EMBED) document.documentElement.classList.add("embed");

// ---------------------------------------------------------------------------------------------
// Small helpers

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "text") el.textContent = value;
    else if (key === "html") el.innerHTML = value;
    else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2), value);
    } else if (typeof value !== "string" && key in el) el[key] = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function json(value) {
  return JSON.stringify(value, null, 2) ?? "undefined";
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function isEmpty(value) {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    value === false ||
    (Array.isArray(value) && value.length === 0)
  );
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

const flowJson = () => state.flow?.json;
const screens = () => flowJson()?.screens ?? [];
const findScreen = (id) => screens().find((s) => s.id === id);
const current = () => state.stack.at(-1);
const usingEndpoint = () =>
  state.mode === "endpoint" && Boolean(state.flow?.hasEndpoint && flowJson()?.data_api_version);

function exampleData(screen) {
  const data = {};
  for (const [key, schema] of Object.entries(screen?.data ?? {})) {
    if (schema && "__example__" in schema) data[key] = clone(schema.__example__);
  }
  return data;
}

// ---------------------------------------------------------------------------------------------
// Dynamic values: ${data.x}, ${form.x}, ${screen.ID.form.x} and `backtick expressions`

function lookup(path) {
  const parts = path.trim().split(".");
  const entry = current();
  let value;
  let rest;
  if (parts[0] === "data" || parts[0] === "form") {
    value = entry?.[parts[0]];
    rest = parts.slice(1);
  } else if (parts[0] === "screen") {
    const target = state.stack.findLast((e) => e.id === parts[1]);
    value = target?.[parts[2]];
    rest = parts.slice(3);
  } else {
    return undefined;
  }
  for (const part of rest) {
    if (value === null || value === undefined) return undefined;
    value = value[part];
  }
  return value;
}

function display(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const rest = source.slice(i);
    if (/^\s/.test(rest)) {
      i += 1;
    } else if (rest.startsWith(OPEN)) {
      const end = source.indexOf("}", i);
      if (end < 0) throw new Error("Unclosed reference");
      tokens.push({ kind: "value", value: lookup(source.slice(i + 2, end)) });
      i = end + 1;
    } else if (rest[0] === "'") {
      let j = i + 1;
      let text = "";
      while (j < source.length && source[j] !== "'") {
        if (source[j] === "\\") j += 1;
        text += source[j] ?? "";
        j += 1;
      }
      if (j >= source.length) throw new Error("Unclosed string");
      tokens.push({ kind: "value", value: text });
      i = j + 1;
    } else {
      const number = /^\d+(\.\d+)?/.exec(rest);
      const word = /^(true|false)\b/.exec(rest);
      const op = /^(==|!=|>=|<=|&&|\|\||[><!+\-*/%()])/.exec(rest);
      if (number) {
        tokens.push({ kind: "value", value: Number(number[0]) });
        i += number[0].length;
      } else if (word) {
        tokens.push({ kind: "value", value: word[0] === "true" });
        i += word[0].length;
      } else if (op) {
        tokens.push({ kind: "op", value: op[0] });
        i += op[0].length;
      } else {
        throw new Error(`Unexpected "${rest[0]}"`);
      }
    }
  }
  return tokens;
}

function same(a, b) {
  if (typeof a === typeof b) return a === b;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return String(a) === String(b);
}

function evaluate(source) {
  const tokens = tokenize(source);
  let pos = 0;
  const at = (...ops) => tokens[pos]?.kind === "op" && ops.includes(tokens[pos].value);

  function primary() {
    const token = tokens[pos++];
    if (!token) throw new Error("Unexpected end of expression");
    if (token.kind === "value") return token.value;
    if (token.value === "(") {
      const value = or();
      if (!at(")")) throw new Error('Expected ")"');
      pos += 1;
      return value;
    }
    throw new Error(`Unexpected "${token.value}"`);
  }
  function unary() {
    if (at("!")) {
      pos += 1;
      return !unary();
    }
    if (at("-")) {
      pos += 1;
      return -Number(unary());
    }
    return primary();
  }
  function mul() {
    let left = unary();
    while (at("*", "/", "%")) {
      const op = tokens[pos++].value;
      const right = Number(unary());
      if (op === "*") left = Number(left) * right;
      else if (op === "/") left = Number(left) / right;
      else left = Number(left) % right;
    }
    return left;
  }
  function add() {
    let left = mul();
    while (at("+", "-")) {
      const op = tokens[pos++].value;
      const right = mul();
      if (op === "+" && (typeof left === "string" || typeof right === "string")) {
        left = display(left) + display(right);
      } else {
        left = op === "+" ? Number(left) + Number(right) : Number(left) - Number(right);
      }
    }
    return left;
  }
  function cmp() {
    let left = add();
    while (at(">", ">=", "<", "<=")) {
      const op = tokens[pos++].value;
      const a = Number(left);
      const b = Number(add());
      left = op === ">" ? a > b : op === ">=" ? a >= b : op === "<" ? a < b : a <= b;
    }
    return left;
  }
  function eq() {
    let left = cmp();
    while (at("==", "!=")) {
      const op = tokens[pos++].value;
      const result = same(left, cmp());
      left = op === "==" ? result : !result;
    }
    return left;
  }
  function and() {
    let left = eq();
    while (at("&&")) {
      pos += 1;
      const right = eq();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  }
  function or() {
    let left = and();
    while (at("||")) {
      pos += 1;
      const right = and();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  }

  let value = or();
  // Juxtaposition concatenates: `'Hello ' ${data.name}`.
  while (pos < tokens.length) value = display(value) + display(or());
  return value;
}

function safeEvaluate(source) {
  try {
    return evaluate(source);
  } catch (error) {
    console.warn(`flowkit: cannot evaluate \`${source}\`: ${error.message}`);
    return undefined;
  }
}

function evalDyn(value) {
  if (typeof value !== "string") return value;
  const exact = /^\$\{([^}]+)\}$/.exec(value);
  if (exact) return lookup(exact[1]);
  if (value.length > 1 && value.startsWith("`") && value.endsWith("`")) {
    return safeEvaluate(value.slice(1, -1));
  }
  if (value.includes(OPEN)) return value.replace(REF, (_, path) => display(lookup(path)));
  return value;
}

function evalCond(condition) {
  if (typeof condition === "boolean") return condition;
  if (typeof condition !== "string") return Boolean(condition);
  const source =
    condition.startsWith("`") && condition.endsWith("`") ? condition.slice(1, -1) : condition;
  return Boolean(safeEvaluate(source));
}

function resolveDeep(value) {
  if (typeof value === "string") return evalDyn(value);
  if (Array.isArray(value)) return value.map(resolveDeep);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveDeep(v)]));
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// Markdown (TextBody / TextCaption with markdown: true, RichText)

function inlineMarkdown(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(
      /\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noreferrer">$1</a>',
    );
}

function blockMarkdown(text) {
  const out = [];
  let list = null;
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const line of String(text).split("\n")) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || ordered) {
      const kind = bullet ? "ul" : "ol";
      if (list !== kind) {
        closeList();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inlineMarkdown((bullet ?? ordered)[1])}</li>`);
      continue;
    }
    closeList();
    if (heading)
      out.push(`<h${heading[1].length}>${inlineMarkdown(heading[2])}</h${heading[1].length}>`);
    else if (line.trim()) out.push(`<p>${inlineMarkdown(line)}</p>`);
  }
  closeList();
  return out.join("");
}

// ---------------------------------------------------------------------------------------------
// Rendering a screen

function imageSrc(src) {
  const value = display(evalDyn(src));
  return /^(data:|https?:|blob:)/.test(value) ? value : `data:image/png;base64,${value}`;
}

function labelText(label, required) {
  return h(
    "span",
    { class: "field-label" },
    display(evalDyn(label)),
    required ? null : h("span", { class: "req", text: " (optional)" }),
  );
}

function optionsOf(component) {
  const source = evalDyn(component["data-source"]);
  return Array.isArray(source) ? source : [];
}

function setField(name, value) {
  const entry = current();
  if (!entry || !name) return;
  if (value === undefined) delete entry.form[name];
  else entry.form[name] = value;
}

function initValue(ctx, component) {
  const name = component.name;
  if (!name || ctx.entry.form[name] !== undefined) return;
  const own = evalDyn(component["init-value"]);
  const fromForm = ctx.initValues?.[name];
  const value = own !== undefined ? own : fromForm;
  if (value !== undefined) ctx.entry.form[name] = clone(value);
}

function errorFor(ctx, component) {
  const own = evalDyn(component["error-message"]);
  const fromForm = component.name ? ctx.errorMessages?.[component.name] : undefined;
  const message = own || fromForm;
  return message ? display(message) : "";
}

function track(ctx, component, check) {
  if (component.required === true || evalDyn(component.required) === true) {
    ctx.required.push({ name: component.name, check });
  }
}

function changed(component, value, previous) {
  const selected = Array.isArray(value) ? value.find((v) => !(previous ?? []).includes(v)) : value;
  const unselected = Array.isArray(previous)
    ? previous.find((v) => !(value ?? []).includes(v))
    : undefined;
  const items = optionsOf(component);
  const item = (id) => items.find((i) => i.id === id);
  if (selected !== undefined && !isEmpty(selected)) {
    const action = item(selected)?.["on-select-action"] ?? component["on-select-action"];
    if (action) return runAction(action);
  } else if (unselected !== undefined) {
    const action = item(unselected)?.["on-unselect-action"] ?? component["on-unselect-action"];
    if (action) return runAction(action);
  }
  render();
}

function choiceText(item) {
  return h(
    "span",
    { class: "choice-text" },
    h("span", { class: "choice-title", text: display(item.title) }),
    item.description ? h("span", { class: "choice-desc", text: display(item.description) }) : null,
    item.metadata ? h("span", { class: "choice-meta", text: display(item.metadata) }) : null,
  );
}

function textField(ctx, c) {
  initValue(ctx, c);
  const area = c.type === "TextArea";
  const kind = c["input-type"] ?? "text";
  const value = display(ctx.entry.form[c.name]);
  const error = errorFor(ctx, c);
  const type =
    { number: "number", email: "email", password: "password", passcode: "password", phone: "tel" }[
      kind
    ] ?? "text";
  track(ctx, c, (v) => {
    if (isEmpty(v)) return false;
    if (kind === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
    const min = Number(c["min-chars"]);
    return !min || String(v).length >= min;
  });
  const attrs = {
    "data-key": c.name,
    id: `f-${c.name}`,
    value,
    disabled: c.enabled === false || evalDyn(c.enabled) === false,
    maxlength: c["max-chars"] ?? c["max-length"],
    inputmode: kind === "passcode" ? "numeric" : undefined,
    pattern: c.pattern,
    oninput: (event) => {
      setField(c.name, event.target.value);
      render();
    },
  };
  const control = area ? h("textarea", attrs) : h("input", { ...attrs, type });
  if (area) control.value = value;
  return h(
    "label",
    { class: `field${error ? " invalid" : ""}` },
    labelText(c.label, c.required),
    control,
    c["helper-text"]
      ? h("span", { class: "field-help", text: display(evalDyn(c["helper-text"])) })
      : null,
    error ? h("span", { class: "field-error", text: error }) : null,
  );
}

function groupField(ctx, c) {
  initValue(ctx, c);
  const multiple = c.type === "CheckboxGroup";
  const items = optionsOf(c);
  const value = ctx.entry.form[c.name];
  const selected = multiple ? (Array.isArray(value) ? value : []) : value;
  const max = Number(c["max-selected-items"]) || Infinity;
  const error = errorFor(ctx, c);
  track(ctx, c, (v) => {
    if (!multiple) return !isEmpty(v);
    const count = Array.isArray(v) ? v.length : 0;
    return count >= (Number(c["min-selected-items"]) || 1);
  });
  return h(
    "fieldset",
    { class: `group${error ? " invalid" : ""}` },
    c.label ? h("legend", {}, labelText(c.label, c.required)) : null,
    c.description ? h("p", { class: "group-desc", text: display(evalDyn(c.description)) }) : null,
    items.map((item) => {
      const checked = multiple ? selected.includes(item.id) : same(selected, item.id);
      const disabled = item.enabled === false || (multiple && !checked && selected.length >= max);
      return h(
        "label",
        { class: `choice${disabled ? " disabled" : ""}` },
        item.image
          ? h("img", {
              class: "choice-img",
              src: imageSrc(item.image),
              alt: item["alt-text"] ?? "",
            })
          : null,
        choiceText(item),
        h("input", {
          type: multiple ? "checkbox" : "radio",
          name: `g-${c.name}`,
          "data-key": `${c.name}:${item.id}`,
          checked,
          disabled,
          onchange: (event) => {
            const previous = clone(ctx.entry.form[c.name]);
            const next = multiple
              ? event.target.checked
                ? [...selected, item.id]
                : selected.filter((id) => id !== item.id)
              : item.id;
            setField(c.name, next);
            changed(c, next, previous);
          },
        }),
      );
    }),
    error ? h("span", { class: "field-error", text: error }) : null,
  );
}

function dropdown(ctx, c) {
  initValue(ctx, c);
  const items = optionsOf(c);
  const value = ctx.entry.form[c.name];
  const error = errorFor(ctx, c);
  track(ctx, c, (v) => !isEmpty(v));
  const select = h(
    "select",
    {
      "data-key": c.name,
      disabled: c.enabled === false,
      onchange: (event) => {
        const previous = ctx.entry.form[c.name];
        setField(c.name, event.target.value || undefined);
        changed(c, event.target.value, previous);
      },
    },
    h("option", { value: "", text: "Select an option" }),
    items.map((item) =>
      h("option", { value: item.id, disabled: item.enabled === false, text: display(item.title) }),
    ),
  );
  select.value = value ?? "";
  return h(
    "label",
    { class: `field${error ? " invalid" : ""}` },
    labelText(c.label, c.required),
    select,
    error ? h("span", { class: "field-error", text: error }) : null,
  );
}

function chips(ctx, c) {
  initValue(ctx, c);
  const items = optionsOf(c);
  const selected = Array.isArray(ctx.entry.form[c.name]) ? ctx.entry.form[c.name] : [];
  const max = Number(c["max-selected-items"]) || Infinity;
  track(ctx, c, (v) => Array.isArray(v) && v.length > 0);
  return h(
    "fieldset",
    { class: "group" },
    c.label ? h("legend", {}, labelText(c.label, c.required)) : null,
    c.description ? h("p", { class: "group-desc", text: display(evalDyn(c.description)) }) : null,
    h(
      "div",
      { class: "chips" },
      items.map((item) => {
        const on = selected.includes(item.id);
        return h("button", {
          type: "button",
          class: "chip",
          "data-key": `${c.name}:${item.id}`,
          "aria-pressed": String(on),
          disabled: item.enabled === false || (!on && selected.length >= max),
          text: display(item.title),
          onclick: () => {
            const previous = [...selected];
            const next = on ? selected.filter((id) => id !== item.id) : [...selected, item.id];
            setField(c.name, next);
            changed(c, next, previous);
          },
        });
      }),
    ),
  );
}

function optIn(ctx, c) {
  initValue(ctx, c);
  track(ctx, c, (v) => v === true);
  return h(
    "label",
    { class: "optin" },
    h("input", {
      type: "checkbox",
      "data-key": c.name,
      checked: ctx.entry.form[c.name] === true,
      onchange: (event) => {
        setField(c.name, event.target.checked);
        render();
      },
    }),
    h(
      "span",
      {},
      display(evalDyn(c.label)),
      c.required ? null : h("span", { class: "req", text: " (optional)" }),
      c["on-click-action"]
        ? [
            " ",
            h("button", {
              type: "button",
              class: "c-link",
              text: "Read more",
              onclick: (event) => {
                event.preventDefault();
                runAction(c["on-click-action"]);
              },
            }),
          ]
        : null,
    ),
  );
}

function toIsoDate(value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (/^\d+$/.test(String(value))) return new Date(Number(value)).toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function dateInput(_ctx, c, key, value, onValue) {
  return h("input", {
    type: "date",
    "data-key": key,
    value: value ?? "",
    min: toIsoDate(evalDyn(c["min-date"])),
    max: toIsoDate(evalDyn(c["max-date"])),
    disabled: c.enabled === false,
    onchange: (event) => onValue(event.target.value || undefined),
  });
}

function datePicker(ctx, c) {
  initValue(ctx, c);
  const unavailable = (evalDyn(c["unavailable-dates"]) ?? []).map(toIsoDate);
  const value = ctx.entry.form[c.name];
  const blocked = value && unavailable.includes(value);
  const range = c.type === "CalendarPicker" && c.mode === "range";
  // In range mode `required`, `helper-text` and `error-message` may be set per date.
  const perDate = (prop) => {
    const set = evalDyn(c[prop]);
    return range && set && typeof set === "object" ? set : null;
  };
  const requiredEnds = perDate("required");
  const helpEnds = perDate("helper-text");
  // The per-date error may also come from the Form's `error-messages`, when the picker sets none.
  const fromForm = evalDyn(c["error-message"]) ? undefined : ctx.errorMessages?.[c.name];
  const errorEnds =
    perDate("error-message") ??
    (range && fromForm && typeof fromForm === "object" ? fromForm : null);
  const error = blocked ? "This date is not available." : errorEnds ? "" : errorFor(ctx, c);
  const needed = ["start-date", "end-date"].filter(
    (key) => !requiredEnds || evalDyn(requiredEnds[key]) === true,
  );
  if (requiredEnds) {
    if (needed.length) {
      ctx.required.push({ name: c.name, check: (v) => needed.every((key) => Boolean(v?.[key])) });
    }
  } else {
    track(ctx, c, (v) => (range ? Boolean(v?.["start-date"] && v?.["end-date"]) : !isEmpty(v)));
  }
  const pick = (next) => {
    const previous = ctx.entry.form[c.name];
    setField(c.name, next);
    if (c["on-select-action"] && !isEmpty(next)) runAction(c["on-select-action"]);
    else if (previous !== next) render();
  };
  let control;
  let label = c.label;
  if (range) {
    const labels = typeof c.label === "object" && c.label ? c.label : {};
    const current = value ?? {};
    const part = (key) => (date) => {
      const next = { ...current, [key]: date };
      if (!date) delete next[key];
      pick(Object.keys(next).length ? next : undefined);
    };
    label = c.title ?? "";
    const end = (key, fallback, inputKey) =>
      h(
        "label",
        { class: `field${errorEnds?.[key] ? " invalid" : ""}` },
        h("span", { class: "field-label", text: display(evalDyn(labels[key] ?? fallback)) }),
        dateInput(ctx, c, inputKey, current[key], part(key)),
        helpEnds?.[key]
          ? h("span", { class: "field-help", text: display(evalDyn(helpEnds[key])) })
          : null,
        errorEnds?.[key]
          ? h("span", { class: "field-error", text: display(evalDyn(errorEnds[key])) })
          : null,
      );
    control = h(
      "div",
      { class: "calendar-range" },
      end("start-date", "Start date", `${c.name}:start`),
      end("end-date", "End date", `${c.name}:end`),
    );
  } else {
    control = dateInput(ctx, c, c.name, value, pick);
  }
  return h(
    range ? "div" : "label",
    { class: `field${c.type === "CalendarPicker" ? " calendar" : ""}${error ? " invalid" : ""}` },
    label ? labelText(label, requiredEnds ? needed.length > 0 : c.required) : null,
    c.description
      ? h("span", { class: "field-help", text: display(evalDyn(c.description)) })
      : null,
    control,
    c["helper-text"] && !helpEnds
      ? h("span", { class: "field-help", text: display(evalDyn(c["helper-text"])) })
      : null,
    error ? h("span", { class: "field-error", text: error }) : null,
  );
}

function mediaPicker(ctx, c) {
  const photo = c.type === "PhotoPicker";
  const files = Array.isArray(ctx.entry.form[c.name]) ? ctx.entry.form[c.name] : [];
  const max = Number(c[photo ? "max-uploaded-photos" : "max-uploaded-documents"]) || 30;
  const min = Number(c[photo ? "min-uploaded-photos" : "min-uploaded-documents"]) || 0;
  if (min > 0) ctx.required.push({ name: c.name, check: (v) => (v?.length ?? 0) >= min });
  const input = h("input", {
    type: "file",
    hidden: true,
    multiple: max > 1,
    accept: photo ? "image/*" : (c["allowed-mime-types"] ?? []).join(","),
    onchange: (event) => {
      const added = [...event.target.files].map((file) => ({
        file_name: file.name,
        mime_type: file.type,
        size_kb: Math.ceil(file.size / 1024),
      }));
      setField(c.name, [...files, ...added].slice(0, max));
      render();
    },
  });
  return h(
    "div",
    { class: "picker" },
    labelText(c.label, min > 0),
    c.description
      ? h("span", { class: "field-help", text: display(evalDyn(c.description)) })
      : null,
    files.length
      ? h(
          "div",
          { class: "picker-files" },
          files.map((f) => h("span", { class: "picker-file", text: f.file_name })),
        )
      : null,
    input,
    h("button", {
      type: "button",
      "data-key": c.name,
      disabled: files.length >= max,
      text: photo ? "Take or choose a photo" : "Choose a document",
      onclick: () => input.click(),
    }),
  );
}

function navigationList(_ctx, c) {
  const items = evalDyn(c["list-items"]);
  return h(
    "div",
    { class: "group" },
    c.label ? h("p", { class: "field-label", text: display(evalDyn(c.label)) }) : null,
    c.description ? h("p", { class: "group-desc", text: display(evalDyn(c.description)) }) : null,
    h(
      "ul",
      { class: "navlist" },
      (Array.isArray(items) ? items : []).map((item) => {
        const main = item["main-content"] ?? {};
        const action = item["on-click-action"] ?? c["on-click-action"];
        return h(
          "li",
          {},
          h(
            "button",
            {
              type: "button",
              class: "nav-item",
              "data-key": `${c.name}:${item.id}`,
              onclick: () => runAction(action),
            },
            item.start?.image
              ? h("img", {
                  class: "choice-img",
                  src: imageSrc(item.start.image),
                  alt: item.start["alt-text"] ?? "",
                })
              : null,
            h(
              "span",
              { class: "choice-text" },
              h("span", { class: "choice-title", text: display(main.title) }),
              main.description
                ? h("span", { class: "choice-desc", text: display(main.description) })
                : null,
              main.metadata
                ? h("span", { class: "choice-meta", text: display(main.metadata) })
                : null,
            ),
            item.badge ? h("span", { class: "nav-badge", text: display(item.badge) }) : null,
            item.end?.title
              ? h("span", { class: "choice-meta", text: display(item.end.title) })
              : null,
            h("span", { class: "chev", "aria-hidden": "true", text: "›" }),
          ),
        );
      }),
    ),
  );
}

function renderChildren(ctx, children) {
  return (Array.isArray(children) ? children : []).map((c) => markPath(renderComponent(ctx, c), c));
}

/** In the studio, tags a rendered component with where it lives in the Flow JSON. */
function markPath(node, component) {
  if (!EMBED || !(node instanceof Element)) return node;
  const path = embed.paths.get(component);
  if (path) {
    node.dataset.path = path;
    if (path === embed.selected) node.classList.add("is-selected");
  }
  return node;
}

function renderComponent(ctx, c) {
  if (!c || typeof c !== "object") return null;
  if ("visible" in c && !evalCond(c.visible)) return null;
  const text = () => display(evalDyn(c.text));
  // Markdown can be an array of strings, one per line.
  const markdown = () => {
    const value = evalDyn(c.text);
    return blockMarkdown(Array.isArray(value) ? value.map(display).join("\n") : display(value));
  };
  switch (c.type) {
    case "TextHeading":
      return h("h2", { class: "c-heading", text: text() });
    case "TextSubheading":
      return h("h3", { class: "c-subheading", text: text() });
    case "TextBody":
    case "TextCaption": {
      const cls = c.type === "TextBody" ? "c-body" : "c-caption";
      const style = [
        c["font-weight"] === "bold" ? "font-weight:600" : "",
        c["font-weight"] === "italic" ? "font-style:italic" : "",
        c["font-weight"] === "bold_italic" ? "font-weight:600;font-style:italic" : "",
        c.strikethrough ? "text-decoration:line-through" : "",
      ]
        .filter(Boolean)
        .join(";");
      return c.markdown
        ? h("div", {
            class: `${cls} c-rich`,
            style: style || undefined,
            html: markdown(),
          })
        : h("p", { class: cls, style: style || undefined, text: text() });
    }
    case "RichText":
      return h("div", { class: "c-rich", html: markdown() });
    case "TextInput":
    case "TextArea":
      return textField(ctx, c);
    case "CheckboxGroup":
    case "RadioButtonsGroup":
      return groupField(ctx, c);
    case "Dropdown":
      return dropdown(ctx, c);
    case "ChipsSelector":
      return chips(ctx, c);
    case "OptIn":
      return optIn(ctx, c);
    case "DatePicker":
    case "CalendarPicker":
      return datePicker(ctx, c);
    case "PhotoPicker":
    case "DocumentPicker":
      return mediaPicker(ctx, c);
    case "EmbeddedLink":
      return h("button", {
        type: "button",
        class: "c-link",
        text: text(),
        onclick: () => runAction(c["on-click-action"]),
      });
    case "Image": {
      const width = Number(evalDyn(c.width)) || undefined;
      const height = Number(evalDyn(c.height)) || undefined;
      return h("img", {
        class: "c-image",
        src: imageSrc(c.src),
        alt: display(evalDyn(c["alt-text"])),
        style: [
          width ? `max-width:${width}px` : "",
          height ? `max-height:${height}px` : "",
          c["scale-type"] === "cover" ? "object-fit:cover" : "object-fit:contain",
        ]
          .filter(Boolean)
          .join(";"),
      });
    }
    case "ImageCarousel": {
      const images = evalDyn(c.images);
      return h(
        "div",
        { class: "carousel" },
        (Array.isArray(images) ? images : []).map((img) =>
          h("img", { src: imageSrc(img.src), alt: display(img["alt-text"]) }),
        ),
      );
    }
    case "NavigationList":
      return navigationList(ctx, c);
    case "Form": {
      const inner = {
        ...ctx,
        initValues: evalDyn(c["init-values"]) ?? ctx.initValues,
        errorMessages: evalDyn(c["error-messages"]) ?? ctx.errorMessages,
      };
      const nodes = renderChildren(inner, c.children);
      return h("div", { class: "c-form" }, nodes);
    }
    case "If":
      return renderChildren(ctx, evalCond(c.condition) ? c.then : c.else);
    case "Switch": {
      const key = display(evalDyn(c.value));
      return renderChildren(ctx, c.cases?.[key] ?? []);
    }
    case "Footer":
      ctx.footers.push(c);
      return null;
    default:
      return h("div", {
        class: "unknown",
        text: `${c.type ?? "?"} is not rendered by the preview yet.`,
      });
  }
}

function renderFooter(ctx, c) {
  const complete = ctx.required.every(({ name, check }) => check(ctx.entry.form[name]));
  const enabled = c.enabled === undefined || evalDyn(c.enabled) !== false;
  const caption = (key, cls) =>
    c[key] ? h("span", { class: cls, text: display(evalDyn(c[key])) }) : h("span", { class: cls });
  const hasCaptions = c["left-caption"] || c["center-caption"] || c["right-caption"];
  return [
    markPath(
      h("button", {
        type: "button",
        class: "foot-button",
        "data-key": "footer",
        disabled: !complete || !enabled || state.busy,
        title: complete ? undefined : "Fill in the required fields first",
        text: display(evalDyn(c.label)),
        onclick: () => runAction(c["on-click-action"]),
      }),
      c,
    ),
    hasCaptions
      ? h(
          "div",
          { class: "foot-captions" },
          caption("left-caption", "left"),
          caption("center-caption", "center"),
          caption("right-caption", "right"),
        )
      : null,
  ];
}

function renderDone(body) {
  const { params, source } = state.done;
  body.append(
    h(
      "div",
      { class: "done" },
      h("div", {
        class: "done-mark",
        html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
      }),
      h("h2", { text: "Flow completed" }),
      h("p", {
        text:
          source === "endpoint"
            ? "Your endpoint finished the Flow. WhatsApp closes it and sends these params to your webhook:"
            : "WhatsApp closes the Flow and sends this payload to your webhook:",
      }),
      h("pre", { text: json(params) }),
      h("button", {
        type: "button",
        class: "button-quiet",
        text: "Start again",
        onclick: () => start(),
      }),
    ),
  );
}

function render() {
  const body = $("body");
  const foot = $("foot");
  const active = document.activeElement;
  const focusKey = active?.dataset?.key;
  let selection = null;
  try {
    if (focusKey && typeof active.selectionStart === "number") {
      selection = [active.selectionStart, active.selectionEnd];
    }
  } catch {
    selection = null;
  }
  const scroll = body.dataset.screen === current()?.id ? body.scrollTop : 0;

  body.replaceChildren();
  foot.replaceChildren();
  $("sheet").classList.toggle("busy", state.busy);
  const entry = current();
  const screen = entry && findScreen(entry.id);
  $("back").hidden = state.stack.length < 2 || Boolean(state.done) || Boolean(state.flow?.error);
  // Like WhatsApp: the close button only shows where there is no way back.
  $("close").hidden = !$("back").hidden;

  if (state.flow?.error) {
    $("screen-title").textContent = "";
    body.append(
      h(
        "div",
        { class: "load-error" },
        h("h2", { text: `${state.flow.name} failed to load` }),
        h("p", { text: "Fix the error and save. The preview reloads by itself." }),
        h("pre", { text: state.flow.error }),
      ),
    );
  } else if (state.done) {
    $("screen-title").textContent = "";
    renderDone(body);
  } else if (screen) {
    $("screen-title").textContent = display(evalDyn(screen.title)) || screen.id;
    if (state.banner) body.append(h("div", { class: "banner", role: "alert", text: state.banner }));
    const ctx = {
      entry,
      footers: [],
      required: [],
      initValues: undefined,
      errorMessages: undefined,
    };
    body.append(...renderChildren(ctx, screen.layout?.children).flat(Infinity).filter(Boolean));
    for (const footer of ctx.footers) foot.append(...renderFooter(ctx, footer).filter(Boolean));
  } else {
    $("screen-title").textContent = "";
    if (state.banner) body.append(h("div", { class: "banner", role: "alert", text: state.banner }));
  }

  body.dataset.screen = entry?.id ?? "";
  body.scrollTop = scroll;
  if (focusKey) {
    const target = document.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
    if (target && !target.disabled) {
      target.focus({ preventScroll: true });
      if (selection) {
        try {
          target.setSelectionRange(...selection);
        } catch {
          // Inputs such as email and number do not expose a selection.
        }
      }
    }
  }
  renderMap();
  if (EMBED) reportScreen();
}

// ---------------------------------------------------------------------------------------------
// Navigation, actions and the endpoint

function push(id, data) {
  state.stack.push({ id, data: data ?? {}, form: {} });
  state.visited.add(id);
  state.banner = null;
}

function missingData(id, data) {
  const screen = findScreen(id);
  const missing = Object.keys(screen?.data ?? {}).filter((key) => !(key in (data ?? {})));
  if (missing.length) {
    addLog("warn", `${id} opened without ${missing.join(", ")}`, {
      bad: true,
      sections: [["Received data", data ?? {}]],
    });
  }
}

let snackTimer;
function snack(text) {
  const el = $("snack");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => {
    el.hidden = true;
  }, 3600);
}

function finish(params, source) {
  state.done = { params, source };
  addLog("complete", "Flow completed", { done: true, sections: [["Response params", params]] });
  render();
}

async function runAction(action) {
  if (!action || state.busy) return;
  const payload = resolveDeep(action.payload ?? {});
  const from = current()?.id;
  switch (action.name) {
    case "navigate": {
      const id = action.next?.name;
      if (!findScreen(id)) {
        state.banner = `navigate points to "${id}", which is not a screen in this Flow.`;
        break;
      }
      addLog("navigate", `${from} to ${id}`, { sections: [["Payload", payload]] });
      push(id, payload);
      missingData(id, payload);
      break;
    }
    case "complete":
      finish(payload, "complete");
      return;
    case "data_exchange":
      await exchange(payload);
      break;
    case "update_data":
      Object.assign(current().data, payload);
      addLog("update", `update_data on ${from}`, { sections: [["Payload", payload]] });
      break;
    case "open_url":
      addLog("open_url", display(action.url), {});
      snack(`Opens ${display(action.url)} in the browser`);
      break;
    default:
      state.banner = `Unknown action "${action.name}".`;
  }
  render();
}

async function call(action, screen, data) {
  state.busy = true;
  render();
  try {
    const response = await fetch("/api/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, screen, data, flowToken: state.flowToken }),
    });
    const body = await response.json();
    const where = screen ? `on ${screen}` : "";
    if (!body.ok) {
      addLog(action, where || "failed", {
        bad: true,
        sections: [
          ["Request", body.request ?? { action, screen, data }],
          ["Error", body.error],
        ],
      });
      return { error: body.error };
    }
    const reply = body.response?.screen
      ? `replied ${body.response.screen}`
      : "replied without a screen";
    addLog(action, where ? `${where}, ${reply}` : reply, {
      ms: body.ms,
      sections: [
        ["Request", body.request],
        ["Response", body.response],
      ],
    });
    return body;
  } catch (error) {
    const message = `The dev server did not answer (${error.message}). Is flowkit dev still running?`;
    addLog(action, "no answer", { bad: true, sections: [["Error", message]] });
    return { error: message };
  } finally {
    state.busy = false;
  }
}

function applyResponse(response, { replaceTop = false } = {}) {
  const screen = response?.screen;
  const data = response?.data ?? {};
  if (screen === "SUCCESS") {
    finish(data.extension_message_response?.params ?? {}, "endpoint");
    return true;
  }
  if (!screen) {
    state.banner = "The endpoint replied without a screen. Return next(), complete() or fail().";
    return false;
  }
  if (!findScreen(screen)) {
    state.banner = `The endpoint sent screen "${screen}", which is not in this Flow.`;
    return false;
  }
  const { error_message: errorMessage, ...rest } = data;
  const from = current()?.id;
  const allowed = state.flow.routes?.[from];
  if (from && screen !== from && !replaceTop && allowed && !allowed.includes(screen)) {
    addLog("warn", `routing_model has no edge ${from} to ${screen}`, {
      bad: true,
      sections: [["routing_model", { [from]: allowed }]],
    });
  }
  if (replaceTop) state.stack.pop();
  if (current()?.id === screen) {
    Object.assign(current().data, rest);
    state.banner = null;
  } else {
    push(screen, rest);
  }
  if (errorMessage) snack(display(errorMessage));
  return true;
}

async function exchange(payload) {
  const entry = current();
  if (!usingEndpoint()) {
    const targets = state.flow.routes?.[entry.id] ?? [];
    if (targets.length === 1) {
      addLog("data_exchange", `${entry.id} to ${targets[0]} (example data)`, {
        sections: [["Payload", payload]],
      });
      push(targets[0], exampleData(findScreen(targets[0])));
    } else {
      snack(
        targets.length
          ? `Your endpoint picks the next screen: ${targets.join(", ")}. Open one from the screen list.`
          : "Your endpoint picks the next screen. Open one from the screen list.",
      );
    }
    return;
  }
  const result = await call("data_exchange", entry.id, payload);
  if (result.error) state.banner = result.error;
  else applyResponse(result.response);
}

async function goBack() {
  if (state.busy || state.stack.length < 2) return;
  const entry = current();
  const screen = findScreen(entry.id);
  if (screen?.refresh_on_back && usingEndpoint()) {
    const result = await call("BACK", entry.id, undefined);
    if (result.error) {
      state.banner = result.error;
    } else {
      state.stack.pop();
      applyResponse(result.response);
    }
  } else {
    state.stack.pop();
    state.banner = null;
  }
  render();
}

async function start() {
  state.stack = [];
  state.done = null;
  state.banner = null;
  state.visited = new Set();
  const flow = flowJson();
  if (!flow || state.flow.error) {
    render();
    return;
  }
  if (usingEndpoint()) {
    const result = await call("INIT", undefined, undefined);
    if (!result.error && applyResponse(result.response)) {
      render();
      return;
    }
    const first = screens()[0];
    if (first) push(first.id, exampleData(first));
    snack("INIT failed, so the first screen shows example data. Details in Activity.");
    render();
    return;
  }
  const first = screens()[0];
  if (first) push(first.id, exampleData(first));
  render();
}

// ---------------------------------------------------------------------------------------------
// Inspector: screen map, problems and the activity log

function walkActions(node, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) walkActions(item, out);
  } else if (node && typeof node === "object") {
    if (
      typeof node.name === "string" &&
      ["data_exchange", "navigate", "complete"].includes(node.name) &&
      ("next" in node || "payload" in node || node.name !== "navigate")
    ) {
      out.push(node.name);
    }
    for (const value of Object.values(node)) walkActions(value, out);
  }
  return out;
}

function renderMap() {
  const map = $("map");
  const list = screens();
  const routes = state.flow?.routes ?? {};
  const diagnostics = state.flow?.diagnostics ?? [];
  map.replaceChildren(
    ...list.map((screen, index) => {
      const edges = routes[screen.id] ?? [];
      const actions = walkActions(screen.layout);
      const errors = diagnostics.filter((d) => d.screen === screen.id && d.severity === "error");
      const tags = [
        index === 0 ? "entry" : null,
        actions.includes("data_exchange") ? "endpoint" : null,
        screen.terminal ? "ends flow" : null,
      ].filter(Boolean);
      const isCurrent = !state.done && current()?.id === screen.id;
      return h(
        "li",
        {
          class: [isCurrent ? "current" : "", state.visited.has(screen.id) ? "visited" : ""]
            .filter(Boolean)
            .join(" "),
        },
        h("span", { class: "node-dot", "aria-hidden": "true" }),
        h(
          "button",
          {
            type: "button",
            class: "node",
            "aria-current": isCurrent ? "step" : undefined,
            onclick: () => openScreen(screen.id),
          },
          h("span", { class: "node-id", text: screen.id }),
          screen.title ? h("span", { class: "node-title", text: display(screen.title) }) : null,
          edges.length
            ? h("span", { class: "node-edges", text: `Next: ${edges.join(", ")}` })
            : null,
          tags.length || errors.length
            ? h(
                "span",
                { class: "node-tags" },
                tags.map((t) => h("span", { class: "tag", text: t })),
                errors.length
                  ? h("span", { class: "tag tag-error", text: plural(errors.length, "error") })
                  : null,
              )
            : null,
        ),
      );
    }),
  );
}

function openScreen(id) {
  const screen = findScreen(id);
  if (!screen || state.busy) return;
  state.done = null;
  if (current()?.id !== id) push(id, exampleData(screen));
  addLog("open", `${id} with example data`, {});
  render();
}

function renderProblems() {
  const diagnostics = state.flow?.diagnostics ?? [];
  const errors = diagnostics.filter((d) => d.severity === "error").length;
  $("problem-count").textContent = diagnostics.length ? String(diagnostics.length) : "";
  $("problem-count").title =
    `${plural(errors, "error")}, ${plural(diagnostics.length - errors, "other note")}`;
  const list = $("problems");
  if (!diagnostics.length) {
    list.replaceChildren(h("li", { class: "empty", text: "No problems found." }));
    return;
  }
  list.replaceChildren(
    ...diagnostics.map((d) =>
      h(
        "li",
        {},
        h(
          "button",
          {
            type: "button",
            class: "problem",
            title: d.screen ? `Open ${d.screen}` : undefined,
            onclick: () => d.screen && openScreen(d.screen),
          },
          h("span", { class: `sev sev-${d.severity}`, text: d.severity }),
          h("span", { class: "problem-msg", text: d.message }),
          h("span", { class: "problem-where", text: `${d.code}  ${d.path}` }),
          d.hint ? h("span", { class: "problem-hint", text: d.hint }) : null,
        ),
      ),
    ),
  );
}

function addLog(kind, what, { ms, bad, done, sections = [] } = {}) {
  const log = $("log");
  const entry = h(
    "li",
    {},
    h(
      "details",
      { class: ["entry", bad ? "bad" : "", done ? "done-entry" : ""].filter(Boolean).join(" ") },
      h(
        "summary",
        {},
        h("span", { class: "entry-kind", text: kind }),
        h("span", { class: "entry-what", text: what }),
        ms !== undefined ? h("span", { class: "entry-ms", text: `${ms} ms` }) : null,
      ),
      sections.length
        ? h(
            "div",
            { class: "entry-body" },
            sections.map(([title, value]) => [
              h("h3", { text: title }),
              h("pre", { text: typeof value === "string" ? value : json(value) }),
            ]),
          )
        : h(
            "div",
            { class: "entry-body" },
            h("p", { class: "empty", text: "Nothing else to show." }),
          ),
    ),
  );
  log.prepend(entry);
  while (log.children.length > 200) log.lastElementChild.remove();
}

// ---------------------------------------------------------------------------------------------
// Chrome: title bar, mode toggle, loading and live reload

function renderChrome() {
  const flow = state.flow;
  const fj = flowJson();
  $("flow-name").textContent = flow?.name ?? "flowkit";
  document.title = flow?.name ? `${flow.name}, flowkit dev` : "flowkit dev";
  $("flow-meta").textContent = fj
    ? [
        `Flow JSON ${fj.version}`,
        fj.data_api_version ? `data API ${fj.data_api_version}` : "static",
        plural(fj.screens?.length ?? 0, "screen"),
      ].join(", ")
    : "";
  const dynamic = Boolean(fj?.data_api_version);
  $("mode").hidden = !(dynamic && flow?.hasEndpoint);
  for (const button of document.querySelectorAll("#mode button")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === state.mode));
  }
  let note = "";
  if (!fj) note = "";
  else if (!dynamic) note = "Static Flow: every screen runs on the phone, no endpoint involved.";
  else if (!flow.hasEndpoint) {
    note =
      "This Flow uses a data endpoint, but the file has no `endpoint` export. Screens open with their example data.";
  } else if (state.mode === "endpoint") {
    note = "INIT, data_exchange and BACK go to the endpoint exported by your Flow file.";
  } else {
    note = "Screens open with their __example__ data. Switch to Endpoint to call your handlers.";
  }
  $("stage-note").textContent = note;
  renderProblems();
}

async function fetchFlow() {
  const response = await fetch("/api/flow", { cache: "no-store" });
  return response.json();
}

async function refresh({ initial = false } = {}) {
  let next;
  try {
    next = await fetchFlow();
  } catch {
    return;
  }
  if (!initial && state.flow && next.version === state.flow.version) return;
  const hadError = Boolean(state.flow?.error);
  state.flow = next;
  renderChrome();
  if (initial) {
    await start();
    return;
  }
  addLog("reload", next.error ? `${next.name} failed to load` : `${next.name} changed`, {
    bad: Boolean(next.error),
  });
  if (next.error) {
    render();
    return;
  }
  const intact = state.stack.length > 0 && state.stack.every((e) => findScreen(e.id));
  if (intact && !hadError) render();
  else if (intact) render();
  else await start();
}

function connect() {
  const events = new EventSource("/api/events");
  events.addEventListener("hello", () => refresh());
  events.addEventListener("reload", () => refresh());
}

$("back").addEventListener("click", goBack);
$("close").addEventListener("click", () => start());
$("restart").addEventListener("click", () => start());
$("clear-log").addEventListener("click", () => $("log").replaceChildren());
for (const button of document.querySelectorAll("#mode button")) {
  button.addEventListener("click", () => {
    if (state.mode === button.dataset.mode) return;
    state.mode = button.dataset.mode;
    renderChrome();
    start();
  });
}

// ---------------------------------------------------------------------------------------------
// Studio canvas: the Flow arrives over postMessage from the editor that embeds this page

const pointer = (...parts) =>
  parts.map((p) => `/${String(p).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

function indexPaths(flow) {
  embed.paths = new WeakMap();
  const visit = (children, base) => {
    if (!Array.isArray(children)) return;
    children.forEach((c, i) => {
      if (!c || typeof c !== "object") return;
      const path = `${base}${pointer(i)}`;
      embed.paths.set(c, path);
      visit(c.children, `${path}/children`);
      visit(c.then, `${path}/then`);
      visit(c.else, `${path}/else`);
      if (c.cases && typeof c.cases === "object") {
        for (const [key, list] of Object.entries(c.cases)) {
          visit(list, `${path}${pointer("cases", key)}`);
        }
      }
    });
  };
  (flow?.screens ?? []).forEach((screen, i) => {
    visit(screen?.layout?.children, `${pointer("screens", i)}/layout/children`);
  });
}

function toParent(message) {
  if (window.parent !== window) window.parent.postMessage(message, location.origin);
}

function reportScreen() {
  const id = state.done ? null : (current()?.id ?? null);
  if (id === embed.reported) return;
  embed.reported = id;
  toParent({ type: "screen", id });
}

/** Opens `id` with its example data, keeping what was typed when it is already on screen. */
function showScreen(id) {
  const screen = findScreen(id);
  if (!screen) return start();
  const form = current()?.id === id ? current().form : {};
  state.stack = [{ id, data: exampleData(screen), form }];
  state.visited = new Set([id]);
  state.done = null;
  state.banner = null;
  embed.reported = id;
  render();
}

function receiveFlow(message) {
  const json = message.json && typeof message.json === "object" ? message.json : null;
  state.flow = {
    name: message.name ?? "flow",
    json,
    routes: message.routes ?? {},
    diagnostics: Array.isArray(message.diagnostics) ? message.diagnostics : [],
    hasEndpoint: false,
    version: ++embed.revision,
  };
  indexPaths(json);
  embed.selected = typeof message.selected === "string" ? message.selected : null;
  const wasInteractive = embed.interactive;
  embed.interactive = Boolean(message.interactive);
  document.documentElement.classList.toggle("design", !embed.interactive);
  const wanted = typeof message.screen === "string" ? message.screen : screens()[0]?.id;

  if (!embed.interactive) {
    showScreen(wanted);
    return;
  }
  const intact = state.stack.length > 0 && state.stack.every((e) => findScreen(e.id));
  if (!wasInteractive || !intact) {
    // Try mode starts where the designer was looking, like opening a screen in flowkit dev.
    state.done = null;
    state.stack = [];
    state.visited = new Set();
    if (findScreen(wanted)) push(wanted, exampleData(findScreen(wanted)));
    embed.reported = wanted;
    render();
  } else if (wanted && wanted !== current()?.id && wanted !== embed.reported) {
    openScreen(wanted);
  } else {
    render();
  }
}

function pick(event) {
  if (!EMBED || embed.interactive) return;
  const sheet = $("sheet");
  if (!sheet.contains(event.target)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.type !== "click") return;
  const hit = event.target.closest("[data-path]");
  const index = screens().findIndex((s) => s.id === current()?.id);
  const path = hit?.dataset.path ?? (index >= 0 ? pointer("screens", index) : null);
  toParent({ type: "select", path, screen: current()?.id ?? null });
}

if (EMBED) {
  // Capture phase, so a click in design mode picks an element instead of using it.
  for (const type of ["click", "mousedown", "pointerdown", "dblclick", "change"]) {
    document.addEventListener(type, pick, true);
  }
  document.addEventListener("focusin", (event) => {
    if (!embed.interactive && $("sheet").contains(event.target)) event.target.blur();
  });
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.origin !== location.origin) return;
    const message = event.data;
    if (message?.type === "flow") receiveFlow(message);
  });
  toParent({ type: "ready" });
} else {
  await refresh({ initial: true });
  connect();
}
