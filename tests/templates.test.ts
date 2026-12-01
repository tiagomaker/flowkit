import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateKeyPair } from "../src/endpoint/index.js";
import { createFlowTestClient } from "../src/endpoint/testing.js";
import { loadFlow } from "../src/flow/load.js";
import { validateFlow } from "../src/validate/index.js";
import { ALIAS, repoPath } from "./helpers.js";

// The template endpoints read their key at import time, so set it before importing them.
const keys = generateKeyPair();
process.env.FLOW_PRIVATE_KEY = keys.privateKey;
delete process.env.FLOW_PASSPHRASE;
delete process.env.META_APP_SECRET;

interface Reply {
  body?: unknown;
}
const screenOf = (res: Reply) => (res.body as { screen?: string } | undefined)?.screen;
const dataOf = (res: Reply) =>
  (res.body as { data?: Record<string, unknown> } | undefined)?.data ?? {};

type Booking = typeof import("../templates/booking/flow.ts");
type Quote = typeof import("../templates/quote/flow.ts");

describe.each(["nps", "quote", "booking"])("template %s", (name) => {
  it("is a valid Flow", async () => {
    const loaded = await loadFlow(repoPath(`templates/${name}/flow.ts`), { alias: ALIAS });
    const result = validateFlow(loaded.json);
    expect(result.diagnostics).toEqual([]);
    expect(loaded.endpoint !== undefined).toBe(name !== "nps");
  });
});

describe("booking endpoint", () => {
  let booking: Booking;
  let client: ReturnType<typeof createFlowTestClient>;
  // 2030-01-07 is a Monday; 2030-01-06 a Sunday, when the shop is closed.
  const MONDAY = "2030-01-07";
  const SUNDAY = "2030-01-06";

  beforeAll(async () => {
    booking = await import("../templates/booking/flow.ts");
    client = createFlowTestClient({ endpoint: booking.endpoint, publicKey: keys.publicKey });
  });
  beforeEach(() => booking.calendar.booked.clear());

  it("offers services and a 30-day window", async () => {
    const res = await client.init();
    expect(res.status).toBe(200);
    expect(screenOf(res)).toBe("SERVICE");
    const data = res.body?.data as Record<string, unknown>;
    expect((data.services as unknown[]).length).toBe(3);
    const days =
      (Date.parse(String(data.max_date)) - Date.parse(String(data.min_date))) / 86_400_000;
    expect(days).toBe(29);
    for (const date of data.unavailable_dates as string[])
      expect(booking.calendar.isClosed(date)).toBe(true);
  });

  it("rejects a missing service, a bad date and a closed day", async () => {
    expect((await client.exchange("SERVICE", { date: MONDAY })).body?.data).toMatchObject({
      error_message: "Pick a service.",
    });
    expect(
      (await client.exchange("SERVICE", { service: "haircut", date: "soon" })).body?.data,
    ).toMatchObject({
      error_message: "Pick a date.",
    });
    expect(
      (await client.exchange("SERVICE", { service: "haircut", date: SUNDAY })).body?.data,
    ).toMatchObject({
      error_message: "That day is fully booked. Pick another date.",
    });
  });

  it("books a slot end to end", async () => {
    const slot = await client.exchange("SERVICE", { service: "beard", date: MONDAY });
    expect(screenOf(slot)).toBe("SLOT");
    expect(slot.body?.data).toMatchObject({ heading: "Beard trim on Monday, January 7" });

    const details = await client.exchange("SLOT", {
      service: "beard",
      date: MONDAY,
      time: "10:00",
    });
    expect(details.body).toEqual({
      screen: "DETAILS",
      data: { service: "beard", date: MONDAY, time: "10:00" },
    });

    const person = {
      service: "beard",
      date: MONDAY,
      time: "10:00",
      name: "Ada Lovelace",
      email: "ada@example.com",
    };
    expect((await client.exchange("DETAILS", { ...person, name: " " })).body?.data).toMatchObject({
      error_message: "Enter your full name.",
    });
    const summary = await client.exchange("DETAILS", { ...person, notes: "First visit" });
    expect(screenOf(summary)).toBe("SUMMARY");
    expect(String(dataOf(summary).summary)).toContain("Note: First visit");

    const done = await client.exchange("SUMMARY", { ...person, notes: "First visit" });
    expect(done.body).toMatchObject({
      screen: "SUCCESS",
      data: {
        extension_message_response: {
          params: { booking_id: "B-20300107-1000", name: "Ada Lovelace", notes: "First visit" },
        },
      },
    });
    expect(booking.calendar.openSlots(MONDAY)).not.toContain("10:00");
  });

  it("refuses a slot taken while the customer was on another screen", async () => {
    booking.calendar.booked.add(booking.calendar.key(MONDAY, "09:00"));

    const slot = await client.exchange("SLOT", { service: "haircut", date: MONDAY, time: "09:00" });
    const data = slot.body?.data as { error_message: string; slots: Array<{ id: string }> };
    expect(data.error_message).toBe("That time was just taken. Pick another one.");
    expect(data.slots.map((s) => s.id)).not.toContain("09:00");

    const summary = await client.exchange("SUMMARY", {
      service: "haircut",
      date: MONDAY,
      time: "09:00",
    });
    expect(summary.body?.data).toMatchObject({
      error_message: "Someone booked that time while you were typing. Go back and pick another.",
    });
  });

  it("marks a fully booked day unavailable", async () => {
    for (const time of booking.calendar.openSlots(MONDAY))
      booking.calendar.booked.add(booking.calendar.key(MONDAY, time));
    const res = await client.exchange("SERVICE", { service: "haircut", date: MONDAY });
    expect(res.body?.data).toMatchObject({
      error_message: "That day is fully booked. Pick another date.",
    });
  });
});

describe("quote endpoint", () => {
  let quote: Quote;
  let client: ReturnType<typeof createFlowTestClient>;
  const year = new Date().getUTCFullYear() - 5;

  beforeAll(async () => {
    quote = await import("../templates/quote/flow.ts");
    client = createFlowTestClient({ endpoint: quote.endpoint, publicKey: keys.publicKey });
  });

  it("lists makes and usages", async () => {
    const res = await client.init();
    expect(screenOf(res)).toBe("VEHICLE");
    const data = res.body?.data as { makes: unknown[]; usages: unknown[] };
    expect(data.makes.length).toBe(6);
    expect(data.usages.length).toBe(3);
  });

  it("validates the vehicle", async () => {
    const tooOld = await client.exchange("VEHICLE", {
      make: "honda",
      year: "1970",
      usage: "personal",
    });
    expect(String(dataOf(tooOld).error_message)).toMatch(
      /^Enter a model year between 1990 and \d{4}\.$/,
    );
    const unknown = await client.exchange("VEHICLE", {
      make: "delorean",
      year: String(year),
      usage: "personal",
    });
    expect(unknown.body?.data).toMatchObject({
      error_message: "Pick a make and how you use the car.",
    });
  });

  it("prices every plan, then the chosen plan with add-ons", async () => {
    const base = quote.basePremium("toyota", year, "commute");
    expect(base).toBeCloseTo(38 * 1.15, 2);

    const coverage = await client.exchange("VEHICLE", {
      make: "toyota",
      year: String(year),
      usage: "commute",
    });
    expect(screenOf(coverage)).toBe("COVERAGE");
    const data = coverage.body?.data as {
      vehicle_label: string;
      plans: Array<{ id: string; description: string }>;
    };
    expect(data.vehicle_label).toBe(`${year} Toyota, daily commute use`);
    expect(data.plans.map((p) => p.id)).toEqual(["basic", "standard", "premium"]);
    expect(data.plans[0]?.description).toMatch(/^\$43\.70 \/ month\./);

    expect(
      (await client.exchange("COVERAGE", { make: "toyota", year: String(year), usage: "commute" }))
        .body?.data,
    ).toMatchObject({ error_message: "Pick a plan to continue." });

    const res = await client.exchange("COVERAGE", {
      make: "toyota",
      year: String(year),
      usage: "commute",
      plan: "standard",
      addons: ["roadside", "glass", "not-an-addon"],
    });
    expect(screenOf(res)).toBe("QUOTE");
    const total = res.body?.data as { quote_id: string; total_label: string; summary: string };
    expect(total.quote_id).toMatch(/^Q-[0-9A-Z]+$/);
    expect(total.total_label).toBe("$68.18 / month");
    expect(total.summary).toBe(
      `**Standard** plan for a ${year} Toyota\n- 24/7 roadside assistance\n- Windshield and glass`,
    );
  });

  it("answers health checks", async () => {
    expect((await client.ping()).body).toEqual({ data: { status: "active" } });
  });
});
