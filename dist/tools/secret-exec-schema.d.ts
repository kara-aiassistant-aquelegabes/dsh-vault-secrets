/**
 * The `secret_exec` tool definition surface: description, parameter schema and renderer.
 *
 * Kept apart from the orchestration in `secret-exec.ts` so the model-facing text
 * and the argument shapes can be reviewed and exported without reading the
 * execution pipeline. The catalog names and timeout bounds quoted here come from
 * `config.json` through the typed tunables.
 *
 * @module @kara/dsh-vault-secrets/tools/secret-exec-schema
 */
import type { TextContentBlock } from '../types.js';
/** Raw tool arguments; the parameter schema declares them and the tool body validates each. */
export interface SecretExecArgs {
    readonly item?: unknown;
    readonly field?: unknown;
    readonly fieldName?: unknown;
    readonly program?: unknown;
    readonly argv?: unknown;
    readonly files?: unknown;
    readonly outFile?: unknown;
    readonly createCwd?: unknown;
    readonly env?: unknown;
    readonly cwd?: unknown;
    readonly timeoutMs?: unknown;
}
/** Execution view the tool reads from the registry's run context. */
export interface SecretExecRunContext {
    readonly signal?: AbortSignal | undefined;
    readonly agent?: {
        readonly session?: unknown;
    } | undefined;
    readonly turn?: number | undefined;
    readonly step?: number | undefined;
}
/** The tool definition `defineSecretExec` returns for the registry. */
export interface SecretExecTool {
    readonly name: 'secret_exec';
    readonly description: string;
    readonly parameters: Readonly<Record<string, unknown>>;
    readonly output: {
        readonly schema: {
            readonly type: 'string';
        };
        readonly render: (args: unknown, value: unknown) => TextContentBlock[];
    };
    execute(args: SecretExecArgs | undefined, exec?: SecretExecRunContext): Promise<string>;
}
/** Model-facing description of `secret_exec`. */
export declare const SECRET_EXEC_DESCRIPTION: string;
/** Parameter schema the registry advertises for `secret_exec`. */
export declare const SECRET_EXEC_PARAMETERS: Readonly<Record<string, unknown>>;
/**
 * Render the tool's canonical string value as the one text block the model reads.
 *
 * The registry calls `render(arguments, value)`: the value is the SECOND
 * parameter. A one-parameter render receives the arguments object and publishes
 * "[object Object]" while the real output is thrown away.
 *
 * @param _args - validated arguments, unused by this renderer
 * @param value - canonical string value the tool returned
 * @returns one text content block carrying the value
 */
export declare function renderSecretExecOutput(_args: unknown, value: unknown): TextContentBlock[];
