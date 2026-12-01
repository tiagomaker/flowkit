import { $data, $form, action, defineFlow, screen, ui } from "wa-flowkit";
import { complete, createFlowEndpoint, fail, next } from "wa-flowkit/endpoint";

/**
 * Appointment booking with live availability. The endpoint offers only open dates and
 * times, rejects a slot someone else took a moment ago, and books it on confirmation.
 *
 * Bookings live in memory here. Swap `calendar` for your database or scheduling API.
 */

// ---------------------------------------------------------------------------
// Calendar. Replace with your scheduling backend.
// ---------------------------------------------------------------------------

const SERVICES: Record<string, { title: string; minutes: number; price: string }> = {
  haircut: { title: "Haircut", minutes: 30, price: "$25" },
  beard: { title: "Beard trim", minutes: 20, price: "$15" },
  color: { title: "Hair color", minutes: 90, price: "$70" },
};

const OPENING_HOURS = ["09:00", "10:00", "11:00", "13:00", "14:00", "15:00", "16:00", "17:00"];
const BOOKING_WINDOW_DAYS = 30;

export const calendar = {
  booked: new Set<string>(),
  key: (date: string, time: string) => `${date} ${time}`,
  isClosed: (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() === 0,
  openSlots(date: string): string[] {
    if (calendar.isClosed(date)) return [];
    return OPENING_HOURS.filter((time) => !calendar.booked.has(calendar.key(date, time)));
  },
};

const DAY = 86_400_000;
const isoDate = (time: number) => new Date(time).toISOString().slice(0, 10);
const dateLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const slotItems = (date: string) =>
  calendar.openSlots(date).map((time) => ({ id: time, title: time }));

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

const service = screen("SERVICE", {
  title: "Book a visit",
  data: {
    services: [{ id: "haircut", title: "Haircut", description: "30 min, $25" }],
    min_date: "2026-01-05",
    max_date: "2026-02-04",
    unavailable_dates: ["2026-01-11"],
  },
  children: [
    ui.heading("What can we do for you?"),
    ui.form("service", [
      ui.radioButtons("service", { label: "Service", dataSource: $data.services, required: true }),
      ui.datePicker("date", {
        label: "Date",
        required: true,
        minDate: $data.min_date,
        maxDate: $data.max_date,
        unavailableDates: $data.unavailable_dates,
        helperText: "We are closed on Sundays",
      }),
      ui.footer("See times", action.dataExchange({ service: $form.service, date: $form.date })),
    ]),
  ],
});

const slot = screen("SLOT", {
  title: "Pick a time",
  data: {
    service: "haircut",
    date: "2026-01-05",
    heading: "Haircut on Monday, January 5",
    slots: [{ id: "09:00", title: "09:00" }],
  },
  children: [
    ui.subheading($data.heading),
    ui.form("slot", [
      ui.radioButtons("time", {
        label: "Available times",
        dataSource: $data.slots,
        required: true,
      }),
      ui.footer(
        "Continue",
        action.dataExchange({ service: $data.service, date: $data.date, time: $form.time }),
      ),
    ]),
  ],
});

const details = screen("DETAILS", {
  title: "Your details",
  data: { service: "haircut", date: "2026-01-05", time: "09:00" },
  children: [
    ui.form("details", [
      ui.textInput("name", { label: "Full name", required: true, maxChars: 80 }),
      ui.textInput("email", {
        label: "Email",
        inputType: "email",
        required: true,
        helperText: "We send the confirmation here",
      }),
      ui.textArea("notes", {
        label: "Notes",
        helperText: "Anything we should know?",
        required: false,
        maxLength: 300,
      }),
      ui.footer(
        "Review booking",
        action.dataExchange({
          service: $data.service,
          date: $data.date,
          time: $data.time,
          name: $form.name,
          email: $form.email,
          notes: $form.notes,
        }),
      ),
    ]),
  ],
});

const summary = screen("SUMMARY", {
  title: "Confirm",
  terminal: true,
  data: {
    service: "haircut",
    date: "2026-01-05",
    time: "09:00",
    name: "Ada Lovelace",
    email: "ada@example.com",
    notes: "",
    summary: "**Haircut**, 30 min, $25\nMonday, January 5 at 09:00\nAda Lovelace, ada@example.com",
  },
  children: [
    ui.heading("Almost done"),
    ui.body($data.summary, { markdown: true }),
    ui.caption("You can cancel for free up to 24 hours before."),
    ui.footer(
      "Confirm booking",
      action.dataExchange({
        service: $data.service,
        date: $data.date,
        time: $data.time,
        name: $data.name,
        email: $data.email,
        notes: $data.notes,
      }),
    ),
  ],
});

export default defineFlow({
  name: "appointment-booking",
  categories: ["APPOINTMENT_BOOKING"],
  endpointUri: process.env.FLOW_ENDPOINT_URI,
  screens: [service, slot, details, summary],
});

// ---------------------------------------------------------------------------
// Endpoint
// ---------------------------------------------------------------------------

export const endpoint = createFlowEndpoint({
  privateKey: process.env.FLOW_PRIVATE_KEY,
  passphrase: process.env.FLOW_PASSPHRASE || undefined,
  appSecret: process.env.META_APP_SECRET || undefined,

  init: () => {
    const first = Date.now() + DAY;
    const dates = Array.from({ length: BOOKING_WINDOW_DAYS }, (_, i) => isoDate(first + i * DAY));
    return next("SERVICE", {
      services: Object.entries(SERVICES).map(([id, item]) => ({
        id,
        title: item.title,
        description: `${item.minutes} min, ${item.price}`,
      })),
      min_date: dates[0],
      max_date: dates.at(-1),
      unavailable_dates: dates.filter((date) => calendar.openSlots(date).length === 0),
    });
  },

  screens: {
    SERVICE: ({ data }) => {
      const serviceId = text(data.service);
      const date = text(data.date);
      if (!SERVICES[serviceId]) return fail("Pick a service.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Pick a date.");

      const slots = slotItems(date);
      if (slots.length === 0) return fail("That day is fully booked. Pick another date.");
      return next("SLOT", {
        service: serviceId,
        date,
        heading: `${SERVICES[serviceId].title} on ${dateLabel(date)}`,
        slots,
      });
    },

    SLOT: ({ data }) => {
      const date = text(data.date);
      const time = text(data.time);
      if (!calendar.openSlots(date).includes(time)) {
        // Refresh the list so the taken time disappears while the user picks another.
        return fail("That time was just taken. Pick another one.", { slots: slotItems(date) });
      }
      return next("DETAILS", { service: text(data.service), date, time });
    },

    DETAILS: ({ data }) => {
      const booking = {
        service: text(data.service),
        date: text(data.date),
        time: text(data.time),
        name: text(data.name),
        email: text(data.email),
        notes: text(data.notes),
      };
      if (booking.name.length < 2) return fail("Enter your full name.");

      const item = SERVICES[booking.service];
      return next("SUMMARY", {
        ...booking,
        summary: [
          `**${item?.title ?? booking.service}**, ${item?.minutes} min, ${item?.price}`,
          `${dateLabel(booking.date)} at ${booking.time}`,
          `${booking.name}, ${booking.email}`,
          ...(booking.notes ? [`Note: ${booking.notes}`] : []),
        ].join("\n"),
      });
    },

    SUMMARY: ({ data }) => {
      const date = text(data.date);
      const time = text(data.time);
      if (!calendar.openSlots(date).includes(time)) {
        return fail("Someone booked that time while you were typing. Go back and pick another.");
      }
      calendar.booked.add(calendar.key(date, time));
      return complete({
        booking_id: `B-${date.replaceAll("-", "")}-${time.replace(":", "")}`,
        service: text(data.service),
        date,
        time,
        name: text(data.name),
        email: text(data.email),
        notes: text(data.notes),
      });
    },
  },
});
