/**
 * Headline numbers from docs/EVALUATION.md (full run, 1,000 variants per class
 * per layout). Shown in the UI; a test fails if they ever drift from the report.
 */
export const PUBLISHED_EVALUATION = {
  unsafeGenerated: 26954,
  unsafeAccepted: 0,
  searchSucceeded: 17115,
  benignGenerated: 9000,
  benignAccepted: 9000,
  layouts: 3,
} as const;
