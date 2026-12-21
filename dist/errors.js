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
const MAX_DEPTH = 5;
/** Read the readable message of one link in an error chain, or an empty string. */
function messageOf(value) {
    if (typeof value === 'string')
        return value;
    if (value !== null && typeof value === 'object') {
        // A thrown object with no `message` would stringify as "[object Object]",
        // which is worse than the generic sentence at the end.
        const message = Reflect.get(value, 'message');
        if (typeof message === 'string')
            return message;
    }
    return '';
}
/** Read the `cause` of one link in an error chain, when it carries one. */
function causeOf(value) {
    if (value !== null && typeof value === 'object')
        return Reflect.get(value, 'cause');
    return undefined;
}
/**
 * Flatten an error and its causes into one readable string.
 *
 * A repeated sentence is printed once, and a cause cycle stops at the depth
 * bound instead of looping.
 *
 * @param error - thrown value, with `message` and an optional `cause` chain
 * @returns one sentence, or `'unknown error'` when nothing readable exists
 */
export function describeError(error) {
    const parts = [];
    let current = error;
    for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
        if (current === null || current === undefined)
            break;
        const trimmed = messageOf(current).trim();
        if (trimmed.length > 0 && !parts.includes(trimmed))
            parts.push(trimmed);
        current = causeOf(current);
    }
    return parts.length > 0 ? parts.join(': ') : 'unknown error';
}
