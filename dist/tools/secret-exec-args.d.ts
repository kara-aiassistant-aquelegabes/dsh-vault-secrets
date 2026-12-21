/**
 * Argument handling for secret_exec: coercion, limits and the entry args template.
 *
 * The entry `args` template is prepended to every call, so the program runs as
 * `[real, ...entry.args, ...callerArgv]`. `{{secret}}` is the temp file path of
 * file delivery and is legal only there; `env` and `stdin` entries never put it
 * in argv. The occurrence rule and limit checks run before the vault is read, so
 * a bad call costs no reveal.
 *
 * @module @kara/dsh-vault-secrets/tools/secret-exec-args
 */
import type { ProgramEntry } from '../types.js';
/** Outcome of normalizing the `argv` argument. */
export type CoerceArgvResult = {
    readonly ok: true;
    readonly values: string[];
} | {
    readonly ok: false;
    readonly reason: string;
};
/** Outcome of normalizing the `createCwd` argument. */
export type CoerceBooleanResult = {
    readonly ok: true;
    readonly value: boolean;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** Outcome of normalizing the `env` argument. */
export type CoerceEnvResult = {
    readonly ok: true;
    readonly env: Record<string, string>;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** Outcome of a validation that either passes or names its refusal. */
export type ArgCheckResult = {
    readonly ok: true;
} | {
    readonly ok: false;
    readonly reason: string;
};
/**
 * Normalize the `argv` argument into a list of strings.
 *
 * The declared shape is an array, and through the registry that is what
 * arrives. A session can also deliver the same value serialized as a JSON
 * string (observed in session-46fea80e: `"argv":"[\"user\"]"`), and silently
 * running the program with no arguments would look like success. Both shapes
 * are accepted; anything else is refused instead of guessed.
 *
 * @param value - raw `argv` argument
 * @returns the string list, or why the value was refused
 */
export declare function coerceArgv(value: unknown): CoerceArgvResult;
/**
 * Normalize `createCwd` into a boolean, refusing a shape it cannot read.
 *
 * The declared type is boolean, and a session can deliver the same value as text
 * (as `argv` already can), so both spellings are accepted. Anything else is
 * refused instead of guessed, because a directory created by accident is a write
 * the caller did not ask for.
 *
 * @param value - raw `createCwd` argument
 * @returns the boolean value, or why it was refused
 */
export declare function coerceBoolean(value: unknown): CoerceBooleanResult;
/**
 * Normalize the extra `env` argument into a closed map of variable names.
 *
 * Keys are validated here, before the vault is read, so a malformed variable
 * name is refused as `env` instead of surfacing as a spawn failure.
 *
 * @param value - raw `env` argument
 * @returns the string map, or why the value was refused
 */
export declare function coerceEnv(value: unknown): CoerceEnvResult;
/**
 * Refuse an argv element over the character or byte ceiling before the vault is read.
 *
 * @param argv - caller argv elements
 * @returns ok, or the first element that breaks a limit and which one
 */
export declare function checkArgvLimits(argv: readonly string[]): ArgCheckResult;
/**
 * Check `{{secret}}` placement across the entry args template and the caller argv.
 *
 * `file` delivery substitutes the temp file path across both lists; `env` and
 * `stdin` entries never substitute it anywhere. At most one occurrence is
 * allowed overall, so a second placeholder cannot point at a path the caller
 * did not get.
 *
 * @param entry - resolved allowlist entry, with its args template
 * @param callerArgv - caller argv elements before file substitution
 * @returns ok, or why the placeholder placement was refused
 */
export declare function validateSecretPlaceholders(entry: ProgramEntry, callerArgv: readonly string[]): ArgCheckResult;
/**
 * The argument list after the program name: the entry args template, then the caller's.
 *
 * This is what the classifier sees, so a template flag cannot hide a write from
 * the sandbox gate.
 *
 * @param entry - resolved allowlist entry, with its args template
 * @param callerArgv - caller argv elements, after file substitution when files were declared
 * @returns the combined argument list
 */
export declare function combinedArgs(entry: ProgramEntry, callerArgv: readonly string[]): string[];
/**
 * Assemble the full argv passed to `spawn`: real binary first, then template, then caller.
 *
 * @param entry - resolved allowlist entry, with its args template
 * @param real - absolute path of the resolved binary
 * @param callerArgv - caller argv elements, after file substitution when files were declared
 * @returns `[real, ...entry.args, ...callerArgv]`
 */
export declare function buildArgv(entry: ProgramEntry, real: string, callerArgv: readonly string[]): string[];
/**
 * Clamp the caller timeout into the configured range so a turn cannot hang.
 *
 * @param value - raw `timeoutMs` argument
 * @returns a whole number of milliseconds within the configured bounds
 */
export declare function clampTimeout(value: unknown): number;
