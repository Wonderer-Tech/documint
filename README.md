<p align="center">
  <img src="resources/icon.png" alt="DocuMint logo" width="96">
</p>

# DocuMint — Code Documentation for VS Code

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![VS Code](https://img.shields.io/badge/VS%20Code-%3E%3D1.146.0-blue)
![Version](https://img.shields.io/badge/version-1.0.13-green)
![Marketplace downloads](https://img.shields.io/badge/Marketplace%20downloads-850%2B-brightgreen)

Generate searchable **Markdown and HTML documentation** for a workspace, folder, or file. Explore project structure, dependencies, APIs, and source links straight from the report.

[Install from VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=wonderertech.documint) · [Releases](https://github.com/Wonderer-Tech/documint/releases) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

850+ Marketplace downloads and counting.

<table>
  <tr>
    <td width="33%" align="center">
      <a href="#quick-start"><img src="resources/readme/local-first.png" alt="Local-first — no API key required; source-grounded output" width="300"></a>
    </td>
    <td width="33%" align="center">
      <a href="#project-map"><img src="resources/readme/project-map.png" alt="Project map — architecture, entry points, and dependencies" width="300"></a>
    </td>
    <td width="33%" align="center">
      <a href="#quick-start"><img src="resources/readme/optional-ai.png" alt="Optional AI — local models or cloud APIs when you choose" width="300"></a>
    </td>
  </tr>
</table>

[![DocuMint’s Flow explorer showing both branches of an order submission routine](resources/readme/report-execution.jpg)](resources/readme/report-execution.jpg)

*The Flow explorer pauses at a branch in the Northstar Store demo report.*

## Quick start

1. Install DocuMint in VS Code 1.146.0 or later. For an offline installation, download the VSIX from Releases and use **Extensions → Install from VSIX**.
2. Open the DocuMint sidebar and select **Local Documentation — No AI** or **AI Documentation**.
3. Generate for the workspace, or use **File** or **Folder** to limit the scope.
4. Open `documint/documentation.html` for the interactive report or `documint/documentation.md` for Markdown.

| Mode | What you get |
| --- | --- |
| **Local** | Source-backed documentation, API signatures, architecture, and dependency views. Everything runs locally without a model or API key. |
| **AI** | The same source facts and visuals, with explanations of file purpose, business logic, control flow, and error handling. |

AI providers include OpenAI, Anthropic, OpenRouter, DeepSeek, Ollama, LM Studio, and custom endpoints. Ollama and LM Studio use local runtimes without an API key. Cloud providers receive source needed for analysis, subject to the extension’s consent flow.

## Inside the report

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Static call graph</strong><br>
      <a href="https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/readme/report-calls.jpg"><img src="resources/readme/report-calls.jpg" alt="The submitOrder call graph linking the API handler to quote, persistence, and confirmation routines." width="500"></a>
    </td>
    <td width="50%" valign="top">
      <strong>API explorer</strong><br>
      <a href="https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/readme/report-api.jpg"><img src="resources/readme/report-api.jpg" alt="The POST orders endpoint with its registered handler, request body access, and response source links." width="500"></a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Database ER diagram</strong><br>
      <a href="https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/readme/report-database.jpg"><img src="resources/readme/report-database.jpg" alt="An ER diagram linking order items, orders, and customers, with the orders fields and foreign key selected." width="500"></a>
    </td>
    <td width="50%" valign="top">
      <strong>Offline code search</strong><br>
      <a href="https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/readme/report-search.jpg"><img src="resources/readme/report-search.jpg" alt="A search for submitOrder showing the matching function, its source lines, and links to its diagrams." width="500"></a>
    </td>
  </tr>
</table>

## Flow explorer

Open the generated HTML to explore diagrams before reading the file notes. Choose a module, file, import graph or function. **Play** follows the selected view. At a decision, pick a branch to continue. Use **Previous**, **Next**, **Restart**, speed, drag, zoom and **Fit** to explore. Select a node for its source location and file notes.

Both generation modes compile layouts locally with [D2](https://github.com/d2lang/d2). The standalone HTML embeds the diagram data and playback controls. No model requests, external scripts or D2 installation are needed for diagrams. Source links require the original workspace alongside the report.

Dependency arrows represent resolved imports. Execution diagrams show possible paths through functions, including branches, loops, returns and error paths. They never run the project. Select a diagram in the **Execution** group to explore a routine.

| Source | Explorer coverage |
| --- | --- |
| JavaScript, TypeScript, JSX, TSX | Babel function and method flows |
| Python, Java, C, C++, C#, Go, Rust, PHP, Ruby, Swift, Kotlin, Scala, Shell | Tree-sitter function, method or shell script flows |
| SQL | Common stored function and procedure bodies, including IF/ELSE and loops |
| HTML, XML | Embedded JavaScript functions, XSLT templates and functions, document structure |
| CSS, SCSS | CSS custom functions, SCSS functions and mixins, stylesheet structure |
| JSON, YAML, Prisma, GraphQL | Structural tours of keys, models, operations and fields |

**Structure** arrows show containment. Declarative documents have no inferred execution order. Grammar support varies by dialect. Dynamic calls, complex expressions, cleanup handlers and unsupported control transfers may be summarized or link to source. The explorer includes up to 100 diagrams per file, with a 48-node budget per routine and a 36-node structure preview. The Project Map remains independent.

**Circular Dependency Detection** provides an offline, source-only visual explorer in both generation modes. Iterative strongly connected component analysis finds every circular component in the resolved dependency graph, including self-imports, multiple cycles and large graphs. The existing Babel AST and lexical binding pass distinguish explicit static imports/re-exports, type-only dependencies (including import types), literal dynamic imports, and unshadowed CommonJS require calls. Static value-import cycles, loader-dependent cycles, type-dependent cycles and inferred cycles are labeled separately; mixed components are classified by the strongest detected subcycle and identify pure type-only subcycles. JS/TS resolution uses unique relative targets (including emitted JS extensions); ambiguous, unresolved and non-relative targets are counted rather than guessed. Other supported languages use the existing source analyzer’s resolved links, labeled inferred. Search and filter components, inspect complete internal links and import lines/columns, select any edge to reveal a real closed return path, and open the matching D2 diagram in the **Cycles** group. Large components retain all edges in bounded layout pages. Coverage counts explain unavailable parsing and unresolved targets; a source dependency cycle is not proof of a runtime failure (compiler elision, configuration, lazy loading, and external files may change behavior). Cached per-file facts are reused and relinked on incremental generation. No extra AI calls are made.

The **Calls** group shows scope-aware JS/TS static caller → callee relationships, including nested functions, immutable aliases, relative named/default/namespace imports and explicit or unambiguous star re-exports. Select a function to inspect callers, callees and source call sites; explore a neighboring function to follow cross-file relationships. These are possible static calls, not a runtime trace. Dynamic dispatch, CommonJS require, external packages, ambiguous module paths, mutable bindings and incomplete syntax are conservatively omitted; no additional AI requests are made.

The **Data flow** group traces possible JS/TS value dependencies through lexical bindings, initializers, simple assignments, expressions, parameters and explicit or arrow-expression returns. Resolved calls connect positional arguments and returned values across files using the same Babel AST and call graph. Relative named/default value imports and unambiguous re-exports also link declarations across files. Select a value to explore incoming/outgoing dependencies and source evidence. Literal contents are masked. This is a path- and context-insensitive dependency graph, not runtime data, a reaching-definitions analysis, or field/heap alias analysis. Destructuring is aggregate-level; dynamic calls, spread positions, ambiguous call sites and unsupported constructs are not guessed. No new AI calls are made.

The **Feature journey** group starts from source-evidenced JS/TS candidates: Express HTTP registrations on immutable receivers created from exact Express ESM imports, intrinsic JSX event attributes, recognized DOM event registrations on unshadowed browser globals or immutable document-query references, actual resolved module-level invocations, and explicit exported functions (including resolved named re-exports). It visualizes reachable caller → callee links across files, with selectable branches, manual animation or unique-edge playback, source call sites, unresolved-site counts, and exact links to each function's Execution, Data flow, and Calls charts. Route path literals are masked; export names are not treated as proof of invocation. This is a static, path-insensitive reachability preview, not a runtime trace, middleware sequencing guarantee or inferred business feature description. Large previews are bounded to 24 nodes and 36 edges; at most 160 entry candidates are shown, prioritizing registrations, with omitted counts exposed. Dynamic dispatch, unsupported frameworks and unresolved callbacks are not guessed. No extra AI requests are made.

The **Change impact** group accepts every analyzed file and resolved JS/TS function as a changed root. Reverse import/call/value-import dependencies identify potentially affected files; reverse scope-aware call edges identify direct and transitive callers, and source-evidenced entry registrations identify affected journey candidates. Function roots do not assume every importer calls the selected function. The offline reader computes shortest paths on demand, with animated, selectable propagation, source evidence, direct/transitive distances and paginated complete result lists. The lightweight local graph displays up to 24 nodes; existing Flow Explorer diagrams retain D2 layouts. This is static reachability, not a Git diff, runtime execution or a guarantee of impact completeness; dynamic calls and unsupported resolutions remain unknown. No extra AI requests.

**Incremental documentation** works automatically in both Local and AI modes. Content hashes identify unchanged source files across runs, including extension restarts. A bounded, versioned workspace cache retains unresolved per-file analysis, source-fact sections, supported language-flow facts and D2 geometry. Every scan re-resolves the current import/call/data graphs, reconstructs project summaries and refreshes any file section whose dependency evidence changed; deleted files disappear from full-scope reports and scoped runs retain unrelated cached files. The HTML/Markdown artifacts are assembled from the current selection rather than patched in place. Local mode retains its verified whole-output fast path, including separate Markdown and HTML hashes. AI mode reuses compatible file-local semantic notes and only sends changed/new non-static files (or previously missing notes) to the selected provider. Provider/model/depth/context/temperature/output-budget changes invalidate incompatible notes; successful file and large-file chunk checkpoints survive failed or cancelled batches. Local runtime capability checks may still run to verify the model fingerprint, but do not perform inference. Source cache corruption or a failed layout falls back to analysis without using AI. The sidebar reports actual parse, section, and layout reuse; Clear Cache removes the incremental cache as well. Cache files remain in the ignored DocuMint output directory. The strengthened AI key may require a one-time refresh of pre-existing semantic entries.

**Interactive API Explorer** is generated entirely from source analysis in both Local and AI modes. Search and filter HTTP operations by method, path, handler, source file or evidence type. Express JS/TS registrations with statically resolved router mounts and handlers display registration order, observed request field accesses and response methods, explicit status codes and top-level response shapes. OpenAPI 3 and Swagger 2 JSON/YAML contracts display declared parameters, request bodies and response schemas (including supported local references); matching method/path pairs are suggestions, not proof of runtime binding. Jump from a resolved handler to its D2 function flow or Feature Journey, or inspect its source. Dynamic paths, unresolved handlers and unknown response details remain unknown. Contract support is language-independent; framework inference currently covers supported Express ESM patterns, not every framework or dynamic routing pattern. The explorer is offline, does not execute endpoints, and adds no AI provider requests. Contract facts participate in incremental caching.

**Database ER Diagram** is generated from source declarations in Local and AI modes, with no additional model inference. The visual explorer offers D2 relationship pages, selectable entities, search and format filters, field types, explicit primary/unique/foreign keys, source links, incoming/outgoing relationships and unresolved evidence. It supports SQL `CREATE TABLE` and explicit `ALTER TABLE … ADD` key constraints, Prisma model fields and relations (including composite keys), direct ESM Drizzle table/column builders and supported constraint callbacks, and direct ESM Mongoose model/schema declarations with static `ref` evidence. Prisma and Mongoose navigation/reference evidence is distinguished from relational foreign keys. Drizzle uses declared property identity and shows literal physical column names when available. SQL source declarations are not replayed as database migrations; duplicate declarations are ambiguous, and destructive/unsupported ALTER operations are reported rather than applied. Dynamic schemas, other ORM patterns, external/ambiguous imports and unsupported types remain unknown. OpenAPI and GraphQL contracts are not treated as database schemas. No database connection or live query is made. The incremental cache retains per-file unresolved schema facts and relinks relationships on every scan.

**Git History Visualization** is an offline HTML explorer in both Local and AI modes. The recent HEAD-reachable commit history is read from local Git metadata, not from a model, remote API, or source prompts. Explore monthly commit activity (UTC), contributor and file-change counts, actual parent edges, merge topology, commit subjects, file additions/deletions/renames, binary changes and known line additions/deletions. Search by commit, author or path, filter by month/contributor/file, and optionally include paths connected by recorded renames. These rename links are evidence, not proof of persistent file identity. History is bounded to 250 inspected commits and 20,000 retained change records; shallow history, truncation and unavailable reads are disclosed. Merge metadata is retained but merge diffs are excluded to avoid double-counting. Whole-workspace history includes tracked paths under the opened workspace (including removed or currently excluded paths); selected-file/folder runs retain changes touching scanned paths and their explicit rename counterparts within the workspace. It does not read patches, author emails, remote branches, or working-tree changes, and does not fetch history. Author display names and commit subjects appear in the local HTML, so review the report before distributing it. Local output-cache identity includes the history snapshot; source and semantic caches remain independent. Git must be installed and available to the file-based extension host; non-Git workspaces still generate normal documentation.

**Code Complexity Heatmap** is a visual-first, offline HTML explorer in both generation modes. It reuses the existing Babel and Tree-sitter parse results; no additional AI inference or source prompts are needed. Each supported routine and executable module scope has an AST-derived cyclomatic estimate (base 1 + recognized decisions, loops, non-default case arms, catch handlers and short-circuit operators), maximum control nesting, physical source line span, decision breakdown and source links. Nested routines are measured independently. Select any of the three metrics, filter by language, path, routine or heat band, select a file and inspect functions; exact matching D2 execution flows can be opened from the detail panel. Default cyclomatic bands are 1–5, 6–10, 11–20 and 21+. These are heuristics, not verified bug probability, security findings, or a maintainability index. Babel covers JS/TS including JSX/TSX; Tree-sitter covers supported procedural languages including SCSS, and embedded HTML/XML scripts use Babel with relocated source lines. Explicit balanced dollar-quoted PL/pgSQL routines use a limited control-token estimate (SQL predicates are not assumed to short-circuit); other procedural dialects are not guessed. Declarative structures and invalid/unavailable parser results are visibly unmeasured. Grammar-specific constructs may not be captured; scores are not interchangeable between language implementations. Per-file detail retains up to 500 highest-CC routines/scopes and 80 decision-site groups per routine; omitted rows/sites are reported and displayed maxima refer to retained rows. Incremental source and language-analysis caches retain these facts and recompute changed files only.

**Dead Code Detection** adds a source-only, offline HTML explorer to both generation modes, with separate counts for locally unreachable statements, potentially unused lexical functions and unobserved exports. It reuses the Babel AST and lexical bindings (including shadowing, aliases, callbacks and JSX value references); mutable or ambiguous bindings, script globals, class/object methods and dynamic eval/with scopes are not treated as unused. JS/TS detects unconditional control transfers (including both terminating branches of an if); Tree-sitter provides direct same-list control-transfer checks for Python, Java, C/C++, C#, Go, Rust, PHP, Ruby, Swift, Kotlin, Scala and SCSS, plus embedded Babel scripts in HTML/XML. Labels/jumps, conditional compilation and incomplete syntax are conservatively suppressed. Shell, SQL and declarative grammars have no reliable reachability rules in this feature. Unobserved explicit JS/TS exports are scoped to matching relative imports/re-exports in the scanned selection; namespace imports, stars and literal dynamic imports/require protect the whole resolved module, and unknown dynamic module targets suppress export candidates. It is not whole-program liveness analysis: reflection, recursion, framework entry points, aliases outside supported resolution and external consumers may affect results. No deletion is performed. Filter findings by category, language or source, inspect line ranges/control-transfer evidence, open exact matching D2 execution flows, and review per-file coverage including omitted findings (up to 500 retained per file). Incremental generation reuses unchanged parser facts and relinks export observations on each run; no additional AI requests are made.

**Security Visualization** provides a source-only offline review explorer in both generation modes. The existing Babel lexical binding pass and cross-file value graph identify potential paths from registered Express request handlers and browser events, URL/form/command-line inputs, credential-like environment reads, browser storage and hardcoded credentials to selected SQL-driver query text, shell execution, HTML output, filesystem paths, HTTP redirects, logging, responses and outbound HTTP requests. Separate bound SQL parameters are not treated as query text. Source-to-sink paths are representative static dependencies, not runtime traces or confirmed vulnerabilities: aggregate fields, sanitizers, overwritten values, path conditions, framework coverage, unmodeled heap state and unresolved external calls can change actual behavior. Known credential literal values are never stored in security findings; recognized JS/TS credential literals are also masked in generated symbol signatures. Direct rules cover credential-like literals, dynamic code/SQL construction and TLS verification settings. Other Tree-sitter grammars provide limited structural credential-literal checks; embedded scripts provide relocated direct findings. Unavailable syntax and dynamic scope are shown explicitly. Filter by review priority/category/path, inspect transfer and source evidence, and open bounded D2 Security graphs (no execution playback). Retains up to 600 prioritized findings, 80 dependency nodes per trace, 500 direct sites per file, and 240 D2 security pages; omitted evidence and unresolved calls are counted. Incremental generation reuses unchanged facts and relinks project paths locally. No additional AI requests or security scanning network calls are made. This feature is not a replacement for a dedicated security audit.

**Test Coverage Mapping** reads existing local LCOV (Jest/Vitest/LLVM-compatible), Istanbul JSON, coverage.py JSON, Cobertura XML, JaCoCo XML and Go coverprofile reports in both generation modes. The visual-first reader shows file heatmaps, source-range routine coverage, measured hit/miss sites, native branch/function counters where available, and non-execution D2 coverage diagrams. Missing or unmatched instrumentation is unknown, not zero; stale reports (source newer than report) and incompatible source ranges are excluded. Select individual reports or a union of measured sites; line and Go block/statement units are kept distinct and native branch/function counters are not summed across overlapping records. Set `documint.coverageReportPaths` to explicit workspace-relative report paths or leave empty for discovery, and `documint.coverageSourceRoots` for report prefixes (for example CI source roots or Go module paths). Mapping requires an unambiguous source match; no arbitrary suffix matching or outside-workspace report reads. Limits: 24 reports, 12 MiB/report, 32 MiB total, 250,000 measured sites/report; the UI retains up to 4,000 sites/file and 40,000/view while totals include all accepted sites. Modification timestamps are a freshness hint, not revision identity. Coverage changes invalidate the Local HTML cache without rerunning unchanged source analysis or adding provider requests. Reports are excluded from source prompts. DocuMint never executes tests; generate reports using the project's existing coverage tooling first.

**Architecture Comparison** compares two pinned, locally available Git commit snapshots in both HTML generation modes. The default is HEAD versus its first parent; set `documint.architectureBaseRef` and `documint.architectureTargetRef` to a commit hash, local branch or tag (recent hashes appear in Git History), then regenerate. No checkout, working-tree edits, test execution, network fetch or provider calls occur. The visual reader shows paired baseline/target metrics for source files, directory-based modules, resolved file dependencies, cross-module links, observed external packages, declarations, resolved JS/TS call pairs and source entry candidates. Filter additions, removals, changes and Git-detected renames; inspect pinned path/line evidence and separate D2 module graphs. Git file content changes use blob identity; rename similarity is Git's heuristic. Declaration identity uses path/kind/scope/name, signature and export status; ambiguous identities and unavailable JS/TS lexical facts are excluded rather than guessed. Calls compare resolved pairs and site counts, not runtime behavior; unresolved calls are counted. Other languages use the existing source analyzer, and external package names are observed imports, not lockfile versions. Historical source, literal signatures and raw blobs are never embedded in the comparison. Source scope, language/exclusion settings, and coverage-report exclusions are applied to both snapshots. Limits: 1,200 files per snapshot, 32 MiB of combined blob sizes, 1 MiB per blob; oversized/nontext/linked files are excluded from both sides, over-limit or missing snapshots are reported unavailable. Up to 15,000 change rows and 360 cross-module links/240 module entries per revision are retained for the visual preview, with omission counts. Resolved revision changes invalidate the Local output cache; unchanged facts shared between the two snapshots are reused. No extra AI requests.

**Natural Language Code Search** adds a visual-first, fully offline search panel to both AI and Local HTML documentation. Search plain-English questions (plus a limited explicit Bengali technical vocabulary), exact identifiers, camelCase/snake_case names, paths and quoted name/path phrases. The index combines parser-derived identifier locations, source declarations and routine ranges, resolved caller/callee and import relationships, supported API endpoints/handlers, database entities/fields and entry candidates. A deterministic inverted index uses weighted fields, inverse document frequency, query coverage, exact-name preference, bounded prefix completion and an explicit lower-weight synonym vocabulary; caller/callee questions prioritize the appropriate graph direction. Filter by result category, language or path; inspect matched index terms and source locations, jump to file documentation, and open matching D2 execution/call/import/API journey/ER diagrams. No generated answers, embeddings, provider calls, network search, raw code bodies, comment text or arbitrary literal values are stored. JSON/YAML keys and recognized source schema names are structural metadata; malformed or unsupported parser regions fall back to existing declaration/path facts, and uncertain same-line routine assignments remain file-level evidence. Limits: 1,600 representative identifier-per-routine/file sites per file, 16,000 records, 280,000 postings, 512 terms per record, 400 query characters/20 query terms, and 200 ranked results; the reader reports partial index and omission counts. The index is built from the selected source files, not all Git history; unchanged parser facts are reused on incremental generation, and source changes invalidate the index. This is lexical relevance with source evidence, not semantic inference or runtime verification. No extra AI calls.






## Project Map

The offline Project Map uses the same source analysis in both modes and makes zero inference requests. Explore modules and files, inspect symbols and source links, trace dependencies, and export the tree as SVG or PNG. The HTML report also includes **Big Picture**, runtime flow, dependency reach, and suggested starting files.

![DocuMint Project Map in Local mode](resources/readme/documint-project-map-local.png)

### Report screenshots

![DocuMint 1.0.11 At a glance](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-18-49.png)

![DocuMint 1.0.11 Big picture](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-19-21.png)

![DocuMint 1.0.11 What's inside](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-20-05.png)

![DocuMint 1.0.11 Start here](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-20-27.png)

![DocuMint 1.0.11 Dependency reach](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-20-38.png)

## Configuration

| Setting | Controls |
| --- | --- |
| `documint.generationMode` | Local or AI documentation |
| `documint.outputFormat` | Markdown, HTML, or both |
| `documint.targetLanguages`, `documint.excludePatterns` | Which files are scanned |
| `documint.aiProvider`, `documint.model` | AI provider and model |
| `documint.documentationDepth` | AI detail level from simple through comprehensive |
| `documint.localContextWindow`, `documint.localMaxTokens`, `documint.localConcurrentRequests` | Optional Ollama and LM Studio runtime limits |
| `documint.mindMapMode` | Project Map visibility for non-sidebar generation. `auto` and `local` use the source map. `off` omits it. |

Use **Configure API Key** for cloud credentials and **Clear Cache** to regenerate from scratch. The two modes write to the same output paths.

**Languages.** TypeScript, JavaScript, Python, Java, C (`.c`, `.h`), C++ (`.cc`, `.cpp`, `.cxx`, `.hh`, `.hpp`, `.hxx`), C# (`.cs`), Go, Rust, PHP, Ruby, Swift, Kotlin, Scala, Shell, YAML, JSON, XML, HTML, CSS/SCSS, SQL, Prisma, and GraphQL. TypeScript and JavaScript use AST analysis. Coverage for dynamic relationships varies by language.

## Development

Use Node.js 24.11+ or Node.js 22.18+ on the 22.x line.

```bash
npm ci
npm run verify
npm run test:browser
```

Browser tests need Python Playwright and Chromium. Set `DOCUMINT_PYTHON` or `CHROMIUM_EXECUTABLE` to use an existing installation. For release candidates, `npm run release:readiness` runs verification, browser tests, and VSIX packaging.

### Project structure

```text
src/ # VS Code extension source
|-- extension.ts              # VS Code activation facade
|-- extensionBase.ts          # Commands and generation routing
|-- analyzer/ # Source analysis, symbols, imports, and dependencies
|   |-- sourceAnalyzer.ts
|   `-- sourceAnalyzerBase.ts
|-- config/ # Settings migration, API-key validation, and Secret Storage
|-- scanner/ # Workspace/file discovery, language filtering, and exclusions
|-- providers/ # Cloud and local AI-provider runtimes, models, retry, and limits
|   |-- openAICapabilities.ts
|   |-- anthropicCapabilities.ts
|   `-- deepSeekCapabilities.ts
|-- services/ # Local/AI generation, cache, and rendering
|   |-- docGenerator.ts
|   |-- docGeneratorBase.ts
|   `-- generationCacheIdentity.ts
`-- views/ # Sidebar webview host, template, and client runtime
```

The `*Base.ts` modules are implementation details. Runtime AI code should import the public facade modules.

[Report a bug or suggest an improvement](https://github.com/Wonderer-Tech/documint/issues) · [MIT License](LICENSE)
