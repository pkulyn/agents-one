# Web Agent Runtime retirement

Doubao, ChatGPT and Grok browser-backed Runtimes are retired; the split-screen [[web-preview]] remains available.

## Runtime boundary

The adapter catalogue, onboarding, login controls and dispatch no longer offer `web-agent` or `local-web` Runtimes. Legacy definitions stay on disk unchanged, including when another Runtime is saved.

Existing transcripts and schedules are not migrated or deleted. An old schedule referencing a retired Runtime keeps its run history but does not dispatch. No provider browser profile or login storage is cleared.
