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
 * @module @kara/dsh-vault-secrets/tools/secret-exec
 */

import { isAbsolute } from 'node:path'
import { resolveProgram } from '../allowlist.js'
import { classifyCommand } from '../classify.js'
import { describeError } from '../errors.js'
import { MAX_STREAM_BYTES, ensureCwd, runWithSecret } from '../exec.js'
import { assertOutFileTarget, coerceFiles, inspectFiles, substituteFiles, validateFileUsage, writeOutFile } from '../files.js'
import { leaksIn, redact } from '../redactor.js'
import { revealOnce } from '../vault-bridge.js'

/** How to phrase a refusal when the session is narrower than `sandboxMode`. */
const MODE_HINT = 'A command classified as a read runs in any session; switch to the configured sandboxMode to run anything else.'

/** Default ceiling of the capture that becomes an `outFile`. */
const DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024

/** How much of the output still reaches the conversation when `outFile` holds the rest. */
const HEAD_CHARS = 2048

/**
 * Whether this session may run this command.
 *
 * A session at `sandboxMode` may run anything. A narrower one may run a command
 * the classifier positively recognises as a read, and nothing else, so a session
 * that is deliberately restricted can still look at a private repository.
 *
 * A filesystem write is never a read, whatever the command does: `outFile` and
 * `createCwd` are refused before the classifier is asked, because a read that
 * writes a file would defeat the mode it runs in.
 *
 * @param {object} options
 * @param {any} options.ctx
 * @param {any} options.exec
 * @param {any} options.config
 * @param {string} options.programName
 * @param {string[]} options.argv
 * @param {string[]} [options.writes] what this call writes, for the refusal
 * @returns {{ok: true, readOnly: boolean} | {ok: false, reason: string}}
 */
function sandboxGate({ ctx, exec, config, programName, argv, writes = [] }) {
  const policy = ctx.get('sandboxPolicy')
  if (policy === undefined || typeof policy.resolve !== 'function') return { ok: true, readOnly: false }
  const wanted = config.sandboxMode
  const session = exec?.agent?.session
  const resolved = policy.resolve(session === undefined ? {} : { session })
  const mode = resolved?.mode
  if (mode === undefined || mode === wanted) return { ok: true, readOnly: false }
  if (writes.length > 0) {
    return {
      ok: false,
      reason: `secret_exec needs a ${wanted} session because this call writes to the filesystem (${writes.join(' and ')}), and this one is ${mode}. ${MODE_HINT}`,
    }
  }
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
      'In a session narrower than the configured sandboxMode, only a command classified as a read runs (gh pr view, gh api GET, git log, psql -c "select ..."); a write, outFile and createCwd are refused there. ' +
      'Returns JSON: exitCode, signal, timedOut, durationMs, delivery, envVar, readOnly, truncated, redactions, stdout, stdoutHead, stderr, outFile, files, filesSource, cwdCreated.',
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

      const files = coerceFiles(args?.files)
      if (files.ok !== true) return failure('files', files.reason)
      // argv and the map must agree before any path is touched or any value is
      // read: a placeholder nobody declared, and a file nothing uses, are both
      // typos that would otherwise run the command with the wrong argument.
      const usage = validateFileUsage(argv, files.entries)
      if (usage.ok !== true) return failure('files', usage.reason)

      let outFile
      if (args?.outFile !== undefined && args?.outFile !== null) {
        if (typeof args.outFile !== 'string') return failure('out-file', `outFile must be a string path, received ${typeof args.outFile}`)
        const text = args.outFile.trim()
        if (text.length > 0) outFile = text
      }

      const cwd = typeof args?.cwd === 'string' && args.cwd.length > 0 ? args.cwd : undefined
      const create = coerceBoolean(args?.createCwd)
      if (create.ok !== true) return failure('cwd', create.reason)
      if (create.value === true) {
        if (cwd === undefined) return failure('cwd', 'createCwd needs cwd: there is no directory to create')
        if (!isAbsolute(cwd)) return failure('cwd', `createCwd needs an absolute cwd, received ${JSON.stringify(cwd)}`)
      }

      // Every path is resolved before the vault is read: a typo must cost no
      // reveal, and must not be reported as a failed program.
      if (outFile !== undefined) {
        const target = assertOutFileTarget(outFile)
        if (target.ok !== true) return failure('out-file', target.reason)
      }
      const inspected = inspectFiles(files.entries)
      if (inspected.ok !== true) return failure('files', inspected.reason)

      const writes = []
      if (outFile !== undefined) writes.push('outFile writes the program output')
      if (create.value === true) writes.push('createCwd creates a directory')

      // The mode is checked once the command is known, because a read does not
      // need the session widened. Everything that is not positively a read still
      // does, which is what keeps this from becoming a way around the mode.
      const gate = sandboxGate({ ctx, exec, config, programName: program.entry.name, argv, writes })
      if (gate.ok !== true) return failure('sandbox', gate.reason)

      const name = typeof args?.item === 'string' ? args.item.trim() : ''
      if (name.length === 0) return failure('item', 'item is required: the vault item name')

      // Created only after the gate: a session that may not write must not leave
      // a directory behind even when the command itself is a read.
      let cwdCreated = false
      try {
        cwdCreated = ensureCwd(cwd, { create: create.value }).created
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
        // Substitution happens after the reveal because content mode must be
        // checked against the value: a file that carries a representation of the
        // secret would put it in argv, which is the one place it never goes.
        let finalArgv = argv
        let filesReport
        if (inspected.files.size > 0) {
          const substituted = substituteFiles(argv, inspected.files)
          if (substituted.ok !== true) return failure('files', substituted.reason)
          if (substituted.inline.length > 0 && leaksIn(substituted.inline, [value]) > 0) {
            return failure(
              'files',
              'the content of a declared file carries a representation of the vault value, and putting it in argv would expose the value outside the closed environment; hand the program the path instead (mode "path")',
            )
          }
          finalArgv = substituted.argv
          filesReport = substituted.report
        }

        // The file is not read back into the context, so it has its own ceiling.
        const captureBytes =
          outFile === undefined
            ? positive(config.maxOutputBytes, MAX_STREAM_BYTES)
            : positive(config.maxFileBytes, DEFAULT_MAX_FILE_BYTES)

        let result
        try {
          result = await runWithSecret({
            entry: program.entry,
            real: program.real,
            argv: [program.real, ...finalArgv],
            secret: value,
            env: Object.fromEntries(Object.entries(args?.env ?? {}).map(([key, item]) => [key, String(item)])),
            cwd,
            timeoutMs: clampTimeout(args?.timeoutMs),
            maxBytes: captureBytes,
            signal: exec?.signal,
          })
        } catch (error) {
          const message = redact(String(error?.message ?? error), [value]).text
          // A directory problem is not a program problem, and saying it was sends
          // the reader after a binary that is present.
          if (error?.code === 'cwd-missing' || error?.code === 'cwd-not-directory') return failure('cwd', message)
          return failure('spawn', `the program could not run: ${message}`)
        }

        if (result.leaks > 0) {
          const scrubbed = redact(`${result.stdout}\n${result.stderr}`, [value])
          return failure(
            'redaction',
            `the redactor found leftover representations of the value and refused this output: ${scrubbed.text.slice(0, 2000)}`,
          )
        }

        let written
        if (outFile !== undefined) {
          // The file is text, and the redactor works on text. Binary output would
          // have to be written raw, which is the one thing this tool never does.
          if (result.utf8 !== true) {
            return failure(
              'out-file',
              'the program output is not UTF-8 text, and outFile writes text only; drop outFile to read it here, or use another tool for binary output',
            )
          }
          const write = writeOutFile(outFile, result.stdout)
          if (write.ok !== true) {
            return failure('out-file', `the program ran (exit code ${result.exitCode}) but its output could not be written to ${outFile}: ${write.reason}`)
          }
          written = write
        }

        logger?.debug?.(`secret_exec: injected ${source.field} of ${source.name} into ${program.entry.name}`)

        const payload = {
          exitCode: result.exitCode,
          signal: result.signal,
          timedOut: result.timedOut,
          durationMs: result.durationMs,
          delivery: program.entry.delivery,
          envVar: program.entry.envVar ?? null,
          readOnly: gate.readOnly,
          truncated: result.truncated,
          redactions: result.redactions,
          stdout: outFile === undefined ? result.stdout : null,
          stderr: result.stderr,
        }
        if (written !== undefined) {
          payload.stdoutHead = result.stdout.slice(0, HEAD_CHARS)
          payload.outFile = { path: outFile, bytes: written.bytes, sha256: written.sha256 }
        }
        if (cwdCreated) payload.cwdCreated = true
        if (filesReport !== undefined) {
          payload.files = filesReport
          if (files.source !== undefined) payload.filesSource = files.source
        }
        return JSON.stringify(payload, null, 2)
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
 * A positive integer from configuration, with a fallback for a plain test object.
 *
 * @param {unknown} value
 * @param {number} fallback
 */
function positive(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback
}

/**
 * Normalize `createCwd` into a boolean, refusing a shape it cannot read.
 *
 * The declared type is boolean, and a session can deliver the same value as text
 * (as `argv` already can), so both spellings are accepted. Anything else is
 * refused instead of guessed, because a directory created by accident is a write
 * the caller did not ask for.
 *
 * @param {unknown} value
 * @returns {{ok: true, value: boolean} | {ok: false, reason: string}}
 */
export function coerceBoolean(value) {
  if (value === undefined || value === null) return { ok: true, value: false }
  if (typeof value === 'boolean') return { ok: true, value }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'true') return { ok: true, value: true }
    if (text === '' || text === 'false') return { ok: true, value: false }
  }
  return { ok: false, reason: `createCwd must be true or false, received ${JSON.stringify(value)}` }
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
