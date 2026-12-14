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
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DELIVERY, childEnv } from './allowlist.js'
import { leaksIn, redact } from './redactor.js'

/** Hard ceiling on captured output per stream: a secret tool is not a log drain. */
export const MAX_STREAM_BYTES = 512 * 1024

/**
 * Refuse a working directory that is not there before spawning.
 *
 * A failed `chdir` makes `spawn` report `ENOENT` with the command as its path, so
 * a typo in `cwd` reads as a missing program and sends the reader looking for a
 * binary that was never absent. Naming the directory first keeps the `ENOENT`
 * case for a program that is really missing.
 *
 * @param {string | undefined} cwd
 */
export function assertCwd(cwd) {
  if (cwd === undefined || cwd === null || cwd === '') return
  let stats
  try {
    stats = statSync(cwd)
  } catch {
    const error = new Error(`the working directory does not exist: ${cwd}`)
    error.code = 'cwd-missing'
    throw error
  }
  if (!stats.isDirectory()) {
    const error = new Error(`the working directory is not a directory: ${cwd}`)
    error.code = 'cwd-not-directory'
    throw error
  }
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
 * @returns {Promise<{exitCode: number | null, signal: string | null, timedOut: boolean, durationMs: number, stdout: string, stderr: string, redactions: number, leaks: number, truncated: boolean}>}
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
    const result = await spawnOnce({ argv: finalArgv, env, cwd, timeoutMs, signal, stdinData })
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
 * @param {{argv: string[], env: Record<string, string>, cwd?: string, timeoutMs: number, signal?: AbortSignal, stdinData?: string}} request
 */
/**
 * Decode captured bytes without inventing a replacement character.
 *
 * The cut can land inside a UTF-8 sequence. Decoding that yields U+FFFD, which
 * re-encodes to three bytes and puts the output back over the cap it was just
 * trimmed to. Dropping only the incomplete trailing sequence keeps both the byte
 * budget and the text intact.
 *
 * @param {Buffer} buffer
 * @returns {string}
 */
function decodeCaptured(buffer) {
  const length = buffer.length
  if (length === 0) return ''
  let start = length - 1
  while (start >= 0 && (buffer[start] & 0xc0) === 0x80) start -= 1
  if (start < 0) return buffer.toString('utf8')
  const lead = buffer[start]
  const needed = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
  if (length - start >= needed) return buffer.toString('utf8')
  return buffer.subarray(0, start).toString('utf8')
}

function spawnOnce(request) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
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
      resolve({
        exitCode,
        signal: signal ?? null,
        timedOut,
        durationMs: Date.now() - started,
        stdout: decodeCaptured(Buffer.concat(outBytes)),
        stderr: decodeCaptured(Buffer.concat(errBytes)),
        truncated,
      })
    }

    const take = (chunk, target) => {
      const used = target === 'out' ? outLength : errLength
      const room = MAX_STREAM_BYTES - used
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
