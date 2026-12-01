import { $data, $form, action, defineFlow, screen, ui } from "wa-flowkit";
import { createFlowEndpoint, fail, next } from "wa-flowkit/endpoint";

/**
 * A car insurance quote. The endpoint prices the policy from the vehicle details, so the
 * plans on the second screen and the total on the last one are computed live.
 *
 * The endpoint is stateless: each screen carries the answers it needs in its own data and
 * sends them back, so any instance behind a load balancer can answer any request.
 */

// ---------------------------------------------------------------------------
// Pricing. Replace this with a call to your rating engine.
// ---------------------------------------------------------------------------

const MAKES: Record<string, { title: string; base: number }> = {
  toyota: { title: "Toyota", base: 38 },
  honda: { title: "Honda", base: 40 },
  ford: { title: "Ford", base: 44 },
  volkswagen: { title: "Volkswagen", base: 46 },
  bmw: { title: "BMW", base: 62 },
  tesla: { title: "Tesla", base: 70 },
};

const USAGE: Record<string, { title: string; factor: number }> = {
  personal: { title: "Personal", factor: 1 },
  commute: { title: "Daily commute", factor: 1.15 },
  business: { title: "Business", factor: 1.35 },
};

const PLANS = [
  { id: "basic", title: "Basic", factor: 1, cover: "Third-party liability" },
  { id: "standard", title: "Standard", factor: 1.4, cover: "Liability, theft and fire" },
  { id: "premium", title: "Premium", factor: 1.9, cover: "Full cover, zero deductible" },
] as const;

const ADDONS: Record<string, { title: string; monthly: number }> = {
  roadside: { title: "24/7 roadside assistance", monthly: 4 },
  rental: { title: "Rental car while yours is repaired", monthly: 7 },
  glass: { title: "Windshield and glass", monthly: 3 },
};

const MIN_YEAR = 1990;
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Monthly price of the Basic plan for a vehicle, before add-ons. */
export function basePremium(make: string, year: number, usage: string): number {
  const age = Math.max(0, new Date().getUTCFullYear() - year);
  const ageFactor = age <= 3 ? 1.2 : age <= 10 ? 1 : 0.85;
  const base = MAKES[make]?.base ?? 50;
  return Math.round(base * ageFactor * (USAGE[usage]?.factor ?? 1) * 100) / 100;
}

const text = (value: unknown) => (typeof value === "string" ? value : String(value ?? ""));
const list = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

const vehicle = screen("VEHICLE", {
  title: "Your vehicle",
  data: {
    makes: [{ id: "toyota", title: "Toyota" }],
    usages: [{ id: "personal", title: "Personal" }],
  },
  children: [
    ui.heading("Get a quote in a minute"),
    ui.body("Tell us about the car you want to insure."),
    ui.form("vehicle", [
      ui.dropdown("make", { label: "Make", dataSource: $data.makes, required: true }),
      ui.textInput("year", {
        label: "Model year",
        inputType: "number",
        required: true,
        helperText: `${MIN_YEAR} or later`,
      }),
      ui.radioButtons("usage", { label: "Main use", dataSource: $data.usages, required: true }),
      ui.footer(
        "See plans",
        action.dataExchange({ make: $form.make, year: $form.year, usage: $form.usage }),
      ),
    ]),
  ],
});

const coverage = screen("COVERAGE", {
  title: "Choose your cover",
  data: {
    vehicle_label: "2021 Toyota, personal use",
    make: "toyota",
    year: "2021",
    usage: "personal",
    plans: [{ id: "standard", title: "Standard", description: "$53.20 / month" }],
    addons: [{ id: "roadside", title: "24/7 roadside assistance", description: "+$4.00 / month" }],
  },
  children: [
    ui.subheading($data.vehicle_label),
    ui.form("coverage", [
      ui.radioButtons("plan", { label: "Plan", dataSource: $data.plans, required: true }),
      ui.checkboxGroup("addons", { label: "Add-ons", dataSource: $data.addons, required: false }),
      ui.footer(
        "Get my quote",
        action.dataExchange({
          make: $data.make,
          year: $data.year,
          usage: $data.usage,
          plan: $form.plan,
          addons: $form.addons,
        }),
      ),
    ]),
  ],
});

const quote = screen("QUOTE", {
  title: "Your quote",
  terminal: true,
  data: {
    quote_id: "Q-7F3K2",
    total_label: "$60.20 / month",
    summary: "Standard plan for a 2021 Toyota\n- 24/7 roadside assistance",
  },
  children: [
    ui.heading($data.total_label),
    ui.body($data.summary, { markdown: true }),
    ui.caption("Prices include taxes. The quote is valid for 30 days."),
    ui.form("accept", [
      ui.optIn("accept_terms", { label: "I accept the policy terms", required: true }),
      ui.footer(
        "Buy this policy",
        action.complete({ quote_id: $data.quote_id, accept_terms: $form.accept_terms }),
      ),
    ]),
  ],
});

export default defineFlow({
  name: "car-insurance-quote",
  categories: ["LEAD_GENERATION"],
  endpointUri: process.env.FLOW_ENDPOINT_URI,
  screens: [vehicle, coverage, quote],
});

// ---------------------------------------------------------------------------
// Endpoint
// ---------------------------------------------------------------------------

export const endpoint = createFlowEndpoint({
  privateKey: process.env.FLOW_PRIVATE_KEY,
  passphrase: process.env.FLOW_PASSPHRASE || undefined,
  appSecret: process.env.META_APP_SECRET || undefined,

  init: () =>
    next("VEHICLE", {
      makes: Object.entries(MAKES).map(([id, make]) => ({ id, title: make.title })),
      usages: Object.entries(USAGE).map(([id, usage]) => ({ id, title: usage.title })),
    }),

  screens: {
    VEHICLE: ({ data }) => {
      const make = text(data.make);
      const usage = text(data.usage);
      const year = Number(data.year);
      const maxYear = new Date().getUTCFullYear() + 1;

      if (!Number.isInteger(year) || year < MIN_YEAR || year > maxYear) {
        return fail(`Enter a model year between ${MIN_YEAR} and ${maxYear}.`);
      }
      if (!MAKES[make] || !USAGE[usage]) return fail("Pick a make and how you use the car.");

      const base = basePremium(make, year, usage);
      return next("COVERAGE", {
        vehicle_label: `${year} ${MAKES[make].title}, ${USAGE[usage].title.toLowerCase()} use`,
        make,
        year: String(year),
        usage,
        plans: PLANS.map((plan) => ({
          id: plan.id,
          title: plan.title,
          description: `${money.format(base * plan.factor)} / month. ${plan.cover}`,
        })),
        addons: Object.entries(ADDONS).map(([id, addon]) => ({
          id,
          title: addon.title,
          description: `+${money.format(addon.monthly)} / month`,
        })),
      });
    },

    COVERAGE: ({ data }) => {
      const plan = PLANS.find((candidate) => candidate.id === data.plan);
      if (!plan) return fail("Pick a plan to continue.");

      const make = text(data.make);
      const year = Number(data.year);
      const addons = list(data.addons).filter((id) => id in ADDONS);
      const monthly =
        basePremium(make, year, text(data.usage)) * plan.factor +
        addons.reduce((sum, id) => sum + (ADDONS[id]?.monthly ?? 0), 0);

      const lines = addons.map((id) => `- ${ADDONS[id]?.title}`);
      return next("QUOTE", {
        quote_id: `Q-${Date.now().toString(36).toUpperCase()}`,
        total_label: `${money.format(monthly)} / month`,
        summary: [
          `**${plan.title}** plan for a ${year} ${MAKES[make]?.title ?? make}`,
          ...lines,
        ].join("\n"),
      });
    },
  },
});
