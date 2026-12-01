# flowkit

**The missing toolkit for WhatsApp Flows.** Write Flows in typed TypeScript, catch the
errors WhatsApp would reject before you upload, click through every screen on a
simulated phone, run your data endpoint with encryption handled for you, and deploy,
send and publish from the terminal.

[![CI](https://github.com/tiagomaker/flowkit/actions/workflows/ci.yml/badge.svg)](https://github.com/tiagomaker/flowkit/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/tiagomaker/flowkit)](https://github.com/tiagomaker/flowkit/releases)
![Node](https://img.shields.io/badge/node-%3E%3D22-3c873a)
![Types](https://img.shields.io/badge/types-included-3178c6)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

![flowkit dev: the screens of a booking Flow on the left, the SLOT screen rendered on a phone in the middle, problems and endpoint activity on the right](https://raw.githubusercontent.com/tiagomaker/flowkit/main/docs/preview.png)

## Why

[WhatsApp Flows](https://developers.facebook.com/docs/whatsapp/flows) turn a chat into
a real form: bookings, quotes, sign-ups, surveys. Building one today means:

- hand-writing a large Flow JSON file where one typo in `${form.emial}` or a screen id
  only shows up as a vague error in Meta's web builder;
- implementing RSA + AES-GCM request encryption, signature checks and the
  `ping` / `INIT` / `BACK` / `data_exchange` protocol yourself before your endpoint
  answers a single request;
- testing on a real phone for every change, through the WhatsApp Manager UI.

flowkit replaces each of those with a tool built for the job.

| Without flowkit                                    | With flowkit                                                 |
| -------------------------------------------------- | ------------------------------------------------------------ |
| Flow JSON by hand, kebab-case, no autocomplete     | `defineFlow` + `ui.*` builders, fully typed                  |
| Meta's web builder, a JSON pane and a preview      | `flowkit studio`: screens, palette, inspector, live phone    |
| Errors surface after upload, one at a time         | `flowkit validate`: 60+ rules, JSON-pointer locations, fixes |
| `routing_model` maintained by hand                 | Inferred from your navigate and data_exchange actions        |
| Each change tested on a phone                      | `flowkit dev`: a live phone preview with your endpoint       |
| Crypto, signatures and protocol written by hand    | `createFlowEndpoint`: handlers per screen, any framework     |
| WhatsApp Manager clicks to create, upload, publish | `flowkit deploy`, `send`, `publish`, `keys`                  |

## Install

```sh
npm install wa-flowkit
```

> **Before the npm release**, install the package from the GitHub release instead:
>
> ```sh
> npm install https://github.com/tiagomaker/flowkit/releases/download/v0.1.0/wa-flowkit-0.1.0.tgz
> ```

Requires Node.js 22 or newer. The CLI loads `.ts` Flow files directly, with no build
step.

## Quick start

```sh
npx -p https://github.com/tiagomaker/flowkit/releases/download/v0.1.0/wa-flowkit-0.1.0.tgz \
  flowkit init my-booking --template booking
cd my-booking
npm install https://github.com/tiagomaker/flowkit/releases/download/v0.1.0/wa-flowkit-0.1.0.tgz
npm run dev
```

(Once the package is on npm this is `npx wa-flowkit init my-booking` and `npm install`.)

The preview opens at `http://localhost:4545`. Fill a screen, tap the footer button and
the request goes through your real endpoint handlers. Edit `flow.ts` and it reloads.

Three templates are included:

| Template  | What it shows                                                             | Endpoint |
| --------- | ------------------------------------------------------------------------- | -------- |
| `booking` | Appointment booking: live availability, a taken-slot error, a summary     | yes      |
| `quote`   | Insurance quote: prices computed from the vehicle and the chosen coverage | yes      |
| `nps`     | A two-screen Net Promoter Score survey                                    | no       |

## Studio

Prefer to build by pointing and clicking? `flowkit studio` is a visual editor for Flow
JSON: pick screens, add components from a palette, set their properties and actions,
and watch the result on a phone as you go.

```sh
npx flowkit studio flow.json
```

![flowkit studio: the four screens of a booking Flow and their route on the left, the SLOT screen on a phone in the middle, the radio buttons' properties on the right](https://raw.githubusercontent.com/tiagomaker/flowkit/main/docs/studio.png)

- **Screens and route.** Every screen in order, with the start and end screens and
  where each one leads. Add, reorder, rename or delete screens; references follow a
  rename.
- **Layers and palette.** The component tree of the current screen. Click a component
  in the palette to add it after the selection, or drag it into the tree to place it.
  Components the Flow's version or the current screen does not allow are disabled.
- **Phone canvas.** Click any component on the phone to select it. **Design** mode
  edits the Flow; **Try it** mode lets you fill the form and tap through the screens.
- **Inspector.** Labelled fields for each property, with character limits, examples
  for screen data, and an editor for `navigate`, `data_exchange`, `complete` and
  `open_url` actions and their payloads.
- **Live validation.** The same rules as `flowkit validate` run on every change; click
  a problem to jump to the component.
- **Safe saves.** Changes are saved to the file as you work, with undo and redo. If
  another program changes the file, the studio asks before overwriting it.
- **Export.** Export or import the Flow JSON, or copy the Flow as `defineFlow`
  TypeScript to move a design into a code project.

The file can be JSON or YAML. When it does not exist, the studio creates it with a
two-screen starter Flow. The studio listens on `http://127.0.0.1:4646` by default; use
`--port`, `--host` and `--no-open` to change that. Press <kbd>?</kbd> in the studio for
the keyboard shortcuts.

## Write a Flow

```ts
import { $data, $form, action, defineFlow, screen, ui } from "wa-flowkit";

const rate = screen("RATE", {
  title: "Quick question",
  children: [
    ui.heading("How likely are you to recommend us?"),
    ui.form("rating", [
      ui.radioButtons("score", {
        label: "Your score",
        dataSource: ["10", "9", "8", "7", "6", "5"].map((id) => ({ id, title: id })),
        required: true,
      }),
      ui.footer("Continue", action.navigate("DETAILS", { score: $form.score })),
    ]),
  ],
});

const details = screen("DETAILS", {
  title: "Tell us more",
  terminal: true,
  data: { score: "9" }, // example value; its type becomes the data schema
  children: [
    ui.form("feedback", [
      ui.textArea("comment", { label: "Anything else?", required: false }),
      ui.footer("Send", action.complete({ score: $data.score, comment: $form.comment })),
    ]),
  ],
});

export default defineFlow({ name: "nps-survey", categories: ["SURVEY"], screens: [rate, details] });
```

- **Props are camelCase** and compile to Flow JSON's kebab-case (`helperText` →
  `helper-text`, `onClickAction` → `on-click-action`).
- **`$form.x` and `$data.x`** produce `${form.x}` / `${data.x}` bindings, and the
  validator checks each one against the inputs and data on that screen.
- **`data` takes example values.** flowkit infers the `__example__` schema WhatsApp
  requires, or you can pass explicit schemas with `dataModel`.
- **`routing_model` is inferred** from `navigate` actions and from the screens your
  endpoint can reach.

Every component of Flow JSON 7.x has a builder: `heading`, `subheading`, `body`,
`caption`, `richText`, `textInput`, `textArea`, `radioButtons`, `checkboxGroup`,
`dropdown`, `chips`, `optIn`, `datePicker`, `calendarPicker`, `photoPicker`,
`documentPicker`, `footer`, `embeddedLink`, `image`, `imageCarousel`,
`navigationList`, `form`, `if` and `switch`. Actions are `action.navigate`,
`action.complete`, `action.dataExchange`, `action.updateData` and `action.openUrl`.

Plain JSON and YAML Flows work too. Every CLI command accepts `.ts`, `.js`, `.json`
and `.yaml` files.

## Validate

```sh
npx flowkit validate flow.ts
```

The validator knows the rules WhatsApp enforces: structure and routing, component
props and limits, version gates (a `ChipsSelector` needs 6.3+), actions, and every
`${data.*}` / `${form.*}` reference. Here it runs on a hand-written Flow JSON file with
four mistakes:

```
flow
  error The Flow has 2 entry screens (WELCOME, DETAILS); it must have exactly one. INVALID_ROUTING_MODEL
        at signup.json#/screens
        → Connect the extra screens with navigate actions, or remove them.

screen WELCOME
  error "navigate" points to "DETAIL", which is not a screen of this Flow. INVALID_NAVIGATE_ACTION_NEXT_SCREEN_NAME
        at signup.json#/screens/0/layout/children/1/on-click-action/next/name
        → Did you mean "DETAILS"?
  error "${form.e_mail}" reads input "e_mail", which does not exist on this screen. INVALID_FORM_REFERENCE
        at signup.json#/screens/0/layout/children/1/on-click-action/payload/mail
        → Did you mean "email"?
  info  Screen "WELCOME" is not terminal and has no route forward; users can only go back from it. DEAD_END_SCREEN
        at signup.json#/screens/0
        → If it should lead on, add a "navigate" action or mark it "terminal": true.

screen DETAILS
  error A terminal screen needs a Footer. MISSING_FOOTER_ON_TERMINAL_SCREEN
        at signup.json#/screens/1/layout/children
        → Add a Footer whose on-click-action is "complete".

✗ 4 errors, 0 warnings
```

Error codes match the ones in Meta's documentation where Meta defines one. Use
`--json` for CI annotations, `--strict` to fail on warnings, and
`--target 6.0` to check that a Flow still works on an older version.

The same checks are available as a library:

```ts
import { formatDiagnostics, validateFlow } from "wa-flowkit";

const result = validateFlow(flowJson);
if (!result.valid) console.error(formatDiagnostics(result.diagnostics));
```

## Endpoint

Flows that load data or check input call your **data endpoint**. WhatsApp encrypts
each request with your business public key. `createFlowEndpoint` decrypts it, verifies
the signatures, answers health checks and routes the request to a handler per screen,
then encrypts the reply.

```ts
import { complete, createFlowEndpoint, fail, next } from "wa-flowkit/endpoint";

export const endpoint = createFlowEndpoint({
  privateKey: process.env.FLOW_PRIVATE_KEY,
  passphrase: process.env.FLOW_PASSPHRASE,
  appSecret: process.env.META_APP_SECRET, // verifies X-Hub-Signature-256

  init: async () => next("SERVICE", { services: await listServices() }),

  screens: {
    SERVICE: async ({ data }) => {
      const slots = await openSlots(data.service, data.date);
      if (slots.length === 0) return fail("That day is fully booked. Pick another date.");
      return next("SLOT", { slots });
    },
    SLOT: async ({ data, flowToken }) => {
      const booking = await book(data, flowToken);
      return complete({ booking_id: booking.id });
    },
  },
});
```

Handlers return `next(screen, data)`, `complete(params)` or `fail(message, data?)`,
which shows an error banner and keeps the user on the screen. `ping` health checks,
error notifications (`onErrorNotification`) and `BACK` (`back`) are handled for you.
Wrong keys or signatures get the HTTP status codes WhatsApp expects (421, 427, 432).

Mount it on any server:

```ts
// Node http, Express, Fastify
createServer(endpoint.node()).listen(3000);
app.post("/flow", endpoint.node()); // keep the raw body: don't put express.json() before it

// Fetch API: Hono, Bun, Deno, Cloudflare Workers, Next.js route handlers
export const POST = (request: Request) => endpoint.fetch(request);
```

Test the whole thing encrypted, the way WhatsApp calls it, with any test runner:

```ts
import { createFlowTestClient, generateKeyPair } from "wa-flowkit/endpoint";

const keys = generateKeyPair(); // pass keys.privateKey to createFlowEndpoint
const client = createFlowTestClient({ endpoint, publicKey: keys.publicKey });

const res = await client.exchange("SERVICE", { service: "haircut", date: "2030-01-07" });
expect(res.body).toMatchObject({ screen: "SLOT" });
```

`flowkit dev` runs the same handlers in-process when your Flow file exports
`endpoint`, so the preview and your tests exercise the code that goes to production.

## Deploy

Set a system-user token with `whatsapp_business_management` (and
`whatsapp_business_messaging` to send) and your account ids, in the environment or a
`.env` file:

```sh
WA_ACCESS_TOKEN=...
WA_WABA_ID=...
WA_PHONE_NUMBER_ID=...
```

Then:

```sh
npx flowkit keys generate          # flow-private.pem + flow-public.pem
npx flowkit keys upload            # register the public key for your number
npx flowkit deploy flow.ts         # validate, create or update the draft, upload the JSON
npx flowkit send my-flow --to 5511999998888 --draft   # try it on your phone
npx flowkit publish my-flow        # make it available to everyone
```

`deploy` validates locally first, then prints WhatsApp's own validation result and a
web preview link. Running it again updates the same draft.

## CLI

| Command                                   | What it does                                                          |
| ----------------------------------------- | --------------------------------------------------------------------- |
| `flowkit init [dir] -t <template>`        | Start a project from `booking`, `quote` or `nps`                      |
| `flowkit dev <file>`                      | Phone preview with live reload, screen map, problems and activity log |
| `flowkit studio [file]`                   | Visual editor: screens, layers, component palette, inspector, phone   |
| `flowkit validate <file...>`              | Lint Flows; `--json`, `--strict`, `--target <version>`, `--quiet`     |
| `flowkit build <file> -o flow.json`       | Compile to the Flow JSON you upload; `--minify`                       |
| `flowkit deploy <file>`                   | Create or update a Flow; `--endpoint-uri`, `--category`, `--publish`  |
| `flowkit publish <id\|name>`              | Publish a draft                                                       |
| `flowkit list`                            | List the Flows on your account                                        |
| `flowkit send <id\|name> --to <number>`   | Send a Flow message; `--draft`, `--screen`, `--data`, `--cta`         |
| `flowkit keys <generate\|upload\|status>` | Manage the endpoint encryption keys                                   |

Run `flowkit <command> --help` for every option.

| Variable             | Used by                                                     |
| -------------------- | ----------------------------------------------------------- |
| `WA_ACCESS_TOKEN`    | `deploy`, `publish`, `list`, `send`, `keys upload/status`   |
| `WA_WABA_ID`         | `deploy`, `publish`, `list`, `send` (to find Flows by name) |
| `WA_PHONE_NUMBER_ID` | `send`, `keys upload/status`                                |
| `FLOW_PRIVATE_KEY`   | your endpoint; `keys upload` derives the public key from it |
| `FLOW_PASSPHRASE`    | the private key's passphrase, if it has one                 |
| `META_APP_SECRET`    | your endpoint, to verify request signatures                 |
| `FLOW_ENDPOINT_URI`  | the templates' `deploy` script                              |

## Library

| Entry point           | Exports                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wa-flowkit`          | `defineFlow`, `screen`, `ui`, `action`, `$form`, `$data`, `validateFlow`, `formatDiagnostics`, `loadFlow`, `routingGraph`                         |
| `wa-flowkit/endpoint` | `createFlowEndpoint`, `next`, `complete`, `fail`, `createFlowTestClient`, `generateKeyPair`, `decryptRequest`, `encryptResponse`, `signFlowToken` |
| `wa-flowkit/graph`    | `GraphClient`: Flows (create, upload, publish, deprecate, delete, preview), business public keys, `sendFlow`                                      |

```ts
import { GraphClient } from "wa-flowkit/graph";

const graph = new GraphClient({ accessToken: process.env.WA_ACCESS_TOKEN! });
const { id } = await graph.createFlow(wabaId, {
  name: "booking",
  categories: ["APPOINTMENT_BOOKING"],
});
const { validation_errors } = await graph.uploadFlowJson(id, flowJson);
```

## Development

```sh
git clone https://github.com/tiagomaker/flowkit && cd flowkit
npm install
npm run check   # typecheck, lint, test, build
```

The project uses TypeScript, [tsup](https://tsup.egoist.dev),
[Biome](https://biomejs.dev) and [Vitest](https://vitest.dev). Issues and pull
requests are welcome.

flowkit is an independent project, not affiliated with Meta. WhatsApp is a trademark
of Meta Platforms, Inc.

## License

[MIT](LICENSE)
