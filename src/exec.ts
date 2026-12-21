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
import { childEnv } from './allowlist.js'
import { tunables } from './config-loader.js'
import { leaksIn, redact } from './redactor.js'
import type { ProgramEntry } from './types.js'

/** Default hard ceiling on captured output per stream: a secret tool is not a log drain. */
export const MAX_STREAM_BYTES = tunables.limits.maxOutputBytes

/** Error carrying the short code the tool turns into a `cwd` refusal. */
interface CodedError extends Error {
  readonly code: string
}

/** Options of one command run, after the caller's argv was assembled. */
export interface RunWithSecretOptions {
  readonly entry: ProgramEntry
  readonly real: string
  readonly argv: readonly string[]
  readonly secret: string
  readonly env?: Readonly<Record<string, string>> | undefined
  readonly cwd?: string | undefined
  readonly timeoutMs?: number | undefined
  readonly signal?: AbortSignal | undefined
  readonly inheritedEnv?: Readonly<Record<string, string | undefined>> | undefined
  readonly maxBytes?: number | undefined
}

/** Captured, redacted outcome of one command run. */
export interface RunWithSecretResult {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  readonly durationMs: number
  readonly stdout: string
  readonly stderr: string
  readonly utf8: boolean
  readonly redactions: number
  readonly leaks: number
  readonly truncated: boolean
}

/** What the spawn itself returns, before redaction. */
interface SpawnResult {
  readonly exitCode: number | null
  readonly signal: NodeJS.Signals | null
  readonly timedOut: boolean
  readonly durationMs: number
  readonly stdout: string
  readonly stderr: string
  readonly stdoutUtf8: boolean
  readonly truncated: boolean
}

/** Options of the spawn itself, kept separate so redaction can be tested alone. */
interface SpawnRequest {
  readonly argv: readonly string[]
  readonly env: Readonly<Record<string, string>>
  readonly cwd?: string | undefined
  readonly timeoutMs: number
  readonly signal?: AbortSignal | undefined
  readonly stdinData?: string | undefined
  readonly maxBytes?: number | undefined
}

/**
 * Build the error shape the tool turns into a `cwd` refusal.
 *
 * @param code - short refusal code, for example `cwd-missing`
 * @param message - readable sentence naming the directory
 * @returns an `Error` carrying the code
 */
function cwdFailure(code: string, message: string): CodedError {
  return Object.assign(new Error(message), { code })
}

/**
 * Read a readable message from an unknown thrown value.
 *
 * @param error - thrown value
 * @returns its `message` when it has one, else its string form
 */
export function errorMessageOf(error: unknown): string {
  if (error !== null && typeof error === 'object') {
    const message = Reflect.get(error, 'message')
    if (typeof message === 'string') return message
  }
  return String(error)
}

/**
 * Read the machine error code of an unknown thrown value, when it carries one.
 *
 * @param error - thrown value
 * @returns the string code, or `undefined`
 */
export function errorCodeOf(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object') return undefined
  const code = Reflect.get(error, 'code')
  return typeof code === 'string' ? code : undefined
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
 * @param cwd - working directory to check, or `undefined` for none
 * @param options - `create: true` creates a missing directory
 * @returns whether a directory was created
 */
export function ensureCwd(cwd: string | undefined | null, options: { readonly create?: boolean } = {}): { readonly created: boolean } {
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
      const code = errorCodeOf(cause)
      const prefix = code === undefined ? '' : `${code}: `
      throw cwdFailure('cwd-create-failed', `the working directory could not be created: ${cwd}: ${prefix}${errorMessageOf(cause)}`)
    }
    return { created: true }
  }
  if (!stats.isDirectory()) throw cwdFailure('cwd-not-directory', `the working directory is not a directory: ${cwd}`)
  return { created: false }
}

/**
 * Refuse a working directory that is not there before spawning.
 *
 * @param cwd - working directory to check, or `undefined` for none
 */
export function assertCwd(cwd: string | undefined): void {
  ensureCwd(cwd)
}

/**
 * Run one command.
 *
 * @param options - entry, resolved binary, argv, secret and limits
 * @returns the redacted capture with exit status, timing and leak count
 */
export async function runWithSecret(options: RunWithSecretOptions): Promise<RunWithSecretResult> {
  const {
    entry,
    real,
    argv,
    secret,
    env: extraEnv = {},
    cwd,
    timeoutMs = tunables.timeouts.defaultMs,
    signal,
    inheritedEnv = process.env,
    maxBytes = MAX_STREAM_BYTES,
  } = options

  assertCwd(cwd)

  let tempDir: string | null = null
  let finalArgv: string[] = [...argv]
  if (finalArgv[0] !== real) finalArgv[0] = real
  try {
    if (entry.delivery === 'file') {
      tempDir = mkdtempSync(join(tmpdir(), 'vault-secret-'))
      const file = join(tempDir, 'secret')
      writeFileSync(file, secret, { mode: 0o600 })
      chmodSync(file, 0o600)
      finalArgv = finalArgv.map((item) => item.split('{{secret}}').join(file))
    }
    const env = childEnv(entry, secret, extraEnv, inheritedEnv)
    const stdinData = entry.delivery === 'stdin' ? secret : undefined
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
 * @param buffer - captured bytes for one stream
 * @returns the decoded text and how many bytes it came from
 */
function decodeCaptured(buffer: Buffer): { readonly text: string; readonly consumed: number } {
  const length = buffer.length
  if (length === 0) return { text: '', consumed: 0 }
  let start = length - 1
  for (;;) {
    const byte = buffer[start]
    if (byte === undefined || (byte & 0xc0) !== 0x80) break
    start -= 1
  }
  if (start < 0) return { text: buffer.toString('utf8'), consumed: length }
  const lead = buffer[start] ?? 0
  const needed = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
  if (length - start >= needed) return { text: buffer.toString('utf8'), consumed: length }
  return { text: buffer.subarray(0, start).toString('utf8'), consumed: start }
}

/**
 * Spawn one process, cap its two output streams in bytes and settle on close.
 *
 * @param request - command line, environment, timeout and capture ceiling
 * @returns the raw capture before redaction
 */
function spawnOnce(request: SpawnRequest): Promise<SpawnResult> {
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
    const outBytes: Buffer[] = []
    const errBytes: Buffer[] = []
    let outLength = 0
    let errLength = 0
    let truncated = false
    let timedOut = false
    let settled = false

    const [command, ...args] = request.argv
    if (command === undefined) throw new Error('spawn: argv is empty')
    const child = spawn(command, args, {
      shell: false,
      env: request.env,
      cwd: request.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const stdout = child.stdout
    const stderr = child.stderr
    const stdin = child.stdin
    if (stdout === null || stderr === null || stdin === null) throw new Error('spawn: pipes were not created')

    /** Settle the promise once, decoding both captures and clearing the timer. */
    const finish = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      const outBuffer = Buffer.concat(outBytes)
      const errBuffer = Buffer.concat(errBytes)
      const decodedOut = decodeCaptured(outBuffer)
      const decodedErr = decodeCaptured(errBuffer)
      resolve({
        exitCode,
        signal,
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

    /** Append one chunk to a stream up to the byte ceiling. */
    const take = (chunk: Buffer, target: 'out' | 'err'): void => {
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
    }, Math.max(tunables.timeouts.minMs, Number(request.timeoutMs) || tunables.timeouts.defaultMs))

    /** Kill the child when the caller aborts the run. */
    const onAbort = (): void => {
      timedOut = true
      child.kill('SIGKILL')
    }
    if (request.signal !== undefined) {
      if (request.signal.aborted) onAbort()
      else request.signal.addEventListener('abort', onAbort, { once: true })
    }

    stdout.on('data', (chunk: Buffer) => take(chunk, 'out'))
    stderr.on('data', (chunk: Buffer) => take(chunk, 'err'))
    child.on('error', (error: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => finish(code, signal))

    if (request.stdinData === undefined) {
      stdin.end()
    } else {
      stdin.end(request.stdinData)
    }
  })
}
