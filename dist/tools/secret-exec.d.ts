/**
 * Expose one vault field to a child process without the value reaching the
 * model, the session log, or argv.
 *
 * The contract is deliberately narrow: an item, a field, a program from the
 * allowlist and an argv array with no shell. Everything the model gets back is
 * the program's exit code and its output with every representation of the
 * secret replaced.
 *
 * Three filesystem doors are open, and each one is a write for the sandbox gate:
 * `outFile` receives the redacted stdout, `files` hands the program a path or the
 * content of a file the caller names, and `createCwd` makes a missing working
 * directory. None of them ever carries the vault value outward.
 *
 * The entry `args` template is applied before the caller's argv; argument
 * coercion and `{{secret}}` placement live in `secret-exec-args.ts`, and the
 * sandbox-mode check in `sandbox-gate.ts`.
 *
 * @module @kara/dsh-vault-secrets/tools/secret-exec
 */
import type { LoggerLike, PluginContext } from '../host.js';
import type { Allowlist, SandboxMode } from '../types.js';
import { type SecretExecTool } from './secret-exec-schema.js';
export { coerceArgv, coerceBoolean } from './secret-exec-args.js';
export type { SecretExecArgs, SecretExecRunContext, SecretExecTool } from './secret-exec-schema.js';
/** Settings subset the tool reads; a full `NormalizedConfig` satisfies it. */
export interface SecretExecConfig {
    readonly sandboxMode: SandboxMode;
    readonly allowReads?: boolean | undefined;
    readonly maxOutputBytes?: number | undefined;
    readonly maxFileBytes?: number | undefined;
}
/** Inputs of `defineSecretExec`. */
export interface DefineSecretExecOptions {
    readonly ctx: PluginContext;
    readonly configOf: () => SecretExecConfig;
    readonly allowlistOf: () => Allowlist;
    readonly logger?: LoggerLike | undefined;
}
/**
 * Build the tool definition bound to one plugin instance.
 *
 * @param options - plugin context, settings accessors and optional logger
 * @returns the `secret_exec` tool definition for the registry
 */
export declare function defineSecretExec({ ctx, configOf, allowlistOf, logger }: DefineSecretExecOptions): SecretExecTool;
