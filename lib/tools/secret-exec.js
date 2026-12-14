/**
 * Expose one vault field to a child process without the value reaching the
 * model, the session log, or argv.
 *
 * The contract is deliberately narrow: an item, a field, a program from the
 * allowlist and an argv array with no shell. Everything the model gets back is
 * the program's exit code and its output with every representation of the
 * secret replaced.
 *
 * @module @kara/dsh-vault-secrets/tools/secret-exec
 */

import { resolveProgram } from '../allowlist.js'
import { classifyCommand } from '../classify.js'
import { describeError } from '../errors.js'
import { assertCwd, runWithSecret } from '../exec.js'
import { redact } from '../redactor.js'
import { revealOnce } from '../vault-bridge.js'

/** How to phrase a refusal when the session is narrower than `sandboxMode`. */
const MODE_HINT = 'A command classified as a read runs in any session; switch to the configured sandboxMode to run anything else.'

/**
 * Whether this session may run this command.
 *
 * A session at `sandboxMode` may run anything. A narrower one may run a command
 * the classifier positively recognises as a read, and nothing else, so a session
 * that is deliberately restricted can still look at a private repository.
 *
 * @param {object} options
 * @param {any} options.ctx
 * @param {any} options.exec
 * @param {any} options.config
 * @param {string} options.programName
 * @param {string[]} options.argv
 * @returns {{ok: true, readOnly: boolean} | {ok: false, reason: string}}
 */
function sandboxGate({ ctx, exec, config, programName, argv }) {
  const policy = ctx.get('sandboxPolicy')
  if (policy === undefined || typeof policy.resolve !== 'function') return { ok: true, readOnly: false }
  const wanted = config.sandboxMode
  const session = exec?.agent?.session
  const resolved = policy.resolve(session === undefined ? {} : { session })
  const mode = resolved?.mode
  if (mode === undefined || mode === wanted) return { ok: true, readOnly: false }
  if (config.allowReads !== true) {
    return { ok: false, reason: `secret_exec needs a ${wanted} session and this one is ${mode}. ${MODE_HINT}` }
  }
  const verdict = classifyCommand(programName, argv)
  if (verdict.read !== true) {
    return {
      ok: false,
      reason: `secret_exec needs a ${wanted} session because this command is not a read, and this one is ${mode}: ${verdict.reason}. ${MODE_HINT}`,
    }
  }
  return { ok: true, readOnly: true }
}

/**
 * Build the tool definition bound to one plugin instance.
 *
 * @param {object} options
 * @param {any} options.ctx the plugin context
 * @param {() => any} options.configOf current settings
 * @param {() => {entries: object[]}} options.allowlistOf current allowlist
 * @param {any} [options.logger]
 */
export function defineSecretExec({ ctx, configOf, allowlistOf, logger }) {
  return {
    name: 'secret_exec',
    description:
      'Hand one vault field to an allowlisted program as an environment variable, and return the program output with the secret redacted. ' +
      'Use this, and never bitwarden_reveal, for any credential the user asks you to use. ' +
      'The value never reaches the conversation and never goes into argv. ' +
      'Item and field are named explicitly; when an item name is ambiguous, ask the user instead of guessing. ' +
      'In a session narrower than the configured sandboxMode, only a command classified as a read runs (gh pr view, gh api GET, git log, psql -c "select ..."); a write is refused there. ' +
      'Returns JSON: exitCode, signal, timedOut, durationMs, delivery, envVar, readOnly, truncated, redactions, stdout, stderr.',
    parameters: {
      item: { type: 'string', description: 'Vault item name (or its id when the user gave one)' },
      field: { type: 'string', description: 'password (default), username, notes, totp (env delivery only), or field with fieldName' },
      fieldName: { type: 'string', description: 'Custom field name when field is "field"' },
      program: { type: 'string', description: 'Name from the allowlist: gh, git, ssh, psql, node' },
      argv: {
        type: 'array',
        items: { type: 'string' },
        description: 'Arguments after the program name. No shell: write "gh api user --jq .login" as ["api","user","--jq",".login"].',
      },
      env: {
        type: 'object',
        additionalProperties: { type: 'string' },
        description: 'Extra environment variables, names like GH_TOKEN. The secret itself is added by the tool.',
      },
      cwd: { type: 'string', description: 'Working directory for the program' },
      timeoutMs: { type: 'integer', description: 'Milliseconds before the process is killed (default 60000, max 600000)' },
    },
    output: {
      schema: { type: 'string' },
      // The registry calls render(arguments, value): the value is the SECOND
      // parameter. A one-parameter render receives the arguments object and
      // publishes "[object Object]" while the real output is thrown away.
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args, exec) {
      const config = configOf()

      const program = resolveProgram(allowlistOf(), args?.program)
      if (program.ok !== true) return failure('allowlist', program.reason)

      const parsed = coerceArgv(args?.argv)
      if (parsed.ok !== true) return failure('argv', parsed.reason)
      const argv = parsed.values
      if (argv.some((item) => item.length > 8192)) return failure('argv', 'one argv element is longer than 8192 characters')

      // The mode is checked once the command is known, because a read does not
      // need the session widened. Everything that is not positively a read still
      // does, which is what keeps this from becoming a way around the mode.
      const gate = sandboxGate({ ctx, exec, config, programName: program.entry.name, argv })
      if (gate.ok !== true) return failure('sandbox', gate.reason)

      const name = typeof args?.item === 'string' ? args.item.trim() : ''
      if (name.length === 0) return failure('item', 'item is required: the vault item name')

      // Resolved and checked before the vault is read: a directory that does not
      // exist must not cost a reveal, and must not be reported as a failed program.
      const cwd = typeof args?.cwd === 'string' && args.cwd.length > 0 ? args.cwd : undefined
      try {
        assertCwd(cwd)
      } catch (error) {
        return failure('cwd', String(error?.message ?? error))
      }

      const source = {
        name,
        field: typeof args?.field === 'string' && args.field.length > 0 ? args.field : 'password',
        ...(typeof args?.fieldName === 'string' && args.fieldName.length > 0 ? { fieldName: args.fieldName } : {}),
      }
      let revealed
      try {
        revealed = await revealOnce({ ctx, exec, source })
      } catch (error) {
        // Anything the bridge let through would otherwise reach the model as the
        // batch layer's "Tool batch execution failed", with the real reason lost.
        return failure('vault', `the vault bridge threw: ${describeError(error)}`)
      }
      if (revealed.ok !== true) return failure('vault', revealed.reason)

      let value = revealed.value
      try {
        const result = await runWithSecret({
          entry: program.entry,
          real: program.real,
          argv: [program.real, ...argv],
          secret: value,
          env: Object.fromEntries(Object.entries(args?.env ?? {}).map(([key, item]) => [key, String(item)])),
          cwd,
          timeoutMs: clampTimeout(args?.timeoutMs),
          signal: exec?.signal,
        })
        if (result.leaks > 0) {
          const scrubbed = redact(`${result.stdout}\n${result.stderr}`, [value])
          return failure(
            'redaction',
            `the redactor found leftover representations of the value and refused this output: ${scrubbed.text.slice(0, 2000)}`,
          )
        }
        logger?.debug?.(`secret_exec: injected ${source.field} of ${source.name} into ${program.entry.name}`)
        return JSON.stringify(
          {
            exitCode: result.exitCode,
            signal: result.signal,
            timedOut: result.timedOut,
            durationMs: result.durationMs,
            delivery: program.entry.delivery,
            envVar: program.entry.envVar ?? null,
            readOnly: gate.readOnly,
            truncated: result.truncated,
            redactions: result.redactions,
            stdout: result.stdout,
            stderr: result.stderr,
          },
          null,
          2,
        )
      } catch (error) {
        const message = redact(String(error?.message ?? error), [value]).text
        // A directory problem is not a program problem, and saying it was sends
        // the reader after a binary that is present.
        if (error?.code === 'cwd-missing' || error?.code === 'cwd-not-directory') return failure('cwd', message)
        return failure('spawn', `the program could not run: ${message}`)
      } finally {
        // Drop the only reference this call held.
        value = ''
      }
    },
  }
}

/**
 * Clamp the caller timeout into a range that cannot hang a turn.
 *
 * @param {unknown} value
 */
function clampTimeout(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 60_000
  return Math.min(600_000, Math.max(1_000, Math.floor(number)))
}

/**
 * Normalize the `argv` argument into a list of strings.
 *
 * The declared shape is an array, and through the registry that is what
 * arrives. A session can also deliver the same value serialized as a JSON
 * string (observed in session-46fea80e: `"argv":"[\"user\"]"`), and silently
 * running the program with no arguments would look like success. Both shapes
 * are accepted; anything else is refused instead of guessed.
 *
 * @param {unknown} value
 * @returns {{ok: true, values: string[]} | {ok: false, reason: string}}
 */
export function coerceArgv(value) {
  if (value === undefined || value === null) return { ok: true, values: [] }
  if (Array.isArray(value)) {
    if (value.some((item) => typeof item !== 'string' && typeof item !== 'number')) {
      return { ok: false, reason: 'argv must contain only strings' }
    }
    return { ok: true, values: value.map(String) }
  }
  if (typeof value === 'string') {
    const text = value.trim()
    if (text.length === 0) return { ok: true, values: [] }
    try {
      const parsed = JSON.parse(text)
      if (!Array.isArray(parsed)) return { ok: false, reason: 'argv arrived as text that does not hold a JSON array' }
      return coerceArgv(parsed)
    } catch {
      return { ok: false, reason: 'argv arrived as text that is not valid JSON; send an array like ["api","user"]' }
    }
  }
  return { ok: false, reason: `argv must be an array of strings, received ${typeof value}` }
}

/**
 * A structured refusal, as a thrown error the registry turns into a failed
 * result, so the model reads the reason instead of a stack trace.
 *
 * @param {string} code
 * @param {string} reason
 */
function failure(code, reason) {
  const error = new Error(reason)
  error.code = code
  throw error
}
