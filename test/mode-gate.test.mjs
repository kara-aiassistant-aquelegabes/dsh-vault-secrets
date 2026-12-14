/**
 * The mode gate: what a session narrower than `sandboxMode` may still run.
 *
 * These calls stop before the vault, so the assertion is which refusal comes
 * back. A read passes the gate and then fails on the missing registry; a write is
 * refused by the gate itself and names the classification.
 */

import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { defineSecretExec } from '../lib/tools/secret-exec.js'

const BINARY = realpathSync(process.execPath)

/**
 * A tool whose sandbox policy reports `mode` and whose vault is unreachable.
 *
 * @param {{mode: string, allowReads?: boolean, program?: string}} options
 */
function build(options) {
  const program = options.program ?? 'gh'
  const ctx = {
    get(name) {
      if (name === 'sandboxPolicy') return { resolve: () => ({ mode: options.mode }) }
      return undefined
    },
  }
  const config = { sandboxMode: 'danger-full-access', allowReads: options.allowReads !== false, maxOutputBytes: 1_000_000 }
  const list = { entries: [{ name: program, path: BINARY, delivery: 'env', envVar: 'SECRET_VALUE', enabled: true }] }
  return defineSecretExec({ ctx, configOf: () => config, allowlistOf: () => list })
}

/**
 * @param {object} tool @param {{item?: string, program: string, argv: string[]}} args
 * @returns {Promise<{code?: string, message?: string}>}
 */
async function refusal(tool, args) {
  try {
    await tool.execute({ item: 'item', ...args }, {})
    return { code: 'none', message: 'the call was not refused' }
  } catch (error) {
    return { code: error?.code, message: error?.message }
  }
}

test('a read runs in a read-only session', async () => {
  const result = await refusal(build({ mode: 'read-only' }), { program: 'gh', argv: ['pr', 'view', '17'] })
  assert.notEqual(result.code, 'sandbox', `the gate refused a read: ${result.message}`)
  assert.equal(result.code, 'vault', 'it reached the vault step')
})

test('a write is refused in a read-only session and names the reason', async () => {
  const result = await refusal(build({ mode: 'read-only' }), { program: 'gh', argv: ['pr', 'merge', '17'] })
  assert.equal(result.code, 'sandbox')
  assert.match(result.message, /not a read/)
  assert.match(result.message, /pr merge/)
})

test('a write is refused in a workspace-write session too', async () => {
  const result = await refusal(build({ mode: 'workspace-write' }), { program: 'gh', argv: ['pr', 'create'] })
  assert.equal(result.code, 'sandbox')
})

test('the configured mode still runs anything', async () => {
  const result = await refusal(build({ mode: 'danger-full-access' }), { program: 'gh', argv: ['pr', 'merge', '17'] })
  assert.equal(result.code, 'vault', 'a write passes at the configured mode')
})

test('allowReads off restores the old gate', async () => {
  const result = await refusal(build({ mode: 'read-only', allowReads: false }), {
    program: 'gh',
    argv: ['pr', 'view', '17'],
  })
  assert.equal(result.code, 'sandbox')
  assert.match(result.message, /needs a danger-full-access session/)
})

test('a program with no read grammar is refused whatever the arguments', async () => {
  const result = await refusal(build({ mode: 'read-only', program: 'ssh' }), {
    program: 'ssh',
    argv: ['host', 'uptime'],
  })
  assert.equal(result.code, 'sandbox')
  assert.match(result.message, /remote shell/)
})

test('an unrecognised gh subcommand is refused rather than guessed', async () => {
  const result = await refusal(build({ mode: 'read-only' }), { program: 'gh', argv: ['codespace', 'ssh'] })
  assert.equal(result.code, 'sandbox')
})

test('a cwd that does not exist is refused before the vault is read', async () => {
  const missing = join(tmpdir(), 'vault-secrets-cwd-gate-9ab3')
  const result = await refusal(build({ mode: 'danger-full-access' }), {
    program: 'gh',
    argv: ['api', 'user'],
    cwd: missing,
  })
  assert.equal(result.code, 'cwd', `expected a cwd refusal, got ${result.code}: ${result.message}`)
  assert.equal(result.message, `the working directory does not exist: ${missing}`)
})

test('an outFile is a write, even for a read command', async () => {
  const out = join(tmpdir(), 'vault-secrets-gate-out-file-7c01.txt')
  const result = await refusal(build({ mode: 'read-only' }), {
    program: 'gh',
    argv: ['pr', 'view', '17'],
    outFile: out,
  })
  assert.equal(result.code, 'sandbox', `expected a sandbox refusal, got ${result.code}: ${result.message}`)
  assert.match(result.message, /writes to the filesystem/)
  assert.match(result.message, /outFile/)
})

test('createCwd is a write, even for a read command', async () => {
  const cwd = join(tmpdir(), 'vault-secrets-gate-create-cwd-91de')
  const result = await refusal(build({ mode: 'workspace-write' }), {
    program: 'gh',
    argv: ['pr', 'view', '17'],
    cwd,
    createCwd: true,
  })
  assert.equal(result.code, 'sandbox', `expected a sandbox refusal, got ${result.code}: ${result.message}`)
  assert.match(result.message, /createCwd creates a directory/)
})
