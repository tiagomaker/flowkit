# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/tiagomaker/flowkit/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/tiagomaker/flowkit/releases/tag/v0.1.0
