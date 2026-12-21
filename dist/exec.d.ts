/**
 * Spawn one allowlisted program with the secret in its closed environment.
 *
 * No shell, ever: `argv` reaches `spawn` as an array with `shell: false`, so a
 * value that looks like `$(...)` is data, not a command. The output is captured,
 * redacted and size-capped before it leaves this module.
 *
 * @module @kara/dsh-vault-secrets/exec
 */
import type { ProgramEntry } from './types.js';
/** Default hard ceiling on captured output per stream: a secret tool is not a log drain. */
export declare const MAX_STREAM_BYTES: number;
/** Options of one command run, after the caller's argv was assembled. */
export interface RunWithSecretOptions {
    readonly entry: ProgramEntry;
    readonly real: string;
    readonly argv: readonly string[];
    readonly secret: string;
    readonly env?: Readonly<Record<string, string>> | undefined;
    readonly cwd?: string | undefined;
    readonly timeoutMs?: number | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly inheritedEnv?: Readonly<Record<string, string | undefined>> | undefined;
    readonly maxBytes?: number | undefined;
}
/** Captured, redacted outcome of one command run. */
export interface RunWithSecretResult {
    readonly exitCode: number | null;
    readonly signal: string | null;
    readonly timedOut: boolean;
    readonly durationMs: number;
    readonly stdout: string;
    readonly stderr: string;
    readonly utf8: boolean;
    readonly redactions: number;
    readonly leaks: number;
    readonly truncated: boolean;
}
/**
 * Read a readable message from an unknown thrown value.
 *
 * @param error - thrown value
 * @returns its `message` when it has one, else its string form
 */
export declare function errorMessageOf(error: unknown): string;
/**
 * Read the machine error code of an unknown thrown value, when it carries one.
 *
 * @param error - thrown value
 * @returns the string code, or `undefined`
 */
export declare function errorCodeOf(error: unknown): string | undefined;
/**
 * Check a working directory, and create it when the caller asked for that.
 *
 * A failed `chdir` makes `spawn` report `ENOENT` with the command as its path, so
 * a typo in `cwd` reads as a missing program and sends the reader looking for a
 * binary that was never absent. Naming the directory first keeps the `ENOENT`
 * case for a program that is really missing.
 *
 * Creation is recursive, 0700 (the same closed habit as the temp file that holds
 * a key), and only for a directory that is really absent. It is the caller's
 * job to have passed the mode gate first: creating a directory is a write.
 *
 * @param cwd - working directory to check, or `undefined` for none
 * @param options - `create: true` creates a missing directory
 * @returns whether a directory was created
 */
export declare function ensureCwd(cwd: string | undefined | null, options?: {
    readonly create?: boolean;
}): {
    readonly created: boolean;
};
/**
 * Refuse a working directory that is not there before spawning.
 *
 * @param cwd - working directory to check, or `undefined` for none
 */
export declare function assertCwd(cwd: string | undefined): void;
/**
 * Run one command.
 *
 * @param options - entry, resolved binary, argv, secret and limits
 * @returns the redacted capture with exit status, timing and leak count
 */
export declare function runWithSecret(options: RunWithSecretOptions): Promise<RunWithSecretResult>;
