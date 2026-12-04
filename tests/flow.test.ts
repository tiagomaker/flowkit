import { describe, expect, it } from "vitest";
import {
  $data,
  $form,
  $screen,
  action,
  compareVersions,
  DEFAULT_DATA_API_VERSION,
  DEFAULT_VERSION,
  defineFlow,
  expr,
  inferRoutingModel,
  inferSchema,
  isDefinedFlow,
  isRef,
  KNOWN_VERSIONS,
  refPath,
  routingGraph,
  screen,
  ui,
  validateFlow,
} from "../src/index.js";

describe("refs", () => {
  it("render as Flow JSON dynamic values", () => {
    expect(String($data.user.name)).toBe("${data.user.name}");
    expect(`${$form.email}`).toBe("${form.email}");
    expect(String($screen("WELCOME").form.name)).toBe("${screen.WELCOME.form.name}");
    expect(JSON.stringify({ a: $data.x })).toBe('{"a":"${data.x}"}');
  });

  it("work inside template literals for conditions", () => {
    expect(`${$form.age} > 17 && ${$data.ok}`).toBe("${form.age} > 17 && ${data.ok}");
  });

  it("are recognisable and expose their path", () => {
    expect(isRef($data.a)).toBe(true);
    expect(isRef("${data.a}")).toBe(false);
    expect(isRef(null)).toBe(false);
    expect(refPath($form.a.b)).toBe("form.a.b");
  });

  it("are not mistaken for promises", () => {
    expect(($data as unknown as { then?: unknown }).then).toBeUndefined();
  });
});

describe("expr", () => {
  it("quotes static text and keeps refs dynamic", () => {
    expect(expr`Total: ${$data.total} USD`).toBe("`'Total: ' ${data.total} ' USD'`");
  });

  it("escapes quotes and backslashes", () => {
    expect(expr`It's ${$data.a}`).toBe("`'It\\'s ' ${data.a}`");
    expect(expr`a\\b`).toBe("`'a\\\\b'`");
  });

  it("inlines numbers and booleans", () => {
    expect(expr`${$data.n} * ${2} ${true}`).toBe("`${data.n} ' * ' 2 ' ' true`");
  });
});

describe("ui", () => {
  it("converts camelCase props to kebab-case and drops undefined", () => {
    expect(
      ui.textInput("email", {
        label: "Email",
        inputType: "email",
        helperText: "We never share it",
        required: undefined,
      }),
    ).toEqual({
      type: "TextInput",
      name: "email",
      label: "Email",
      "input-type": "email",
      "helper-text": "We never share it",
    });
  });

  it("resolves refs in props", () => {
    expect(ui.body($data.greeting)).toEqual({ type: "TextBody", text: "${data.greeting}" });
  });

  it("keeps user keys in payloads and init values verbatim", () => {
    const f = ui.footer("Send", action.complete({ firstName: $form.firstName }));
    expect(f).toEqual({
      type: "Footer",
      label: "Send",
      "on-click-action": { name: "complete", payload: { firstName: "${form.firstName}" } },
    });
    const form = ui.form("f", [], { initValues: { firstName: "Ana" } });
    expect(form).toMatchObject({ "init-values": { firstName: "Ana" } });
  });

  it("resolves a ref given as a Form's init values or error messages", () => {
    const form = ui.form("f", [], { initValues: $data.init, errorMessages: $data.errors });
    expect(form).toEqual({
      type: "Form",
      name: "f",
      children: [],
      "init-values": "${data.init}",
      "error-messages": "${data.errors}",
    });
  });

  it("builds If and Switch", () => {
    const shown = [ui.body("Adult")];
    expect(ui.if(`${$form.age} > 17`, shown)).toEqual({
      type: "If",
      condition: "${form.age} > 17",
      then: [{ type: "TextBody", text: "Adult" }],
    });
    expect(ui.switch($data.kind, { a: [ui.body("A")] })).toEqual({
      type: "Switch",
      value: "${data.kind}",
      cases: { a: [{ type: "TextBody", text: "A" }] },
    });
  });
});

describe("actions", () => {
  it("build every action shape", () => {
    expect(action.navigate("NEXT", { a: 1 })).toEqual({
      name: "navigate",
      next: { type: "screen", name: "NEXT" },
      payload: { a: 1 },
    });
    expect(action.complete()).toEqual({ name: "complete", payload: {} });
    expect(action.dataExchange({ x: $form.x })).toEqual({
      name: "data_exchange",
      payload: { x: "${form.x}" },
    });
    expect(action.updateData({ shown: true })).toMatchObject({ name: "update_data" });
    expect(action.openUrl("https://example.com")).toEqual({
      name: "open_url",
      url: "https://example.com",
    });
  });

  it("navigate accepts a screen object", () => {
    const target = screen("TARGET", {
      terminal: true,
      children: [ui.footer("Done", action.complete())],
    });
    expect(action.navigate(target).next).toEqual({ type: "screen", name: "TARGET" });
  });
});

describe("screen data inference", () => {
  it("infers schemas from examples", () => {
    expect(inferSchema("a")).toEqual({ type: "string" });
    expect(inferSchema([{ id: "1", n: 2 }])).toEqual({
      type: "array",
      items: { type: "object", properties: { id: { type: "string" }, n: { type: "number" } } },
    });
  });

  it("refuses ambiguous examples with a clear message", () => {
    expect(() => inferSchema([], "data.items")).toThrow(/empty array/);
    expect(() => inferSchema(null)).toThrow(/null/);
  });

  it("adds __example__ and keeps raw schemas as given", () => {
    const s = screen("S", {
      data: {
        name: "Ana",
        tags: { type: "array", items: { type: "string" }, __example__: [] },
      },
      children: [],
    });
    expect(s.data).toEqual({
      name: { type: "string", __example__: "Ana" },
      tags: { type: "array", items: { type: "string" }, __example__: [] },
    });
  });
});

function bookingFlow() {
  const details = screen("DETAILS", {
    title: "Your details",
    children: [
      ui.textInput("name", { label: "Name", required: true }),
      ui.footer("Continue", action.dataExchange({ name: $form.name })),
    ],
  });
  const slot = screen("SLOT", {
    title: "Pick a time",
    data: { slots: [{ id: "9", title: "9:00" }] },
    children: [
      ui.radioButtons("slot", { label: "Time", dataSource: $data.slots, required: true }),
      ui.footer("Confirm", action.dataExchange({ slot: $form.slot })),
    ],
  });
  const done = screen("DONE", {
    title: "Booked",
    terminal: true,
    data: { summary: "Tue 9:00" },
    children: [ui.body($data.summary), ui.footer("Close", action.complete())],
  });
  return defineFlow({ name: "booking", screens: [details, slot, done] });
}

describe("defineFlow", () => {
  it("produces valid Flow JSON for a simple flow without an endpoint", () => {
    const flow = defineFlow({
      screens: [
        screen("HELLO", {
          title: "Hello",
          terminal: true,
          children: [ui.heading("Hi!"), ui.footer("Done", action.complete())],
        }),
      ],
    });
    expect(flow.json).toEqual({
      version: DEFAULT_VERSION,
      screens: [
        {
          id: "HELLO",
          title: "Hello",
          terminal: true,
          layout: {
            type: "SingleColumnLayout",
            children: [
              { type: "TextHeading", text: "Hi!" },
              {
                type: "Footer",
                label: "Done",
                "on-click-action": { name: "complete", payload: {} },
              },
            ],
          },
        },
      ],
    });
    expect(flow.json).not.toHaveProperty("data_api_version");
    expect(isDefinedFlow(flow)).toBe(true);
    expect(validateFlow(flow).diagnostics).toEqual([]);
  });

  it("infers data_api_version and the routing model for endpoint flows", () => {
    const flow = bookingFlow();
    expect(flow.name).toBe("booking");
    expect(flow.json.data_api_version).toBe(DEFAULT_DATA_API_VERSION);
    expect(flow.json.routing_model).toEqual({ DETAILS: ["SLOT"], SLOT: ["DONE"], DONE: [] });
    expect(validateFlow(flow).diagnostics).toEqual([]);
  });

  it("uses routes hints instead of the next screen", () => {
    const a = screen("A", {
      routes: ["C"],
      children: [ui.footer("Go", action.dataExchange())],
    });
    const b = screen("B", { terminal: true, children: [ui.footer("x", action.complete())] });
    const c = screen("C", {
      routes: ["B"],
      children: [ui.footer("Go", action.dataExchange())],
    });
    expect(defineFlow({ screens: [a, b, c] }).json.routing_model).toEqual({
      A: ["C"],
      B: [],
      C: ["B"],
    });
  });

  it("lets you override or drop the routing model", () => {
    const screens = bookingFlow().json.screens;
    expect(defineFlow({ screens, routingModel: false }).json).not.toHaveProperty("routing_model");
    const custom = { DETAILS: ["SLOT"], SLOT: ["DONE"] };
    expect(defineFlow({ screens, routingModel: custom }).json.routing_model).toBe(custom);
  });

  it("serialises to plain JSON", () => {
    const flow = bookingFlow();
    expect(JSON.parse(JSON.stringify(flow.json))).toEqual(flow.json);
  });
});

describe("routing helpers", () => {
  it("infers edges from navigate actions", () => {
    const a = screen("A", { children: [ui.footer("Go", action.navigate("B"))] });
    const b = screen("B", { terminal: true, children: [ui.footer("x", action.complete())] });
    expect(inferRoutingModel([a, b])).toEqual({ A: ["B"], B: [] });
    expect(routingGraph({ version: "7.3", screens: [a, b] })).toEqual({ A: ["B"], B: [] });
  });
});

describe("versions", () => {
  it("orders versions numerically", () => {
    expect(compareVersions("7.10", "7.3")).toBeGreaterThan(0);
    expect(compareVersions("6.0", "6.0")).toBe(0);
    expect(compareVersions("5.1", "6.0")).toBeLessThan(0);
  });

  it("defaults to the newest known version", () => {
    const sorted = [...KNOWN_VERSIONS].sort(compareVersions);
    expect(DEFAULT_VERSION).toBe(sorted.at(-1));
  });
});
