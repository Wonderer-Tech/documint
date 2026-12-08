<p align="center">
  <img src="resources/icon.png" alt="DocuMint logo" width="128" height="128">
</p>

# DocuMint — Code Documentation Generator for VS Code

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![VS Code](https://img.shields.io/badge/VS%20Code-%3E%3D1.146.0-blue)
![Version](https://img.shields.io/badge/version-1.0.11-green)
![Marketplace installs](https://img.shields.io/badge/Marketplace%20installs-600%2B-brightgreen)

**Understand a codebase without reading every file first.**

DocuMint turns a VS Code workspace, folder, or file into navigable Markdown and HTML documentation. Use **Local Documentation — No AI** for deterministic, source-grounded docs that stay on your machine, or switch to AI mode when you want provider-enhanced explanations.

**🎉 600+ Marketplace downloads and counting.** Thank you to everyone who has tried DocuMint and helped shape it.

> **1.0.11 release:** the full Local Project Map upgrade plus the complete in-sidebar rating, review, and improvement-feedback card.


## Why DocuMint?

Explore the codebase on your terms: generate local documentation without a model, inspect the source-backed project map, or opt in to AI-assisted explanations.

<table>
  <tr>
    <td width="33%" align="center">
      <a href="#how-it-works"><img src="resources/readme/local-first.png" alt="Local-first — no API key required; source-grounded output" width="300"></a>
    </td>
    <td width="33%" align="center">
      <a href="#local-project-map"><img src="resources/readme/project-map.png" alt="Project map — architecture, entry points, and dependencies" width="300"></a>
    </td>
    <td width="33%" align="center">
      <a href="#supported-providers"><img src="resources/readme/optional-ai.png" alt="Optional AI — local models or cloud APIs when you choose" width="300"></a>
    </td>
  </tr>
</table>

DocuMint writes generated documentation to:

- `documint/documentation.md`
- `documint/documentation.html`

## Table of Contents

- [Why DocuMint?](#why-documint)
- [Developer Challenge](#-developer-challenge--try-documint-on-a-real-repository)
- [What's New in 1.0.11](#whats-new-in-1011)
- [1.0.7 vs 1.0.11](#107-vs-1011)
- [See 1.0.11 in Action](#see-1011-in-action)
- [How It Works](#how-it-works)
- [Local Project Map](#local-project-map)
- [Interactive Mind Map](#interactive-mind-map)
- [Supported Providers](#supported-providers)
- [Supported Languages](#supported-languages)
- [Install](#install)
- [Quick Start](#quick-start)
- [Commands](#commands)
- [Configuration](#configuration)
- [Documentation Modes](#documentation-modes)
- [Output](#output)
- [Project Structure](#project-structure)
- [Development](#development)
- [Known Limitations](#known-limitations)
- [Contributing](#contributing)
- [License](#license)

## 🚀 Developer Challenge — Try DocuMint on a Real Repository

**Can DocuMint help you understand an unfamiliar codebase faster?** Try the local-first workflow and tell us what actually works.

**[Install from VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=wonderertech.documint)** · **[Join Discussions](https://github.com/Wonderer-Tech/documint/discussions)** · **[Community challenge](https://github.com/Wonderer-Tech/documint/issues/10)** · **[Contribute](CONTRIBUTING.md)**

1. Open a real project in VS Code and select **DocuMint → Local Documentation — No AI**.
2. Generate documentation for a workspace or folder—no API key or account required.
3. Open `documint/documentation.html`; explore **At a glance**, **Big picture**, **Start here**, and **Dependency reach**.
4. Report useful insights, broken links, incorrect dependency relationships, slow scans, or missing languages in [issue #10](https://github.com/Wonderer-Tech/documint/issues/10). Include a sanitized reproduction, never private code or credentials.
5. If you've used it, leave an **honest** [Marketplace rating or review](https://marketplace.visualstudio.com/items?itemName=wonderertech.documint), whether positive or critical.
6. [Star this repository](https://github.com/Wonderer-Tech/documint) if it deserves your support; fork when you want to experiment or contribute. Neither is required.

**New to open source?** Start with [CONTRIBUTING.md](CONTRIBUTING.md) or browse [open issues](https://github.com/Wonderer-Tech/documint/issues). The community challenge aims for **10,000 genuine stars over time**—not automated, exchanged, or paid engagement.

## What's New in 1.0.11

1.0.11 keeps the full Local Documentation upgrade and adds the finished review experience directly inside the DocuMint sidebar: 1–5 stars, Marketplace review, inline improvement feedback, GitHub issue handoff, Later, and Don't ask again.

Instead of giving you a long generated document and asking you to figure out where to begin, DocuMint now answers the questions developers usually ask when they open an unfamiliar repository.

### The highlights

- **Question-first Local Project Map** — jump between *At a glance*, *Big picture*, *Runtime flow*, *How to run*, *Project interfaces*, *Data model*, *Security boundaries*, *Failure paths*, *What's inside*, *Start here*, *Dependency reach*, *Verification*, and file lookup.
- **A much clearer Big Picture** — structural modules are laid out as a dependency map with Major/All link modes, zoom, pan, semantic detail levels, connection counts, and suggested starting files.
- **Better source analysis** — TypeScript/JavaScript-family files use the TypeScript compiler AST for multiline imports/declarations, exports, methods, module scope, environment references, and more reliable dependency evidence.
- **Data model discovery** — direct Prisma, SQL, GraphQL, OpenAPI, Mongoose, and Drizzle declarations can appear automatically when they exist.
- **Security boundaries** — DocuMint can surface direct evidence such as secret-storage usage, credential-like environment references, security policy/header names, and imported authentication libraries without exposing values.
- **Failure paths** — explicit static throw/error-report messages and recovery-related symbols are easier to find without pretending static analysis knows the full runtime path.
- **Runtime, interfaces, and verification** — entry-point dependency flow, exposed project interfaces, package/Make checks, Docker facts, VS Code commands/settings, and environment references are brought together where they are useful.
- **A softer generated UI** — the paper-grid visual system now has restrained Jelly-style depth, light/dark support, smoother interactions, and reduced-motion-aware transitions.
- **Local AI runtimes** — Ollama and LM Studio are first-class presets with local model discovery and no API key requirement.
- **Cleaner privacy boundaries** — Local Documentation remains provider-independent and self-contained; generated Local HTML does not require CDN assets.
- **Review & feedback flow** — a full sidebar card with 1–5 stars, Marketplace review, an inline GitHub feedback box, seven-day postpone cadence, and explicit opt-out.
- **Release hardening** — locked installs, browser acceptance, self-audit, CSP/network hardening, and reproducible release-readiness checks are now part of the release path.

## 1.0.7 vs 1.0.11

| Area | 1.0.7 | 1.0.11 |
| --- | --- | --- |
| Main focus | Folder-first reader navigation | Codebase understanding + reader navigation |
| Local HTML | Navigable generated documentation | Question-first interactive project map |
| Architecture | Reader-oriented navigation around generated docs | Canonical **Big Picture** module map with Major/All links, zoom and pan |
| Source analysis | Existing cross-language static analysis | Stronger AST-backed TS/JS analysis and cleaner source facts |
| Data model | No dedicated project-level surface | Conditional Prisma / SQL / GraphQL / OpenAPI / Mongoose / Drizzle view |
| Security | General documentation/security hardening | Conditional **Security boundaries** orientation surface |
| Errors & recovery | Mainly available inside file documentation | Project-level **Failure paths** with source locations |
| Onboarding | Reader tree + search | **At a glance**, **Start here**, **How to run**, runtime flow, interfaces and verification |
| Project scale | File navigation and existing charts | Treemap + dependency-reach scatter + architecture insights |
| Local AI providers | Cloud/custom provider flow | Adds first-class **Ollama** and **LM Studio** presets |
| Generated UI | Reader navigation polish | Paper-grid + restrained Jelly softness + soft transitions |
| Feedback | No dedicated cadence | Full sidebar card with 1–5 stars, Marketplace review, GitHub improvement feedback, seven-day postpone cadence, and opt-out |

## See 1.0.11 in Action

These screenshots are generated from DocuMint's own source tree, so the views below show the product documenting itself.

### At a glance — understand the repository before opening files

Counts, languages, entry points, dependencies, documentation coverage, symbols, exports, and more are grouped into one readable starting point.

![DocuMint 1.0.11 At a glance](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-18-49.png)

### Big picture — see how modules connect

The module graph shows structural relationships without turning the page into an unreadable arrow wall. You can switch connection density and zoom into more detail in the generated report.

![DocuMint 1.0.11 Big picture](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-19-21.png)

### What's inside — spot where the code actually lives

The treemap makes repository size and module/file distribution visual, so large files and dense areas stand out immediately.

![DocuMint 1.0.11 What's inside](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-20-05.png)

### Start here — get a practical reading order

DocuMint uses detected entry points and resolved dependencies to suggest a source-backed place to begin reading. It is guidance, not an invented claim about the only correct order.

![DocuMint 1.0.11 Start here](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-20-27.png)

### Dependency reach — find widely used files

The dependency-reach view helps you see which files are depended on by more of the project and how that relates to source size.

![DocuMint 1.0.11 Dependency reach](https://raw.githubusercontent.com/Wonderer-Tech/documint/main/resources/Screenshot%20From%202026-10-01%2012-20-38.png)

## How It Works

DocuMint always starts by scanning the selected Workspace, Folder, or File and extracting source facts such as imports, exports, symbols, entry points, TODO/FIXME/HACK comments, environment references, and resolved project dependencies.

From there you choose one of two paths:

### Local Documentation — No AI

Use this when privacy, determinism, or zero-provider setup matters.

- No API key required.
- No AI provider is called.
- No source code is sent anywhere.
- Project/file documentation is built from scanner and analyzer evidence.
- Markdown and HTML use the same canonical Local model.
- A separate source/output fingerprint cache safely reuses unchanged Local output.
- Local HTML is self-contained and does not require external CDN assets.

### AI Documentation

Use this when you want source-grounded explanations beyond what deterministic static analysis can establish.

- Choose OpenAI, Anthropic, OpenRouter, DeepSeek, Ollama, LM Studio, or a custom OpenAI-compatible endpoint.
- Cloud source transfer requires confirmation.
- Ollama and LM Studio stay on loopback and require no API key.
- Provider/model/settings-aware caching avoids unnecessary regeneration.
- Generated output is validated and sanitized before it is written.

Both modes save their rendered documentation under `documint/`.

## Local Project Map

Explore the same source model visually in the [Interactive Mind Map](#interactive-mind-map), including adaptive radial and tree layouts.

The Local Project Map is designed around real developer questions rather than a fixed list of generic documentation sections:

- **At a glance** — What is this project made of?
- **Big picture** — How do the parts fit together?
- **Runtime flow** — From an entry point, what project code comes next?
- **How to run** — How do I build, test, or start this project?
- **Project interfaces** — Where can people or external systems interact with it?
- **Data model** — What structured data shapes are directly declared?
- **Security boundaries** — Where does the source handle security-sensitive inputs or policies?
- **Failure paths** — What failures does the source explicitly signal?
- **What's inside** — Where does the code live, and which files are large?
- **Start here** — I'm new. What should I read first?
- **Dependency reach** — Which files are used by the most project files?
- **Verification** — What checks does the project already provide?
- **Look up a file** — What does this file do, and who uses it?

The project map stays conservative: when a fact is not supported by source evidence, DocuMint does not invent one.

## Interactive Mind Map

Explore a codebase through a **source-grounded adaptive radial mind map**, from architecture and features down to files and declarations. The Mind Map appears in generated HTML documentation, with a compact outline in Markdown.

<p align="center">
  <img src="resources/readme/mind-map.png" width="100%" alt="Illustrative DocuMint radial mind map showing the project core, pages, services, components and data">
</p>

*Illustrative SVG preview positioned using DocuMint's radial layout algorithm. Generate and open an HTML report to use the interactive viewer. This feature is currently in development on the Mind Map feature branch, not part of the published 1.0.11 release.*

| Feature | What it does |
| --- | --- |
| **Source Map** | Deterministic modules and files from the canonical source model; no AI request in Local mode. |
| **AI Concepts** | Semantic feature and responsibility grouping from your selected provider, with checked file, symbol and line references. |
| **Adaptive radial + tree** | Weighted angular sectors, collision-safe card spacing, stable branch positions and an alternative tree layout. |
| **Semantic detail** | Reveal deeper branches with zoom or the explicit Detail selector; focus on a file to explore declarations and dependencies. |
| **Focus navigation** | Double-click or choose Focus; use Back/Project. Open even files found outside the bounded map from the inspector. |
| **Dependency isolation** | Highlight verified direct, reverse, indirect and cyclic relationships; unrelated nodes are dimmed. |
| **Readable page labels** | Route-derived names such as `Home`, `About Us` and `Products / ID`; exact source paths remain in the inspector. |
| **Explorer controls** | Search indexed files and symbols, pan, zoom, Fit, navigator, Center selection, keyboard navigation and fullscreen. |
| **Export and themes** | Download visible branches as SVG or PNG; use light or dark theme offline, without a CDN. |

### How to use

1. Open a workspace in VS Code and choose Local or AI documentation.
2. Select HTML or Both. The Mind Map is included automatically when generating from the sidebar.
3. Generate documentation, open `documint/documentation.html`, and select **Mind map** in the navigation.
4. Select a node to inspect its source references. Double-click to focus, use Detail to control depth, and use the navigator or Fit to orient yourself.

The sidebar automatically follows the selected documentation mode. The existing `documint.mindMapMode` configuration remains available for non-sidebar generation:

| Value | Behavior |
| --- | --- |
| `auto` (default) | Source map in Local mode; source and AI concept maps in AI mode. AI adds one request when not cached. |
| `local` | Source map only, including when the rest of the report uses AI. |
| `off` | Omit the map and its Markdown outline. |

The local tree is bounded to 600 nodes and the AI tree to 120 nodes; larger source groups expand progressively. Search and file details retain the full indexed source set, including files outside the canvas. The compact Markdown outline is limited to 48 nodes. Page labels are derived from paths rather than invented application titles; AI explanations remain interpretations, not proven runtime behavior. Invalid or unavailable AI output falls back to the Source Map.

## Supported Providers

AI mode is configured using `documint.aiProvider`:

- `openai`
- `anthropic` — current fallback model: `claude-sonnet-5`
- `openrouter`
- `deepseek` — current fallback model: `deepseek-flash`
- `ollama` — local OpenAI-compatible preset at `http://127.0.0.1:11434/v1/chat/completions`
- `lmstudio` — local OpenAI-compatible preset at `http://127.0.0.1:1234/v1/chat/completions`
- `custom`

Ollama and LM Studio do not require an API key or cloud-source-transfer consent. When one of these presets is selected, DocuMint queries the fixed loopback `/v1/models` endpoint and offers the models reported by that runtime. If exactly one model is reported it is selected automatically; otherwise choose a suggestion or enter a model ID manually.

Local Documentation mode does not use any AI provider.

Provider implementations live in `src/providers/`.

## Supported Languages

The following scanner languages are enabled by default on new installs:

- TypeScript (`.ts`, `.mts`, `.cts`, `.tsx`)
- JavaScript (`.js`, `.mjs`, `.cjs`, `.jsx`)
- Python (`.py`)
- Java (`.java`)
- C (`.c`, `.h`)
- C++ (`.cc`, `.cpp`, `.cxx`, `.hh`, `.hpp`, `.hxx`)
- C# (`.cs`)
- Go (`.go`)
- Rust (`.rs`)
- PHP (`.php`)
- Ruby (`.rb`)
- Swift (`.swift`)
- Kotlin (`.kt`)
- Scala (`.scala`)
- Shell (`.sh`)
- YAML (`.yaml`, `.yml`)
- JSON (`.json`)
- XML (`.xml`)
- HTML (`.html`)
- CSS / SCSS (`.css`, `.scss`)
- SQL (`.sql`)
- Prisma schema (`.prisma`)
- GraphQL schema (`.graphql`, `.gql`)

Notes:

- `documint.targetLanguages` controls which languages are scanned.
- Workspace scans exclude `node_modules`, generated/build folders, `.git`, `docs`, the generated `documint` folder, test/spec files, lockfiles, `.env` files, logs, and other common non-source artifacts by default.
- Deliberately selecting a folder relaxes DocuMint's default test/spec exclusion, but explicit user-configured exclusions remain authoritative.

## Install

### Marketplace

Install from VS Code Marketplace:

- https://marketplace.visualstudio.com/items?itemName=wonderertech.documint

Or run:

```text
ext install wonderertech.documint
```

### VSIX

Tagged releases publish the packaged VSIX as a GitHub Release asset instead of committing binaries to the source tree.

1. Open the repository's **Releases** page.
2. Download `documint-<version>.vsix`.
3. Install it:

```bash
code --install-extension /path/to/documint-<version>.vsix
```

### Build from Source

```bash
git clone https://github.com/Wonderer-Tech/documint.git
cd documint
npm ci --no-audit --no-fund
npm run compile
```

## Quick Start

1. Open a project folder in VS Code.
2. Open the **Documint** view in the activity bar.
3. Choose **Local Documentation — No AI** or **AI Documentation**.
4. For Local mode, choose Output Format and generate immediately. No API key or model setup is required.
5. For AI mode, select provider/model. Cloud providers may require **Configure API Key**; Ollama and LM Studio do not.
6. Click **Generate Documentation** / **Generate Local Documentation** for workspace scope, or use **File** / **Folder** quick buttons.
7. Open generated files from `documint/`.

### Review & Feedback Card

After install, DocuMint auto-activates when VS Code finishes starting and makes a review card available inside the **DocuMint sidebar**. The card includes a 1–5 star selector, a clear **Review on Marketplace** action, and an inline **What should we improve?** feedback box that opens a prefilled GitHub issue. The star selector is a local UI choice only; the public rating is submitted on the Marketplace. If the card is postponed or closed, it can appear again no more than once every 7 days, and a successful generation can surface it again when that window is due. **Don't ask again** permanently disables the card. Review cadence is stored in VS Code extension global state, and DocuMint does not send feedback automatically.

## Commands

Contributed commands:

- `aiDocGenerator.generateDocumentation` - Generate documentation
- `aiDocGenerator.cancelGeneration` - Cancel generation
- `aiDocGenerator.configureApiKey` - Configure API key
- `aiDocGenerator.clearCache` - Clear AI documentation, visual, mind-map, generation-settings, and Local documentation cache markers

Internal scope commands used by sidebar:

- `aiDocGenerator.pickAndGenerateFile`
- `aiDocGenerator.pickAndGenerateFolder`

## Configuration

New settings are published under `documint.*`. Existing explicit `aiDocGenerator.*` settings remain supported as deprecated compatibility aliases; explicit `documint.*` values take precedence.

### Key Settings

- `documint.generationMode` (`ai | local`, `local` by default)
- `documint.aiProvider` (`openai | anthropic | openrouter | deepseek | ollama | lmstudio | custom`; `openai` by default; AI mode only)
- `documint.model` (`gpt-5.4-nano` by default; AI mode only)
- `documint.documentationDepth` (`simple | basic | standard | comprehensive`; AI mode only)
- `documint.outputFormat` (`markdown | html | both`)
- `documint.mindMapMode` (`auto | local | off`, `auto` by default)
- `documint.targetLanguages` (all listed supported scanner languages by default)
- `documint.maxTokens`
- `documint.temperature`
- `documint.rateLimitDelay`
- `documint.concurrentRequests`
- `documint.excludePatterns`
- `documint.customApiEndpoint`

### Local `settings.json`

```json
{
  "documint.generationMode": "local",
  "documint.outputFormat": "both"
}
```

### AI `settings.json`

```json
{
  "documint.generationMode": "ai",
  "documint.aiProvider": "openai",
  "documint.model": "gpt-5.4-nano",
  "documint.documentationDepth": "standard",
  "documint.outputFormat": "both",
  "documint.maxTokens": 4000,
  "documint.temperature": 0.3,
  "documint.concurrentRequests": 5,
  "documint.rateLimitDelay": 1000,
  "documint.excludePatterns": [
    "**/node_modules/**",
    "**/dist/**",
    "**/build/**",
    "**/.git/**"
  ]
}
```

Anthropic example:

```json
{
  "documint.generationMode": "ai",
  "documint.aiProvider": "anthropic",
  "documint.model": "claude-sonnet-5"
}
```

DeepSeek example:

```json
{
  "documint.generationMode": "ai",
  "documint.aiProvider": "deepseek",
  "documint.model": "deepseek-flash"
}
```

Local AI provider examples:

```json
{
  "documint.generationMode": "ai",
  "documint.aiProvider": "ollama",
  "documint.model": "qwen3:8b"
}
```

```json
{
  "documint.generationMode": "ai",
  "documint.aiProvider": "lmstudio",
  "documint.model": "your-loaded-model-id"
}
```

Custom endpoint example:

```json
{
  "documint.generationMode": "ai",
  "documint.aiProvider": "custom",
  "documint.model": "your-model-name",
  "documint.customApiEndpoint": "https://api.example.com/v1/chat/completions"
}
```

## Documentation Modes

### Generation Mode

| Mode | Network / API Key | What It Generates |
|------|-------------------|-------------------|
| `local` | None required | Deterministic project facts, source tree, trusted descriptions, detected APIs/imports/TODOs/environment references, resolved dependencies, a compact module Mermaid view in Markdown, and the interactive Local project map in HTML. No semantic AI inference is added. |
| `ai` | Depends on provider | Source-grounded documentation enhanced with provider-generated explanations, examples, architecture/design notes, and other semantic sections when supported by source evidence. |

Local mode deliberately hides provider/model/authentication and Documentation Depth controls because they do not affect Local output.

### AI Documentation Depth

`documint.documentationDepth` applies only to AI mode.

| Depth | Best For | What It Generates |
|------|----------|-------------------|
| `simple` | Fast plain-English understanding | Short purpose, key capabilities, and input/output summary for each file. |
| `basic` | Lightweight developer reference | Module metadata, overview, exported API reference, quick start, and related modules. |
| `standard` | Default production documentation | Full API reference, dependencies, usage examples, side effects, errors, configuration, security, concurrency, and testing notes when source evidence exists. |
| `comprehensive` | Detailed enterprise documentation | Architecture/design notes, module boundaries, exhaustive API reference, data flow, configuration, errors/recovery, security, limitations, TODO/FIXME inventory, and performance/resource notes when source evidence exists. |

Notes:

- `simple`, `basic`, and `standard` can batch small files for faster AI generation.
- `comprehensive` can batch small files, but large files are not truncated. They are generated as full single-file requests, and files that exceed the provider context window are split into chunks before the output is merged.

## Output

Generated output is written to a dedicated `documint/` directory in the workspace root:

- `documint/documentation.md`
- `documint/documentation.html`
- `documint/.documint-cache.json` — AI documentation cache
- `documint/.documint-visual-cache.json` — AI visual cache
- `documint/.documint-generation-cache-key.json` — AI cache compatibility marker
- `documint/.documint-local-cache.json` — Local source/output cache manifest
- `documint/.documint-mind-map-cache.json` — Validated AI mind-map cache, reused only for matching source and generation settings

DocuMint no longer writes generated output into your project's `docs/` directory. Existing legacy `docs/` files are not moved or deleted automatically.

Local and AI modes use the same output paths, so the latest successful generation replaces the previous rendered documentation files.

The HTML renderer includes:

- Folder-first sidebar navigation
- Section anchors and ranked documentation search
- Local file/description/export search with Ctrl/Cmd+K
- Theme toggle
- Question-first Local project map
- Interactive source and AI mind maps with evidence inspection and SVG/PNG export
- File-size treemap and dependency-reach view
- Suggested reading path
- Connected file cards with Uses / Used by relationships
- Portable source-file and line links
- Project tree and deterministic architecture/dependency facts
- Copy-to-clipboard for code blocks

AI output can additionally include richer source-grounded visual/semantic sections depending on the selected depth and available evidence.

## Project Structure

```text
src/ # VS Code extension source
|-- analyzer/ # Source analysis, symbols, imports, and dependency facts
|   |-- sourceAnalyzer.ts          # Public analyzer facade + AST-backed JS/TS routing
|   `-- sourceAnalyzerBase.ts      # Core cross-language analysis and non-JS/TS facts
|-- extension.ts                   # Public VS Code activation entry point
|-- extensionBase.ts               # Activation, commands, AI/Local routing, consent, cache clearing
|-- types.ts                       # Shared types and error models
|-- config/ # Settings migration, API-key validation, and Secret Storage
|   |-- apiKeyValidation.ts        # Local API-key sanity checks
|   |-- configuration.ts           # documint.* settings bridge + legacy fallback
|   |-- configurationPreference.ts # Pure namespace-precedence policy
|   `-- secretStorage.ts           # VS Code secret storage wrapper
|-- scanner/ # Workspace/file discovery, language filtering, and exclusions
|   `-- workspaceScanner.ts        # Workspace/selected-path discovery and filtering
|-- providers/ # Cloud and local AI-provider runtimes, models, retry, and limits
|   |-- aiProvider.ts              # Base provider and prompt/chunking pipeline
|   |-- providerFactory.ts         # Provider resolution and creation
|   |-- localProviderPolicy.ts     # Ollama/LM Studio loopback + model policy
|   |-- localOpenAICompatibleProvider.ts # Keyless local OpenAI-compatible runtime
|   |-- localProviderDiscovery.ts  # Fixed-loopback /v1/models discovery
|   |-- providerModelGuard.ts      # Prevents stale cross-provider model IDs
|   |-- providerMetadataDecorator.ts # Context-window metadata/override layer
|   |-- openAICapabilities.ts      # Canonical OpenAI context/output capability table
|   |-- anthropicCapabilities.ts   # Canonical Anthropic context/output capability table
|   |-- deepSeekCapabilities.ts    # Canonical DeepSeek context/output capability table
|   |-- openaiProvider.ts
|   |-- anthropicProvider.ts
|   |-- openrouterProvider.ts
|   |-- deepseekProvider.ts
|   `-- customProvider.ts
|-- services/ # Local/AI generation, cache, rendering, navigation, and output policy
|   |-- docGenerator.ts                 # Public AI generator facade
|   |-- docGeneratorBase.ts             # AI orchestration + canonical prompt/cache binding
|   |-- generationMode.ts               # Canonical AI/Local mode normalization
|   |-- localDocumentationGenerator.ts  # Local scan/analyze/write/cache runtime
|   |-- localDocumentationDocument.ts   # Complete deterministic Local document assembly
|   |-- localDocumentationModel.ts      # Canonical Local facts/model shared by Markdown and HTML
|   |-- localReadmeFacts.ts             # Exact README path-description extraction
|   |-- localBuildFacts.ts              # Makefile targets and Dockerfile source facts
|   |-- structuralModule.ts             # Shared structural module grouping
|   |-- localCodeMapData.ts             # Local interactive project-map data contract
|   |-- htmlLocalCodeMap.ts             # Question-first Local HTML project map
|   |-- localProjectDocumentation.ts    # Deterministic Local project overview
|   |-- localArchitectureDocumentation.ts # Deterministic dependency diagrams/edges
|   |-- localFileDocumentation.ts       # Deterministic per-file facts/API sections
|   |-- localDocumentationCache.ts      # Separate Local source/output fingerprint cache
|   |-- generationCacheIdentity.ts      # Canonical AI generation/cache identity versions
|   |-- generationCachePolicy.ts        # Invalidates AI-doc cache on material generation changes
|   |-- documentationValidator.ts       # Checks AI docs against source facts
|   |-- outputSanitizer.ts              # Removes unsafe/non-source-grounded output sections
|   |-- htmlTemplate.ts                 # Small HTML document composition shell
|   |-- htmlTemplatePolicy.ts           # External-asset/timestamp/local-surface policy
|   |-- htmlBaseStyles.ts               # Generated HTML base/Jelly UI styles
|   |-- htmlBaseScript.ts               # Generated HTML reader/visual runtime
|   `-- modelMetadataService.ts         # Context window metadata fetch/cache
`-- views/ # Sidebar webview host, template, styles, and client runtime
    |-- sidebarProvider.ts              # Sidebar host/state/message bridge
    |-- sidebarTemplate.ts              # CSP-aware sidebar HTML composition
    |-- sidebarStyles.ts                # Sidebar webview styles
    `-- sidebarClientScript.ts          # Sidebar webview client runtime
```

The `*Base.ts` modules are implementation details. Runtime AI code should import the public facade modules (`extension.ts`, `analyzer/sourceAnalyzer.ts`, and `services/docGenerator.ts`) so endpoint, dependency-resolution, and cache-version policies cannot be bypassed.

## Development

### Prerequisites

- Node.js 24.11+ (recommended), or the 22.x line at 22.18+
- npm 9+
- VS Code 1.146.0+

### Commands

Normal development loop:

```bash
npm ci --no-audit --no-fund
npm run check
```

`npm run check` runs TypeScript type checking plus the fast unit/regression suite. It does not launch a browser, run the Local self-audit, package a VSIX, or require Python/Playwright.

TypeScript 7 checks the extension, and esbuild produces its portable CommonJS bundle. Source analysis uses the bundled Babel parser for JavaScript, TypeScript, JSX, and TSX; the installed extension does not need a TypeScript compiler executable. Dependency versions are recorded in `package-lock.json`; use `npm ci` to reproduce the verified toolchain.

Use the heavier commands only when they are relevant:

```bash
npm run watch
npm run compile
npm run audit:self
npm run verify
npm run release:readiness
```

`npm run release:readiness` is a **release-candidate gate**, not a normal edit-loop command. It is the only canonical command that chains verification, browser acceptance, VSIX packaging, archive validation, and release evidence.

Self-audit:

`npm run audit:self` documents DocuMint's own `src/` plus `package.json` and checks release-critical Local Documentation invariants such as AST export detection, compact Markdown, Local code-map presence, run scripts, and Local HTML CDN independence.

`npm run verify` runs the regression suite and then the self-audit.

### Browser acceptance

Browser acceptance is for Local HTML/browser changes and final release validation; it is not required for ordinary extension development or for end users installing the VSIX.

Install Python Playwright once on a development/release machine when browser acceptance is needed. A virtual environment is recommended:

```bash
python3 -m venv ~/.venvs/documint-browser
~/.venvs/documint-browser/bin/python -m pip install playwright
export DOCUMINT_PYTHON="$HOME/.venvs/documint-browser/bin/python"
```

Browser scripts use `tools/run-python.mjs`, which selects an available Python 3 runtime (`python3`, `python`, or Windows `py -3`). Set `DOCUMINT_PYTHON=/custom/python` to force a specific interpreter.

If Chrome/Chromium is already installed locally, reuse it instead of downloading Playwright's bundled browser:

```bash
export CHROMIUM_EXECUTABLE="$(command -v google-chrome || command -v google-chrome-stable || command -v chromium || command -v chromium-browser)"
```

If no local Chrome/Chromium executable is available, install Playwright Chromium instead:

```bash
"$DOCUMINT_PYTHON" -m playwright install chromium
```

Then run the provider-free generated-HTML acceptance command:

```bash
npm run test:browser
```

The suite verifies navigation, reader controls, Local code-map interactions, responsive behavior, offline/external-request isolation, and AI-format chart failure isolation.

When dependency registry access is available, `npm run lockfile:generate` creates/refreshes `package-lock.json` without running package scripts. `npm run lockfile:validate` then checks the lockfile's root package identity and dependency maps against `package.json`.

If the local machine cannot reach the npm registry, run the manual **Lockfile Bootstrap** GitHub Actions workflow. It generates and validates `package-lock.json` on a network-enabled runner and uploads the lockfile plus SHA-256/metadata as an artifact without committing or pushing to the repository. Its default `run_readiness=true` input also runs the complete verify → browser acceptance → VSIX packaging/evidence gate against that transient lockfile, so the branch can be fully tested before the lockfile is committed.

With GitHub CLI installed/authenticated, the workflow can be dispatched from the current branch without opening the Actions UI:

```bash
gh auth login
npm run lockfile:bootstrap
```

Optional overrides: `DOCUMINT_BOOTSTRAP_REF=<branch>` and `DOCUMINT_BOOTSTRAP_REPO=owner/repo`.

After downloading and extracting the lockfile artifact, adopt it safely from the repository root:

```bash
npm run lockfile:adopt -- /path/to/extracted/documint-package-lock-artifact
```

The adopter uses the same shared lockfile policy as `lockfile:validate`; it validates the candidate before touching the root lockfile, verifies the Bootstrap artifact's `package-lock.sha256` when that metadata is present, replaces via a temporary file, and re-verifies the adopted SHA-256. Passing the artifact directory or its `package-lock.json` file is supported.

### Release readiness

Run this only for a release candidate, not after every source edit.

After the lockfile is committed, Python Playwright is installed, and either `CHROMIUM_EXECUTABLE` points to a local Chrome/Chromium binary or Playwright Chromium is installed, run the complete release gate with one command:

```bash
npm run release:readiness
```

It requires the local locked `@vscode/vsce` binary and does not download packaging tools at runtime. The command runs `npm run verify`, the full browser acceptance suite, packages `release-artifacts/documint-<version>.vsix`, checks the archive, and writes machine-readable evidence to `release-artifacts/readiness/readiness.json`. The evidence includes verify/browser/package timings, Local self-audit timing/report, bundle and VSIX sizes, VSIX SHA-256, and browser-result summaries.

To record a size delta against an older VSIX:

```bash
DOCUMINT_BASELINE_VSIX=/path/to/previous.vsix npm run release:readiness
```

The tag-release workflow uses this same readiness command before publishing the GitHub Release asset. After `package-lock.json` is committed, the manual **Release Readiness** GitHub Actions workflow can run the same gate on demand without enabling automatic main-push CI.

## Known Limitations

- TypeScript/JavaScript-family structure uses the TypeScript compiler AST; other languages use deterministic language-specific static analysis. Local mode is not a full semantic program prover for every language.
- Local mode does not invent business-logic explanations, intent, usage examples, or architectural rationale that cannot be established from static source evidence.
- AI documentation quality depends on the selected model and the source code/context available in the workspace.
- Cloud providers receive selected source code only after confirmation. Use Local Documentation when code must remain entirely on the machine.
- `documint.concurrentRequests` defaults to `5` for broader provider compatibility. Increase it only when your provider rate limits allow.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development rules and regression-test expectations.

- Repository: https://github.com/Wonderer-Tech/documint
- Issues: https://github.com/Wonderer-Tech/documint/issues
- Security policy: [SECURITY.md](SECURITY.md)
- Release history: [CHANGELOG.md](CHANGELOG.md)

## License

MIT. See [LICENSE](LICENSE).

### Local AI runtime settings (Ollama / LM Studio)

The AI mode's local presets obtain the selected model's loaded context before planning requests. Ollama uses its native loopback chat API; current LM Studio uses its native stateless chat API without integrations. The no-AI Local mode and cloud AI settings are unchanged.

- `documint.localContextWindow`: 0 (automatic) follows the loaded context. An explicit positive value can request a larger Ollama context, subject to model and runtime capacity. For an already loaded LM Studio instance, increase its loaded context in LM Studio first if needed.
- `documint.localMaxTokens`: 0 (automatic) uses remaining context rather than the cloud `maxTokens` ceiling.
- `documint.localConcurrentRequests`: 0 (automatic) uses advertised LM Studio slots or one Ollama request. Increase only after measuring VRAM and throughput.
- `documint.localThinking`: false requests no thinking (or the lowest available reasoning level) when the runtime reports support. Older compatibility endpoints use their server-side settings.
- `documint.localRequestTimeoutMs`: 0 means no inference deadline. Cancel generation to abort requests; optional positive values set a timeout.

Larger contexts consume more memory. Verify `ollama ps` after changing the context; an advertised model maximum is not evidence that the full window fits on your GPU. Prompt budgeting uses approximate token counts and retains response headroom. Older LM Studio endpoints that do not report loaded context require an explicit verified context setting; older Ollama versions without loaded context metadata should be updated. No automatic system service or GPU settings are changed.

#### Hybrid local AI generation

Ollama and LM Studio AI runs use one canonical source model for the project overview, verified file facts, and automatic mind map. The CPU renders API signatures, imports, relationships and other source evidence. Only executable or uncertain files need model interpretation; empty files, valid JSON, and narrowly recognized type-only import/re-export files use source facts without inference. Semantic prompts contain source once and request depth-aware behavioral explanations instead of reproducing reference tables. Oversized source is split without dropping text. Complete marked sections from partial batches are retained; failed semantic sections keep factual documentation and are not cached as successes. The sidebar reports actual token usage where the runtime exposes it, request counts, summed request times and measured Ollama decode throughput. These are not promises of a particular speedup. Cloud AI and the no-AI Local mode retain their existing behavior.
