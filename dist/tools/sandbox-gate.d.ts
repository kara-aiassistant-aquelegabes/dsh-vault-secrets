/**
 * The sandbox-mode gate for one secret_exec call.
 *
 * A session at the configured `sandboxMode` may run anything. A narrower one may
 * run a command the classifier positively recognises as a read, and nothing
 * else, so a session that is deliberately restricted can still look at a private
 * repository. A filesystem write is never a read, whatever the command does:
 * `outFile` and `createCwd` are refused before the classifier is asked, because
 * a read that writes a file would defeat the mode it runs in.
 *
 * @module @kara/dsh-vault-secrets/tools/sandbox-gate
 */
import { type PluginContext } from '../host.js';
import type { SandboxMode } from '../types.js';
/** Execution view the gate reads: the agent's session decides the mode. */
export interface SandboxGateExecution {
    readonly agent?: {
        readonly session?: unknown;
    } | undefined;
}
/** Settings subset the gate enforces. */
export interface SandboxGateConfig {
    readonly sandboxMode: SandboxMode;
    readonly allowReads?: boolean | undefined;
}
/** Inputs of one sandbox gate decision. */
export interface SandboxGateOptions {
    readonly ctx: PluginContext;
    readonly exec?: SandboxGateExecution | undefined;
    readonly config: SandboxGateConfig;
    readonly programName: string;
    readonly argv: readonly string[];
    readonly writes?: readonly string[];
}
/** Verdict of the sandbox gate: allowed, and whether it ran as a read-only exception. */
export type SandboxGateResult = {
    readonly ok: true;
    readonly readOnly: boolean;
} | {
    readonly ok: false;
    readonly reason: string;
};
/**
 * Whether this session may run this command.
 *
 * @param options - context, execution, settings, resolved program name, classifier argv and writes
 * @returns allowed with its read-only flag, or the refusal naming the mode and reason
 */
export declare function sandboxGate({ ctx, exec, config, programName, argv, writes, }: SandboxGateOptions): SandboxGateResult;
