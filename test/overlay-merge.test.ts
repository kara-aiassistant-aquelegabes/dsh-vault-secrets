/**
 * Agent overlay merge tests: field-by-field merging, text booleans, entry
 * problems, forbidden entries, alias collisions and the live re-read.
 */

import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { buildAllowlist, resolveProgram } from '../dist/allowlist.js'
import {
  catalogEntry,
  openConfig,
  optionsFor,
  overlayFileOf,
  REAL_NODE,
  removeHome,
  tempHome,
  writeExecutable,
  writeOverlay,
} from './programs-fixtures.ts'

test('the overlay merges by field and a new path clears inherited fallbacks unless supplied', () => {
  const home = tempHome()
  try {
    const alt = writeExecutable(join(home, 'bin'), 'node-alt')
    const catalog = [
      catalogEntry('node', REAL_NODE, { fallbacks: ['/usr/bin/node'], args: ['--base'], docs: 'base docs' }),
    ]
    writeOverlay(home, { programs: [{ name: 'node', path: alt }] })
    let list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    let node = list.entries.find((entry) => entry.name === 'node')
    assert.equal(node?.path, alt)
    assert.deepEqual(node?.fallbacks, [])
    assert.deepEqual(node?.args, ['--base'])
    assert.equal(node?.docs, 'base docs')
    assert.equal(node?.envVar, 'SECRET_VALUE')
    const verdict = resolveProgram(list, 'node')
    assert.equal(verdict.ok, true)
    if (verdict.ok) assert.equal(verdict.real, alt)

    writeOverlay(home, { programs: [{ name: 'node', path: alt, fallbacks: [REAL_NODE], docs: 'overlay docs' }] })
    list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    node = list.entries.find((entry) => entry.name === 'node')
    assert.deepEqual(node?.fallbacks, [REAL_NODE])
    assert.equal(node?.docs, 'overlay docs')
    assert.deepEqual(node?.args, ['--base'])

    writeOverlay(home, { programs: [{ name: 'node', docs: 'only docs' }] })
    list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    node = list.entries.find((entry) => entry.name === 'node')
    assert.equal(node?.path, REAL_NODE)
    assert.deepEqual(node?.fallbacks, ['/usr/bin/node'])
    assert.equal(node?.docs, 'only docs')
  } finally {
    removeHome(home)
  }
})

test('enabled accepts text true/false and refuses anything else as an entry problem', () => {
  const home = tempHome()
  try {
    const catalog = [catalogEntry('node', REAL_NODE), catalogEntry('python3', REAL_NODE, { enabled: false })]
    writeOverlay(home, { programs: [{ name: 'python3', enabled: 'true' }] })
    let list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    assert.equal(list.entries.find((entry) => entry.name === 'python3')?.enabled, true)
    assert.equal(list.problems.length, 0)

    writeOverlay(home, { programs: [{ name: 'node', enabled: 'false' }] })
    list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    assert.equal(list.entries.find((entry) => entry.name === 'node')?.enabled, false)
    const disabled = resolveProgram(list, 'node')
    assert.equal(disabled.ok, false)
    if (!disabled.ok) {
      assert.match(disabled.reason, /disabled in the allowlist/)
      assert.ok(disabled.reason.includes(overlayFileOf(home)))
      assert.match(disabled.reason, /\{"name": "node", "enabled": true\}/)
    }

    writeOverlay(home, { programs: [{ name: 'jq', path: REAL_NODE, delivery: 'env', envVar: 'SECRET_VALUE', enabled: 'yes' }] })
    list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    assert.equal(list.problems.length, 1)
    assert.match(list.problems[0]?.message ?? '', /enabled must be true or false/)
    assert.equal(resolveProgram(list, 'node').ok, true)
    const jq = resolveProgram(list, 'jq')
    assert.equal(jq.ok, false)
    if (!jq.ok) assert.match(jq.reason, /enabled must be true or false/)
  } finally {
    removeHome(home)
  }
})

test('an invalid overlay entry is reported, refuses its name and leaves other programs working', () => {
  const home = tempHome()
  try {
    writeOverlay(home, {
      programs: [
        { name: 'jq', path: 'bin/jq', delivery: 'env', envVar: 'SECRET_VALUE' },
        { name: 'tool', path: REAL_NODE, delivery: 'env', envVar: 'SECRET_VALUE' },
      ],
    })
    const list = buildAllowlist(openConfig(), optionsFor(home))
    assert.equal(list.problems.length, 1)
    assert.equal(list.problems[0]?.layer, 'overlay')
    assert.match(list.problems[0]?.message ?? '', /jq/)
    assert.match(list.problems[0]?.message ?? '', /path must be absolute/)
    assert.equal(resolveProgram(list, 'node').ok, true)
    assert.equal(resolveProgram(list, 'tool').ok, true)
    const jq = resolveProgram(list, 'jq')
    assert.equal(jq.ok, false)
    if (!jq.ok) {
      assert.match(jq.reason, /not usable/)
      assert.match(jq.reason, /path must be absolute/)
    }
  } finally {
    removeHome(home)
  }
})

test('an invalid overlay override of a catalog entry refuses that entry instead of using the catalog path', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ name: 'node', path: 'bin/node' }] })
    const list = buildAllowlist(openConfig(), optionsFor(home))
    assert.equal(list.problems.length, 1)
    const verdict = resolveProgram(list, 'node')
    assert.equal(verdict.ok, false)
    if (!verdict.ok) {
      assert.match(verdict.reason, /not usable/)
      assert.match(verdict.reason, /path must be absolute/)
    }
  } finally {
    removeHome(home)
  }
})

test('a forbidden bin in the overlay is reported and stays forbidden', () => {
  const home = tempHome()
  try {
    writeOverlay(home, {
      programs: [
        { name: 'curl', path: '/usr/bin/curl', delivery: 'env', envVar: 'SECRET_VALUE' },
        { name: 'fetch', path: '/usr/bin/curl', delivery: 'env', envVar: 'SECRET_VALUE' },
      ],
    })
    const list = buildAllowlist(openConfig(), optionsFor(home))
    assert.equal(list.problems.length, 2)
    for (const problem of list.problems) assert.match(problem.message, /stays forbidden even if it is listed in the overlay/)
    assert.equal(resolveProgram(list, 'node').ok, true)
    const curl = resolveProgram(list, 'curl')
    assert.equal(curl.ok, false)
    if (!curl.ok) assert.match(curl.reason, /stays forbidden even if it is listed in the overlay/)
    const fetch = resolveProgram(list, 'fetch')
    assert.equal(fetch.ok, false)
    if (!fetch.ok) assert.match(fetch.reason, /stays forbidden even if it is listed in the overlay/)
  } finally {
    removeHome(home)
  }
})

test('an unknown key in an overlay entry is reported with the accepted keys', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ name: 'node', docs: 'x', enabeled: true }] })
    const catalog = [catalogEntry('node', REAL_NODE), catalogEntry('git', REAL_NODE)]
    const list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    assert.equal(list.problems.length, 1)
    assert.match(list.problems[0]?.message ?? '', /unknown key "enabeled"/)
    assert.match(list.problems[0]?.message ?? '', /accepted keys are name, path/)
    assert.equal(resolveProgram(list, 'git').ok, true)
    assert.equal(resolveProgram(list, 'node').ok, false)
  } finally {
    removeHome(home)
  }
})

test('entries without a usable name are reported without touching the catalog', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ enabled: false }, 'nope'] })
    const list = buildAllowlist(openConfig(), optionsFor(home))
    assert.equal(list.problems.length, 2)
    assert.match(list.problems[0]?.message ?? '', /name is required/)
    assert.match(list.problems[1]?.message ?? '', /entry must be an object/)
    assert.equal(resolveProgram(list, 'node').ok, true)
  } finally {
    removeHome(home)
  }
})

test('the overlay is read on every call, so an edit applies without a rebuild', () => {
  const home = tempHome()
  try {
    const catalog = [catalogEntry('node', REAL_NODE), catalogEntry('python3', REAL_NODE, { enabled: false })]
    let list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    assert.equal(list.entries.find((entry) => entry.name === 'python3')?.enabled, false)
    writeOverlay(home, { programs: [{ name: 'python3', enabled: true }] })
    list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    assert.equal(list.entries.find((entry) => entry.name === 'python3')?.enabled, true)
    writeOverlay(home, { programs: [{ name: 'python3', enabled: false }] })
    list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    assert.equal(list.entries.find((entry) => entry.name === 'python3')?.enabled, false)
  } finally {
    removeHome(home)
  }
})

test('a new overlay entry whose name is a catalog alias wins the name and the alias is dropped with a problem', () => {
  const home = tempHome()
  try {
    const alt = writeExecutable(join(home, 'bin'), 'python-alt')
    const catalog = [catalogEntry('python3', REAL_NODE, { enabled: false, aliases: ['python'] })]
    writeOverlay(home, { programs: [{ name: 'python', path: alt, delivery: 'env', envVar: 'SECRET_VALUE' }] })
    const list = buildAllowlist(openConfig(), optionsFor(home, { catalog }))
    const python3 = list.entries.find((entry) => entry.name === 'python3')
    assert.deepEqual(python3?.aliases, [])
    assert.equal(list.problems.length, 1)
    assert.match(list.problems[0]?.message ?? '', /alias "python" is the name of another program/)
    const verdict = resolveProgram(list, 'python')
    assert.equal(verdict.ok, true)
    if (verdict.ok) assert.equal(verdict.entry.name, 'python')
  } finally {
    removeHome(home)
  }
})
