/**
 * The vault bridge: turn a vault reference into a plaintext value inside this
 * process, through the plugin's own `bitwarden_reveal`, and never return it.
 *
 * The hidden hazard this module exists for: the reveal is a real tool call, so
 * it goes through the normal pipeline and its result is a `tool/result` event.
 * The value would land in the session log in clear. So the reveal runs under a
 * `tools/post-execute` listener that swaps the logged content for a redacted
 * copy before the registry materializes it, while the caller still reads the
 * value from the in-memory `exec.value` this module captured.
 *
 * @module @kara/dsh-vault-secrets/vault-bridge
 */
import type { PluginContext } from './host.js';
import { CALL_PREFIX } from './internal-calls.js';
import type { RevealResult, RevealSource } from './types.js';
export { CALL_PREFIX };
/** The content shown in the log and to any other listener in place of a value. */
export declare const WITHHELD = "[REDACTED:SECRET:reveal ran inside secret_exec]";
/** Options of one internal reveal. */
export interface RevealOnceOptions {
    /** Narrow plugin context carrying the tools registry. */
    readonly ctx: PluginContext;
    /** Caller execution, for its turn, step, signal and agent. */
    readonly exec?: unknown;
    /** Item and field to read. */
    readonly source: RevealSource;
}
/**
 * Register the post-execute listener. It is scoped to reveals whose call id
 * the bundle minted, so a model-called reveal is untouched.
 *
 * @param ctx - narrow plugin context with `on`
 * @returns disposer; a no-op when the context has no event bus
 */
export declare function installRevealWithholding(ctx: PluginContext): () => void;
/**
 * Read one field through `bitwarden_reveal` and return the value to the
 * caller. The value never appears in the model-facing content, and this
 * function hands it back to the caller's memory only.
 *
 * What the durable result still holds is the runtime's execution-local `value`
 * next to the withheld content. No public tool API sets that field, so the
 * bundle relies on the vault plugin's log scrubber (its sweep) to erase it
 * from the session files, and the skill says so.
 *
 * @param options - context, caller execution and reveal source
 * @returns the value in memory, or a readable refusal
 */
export declare function revealOnce(options: RevealOnceOptions): Promise<RevealResult>;
