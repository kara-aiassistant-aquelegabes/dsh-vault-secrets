/**
 * config.json loader tests: the checked-in values load, freeze, and every
 * malformed shape fails with the full path of the offending key.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parseTunables, tunables } from '../dist/config-loader.js'

/** The checked-in config.json decoded fresh so a test can mutate its own copy. */
function rawConfig(): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8')) as Record<string, unknown>
}

/** Read one nested object section from a decoded config copy. */
function section(raw: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = raw[key]
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value), `${key} is an object`)
  return value as Record<string, unknown>
}

/** Read one program entry from a decoded config copy. */
function programAt(raw: Record<string, unknown>, index: number): Record<string, unknown> {
  const programs = raw.programs
  assert.ok(Array.isArray(programs), 'programs is a list')
  const entry = programs[index]
  assert.ok(entry !== null && typeof entry === 'object' && !Array.isArray(entry), 'program entry is an object')
  return entry as Record<string, unknown>
}

test('the checked-in config.json loads the expected limits, timeouts and environment keys', () => {
  assert.deepEqual(tunables.limits, {
    maxOutputBytes: 524288,
    maxFileBytes: 4194304,
    headChars: 2048,
    fileContentBytes: 100000,
    filesMapBytes: 65536,
    argvElementChars: 8192,
    argvElementBytes: 131072,
    overlayBytes: 65536,
  })
  assert.deepEqual(tunables.timeouts, { defaultMs: 60000, minMs: 1000, maxMs: 600000 })
  assert.deepEqual([...tunables.baseEnvKeys], ['HOME', 'PATH', 'LANG', 'LC_ALL', 'TZ'])
})

test('the forbidden list keeps shells, trampolines, transfer tools and package managers, not runtimes', () => {
  for (const name of ['sh', 'bash', 'dash', 'zsh', 'env', 'xargs', 'find', 'awk', 'sed', 'busybox']) {
    assert.ok(tunables.forbiddenBasenames.includes(name), `${name} is forbidden`)
  }
  for (const name of ['curl', 'wget', 'rclone', 'nc', 'ncat', 'netcat', 'socat', 'sshpass']) {
    assert.ok(tunables.forbiddenBasenames.includes(name), `${name} is forbidden`)
  }
  for (const name of ['npm', 'npx', 'pnpm', 'yarn', 'bun', 'corepack']) {
    assert.ok(tunables.forbiddenBasenames.includes(name), `${name} is forbidden`)
  }
  for (const name of ['python', 'python3', 'perl']) {
    assert.equal(tunables.forbiddenBasenames.includes(name), false, `${name} is allowed through an explicit entry`)
  }
})

test('the built-in catalog carries the enabled programs and the disabled recipes', () => {
  const byName = new Map(tunables.programs.map((program) => [program.name, program]))
  for (const name of ['gh', 'git', 'ssh', 'psql', 'node']) {
    assert.equal(byName.get(name)?.enabled, true, `${name} is enabled`)
  }
  assert.equal(byName.get('gh')?.path, '/root/.local/bin/gh')
  assert.deepEqual(byName.get('gh')?.fallbacks, ['/usr/bin/gh', '/usr/local/bin/gh'])
  assert.equal(byName.get('gh')?.envVar, 'GH_TOKEN')
  assert.equal(byName.get('ssh')?.delivery, 'file')
  assert.deepEqual(byName.get('ssh')?.args, ['-i', '{{secret}}', '-o', 'IdentitiesOnly=yes'])

  const python = byName.get('python3')
  assert.equal(python?.enabled, false)
  assert.equal(python?.envVar, 'SECRET_VALUE')
  assert.deepEqual(python?.aliases, ['python'])
  assert.equal(byName.get('wrangler')?.enabled, false)
  assert.equal(byName.get('wrangler')?.path, '/app/data/tools/cloudflare/wrangler')
  assert.equal(byName.get('openssl')?.enabled, false)
  assert.equal(byName.get('openssl')?.delivery, 'file')
  assert.deepEqual(byName.get('openssl')?.args, [])
})

test('tunables and parseTunables results are frozen', () => {
  assert.equal(Object.isFrozen(tunables), true)
  assert.equal(Object.isFrozen(tunables.limits), true)
  assert.equal(Object.isFrozen(tunables.timeouts), true)
  assert.equal(Object.isFrozen(tunables.baseEnvKeys), true)
  assert.equal(Object.isFrozen(tunables.forbiddenBasenames), true)
  assert.equal(Object.isFrozen(tunables.programs), true)
  assert.equal(Object.isFrozen(tunables.programs[0]), true)
  const parsed = parseTunables(rawConfig())
  assert.equal(Object.isFrozen(parsed), true)
  assert.equal(Object.isFrozen(parsed.programs), true)
})

test('a bad limit, unordered timeouts, a missing section and an unknown key are named', () => {
  const badLimit = rawConfig()
  section(badLimit, 'limits').maxOutputBytes = 0
  assert.throws(() => parseTunables(badLimit), /config\.json: limits\.maxOutputBytes must be a positive integer/)

  const unordered = rawConfig()
  section(unordered, 'timeouts').defaultMs = 100
  assert.throws(() => parseTunables(unordered), /config\.json: timeouts must be ordered minMs <= defaultMs <= maxMs/)

  const missing = rawConfig()
  delete missing.timeouts
  assert.throws(() => parseTunables(missing), /config\.json: timeouts must be an object/)

  const extra = rawConfig()
  section(extra, 'limits').extra = 1
  assert.throws(() => parseTunables(extra), /limits has unknown key "extra"/)

  assert.throws(() => parseTunables(null), /config\.json: root must be an object/)
})

test('a relative path, a forbidden basename and a bad delivery are refused', () => {
  const relative = rawConfig()
  programAt(relative, 0).path = 'bin/gh'
  assert.throws(() => parseTunables(relative), /programs\[0\]\.path must be an absolute path/)

  const forbidden = rawConfig()
  programAt(forbidden, 0).path = '/bin/bash'
  assert.throws(() => parseTunables(forbidden), /programs\[0\]\.path must be a path whose basename "bash" is forbidden/)

  const badDelivery = rawConfig()
  programAt(badDelivery, 0).delivery = 'pipe'
  assert.throws(() => parseTunables(badDelivery), /programs\[0\]\.delivery must be one of env, file, stdin/)
})

test('env delivery needs a variable name and {{secret}} is only legal for file delivery', () => {
  const missingEnv = rawConfig()
  delete programAt(missingEnv, 0).envVar
  assert.throws(
    () => parseTunables(missingEnv),
    /programs\[0\]\.envVar must be present for env delivery \(for example GH_TOKEN\)/,
  )

  const envSecret = rawConfig()
  programAt(envSecret, 0).args = ['{{secret}}']
  assert.throws(
    () => parseTunables(envSecret),
    /programs\[0\]\.args must be a list without \{\{secret\}\} unless delivery is file/,
  )

  const stdinSecret = rawConfig()
  programAt(stdinSecret, 7).delivery = 'stdin'
  programAt(stdinSecret, 7).args = ['{{secret}}']
  assert.throws(
    () => parseTunables(stdinSecret),
    /programs\[7\]\.args must be a list without \{\{secret\}\} unless delivery is file/,
  )

  const twice = rawConfig()
  programAt(twice, 2).args = ['-i', '{{secret}}', '-o', 'x={{secret}}']
  assert.throws(() => parseTunables(twice), /programs\[2\]\.args must be a list using \{\{secret\}\} at most once/)
})

test('aliases must be unique, plain and outside the forbidden list', () => {
  const duplicate = rawConfig()
  programAt(duplicate, 1).aliases = ['gh']
  assert.throws(
    () => parseTunables(duplicate),
    /programs\[1\] must be a unique name or alias; "gh" is already used by programs\[0\]/,
  )

  const forbiddenAlias = rawConfig()
  programAt(forbiddenAlias, 0).aliases = ['bash']
  assert.throws(
    () => parseTunables(forbiddenAlias),
    /programs\[0\]\.aliases\[0\] must be an alias outside forbiddenBasenames \(got "bash"\)/,
  )

  const badAlias = rawConfig()
  programAt(badAlias, 0).aliases = ['not a name']
  assert.throws(() => parseTunables(badAlias), /programs\[0\]\.aliases\[0\] must be a plain program name/)
})

test('an explicit runtime entry and a file-delivery template are accepted with defaults applied', () => {
  const raw = rawConfig()
  const programs = raw.programs
  assert.ok(Array.isArray(programs))
  programs.push({ name: 'perl', path: '/usr/bin/perl', delivery: 'env', envVar: 'SECRET_VALUE', enabled: false })
  programs.push({
    name: 'gpg',
    path: '/usr/bin/gpg',
    delivery: 'file',
    args: ['--passphrase-file', '{{secret}}'],
    enabled: true,
  })
  const parsed = parseTunables(raw)
  assert.equal(parsed.programs.some((program) => program.name === 'perl'), true)
  const gpg = parsed.programs.find((program) => program.name === 'gpg')
  assert.deepEqual(gpg?.args, ['--passphrase-file', '{{secret}}'])
  assert.deepEqual(gpg?.fallbacks, [])
  assert.deepEqual(gpg?.aliases, [])
  assert.equal(gpg?.docs, '')
})
