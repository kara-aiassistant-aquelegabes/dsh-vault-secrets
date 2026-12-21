/**
 * Agent overlay reading tests: the file is read on every call, capped, tolerant
 * of a broken file, optional, and switchable with `allowlistOverlay`/`catalog`.
 */

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { buildAllowlist, resolveProgram } from '../dist/allowlist.js'
import {
  catalogEntry,
  closedConfig,
  openConfig,
  optionsFor,
  overlayFileOf,
  REAL_NODE,
  removeHome,
  tempHome,
  writeOverlay,
} from './programs-fixtures.ts'

test('a missing overlay is normal: the catalog applies and no problem is reported', () => {
  const home = tempHome()
  try {
    const list = buildAllowlist(openConfig(), optionsFor(home))
    assert.equal(list.overlayPath, overlayFileOf(home))
    assert.equal(list.overlayEnabled, true)
    assert.equal(list.problems.length, 0)
    assert.deepEqual(list.entries.map((entry) => entry.name), ['node'])
  } finally {
    removeHome(home)
  }
})

test('an absolute allowlistFile overrides the overlay path and is read', () => {
  const home = tempHome()
  try {
    const file = join(home, 'custom', 'programs.json')
    mkdirSync(join(home, 'custom'), { recursive: true })
    writeFileSync(file, JSON.stringify({ programs: [{ name: 'python3', enabled: true }] }))
    // The default overlay location stays untouched, so only allowlistFile can enable python3.
    const list = buildAllowlist(
      openConfig({ allowlistFile: file }),
      optionsFor(home, { catalog: [catalogEntry('node', REAL_NODE), catalogEntry('python3', REAL_NODE, { enabled: false })] }),
    )
    assert.equal(list.overlayPath, file)
    assert.equal(list.problems.length, 0)
    assert.equal(list.entries.find((entry) => entry.name === 'python3')?.enabled, true)
  } finally {
    removeHome(home)
  }
})

test('a relative allowlistFile is reported as an overlay problem and the catalog keeps working', () => {
  const home = tempHome()
  try {
    const list = buildAllowlist(
      openConfig({ allowlistFile: 'relative/allowlist.json' }),
      optionsFor(home, { catalog: [catalogEntry('node', REAL_NODE), catalogEntry('git', REAL_NODE)] }),
    )
    assert.equal(list.problems.length, 1)
    assert.equal(list.problems[0]?.layer, 'overlay')
    assert.match(list.problems[0]?.message ?? '', /must be absolute/)
    const verdict = resolveProgram(list, 'node')
    assert.equal(verdict.ok, true)
    const unknown = resolveProgram(list, 'jq')
    assert.equal(unknown.ok, false)
    if (!unknown.ok) assert.match(unknown.reason, /must be absolute/)
  } finally {
    removeHome(home)
  }
})

test('the overlay enables a disabled catalog entry by name and keeps its other fields', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ name: 'python3', enabled: true }] })
    const catalog = [
      catalogEntry('node', REAL_NODE),
      catalogEntry('python3', REAL_NODE, { enabled: false, aliases: ['python'], docs: 'runs a script' }),
    ]
    const list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    const python = list.entries.find((entry) => entry.name === 'python3')
    assert.equal(python?.enabled, true)
    assert.equal(python?.envVar, 'SECRET_VALUE')
    assert.equal(python?.docs, 'runs a script')
    assert.deepEqual(python?.aliases, ['python'])
    const verdict = resolveProgram(list, 'python')
    assert.equal(verdict.ok, true)
    if (verdict.ok) assert.equal(verdict.entry.name, 'python3')
  } finally {
    removeHome(home)
  }
})

test('allowlistOverlay false ignores the overlay and keeps the catalog', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ name: 'python3', enabled: true }] })
    const catalog = [catalogEntry('node', REAL_NODE), catalogEntry('python3', REAL_NODE, { enabled: false })]
    const list = buildAllowlist(openConfig({ allowlistOverlay: false }), optionsFor(home, { catalog }))
    assert.equal(list.overlayEnabled, false)
    assert.equal(list.problems.length, 0)
    assert.equal(list.entries.find((entry) => entry.name === 'python3')?.enabled, false)
    const verdict = resolveProgram(list, 'python3')
    assert.equal(verdict.ok, false)
    if (!verdict.ok) {
      assert.match(verdict.reason, /disabled in the built-in catalog/)
      assert.match(verdict.reason, /allowlistOverlay: false/)
    }
  } finally {
    removeHome(home)
  }
})

test('catalog false ignores the catalog and the overlay and applies only the profile allowlist', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ name: 'python3', enabled: true }] })
    const config = closedConfig([{ name: 'mine', path: REAL_NODE, delivery: 'env', envVar: 'SECRET_VALUE' }])
    const list = buildAllowlist(
      config,
      optionsFor(home, { catalog: [catalogEntry('node', REAL_NODE), catalogEntry('python3', REAL_NODE, { enabled: false })] }),
    )
    assert.equal(list.catalogEnabled, false)
    assert.equal(list.overlayEnabled, false)
    assert.deepEqual(list.entries.map((entry) => entry.name), ['mine'])
    assert.equal(resolveProgram(list, 'mine').ok, true)
    const node = resolveProgram(list, 'node')
    assert.equal(node.ok, false)
    if (!node.ok) {
      assert.match(node.reason, /not in the allowlist/)
      assert.match(node.reason, /catalog is false/)
      assert.match(node.reason, /exec\.allowlist/)
    }
  } finally {
    removeHome(home)
  }
})

test('a broken overlay JSON adds its error and leaves the catalog working', () => {
  const home = tempHome()
  try {
    writeOverlay(home, '{ "programs": [')
    const list = buildAllowlist(openConfig(), optionsFor(home))
    assert.equal(list.problems.length, 1)
    assert.equal(list.problems[0]?.layer, 'overlay')
    assert.match(list.problems[0]?.message ?? '', /not valid JSON/)
    assert.ok((list.problems[0]?.message ?? '').includes(overlayFileOf(home)))
    assert.equal(resolveProgram(list, 'node').ok, true)
    const unknown = resolveProgram(list, 'jq')
    assert.equal(unknown.ok, false)
    if (!unknown.ok) {
      assert.match(unknown.reason, /not in the allowlist/)
      assert.match(unknown.reason, /not valid JSON/)
    }
  } finally {
    removeHome(home)
  }
})

test('an overlay whose root or programs shape is wrong is reported, not merged', () => {
  const home = tempHome()
  try {
    const cases: readonly unknown[] = [[], { programs: 'node' }, {}, { programs: [], version: 1 }]
    const expected = [/must be an object/, /"programs" must be a list/, /must be an object with a "programs" list/, /unknown key "version"/]
    for (let index = 0; index < cases.length; index += 1) {
      writeOverlay(home, cases[index])
      const list = buildAllowlist(openConfig(), optionsFor(home))
      assert.equal(list.problems.length, 1, `case ${index} reports one problem`)
      assert.equal(list.problems[0]?.layer, 'overlay')
      assert.match(list.problems[0]?.message ?? '', expected[index] ?? /overlay/)
      assert.equal(resolveProgram(list, 'node').ok, true, `case ${index} keeps the catalog`)
    }
  } finally {
    removeHome(home)
  }
})

test('an overlay larger than overlayBytes is refused whole and reported', () => {
  const home = tempHome()
  try {
    const docs = 'x'.repeat(200)
    writeOverlay(home, { programs: [{ name: 'python3', enabled: true, docs }] })
    const catalog = [catalogEntry('node', REAL_NODE), catalogEntry('python3', REAL_NODE, { enabled: false })]
    const list = buildAllowlist(openConfig(), optionsFor(home, { catalog, overlayBytes: 64 }))
    assert.equal(list.problems.length, 1)
    assert.match(list.problems[0]?.message ?? '', /larger than the 64-byte overlayBytes limit/)
    assert.equal(list.entries.find((entry) => entry.name === 'python3')?.enabled, false)
    assert.equal(resolveProgram(list, 'node').ok, true)
  } finally {
    removeHome(home)
  }
})

test('an overlay path that is a directory is reported as not a regular file', () => {
  const home = tempHome()
  try {
    mkdirSync(overlayFileOf(home), { recursive: true })
    const list = buildAllowlist(openConfig(), optionsFor(home))
    assert.equal(list.problems.length, 1)
    assert.match(list.problems[0]?.message ?? '', /not a regular file/)
    assert.equal(resolveProgram(list, 'node').ok, true)
  } finally {
    removeHome(home)
  }
})
