# CLAUDE.md

Obsidian plugin "Kind Model": tag-based `Type > Kind > Category > Subcategory` classification, `km` codeblock query handlers, and a typed page API. Requires the Dataview plugin at runtime.

## Context

- Load the `obsidian-kind-model` skill first. It maps the plugin's functionality and code.
- Without that skill, start at `docs/kind-model-overview.md`.
- Also use the `obsidian`, `arktype`, `browser` and `electron` skills as relevant.

## Commands

```bash
pnpm dev        # vite watch build; pushes each build to the vault via ./push
pnpm build
pnpm test       # vitest; single file: pnpm test test/<name>.test.ts
pnpm lint       # oxlint (lint:fix to fix)
pnpm typecheck
```

## Rules

- New `km` handlers use `createHandlerV2` + ArkType (`"+": "reject"`), call `registerHandler`, and are added to `src/handlers/index.ts`.
- Prefer Obsidian's MetadataCache (`obApp.resolvedLinksFor`) over Dataview when freshness matters.
- Update `docs/` when behavior changes.
