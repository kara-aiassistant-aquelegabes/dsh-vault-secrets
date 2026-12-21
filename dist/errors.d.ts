/**
 * One sentence for an error a caller has to read.
 *
 * A tool that fails inside the registry does not arrive as a plain message: the
 * batch layer wraps it in its own error and keeps the real one in `cause`, so
 * `error.message` alone reads "Tool batch execution failed" and hides the only
 * part a person can act on. Walking the chain costs nothing and turns an opaque
 * refusal into a sentence.
 *
 * @module @kara/dsh-vault-secrets/errors
 */
/**
 * Flatten an error and its causes into one readable string.
 *
 * A repeated sentence is printed once, and a cause cycle stops at the depth
 * bound instead of looping.
 *
 * @param error - thrown value, with `message` and an optional `cause` chain
 * @returns one sentence, or `'unknown error'` when nothing readable exists
 */
export declare function describeError(error: unknown): string;
