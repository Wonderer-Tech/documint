# Local AI runtime policy

Scope: built-in Ollama and LM Studio AI providers only. No changes to deterministic Local mode, sidebar generation mode, dependency versions, or skill/plugin files.

- Replaces static local 8192 context/output fallbacks with native loaded-context discovery and explicit operator overrides. Ollama uses /api/show, /api/ps, and native /api/chat; LM Studio uses /api/v1/models and stateless /api/v1/chat when available. An unknown context is not silently treated as model capacity.
- Context-aware batch planning reserves output for each file. Complete delimited sections from partial local batches are retained; failed siblings are not cached. Native calls do not inherit cloud maxTokens, delay or retry defaults. The local timeout defaults to zero with cancellation support.
- Runtime context and output/reasoning settings participate in the local cache key. The model maximum is not automatically allocated; a larger context consumes more memory. Token counts remain estimates.
- LM Studio compatibility fallback requires a known loaded or explicitly supplied context; older runtime reasoning is server-controlled.
- Added pure-policy, cache, and mocked native transport regression tests. Full TS7 compilation, aggregate regression suite, VSIX packaging and a live GPU benchmark must be run in a connected development environment. This change was authored through the GitHub connector; the execution container cannot resolve the repository or npm registry.
