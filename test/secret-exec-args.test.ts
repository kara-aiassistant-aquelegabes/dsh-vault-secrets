/**
 * The entry args template and argument handling: `[real, ...entry.args, ...argv]`,
 * `{{secret}}` only where file delivery substitutes it, and the limits and
 * timeout bounds the tool takes from `config.json`.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { tunables } from '../dist/config-loader.js'
import {
  buildArgv,
  checkArgvLimits,
  clampTimeout,
  coerceArgv,
  coerceBoolean,
  coerceEnv,
} from '../dist/tools/secret-exec-args.js'
import { TEST_SECRET, buildEntry, buildTool, refusal, runTool } from './secret-exec-harness.ts'

/** A node script that echoes every argument after the program as JSON. */
const ECHO_ARGS = 'process.stdout.write(JSON.stringify(process.argv.slice(1)))'

/** A node script that prints the file whose path is its first argument. */
const READ_SECRET_FILE =
  'const fs=require("node:fs");process.stdout.write(fs.readFileSync(process.argv[1],"utf8"))'

test('the entry args template runs before the caller argv', async () => {
  const { tool } = buildTool({
    entry: { name: 'node', path: process.execPath, args: ['-e', ECHO_ARGS, 'from-template'] },
  })
  const payload = await runTool(tool, { argv: ['from-caller'] })
  assert.equal(payload.stdout, '["from-template","from-caller"]')
})

test('file delivery substitutes {{secret}} in the entry args template', async () => {
  const { tool } = buildTool({
    entry: { name: 'node', path: process.execPath, delivery: 'file', args: ['-e', READ_SECRET_FILE, '{{secret}}'] },
  })
  const payload = await runTool(tool, { argv: [] })
  assert.equal(payload.delivery, 'file')
  assert.equal(payload.envVar, null)
  assert.equal(payload.stdout, '[REDACTED:SECRET]')
  assert.equal(JSON.stringify(payload).includes(TEST_SECRET), false)
})

test('file delivery substitutes {{secret}} in the caller argv too', async () => {
  const { tool } = buildTool({
    entry: { name: 'node', path: process.execPath, delivery: 'file', args: [] },
  })
  const payload = await runTool(tool, { argv: ['-e', READ_SECRET_FILE, '{{secret}}'] })
  assert.equal(payload.stdout, '[REDACTED:SECRET]')
})

test('{{secret}} in argv is refused for env delivery before the vault is read', async () => {
  const { tool, revealed } = buildTool()
  const refused = await refusal(tool, { argv: ['{{secret}}'] })
  assert.equal(refused.code, 'argv')
  assert.match(refused.message, /only legal for file delivery/)
  assert.equal(revealed.length, 0)
})

test('{{secret}} may appear only once across the template and argv', async () => {
  const { tool, revealed } = buildTool({
    entry: { name: 'node', path: process.execPath, delivery: 'file', args: ['-e', 'process.exit(0)', '{{secret}}'] },
  })
  const refused = await refusal(tool, { argv: ['{{secret}}'] })
  assert.equal(refused.code, 'argv')
  assert.match(refused.message, /at most once/)
  assert.equal(revealed.length, 0)
})

test('a non-file entry template carrying {{secret}} is refused', async () => {
  const { tool, revealed } = buildTool({
    entry: { name: 'node', path: process.execPath, args: ['-e', 'process.exit(0)', '{{secret}}'] },
  })
  const refused = await refusal(tool, { argv: [] })
  assert.equal(refused.code, 'argv')
  assert.match(refused.message, /never substitutes/)
  assert.equal(revealed.length, 0)
})

test('buildArgv places the real binary, then template, then caller argv', () => {
  const entry = buildEntry({
    name: 'ssh',
    path: '/usr/bin/ssh',
    delivery: 'file',
    args: ['-i', '{{secret}}', '-o', 'IdentitiesOnly=yes'],
  })
  assert.deepEqual(buildArgv(entry, '/usr/bin/ssh', ['-p', '2222', 'user@host', 'uptime']), [
    '/usr/bin/ssh',
    '-i',
    '{{secret}}',
    '-o',
    'IdentitiesOnly=yes',
    '-p',
    '2222',
    'user@host',
    'uptime',
  ])
})

test('argv arrives as an array or as JSON text, and anything else is refused', () => {
  const list = coerceArgv(['api', 'user', 3])
  assert.equal(list.ok, true)
  if (list.ok) assert.deepEqual(list.values, ['api', 'user', '3'])
  const text = coerceArgv('["api","user"]')
  assert.equal(text.ok, true)
  if (text.ok) assert.deepEqual(text.values, ['api', 'user'])
  const bad = coerceArgv('api user')
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.match(bad.reason, /not valid JSON/)
  const scalar = coerceArgv(42)
  assert.equal(scalar.ok, false)
  if (!scalar.ok) assert.match(scalar.reason, /array of strings/)
})

test('createCwd accepts a boolean or its text spelling, and refuses the rest', () => {
  const off = coerceBoolean(undefined)
  assert.equal(off.ok, true)
  if (off.ok) assert.equal(off.value, false)
  const text = coerceBoolean('TRUE')
  assert.equal(text.ok, true)
  if (text.ok) assert.equal(text.value, true)
  const bad = coerceBoolean('yes')
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.match(bad.reason, /must be true or false/)
})

test('env is narrowed to GH_TOKEN-shaped keys before the vault is read', () => {
  const ok = coerceEnv({ GH_TOKEN: 'x', COUNT: 2 })
  assert.equal(ok.ok, true)
  if (ok.ok) assert.deepEqual(ok.env, { GH_TOKEN: 'x', COUNT: '2' })
  const badKey = coerceEnv({ 'bad-key': 'x' })
  assert.equal(badKey.ok, false)
  if (!badKey.ok) assert.match(badKey.reason, /must look like GH_TOKEN/)
  const list = coerceEnv(['x'])
  assert.equal(list.ok, false)
  if (!list.ok) assert.match(list.reason, /must be a map/)
})

test('an argv element over the configured character ceiling is refused before the vault', async () => {
  const { tool, revealed } = buildTool()
  const limit = tunables.limits.argvElementChars
  const refused = await refusal(tool, { argv: ['x'.repeat(limit + 1)] })
  assert.equal(refused.code, 'argv')
  assert.match(refused.message, new RegExp(`longer than ${limit} characters`))
  assert.equal(revealed.length, 0)
})

test('the limits and timeout bounds come from config.json tunables', () => {
  assert.equal(checkArgvLimits(['ok']).ok, true)
  assert.equal(checkArgvLimits(['x'.repeat(tunables.limits.argvElementChars + 1)]).ok, false)
  assert.equal(clampTimeout(undefined), tunables.timeouts.defaultMs)
  assert.equal(clampTimeout(1), tunables.timeouts.minMs)
  assert.equal(clampTimeout(10 ** 9), tunables.timeouts.maxMs)
  assert.equal(clampTimeout(2500), 2500)
})
