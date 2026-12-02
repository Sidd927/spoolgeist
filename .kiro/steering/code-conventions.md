# Spoolgeist: TypeScript and code conventions

- TypeScript strict everywhere: `strict`, `exactOptionalPropertyTypes`,
  `noUncheckedIndexedAccess`, `verbatimModuleSyntax`. ESM + NodeNext;
  intra-package imports use `.js` extensions.
- Test files live in `src/__tests__/` and are excluded from the
  production build tsconfigs (`tsconfig.test.json` carries vitest types).
- Vitest + fast-check (`@fast-check/vitest`). Property tests are tagged
  with the correctness property they validate.
- Prefer plain functions and discriminated unions over classes; keep
  core modules import-free of Node APIs so they run in the browser.
- Determinism: no `Date.now()` / `performance.now()` in output payloads;
  timestamps derive from inputs (e.g. `report.submittedAt`).
- Money-quote comments: modules carrying a safety contract open with a
  comment stating the invariants they enforce.
- Errors are thrown with descriptive names (`IntegrityError`,
  `RuleNotActiveError`); never swallow, never convert a hard error into
  a soft result.
- Run `npm run typecheck` and `npm test` before committing. CI
  (`.github/workflows/pages.yml`) enforces both plus the adversarial
  evaluation threshold.
