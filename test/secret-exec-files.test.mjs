/**
 * The tool with files: `outFile`, `files` and `createCwd`, end to end through
 * the tool body. The registry is a stub that answers the internal reveal, so the
 * vault is not needed; the child is a real `node`.
 */

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { defineSecretExec } from '../lib/tools/secret-exec.js'

const SECRET = 'tok_tool_files_9f8e7d6c5b4a3210'
const BINARY = realpathSync(process.execPath)

/**
 * The tool bound to a stub context: a sandbox policy with one mode and a registry
 * that answers `bitwarden_reveal` with a fixed value.
 *
 * @param {{mode?: string, allowReads?: boolean, config?: object, revealFails?: boolean}} [options]
 */
function build(options = {}) {
  const revealed = []
  const ctx = {
    get(name) {
      if (name === 'sandboxPolicy') return { resolve: () => ({ mode: options.mode ?? 'danger-full-access' }) }
      if (name === 'tools') {
        return {
          get: (tool) => (tool === 'bitwarden_reveal' ? { name: 'bitwarden_reveal' } : undefined),
          async execute({ calls }) {
            return {
              results: calls.map((call) => {
                revealed.push(JSON.parse(call.arguments))
                if (options.revealFails === true) {
                  return { callId: call.id, result: { isError: true, error: { message: 'vault locked' } } }
                }
                return {
                  callId: call.id,
                  result: {
                    isError: false,
                    value: JSON.stringify({ ok: true, value: SECRET, field: 'password', entry: { id: 'item-1', name: 'stub' }, masked: false }),
                  },
                }
              }),
            }
          },
        }
      }
      return undefined
    },
  }
  const settings = {
    sandboxMode: 'danger-full-access',
    allowReads: options.allowReads !== false,
    maxOutputBytes: 1_000_000,
    maxFileBytes: 4_000_000,
    ...(options.config ?? {}),
  }
  const allowlist = { entries: [{ name: 'node', path: BINARY, delivery: 'env', envVar: 'SECRET_VALUE', enabled: true }] }
  return { tool: defineSecretExec({ ctx, configOf: () => settings, allowlistOf: () => allowlist }), revealed }
}

/** A refusal, with its code and message, instead of a failed assertion. */
async function refusal(tool, args) {
  try {
    const value = await tool.execute({ item: 'stub', program: 'node', ...args }, {})
    return { code: 'none', message: `the call was not refused: ${String(value).slice(0, 300)}` }
  } catch (error) {
    return { code: error?.code, message: String(error?.message ?? error) }
  }
}

/** Run `node -e` and parse the tool's JSON answer. */
async function run(tool, args) {
  const value = await tool.execute({ item: 'stub', program: 'node', ...args }, {})
  return JSON.parse(value)
}

test('outFile receives the redacted output and the conversation gets metadata', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-out-file-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { tool } = build()
  const out = join(dir, 'out.txt')
  const payload = await run(tool, {
    argv: ['-e', 'process.stdout.write("token=" + process.env.SECRET_VALUE)'],
    outFile: out,
  })
  assert.equal(payload.exitCode, 0)
  assert.equal(payload.stdout, null)
  assert.match(payload.stdoutHead, /token=\[REDACTED:SECRET\]/)
  assert.equal(payload.outFile.path, out)
  assert.match(payload.outFile.sha256, /^[0-9a-f]{64}$/)
  const written = readFileSync(out, 'utf8')
  assert.equal(written, 'token=[REDACTED:SECRET]')
  assert.equal(written.includes(SECRET), false, 'the raw value never reaches the file')
  assert.equal(statSync(out).mode & 0o777, 0o600)
  assert.equal(JSON.stringify(payload).includes(SECRET), false)
})

test('outFile keeps working when the program fails, and the exit code survives', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-out-file-exit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { tool } = build()
  const out = join(dir, 'out.txt')
  const payload = await run(tool, { argv: ['-e', 'process.stdout.write("failed");process.exit(2)'], outFile: out })
  assert.equal(payload.exitCode, 2)
  assert.equal(readFileSync(out, 'utf8'), 'failed')
})

test('outFile with a missing directory is refused before the program and the vault', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-out-file-missing-'))
  try {
    const { tool, revealed } = build()
    const out = join(dir, 'absent', 'out.txt')
    const refused = await refusal(tool, { argv: ['-e', ''], outFile: out })
    assert.equal(refused.code, 'out-file')
    assert.match(refused.message, /directory for outFile does not exist/)
    assert.equal(revealed.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('outFile refuses binary output instead of writing it corrupted', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-out-file-binary-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { tool } = build()
  const out = join(dir, 'out.bin')
  const refused = await refusal(tool, {
    argv: ['-e', 'process.stdout.write(Buffer.from([0xff,0xfe,0x41]))'],
    outFile: out,
  })
  assert.equal(refused.code, 'out-file')
  assert.match(refused.message, /not UTF-8 text/)
  assert.equal(existsSync(out), false)
})

test('files in path mode hands the program the absolute path', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-files-path-'))
  try {
    const body = join(dir, 'body.md')
    writeFileSync(body, 'the body\n')
    const { tool } = build()
    const payload = await run(tool, {
      argv: ['-e', 'process.stdout.write(process.argv[1])', '{{file:body}}'],
      files: { body },
    })
    assert.equal(payload.stdout, body)
    assert.deepEqual(payload.files, [{ name: 'body', mode: 'path', path: body, bytes: 9 }])
    assert.equal(payload.filesSource, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('files in content mode inlines the content as one argument', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-files-content-'))
  try {
    const query = join(dir, 'q.sql')
    writeFileSync(query, 'select 1;\nselect 2;\n')
    const { tool } = build()
    const payload = await run(tool, {
      argv: ['-e', 'process.stdout.write(process.argv[1])', '{{file:q}}'],
      files: { q: { path: query, mode: 'content' } },
    })
    assert.equal(payload.stdout, 'select 1;\nselect 2;\n')
    assert.deepEqual(payload.files, [{ name: 'q', mode: 'content', path: query, bytes: 20 }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the files map may come from a JSON file, and the source is reported', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-files-map-'))
  try {
    const body = join(dir, 'body.md')
    writeFileSync(body, 'from a map file\n')
    const map = join(dir, 'files.json')
    writeFileSync(map, JSON.stringify({ body }))
    const { tool } = build()
    const payload = await run(tool, {
      argv: ['-e', 'process.stdout.write(process.argv[1])', '{{file:body}}'],
      files: map,
    })
    assert.equal(payload.stdout, body)
    assert.equal(payload.filesSource, map)
    assert.deepEqual(payload.files, [{ name: 'body', mode: 'path', path: body, bytes: 16 }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a placeholder with no declaration is refused before the vault', async () => {
  const { tool, revealed } = build()
  const refused = await refusal(tool, { argv: ['-e', 'process.exit(0)', '{{file:nope}}'] })
  assert.equal(refused.code, 'files')
  assert.match(refused.message, /does not declare "nope"/)
  assert.equal(revealed.length, 0)
})

test('a declared file that nothing uses is refused before the vault', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-files-unused-'))
  try {
    const body = join(dir, 'body.md')
    writeFileSync(body, 'x')
    const { tool, revealed } = build()
    const refused = await refusal(tool, { argv: ['-e', 'process.exit(0)'], files: { body } })
    assert.equal(refused.code, 'files')
    assert.match(refused.message, /no argv element uses \{\{file:body\}\}/)
    assert.equal(revealed.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('content carrying a representation of the value is refused before the program runs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-files-leak-'))
  try {
    const body = join(dir, 'body.md')
    writeFileSync(body, `the value is ${SECRET}\n`)
    const marker = join(dir, 'ran')
    const { tool } = build()
    const refused = await refusal(tool, {
      argv: ['-e', 'require("node:fs").writeFileSync(process.argv[1], "ran")', marker, '{{file:body}}'],
      files: { body: { path: body, mode: 'content' } },
    })
    assert.equal(refused.code, 'files')
    assert.match(refused.message, /carries a representation of the vault value/)
    assert.equal(existsSync(marker), false, 'the program never ran')
    assert.equal(refused.message.includes(SECRET), false, 'the refusal does not paste the value')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createCwd creates a missing directory, 0700, and the child runs inside it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-cwd-'))
  try {
    const cwd = join(dir, 'deep', 'nested')
    const { tool } = build()
    const payload = await run(tool, {
      argv: ['-e', 'process.stdout.write(process.cwd())'],
      cwd,
      createCwd: true,
    })
    assert.equal(payload.stdout, cwd)
    assert.equal(payload.cwdCreated, true)
    assert.equal(statSync(cwd).mode & 0o777, 0o700)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createCwd on an existing directory creates nothing and says nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-cwd-existing-'))
  try {
    const { tool } = build()
    const payload = await run(tool, { argv: ['-e', 'process.stdout.write(process.cwd())'], cwd: dir, createCwd: true })
    assert.equal(payload.stdout, dir)
    assert.equal(payload.cwdCreated, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createCwd without cwd, or with a relative one, is refused', async () => {
  const { tool } = build()
  const without = await refusal(tool, { argv: ['-e', ''], createCwd: true })
  assert.equal(without.code, 'cwd')
  assert.match(without.message, /needs cwd/)
  const relative = await refusal(tool, { argv: ['-e', ''], cwd: 'tmp/relative', createCwd: true })
  assert.equal(relative.code, 'cwd')
  assert.match(relative.message, /absolute cwd/)
})

test('createCwd with a value that is not a boolean is refused', async () => {
  const { tool } = build()
  const refused = await refusal(tool, { argv: ['-e', ''], cwd: '/tmp', createCwd: 'yes' })
  assert.equal(refused.code, 'cwd')
  assert.match(refused.message, /must be true or false/)
})

test('outFile in a session below sandboxMode is refused as a write', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-out-file-mode-'))
  try {
    const { tool } = build({ mode: 'read-only' })
    const out = join(dir, 'out.txt')
    const refused = await refusal(tool, { argv: ['-e', ''], outFile: out })
    assert.equal(refused.code, 'sandbox')
    assert.match(refused.message, /writes to the filesystem/)
    assert.match(refused.message, /outFile/)
    assert.equal(existsSync(out), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createCwd in a session below sandboxMode is refused as a write', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-cwd-mode-'))
  try {
    const cwd = join(dir, 'new')
    const { tool } = build({ mode: 'workspace-write' })
    const refused = await refusal(tool, { argv: ['-e', ''], cwd, createCwd: true })
    assert.equal(refused.code, 'sandbox')
    assert.match(refused.message, /createCwd creates a directory/)
    assert.equal(existsSync(cwd), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('maxOutputBytes is honoured, and outFile gets its own maxFileBytes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-caps-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { tool } = build({ config: { maxOutputBytes: 10, maxFileBytes: 100 } })
  const { tool: unbounded } = build({ config: { maxOutputBytes: 10 } })

  const truncated = await run(unbounded, { argv: ['-e', 'process.stdout.write("x".repeat(50))'] })
  assert.equal(truncated.truncated, true)
  assert.equal(Buffer.byteLength(truncated.stdout), 10)

  const out = join(dir, 'out.txt')
  const payload = await run(tool, { argv: ['-e', 'process.stdout.write("x".repeat(50))'], outFile: out })
  assert.equal(payload.truncated, false)
  assert.equal(readFileSync(out, 'utf8').length, 50)
})
