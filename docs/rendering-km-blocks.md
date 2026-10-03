# Rendering `km` Blocks: CodeMirror 6 Tooling and ArkType Schemas

This document explains the two most reusable elements of how Kind Model renders `km` code blocks:

1. **The CodeMirror 6 component** — the editor-side machinery that gives live autocomplete, diagnostics, and quick fixes while a user types a `km` block.
2. **The ArkType schema layer** — the "strong narrow types" that define a handler's parameters once, then serve as the single source of truth for runtime validation, TypeScript types, editor autocomplete, and error messages.

The intended reader has no prior exposure to CodeMirror or Obsidian. Section 1 gives the minimum background needed; sections 2–5 walk through what this repository actually does, how the two elements fit together, and how to reuse the pattern. Sections 6–8 are a critical assessment: what is impressive, what could be done better, and what to build next.

Related documents: [KM Render Flow](km-render-flow.md), [KM Parsing and Validation](km-type-guardrails.md), [KM Query Handlers](km-handlers.md).

## 1. Background: Obsidian, CodeMirror, and the `km` block

### Obsidian in one paragraph

Obsidian is a note-taking application where every note is a plain Markdown file on disk. Plugins are TypeScript classes that Obsidian loads; they receive an API surface (`app`) for reading and manipulating files, the editor, and the rendered page. A plugin can contribute:

- **Editor extensions** — behavior injected into the text editor while the user is typing (`Plugin.registerEditorExtension`).
- **Markdown post-processors** — code that replaces the output of a specific fenced code block with generated HTML when Obsidian renders the page (`Plugin.registerMarkdownCodeBlockProcessor`).

That distinction — *the source you are typing* versus *the HTML Obsidian renders from it* — is the foundation of everything in this document. Kind Model does useful work on **both** surfaces of the same `km` block.

### CodeMirror 6 in one paragraph

Obsidian's Markdown editor is a [CodeMirror 6](https://codemirror.net/) instance. CodeMirror 6 is a modular text editor framework in which functionality is composed from small units called **extensions**. The extension kinds this document uses:

| Concept | What it is | Where it appears here |
| --- | --- | --- |
| `Extension` | Any composable unit: an array, or an object with an `extension` property | what `registerEditorExtension` accepts |
| `LanguageSupport` | A bundle of a syntax parser (a Lezer `Language`) plus supporting extensions. Has an `.extension` property, so it *is* an `Extension` | `km_lang` |
| `CompletionSource` | A function `(context) => CompletionResult \| null` that supplies autocomplete options for the cursor position | `kmCompletions` |
| `linter` | A factory producing an extension whose callback `(view) => Diagnostic[]` runs (debounced) on edits; diagnostics render as wavy underlines with hover tooltips and optional quick-fix actions | `kmLinter` |
| `Diagnostic` | One finding: `from`/`to` character offsets, `severity`, `message`, and `actions` (each action can dispatch an edit) | linter output |

Key facts about how Obsidian exposes CodeMirror:

- `registerEditorExtension(ext)` adds `ext` to **every** Markdown editor view. There is no "register this only for code blocks of language X" hook — plugins that provide per-language editor behavior (including this one) register globally and **self-scope at runtime** by inspecting the document and cursor position.
- `registerMarkdownCodeBlockProcessor("km", fn)` hooks the *rendered* side: when Obsidian renders a ```` ```km ```` fenced block into the reading view or live-preview HTML, `fn(source, el, ctx)` is called and may fill `el` with arbitrary HTML.

### What a `km` block is

A fenced Markdown block whose info string is `km`, containing exactly one handler call:

````markdown
```km
BackLinks({ dedupe: false, exclude: "software" })
```
````

The text inside the fence is **not** JavaScript. It is a small query language: `HandlerName(positional args..., { options hash })`, where option values follow JSON syntax (unquoted option keys are accepted and converted). The plugin parses that text, validates it against the handler's declared schema, and renders the result (usually a table of pages) into the block's container.

## 2. What this repository does

The same `km` block travels two independent paths. They share no code except the **handler registry** and the **ArkType schemas**.

```mermaid
flowchart LR
    subgraph src [Source surface — user is typing]
        T[User edits a note] --> CM[CodeMirror 6 editor]
        CM --> KML[km_lang extension<br/>km_lang.ts]
        KML --> AC[autocomplete<br/>autocomplete.ts]
        KML --> LINT[linter<br/>km-linter.ts]
        AC & LINT --> CTX[km-parser.ts<br/>position context scanner]
    end

    subgraph reg [Shared core]
        REG[(handler registry<br/>registry.ts)]
        SCHEMA[ArkType schemas<br/>e.g. BackLinks.ts]
        SCHEMA --> REG
    end

    CTX --> REG

    subgraph out [Rendered surface — Obsidian is rendering]
        R[Obsidian renders page] --> CB[codeblockParser.ts<br/>registerMarkdownCodeBlockProcessor]
        CB --> DISP[queryHandlers dispatch<br/>handlers/index.ts]
        DISP --> PARSE[parseQueryParamsWithArkType<br/>helpers/parseParams.ts]
        PARSE --> H[handler renders HTML<br/>into the block container]
        PARSE --> ERR[error callout<br/>error-display.ts]
    end

    REG -. options keys, types, descriptions,<br/>examples .-> AC
    REG -. valid names, valid keys .-> LINT
    SCHEMA --> PARSE
```

### The render path (read surface)

1. `codeblockParser(p)` registers a processor for the `km` language with sort order `-100` (`src/events/codeblockParser.ts:171`).
2. When Obsidian renders a `km` block, the callback runs: it rejects blocks containing more than one handler invocation, shows `Loading...` if the Dataview index is not ready yet (deferring via `deferUntilDataviewReady`), and then dispatches the block to all handlers via `p.api.queryHandlers(event)` (`src/handlers/index.ts:37`).
3. Each handler is a self-asserting function: it regex-matches the block source against `^\s*HandlerName\s*\(([\s\S]*)\)\s*$` and, if it matches, parses and validates the arguments, then renders into the container. If no handler succeeds, an error callout is rendered in place of the output (`src/events/codeblockParser.ts:183`).
4. After rendering, the block is registered with `KmBlockTracker` (`src/events/km-block-refresh.ts`), which re-runs the block with fresh data when the host file's metadata changes (100 ms debounce, DOM replaced only if normalized HTML changed). See [KM Render Flow](km-render-flow.md).

### The edit path (source surface)

1. On plugin load, `this.registerEditorExtension(km_lang(this))` (`src/main.ts:125`) installs the `km` language model into every Markdown editor.
2. `km_lang` (`src/utils/language/km_lang.ts:22`) builds a `LanguageSupport` from the TypeScript/JavaScript grammar plus two extensions: the autocomplete source and the linter.
3. Both extensions operate **only inside ```` ```km ```` fences**, detected by scanning the document text (details in section 3). Outside a `km` fence they return nothing.

### The registry: the glue

`src/handlers/registry.ts` is a module-level `Map<string, HandlerRegistryEntry>` that handlers populate at module load time via `registerHandler(...)`. An entry holds:

```ts
interface HandlerRegistryEntry<TScalar, TOptions> {
  name: string;                      // "BackLinks"
  scalarSchema: Type<TScalar> | null; // ArkType schema for positional args
  optionsSchema: Type<TOptions> | null; // ArkType schema for the options hash
  acceptsScalars: boolean;
  description: string;               // shown in completion tooltips
  examples: string[];                // shown in tooltips and error callouts
}
```

Everything on the edit path — handler-name suggestions, option-key suggestions, linter validity checks, "did you mean" spelling suggestions — reads from this registry. The registry is what lets the editor tooling know about handlers **without** importing handler implementations: only the schemas and metadata cross the boundary.

## 3. Element one: the CodeMirror 6 component

### 3.1 Composition

`km_lang` is the composition root (`src/utils/language/km_lang.ts`):

```ts
export function km_lang(plugin: KindModelPlugin) {
  const js = javascript({ jsx: false, typescript: true });
  return new LanguageSupport(js.language, [km_autocomplete(plugin), km_linter()]);
}
```

Two things to notice:

- The `km` block's contents are lexed and highlighted as **TypeScript** (the grammar is only for tokenization/highlighting; no type-checking of user code is involved). This buys syntax highlighting for free instead of writing a parser.
- The function returns a `LanguageSupport`, and Obsidian's hook accepts a CM6 `Extension`. This is not an accident: the CM6 `Extension` type is `{ extension: Extension } | readonly Extension[]`, and `LanguageSupport` exposes `extension = [language, support]` (`@codemirror/language`). So a `LanguageSupport` is structurally a valid extension, and CM6 flattens it when building the editor state.

Because `registerEditorExtension` is editor-wide, the extensions are installed in **every** Markdown editor and must scope themselves. They do so with a fence detector:

```ts
// km-linter.ts / autocomplete.ts
const regex = /```km[ \t]*\r?\n([\s\S]*?)(?:```|$)/g;
```

`findKmCodeblocks(doc)` (linter) and `findKmCodeblockAtPosition(doc, pos)` (autocomplete) walk this regex over the document text to locate `km` fences and the character offset of their content. The linter maps per-block offsets back into document coordinates so diagnostics land on the right characters.

### 3.2 Shared context scanner

`src/utils/language/km-parser.ts` implements `parseKmContext(text, cursorPos)`, a hand-rolled scanner over the text from the start of the line to the cursor. It tracks parenthesis/brace depth and string state (single, double, template, with escapes) and reports:

- `handlerName` — the leading identifier, e.g. `BackLinks`
- `isInsideParens`, `isInsideOptionsHash` — where the cursor sits
- `currentOptionKey` — the key being typed
- `isInsideString`
- `scalarArgs` — the positional arguments, split on commas that respect string literals

This one scanner serves both consumers, which keeps autocomplete and the linter consistent about "where am I in the query".

### 3.3 Autocomplete

`kmCompletions` (`src/utils/language/autocomplete.ts:290`) is a `CompletionSource` registered as the **override** completion source:

```ts
export function km_autocomplete(plugin: KindModelPlugin) {
  return autocompletion({
    override: [kmCompletions(plugin)],
    activateOnTyping: true,
    activateOnCompletion: () => true,
    defaultKeymap: true,
  });
}
```

It returns `null` outside a `km` fence, and inside one it layers suggestions by context:

| Cursor position | Suggestion source |
| --- | --- |
| Start of line / partial PascalCase word | All registered handler names. Each completion's `info` panel renders the handler's description and examples (built as a DOM node, `createHandlerInfo`); accepting inserts `HandlerName()` |
| Inside the options hash, typing a key | Option keys **derived from the handler's ArkType options schema**, with the value type as the detail text and `(optional)` for `?` keys; required keys are ranked above optional ones (`boost`) |
| After a colon (expecting a value) | `true` / `false` (generic — see section 7) |
| `Kind` handler, first positional arg | Kind names extracted from the plugin's cached `#kind/...` tag list — **data-driven suggestions from the vault itself** |
| `Kind` handler, second/third positional arg | Categories / subcategories under the kind (or category) parsed from the arguments already typed |

The `Kind` case is the most interesting: the completion list is not static. It reads `plugin.kindTags` (populated at startup from the vault's tag index) and walks the `Type > Kind > Category > SubCategory` hierarchy, so the suggestions reflect what actually exists in the user's vault.

### 3.4 Linter

`km_linter` (`src/utils/language/km-linter.ts:420`) is a CM6 `linter` with a 300 ms debounce. For each `km` block it produces `Diagnostic`s:

- **Unbalanced brackets** — a bracket/brace/stack scan that respects string literals (`findUnbalancedBrackets`).
- **Unknown handler name** — checked against the registry; close misspellings (Levenshtein distance ≤ 3) get a "Did you mean …?" message **and a quick fix**: the diagnostic's `actions` carry a function that dispatches the rename edit (`view.dispatch({ changes: { from, to, insert } })`).
- **Unknown option key** — checked against the keys extracted from the handler's options schema, again with spelling suggestion + quick fix.
- **Positional args where none are allowed** — e.g. `BackLinks("x")` when `acceptsScalars: false`.

The linter is deliberately an *editing aid*, not the validator of record: it does not check value types or required-argument counts. Those are enforced at render time (sections 4 and 5), which is a deliberate separation that has trade-offs discussed in section 7.

## 4. Element two: ArkType as the single source of truth

### 4.1 What ArkType gives you

[ArkType](https://arktype.io/) is a runtime type library: you write a type expression as a value, and the same value gives you (a) a validating/constructing function, (b) a precise TypeScript type via `.infer`, (c) a readable type expression via `.expression`, and (d) structured, path-carrying errors on failure.

```ts
import { type } from "arktype";

const BackLinksOptionsSchema = type({
  "+": "reject",                  // reject unknown keys (strict)
  "ignoreTags?": "string[]",
  "dedupe?": "boolean",
  "exclude?": "string | string[]",
  "excludeCompletedTasks?": "boolean",
});

type BackLinksSchemaOptions = typeof BackLinksOptionsSchema.infer;
// { ignoreTags?: string[]; dedupe?: boolean; exclude?: string | string[]; excludeCompletedTasks?: boolean }
```

The "narrow types" in the title refer to the first use: a `km` block's arguments arrive as the output of `JSON.parse` — `unknown`. Calling the schema on that unknown value either **narrows it to the exact object type above** (success) or yields `type.errors` (an iterable of `{ message, path, expected, actual }`). The handler implementation therefore never touches `any` or unvalidated data:

```ts
const result = BackLinksOptionsSchema(rawOptions);
if (result instanceof type.errors) { /* structured failure */ }
// result is BackLinksSchemaOptions from here on
```

### 4.2 The fluent builder

`createHandlerV2` (`src/handlers/createHandler.ts:621`) threads the schema's inferred type through the handler signature:

```ts
export const BackLinks = createHandlerV2("BackLinks")
  .noScalar()
  .optionsSchema(BackLinksOptionsSchema)      // TOptions inferred from the schema
  .handler(async (evt) => {
    const { options } = evt;
    options.dedupe;        // boolean | undefined — checked by tsc
    options.exclude;       // string | string[] | undefined
    // options.bogus       // compile error
    return true;
  });
```

The available shapes:

| Builder path | Meaning |
| --- | --- |
| `.noScalar().optionsSchema(s).handler(fn)` | no positional args; options validated by `s` |
| `.scalarSchema(["kind", "category"], s).optionsSchema(o).handler(fn)` | positional args mapped to schema keys, then validated by `s` |
| `.scalar("kind AS string").options({ dedupe: "opt(bool)" }).handler(fn)` | legacy TypeToken strings (still supported) |
| `.scalar("kind AS string").optionsSchema(s).handler(fn)` | hybrid: legacy positional tokens, ArkType options |

At runtime, the matching parse path is `parseQueryParamsWithArkType` (`src/helpers/parseParams.ts:260`): it converts the argument text to JSON (unquoting option keys), splits positional args from the terminal options object, maps positionals to the declared scalar keys, and validates both halves against the schemas, returning a `KindError` with the ArkType error details on failure.

### 4.3 The legacy TypeToken system

Before ArkType, handlers declared parameters as string tokens — `"opt(bool)"`, `"array(string)"`, `"enum(a,b,c)"`, `"string|array(string)"` — parsed by a hand-written validator (`parseQueryParams`, `src/helpers/parseParams.ts:96`). It worked but had known limits, documented in [KM Parsing and Validation](km-type-guardrails.md):

- No path information for nested errors; shallow array validation (element types not checked).
- Scalar value checking was partial (only plain `string` scalars type-checked; `number`, `bool`, `enum` scalars were not).
- Unions were expressible at runtime but not in the token's compile-time type, requiring casts.

The common mappings used when converting to ArkType:

| TypeToken | ArkType |
| --- | --- |
| `string` | `string` |
| `bool` | `boolean` |
| `opt(string)` | `string` on a key named `"name?"` |
| `array(string)` | `string[]` |
| `enum(S,M,L)` | `'S' \| 'M' \| 'L'` |
| `string\|array(string)` | `string \| string[]` |

Optionality moves from a value wrapper (`opt(...)`) to the key (`"dedupe?"`), and strictness is opt-in via `"+": "reject"`, since ArkType accepts undeclared object keys by default.

## 5. Reusing type information for validation and autocomplete in the Obsidian editor

This is the heart of the design: **one schema object feeds four consumers**.

```mermaid
flowchart TB
    S[type({...}) ArkType schema<br/>defined in the handler module]
    S --> REG[registerHandler entry<br/>registry.ts]
    S --> INFER[.infer → TypeScript types<br/>handler implementation]
    S --> VALID[parseQueryParamsWithArkType<br/>render-time validation]
    REG --> AC[autocomplete options<br/>keys, types, optionality]
    REG --> LINT[linter diagnostics<br/>valid names, valid keys]
    REG --> UI[error callouts & tooltips<br/>descriptions, examples]
    VALID --> UI
```

### 5.1 How each consumer extracts information

| Consumer | How it reads the schema |
| --- | --- |
| **TypeScript types** (handler body) | `typeof Schema.infer`, threaded through `createHandlerV2`'s generics |
| **Render-time validation** | Calls the schema function on parsed JSON; on failure, maps `errors` to a `KindError` and `formatArkTypeErrors` (`src/handlers/error-display.ts:98`) renders Problem / Expected / Received / At per error, adds a Levenshtein "Did you mean" for unknown keys, and appends the registry's examples |
| **Autocomplete** | `getSchemaOptionKeys` (`src/utils/language/autocomplete.ts:48`) inspects `schema.internal.structure` (ArkType's internal property map) to get key names, optionality (`?` suffix), and each value's `expression` for the detail text |
| **Linter** | `getValidOptionKeys` (`src/utils/language/km-linter.ts:85`) uses the same `internal.structure` walk; `getHandlerOptionKeys` in `registry.ts:154` is a third variant that regex-parses `schema.expression` |

The registry entry (`name`, schemas, `acceptsScalars`, `description`, `examples`) is what makes the *editor* side possible at all. Without it, a handler still renders, but has no completions, no inline diagnostics, and no examples in error callouts.

### 5.2 Vault-data-driven completion

Schema-driven completion only gets you static keys. The `Kind` handler extends the pattern with **data-driven** completion: the completion source holds a closure over the plugin instance, so it can consult live vault state (`plugin.kindTags`) and offer hierarchical kind → category → subcategory values that exist in the user's actual notes. The same closure pattern is how any handler can offer vault-aware suggestions (e.g. valid page paths, valid tags, valid property names).

### 5.3 Recipe: reproducing this in your own Obsidian plugin

1. **Pick a fenced language** and register a render processor: `registerMarkdownCodeBlockProcessor("mylang", cb)`.
2. **Define parameter schemas as values**: one `type({...})` for positional args (if any), one for the options hash, with `"+": "reject"` for strictness.
3. **Self-register metadata** in a module-level registry at import time — name, schemas, `acceptsScalars`, description, examples. Ensure the handler module is actually imported at plugin load (side-effect registration requires the import to run).
4. **Build one `LanguageSupport`** bundling a grammar for highlighting (reusing `javascript({typescript: true})` is the cheap option) plus:
   - an `autocompletion({ override: [source] })` extension whose source (a) detects that the cursor is inside your fence, (b) parses the line context with a small depth/string scanner, and (c) emits handler-name, option-key, and value completions read from the registry;
   - a `linter((view) => diagnostics, { delay })` extension that runs the same context logic and emits `Diagnostic`s (with `actions` for quick fixes) for unknown names/keys and bracket errors.
5. **Register once**: `this.registerEditorExtension(new LanguageSupport(lang, [autocompleteExt, lintExt]))`.
6. **Validate at render time** with the same schema the editor reads, and render structured errors (expected/received/path) in a callout — so the inline diagnostic and the render-time error can never disagree about what is valid.
7. **Keep the linter cheap and the renderer authoritative.** The linter runs on every edit (debounced) in every open editor; expensive semantic checks belong in the render path.

## 6. What is impressive

- **One value, four jobs.** The ArkType schema is simultaneously the validator, the type, the autocomplete data source, and the error-message content. There is no second place to update when a handler gains an option — no drift between "what the editor suggests" and "what the renderer accepts", which is the classic failure mode of hand-rolled editor tooling.
- **IDE-quality feedback for a language that doesn't exist.** `km` is not a CodeMirror language; it is a query language inside a fence inside Markdown. The plugin still delivers completion with rich info panels, hover diagnostics, "did you mean" spelling suggestions, and one-click quick fixes — for a user-facing DSL, in a personal notes app.
- **Solving the scoping problem pragmatically.** Obsidian offers no per-code-block editor hook, so the extensions register globally and self-scope with fence detection plus a shared position-context scanner. The scanner is small, hand-rolled, string/escape-aware, and shared by both consumers — a tidy answer to an awkward platform gap.
- **Data-driven, vault-aware completions.** Suggesting kinds, categories, and subcategories from the vault's live tag index (with the hierarchy walked level by level as the user types `Kind("software", "…")`) goes beyond schema introspection: the editor adapts to the user's data.
- **Errors as a first-class product.** Render-time failures show Problem / Expected / Received / At, a spelling suggestion, and the handler's examples — all generated from the same registry that powers autocomplete. The user is never left with a bare "invalid parameters".
- **Clean seam between the two surfaces.** Editor tooling (CM6) and rendering (post-processor) share only the registry and schemas. Either side could be removed without breaking the other, and legacy TypeToken handlers degrade gracefully (no schema ⇒ no editor suggestions, but rendering still works).
- **A consistent architectural voice.** Curried higher-order functions (`functionName(plugin)(args)`), a fluent builder with generics that preserve inference end-to-end, and a registry populated by self-registration — the same compositional style that makes the handler layer pleasant is what makes the tooling layer possible.

## 7. What could be done better

- **Schema introspection leans on ArkType internals.** Three different code paths extract option keys: `getSchemaOptionKeys` (autocomplete) and `getValidOptionKeys` (linter and error-display) read `schema.internal.structure` — an unexported, version-fragile property — while `registry.ts`'s `getHandlerOptionKeys` regex-parses `schema.expression`. One of these will break on an ArkType upgrade before the others. Consolidate into a single, tested introspection module, or move to a stable interchange format: the official `arktype-json-schema` adapter can emit JSON Schema from any `type(...)`, which is a documented contract and would drive completion, linting, and docs generation uniformly.
- **The linter is line-oriented; the parser is block-oriented.** The linter splits each block into lines and validates each line independently (`km-linter.ts:428`), so a multi-line invocation only gets per-line diagnostics, and a nested `{` inside a string or an option value can confuse the regexes (`/\{([^}]*)\}?/`). The render parser handles the whole block. The linter should parse the whole block (the `jsObjectToJson` + `JSON.parse` path already exists) and map ArkType error paths back to character offsets, so inline diagnostics are 1:1 with render-time validation — including value-type errors like `dedupe: "false"`, which today are only caught at render time.
- **Fence detection is a regex over raw document text.** It rescans the whole document on every lint pass and every completion request (O(document) with a 300 ms debounce — noticeable on large notes), and it can misbehave on nested fences (a ```` ```md ```` block quoting a `km` example), indented code, or the empty-block edge case where `fullMatch.indexOf("")` yields a wrong `contentStart`. The robust version uses the Lezer syntax tree already in `view.state`: find the enclosing `code` node and check its info string — which also fixes the scoping story (see next point).
- **Global registration has side effects worth understanding.** The `javascript({ typescript: true })` grammar and the `autocompletion({ override: [...] })` extension are installed in *every* Markdown editor. The `override` replaces the editor's default completion source; since `kmCompletions` returns `null` outside `km` fences, completions elsewhere in the editor (other code blocks, and possibly Obsidian's own sources, depending on how they register) are suppressed. `activateOnCompletion: () => true` further forces the popup aggressively. Scope the override to `km` fences (pass through to the default source otherwise), and consider whether the global TS grammar is wanted or an accidental byproduct.
- **The registry is a manual second step.** A handler must be created *and* registered separately; forgetting the registration silently strips editor tooling while rendering keeps working. The fluent builder could call `registerHandler` itself (deriving `name`, schemas, and `acceptsScalars` from the builder calls), or at minimum a test could assert that every exported handler has a registry entry.
- **Duplication.** `levenshteinDistance`/`suggestClosest` exist in both `km-linter.ts` and `error-display.ts`; fence detection is duplicated between the linter and autocomplete; the `findKmCodeblocks` `contentStart` computation is copy-pasted. A small shared `km-introspect` module would remove all of it.
- **Leftover debug logging.** `autocomplete.ts` contains several `console.log("[KM Autocomplete] …")` calls that run on every completion request; route these through the plugin logger behind the existing `log_level` setting or remove them.
- **No tests for the language layer.** `test/` covers `parseParams` and the ArkType schema utilities, but `km-parser`, the linter, and the completion source are pure functions (or trivially mockable) and untested — they are the highest-value units to cover, since they encode the `km` grammar's edge cases.
- **Finish the TypeToken migration.** Most handlers still use the legacy or hybrid path; the legacy scalar checking is partial (documented). Moving the remaining handlers to `createHandlerV2` + ArkType would delete an entire parallel validation implementation.

## 8. Where to go next

**Editor features**

- **Schema-driven snippets.** Completion `apply` currently inserts `HandlerName()`. Generate an options skeleton from the schema — `BackLinks({ dedupe: , exclude: })` with the cursor on the first value, required keys first — and offer it as a distinct snippet completion.
- **Real value completions.** After a colon, suggest values from the option's actual type: enum members from `'ASC' | 'DESC'` schemas, booleans for booleans, and for `string[]` a multi-insert experience. Today every value position offers only generic `true`/`false`.
- **Hover tooltips** (`hoverTooltip` extension): show the handler's description, schema, and examples when hovering a handler name — the data already exists in the registry.
- **Docs navigation.** Add a `docsPath` to registry entries; a "go to definition"-style command (or clicking a diagnostic) opens the handler's documentation page.
- **A real `km` grammar.** A small custom Lezer grammar (handler names, option keys, strings, punctuation) would replace the TS-grammar stand-in, give `km` blocks their own syntax highlighting, make fence detection a syntax-tree query (fixing section 7's robustness issues), and keep the global registration side-effect-free.

**Vault-level features**

- **Semantic linting.** The plugin already knows the vault's kinds, tags, and pages. The linter (or a render-time check) could flag `Kind("softwar")` as an unknown kind, or `exclude: "hardware"` when no `hardware` pages exist — validations no generic tool can perform.
- **Vault-wide health check.** A command that runs the render-time parser against every `km` block in the vault and reports errors (with file/line), turning the plugin's validator into a CI-like linter for the notes themselves.
- **"Insert `km` block" command.** Create a fenced block with a schema-generated skeleton and trigger completion — lowering the barrier for new handlers.

**Ecosystem features**

- **JSON Schema export and docs generation.** Emit JSON Schema (via the official adapter) and generate `docs/km-handlers.md` from the registry, so user documentation can never drift from the schemas.
- **AI-assisted block authoring.** ArkType's `.expression` (or emitted JSON Schema) is a compact, precise description of each handler's parameters — exactly the kind of structured context to embed in a prompt for an AI assistant that writes or fixes `km` blocks for the user. The registry would be the assistant's tool manifest.
- **Typed registry.** Have `registerHandler` (or a `defineHandler` wrapper) take the schema and derive the entry's types from it, so the registry cannot drift from the schema it declares.

## References

| File | Role |
| --- | --- |
| `src/main.ts:125` | Registers the CM6 extension and the `km` processor at load |
| `src/utils/language/km_lang.ts` | Composes `LanguageSupport` (grammar + autocomplete + linter) |
| `src/utils/language/km-parser.ts` | Shared cursor-context scanner for `km` lines |
| `src/utils/language/autocomplete.ts` | Context-aware completion source (schema-driven + vault-driven) |
| `src/utils/language/km-linter.ts` | Debounced linter: brackets, names, keys, quick fixes |
| `src/handlers/registry.ts` | Self-populating registry consumed by all editor tooling |
| `src/handlers/createHandler.ts` | Fluent builder threading ArkType inference into handlers |
| `src/helpers/parseParams.ts` | Argument parsing; ArkType render-time validation |
| `src/handlers/error-display.ts` | Structured error callouts with suggestions and examples |
| `src/events/codeblockParser.ts` | `km` render processor and outcome handling |
| `src/events/km-block-refresh.ts` | Host-file-change auto-refresh of rendered blocks |

External: [CodeMirror 6 documentation](https://codemirror.net/6/docs/), [`@codemirror/autocomplete`](https://codemirror.net/6/docs/ref/#autocomplete.autocompletion), [`@codemirror/lint`](https://codemirror.net/6/docs/ref/#lint.linter), [ArkType](https://arktype.io/), [Obsidian plugin API — `registerEditorExtension` / `registerMarkdownCodeBlockProcessor`](https://docs.obsidian.md/Developer/reference/plugins).
