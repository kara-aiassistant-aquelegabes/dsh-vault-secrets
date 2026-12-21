/**
 * Resolve one `program` request to an enabled, installed entry and build the
 * closed environment of its child process.
 *
 * Every refusal names what to do next: a disabled entry gives the overlay path
 * and the minimal JSON to enable it, an unknown program lists the allowed names
 * and the shape of a new entry, a forbidden binary says it stays forbidden even
 * in the overlay, and a broken overlay appends its problem to the refusal
 * without stopping the other programs.
 *
 * @module @kara/dsh-vault-secrets/programs/resolve
 */
import type { ProgramEntry } from '../types.js';
import { forbiddenRefusal } from './inspect.js';
import type { AllowlistView } from './types.js';
/** Outcome of resolving a requested program. */
export type ResolveProgramResult = {
    readonly ok: true;
    readonly entry: ProgramEntry;
    readonly real: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
/**
 * Resolve one program request to an enabled, installed entry.
 *
 * @param list - merged allowlist, or a minimal `{ entries }` view
 * @param program - requested program name, alias or path
 * @returns the entry and the resolved real binary, or a refusal naming the next step
 */
export declare function resolveProgram(list: AllowlistView, program: unknown): ResolveProgramResult;
/**
 * Build the closed environment a child process receives.
 *
 * Only the base keys the process needs plus what the call asks for are
 * forwarded; the DSH process environment is never forwarded whole, because it
 * holds provider keys, the vault master password and the GitHub token.
 *
 * @param entry - resolved program entry whose `envVar` receives the secret
 * @param secret - vault value to inject for `env` delivery
 * @param requested - extra variables the caller named
 * @param inherited - source environment the base keys are read from
 * @returns the complete environment for `spawn`
 */
export declare function childEnv(entry: ProgramEntry, secret: string, requested?: Readonly<Record<string, string>> | null, inherited?: Readonly<Record<string, string | undefined>> | null): Record<string, string>;
/** Re-exported for refusal tests and callers that phrase a forbidden binary. */
export { forbiddenRefusal };
