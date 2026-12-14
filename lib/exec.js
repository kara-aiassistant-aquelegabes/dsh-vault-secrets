/**
 * Spawn one allowlisted program with the secret in its closed environment.
 *
 * No shell, ever: `argv` reaches `spawn` as an array with `shell: false`, so a
 * value that looks like `$(...)` is data, not a command. The output is captured,
 * redacted and size-capped before it leaves this module.
 *
 * @module @kara/dsh-vault-secrets/exec
 */

import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DELIVERY, childEnv } from './allowlist.js'
import { leaksIn, redact } from './redactor.js'

/** Default hard ceiling on captured output per stream: a secret tool is not a log drain. */
export const MAX_STREAM_BYTES = 512 * 1024

/**
 * The error shape the tool turns into a `cwd` refusal.
 *
 * @param {string} code
 * @param {string} message
 * @returns {Error}
 */
function cwdFailure(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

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
 * @param {string | undefined} cwd
 * @param {{create?: boolean}} [options]
 * @returns {{created: boolean}}
 */
export function ensureCwd(cwd, options = {}) {
  if (cwd === undefined || cwd === null || cwd === '') return { created: false }
  const create = options.create === true
  let stats
  try {
    stats = statSync(cwd)
  } catch {
    if (!create) throw cwdFailure('cwd-missing', `the working directory does not exist: ${cwd}`)
    try {
      mkdirSync(cwd, { recursive: true, mode: 0o700 })
    } catch (cause) {
      const code = typeof cause?.code === 'string' ? `${cause.code}: ` : ''
      throw cwdFailure('cwd-create-failed', `the working directory could not be created: ${cwd}: ${code}${cause?.message ?? cause}`)
    }
    return { created: true }
  }
  if (!stats.isDirectory()) throw cwdFailure('cwd-not-directory', `the working directory is not a directory: ${cwd}`)
  return { created: false }
}

/**
 * Refuse a working directory that is not there before spawning.
 *
 * @param {string | undefined} cwd
 */
export function assertCwd(cwd) {
  ensureCwd(cwd)
}

/**
 * Run one command.
 *
 * @param {object} options
 * @param {object} options.entry resolved allowlist entry
 * @param {string} options.real absolute path of the binary
 * @param {string[]} options.argv the caller's argv, first element replaced by `real`
 * @param {string} options.secret the vault value, in memory only
 * @param {Record<string, string>} [options.env] extra environment keys
 * @param {string} [options.cwd]
 * @param {number} [options.timeoutMs]
 * @param {AbortSignal} [options.signal]
 * @param {Record<string, string | undefined>} [options.inheritedEnv]
 * @param {number} [options.maxBytes] ceiling on each captured stream
 * @returns {Promise<{exitCode: number | null, signal: string | null, timedOut: boolean, durationMs: number, stdout: string, stderr: string, utf8: boolean, redactions: number, leaks: number, truncated: boolean}>}
 */
export async function runWithSecret(options) {
  const {
    entry,
    real,
    argv,
    secret,
    env: extraEnv = {},
    cwd,
    timeoutMs = 60_000,
    signal,
    inheritedEnv = process.env,
    maxBytes = MAX_STREAM_BYTES,
  } = options

  assertCwd(cwd)

  let tempDir = null
  let finalArgv = Array.isArray(argv) ? [...argv] : []
  if (finalArgv[0] !== real) finalArgv[0] = real
  try {
    if (entry.delivery === DELIVERY.file) {
      tempDir = mkdtempSync(join(tmpdir(), 'vault-secret-'))
      const file = join(tempDir, 'secret')
      writeFileSync(file, secret, { mode: 0o600 })
      chmodSync(file, 0o600)
      finalArgv = finalArgv.map((item) => item.split('{{secret}}').join(file))
    }
    const env = childEnv(entry, secret, extraEnv, inheritedEnv)
    const stdinData = entry.delivery === DELIVERY.stdin ? secret : undefined
    const result = await spawnOnce({ argv: finalArgv, env, cwd, timeoutMs, signal, stdinData, maxBytes })
    const secrets = [secret]
    const out = redact(result.stdout, secrets)
    const err = redact(result.stderr, secrets)
    return {
      exitCode: result.exitCode,
      signal: result.signal,
      timedOut: result.timedOut,
      durationMs: result.durationMs,
      stdout: out.text,
      stderr: err.text,
      utf8: result.stdoutUtf8,
      redactions: out.replacements + err.replacements,
      leaks: leaksIn(out.text, secrets) + leaksIn(err.text, secrets),
      truncated: result.truncated,
    }
  } finally {
    if (tempDir !== null) rmSync(tempDir, { recursive: true, force: true })
  }
}

/**
 * The spawn itself, kept separate so the redaction path can be tested without a
 * real binary.
 *
 * @param {{argv: string[], env: Record<string, string>, cwd?: string, timeoutMs: number, signal?: AbortSignal, stdinData?: string, maxBytes?: number}} request
 */
/**
 * Decode captured bytes without inventing a replacement character.
 *
 * The cut can land inside a UTF-8 sequence. Decoding that yields U+FFFD, which
 * re-encodes to three bytes and puts the output back over the cap it was just
 * trimmed to. Dropping only the incomplete trailing sequence keeps both the byte
 * budget and the text intact.
 *
 * `consumed` is how many captured bytes the text came from. When it is shorter
 * than the buffer, the incompleteness is the cut's, not the program's, and the
 * caller cannot use the mismatch to call the output binary.
 *
 * @param {Buffer} buffer
 * @returns {{text: string, consumed: number}}
 */
function decodeCaptured(buffer) {
  const length = buffer.length
  if (length === 0) return { text: '', consumed: 0 }
  let start = length - 1
  while (start >= 0 && (buffer[start] & 0xc0) === 0x80) start -= 1
  if (start < 0) return { text: buffer.toString('utf8'), consumed: length }
  const lead = buffer[start]
  const needed = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
  if (length - start >= needed) return { text: buffer.toString('utf8'), consumed: length }
  return { text: buffer.subarray(0, start).toString('utf8'), consumed: start }
}

function spawnOnce(request) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const maxBytes =
      Number.isFinite(Number(request.maxBytes)) && Number(request.maxBytes) > 0
        ? Math.floor(Number(request.maxBytes))
        : MAX_STREAM_BYTES
    // Bytes are accumulated raw and decoded once at the end: a per-chunk
    // toString('utf8') splits a multibyte sequence at the chunk boundary and
    // turns it into U+FFFD, and slicing the decoded string by a byte budget
    // overshoots the cap by up to three times on multibyte text.
    let outBytes = []
    let errBytes = []
    let outLength = 0
    let errLength = 0
    let truncated = false
    let timedOut = false
    let settled = false

    const child = spawn(request.argv[0], request.argv.slice(1), {
      shell: false,
      env: request.env,
      cwd: request.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    const finish = (exitCode, signal) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      request.signal?.removeEventListener?.('abort', onAbort)
      const outBuffer = Buffer.concat(outBytes)
      const errBuffer = Buffer.concat(errBytes)
      const decodedOut = decodeCaptured(outBuffer)
      const decodedErr = decodeCaptured(errBuffer)
      resolve({
        exitCode,
        signal: signal ?? null,
        timedOut,
        durationMs: Date.now() - started,
        stdout: decodedOut.text,
        stderr: decodedErr.text,
        // The text is valid UTF-8 when it re-encodes to exactly the bytes it came
        // from. An incomplete sequence the cap cut is not part of `consumed`, so a
        // truncated multibyte character does not make the output look binary.
        stdoutUtf8: Buffer.byteLength(decodedOut.text, 'utf8') === decodedOut.consumed,
        truncated,
      })
    }

    const take = (chunk, target) => {
      const used = target === 'out' ? outLength : errLength
      const room = maxBytes - used
      if (room <= 0) {
        truncated = true
        return
      }
      const slice = chunk.length <= room ? chunk : chunk.subarray(0, room)
      if (slice.length < chunk.length) truncated = true
      if (target === 'out') {
        outBytes.push(slice)
        outLength += slice.length
      } else {
        errBytes.push(slice)
        errLength += slice.length
      }
    }

    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, Math.max(1000, Number(request.timeoutMs) || 60_000))

    const onAbort = () => {
      timedOut = true
      child.kill('SIGKILL')
    }
    if (request.signal !== undefined) {
      if (request.signal.aborted) onAbort()
      else request.signal.addEventListener('abort', onAbort, { once: true })
    }

    child.stdout.on('data', (chunk) => take(chunk, 'out'))
    child.stderr.on('data', (chunk) => take(chunk, 'err'))
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code, signal) => finish(code, signal))

    if (request.stdinData === undefined) {
      child.stdin.end()
    } else {
      child.stdin.end(request.stdinData)
    }
  })
}
