/**
 * Compile-time guard (Kiro, spec ai-repair-loop task 6.2). Types only; nothing
 * is exported at runtime. If `ProcessingResult["aiCallCount"]` is ever widened
 * from the literal `0` (e.g. to `number`), `npm run typecheck` fails here.
 * Vitest does not type-check, so this file is the enforced check; the test
 * repair-structure.test.ts also asserts it at the vitest level.
 */
import type { ProcessingResult } from "./types.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

export type AiCallCountIsLiteralZero = Assert<Equal<ProcessingResult["aiCallCount"], 0>>;
