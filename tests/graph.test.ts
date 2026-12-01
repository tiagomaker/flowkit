import { describe, expect, it } from "vitest";
import { DEFAULT_GRAPH_VERSION, GraphApiError, GraphClient } from "../src/graph/index.js";

interface Call {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

function mockFetch(responder: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url: new URL(String(input)),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
    };
    calls.push(call);
    const { status = 200, body } = responder(call);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { fn, calls };
}

describe("GraphClient", () => {
  it("requires an access token", () => {
    expect(() => new GraphClient({ accessToken: "" })).toThrow(/accessToken/);
  });

  it("creates a flow with JSON and bearer auth", async () => {
    const { fn, calls } = mockFetch(() => ({ body: { id: "123", success: true } }));
    const graph = new GraphClient({ accessToken: "tok", fetch: fn });
    const res = await graph.createFlow("waba", {
      name: "booking",
      categories: ["APPOINTMENT_BOOKING"],
      flowJson: { version: "7.2", screens: [] },
      endpointUri: "https://example.com/flow",
    });
    expect(res.id).toBe("123");
    const call = calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url.pathname).toBe(`/${DEFAULT_GRAPH_VERSION}/waba/flows`);
    expect(call.headers.authorization).toBe("Bearer tok");
    expect(JSON.parse(call.body as string)).toEqual({
      name: "booking",
      categories: ["APPOINTMENT_BOOKING"],
      flow_json: '{"version":"7.2","screens":[]}',
      endpoint_uri: "https://example.com/flow",
    });
  });

  it("uploads the Flow JSON as a multipart asset and returns validation errors", async () => {
    const { fn, calls } = mockFetch(() => ({
      body: {
        success: true,
        validation_errors: [{ error: "INVALID_PROPERTY", error_type: "x", message: "bad" }],
      },
    }));
    const graph = new GraphClient({ accessToken: "tok", version: "v99.0", fetch: fn });
    const res = await graph.uploadFlowJson("f1", { version: "7.2" });
    expect(res.validation_errors).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url.pathname).toBe("/v99.0/f1/assets");
    const form = call.body as FormData;
    expect(form.get("asset_type")).toBe("FLOW_JSON");
    expect(form.get("name")).toBe("flow.json");
    const file = form.get("file") as File;
    expect(JSON.parse(await file.text())).toEqual({ version: "7.2" });
  });

  it("defaults validation_errors to an empty array", async () => {
    const { fn } = mockFetch(() => ({ body: { success: true } }));
    const graph = new GraphClient({ accessToken: "tok", fetch: fn });
    expect(await graph.uploadFlowJson("f1", "{}")).toEqual({
      success: true,
      validation_errors: [],
    });
  });

  it("follows pagination when listing flows", async () => {
    const { fn, calls } = mockFetch((call) =>
      call.url.searchParams.get("after")
        ? { body: { data: [{ id: "2", name: "b" }] } }
        : {
            body: {
              data: [{ id: "1", name: "a" }],
              paging: { cursors: { after: "c1" }, next: "x" },
            },
          },
    );
    const graph = new GraphClient({ accessToken: "tok", fetch: fn });
    expect((await graph.listFlows("waba")).map((f) => f.id)).toEqual(["1", "2"]);
    expect(await graph.findFlowByName("waba", "b")).toMatchObject({ id: "2" });
    expect(calls).toHaveLength(4);
  });

  it("publishes, deprecates and deletes", async () => {
    const { fn, calls } = mockFetch(() => ({ body: { success: true } }));
    const graph = new GraphClient({ accessToken: "tok", fetch: fn });
    await graph.publishFlow("f");
    await graph.deprecateFlow("f");
    await graph.deleteFlow("f");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      `POST /${DEFAULT_GRAPH_VERSION}/f/publish`,
      `POST /${DEFAULT_GRAPH_VERSION}/f/deprecate`,
      `DELETE /${DEFAULT_GRAPH_VERSION}/f`,
    ]);
  });

  it("requests preview URLs", async () => {
    const { fn, calls } = mockFetch(() => ({
      body: { preview: { preview_url: "https://p", expires_at: "t" }, id: "f" },
    }));
    const graph = new GraphClient({ accessToken: "tok", fetch: fn });
    expect(await graph.getPreviewUrl("f", true)).toEqual({
      preview_url: "https://p",
      expires_at: "t",
    });
    expect(calls[0]!.url.searchParams.get("fields")).toBe("preview.invalidate(true)");
  });

  it("uploads and reads the business public key", async () => {
    const { fn, calls } = mockFetch((call) =>
      call.method === "POST"
        ? { body: { success: true } }
        : {
            body: {
              data: [{ business_public_key: "PEM", business_public_key_signature_status: "VALID" }],
            },
          },
    );
    const graph = new GraphClient({ accessToken: "tok", fetch: fn });
    await graph.setBusinessPublicKey("pn", "PEM");
    expect((calls[0]!.body as FormData).get("business_public_key")).toBe("PEM");
    expect(calls[0]!.url.pathname).toBe(
      `/${DEFAULT_GRAPH_VERSION}/pn/whatsapp_business_encryption`,
    );
    expect(await graph.getBusinessPublicKey("pn")).toMatchObject({
      business_public_key_signature_status: "VALID",
    });
  });

  it("sends a draft flow message with a navigate payload", async () => {
    const { fn, calls } = mockFetch(() => ({ body: { messages: [{ id: "wamid" }] } }));
    const graph = new GraphClient({ accessToken: "tok", fetch: fn });
    await graph.sendFlow({
      phoneNumberId: "pn",
      to: "5511999999999",
      flowId: "f",
      cta: "Book",
      body: "Book a visit",
      mode: "draft",
      flowToken: "tkn",
      action: { type: "navigate", screen: "WELCOME", data: { a: 1 } },
    });
    const sent = JSON.parse(calls[0]!.body as string);
    expect(sent.interactive.action.parameters).toEqual({
      flow_message_version: "3",
      flow_cta: "Book",
      flow_action: "navigate",
      flow_id: "f",
      flow_token: "tkn",
      mode: "draft",
      flow_action_payload: { screen: "WELCOME", data: { a: 1 } },
    });
  });

  it("surfaces Graph API errors with Meta's diagnostic fields", async () => {
    const { fn } = mockFetch(() => ({
      status: 400,
      body: {
        error: {
          message: "Invalid parameter",
          type: "OAuthException",
          code: 100,
          error_subcode: 4233020,
          error_user_title: "Flow name not unique",
          error_user_msg: "Pick another name",
          fbtrace_id: "trace",
        },
      },
    }));
    const graph = new GraphClient({ accessToken: "tok", fetch: fn });
    const err = await graph.createFlow("w", { name: "x", categories: ["OTHER"] }).catch((e) => e);
    expect(err).toBeInstanceOf(GraphApiError);
    expect(err).toMatchObject({ status: 400, code: 100, subcode: 4233020, fbtraceId: "trace" });
    expect(err.message).toContain("Pick another name");
  });

  it("handles non-JSON error bodies", async () => {
    const { fn } = mockFetch(() => ({ status: 502, body: "Bad Gateway" }));
    const graph = new GraphClient({ accessToken: "tok", fetch: fn });
    await expect(graph.getFlow("f")).rejects.toMatchObject({ status: 502, message: "Bad Gateway" });
  });
});
