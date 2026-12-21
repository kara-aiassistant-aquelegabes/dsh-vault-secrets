/**
 * Execution tests: a real child, no shell, the secret in its environment and
 * the output redacted. Uses `node` from the allowlist so no fixture binary is
 * invented.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { DEFAULT_ALLOWLIST } from '../dist/allowlist.js'
import { ensureCwd, runWithSecret } from '../dist/exec.js'
import type { RunWithSecretOptions, RunWithSecretResult } from '../src/exec.ts'
import type { ProgramEntry } from '../src/types.ts'

/** The catalog's node entry; the tests fail clearly when it is missing. */
function catalogNode(): ProgramEntry {
  const entry = DEFAULT_ALLOWLIST.find((item) => item.name === 'node')
  if (entry === undefined) throw new Error('the catalog must define the node entry')
  return entry
}

const NODE = catalogNode()

/** Read the short code a thrown refusal carries, or `undefined`. */
function codeOf(error: unknown): unknown {
  return error !== null && typeof error === 'object' ? Reflect.get(error, 'code') : undefined
}

/** Read the readable message of a thrown value. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error !== null && typeof error === 'object') {
    const message = Reflect.get(error, 'message')
    if (typeof message === 'string') return message
  }
  return String(error)
}

/** Run node with an inline script, the way the tool runs a program. */
function runNode(script: string, secret: string, extra: Partial<RunWithSecretOptions> = {}): Promise<RunWithSecretResult> {
  return runWithSecret({
    entry: NODE,
    real: NODE.path,
    argv: [NODE.path, '-e', script],
    secret,
    inheritedEnv: { PATH: '/usr/local/bin:/usr/bin:/bin' },
    ...extra,
  })
}

test('the secret reaches the child and comes back redacted', async () => {
  const result = await runNode('process.stdout.write("token=" + process.env.SECRET_VALUE)', 'tok_live_9f8e7d6c5b4a3210')
  assert.equal(result.exitCode, 0)
  assert.equal(result.stdout, 'token=[REDACTED:SECRET]')
  assert.equal(result.redactions, 1)
  assert.equal(result.leaks, 0)
})

test('a value the child prints in base64 is redacted too', async () => {
  const secret = 'tok_base64_case_abcdefghij'
  const result = await runNode(
    'process.stdout.write(Buffer.from(process.env.SECRET_VALUE).toString("base64"))',
    secret,
  )
  assert.equal(result.stdout, '[REDACTED:SECRET]')
})

test('stderr is redacted', async () => {
  const result = await runNode('console.error("auth " + process.env.SECRET_VALUE);process.exit(2)', 'tok_err_1234567890')
  assert.equal(result.exitCode, 2)
  assert.equal(result.stderr.trim(), 'auth [REDACTED:SECRET]')
})

test('the argv reaches the program as separate arguments, never a shell command', async () => {
  const result = await runNode(
    'process.stdout.write(JSON.stringify(process.argv.slice(1)))',
    'unused-secret-value',
    { argv: [NODE.path, '-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', '$(whoami)', ';', 'ls'] },
  )
  assert.equal(result.stdout, '["$(whoami)",";","ls"]')
})

test('a timeout kills the child and says so', async () => {
  const result = await runNode('setTimeout(() => {}, 60000)', 'tok_timeout_abcdef', { timeoutMs: 1000 })
  assert.equal(result.timedOut, true)
  assert.notEqual(result.exitCode, 0)
})

test('the parent environment is not forwarded', async () => {
  process.env.LEAKY_PARENT_VALUE = 'parent-only'
  try {
    const result = await runNode('process.stdout.write(String(process.env.LEAKY_PARENT_VALUE))', 'tok_env_closed_123', {
      inheritedEnv: { ...process.env },
    })
    assert.equal(result.stdout, 'undefined')
  } finally {
    delete process.env.LEAKY_PARENT_VALUE
  }
})

test('an abort signal ends the run', async () => {
  const controller = new AbortController()
  const pending = runNode('setTimeout(() => {}, 60000)', 'tok_abort_abcdef', { signal: controller.signal, timeoutMs: 30_000 })
  setTimeout(() => controller.abort(), 200)
  const result = await pending
  assert.equal(result.timedOut, true)
})

test('the cap is honoured in bytes, not characters', async () => {
  // 400k three-byte characters is 1.2 MB: over the cap by a wide margin, and the
  // shape that used to overshoot by 7.7% because the cut counted characters.
  const result = await runNode('process.stdout.write("中".repeat(400000))', 'tok_cap_multibyte_123')
  const bytes = Buffer.byteLength(result.stdout)
  assert.equal(result.truncated, true)
  assert.ok(bytes <= 524288, `the cap is 524288 bytes, got ${bytes}`)
})

test('a four-byte character does not break the cap either', async () => {
  const result = await runNode('process.stdout.write("😀".repeat(200000))', 'tok_cap_emoji_123456')
  assert.ok(Buffer.byteLength(result.stdout) <= 524288, 'the cap holds for astral characters')
})

test('a cut inside a character does not invent a replacement character', async () => {
  const result = await runNode('process.stdout.write("中".repeat(400000))', 'tok_cap_clean_1234567')
  assert.equal((result.stdout.match(/\uFFFD/g) ?? []).length, 0, 'no half-decoded sequence')
})

test('output under the cap is returned whole', async () => {
  const result = await runNode('process.stdout.write("ok\\nline2\\n")', 'tok_cap_small_1234567')
  assert.equal(result.stdout, 'ok\nline2\n')
  assert.equal(result.truncated, false)
})

test('a cwd that does not exist is named instead of the program', async () => {
  const missing = join(tmpdir(), 'vault-secrets-cwd-absent-4f21')
  await assert.rejects(
    () => runNode('process.stdout.write("never")', 'tok_cwd_missing_1234', { cwd: missing }),
    (error: unknown) => {
      assert.equal(codeOf(error), 'cwd-missing')
      assert.equal(messageOf(error), `the working directory does not exist: ${missing}`)
      return true
    },
  )
})

test('a file used as cwd is refused by name', async () => {
  const file = fileURLToPath(import.meta.url)
  await assert.rejects(
    () => runNode('process.stdout.write("never")', 'tok_cwd_file_1234567', { cwd: file }),
    (error: unknown) => {
      assert.equal(codeOf(error), 'cwd-not-directory')
      assert.equal(messageOf(error), `the working directory is not a directory: ${file}`)
      return true
    },
  )
})

test('an existing cwd is the one the child runs in', async () => {
  const result = await runNode('process.stdout.write(process.cwd())', 'tok_cwd_present_1234', { cwd: tmpdir() })
  assert.equal(result.exitCode, 0)
  assert.equal(result.stdout, tmpdir())
})

test('a caller can move the capture ceiling', async () => {
  const result = await runNode('process.stdout.write("x".repeat(50))', 'tok_cap_custom_123456', { maxBytes: 10 })
  assert.equal(result.truncated, true)
  assert.equal(Buffer.byteLength(result.stdout), 10)
})

test('the capture reports whether the output was valid UTF-8 text', async () => {
  const text = await runNode('process.stdout.write("plain text")', 'tok_utf8_text_123456')
  assert.equal(text.utf8, true)
  const binary = await runNode('process.stdout.write(Buffer.from([0xff,0xfe,0x41]))', 'tok_utf8_binary_1234')
  assert.equal(binary.utf8, false)
})

test('ensureCwd creates a missing directory, recursively and 0700', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-cwd-created-'))
  try {
    const cwd = join(dir, 'deep', 'nested')
    assert.deepEqual(ensureCwd(cwd, { create: true }), { created: true })
    assert.equal(statSync(cwd).mode & 0o777, 0o700)
    assert.deepEqual(ensureCwd(cwd, { create: true }), { created: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ensureCwd refuses a missing directory without create, and a file either way', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-cwd-refused-'))
  try {
    const missing = join(dir, 'absent')
    assert.throws(
      () => ensureCwd(missing),
      (error: unknown) => codeOf(error) === 'cwd-missing',
    )
    const asFile = join(dir, 'file')
    writeFileSync(asFile, 'x')
    assert.throws(
      () => ensureCwd(asFile, { create: true }),
      (error: unknown) => codeOf(error) === 'cwd-not-directory',
    )
    assert.throws(
      () => ensureCwd(join(asFile, 'child'), { create: true }),
      (error: unknown) => codeOf(error) === 'cwd-create-failed',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
