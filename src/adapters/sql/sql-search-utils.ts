/**
 * Shared SQL LIKE pattern escaping helpers (TKCT-BT-1.0, B1-04, PROBE-BUG-07).
 * Always pair with `ESCAPE '\\'` in PostgreSQL `LIKE` predicates.
 */

export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function buildContainsLikePattern(raw: string): string {
  return `%${escapeLikePattern(raw)}%`;
}
