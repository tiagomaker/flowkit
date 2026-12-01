import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  complete,
  createClientCipher,
  createFlowEndpoint,
  createFlowTestClient,
  decryptRequest,
  encryptResponse,
  fail,
  flipIv,
  generateKeyPair,
  InvalidFlowTokenError,
  loadPrivateKey,
  next,
  publicKeyFromPrivate,
  signFlowToken,
  signPayload,
  verifyFlowTokenSignature,
  verifySignature,
} from "../src/endpoint/index.js";

const PASSPHRASE = "correct horse battery staple";
let keys: { publicKey: string; privateKey: string };

beforeAll(() => {
  keys = generateKeyPair(PASSPHRASE);
});

function bookingEndpoint(extra: Partial<Parameters<typeof createFlowEndpoint>[0]> = {}) {
  return createFlowEndpoint({
    privateKey: keys.privateKey,
    passphrase: PASSPHRASE,
    init: () => next("PICK_DATE", { dates: [{ id: "2026-12-02", title: "Wed, Dec 2" }] }),
    screens: {
      PICK_DATE: ({ data }) =>
        data.date ? next("CONFIRM", { date: data.date }) : fail("Please pick a date"),
      CONFIRM: ({ data }) => complete({ booking_id: `B-${data.date}` }),
    },
    ...extra,
  });
}

describe("crypto", () => {
  it("round-trips a request and a response", () => {
    const client = createClientCipher(keys.publicKey);
    const payload = { version: "3.0", action: "INIT", flow_token: "t" };
    const { body, aesKey, iv } = client.encrypt(payload);

    const key = loadPrivateKey(keys.privateKey, PASSPHRASE);
    const decrypted = decryptRequest(body, key);
    expect(decrypted.payload).toEqual(payload);
    expect(decrypted.aesKey.equals(aesKey)).toBe(true);

    const encrypted = encryptResponse({ screen: "A", data: {} }, decrypted.aesKey, decrypted.iv);
    expect(client.decrypt(encrypted, aesKey, iv)).toEqual({ screen: "A", data: {} });
  });

  it("flips every bit of the IV", () => {
    expect([...flipIv(Buffer.from([0x00, 0xff, 0x0f, 0xa5]))]).toEqual([0xff, 0x00, 0xf0, 0x5a]);
  });

  it("rejects tampered ciphertext with a DecryptionError (421)", () => {
    const { body } = createClientCipher(keys.publicKey).encrypt({ a: 1 });
    const data = Buffer.from(body.encrypted_flow_data, "base64");
    data[0] = data[0]! ^ 1;
    const key = loadPrivateKey(keys.privateKey, PASSPHRASE);
    expect(() =>
      decryptRequest({ ...body, encrypted_flow_data: data.toString("base64") }, key),
    ).toThrow(expect.objectContaining({ status: 421 }));
  });

  it("rejects a request encrypted for another key (421)", () => {
    const other = generateKeyPair();
    const { body } = createClientCipher(other.publicKey).encrypt({ a: 1 });
    const key = loadPrivateKey(keys.privateKey, PASSPHRASE);
    expect(() => decryptRequest(body, key)).toThrow(expect.objectContaining({ status: 421 }));
  });

  it("rejects malformed bodies (421)", () => {
    const key = loadPrivateKey(keys.privateKey, PASSPHRASE);
    expect(() => decryptRequest({ foo: 1 }, key)).toThrow(expect.objectContaining({ status: 421 }));
  });

  it("accepts PEMs stored with escaped newlines", () => {
    const escaped = keys.privateKey.replace(/\n/g, "\\n");
    const key = loadPrivateKey(escaped, PASSPHRASE);
    expect(publicKeyFromPrivate(key)).toBe(keys.publicKey);
  });

  it("explains a wrong passphrase", () => {
    expect(() => loadPrivateKey(keys.privateKey, "nope")).toThrow(/passphrase/);
  });

  it("verifies signatures in constant time", () => {
    const sig = signPayload("hello", "secret");
    expect(() => verifySignature("hello", sig, "secret")).not.toThrow();
    expect(() => verifySignature("hello!", sig, "secret")).toThrow(
      expect.objectContaining({ status: 432 }),
    );
    expect(() => verifySignature("hello", undefined, "secret")).toThrow(
      expect.objectContaining({ status: 432 }),
    );
    expect(() => verifySignature("hello", "sha256=zz", "secret")).toThrow(
      expect.objectContaining({ status: 432 }),
    );
  });

  it("accepts any of several app secrets during rotation", () => {
    const sig = signPayload("hello", "new");
    expect(() => verifySignature("hello", sig, ["old", "new"])).not.toThrow();
    expect(() => verifySignature("hello", sig, ["old"])).toThrow(
      expect.objectContaining({ status: 432 }),
    );
    expect(() => verifySignature("hello", sig, [])).toThrow(/appSecret/);
  });

  it("verifies flow_token_signature JWTs", () => {
    const jwt = signFlowToken("tok-1", "secret", { iat: 1 });
    expect(verifyFlowTokenSignature(jwt, "secret", "tok-1")).toMatchObject({ flow_token: "tok-1" });
    expect(verifyFlowTokenSignature(jwt, ["rotated", "secret"])).toMatchObject({ iat: 1 });
    const rejects = (fn: () => unknown, message: RegExp) =>
      expect(fn).toThrow(
        expect.objectContaining({ status: 427, message: expect.stringMatching(message) }),
      );
    rejects(() => verifyFlowTokenSignature(jwt, "other", "tok-1"), /verification failed/);
    rejects(() => verifyFlowTokenSignature(jwt, "secret", "tok-2"), /another flow_token/);
    rejects(() => verifyFlowTokenSignature("a.b", "secret"), /not a JWT/);
    rejects(() => verifyFlowTokenSignature("!!.!!.!!", "secret"), /not a valid JWT/);
    const expired = signFlowToken("tok-1", "secret", { exp: 1 });
    rejects(() => verifyFlowTokenSignature(expired, "secret"), /expired/);
    const [, p, s] = jwt.split(".");
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${p}.${s}`;
    rejects(() => verifyFlowTokenSignature(none, "secret"), /algorithm/);
  });
});

describe("createFlowEndpoint", () => {
  it("answers health checks", async () => {
    const client = createFlowTestClient({ endpoint: bookingEndpoint(), publicKey: keys.publicKey });
    const res = await client.ping();
    expect(res).toMatchObject({ status: 200, body: { data: { status: "active" } } });
  });

  it("routes INIT, data_exchange and completion", async () => {
    const client = createFlowTestClient({ endpoint: bookingEndpoint(), publicKey: keys.publicKey });
    expect((await client.init()).body).toEqual({
      screen: "PICK_DATE",
      data: { dates: [{ id: "2026-12-02", title: "Wed, Dec 2" }] },
    });
    expect((await client.exchange("PICK_DATE", { date: "2026-12-02" })).body).toEqual({
      screen: "CONFIRM",
      data: { date: "2026-12-02" },
    });
    expect((await client.exchange("CONFIRM", { date: "2026-12-02" })).body).toEqual({
      screen: "SUCCESS",
      data: {
        extension_message_response: {
          params: { flow_token: "flowkit-test-token", booking_id: "B-2026-12-02" },
        },
      },
    });
  });

  it("keeps the user on the screen with fail()", async () => {
    const client = createFlowTestClient({ endpoint: bookingEndpoint(), publicKey: keys.publicKey });
    expect((await client.exchange("PICK_DATE", {})).body).toEqual({
      screen: "PICK_DATE",
      data: { error_message: "Please pick a date" },
    });
  });

  it("acknowledges error notifications", async () => {
    const onErrorNotification = vi.fn();
    const client = createFlowTestClient({
      endpoint: bookingEndpoint({ onErrorNotification }),
      publicKey: keys.publicKey,
    });
    const res = await client.send({
      action: "data_exchange",
      screen: "PICK_DATE",
      data: { error: "invalid_screen_transition", error_message: "boom" },
    });
    expect(res.body).toEqual({ data: { acknowledged: true } });
    expect(onErrorNotification).toHaveBeenCalledWith(
      expect.objectContaining({ error: "invalid_screen_transition", errorMessage: "boom" }),
    );
  });

  it("rejects invalid flow tokens with 427", async () => {
    const client = createFlowTestClient({
      endpoint: bookingEndpoint({ validateFlowToken: (t) => t === "good" }),
      publicKey: keys.publicKey,
      flowToken: "bad",
    });
    expect((await client.init()).status).toBe(427);
    // ping is never subject to token validation
    expect((await client.ping()).status).toBe(200);
  });

  it("maps InvalidFlowTokenError thrown by handlers to 427", async () => {
    const endpoint = bookingEndpoint({
      init: () => {
        throw new InvalidFlowTokenError();
      },
    });
    const client = createFlowTestClient({ endpoint, publicKey: keys.publicKey });
    expect((await client.init()).status).toBe(427);
  });

  it("verifies signatures with 432", async () => {
    const endpoint = bookingEndpoint({ appSecret: "s3cret" });
    const good = createFlowTestClient({ endpoint, publicKey: keys.publicKey, appSecret: "s3cret" });
    const bad = createFlowTestClient({ endpoint, publicKey: keys.publicKey, appSecret: "wrong" });
    const unsigned = createFlowTestClient({ endpoint, publicKey: keys.publicKey });
    expect((await good.ping()).status).toBe(200);
    expect((await bad.ping()).status).toBe(432);
    expect((await unsigned.ping()).status).toBe(432);
  });

  it("rejects a forged flow_token_signature with 427", async () => {
    const endpoint = bookingEndpoint({ appSecret: "s3cret" });
    const request = { version: "3.0", action: "INIT" as const, flow_token: "tok" };
    await expect(
      endpoint.dispatch({ ...request, flow_token_signature: signFlowToken("tok", "s3cret") }),
    ).resolves.toMatchObject({ screen: "PICK_DATE" });
    await expect(
      endpoint.dispatch({ ...request, flow_token_signature: signFlowToken("tok", "forged") }),
    ).rejects.toMatchObject({ status: 427 });
    // Without an app secret the signature cannot be checked and is ignored.
    await expect(
      bookingEndpoint().dispatch({ ...request, flow_token_signature: "garbage" }),
    ).resolves.toMatchObject({ screen: "PICK_DATE" });
  });

  it("answers 421 to undecryptable requests and 400 to non-JSON", async () => {
    const endpoint = bookingEndpoint();
    expect((await endpoint.handle({ body: "{}" })).status).toBe(421);
    expect((await endpoint.handle({ body: "not json" })).status).toBe(400);
  });

  it("reports unknown screens and handler crashes as 500 via onError", async () => {
    const onError = vi.fn();
    const endpoint = bookingEndpoint({
      onError,
      back: () => {
        throw new Error("db down");
      },
    });
    const client = createFlowTestClient({ endpoint, publicKey: keys.publicKey });
    expect((await client.exchange("NOPE")).status).toBe(500);
    expect((await client.back("CONFIRM")).status).toBe(500);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError.mock.calls[0]![0]).toMatchObject({ message: /screen "NOPE"/ });
  });

  it("falls back to dataExchange and passes raw responses through", async () => {
    const endpoint = createFlowEndpoint({
      privateKey: keys.privateKey,
      passphrase: PASSPHRASE,
      dataExchange: ({ screen }) => ({ screen, data: { echoed: true } }),
    });
    const client = createFlowTestClient({ endpoint, publicKey: keys.publicKey });
    expect((await client.exchange("ANY")).body).toEqual({ screen: "ANY", data: { echoed: true } });
  });

  it("dispatches plaintext requests (used by the dev server)", async () => {
    const res = await bookingEndpoint().dispatch({
      version: "3.0",
      action: "data_exchange",
      screen: "PICK_DATE",
      data: { date: "x" },
      flow_token: "t",
    });
    expect(res).toEqual({ screen: "CONFIRM", data: { date: "x" } });
  });

  it("works as a Fetch API handler", async () => {
    const endpoint = bookingEndpoint({ appSecret: "k" });
    const { body, aesKey, iv } = createClientCipher(keys.publicKey).encrypt({
      version: "3.0",
      action: "ping",
    });
    const json = JSON.stringify(body);
    const res = await endpoint.fetch(
      new Request("http://x/flow", {
        method: "POST",
        body: json,
        headers: { "X-Hub-Signature-256": signPayload(json, "k") },
      }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(createClientCipher(keys.publicKey).decrypt(text, aesKey, iv)).toEqual({
      data: { status: "active" },
    });
    expect((await endpoint.fetch(new Request("http://x/flow"))).status).toBe(405);
  });

  it("works as a node:http handler", async () => {
    const server = createServer(bookingEndpoint({ appSecret: "k" }).node());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const cipher = createClientCipher(keys.publicKey);
      const { body, aesKey, iv } = cipher.encrypt({
        version: "3.0",
        action: "INIT",
        flow_token: "t",
      });
      const json = JSON.stringify(body);
      const res = await fetch(`http://127.0.0.1:${port}/`, {
        method: "POST",
        body: json,
        headers: { "x-hub-signature-256": signPayload(json, "k") },
      });
      expect(res.status).toBe(200);
      expect(cipher.decrypt(await res.text(), aesKey, iv)).toMatchObject({ screen: "PICK_DATE" });
    } finally {
      server.close();
    }
  });

  it("refuses pre-parsed JSON bodies when signatures are required", async () => {
    const handler = bookingEndpoint({ appSecret: "k" }).node();
    const res = { writeHead: vi.fn().mockReturnThis(), end: vi.fn() };
    // biome-ignore lint/suspicious/noExplicitAny: minimal fake of an Express request
    await handler({ method: "POST", body: { a: 1 }, headers: {} } as any, res as any);
    expect(res.writeHead).toHaveBeenCalledWith(500, expect.anything());
    expect(res.end.mock.calls[0]![0]).toMatch(/express\.raw/);
  });
});
