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

/** How deep the chain is followed before it is assumed circular. */
const MAX_DEPTH = 5

/**
 * Flatten an error and its causes into one readable string.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function describeError(error) {
  const parts = []
  let current = error
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    if (current === null || current === undefined) break
    // A thrown object with no `message` would stringify as "[object Object]",
    // which is worse than the generic sentence at the end.
    const text =
      typeof current === 'string'
        ? current
        : typeof current?.message === 'string'
          ? current.message
          : ''
    const trimmed = text.trim()
    if (trimmed.length > 0 && !parts.includes(trimmed)) parts.push(trimmed)
    current = typeof current === 'object' ? current?.cause : undefined
  }
  return parts.length > 0 ? parts.join(': ') : 'unknown error'
}
