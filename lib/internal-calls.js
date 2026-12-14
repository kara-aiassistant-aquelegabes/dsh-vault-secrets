/**
 * The ids this bundle minted for its own reveals.
 *
 * The registry used to hand a nested call the caller's `parent` token, and the
 * reveal gate asked for it: a model-called reveal carries no parent, a bundle
 * call does. The batch API that replaced it starts every execution from the call
 * block alone, so a parent never reaches the tool and the marker had to change.
 *
 * What replaces it is this set. Only this process writes to it, and it is written
 * immediately before the dispatch and cleared immediately after, so a reveal the
 * model asks for cannot be inside it whatever id it guesses. The prefix stays as
 * a readable label, not as the proof.
 *
 * @module @kara/dsh-vault-secrets/internal-calls
 */

/** Every bundle call mints an id with this prefix. */
export const CALL_PREFIX = 'secret_exec:'

/** Ids minted and not yet settled. */
const pending = new Set()

let sequence = 0

/**
 * Mint the id for one reveal and remember it until it settles.
 *
 * @param {number} [turn] @param {number} [step]
 * @returns {string}
 */
export function mintCallId(turn, step) {
  sequence += 1
  const id = `${CALL_PREFIX}${turn ?? 0}.${step ?? 0}.${sequence}`
  pending.add(id)
  return id
}

/**
 * Whether this id belongs to a reveal the bundle is running right now.
 *
 * @param {unknown} callId
 * @returns {boolean}
 */
export function isMintedCallId(callId) {
  return typeof callId === 'string' && pending.has(callId)
}

/**
 * Forget an id once its call has settled.
 *
 * @param {unknown} callId
 * @returns {boolean} whether the id was pending
 */
export function consumeCallId(callId) {
  return typeof callId === 'string' && pending.delete(callId)
}

/** How many ids are open, for the tests. @returns {number} */
export function pendingCount() {
  return pending.size
}
