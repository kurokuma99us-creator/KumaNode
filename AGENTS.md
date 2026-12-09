# KumaNode (KN): Architecture and Engineering Guide

## Five Core Principles

1. **Single-server data directory**: All persistent state (SQLite, uploaded assets, content-addressed Demo snapshots, backups) lives in one KN server data directory. Project repositories contain zero `.kumanode/` files and zero KN-generated commits.
2. **Server never writes to project repositories**: The only repository write is `kn rules apply` run locally by a user or agent in their checkout, and `kn` never invokes `git add`, `git commit`, or `git push`.
3. **Read-only local Git inspection**: When a project registers `localPath`, the server runs strictly read-only Git commands with `--no-optional-locks` (never `fetch` or `gc`). Without `localPath`, views rely solely on `kn`-reported metadata.
4. **One code path for solo and small team**: Behavior varies strictly by true loopback detection and presence of `localPath` — no solo/team mode switches.
5. **Browser-only human decisions**: Proposal approvals, rejections, change requests, and delivery acceptances require a browser HttpOnly session cookie; Bearer tokens are rejected with 403.

## Module Boundaries

- `shared/`: Domain types, pure formatters, Zod 4 schemas, and API contracts. Never imports `server/`, `src/`, or `cli/`.
- `server/`: Node 24 + Express 5 + built-in `node:sqlite` + Zod 4.
  - `server/core/`: `AppError` and time utilities.
  - `server/infra/`: Logging, env config, network/loopback/Host/Origin security, read-only Git runner, file safety. Never imports `server/domain/` or `server/routes/`.
  - `server/db/`: SQLite schema, nested transaction wrapper, repositories, and `WorkspaceBus`. Never imports `server/domain/` or `server/routes/`.
  - `server/domain/`: Business rules (projects, unified node tree, proposals + long-poll wait, sessions, progress, assets, demos + dedicated ports, read-only Git reader, backups, audit, auth/tokens). Never imports `server/routes/`.
  - `server/rules/`: Global/project rule storage and merge output (no Git deploy).
  - `server/routes/`: Express domain routers validated by `shared/schemas/`. Never imports `server/db/` directly.
  - `server/bootstrap/`: Composition root, HTTP security middleware, upload middleware.
- `cli/`: Standalone `kn` CLI bundled via `esbuild` to a zero-dependency pure JS file (`dist-cli/kn.mjs`). Never imports `server/`.
- `src/`: React 18 + Vite 6 responsive SPA with single Dusk Slate mid-dark theme. Never imports `server/` or `cli/`.

## Verification Commands

- `npm run typecheck`
- `npm run lint`
- `npm run build:cli`
- `npm run test:arch`
- `npm test`
- `npm run build`
