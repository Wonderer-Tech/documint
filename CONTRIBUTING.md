# Contributing to DocuMint

Thanks for helping improve DocuMint.

## First contribution: try it and report what you find

You do **not** need to fork the repository to help. Install [DocuMint from the Marketplace](https://marketplace.visualstudio.com/items?itemName=wonderertech.documint) and use **Local Documentation — No AI** on a project you are allowed to inspect. Open the generated `documint/documentation.html` and test the entry-point overview, module relationships and search/navigation.

Share open-ended questions and experiences in [GitHub Discussions](https://github.com/Wonderer-Tech/documint/discussions), join the [developer challenge (#10)](https://github.com/Wonderer-Tech/documint/issues/10), or open a separate [bug report](https://github.com/Wonderer-Tech/documint/issues/new/choose) for an actionable defect. Helpful reports include the DocuMint version, OS, VS Code version, language, approximate project size, expected versus actual behavior, and a minimal *sanitized* reproduction. Do not submit proprietary source code, API tokens or secrets.

For code contributions, first check the [open issues](https://github.com/Wonderer-Tech/documint/issues) for an unclaimed focused task. Comment on the issue with your approach; fork the repository if needed, keep changes scoped, add a focused regression test, run `npm run check` and submit a PR linking to the issue. Maintainers review contributions for correctness, security, test coverage and consistency with the source-grounded Local mode.

Stars and Marketplace ratings are appreciated but **never** required for reporting bugs, participating or having a PR reviewed. Reviews should reflect actual experience, including criticism.

## Development setup

Prerequisites:

- Node.js 24.11+ (recommended), or the 22.x line at 22.18+
- npm 9+
- VS Code 1.146.0+

Install and run the normal development gate:

```bash
npm install
npm run check
```

`npm run check` runs type checking plus the fast unit/regression suite. Use `npm run watch` while developing the extension. Do not run browser acceptance, self-audit, or VSIX packaging after every ordinary edit.

## Project rules

### Keep Local mode source-grounded

Local Documentation must remain deterministic and provider-independent.

A Local-mode statement should come from a source fact such as:

- parsed declarations/imports;
- resolved project dependencies;
- package/extension manifest metadata;
- explicit module/package documentation;
- exact README path descriptions;
- mechanically derived counts or graph relationships.

Do not add semantic guesses such as business intent, architectural rationale, risk claims, or refactoring recommendations to Local mode unless the source proves them.

### Keep one canonical Local data model

Local Markdown and Local HTML should consume `LocalDocumentationModel` rather than independently re-deriving project facts.

### Preserve public facades

Runtime code should use the public facade modules rather than importing implementation-base modules directly.

Examples:

- `src/analyzer/sourceAnalyzer.ts`
- `src/services/docGenerator.ts`
- `src/extension.ts`

### Settings

New settings are published under `documint.*`.

Legacy explicit `aiDocGenerator.*` settings are compatibility aliases. Runtime configuration reads must use the bridge in `src/config/configuration.ts`.

Command IDs intentionally remain `aiDocGenerator.*` for compatibility unless a separate command-ID migration is designed.

## Tests

Every behavior change should include a focused regression test.

Tests live in `test/*.test.ts` and are aggregated through `test/all.test.ts`. The aggregate suite verifies that every sibling test file is imported, so register every new test module.

Prefer behavior-level assertions over exact implementation strings, helper names, CSS class inventories, or generated-source substrings. A refactor that preserves observable behavior should not break a regression test.

For Local HTML/browser changes, test:

- source/data correctness;
- keyboard behavior;
- offline behavior;
- failure isolation;
- mobile/focus behavior when relevant.

Run `npm run test:browser` only when browser-facing behavior changed or when preparing a release candidate.

## Generated files and releases

Do not commit generated `documint/` output as source changes.

Do not force-add new VSIX binaries to normal source commits. Release packaging should remain separate from application-source review.

For a release candidate only, first generate/refresh `package-lock.json` from a registry-enabled checkout (or use the manual **Lockfile Bootstrap** workflow), run `npm run lockfile:validate`, then commit the validated lockfile. Install locked dependencies with `npm ci`, install Python Playwright, and either set `CHROMIUM_EXECUTABLE` to an installed Chrome/Chromium binary or install Playwright Chromium. Then run:

```bash
npm run release:readiness
```

The readiness command is intentionally strict: it runs unit/regression verification, the Local self-audit, full generated-HTML browser acceptance, local-only VSIX packaging, and archive validation. Evidence is written under `release-artifacts/readiness/`; the VSIX is written under `release-artifacts/`. Both directories are ignored by Git and excluded from the VSIX.

Set `DOCUMINT_BASELINE_VSIX` to an earlier VSIX path when a before/after package-size delta is required. Browser scripts automatically select Python 3 through `tools/run-python.mjs`; set `DOCUMINT_PYTHON` when a specific interpreter is required. Set `CHROMIUM_EXECUTABLE` to reuse an existing Chrome/Chromium binary and avoid a separate Playwright browser download.

The Lockfile Bootstrap workflow has read-only repository permissions and never commits or pushes. By default it also runs the full readiness gate against the transient generated lockfile and uploads readiness/VSIX evidence; disable its `run_readiness` input only when you want the lockfile artifact by itself.

If GitHub CLI is installed, dispatch the current branch with `npm run lockfile:bootstrap` after authenticating with `gh auth login`. Use `DOCUMINT_BOOTSTRAP_REF` or `DOCUMINT_BOOTSTRAP_REPO` only when the current Git branch/repository should not be used.

After downloading/extracting the artifact, do not manually overwrite the root lockfile. Adopt it with:

```bash
npm run lockfile:adopt -- /path/to/extracted/artifact
```

The command validates the artifact against the current `package.json` before replacement, verifies Bootstrap `package-lock.sha256` metadata when present, and verifies the adopted checksum after replacement. Once the validated `package-lock.json` exists on the branch, the manual **Release Readiness** workflow runs the same gate directly from the committed lockfile without changing the automatic-main CI policy.

## Pull requests

Keep changes focused and explain:

1. what problem is being solved;
2. which source facts or runtime behavior changed;
3. which tests cover the change;
4. whether Local/AI behavior or generated output changed;
5. whether cache compatibility needs to be bumped.

See [SECURITY.md](SECURITY.md) for vulnerability reports.
