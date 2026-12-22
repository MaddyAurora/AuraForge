# Scripts

Standalone build and release scripts. These are not part of any app package
and are intended for developers maintaining the Vortex repository.

---

## Prerequisites

Before running any scripts, install dependencies:

```bash
pnpm install
```

This also runs the `preinstall` hook which creates `.local.env` with
`NX_PARALLEL` set to your CPU core count.

---

## How to Run

| Script type                     | Invocation                   |
| ------------------------------- | ---------------------------- |
| `.js` (CommonJS)                | `node scripts/<name>.js`     |
| `.mjs` (ESM/ECMAScript Modules) | `node scripts/<name>.mjs`    |
| `.ts` (TypeScript)              | `pnpm tsx scripts/<name>.ts` |

Scripts wired into `package.json` can also be called with `pnpm run <name>`.

---

## Build and Assets

- `download-duckdb-extensions.ts` -- downloads platform-specific DuckDB
  extensions listed in `duckdb-extensions.json`. Run via `pnpm run assets`.

- `dependency-report.mjs` -- generates `etc/Dependency Report.md` listing
  production dependencies accessible to extensions via Node.js integration
  (nodeIntegration). Run via `pnpm run assets`.

- `extensions-rolldown.mjs` -- shared Rolldown bundler helpers for bundling
  in-repo extensions. Keeps core Vortex packages (e.g., `@vortex/*`) external
  (not inlined into the bundle; resolved at runtime) and remaps native module
  imports to their runtime paths. Extension build configs import this module;
  do not run it directly.

- `build-hdiffpatch-wasm.mjs` -- rebuilds the committed
  `src/main/src/bsdiff/hdiffpatch/hdiffz.wasm` (HDiffPatch's hdiffz, used for
  collection binary patches) and its licence files. Downloads wasi-sdk and the
  sources pinned in the script into the OS temp folder. Run it by hand after
  changing a pinned version: `node scripts/build-hdiffpatch-wasm.mjs`.

- `check-bluebird-alias.mjs` -- fails if any file under `src/` or
  `extensions/` binds Bluebird to the name `Promise`. Runs at the start of
  `pnpm run lint` and `pnpm run build`; alone via
  `pnpm run check:bluebird-alias`. See `docs/linting.md`.

- `create-env-file.mjs` -- writes `.local.env` with `NX_PARALLEL` set to the
  number of CPU cores. Runs automatically on `pnpm install`.

- `generate-query-types.ts` -- generates TypeScript interfaces from SQL query
  definitions in `src/queries/`. Run via `pnpm run generate:query-types`.

---

## AuraForge test data

- `auraforge-fixtures.mjs` -- throwaway fixtures for checking the interface:
  an empty library, fake Cyberpunk 2077 folders with staged mods (8, 24, 700
  and 1,000), one mod in several versions, ZIP and 7z archives to install by
  hand, and a game on a drive letter that isn't there. `create` builds them
  under `AuraForgeData/DevTools/Scratch/fixtures`; `run` starts AuraForge on a
  fixture's own isolated profile with the debug port open; `seed` adds its game
  and mods; `time` measures opening pages, search, scrolling, select all and a
  mod's details, saving the results beside the fixture. It refuses any path
  outside the fixtures folder and any app not running on the fixture's profile.

## AuraForge updates from Vortex

- `auraforge-upstream.mjs` -- takes over changes from Vortex on a branch of its
  own and brings them back only after every check. See
  `docs/auraforge-upstream.md`.

---

## TypeScript Editor Support

The `.ts` files in this directory are standalone Node scripts run via
`pnpm tsx`. They are not part of any app package. `tsconfig.node.json` (repo
root) provides type checking and includes `"./scripts/**/*.ts"` so the editor
resolves `node:*` imports.
