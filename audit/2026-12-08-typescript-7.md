# TypeScript 7 and current dependency migration

**Branch:** `feat/interactive-ai-mind-map`

**Base:** `0300a4b7af60825da323a6329c2c4a5c8bffa506`

**Status:** Implemented and verified.

## Requirement

Keep TypeScript 7, upgrade direct npm packages to their current stable releases, make the extension compatible, verify the result, and push this feature branch. The existing Generation Mode control and automatic Mind Map within generated documentation retain their behavior. No main merge, release, or workflow dispatch is included.

## Compatibility decisions

- TypeScript 7.0.2 supplies `tsc`. Its main module exports version information rather than the previous synchronous JavaScript Compiler API. The unstable compiler client needs a platform-specific native executable; shipping one inside a portable VSIX would change the extension's distribution model.
- Use `@babel/parser` 8.1.5 for the existing syntactic JavaScript/TypeScript analyzer, with type-only `@babel/types` 8.1.5. Keep AST-backed imports, exports, scope, source spans, documentation comments, environment references, and source notes. No TypeScript 5/6 alias or vendored compiler is retained.
- Use the existing esbuild dependency for test-only TypeScript transpilation. Keep the esbuild API external to the test bundle so it can resolve its own build binary. The production extension bundles the parser and needs neither esbuild nor TypeScript executables at runtime.
- Include the bundled Babel parser's copyright and complete MIT permission notice in the packaged `NOTICE`; identify TypeScript as a development-only compiler.
- Explicit Node ambient types and bundler module resolution make the TypeScript 7 typecheck match the esbuild module pipeline.
- Upgrade VS Code declarations to 1.146.0 and align the declared VS Code minimum to 1.146.0, as required by VSCE's compatibility validation. Babel 8 requires Node `^22.18.0 || >=24.11.0`; development documentation and workflow Node 24 agree with that requirement.
- Refresh transitive dependencies within their parents' supported ranges. Retain the scoped VSCE minimatch 11.0.11 override already validated on this branch. npm generates the lockfile; no integrity entries are hand-edited.
- Invalidate Local output cache v33 → v34 and AI generation policy v14 → v15 so cached analysis from the earlier parser does not survive the migration.
- Correct the sidebar browser fixture to dispatch the real `complete` message and verify disabled/enabled button transitions. This corrects the test's completion signal without altering the production sidebar.

## Resolved direct dependencies

All nine direct dependencies match npm's stable `latest` tag at verification time:

| Package | Version |
| --- | --- |
| `typescript` | 7.0.2 |
| `@babel/parser` | 8.1.5 |
| `@babel/types` | 8.1.5 |
| `@types/node` | 26.6.11 |
| `@types/vscode` | 1.146.0 |
| `@vscode/vsce` | 4.1.1 |
| `axios` | 1.22.0 |
| `esbuild` | 0.28.2 |
| `marked` | 18.4.1 |

## Parser review and recovery

Nine added regressions cover TSX, ambient/generic signatures, import attributes, static dynamic imports, comments/templates, incomplete files, deferred imports, both decorator dialects, and Unicode environment identifiers. Independent comparison against the former analyzer found three compatibility gaps (standard decorator placement, deferred imports, and direct Unicode environment names); all were corrected with regression coverage.

The parser retains recoverable syntax errors structurally. When a syntax error prevents building a tree, it tries at most twelve progressively shorter original-source prefixes with both decorator dialects. Only successfully parsed original bytes contribute facts. Material after an unrecoverable construct may be omitted, and a file with no valid prefix contributes no detected structural facts. Nested suffixes are never reinterpreted as module scope; no regex fallback invents symbols or dependencies.

## Verification evidence

Verification ran on Linux x64 with Node 24.22.3, TypeScript 7.0.2, Python Playwright, and Chromium 158.0.8127.0.

- Fresh `npm ci --no-audit --no-fund`: PASS. `npm outdated --json` returned `{}`. `npm audit --json` reported zero known vulnerabilities. `npm ls --depth=0` confirmed all nine versions above. The lockfile contains TypeScript 7.0.2 only, no TypeScript 5/6 alias and no `glob` package.
- Final `CHROMIUM_EXECUTABLE=/tmp/chromium npm run release:readiness`: PASS after the last analyzer fix. This includes TypeScript 7 typecheck, extension bundling, **483 regression tests / 0 failures**, **24 Local self-audit assertions across 104 source files**, lockfile identity, browser acceptance, VSIX packaging, and archive integrity.
- Browser acceptance: **6 navigation + 6 reader + 7 Mind Map/sidebar fixtures** passed. Coverage includes the generated report, source/AI/fallback maps, malicious text, a 700-file map, search, focus, exports, responsive layout, empty input, and actual sidebar completion state. Browser evidence contains no reported runtime errors.
- Final documentation and Babel attribution were packaged again with the installed local VSCE, followed by `unzip -t` and direct archive comparisons. The VSIX has **11 files**, **455,939 bytes**, SHA-256 `3dccb4c7e93b0850d6bf0ca97e1971296e5f855cd02347103db88a598af3b0c7`. Its **2,039,528-byte** JavaScript bundle, manifest and NOTICE match current source/build files; no `node_modules`, native compiler, old skill package, or nested archive is included.
- Extracted-VSIX activation smoke: PASS on Node 24.22.3. Runtime loading permits only Node builtins and a mocked VS Code boundary; activation/deactivation, 12 registered commands, sidebar CSP/settings restoration, Generation Mode, absent Mind Map dropdown, and the no-workspace guard pass with zero network requests.
- Independent analyzer review and `git diff --check`: PASS. All three identified compatibility regressions were fixed before the final readiness run.

Reproducible machine evidence remains under ignored `release-artifacts/readiness/` and `test-results/`. This validation uses mocked provider/VS Code boundaries and real Chromium reports; it is not a live Ollama run or a full VS Code Extension Host test. No release or workflow dispatch was performed.

## Primary references

- [TypeScript 7.0 announcement and API transition](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)
- [TypeScript 7.1 RC API design](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-rc/)
- [Babel parser options and recovery limits](https://babeljs.io/docs/babel-parser)
- [TypeScript ambient type configuration](https://www.typescriptlang.org/tsconfig/types.html)
- [esbuild transform API](https://esbuild.github.io/api/#transform)
