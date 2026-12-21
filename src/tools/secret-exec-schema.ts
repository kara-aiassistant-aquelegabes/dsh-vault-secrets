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

import { tunables } from '../config-loader.js'
import type { TextContentBlock } from '../types.js'

/** Catalog program names quoted in the tool schema; the overlay may add more. */
const CATALOG_NAMES = tunables.programs.map((program) => program.name).join(', ')

/** Raw tool arguments; the parameter schema declares them and the tool body validates each. */
export interface SecretExecArgs {
  readonly item?: unknown
  readonly field?: unknown
  readonly fieldName?: unknown
  readonly program?: unknown
  readonly argv?: unknown
  readonly files?: unknown
  readonly outFile?: unknown
  readonly createCwd?: unknown
  readonly env?: unknown
  readonly cwd?: unknown
  readonly timeoutMs?: unknown
}

/** Execution view the tool reads from the registry's run context. */
export interface SecretExecRunContext {
  readonly signal?: AbortSignal | undefined
  readonly agent?: { readonly session?: unknown } | undefined
  readonly turn?: number | undefined
  readonly step?: number | undefined
}

/** The tool definition `defineSecretExec` returns for the registry. */
export interface SecretExecTool {
  readonly name: 'secret_exec'
  readonly description: string
  readonly parameters: Readonly<Record<string, unknown>>
  readonly output: {
    readonly schema: { readonly type: 'string' }
    readonly render: (args: unknown, value: unknown) => TextContentBlock[]
  }
  execute(args: SecretExecArgs | undefined, exec?: SecretExecRunContext): Promise<string>
}

/** Model-facing description of `secret_exec`. */
export const SECRET_EXEC_DESCRIPTION =
  'Hand one vault field to an allowlisted program as an environment variable, and return the program output with the secret redacted. ' +
  'Use this, and never bitwarden_reveal, for any credential the user asks you to use. ' +
  'The value never reaches the conversation and never goes into argv. ' +
  'Item and field are named explicitly; when an item name is ambiguous, ask the user instead of guessing. ' +
  'In a session narrower than the configured sandboxMode, only a command classified as a read runs (gh pr view, gh api GET, git log, psql -c "select ..."); a write, outFile and createCwd are refused there. ' +
  'Returns JSON: exitCode, signal, timedOut, durationMs, delivery, envVar, readOnly, truncated, redactions, stdout, stdoutHead, stderr, outFile, files, filesSource, cwdCreated.'

/** Parameter schema the registry advertises for `secret_exec`. */
export const SECRET_EXEC_PARAMETERS: Readonly<Record<string, unknown>> = {
  item: { type: 'string', description: 'Vault item name (or its id when the user gave one)' },
  field: { type: 'string', description: 'password (default), username, notes, totp (env delivery only), or field with fieldName' },
  fieldName: { type: 'string', description: 'Custom field name when field is "field"' },
  program: {
    type: 'string',
    description: `Name from the allowlist: ${CATALOG_NAMES}; the overlay or profile configuration may add more.`,
  },
  argv: {
    type: 'array',
    items: { type: 'string' },
    description: 'Arguments after the program name. No shell: write "gh api user --jq .login" as ["api","user","--jq",".login"].',
  },
  files: {
    type: 'object',
    additionalProperties: true,
    description:
      'Map of name to file, referenced from argv as {{file:<name>}}. A value is an absolute path (the program receives the path) or {path, mode} with mode "path" (default) or "content" (the content becomes one argument). Several files, one flag each. Also accepts the absolute path of a JSON file that holds the map.',
  },
  outFile: {
    type: 'string',
    description:
      'Absolute path that receives the program stdout after redaction. The response then carries outFile (path, bytes, sha256) and stdoutHead instead of stdout. Needs a session at the configured sandboxMode.',
  },
  createCwd: {
    type: 'boolean',
    description:
      'Create cwd, recursively and 0700, when it does not exist. Needs cwd (absolute) and a session at the configured sandboxMode.',
  },
  env: {
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Extra environment variables, names like GH_TOKEN. The secret itself is added by the tool.',
  },
  cwd: { type: 'string', description: 'Working directory for the program' },
  timeoutMs: {
    type: 'integer',
    description: `Milliseconds before the process is killed (default ${tunables.timeouts.defaultMs}, max ${tunables.timeouts.maxMs})`,
  },
}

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
export function renderSecretExecOutput(_args: unknown, value: unknown): TextContentBlock[] {
  return [{ type: 'text', text: String(value) }]
}
