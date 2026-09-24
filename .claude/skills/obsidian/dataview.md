# Dataview Research Context

> Last verified: 2026-09-23
>
> Repository: https://github.com/blacksmithgu/obsidian-dataview
>
> Documentation: https://blacksmithgu.github.io/obsidian-dataview/
>
> License: MIT
>
> Primary author: Michael Brenan (`blacksmithgu`)

## Purpose of this document

This document summarizes the current state and architecture of the Obsidian Dataview plugin with particular emphasis on:

- Dataview as an indexing/query dependency for other Obsidian plugins
- the public and semi-public indexing/query API surface
- typing quality
- indexing and caching behavior
- rendering versus data/query concerns
- maintenance status
- relationship to Datacore and Obsidian Bases
- considerations for migrating existing plugins away from Dataview

The intended downstream use is technical analysis by an agent. Verify implementation details directly against the checked-out repository before making architectural decisions.

---

# Executive summary

Dataview is a mature Obsidian plugin providing:

1. an in-memory metadata index over an Obsidian vault;
2. a query engine and Dataview Query Language (DQL);
3. a JavaScript API;
4. rendering support for tables, lists, tasks, calendars, inline values, etc.;
5. TypeScript interfaces usable by other plugins.

Dataview remains functional and extremely widely used, but active development has effectively stopped.

As of 2026-09-23:

- latest commit on `master`: **2025-04-08**
- latest GitHub release: **0.5.70**, released 2025-04-07 by `holroy`
- current Obsidian Community Plugins version: **0.5.68**
- repository `package.json`: **0.5.70**
- repository is **not archived**
- license is **MIT**
- Dataview is not listed by Obsidian as deprecated or removed

The discrepancy between GitHub 0.5.70 and the Community Plugins version 0.5.68 should be treated as a packaging/release-state fact worth investigating if distribution compatibility matters.

Michael Brenan's last GitHub Dataview release was **0.5.67 on 2024-06-20**. Later releases were handled by community maintainer `holroy`.

Datacore is Michael Brenan's explicitly described successor/re-imagining of Dataview.

There is no broadly recognized community fork that has replaced Dataview as the canonical implementation.

---

# Relationship to Obsidian Bases

Do **not** assume that Obsidian Bases caused Dataview development to stop.

Timeline:

- Michael's last Dataview release: June 2024
- community maintenance continued into April 2025
- Obsidian Bases first appeared in Obsidian 1.9 early access: May 21, 2025
- Bases became public in Obsidian 1.9: August 18, 2025

Therefore Dataview's development slowdown predates Bases.

Bases overlaps with many common Dataview use cases, especially:

- file-level metadata
- YAML/frontmatter properties
- filtering
- sorting
- grouping
- tabular views
- editable database-style views

Bases does **not** map directly onto all Dataview capabilities, particularly:

- Dataview inline fields (`key:: value`)
- task/list-item-oriented querying
- arbitrary DataviewJS computation
- the Dataview plugin API used as an index by third-party plugins

For plugin migration work, Datacore is a more direct architectural comparison than Bases.

---

# Implementation language and typing

Dataview is **not a JavaScript codebase internally**.

It is predominantly TypeScript.

Its `tsconfig.json` includes:

```json
{
  "allowJs": false,
  "noImplicitAny": true,
  "strictFunctionTypes": true,
  "strictNullChecks": true,
  "noImplicitReturns": true,
  "noImplicitThis": true,
  "noUnusedLocals": true
}
```

Therefore the implementation was written under reasonably strict TypeScript compiler settings.

However, the public data model often feels weakly typed because many APIs expose structurally broad objects.

Examples from `DataviewApi`:

```ts
page(
  path: string | Link,
  originFile?: string
): Record<string, Literal> | undefined;
```

```ts
pages(
  query?: string,
  originFile?: string
): DataArray<Record<string, Literal>>;
```

There are also deliberately broad APIs such as:

```ts
array(raw: unknown): DataArray<any>
```

and APIs that expose arbitrary values as `Literal`.

The practical distinction is:

> Dataview is a strictly compiled TypeScript implementation exposing a comparatively JavaScript-shaped/dynamic data API.

This is important when comparing it with Datacore.

---

# Published package and plugin integration

Dataview publishes a TypeScript-consumable package:

```text
obsidian-dataview
```

The repository `package.json` exposes:

```json
{
  "main": "lib/index.js",
  "types": "lib/index.d.ts"
}
```

Third-party plugins can obtain the live API via:

```ts
import { getAPI } from "obsidian-dataview";

const api = getAPI(app);
```

The plugin also publishes a global:

```ts
window.DataviewAPI
```

Internally Obsidian plugins can access roughly:

```ts
app.plugins.plugins.dataview.api
```

Do not unnecessarily depend on undocumented object paths where the supported `getAPI()` route suffices.

---

# Exported indexing types

The library entry point exports several important index-facing types:

```ts
FullIndex
PrefixIndex
IndexMap
PageMetadata
ListItem
```

along with serialized Markdown types:

```ts
SMarkdownPage
SListEntry
STask
```

and query/parser types:

```ts
Query
QUERY_LANGUAGE
ExpressionLanguage
EXPRESSION
```

This means Dataview was intentionally made consumable by other plugins, including direct use of query AST/types.

The changelog for 0.5.32 explicitly describes an effort to improve the plugin API so other plugins could use:

- Dataview queries programmatically
- DataviewJS functionality
- internal types
- Dataview's in-memory index

The author stated a performance goal of keeping most API/index queries below roughly 10 ms.

Treat that as an historical design goal, not a guaranteed benchmark.

---

# High-level internal architecture

A useful conceptual model is:

```text
Obsidian vault
     |
     v
Markdown/frontmatter/list/task parsing
     |
     v
PageMetadata / ListItem model
     |
     v
FullIndex
     |
     +--> page/tag/path/link/etc. indexes
     |
     v
DQL source/query resolution
     |
     v
query execution
     |
     +--> serialized result objects
     |
     +--> DataArray API
     |
     v
rendering layer
```

The plugin class owns a:

```ts
public index: FullIndex;
public api: DataviewApi;
```

and initializes the index approximately as:

```ts
FullIndex.create(app, pluginVersion, refreshCallback)
```

The external `DataviewApi` receives the same `FullIndex`.

This means the indexing subsystem and rendering subsystem are conceptually distinct even though the repository packages them together.

---

# Index lifecycle and events

Dataview exposes metadata lifecycle events through Obsidian's `MetadataCache`.

Important events include:

```text
dataview:index-ready
dataview:metadata-change
```

Third-party plugins can register against these events.

Example pattern:

```ts
plugin.registerEvent(
  plugin.app.metadataCache.on(
    "dataview:index-ready",
    () => {
      // index ready
    }
  )
);
```

and:

```ts
plugin.registerEvent(
  plugin.app.metadataCache.on(
    "dataview:metadata-change",
    (type, file, oldPath?) => {
      // update dependent state
    }
  )
);
```

A migration effort should map these semantics to any replacement index engine.

Important cases to test:

- initial index readiness
- file creation
- modification
- deletion
- rename/move
- metadata-only change
- task changes
- inline field changes

---

# Persistence and startup indexing

Dataview introduced IndexedDB-backed metadata caching in the 0.5.19 era.

The changelog states that Dataview caches file metadata so repeat startup can avoid expensive full parsing and achieve very fast first usable rendering.

A plugin-version change can invalidate/rebuild the cache.

This distinction is important:

```text
cold parse/index
    !=
warm startup from cached metadata
    !=
query execution against the in-memory index
```

Any benchmark against Datacore or a replacement engine must measure these independently.

Do not describe Dataview as simply reparsing the entire vault from scratch every time Obsidian launches.

---

# Indexed content

Dataview indexes both explicit and implicit metadata.

Important explicit sources include:

```text
YAML/frontmatter fields
inline fields: key:: value
bracketed inline fields: [key:: value]
```

Important implicit data includes:

```text
file metadata
tags
links
outlinks
list items
tasks
dates
file timestamps
paths
etc.
```

Dataview's inline-field support is particularly important because it requires parsing information not necessarily represented in Obsidian's normal property model.

This is a significant migration-compatibility requirement.

---

# Page data model

The high-level API serializes pages into broadly typed objects:

```ts
Record<string, Literal>
```

with implicit file metadata exposed under:

```ts
page.file
```

Typical usage:

```ts
dv.pages("#project")
```

returns:

```ts
DataArray<Record<string, Literal>>
```

This model is ergonomic for JavaScript but sacrifices compile-time semantic specificity.

For example TypeScript does not naturally know whether an object is specifically:

- a task
- a section
- a page
- a list item

to the degree Datacore's newer domain model does.

---

# DataArray

Dataview's `DataArray` is a major convenience abstraction.

It supports operations resembling fluent collection processing:

```ts
where()
filter()
map()
flatMap()
sort()
groupBy()
distinct()
limit()
```

Typical DataviewJS code:

```ts
dv.pages("#project")
  .where(p => p.status === "active")
  .sort(p => p.priority);
```

Performance implication:

A source query such as:

```ts
dv.pages("#project")
```

can use Dataview indexing to identify candidate pages, but subsequent JavaScript/DataArray filtering is ordinary post-query processing.

When designing a replacement backend, distinguish:

```text
index predicate
```

from:

```text
post-result collection transformation
```

This distinction is central to Datacore's design.

---

# Programmatic DQL execution

Dataview's plugin API supports programmatic execution of DQL.

Conceptually:

```ts
query(
  source: string | Query,
  originFile?: string,
  settings?: QueryApiSettings
): Promise<Result<QueryResult, string>>
```

If passed a string it is parsed into the Dataview `Query` AST.

Therefore Dataview already follows the sensible architecture:

```text
query text
    |
    v
parser
    |
    v
Query AST
    |
    v
query engine
```

A programmatic client can pass a `Query` object rather than always round-tripping through text.

This is relevant when comparing Dataview and Datacore programmatic query APIs.

---

# Query types

DQL supports view/query forms including:

```text
TABLE
LIST
TASK
CALENDAR
```

and source/query operators involving:

```text
tags
folders
files
links
logical combinations
expressions
sorting
grouping
flattening
limiting
```

For migration research, separate:

1. **source/index predicates**
2. **expression evaluation**
3. **relational/result transformations**
4. **rendering**

Do not treat "DQL compatibility" as one indivisible feature.

---

# Rendering API

Dataview includes rendering methods for:

```text
tables
lists
task lists
markdown
paragraphs
headers
values
HTML
etc.
```

It also exposes Markdown-generation helpers such as:

```ts
dv.markdownTable(...)
dv.markdownList(...)
dv.markdownTaskList(...)
```

This confirms that data/query execution and presentation are separable at the API level.

For a plugin currently using Dataview's table renderer, migration can therefore be considered in two independent steps:

```text
replace index/query backend
replace presentation layer
```

These do not need to occur simultaneously.

---

# UI technology

Dataview itself already uses Preact internally for portions of its UI.

Therefore the historical difference between Dataview and Datacore is **not simply JavaScript versus TypeScript or DOM versus React**.

The more important differences are:

- data/index architecture
- entity granularity
- query model
- domain typing
- reactive view architecture

---

# Dataview strengths relevant to dependent plugins

Dataview remains attractive as an infrastructure dependency because it provides:

- mature Markdown metadata extraction
- inline-field parsing
- task/list indexing
- link resolution
- cached startup metadata
- established update events
- DQL parser and AST
- a widely deployed runtime
- stable behavior learned over years of edge cases
- useful rendering primitives
- MIT licensing

A replacement project should not underestimate the semantic edge cases accumulated in this codebase.

---

# Dataview weaknesses relevant to dependent plugins

Architectural limitations include:

- broad `Record<string, Literal>` page API
- frequent dynamic/`any`-like edges
- page-centric high-level API
- post-query `DataArray` filtering patterns that can bypass index optimization
- UI/query/index concerns living in one plugin repository
- no active feature development
- very large compatibility surface
- hundreds of open issues
- uncertain long-term compatibility ownership

---

# Current maintenance state

Verified 2026-09-23:

```text
master latest commit:
2025-04-08
5ad0994
Updated beta-release script with pre-release tags
author: holroy
```

Recent releases:

```text
0.5.70   2025-04-07   holroy
0.5.68   2025-03-15   holroy
0.5.67   2024-06-20   blacksmithgu
```

The Obsidian Community Plugin directory currently reports:

```text
0.5.68
```

The repository remains:

```text
archived: false
license: MIT
```

Practical characterization:

> Dataview is mature/frozen/community-maintained rather than formally deprecated.

---

# Relationship to Datacore

Datacore is described by its repository as:

```text
Work-in-progress successor to Dataview with a focus on UX and speed.
```

The Datacore README describes it as fundamentally the same class of system:

```text
an index over Markdown files that supports live-updating views and metadata
```

but with substantial index changes and a newer query/UI architecture.

When evaluating migration, Datacore should therefore be considered:

```text
architectural successor
```

rather than:

```text
drop-in Dataview v2
```

Existing DQL and DataviewJS code should not be assumed to migrate unchanged.

---

# Fork/replacement status

No broadly recognized "Dataview Community Edition" or canonical maintained fork was identified during research.

There are many GitHub forks, but no clear fork has emerged as the ecosystem-standard continuation.

The author's own successor project is Datacore.

Obsidian Bases is an official core alternative for many file/property-view use cases but is not an API-compatible replacement for Dataview's indexing capabilities.

---

# Migration-analysis questions

An agent investigating Dataview should explicitly map the following.

## Extraction

- frontmatter parsing
- inline fields
- tags
- links
- aliases
- list items
- task metadata
- task status shorthands
- file dates
- implicit metadata
- malformed metadata behavior

## Identity

Determine stable identifiers used for:

- pages
- files
- tasks
- list entries
- blocks
- fields

## Index structures

Inspect:

```text
src/data-index/
```

particularly:

```text
FullIndex
PrefixIndex
IndexMap
source resolution
link resolution
tag/path indexes
```

Document complexity and mutation semantics.

## Query AST

Inspect:

```text
Query
Sources
Expression
query engine
```

Separate indexable predicates from post-processing.

## Cache

Document:

- IndexedDB/localforage usage
- cache key/versioning
- serialization format
- invalidation
- cold/warm behavior

## Change propagation

Document exact behavior for:

- modify
- create
- delete
- rename
- metadata cache updates
- initial index completion

## Public API compatibility

Catalog all APIs commonly used by third-party plugins, especially:

```ts
getAPI()
api.page()
api.pages()
api.pagePaths()
api.query()
api.tryQuery()
api.array()
Values
DataArray
Link
Literal
```

plus Dataview events.

---

# Suggested compatibility contract for a replacement

Do not design a new indexing library merely by cloning Dataview's dynamic API.

Instead consider a backend-neutral layer resembling:

```ts
interface IndexEngine {
  query<T>(query: QueryIR): readonly T[];

  get(idOrPath: string): IndexedEntity | undefined;

  subscribe(
    listener: IndexChangeListener
  ): () => void;

  readonly revision: number;
}
```

and adapters such as:

```text
DataviewBackend
DatacoreBackend
NativeIndexBackend
```

A Dataview compatibility package can then expose legacy semantics on top.

---

# Critical compatibility corpus

Any replacement should test at least:

```text
frontmatter
nested frontmatter
inline fields
multiple inline fields
Unicode field names
tags and nested tags
aliases
wikilinks
embeds
inlinks/outlinks
broken links
headings
block IDs
nested lists
tasks
custom task statuses
Tasks-plugin emoji metadata
file creation
file modification
file deletion
file rename
folder rename
malformed YAML
large notes
large vaults
```

Compare observable semantics against Dataview before optimizing performance.

---

# Research cautions

1. Do not confuse the Community Plugin version (0.5.68) with the latest GitHub release/package version (0.5.70).

2. Do not call Dataview "JavaScript internally"; it is a strict TypeScript codebase.

3. Do not assume every `DataArray.where()` operation is index-optimized.

4. Do not assume Dataview rebuilds the whole vault on every startup; it has persistent metadata caching.

5. Do not assume Bases caused Dataview development to stop; Dataview's slowdown predates Bases.

6. Do not assume Datacore is API-compatible with Dataview merely because it is the successor.

7. Treat undocumented internal classes as unstable even when exported through TypeScript declarations.

---

# Primary sources

Repository:
https://github.com/blacksmithgu/obsidian-dataview

README:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/README.md

Plugin API:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/src/api/plugin-api.ts

Library exports:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/src/index.ts

Plugin bootstrap:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/src/main.ts

Package:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/package.json

TypeScript configuration:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/tsconfig.json

Changelog:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/CHANGELOG.md

GitHub releases:
https://github.com/blacksmithgu/obsidian-dataview/releases

Developer API documentation:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/docs/docs/resources/develop-against-dataview.md

JavaScript API reference:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/docs/docs/api/code-reference.md

Metadata documentation:
https://github.com/blacksmithgu/obsidian-dataview/blob/master/docs/docs/annotation/add-metadata.md

Obsidian Community Plugin entry:
https://community.obsidian.md/plugins/dataview

Obsidian Bases launch chronology:
https://obsidian.md/changelog/page/7/
https://obsidian.md/changelog/2025-08-18-desktop-v1.9.10/