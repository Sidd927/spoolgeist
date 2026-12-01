/**
 * ingest.ts — turns captured print text into lines for the engine, applying
 * ONLY normalisations that cannot change what a printout says, and reporting
 * each one. Written by Claude Code (1 Dec 2026, WINNING_PLAYBOOK.md G2): real
 * print streams use CRLF and right-pad lines with spaces, and the strict
 * whole-line engine refused every such line.
 *
 * Applied (and counted):
 *   - CRLF and lone CR line endings become line breaks;
 *   - trailing spaces and tabs at the end of a line are removed;
 *   - form feeds at the START of a line (a page eject) are removed;
 *   - one empty line produced by a final line terminator is dropped.
 * Never applied: anything inside a line. Tabs between words, NUL and other
 * control characters, non-ASCII look-alikes stay exactly as captured, so the
 * engine refuses them as unexplained.
 */

export interface IngestNotes {
  /** Line breaks that were CRLF or a lone CR. */
  crLineEndings: number;
  /** Lines that lost trailing spaces or tabs. */
  trailingWhitespaceLines: number;
  /** Page-eject form feeds removed from the start of lines. */
  pageEjects: number;
  /** A final empty line from the terminating newline was dropped. */
  finalNewline: boolean;
}

export interface IngestResult {
  lines: string[];
  notes: IngestNotes;
}

export function normalizePrintout(text: string): IngestResult {
  const notes: IngestNotes = { crLineEndings: 0, trailingWhitespaceLines: 0, pageEjects: 0, finalNewline: false };
  const raw: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\r") {
      notes.crLineEndings++;
      if (text[i + 1] === "\n") i++;
      raw.push(current);
      current = "";
    } else if (ch === "\n") {
      raw.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  raw.push(current);
  if (raw.length > 1 && raw[raw.length - 1] === "") {
    raw.pop();
    notes.finalNewline = true;
  }
  const lines = raw.map((line) => {
    let l = line;
    while (l.startsWith("\f")) {
      l = l.slice(1);
      notes.pageEjects++;
    }
    const trimmed = l.replace(/[ \t]+$/, "");
    if (trimmed !== l) notes.trailingWhitespaceLines++;
    return trimmed;
  });
  return { lines, notes };
}

/** One human-readable sentence about what normalisation did, or null if nothing. */
export function describeIngest(n: IngestNotes): string | null {
  const parts: string[] = [];
  if (n.crLineEndings) parts.push(`${n.crLineEndings} Windows/CR line ending${n.crLineEndings === 1 ? "" : "s"} converted`);
  if (n.trailingWhitespaceLines) parts.push(`trailing spaces removed from ${n.trailingWhitespaceLines} line${n.trailingWhitespaceLines === 1 ? "" : "s"}`);
  if (n.pageEjects) parts.push(`${n.pageEjects} page-eject form feed${n.pageEjects === 1 ? "" : "s"} removed`);
  return parts.length ? parts.join("; ") + "." : null;
}
