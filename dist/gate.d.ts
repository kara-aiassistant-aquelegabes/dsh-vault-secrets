/**
 * The reveal gate: a model-called `bitwarden_reveal` is refused, and the only
 * reveal that runs is the one `secret_exec` dispatches internally.
 *
 * The marker is the call id. The bundle mints one, records it in the pending
 * set, and clears it when the call settles; the registry lets a nested dispatch
 * choose that id. A model-direct call gets the registry's own `call_<hash>` id,
 * which is not in the set, so guessing the prefix gets nowhere.
 *
 * Until the batch API landed, the gate also required the caller's `parent` token.
 * That token no longer reaches a nested call: the batch starts each execution
 * from its call block, which carries no parent. The pending set is the stronger
 * of the two conditions anyway, because it is written by this process only.
 *
 * @module @kara/dsh-vault-secrets/gate
 */
import type { LoggerLike, PluginContext } from './host.js';
import { CALL_PREFIX } from './internal-calls.js';
import type { RevealAction } from './types.js';
export { CALL_PREFIX };
/** Told to the model in place of the value when it tries to reveal directly. */
export declare const GATE_DENIAL = "bitwarden_reveal is gated: the value would land in this conversation. Use secret_exec with item, field, program and argv; the vault-secrets skill has the recipes. Ask the user if the item or field is unclear.";
/** Options of the reveal gate. */
export interface GateOptions {
    /** Whether the gate is on; read on every call so a settings change applies. */
    readonly enabled: () => boolean;
    /** Actions a direct reveal gets; `deny` refuses it, anything else lets it through. */
    readonly actions: () => readonly RevealAction[];
    /** Host logger; a non-deny action logs a warning here. */
    readonly logger?: LoggerLike;
}
/**
 * Whether a reveal execution is one the bundle dispatched.
 *
 * @param exec - execution object the pre-execute event carries
 * @returns whether the tool is `bitwarden_reveal` under a minted, pending id
 */
export declare function isInternalReveal(exec: unknown): boolean;
/**
 * Register the pre-execute gate on a context.
 *
 * @param ctx - narrow plugin context with `on`
 * @param options - enabled/actions readers and the host logger
 * @returns disposer; a no-op when the context has no event bus
 */
export declare function installGate(ctx: PluginContext, options: GateOptions): () => void;
