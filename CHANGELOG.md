# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- The validator reports inherited object names such as `constructor` as unknown components instead of throwing an exception.

## [0.2.1] - 2026-12-22

### Fixed

- `flowkit dev` now exits when the port is already in use. It used to print the error and keep
  running, because a file watcher was left open. It also exits when the file watcher cannot
  start, instead of leaving the server listening.
- `flowkit dev` reloads when the Flow file is written in place after an atomic save (write and
  rename) replaced it. On Linux those later edits were missed.
- `flowkit studio` no longer overwrites a file that another program left as invalid JSON or
  YAML. The save is refused as a conflict, like any other change made outside the editor.
- "Copy as TypeScript" writes nested props in camelCase (`mainContent`, `altText`, `startDate`),
  so the code for `NavigationList`, `ImageCarousel` and range `CalendarPicker` components
  type-checks. It also keeps a screen's `data` model when a field has no `__example__`, instead
  of dropping it.
- `ui.form()` resolves a ref passed as `initValues` or `errorMessages` (`initValues: $data.init`).
  It used to become `{}`.
- The validator accepts `required` as `{ "start-date", "end-date" }` on a `CalendarPicker` in
  range mode, and `ui.calendarPicker()` takes `{ startDate, endDate }` for `required`,
  `helperText` and `errorMessage`. A key other than those two gets an `UNKNOWN_PROPERTY`
  warning.
- The preview shows a range `CalendarPicker`'s per-date `helper-text` and `error-message` under
  each date, also when the error comes from the Form's `error-messages`. It used to print the
  raw object. It also follows `required` set per date.
- `flowkit validate --target` rejects a version that does not exist. It used to check against the
  latest version without saying so.
- `flowkit keys upload` and `keys status` explain a `FLOW_PRIVATE_KEY` that cannot be loaded,
  instead of printing an unexpected error with a stack trace.
- `flowkit send --help` said `--token` defaults to a random token. No token is sent unless you
  pass one.
- README: the library example passed `result.diagnostics` to `formatDiagnostics`, which takes the
  whole result.
- `flowkit dev --port=` and `flowkit studio --port=`, with an empty value, are rejected like
  any other invalid port. They used to start on a random port.
- `text` on `TextBody` and `TextCaption` can be an array of strings when `markdown` is on, as in
  Meta's own examples. `validate`, `build` and `deploy` rejected it, the preview showed the raw
  array, the studio offered it as JSON, and `ui.body()` and `ui.caption()` did not take it.

## [0.2.0] - 2026-12-01

### Added

- `flowkit studio [file]`: a visual editor for Flow JSON and YAML files. It has a screen list
  with the route between screens, a layers tree with drag and drop, a component palette that
  knows what the Flow version and the screen allow, a click-to-select phone canvas with Design
  and Try it modes, and an inspector for properties, actions, payloads and screen data. The
  validator runs on every change. Saves are automatic and detect changes made by other
  programs. It also has undo and redo, keyboard shortcuts, JSON export and import, and
  "Copy as TypeScript", which writes the Flow with the `defineFlow` builders.

## [0.1.0] - 2026-12-01

### Added

- A typed DSL for Flow JSON 7.x: `defineFlow`, `screen`, a builder for every component
  (`ui.*`), `action.*`, `$form` and `$data` bindings, data schemas inferred from example values,
  and an inferred `routing_model`.
- A semantic validator with about 70 rules covering structure, routing, component props and
  limits, version gates, actions and `${data.*}` / `${form.*}` references. Every diagnostic has
  a JSON-pointer location and a suggested fix. It reads TypeScript, JavaScript, JSON and YAML Flows.
- `wa-flowkit/endpoint`: `createFlowEndpoint`, which handles request decryption, response
  encryption, `X-Hub-Signature-256` checks, health checks, error notifications and per-screen
  handlers. Adapters for Node `http`, Express and Fastify (`node()`) and for the Fetch API
  (`fetch()`), plus `createFlowTestClient` for encrypted end-to-end tests.
- `wa-flowkit/graph`: a `GraphClient` for creating, uploading, publishing, deprecating and deleting
  Flows, managing business public keys and sending Flow messages.
- The `flowkit` CLI: `init` (templates `booking`, `quote` and `nps`), `dev` (a phone preview with
  live reload, a screen map, problems and an endpoint activity log), `validate`, `build`, `deploy`,
  `publish`, `list`, `send` and `keys`.

[Unreleased]: https://github.com/tiagomaker/flowkit/compare/v0.2.1...HEAD
[0.2.1]: https://github.com/tiagomaker/flowkit/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/tiagomaker/flowkit/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/tiagomaker/flowkit/releases/tag/v0.1.0
