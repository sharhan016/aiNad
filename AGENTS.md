# Repository Guidelines

## Project Structure & Module Organization

- `apps/desktop/src/`: React/TypeScript UI and Companion avatar; `src-tauri/` contains the Rust desktop shell. Static assets live in `apps/desktop/public/` and `assets/`.
- `apps/backend/src/`: task orchestration, intent parsing, speech integration, portal handlers, and the native bridge.
- `packages/core/src/`: shared task lifecycle, portal/location registries, and offer normalization. `packages/contracts/src/` defines shared schemas and types.
- `services/stt/`: Python speech worker and `tests/`.
- `integrations/flycreative/`: shared Chrome extension, Native Messaging host, and portal documentation, including `ALHIND.md`.
- `scripts/`: backend build and smoke tooling. Do not edit generated `dist/` outputs.

## Build, Test, and Development Commands

Use Node 24, Rust stable, and `uv` with Python 3.11. Install dependencies with `npm ci`.

- `npm run speech:setup`: install speech-worker dependencies.
- `npm run dev`: build the backend and launch the Tauri desktop app.
- `npm run dev:ui`: UI-only preview; backend actions are disabled.
- `npm run typecheck`: check strict TypeScript types.
- `npm run build`: typecheck and build backend/frontend assets.
- `npm test`: run Vitest tests.
- `npm run test:python`: run speech-worker pytest tests.
- `npm run test:native`: run Rust tests; build frontend assets first.

## Coding Style & Naming Conventions

Follow nearby code: two-space indentation for TypeScript/JavaScript, four spaces for Python, PascalCase React components, and kebab-case backend filenames. Keep TypeScript strict and validate external messages using shared schemas. Prettier is available: format only changed files, for example `npx prettier --write path/to/file.ts`. Avoid unrelated formatting changes.

## Testing Guidelines

Colocate TypeScript tests as `*.test.ts` or `*.test.tsx`; use Vitest and Testing Library for UI behavior. Python tests use `test_*.py`. Run focused checks with `npx vitest run apps/backend/src/task-runner.test.ts`. No coverage threshold is configured. Cover meaningful state transitions, message validation, and parser failures. Distinguish fixture tests from live portal verification; do not launch live workflows unless requested.

## Commit & Pull Request Guidelines

History mixes descriptive subjects and prefixes such as `feat:`; no uniform convention is enforced. Use concise, imperative subjects. PRs should explain behavior changes, validation performed, limitations, and relevant issues. Include screenshots for UI changes, with secrets redacted.

## Security & Portal Architecture

Keep secrets in the backend’s root `.env`; never commit credentials, log OTPs, or expose keys through `VITE_` variables. Treat example configuration as potentially sensitive before displaying it. Both active portals use the shared extension bridge with separate handlers. Preserve the inactive Alhind Playwright implementation. Leave airline filters unchanged and keep search automation separate from booking/payment actions.
