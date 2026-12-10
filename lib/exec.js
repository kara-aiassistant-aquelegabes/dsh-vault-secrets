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
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DELIVERY, childEnv } from './allowlist.js'
import { leaksIn, redact } from './redactor.js'

/** Hard ceiling on captured output per stream: a secret tool is not a log drain. */
export const MAX_STREAM_BYTES = 512 * 1024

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
function spawnOnce(request) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    let stdout = ''
    let stderr = ''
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
        stdout,
        stderr,
        truncated,
      })
    }

    const take = (chunk, target) => {
      const text = chunk.toString('utf8')
      if (target === 'out') {
        const room = MAX_STREAM_BYTES - Buffer.byteLength(stdout)
        if (room <= 0) {
          truncated = true
          return
        }
        stdout += text.slice(0, room)
        if (text.length > room) truncated = true
      } else {
        const room = MAX_STREAM_BYTES - Buffer.byteLength(stderr)
        if (room <= 0) {
          truncated = true
          return
        }
        stderr += text.slice(0, room)
        if (text.length > room) truncated = true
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
