/**
 * Allowlist tests: the boundary between injection and exfiltration, checked
 * against real paths on this host.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  DEFAULT_ALLOWLIST,
  DELIVERY,
  buildAllowlist,
  childEnv,
  inspectBinary,
  normalizeEntry,
  resolveProgram,
} from '../lib/allowlist.js'

test('the built-in list resolves the binaries this host actually has', () => {
  const list = buildAllowlist(undefined)
  // The list names container paths; a runner without them must not fail the
  // suite, it must say so. What is always true: every entry has a verdict.
  assert.equal(list.report.length, DEFAULT_ALLOWLIST.length)
  for (const entry of list.report) {
    assert.equal(typeof entry.installed, 'boolean', `${entry.name} has no verdict`)
    if (entry.installed) assert.equal(entry.reason, undefined)
    else assert.match(entry.reason, /not installed|not executable|resolves/)
  }
  assert.ok(list.report.some((entry) => entry.name === 'gh'))
  assert.ok(list.report.some((entry) => entry.name === 'node'))
})

test('a program outside the list is refused with the way to add it', () => {
  const list = buildAllowlist(undefined)
  const verdict = resolveProgram(list, 'curl')
  assert.equal(verdict.ok, false)
  assert.match(verdict.reason, /not in the allowlist/)
  assert.match(verdict.reason, /exec\.allowlist/)
})

test('a shell is refused even when configured explicitly', () => {
  assert.equal(inspectBinary('/bin/sh').ok, false)
  assert.match(inspectBinary('/bin/bash').reason, /shell or a trampoline/)
})

test('a symlink to another binary is refused because the real path differs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'allowlist-'))
  try {
    const link = join(dir, 'gh')
    symlinkSync('/usr/local/bin/node', link)
    const list = buildAllowlist([{ name: 'gh', path: link, delivery: DELIVERY.env, envVar: 'GH_TOKEN', args: [] }])
    const verdict = resolveProgram(list, 'gh')
    assert.equal(verdict.ok, false)
    assert.match(verdict.reason, /resolves to/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a relative path, a missing binary and a non-executable file are refused by inspection', () => {
  const dir = mkdtempSync(join(tmpdir(), 'allowlist-'))
  try {
    const file = join(dir, 'plain.sh')
    writeFileSync(file, '#!/bin/sh\necho hi\n')
    chmodSync(file, 0o644)
    assert.match(inspectBinary('gh').reason, /absolute/)
    assert.match(inspectBinary('/no/such/binary').reason, /not installed/)
    assert.match(inspectBinary(file).reason, /not executable/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a disabled entry stays visible and refuses the call', () => {
  const list = buildAllowlist([
    { name: 'gh', path: '/root/.local/bin/gh', delivery: DELIVERY.env, envVar: 'GH_TOKEN', args: [], enabled: false },
  ])
  const verdict = resolveProgram(list, 'gh')
  assert.equal(verdict.ok, false)
  assert.match(verdict.reason, /disabled/)
})

test('the entries themselves are validated: env delivery needs a variable name', () => {
  assert.throws(() => normalizeEntry({ name: 'x', path: '/usr/bin/x' }, 0), /envVar is required/)
  assert.throws(() => normalizeEntry({ name: 'x', path: 'usr/bin/x', envVar: 'X' }, 0), /must be absolute/)
  assert.throws(() => normalizeEntry({ name: 'x', path: '/usr/bin/x', envVar: 'X', args: 'api user' }, 0), /list of strings/)
  assert.throws(
    () => normalizeEntry({ name: 'x', path: '/usr/bin/x', envVar: 'X', args: ['--token', '{{secret}}'] }, 0),
    /never puts a secret in argv/,
  )
})

test('the child environment is closed: the parent environment does not leak in', () => {
  const entry = DEFAULT_ALLOWLIST.find((item) => item.name === 'gh')
  const env = childEnv(entry, 'the-secret', { GITHUB_HOST: 'example' }, {
    HOME: '/root',
    PATH: '/usr/bin',
    GITHUB_TOKEN: 'parent-token',
    DSH_MASTER: 'not-for-children',
  })
  assert.equal(env.GH_TOKEN, 'the-secret')
  assert.equal(env.HOME, '/root')
  assert.equal(env.GITHUB_HOST, 'example')
  assert.equal(env.GITHUB_TOKEN, undefined)
  assert.equal(env.DSH_MASTER, undefined)
})

test('an environment key that is not a variable name is refused', () => {
  const entry = DEFAULT_ALLOWLIST.find((item) => item.name === 'gh')
  assert.throws(() => childEnv(entry, 's', { 'bad key': 'x' }, {}), /must look like/)
})
