# Spoolgeist: architecture and package boundaries

## Monorepo layout (npm workspaces, TypeScript, ESM)
- **`packages/core`** — pure TypeScript, no I/O. The deterministic engine,
  expression runner (re2js), rule hashing, lifecycle, validation gate,
  untrusted-proposal parsing, onboarding prompt, ingest normalisation,
  exact decimals. Runs identically in Node and the browser.
- **`packages/app`** — React SPA (Vite), Greenbar design system. Serves as
  a static GitHub Pages demo; state in browser localStorage. All engine
  logic is imported from core; the frontend holds no business rules.
- **`packages/capture`** — RAW/9100 TCP print listener (Node `net`).
  Persists raw job bytes with SHA-256, decodes strictly, applies core
  ingestion normalisation, checks jobs against exported rules. Never
  calls an AI.

## Key boundaries
- `packages/core` performs **no I/O and never calls the AI provider**.
  The engine is a pure function: `processReport(report, ruleRecord)`.
  `aiCallCount` is the literal type `0` — do not widen it to `number`.
- The AI provider is contacted **only** by onboarding (rule drafting),
  through `onboarding-prompt.ts` (versioned, hashed prompts). Browser
  and listener never talk to any model.
- The frontend is deployable as static files; there is no server process.
- Rule storage is JSON (exported/shared), hash-verified on load. A
  hash mismatch on an active rule is a hard integrity error.

## Engine result states
`accepted` | `refusal` | `review` | `layout-mismatch` — exactly one,
with complete line accounting on every path and provenance for every
extracted value.

## Safety-relevant invariants to preserve when touching code
- Full-line RE2 matching (no search semantics); template lines may only
  repeat verbatim or the report goes to review.
- Fail-closed extraction: a value pattern that matches nothing is a
  tampered-value refusal, not a skipped line.
- Ingestion may only normalise line endings and padding, and must report
  what it changed; anything else (control chars, mid-line tabs) must
  still refuse.
