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
export declare const CALL_PREFIX = "secret_exec:";
/**
 * Mint the id for one reveal and remember it until it settles.
 *
 * @param turn - model turn number, when the execution carries one
 * @param step - model step number within the turn
 * @returns the minted call id
 */
export declare function mintCallId(turn?: unknown, step?: unknown): string;
/**
 * Whether this id belongs to a reveal the bundle is running right now.
 *
 * @param callId - id read from an execution or a call block
 * @returns whether the id is still pending
 */
export declare function isMintedCallId(callId: unknown): boolean;
/**
 * Forget an id once its call has settled.
 *
 * @param callId - id to remove from the pending set
 * @returns whether the id was pending
 */
export declare function consumeCallId(callId: unknown): boolean;
/**
 * How many ids are open, for the tests.
 *
 * @returns the size of the pending set
 */
export declare function pendingCount(): number;
