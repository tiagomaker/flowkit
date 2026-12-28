import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertValidFlow,
  type Diagnostic,
  FlowValidationError,
  formatDiagnostics,
  sortDiagnostics,
  validateFlow,
} from "../src/index.js";

const dir = join(import.meta.dirname, "fixtures");
const load = (file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"));

// biome-ignore lint/suspicious/noExplicitAny: tests poke at raw, possibly malformed Flow JSON.
type Json = any;

/** A deep copy of `minimal.json`, changed by `fn`. */
function minimal(fn: (flow: Json) => void = () => {}): Json {
  const flow = structuredClone(load("minimal.json"));
  fn(flow);
  return flow;
}

const footer = (action: Json) => ({ type: "Footer", label: "Next", "on-click-action": action });

/** Two screens: FIRST navigates to LAST, which completes. */
function twoScreens(fn: (flow: Json) => void = () => {}): Json {
  const flow: Json = {
    version: "7.3",
    screens: [
      {
        id: "FIRST",
        title: "First",
        layout: {
          type: "SingleColumnLayout",
          children: [
            {
              type: "Form",
              name: "form",
              children: [
                { type: "TextInput", name: "email", label: "Email", "input-type": "email" },
                footer({
                  name: "navigate",
                  next: { type: "screen", name: "LAST" },
                  payload: { email: "${form.email}" },
                }),
              ],
            },
          ],
        },
      },
      {
        id: "LAST",
        title: "Last",
        terminal: true,
        data: { email: { type: "string", __example__: "ana@example.com" } },
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextBody", text: "${data.email}" },
            footer({ name: "complete", payload: { email: "${data.email}" } }),
          ],
        },
      },
    ],
  };
  fn(flow);
  return flow;
}

const codes = (input: unknown, severity: Diagnostic["severity"] = "error") =>
  validateFlow(input)
    .diagnostics.filter((d) => d.severity === severity)
    .map((d) => d.code);

function expectError(input: unknown, code: string): Diagnostic {
  const result = validateFlow(input);
  const found = result.diagnostics.find((d) => d.code === code && d.severity === "error");
  if (!found) {
    const seen = result.diagnostics.map((d) => `${d.severity} ${d.code}`).join(", ") || "nothing";
    throw new Error(`expected an error ${code}, got: ${seen}`);
  }
  expect(result.valid).toBe(false);
  return found;
}

describe("validateFlow on Meta's published examples", () => {
  const fixtures = readdirSync(dir).filter((f) => f.endsWith(".json"));

  it("has fixtures to check", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(10);
  });

  it.each(fixtures)("%s has no errors or warnings", (file) => {
    const result = validateFlow(load(file));
    expect(result.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it("accepts the base flows used by the negative tests", () => {
    expect(validateFlow(minimal()).diagnostics).toEqual([]);
    expect(validateFlow(twoScreens()).diagnostics).toEqual([]);
  });
});

describe("structure", () => {
  it("rejects non-objects without throwing", () => {
    for (const input of [null, 42, "flow", [], undefined]) {
      expect(codes(input)).toEqual(["INVALID_FLOW_JSON"]);
    }
  });

  it("requires version and screens", () => {
    expectError({ screens: minimal().screens }, "MISSING_REQUIRED_PROPERTY");
    expectError({ version: "7.3" }, "MISSING_REQUIRED_PROPERTY");
  });

  it("flags duplicate screen ids", () => {
    const flow = twoScreens((f) => {
      f.screens[1].id = "FIRST";
    });
    expectError(flow, "DUPLICATE_SCREEN_IDS");
  });

  it("flags reserved screen ids", () => {
    const d = expectError(
      minimal((f) => {
        f.screens[0].id = "SUCCESS";
      }),
      "SCREEN_ID_IS_RESERVED_KEYWORD",
    );
    expect(d.path).toBe("/screens/0/id");
  });

  it("requires a Footer on terminal screens", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children.pop();
    });
    expectError(flow, "MISSING_FOOTER_ON_TERMINAL_SCREEN");
  });

  it("rejects screen data without an example", () => {
    const flow = minimal((f) => {
      delete f.screens[0].data.hello_world_text.__example__;
    });
    expectError(flow, "INVALID_SCREEN_DATA");
  });

  it("requires a routing model when the Flow uses an endpoint", () => {
    expectError(
      minimal((f) => {
        f.data_api_version = "3.0";
      }),
      "MISSING_REQUIRED_PROPERTY",
    );
  });

  it("rejects a Flow larger than 10 MB", () => {
    const flow = minimal((f) => {
      f.screens[0].data.hello_world_text.__example__ = "x".repeat(10 * 1024 * 1024);
    });
    expectError(flow, "FLOW_JSON_TOO_LARGE");
  });
});

describe("components", () => {
  it("rejects unknown components and suggests the closest one", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children[0].type = "TextHeader";
    });
    const d = expectError(flow, "UNKNOWN_COMPONENT");
    expect(d.hint).toContain("TextHeading");
    expect(d.screen).toBe("MY_FIRST_SCREEN");
  });

  it.each(["constructor", "toString", "__proto__"])(
    "rejects an inherited name %s as an unknown component",
    (type) => {
      const flow = minimal((f) => {
        f.screens[0].layout.children[0].type = type;
        f.screens[0].layout.children[0]["on-click-action"] = { name: "complete" };
      });
      expectError(flow, "UNKNOWN_COMPONENT");
    },
  );

  it("warns about unknown properties", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children[0].colour = "red";
    });
    expect(codes(flow, "warning")).toContain("UNKNOWN_PROPERTY");
    expect(validateFlow(flow).valid).toBe(true);
  });

  it("requires required properties", () => {
    const flow = minimal((f) => {
      delete f.screens[0].layout.children[1].label;
    });
    expectError(flow, "MISSING_REQUIRED_PROPERTY");
  });

  it("gates components by Flow JSON version", () => {
    const flow = minimal((f) => {
      f.version = "5.0";
      f.screens[0].layout.children.unshift({ type: "RichText", text: "**hi**" });
    });
    expectError(flow, "UNSUPPORTED_COMPONENT");
    // ...and the same Flow is fine on a version that has it.
    expect(
      codes(
        minimal((f) => f.screens[0].layout.children.unshift({ type: "RichText", text: "**hi**" })),
      ),
    ).toEqual([]);
  });

  it("accepts an array of lines as markdown text", () => {
    const withText = (type: string, text: unknown, markdown?: boolean) =>
      minimal((f) =>
        f.screens[0].layout.children.unshift({
          type,
          text,
          ...(markdown !== undefined && { markdown }),
        }),
      );
    for (const type of ["TextBody", "TextCaption"]) {
      expect(codes(withText(type, ["This is **important**", "- so is this"], true))).toEqual([]);
      // Plain text is still a single string, and every line has to be one too.
      expectError(withText(type, ["Not markdown"]), "INVALID_PROPERTY_TYPE");
      expectError(withText(type, ["Not markdown"], false), "INVALID_PROPERTY_TYPE");
      expectError(withText(type, ["One", 2], true), "INVALID_PROPERTY_TYPE");
    }
    expectError(
      withText("TextCaption", ["a".repeat(205), "b".repeat(205)], true),
      "MAX_LENGTH_EXCEEDED",
    );
  });

  it("accepts a value per date on a range CalendarPicker", () => {
    const picker = {
      type: "CalendarPicker",
      name: "dates",
      mode: "range",
      label: { "start-date": "Check-in", "end-date": "Check-out" },
      "helper-text": { "start-date": "From 3 pm", "end-date": "Until 11 am" },
      required: { "start-date": true, "end-date": false },
    };
    const withPicker = (changes: Json) =>
      minimal((f) => f.screens[0].layout.children.splice(1, 0, { ...picker, ...changes }));
    expect(codes(withPicker({}))).toEqual([]);

    // The object form belongs to range mode, and holds booleans.
    const single = expectError(
      withPicker({ mode: "single", label: "Date", "helper-text": "Any day" }),
      "INVALID_PROPERTY_TYPE",
    );
    expect(single.path).toMatch(/\/required$/);
    const member = expectError(
      withPicker({ required: { "start-date": "yes" } }),
      "INVALID_PROPERTY_TYPE",
    );
    expect(member.path).toMatch(/\/required\/start-date$/);
    expectError(withPicker({ required: "yes" }), "INVALID_PROPERTY_TYPE");

    // A misspelt date would leave it optional without a word.
    const misspelt = validateFlow(withPicker({ required: { "start-date": true, end_date: true } }));
    expect(
      misspelt.diagnostics.map((d) => [d.severity, d.code, d.path.split("/").pop(), d.hint]),
    ).toEqual([["warning", "UNKNOWN_PROPERTY", "end_date", "Did you mean `end-date`?"]]);
  });

  it("lets you check against another version with the version option", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children.unshift({ type: "RichText", text: "**hi**" });
    });
    const result = validateFlow(flow, { version: "5.0" });
    expect(result.diagnostics.map((d) => d.code)).toContain("UNSUPPORTED_COMPONENT");
  });

  it("enforces text length limits", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children[0].text = "x".repeat(200);
    });
    expectError(flow, "MAX_LENGTH_EXCEEDED");
  });

  it("rejects duplicate input names on a screen", () => {
    const flow = twoScreens((f) => {
      const children = f.screens[0].layout.children[0].children;
      children.unshift({ type: "TextInput", name: "email", label: "Again" });
    });
    expectError(flow, "DUPLICATE_FORM_COMPONENT_NAMES");
  });

  it("rejects duplicate option ids", () => {
    const flow = twoScreens((f) => {
      f.screens[0].layout.children[0].children.unshift({
        type: "RadioButtonsGroup",
        name: "plan",
        label: "Plan",
        "data-source": [
          { id: "a", title: "A" },
          { id: "a", title: "B" },
        ],
      });
    });
    expectError(flow, "DUPLICATE_ITEM_IDS");
  });

  it("rejects nested forms", () => {
    const flow = twoScreens((f) => {
      f.screens[0].layout.children[0].children.unshift({
        type: "Form",
        name: "inner",
        children: [],
      });
    });
    expectError(flow, "INVALID_FORM_NESTING");
  });

  it("checks If branches for a footer on both sides", () => {
    const flow = minimal((f) => {
      const footerNode = f.screens[0].layout.children.pop();
      f.screens[0].layout.children.push({
        type: "If",
        condition: "${data.hello_world_text} == 'a'",
        then: [footerNode],
        else: [{ type: "TextBody", text: "no footer here" }],
      });
    });
    expectError(flow, "MISSING_FOOTER_IN_IF_ELSE_BRANCHES");
  });

  it("validates DatePicker dates", () => {
    const flow = twoScreens((f) => {
      f.screens[0].layout.children[0].children.unshift({
        type: "DatePicker",
        name: "day",
        label: "Day",
        "min-date": "31/12/2024",
      });
    });
    expectError(flow, "INVALID_DATE_FORMAT");
  });

  it("rejects an invalid enum value", () => {
    const flow = twoScreens((f) => {
      f.screens[0].layout.children[0].children[0]["input-type"] = "telephone";
    });
    const d = expectError(flow, "INVALID_PROPERTY_VALUE");
    expect(d.path).toBe("/screens/0/layout/children/0/children/0/input-type");
  });
});

describe("actions", () => {
  it("only allows complete on terminal screens", () => {
    const flow = twoScreens((f) => {
      f.screens[0].layout.children[0].children[1]["on-click-action"] = {
        name: "complete",
        payload: {},
      };
    });
    expectError(flow, "INVALID_COMPLETE_ACTION");
  });

  it("rejects navigate to an unknown screen with a suggestion", () => {
    const flow = twoScreens((f) => {
      f.screens[0].layout.children[0].children[1]["on-click-action"].next.name = "LASTT";
    });
    const d = expectError(flow, "INVALID_NAVIGATE_ACTION_NEXT_SCREEN_NAME");
    expect(d.hint).toContain("LAST");
  });

  it("requires an endpoint for data_exchange", () => {
    const flow = twoScreens((f) => {
      f.screens[0].layout.children[0].children[1]["on-click-action"] = {
        name: "data_exchange",
        payload: {},
      };
    });
    expectError(flow, "MISSING_ENDPOINT");
  });

  it("rejects unknown action names", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children[1]["on-click-action"].name = "submit";
    });
    expectError(flow, "INVALID_ACTION");
  });
});

describe("bindings", () => {
  it("rejects references to undeclared screen data", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children[0].text = "${data.hello_world}";
    });
    const d = expectError(flow, "INVALID_DATA_REFERENCE");
    expect(d.hint).toContain("hello_world_text");
  });

  it("rejects references to inputs that do not exist", () => {
    const flow = twoScreens((f) => {
      f.screens[0].layout.children[0].children[1]["on-click-action"].payload.email = "${form.mail}";
    });
    expectError(flow, "INVALID_FORM_REFERENCE");
  });

  it("rejects text mixed with a reference before Flow JSON 6.0", () => {
    const flow = minimal((f) => {
      f.version = "5.1";
      f.screens[0].layout.children[0].text = "Hi ${data.hello_world_text}";
    });
    expect(
      codes(flow).some((c) => c === "INVALID_DYNAMIC_VALUE" || c === "UNSUPPORTED_EXPRESSION"),
    ).toBe(true);
  });

  it("accepts nested expressions from 6.0", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children[0].text = "`'Hi ' ${data.hello_world_text}`";
    });
    expect(codes(flow)).toEqual([]);
  });
});

describe("routing", () => {
  it("detects multiple entry screens", () => {
    const flow = twoScreens((f) => {
      f.screens.push({
        ...structuredClone(f.screens[1]),
        id: "ORPHAN",
      });
    });
    expectError(flow, "INVALID_ROUTING_MODEL");
  });

  it("detects loops in the routing model", () => {
    const flow = twoScreens((f) => {
      f.data_api_version = "3.0";
      f.routing_model = { FIRST: ["LAST"], LAST: ["FIRST"] };
    });
    expect(validateFlow(flow).diagnostics.some((d) => /Loop detected/.test(d.message))).toBe(true);
  });

  it("requires a route for every navigate", () => {
    const flow = twoScreens((f) => {
      f.data_api_version = "3.0";
      f.routing_model = { FIRST: [] };
    });
    const d = expectError(flow, "INVALID_ROUTING_MODEL");
    expect(d.message).toContain('navigates to "LAST"');
  });

  it("accepts a routing model that leaves out leaf screens", () => {
    const flow = twoScreens((f) => {
      f.data_api_version = "3.0";
      f.routing_model = { FIRST: ["LAST"] };
    });
    expect(codes(flow)).toEqual([]);
  });

  it("reports dead-end screens as info only", () => {
    const flow = twoScreens((f) => {
      f.data_api_version = "3.0";
      f.routing_model = { FIRST: ["LAST", "DETOUR"] };
      f.screens.splice(1, 0, {
        id: "DETOUR",
        title: "Detour",
        layout: { type: "SingleColumnLayout", children: [{ type: "TextBody", text: "Terms" }] },
      });
    });
    const result = validateFlow(flow);
    expect(result.valid).toBe(true);
    expect(result.diagnostics.map((d) => `${d.severity} ${d.code}`)).toEqual([
      "info DEAD_END_SCREEN",
    ]);
    expect(validateFlow(flow, { minSeverity: "warning" }).diagnostics).toEqual([]);
  });
});

describe("assertValidFlow", () => {
  it("returns the result for a valid Flow", () => {
    expect(assertValidFlow(minimal()).valid).toBe(true);
  });

  it("throws a FlowValidationError carrying the result", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children[0].type = "Nope";
    });
    expect(() => assertValidFlow(flow)).toThrow(FlowValidationError);
    try {
      assertValidFlow(flow);
    } catch (error) {
      expect(error).toBeInstanceOf(FlowValidationError);
      const e = error as FlowValidationError;
      expect(e.result.errors).toBeGreaterThan(0);
      expect(e.message).toMatch(/UNKNOWN_COMPONENT at \/screens\/0\/layout\/children\/0\/type/);
    }
  });
});

describe("formatDiagnostics", () => {
  it("prints a clean summary for a valid Flow", () => {
    expect(formatDiagnostics(validateFlow(minimal()), { color: false })).toBe("✓ Flow is valid");
  });

  it("groups by screen and shows path, code and hint", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children[0].type = "TextHeader";
      f.screens[0].layout.children[0].colour = "red";
    });
    const text = formatDiagnostics(validateFlow(flow), { color: false, file: "flow.json" });
    expect(text).toContain("screen MY_FIRST_SCREEN");
    expect(text).toContain("UNKNOWN_COMPONENT");
    expect(text).toContain("at flow.json#/screens/0/layout/children/0/type");
    expect(text).toContain("→");
    expect(text).toMatch(/✗ \d+ errors?, \d+ warnings?$/);
    expect(text).not.toContain("\x1b[");
  });

  it("colours output when asked", () => {
    const flow = minimal((f) => {
      f.screens[0].layout.children[0].type = "Nope";
    });
    expect(formatDiagnostics(validateFlow(flow), { color: true })).toContain("\x1b[31m");
  });

  it("sorts flow-level findings first, then errors before warnings", () => {
    const sorted = sortDiagnostics([
      { code: "B", severity: "warning", message: "", path: "/screens/0", screen: "A" },
      { code: "C", severity: "error", message: "", path: "/screens/0", screen: "A" },
      { code: "A", severity: "error", message: "", path: "" },
    ]);
    expect(sorted.map((d) => d.code)).toEqual(["A", "C", "B"]);
  });
});
