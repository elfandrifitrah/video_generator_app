# Local Storage, Cast Library & Streaming Exports

## Storage Backends

1. **File System Access API (`fsAccessBackend.ts`):** Default on Chromium desktop. Persists the directory handle in IndexedDB, checks `queryPermission` on reload, and shows a **Reconnect Folder** banner if permission is revoked.
2. **OPFS + IndexedDB (`opfsBackend.ts`):** Automatic fallback for Safari, Firefox, or when folder access is declined. Calls `navigator.storage.persist()` and monitors `navigator.storage.estimate()` to warn when free quota drops below 2 GiB.
3. **Memory Backend (`memoryBackend.ts`):** Deterministic test double used by unit tests and offline E2E runs.

## Workspace Layout

```text
<workspace-root>/
├── cast/
│   └── <character-id>/
│       └── reference.png          # Canonical Cast Library references
└── projects/
    └── <project-id>/
        ├── project.json           # Atomically written state
        ├── project.json.bak       # Previous version backup
        ├── references/            # Copied from cast/ or generated (SHA-256 verified)
        ├── keyframes/
        ├── clips/
        ├── audio/
        ├── music/
        ├── sfx/
        ├── captions/
        ├── thumbnails/
        ├── exports/
        │   ├── final.mp4
        │   ├── publish-pack/
        │   └── fallback-render/   # manifest.json, render.sh, render.bat (if OOM)
        └── logs/
            └── events.ndjson      # Append-only redacted event log
```

## Atomic Writes & Streaming ZIP Export

- `saveProjectJson()` writes the previous `project.json` to `project.json.bak` and writes new files atomically via temp-file-then-replace.
- `zipExport.ts` uses `client-zip` with an async generator so multi-gigabyte project archives stream directly to disk without buffering the entire ZIP in RAM.
