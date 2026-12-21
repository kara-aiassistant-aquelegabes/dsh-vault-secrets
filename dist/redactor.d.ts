/**
 * Replace every representation of an injected value in captured output.
 *
 * The value itself is never printed, logged or persisted here: the caller keeps
 * it in memory for the length of one call and drops it. What this module adds is
 * breadth, because a program that echoes a secret rarely echoes it raw. Base64,
 * URL encoding, JSON escaping and the truncated/hex variants are the shapes a
 * child process actually produces.
 *
 * @module @kara/dsh-vault-secrets/redactor
 */
/** The token that stands in for a redacted value. */
export declare const REDACTION = "[REDACTED:SECRET]";
/** Outcome of replacing every representation of a value in one text. */
export interface RedactionResult {
    readonly text: string;
    readonly replacements: number;
}
/**
 * A value encoded in one of the shapes a program produces from it.
 *
 * @param value - raw vault value
 * @returns every representation, from longest to shortest
 */
export declare function encodingsOf(value: string): string[];
/**
 * A hex dump of an ASCII value: the bytes separated by spaces. Kept apart from
 * {@link encodingsOf} because the short-value token rule would misread it.
 *
 * @param value - raw vault value
 * @returns the spaced dump, or `undefined` when the value is not short ASCII
 */
export declare function hexDumpOf(value: string): string | undefined;
/**
 * Replace every occurrence of every given secret with {@link REDACTION}.
 *
 * Longest representation first, so an encoded form that contains the raw value
 * is replaced once and the raw value does not leave a fragment behind.
 *
 * @param text - captured output
 * @param secrets - raw values, as read from the vault
 * @returns the scrubbed text and how many representations were replaced
 */
export declare function redact(text: string, secrets: readonly string[] | undefined): RedactionResult;
/**
 * Count how many representations of a secret still appear in a text. Zero is
 * the only acceptable answer on a result the model is about to read.
 *
 * @param text - text to inspect
 * @param secrets - raw values, as read from the vault
 * @returns how many encoded representations are still present
 */
export declare function leaksIn(text: string, secrets: readonly string[] | undefined): number;
