/**
 * Allowlist facade tests: the catalog, binary inspection, fallback resolution,
 * alias lookup and the closed child environment.
 */

import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  DEFAULT_ALLOWLIST,
  DELIVERY,
  buildAllowlist,
  childEnv,
  inspectBinary,
  resolveBinary,
  resolveProgram,
} from '../dist/allowlist.js'
import { catalogEntry, closedConfig, openConfig, REAL_NODE } from './programs-fixtures.ts'

test('the catalog is the default allowlist and every entry gets a report verdict', () => {
  const list = buildAllowlist(openConfig({ allowlistOverlay: false }))
  assert.equal(list.entries.length, DEFAULT_ALLOWLIST.length)
  assert.equal(list.report.length, DEFAULT_ALLOWLIST.length)
  assert.equal(list.problems.length, 0)
  assert.equal(DEFAULT_ALLOWLIST.length, 8)
  for (const entry of list.report) {
    assert.equal(typeof entry.installed, 'boolean', `${entry.name} has no verdict`)
    if (entry.installed) assert.equal(entry.reason, undefined)
    else assert.equal(typeof entry.reason, 'string')
  }
  const names = list.entries.map((entry) => entry.name)
  assert.deepEqual(names, ['gh', 'git', 'ssh', 'psql', 'node', 'python3', 'wrangler', 'openssl'])
})

test('the catalog carries the enabled programs and the disabled recipes', () => {
  const list = buildAllowlist(openConfig({ allowlistOverlay: false }))
  const byName = new Map(list.entries.map((entry) => [entry.name, entry]))
  for (const name of ['gh', 'git', 'ssh', 'psql', 'node']) {
    assert.equal(byName.get(name)?.enabled, true, `${name} is enabled`)
  }
  assert.equal(byName.get('ssh')?.delivery, 'file')
  assert.deepEqual(byName.get('ssh')?.args, ['-i', '{{secret}}', '-o', 'IdentitiesOnly=yes'])
  assert.equal(byName.get('python3')?.enabled, false)
  assert.deepEqual(byName.get('python3')?.aliases, ['python'])
  assert.equal(byName.get('wrangler')?.enabled, false)
  assert.equal(byName.get('openssl')?.delivery, 'file')
  assert.equal(byName.get('openssl')?.enabled, false)
})

test('the child environment is closed: the parent environment does not leak in', () => {
  const node = DEFAULT_ALLOWLIST.find((item) => item.name === 'node')
  assert.ok(node !== undefined)
  const env = childEnv(
    node,
    'the-secret',
    { GITHUB_HOST: 'example' },
    { HOME: '/root', PATH: '/usr/bin', GITHUB_TOKEN: 'parent-token', DSH_MASTER: 'not-for-children' },
  )
  assert.equal(env.SECRET_VALUE, 'the-secret')
  assert.equal(env.HOME, '/root')
  assert.equal(env.GITHUB_HOST, 'example')
  assert.equal(env.GITHUB_TOKEN, undefined)
  assert.equal(env.DSH_MASTER, undefined)
})

test('a file-delivery entry never receives its secret through the environment', () => {
  const ssh = DEFAULT_ALLOWLIST.find((item) => item.name === 'ssh')
  assert.ok(ssh !== undefined)
  const env = childEnv(ssh, 'the-secret', {}, { HOME: '/root', PATH: '/usr/bin', GH_TOKEN: 'parent' })
  assert.deepEqual(Object.keys(env), ['HOME', 'PATH'])
  assert.equal(env.SECRET_VALUE, undefined)
})

test('an environment key that is not a variable name is refused', () => {
  const node = DEFAULT_ALLOWLIST.find((item) => item.name === 'node')
  assert.ok(node !== undefined)
  assert.throws(() => childEnv(node, 's', { 'bad key': 'x' }, {}), /must look like/)
})

/** Inspect one path and return its refusal reason, failing when it was accepted. */
function refusalOf(path: string): string {
  const verdict = inspectBinary(path)
  if (verdict.ok) assert.fail(`${path} should have been refused`)
  return verdict.reason
}

test('inspection refuses relative, missing, non-executable and directory paths with a reason', () => {
  const dir = mkdtempSync(join(tmpdir(), 'allowlist-inspect-'))
  try {
    const file = join(dir, 'plain.sh')
    writeFileSync(file, '#!/bin/sh\necho hi\n')
    chmodSync(file, 0o644)
    assert.match(refusalOf('gh'), /absolute/)
    assert.match(refusalOf('/no/such/binary'), /not installed/)
    assert.match(refusalOf(file), /not executable/)
    assert.match(refusalOf(dir), /not a regular file/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a forbidden basename is refused before any filesystem check, and named as forbidden', () => {
  const sh = inspectBinary('/bin/sh')
  assert.equal(sh.ok, false)
  assert.equal(sh.forbidden, true)
  assert.match(sh.reason ?? '', /stays forbidden even if it is listed in the overlay/)
  assert.equal(inspectBinary('/bin/bash').ok, false)
  assert.equal(inspectBinary('/usr/bin/curl').ok, false)
})

test('a symlink resolves to another binary and is refused because the real path differs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'allowlist-link-'))
  try {
    const link = join(dir, 'tool')
    symlinkSync(REAL_NODE, link)
    const verdict = inspectBinary(link)
    assert.equal(verdict.ok, false)
    assert.match(verdict.reason ?? '', /resolves to/)
    assert.match(verdict.reason ?? '', /use the real path/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a fallback list is tried in order and a symlink candidate is skipped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'allowlist-fallback-'))
  try {
    const missing = join(dir, 'missing')
    const link = join(dir, 'link')
    symlinkSync(REAL_NODE, link)
    const entry = catalogEntry('tool', missing, { fallbacks: [link, REAL_NODE] })
    const verdict = resolveBinary(entry)
    assert.equal(verdict.ok, true)
    assert.equal(verdict.real, REAL_NODE)
    assert.equal(verdict.candidate, REAL_NODE)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a later candidate that is a real executable is accepted by the allowlist report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'allowlist-report-'))
  try {
    const missing = join(dir, 'missing')
    const list = buildAllowlist(
      closedConfig(
        [{ name: 'tool', path: missing, fallbacks: [REAL_NODE], delivery: DELIVERY.env, envVar: 'SECRET_VALUE' }],
        { allowlistFile: join(dir, 'overlay.json') },
      ),
    )
    assert.equal(list.report.length, 1)
    assert.equal(list.report[0]?.installed, true)
    assert.equal(list.report[0]?.path, REAL_NODE)
    assert.equal(list.report[0]?.reason, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a name, alias, basename or plain request resolves to the complete entry', () => {
  const list = buildAllowlist(
    closedConfig([
      {
        name: 'python3',
        path: REAL_NODE,
        delivery: 'env',
        envVar: 'SECRET_VALUE',
        aliases: ['python'],
        docs: 'runs a script',
      },
    ]),
  )
  for (const requested of ['python3', 'python', '/usr/local/bin/python3', '/usr/bin/python']) {
    const verdict = resolveProgram(list, requested)
    assert.equal(verdict.ok, true, `${requested} should resolve`)
    if (verdict.ok) {
      assert.equal(verdict.entry.name, 'python3')
      assert.equal(verdict.entry.docs, 'runs a script')
      assert.equal(verdict.real, REAL_NODE)
    }
  }
})

test('a symlink-only entry is refused as not usable and names the configured path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'allowlist-symlink-'))
  try {
    const link = join(dir, 'gh')
    symlinkSync(REAL_NODE, link)
    const list = buildAllowlist(
      closedConfig([{ name: 'gh', path: link, delivery: 'env', envVar: 'GH_TOKEN' }], { allowlistFile: join(dir, 'o.json') }),
    )
    assert.equal(list.report[0]?.installed, false)
    const verdict = resolveProgram(list, 'gh')
    assert.equal(verdict.ok, false)
    if (!verdict.ok) {
      assert.match(verdict.reason, /not usable/)
      assert.match(verdict.reason, /resolves to/)
      assert.ok(verdict.reason.includes(realpathSync(REAL_NODE)))
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an empty program request is refused with a plain sentence', () => {
  const list = buildAllowlist(closedConfig([]))
  const verdict = resolveProgram(list, '   ')
  assert.equal(verdict.ok, false)
  if (!verdict.ok) assert.equal(verdict.reason, 'program is required')
})
