# Kind Model Overview

Kind Model is an [Obsidian](https://obsidian.md) community plugin that adds a **kinded model** of the entities in your vault. You define classes of entities — *kinds* such as `software`, `book`, or `person` — using ordinary Markdown notes with a tag convention. Once pages are classified, the plugin recognizes their structure, writes resolvable links into their frontmatter, and can render dynamic, query-driven content (backlink tables, category listings, video galleries, and more) inside your notes.

This document is a technical tour for developers who may not know this repository or Obsidian deeply. It covers:

1. The Obsidian and Dataview concepts the plugin stands on.
2. The domain model: **Type > Kind > Category > Subcategory**.
3. The plugin's functional surface.
4. How the architecture is organized to deliver that functionality.
5. A dedicated look at the **Dataview** relationship, which is a hard runtime prerequisite.
6. The current state of the codebase, including what is stubbed or unused.

---

## 1. Background concepts

### 1.1 Obsidian in brief

Obsidian is a local-first Markdown editor. A **vault** is simply a folder of `.md` files. Three features of Obsidian matter for this plugin:

- **Frontmatter** — a YAML block at the top of a note, delimited by `---` lines. It holds page properties:

  ```yaml
  ---
  status: active
  kind: "[[Software]]"
  ---
  ```

  Plugin code reads and writes frontmatter through Obsidian's `fileManager.processFrontMatter` API.

- **Wikilinks** — internal links written as `[[Note Title]]` or `[[Folder/Note|Display Text]]`. Links to notes that do not exist yet are called *future links*; they still appear in Obsidian's link model.

- **Tags** — `#tag/name` tokens anywhere in a note's body or frontmatter. Obsidian normalizes them and indexes them in its `MetadataCache` (accessible via `app.metadataCache.getTags()`). Obsidian treats tags as flat strings; nothing in the core gives them hierarchy or meaning.

Obsidian also provides a **community plugin API**: a `Plugin` class with an `onload()`/`onunload()` lifecycle, access to `app` (vault, workspace, metadata cache), commands, settings tabs, and **Markdown code block processors** — callbacks Obsidian invokes to render fenced code blocks of a language you register (the Dataview plugin, for example, registers `dataview`). This plugin registers one such language: `km`.

### 1.2 Dataview in brief

**Dataview** is a separate community plugin that Kind Model depends on. It continuously indexes every page in the vault into a queryable model:

- Each page becomes a **`DvPage`**: a proxy over the note with `file.path`, `file.frontmatter`, `file.tags`, `file.inlinks`, `file.outlinks`, `file.tasks`, and more.
- Frontmatter properties become queryable fields (e.g. `status` in the example above is a field on the page).
- Inlinks and outlinks (including *task references* — links that live inside a task line) are computed for every page.

Dataview also exposes a **programmatic API** (obtained via `getAPI(app)` from the `obsidian-dataview` package): `dv.page(path)` to look up one page, `dv.pages("#tag")` to query pages by tag or by a DQL query string, and rendering helpers (`dv.renderValue`, `dv.table`, `dv.fileLink`, `dv.list`, ...) that turn values into Obsidian-styled DOM.

Two consequences follow from this design:

1. **Dataview must be installed and enabled** in the vault for Kind Model to work. Kind Model's `manifest.json` does not declare the dependency, so Obsidian will not enforce or prompt for it — the plugin detects absence at runtime (see §5.6).
2. **Dataview's index updates on its own schedule** (its refresh interval), so it can lag behind Obsidian's own metadata cache. Kind Model is explicitly designed around that lag (see §5.5).

---

## 2. The domain model: Type > Kind > Category > Subcategory

Kind Model organizes entity pages in a four-level hierarchy:

```text
Type > Kind > Category > Subcategory
```

Worked example: `Product > Software > Productivity > IDE` describes a page that is a software product, in the productivity category, specifically an IDE.

### 2.1 Definition pages vs. entity pages

The model is defined entirely by **tags on notes**. Two roles exist:

- **Definition pages** name a level of the hierarchy. They are identified by marker tags:

  | Tag | Defines |
  | --- | --- |
  | `#kind/software` | the `software` Kind |
  | `#type/product` | the `Product` Type |
  | `#software/category/productivity` | the `productivity` Category of `software` |
  | `#software/subcategory/productivity/ide` | the `ide` Subcategory under `productivity` |

- **Entity pages** (kinded pages) classify themselves using the kind name as the *first tag segment*, without the marker words:

  | Tag | Meaning |
  | --- | --- |
  | `#software` | software, no category |
  | `#software/productivity` | software in the `productivity` category |
  | `#software/productivity/ide` | software, `productivity` category, `ide` subcategory |

So `#software/productivity` (on an entity) and `#software/category/productivity` (on a definition page) are distinct. A note about Visual Studio Code might read:

```md
---
status: active
---

#software/productivity/ide

Visual Studio Code is a code editor with IDE features.
```

The tag is the **source of truth**; it is what the plugin scans and interprets. Filenames, titles, and frontmatter are secondary.

### 2.2 Single-kind and multi-kind pages

A page is **kinded** when its tags identify one known kind, and **multi-kinded** when they identify more than one:

```md
#software/productivity/ide #person/author
```

Each tag path contributes at most one category and one subcategory. The plugin uses singular frontmatter properties (`kind`, `type`, `category`, `subcategory`) for single-kind pages and plural ones (`kinds`, `types`, `categories`, `subcategories`) for multi-kind pages.

### 2.3 Types

A **Type** groups related kinds (or selected categories within kinds) — e.g. a `product` Type could span the `software` and `hardware` kinds, or an `ai` Type could span only the `ai` *categories* of several kinds. Types are assigned by putting a `#type/<name>` tag on a Kind definition page (applies to the whole kind) or on a Category definition page (applies to that category only). Ordinary pages then **inherit** the type, checked in this order for single-kind pages:

1. The page's own `type` frontmatter link.
2. A `#type/...` tag on the page.
3. The Type link on its Kind definition.
4. The Type link on its Category definition.

Types are optional and do not require every page to carry a `#type/...` tag. See [Types](types.md) and [Classification hierarchy](classification-hierarchy.md) for full rules.

### 2.4 Frontmatter links

When you run the plugin's **update this page** command on a note, it resolves the recognized tags against the definition pages and writes wikilinks into the frontmatter:

```yaml
type: "[[Product]]"
kind: "[[Software]]"
category: "[[Productivity]]"
subcategory: "[[IDE]]"
status: active
```

The tag remains the classification source; the links make the relationships available as ordinary page properties that other plugins (and Dataview itself) can query. The command only fills links it can resolve, writes suggested *future-page* links when a definition note is missing (without creating the note), and preserves everything else.

---

## 3. Functional surface

What the plugin actually gives a user:

### 3.1 Page recognition

For any page, the plugin computes a **page type** from its tags: `kinded`, `kinded > category`, `kinded > subcategory`, their `multi-kinded` variants, `kind-defn`, `type-defn`, or `none`. Every other feature builds on this classification (`getPageType` in `src/api/classificationApi.ts`).

### 3.2 The "update this page" command

Invoked from the command palette, it rewrites the active note's classification frontmatter as described in §2.4. It is the primary *write* path of the plugin; the rest of the plugin is read- and render-oriented.

### 3.3 `km` query handlers

The most visible feature. A fenced code block with language `km` contains exactly one handler call; the plugin parses it, validates it against the handler's schema, and renders the result into the block:

````markdown
```km
Kind("software", "development", { hide: ["Links"] })
```
````

The eleven registered handlers (`src/handlers/index.ts`):

| Handler | What it renders |
| --- | --- |
| `BackLinks` | Pages linking to the current page, with classification, description, and link details; filterable by classification, tags, dedupe, and completed-task references. |
| `Kind` | A table of pages matching a kind/category/subcategory tag path, queried through Dataview. |
| `Children` | Child classifications of the current page when it is a Kind, Category, or Type definition (categories, subcategories, or member definitions respectively). |
| `PageEntry` | A compact "entity header" callout: classification breadcrumbs, description, inline SVG icon, Wikipedia/repo links, and an optional banner image. |
| `VideoGallery` | A thumbnail grid of YouTube videos found on pages that link to the current page, with an in-app expanded player. |
| `Journal` | A dated journal header with previous/next navigation plus matching events and meetings. |
| `Tasks` | Tasks on other pages that link to the current page. |
| `Accounts` | A table of account pages referenced by the current page's `accounts` property. |
| `Book` | A formatted book summary from frontmatter (title, author, ISBN, ASIN, cover), including `kindle-sync` metadata and Amazon scraping support. |
| `IconPage` | SVG icon metadata from the current page. |
| `Debug` | Classification and diagnostic details for the current page. |

Handler arguments follow a small call syntax: positional strings first, then an optional JSON-style options object last. Validation uses [ArkType](https://arktype.io) schemas — the same object that defines the TypeScript type of the options — so a bad option (unknown key, wrong type) renders an inline error callout with the offending property, expected type, received value, and spelling suggestions. See [KM Query Handlers](km-handlers.md) for every option and [KM Parsing and Validation](km-type-guardrails.md) for the parsing rules.

### 3.4 Editor tooling for `km` blocks

The plugin registers a CodeMirror 6 language extension (`src/utils/language/km_lang.ts`) built on the JavaScript grammar. Inside `km` fences it provides:

- **Autocomplete** for handler names (with descriptions and examples, drawn from the handler registry), option keys (drawn from each handler's ArkType schema), `true`/`false` literals, and kind names for `Kind`'s first argument.
- **A linter** that underlines unbalanced brackets, unknown handler names, unknown option keys, and positional arguments passed to no-argument handlers, with quick fixes for close misspellings. It is an editing aid, not the runtime validator — value-type checking happens at render time.

### 3.5 Automatic refresh

Rendered `km` blocks are re-rendered when the **host note's** metadata changes (Obsidian's `metadataCache.changed` event), with a 100 ms debounce and an HTML diff so the DOM is only touched when output actually changed. The mechanism and its freshness limits are detailed in [KM block rendering flow](km-render-flow.md).

### 3.6 Public API for other plugins

`plugin.api` (on the loaded plugin instance) exposes a stable surface for interop:

| Method | Purpose |
| --- | --- |
| `getPage(ref)` | Resolve any page reference to a Dataview `DvPage`. |
| `getPageInfo(ref)` | `PageInfo`: the `DvPage` plus classification, links, tasks, and frontmatter helpers. |
| `getPageInfoBlock(evt)` | `PageInfoBlock`: `PageInfo` plus the code block's source, container, and render API. |
| `createPageView(view)` | `PageView`: `PageInfo` plus an open `MarkdownView`'s DOM and content structure. |
| `getPath(ref)` | Extract a path from any page reference without querying. |
| `fm.setFmKey / removeFmKey / sortFmKeys` | Curried frontmatter writers bound to a path. |
| `render / format / obsidian / queryHandlers` | Rendering helpers, formatting helpers, the raw Obsidian API surface, and the handler dispatcher. |

See [Page API](page-api.md).

### 3.7 Smaller utilities

- A **`csv` code block processor** that renders CSV blocks as styled tables (with `{£}`-style markers for right-aligned numeric columns).
- **Status bar items** showing how many kinds and types the plugin has discovered.
- A **settings tab** (tag handling, kind folder, default classification, log level, plus stubbed sections — see §6).
- **File-creation magic**: when a note is created whose filename matches the "future classification page" convention (e.g. `"Productivity" as Category for "software"`), the plugin rewrites it into a proper definition note (definition tag, title, `Kind` query block), renames the note to the conventional definition name, and runs the update flow on it with retries.

---

## 4. Architecture at a glance

```mermaid
flowchart TB
    subgraph Obsidian host
        MD[Markdown notes<br/>frontmatter + tags + links]
        MC[Obsidian MetadataCache<br/>tags, resolved links, file events]
    end

    subgraph Dataview plugin
        IDX[Index of DvPages<br/>frontmatter, inlinks/outlinks, tasks]
        DVAPI[Programmatic API<br/>dv.page / dv.pages / renderers]
    end

    subgraph Kind Model plugin
        MAIN[main.ts<br/>lifecycle + wiring]
        READY[deferUntilDataviewReady<br/>readiness gate + task queue]
        CACHE[kindTags / typeTags<br/>kindTagLookup / kindPathLookup]
        PAGE[Page model<br/>DvPage → PageInfo → PageInfoBlock → PageView]
        PARSER[codeblockParser<br/>km blocks]
        HANDLERS[Handlers<br/>createHandlerV2 + registry + ArkType schemas]
        TRACKER[KmBlockTracker<br/>debounced host-file refresh]
        EDITOR[km language<br/>autocomplete + linter]
        API[plugin.api<br/>public interop surface]
        CMDS[commands + settings + file events]
    end

    MD --> MC
    MD --> IDX
    MAIN --> READY --> CACHE
    IDX --> DVAPI
    DVAPI --> PAGE
    DVAPI --> HANDLERS
    PARSER --> HANDLERS
    MC --> TRACKER
    TRACKER --> PARSER
    PAGE --> HANDLERS
    PAGE --> API
    PAGE --> CMDS
    EDITOR --> HANDLERS
```

Key ideas:

- **Everything flows from tags.** The plugin never invents classification; it scans `#kind/...`, `#type/...`, and entity tags, resolves them to definition pages, and derives everything else.
- **Dataview is the data layer.** Lookups, queries, and much of the rendering go through the Dataview API; Obsidian's own MetadataCache is used where freshness matters or Dataview has no equivalent.
- **A readiness gate separates two worlds.** Startup work that needs the Dataview index is queued until it reports ready; UI registration (code block parser, editor extension, commands, settings) happens immediately.

### 4.1 Startup sequence

`src/main.ts` (`KindModelPlugin.onload`):

1. Loads and shapes settings (`loadSettings`, `shapeSettings`); creates the logger.
2. Builds the public API: `this.api = api(this)`.
3. Gets the Dataview API: `this.dv = getAPI(this.app)`.
4. Registers the `csv` block processor and the four Obsidian commands.
5. Defers Dataview-dependent startup via `deferUntilDataviewReady`: builds the tag lists, initializes kind lookups, registers file/editor/tab events, and adds the status bar items.
6. Sets up the KM block auto-refresh tracker, registers the `km` CodeMirror extension, registers the `km` code block processor (with sort order `-100`, ahead of processors using the default order), and adds the settings tab.

`onunload` clears the readiness timers, the task queue, and the block tracker.

### 4.2 Caching layers

The plugin keeps small, purpose-built caches on the plugin instance:

| Cache | Source | Refresh |
| --- | --- | --- |
| `kindTags`, `typeTags` | Obsidian `metadataCache.getTags()` filtered to `#kind/*` and `#type/*` | Rebuilt at startup and when a note gains a kind tag (`on_file_modified` → `refreshTagLists`) |
| `kindTagLookup`, `kindPathLookup` | Kind definition pages, keyed by tag slug and by file path (path, name, frontmatter, definition tag) | Initialized from `settings.kindPaths` (persisted in the plugin data file), then reconciled against the live tag list by `refreshKindLookups`, which appends newly discovered kind definitions and saves them |

These lookups power cheap O(1) checks like "is this a known kind?" and feed the `Kind` autocomplete suggestions.

### 4.3 The page data model: layered views of a note

The plugin represents a page in progressively richer layers, each a thin wrapper over the one below:

```text
DvPage            Dataview's indexed page (path, frontmatter, links, tags, tasks)
  └── PageInfo     + Kind Model classification: pageType, kindTags, kind(s), type(s),
                   categories, subcategories, classifications, inlinks/outlinks split
                   from task references, and frontmatter helpers (setFmKey, ...)
    └── PageInfoBlock  + the km code block's source, container element, component,
                   section info, and render API (what handlers receive as evt.page)
    └── PageView     + an open MarkdownView: DOM entry points and a content structure
                   (frontmatter vs. body, heading sections, Markdoc tree)
```

- `getPage` (src/page/getPage.ts) resolves *any* reference — a string path, a `[[wikilink]]`, a `TFile`, a `DvPage`, an existing `PageInfo` — to a `DvPage` via `dv.page(path)`.
- `getPageInfo` (src/page/getPageInfo.ts) composes the classification API (`getKindTagsOfPage`, `getCategories`, `getSubcategories`, `getClassification`, `getPageType`, `getTypeForPage`, ...) over that `DvPage`. It is the workhorse used by handlers, the update command, and the file events.
- `getPageInfoBlock` (src/page/getPageBlock.ts) and `createPageView` (src/page/createPageView.ts) add the block-level and view-level context respectively.

This layering is deliberate: handlers get exactly the context they need, and the expensive classification work happens once per lookup.

### 4.4 The `km` block pipeline

1. **Registration.** `codeblockParser` (src/events/codeblockParser.ts) registers the `km` processor with Obsidian.
2. **Intake.** Obsidian calls it with the block source, a container element, and a `MarkdownPostProcessorContext` (which names the host file). The processor rejects blocks containing more than one handler invocation with an error callout.
3. **Readiness.** If Dataview is not ready, it shows `Loading...` and queues the block through `deferUntilDataviewReady`; otherwise it proceeds immediately.
4. **Dispatch.** `queryHandlers(p)(event)` (src/handlers/index.ts) returns an array of *all* handler closures. Each handler tests whether the source matches `^Name\((...)\)$` for its own name; the one that matches parses its arguments, runs, and returns `true` (handled), `false` (not this handler), or an `Error`.
5. **Parsing and validation.** Arguments are split into positionals and a trailing options object, then validated. Modern handlers use ArkType schemas for both; legacy handlers use the TypeToken string system (e.g. `"opt(bool)"`), with a hybrid mode for TypeToken scalars + ArkType options. See [KM Parsing and Validation](km-type-guardrails.md).
6. **Rendering.** The handler receives a rich event object — `page` (a `PageInfoBlock`), `scalar`, `options`, `plugin`, `dv`, `createTable` (a table-building factory), `render` (callouts, DOM helpers), and log functions — and renders into the container.
7. **Error path.** If no handler succeeded, the processor renders an error callout: ArkType validation errors are formatted with property/expected/received and spelling suggestions; unknown handlers get the list of available names plus close-match suggestions. A `Notice` is also shown.
8. **Tracking.** The block is registered with `KmBlockTracker` under the host file path for auto-refresh.

### 4.5 Handler infrastructure

- **`createHandlerV2`** (src/handlers/createHandler.ts) is a fluent factory: `.scalarSchema(keys, schema).optionsSchema(schema).handler(fn)`, `.noScalar().optionsSchema(schema).handler(fn)`, or the legacy `.scalar("kind AS string").options({...}).handler(fn)` forms. The same factory wires in page lookup, matching, parsing, error basing, and the event object.
- **The handler registry** (src/handlers/registry.ts) is a name → metadata map (schemas, `acceptsScalars`, description, examples) populated at module load by `registerHandler(...)`. It is the single source of truth for autocomplete content, linter knowledge, and the examples shown in error callouts.
- **ArkType** gives each handler one schema that serves as both runtime validator and TypeScript type, so handler implementations get fully typed `scalar` and `options` values and users get precise error messages.

### 4.6 The refresh subsystem

`KmBlockTracker` (src/events/km-block-refresh.ts) keeps a map of host-file path → registered blocks. On `metadataCache.changed` for a file it:

1. debounces 100 ms per path (a new event resets the timer),
2. skips blocks whose container left the DOM,
3. re-runs the block's saved source through the same handler pipeline into a temporary container,
4. normalizes both HTML outputs (strips `data-*` attributes, collapses whitespace) and replaces the block's DOM only if they differ,
5. unregisters blocks when their rendered element is unloaded, via a `MarkdownRenderChild` tied to the block's Obsidian component.

Important limit: only the **host file's** change event triggers refresh. If a *different* note adds a backlink, this page's `BackLinks` block is not re-rendered until this page (or the app) causes a re-render — and even then, the backlink list comes from Dataview's index, which may not have caught up yet.

### 4.7 Source map

| Directory | Responsibility |
| --- | --- |
| `src/main.ts` | Plugin class, lifecycle, wiring of everything below |
| `src/startup/` | Dataview readiness gate, tag lists, kind-lookup initialization |
| `src/events/` | `km`/`csv` code block processors, block refresh tracker, file/editor/tab/layout event handlers |
| `src/handlers/` | Handler factory, registry, and the eleven handler modules |
| `src/page/` | Page resolution and the layered page model (`getPage`, `getPageInfo`, `getPageBlock`, `createPageView`, kind/type resolution) |
| `src/api/` | The public API surface: classification, frontmatter, rendering, formatting, icons, show/query helpers |
| `src/utils/language/` | The `km` CodeMirror language: parser, autocomplete, linter |
| `src/commands/` | Obsidian command implementations (`update this page`, page-creation stubs) |
| `src/config-ui/` | Settings tab and kind-configuration modal |
| `src/type-guards/` | Runtime type guards (`isDvPage`, `isPageReference`, `isMarkdownView`, ...) used throughout |
| `src/types/` | Shared type definitions (`PageInfo`, `PageType`, `Handler`, settings, Dataview type localizations) |
| `src/helpers/` | Table creation, query-param parsing, suggestions, UI builder, scraping |

### 4.8 Build, deploy, test

- **Build.** Vite bundles `src/` (ESM) to `dist/main.mjs` with `obsidian`, CodeMirror, and similar host-provided modules externalized; `tsup` then converts that to the CommonJS `dist/main.js` that Obsidian loads (per `manifest.json`, `"main": "main.js"`). The `push` script deploys the build into the developer's vault plugin directory; `pnpm dev` watches and re-pushes.
- **Check.** `pnpm typecheck` (tsc), `pnpm lint` (oxlint), `pnpm test` (Vitest).
- **Test setup.** Tests run under Vitest with `obsimian`-based mocks of the Obsidian and `obsidian-dataview` modules (see `test/__mocks__/`), which is also why `src/globals.ts` exposes the host API through lazy getters that tolerate a test environment.

---

## 5. The Dataview relationship in detail

Dataview is not an optional enhancement — it is the plugin's data layer. This section traces exactly how the two interact.

### 5.1 Acquiring the API

- The `obsidian-dataview` npm package (a dev dependency) supplies the `getAPI(app)` helper and the TypeScript types. The *runtime* implementation is the Dataview plugin loaded in the vault.
- At startup, `main.ts` calls `this.dv = getAPI(this.app)`; `src/globals.ts` also carries a typed view of the raw global `DataviewAPI` for reference.
- `getAPI` returns the API only if Dataview is present, so the plugin tolerates its absence structurally but cannot do anything useful without it.

### 5.2 Readiness gating

Dataview's index is built asynchronously after its own plugin loads. Kind Model treats "index initialized" as the only acceptable start condition for data work:

- `deferUntilDataviewReady` (src/startup/runAfterDataviewReady.ts) checks `dv.index.initialized`. If not ready, submitted tasks are pushed onto `plugin.taskQueue`, and a watcher polls every **250 ms** for up to **50 attempts** (~12.5 s). When ready, it flushes the queue; if it times out, it logs an error and gives up.
- `plugin.dvStatus` (`"initializing" | "ready"`) drives the `km` block path: a block rendered before readiness shows `Loading...` and is queued; the queued processing clears the placeholder and renders normally.
- The Dataview-dependent startup work (tag lists, kind lookups, file events, status bar) is all submitted through this gate, so caches are only ever built from a live index.

### 5.3 The exact API surface used

| Dataview API | Where | Used for |
| --- | --- | --- |
| `dv.page(path)` | `getPage`, page-content helpers, render API | Resolving a single page to a `DvPage` |
| `dv.pages("#tag/path")` | `Kind` handler, `Children` handler, kind/type/category page lookups | Tag-based queries — the core of classification resolution (e.g. `dv.pages("#kind/software")` finds the kind definition) |
| `dv.pagePaths(query)` | render API | Path-only query results for rendering |
| `dv.renderValue` / `dv.table` / `dv.list` | render API (`callout`, `table`, `renderValue`, `list`) | Delegating value/table/list rendering to Dataview's renderers, so output matches Dataview's styling |
| `dv.fileLink` / `dv.sectionLink` / `dv.blockLink` | render API | Producing clickable vault links from handler code |
| `dv.date` / `dv.duration` | render API | Parsing date/duration values for display |
| `dv.isDataArray` | render API | Converting Dataview proxy arrays to plain arrays |
| `index.initialized` | readiness gate | Detecting when the index is usable |

Dataview exposes each tag on a page as a same-named field (without the `#`), so tag-based queries can be written either way: `dv.pages("#type/ai")` and `dv.pages("software/category")` are both tag lookups. The handlers use both spellings.

`DvPage` fields consumed by the page model: `file.path`, `file.name`, `file.frontmatter`, `file.tags`, `file.etags` (explicit tags, i.e. those written in the note — the basis of kind detection), `file.aliases`, `file.inlinks`, `file.outlinks`, `file.tasks`, `file.lists`. Inlinks are split into ordinary links and task references (`splitInlinksFromTaskReferences`), which is what lets `BackLinks` filter out links that only appear in completed tasks.

### 5.4 What deliberately does *not* go through Dataview

- **Tag discovery** uses Obsidian's own `metadataCache.getTags()` (`getTagLists`), which is available immediately and needs no index.
- **Link freshness checks** use `metadataCache.resolvedLinks` via `obApp.resolvedLinksFor(path)` / `inlinksFor(path)` — notably the `BackLinks` dedupe filter reads the current page's outgoing links straight from the MetadataCache rather than from Dataview's possibly stale `outlinks`.
- **Frontmatter writes** use Obsidian's `fileManager.processFrontMatter`.
- **File creation/rename** during the definition-note magic uses the Vault API.

### 5.5 Freshness: two caches, two clocks

| Source | Updates when | Used for |
| --- | --- | --- |
| Obsidian `MetadataCache` | Immediately on save | Tag lists, resolved-link dedupe, file events |
| Dataview index | On Dataview's own refresh interval | Page lookups, tag queries, inlinks/outlinks, tasks, frontmatter fields |

Concrete consequence: `BackLinks` gets its candidate list from `page.inlinks` (Dataview) but its dedupe filter from `resolvedLinksFor` (MetadataCache). If another note is edited to link to the current page, Dataview must update its index *and* the host note must re-render before the new backlink appears — and the 100 ms refresh debounce is a debounce, not a guarantee that the index caught up. Full analysis in [KM block rendering flow](km-render-flow.md#data-freshness).

### 5.6 Failure modes

- **Dataview disabled/missing:** `getAPI` yields nothing, the readiness watcher times out after ~12.5 s and logs an error; `km` blocks stay on `Loading...`; the update command and file events (which need `PageInfo`) are inert. The plugin shell (settings, status bar registration, editor extension) still loads. Because `manifest.json` declares no dependency, Obsidian never warns the user — the timeout log and stuck `Loading...` blocks are the only signals.
- **Dataview slow to initialize on a large vault:** blocks rendered early are simply queued; they render when the index finishes.

---

## 6. Current state and known limitations

An honest read of the codebase today:

- **The settings tab is mostly UI scaffolding.** Log level, tag handling, and folder settings persist, but several buttons (add type, URL props, URL patterns, page blocks, most bulk operations) are `console.log` stubs. Kind *discovery* is tag-driven; the tab's kind list is not the source of truth.
- **Two of four commands are stubs.** `create a new (kinded) page` opens a filename modal but does nothing with the result; `add a classification for a (kinded) page` and `add links to (kinded) page` only log the view content. `update this page` is the one fully implemented command.
- **Some accepted options are no-ops.** `Kind`'s `show`, `PageEntry`'s `verbose`, and two of `Journal`'s format options pass validation but do not change output (documented in [KM Query Handlers](km-handlers.md)).
- **Legacy TypeToken support remains.** New handlers should use ArkType; the TypeToken parser is retained for compatibility and has documented limits (no value-type checking for most scalar tokens, permissive treatment of unknown tokens).
- **Unused declarations exist in the type layer.** Frontmatter shapes such as `__reln_0_1` relationship declarations and `__metric_opt` metric declarations are declared in TypeScript but have no runtime reader; the only runtime effect of a kind-adjacent field is `__default_dir`, which influences the directory of generated future-page links. Treat these as dormant, not configurable.
- **Vue is declared but not mounted.** `src/App.vue` and the Vue build wiring exist, but `mount()` in `main.ts` is commented out.
- **`manifest.json` omits the Dataview dependency**, so the prerequisite is enforced by runtime behavior, not by Obsidian.

---

## 7. Where to read next

- [Classification hierarchy](classification-hierarchy.md) — the four-level model and tag patterns.
- [Kinded pages](page-types/kinded-page.md) · [Kind definition pages](page-types/kind-defn-page.md) · [Category and subcategory definition pages](page-types/classification-page.md) · [Type definition pages](page-types/type-defn-page.md) — the page roles, with examples.
- [Types](types.md) — type assignment and inheritance rules.
- [Update command](commands/update-command.md) — exactly what the update command writes.
- [KM Query Handlers](km-handlers.md) — user-facing handler reference; per-handler references under [handlers/](handlers/VideoGallery.md).
- [KM block rendering flow](km-render-flow.md) — render lifecycle, auto-refresh, and data freshness.
- [KM Parsing and Validation](km-type-guardrails.md) — query syntax, editor feedback, and schema conventions for handler authors.
- [Page API](page-api.md) — the interop surface for other plugins.
- [Project Dependencies](dependencies.md) — what each dependency does and how the build externalizes host modules.
