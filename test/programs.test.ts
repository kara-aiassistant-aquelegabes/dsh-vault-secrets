/**
 * Program layer tests: field merge across catalog, overlay and profile config,
 * new-entry requirements, path resolution and every refusal sentence.
 */

import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { buildAllowlist, resolveProgram } from '../dist/allowlist.js'
import type { ProgramEntry } from '../src/types.ts'
import {
  catalogEntry,
  closedConfig,
  openConfig,
  optionsFor,
  overlayFileOf,
  REAL_NODE,
  removeHome,
  tempHome,
  writeExecutable,
  writeOverlay,
} from './programs-fixtures.ts'

/** Build a closed-mode allowlist with a good entry plus one bad profile entry and return its problem. */
function profileProblem(raw: Record<string, unknown>): string {
  const list = buildAllowlist(
    closedConfig([{ name: 'ok', path: REAL_NODE, delivery: 'env', envVar: 'SECRET_VALUE' }, raw], { allowlistFile: '/no/overlay.json' }),
  )
  assert.equal(list.problems.length, 1, `one problem expected, got ${JSON.stringify(list.problems)}`)
  assert.equal(list.problems[0]?.layer, 'configuration')
  assert.equal(resolveProgram(list, 'ok').ok, true, 'the good entry still resolves')
  return list.problems[0]?.message ?? ''
}

/** Catalog with node (real path), python3 (disabled, alias python) and git. */
function standardCatalog(): readonly ProgramEntry[] {
  return [
    catalogEntry('node', REAL_NODE, { fallbacks: ['/usr/bin/node'], args: ['--base'], docs: 'base docs', aliases: ['n'] }),
    catalogEntry('python3', REAL_NODE, { enabled: false, aliases: ['python'] }),
    catalogEntry('git', REAL_NODE),
  ]
}

test('profile config overrides catalog fields one by one and a new path clears inherited fallbacks', () => {
  const home = tempHome()
  try {
    const alt = writeExecutable(join(home, 'bin'), 'node-alt')
    const catalog = standardCatalog()
    const list = buildAllowlist(openConfig({ allowlist: [{ name: 'node', path: alt }] }), optionsFor(home, { catalog }))
    const node = list.entries.find((entry) => entry.name === 'node')
    assert.equal(node?.path, alt)
    assert.deepEqual(node?.fallbacks, [])
    assert.deepEqual(node?.args, ['--base'])
    assert.equal(node?.docs, 'base docs')
    assert.equal(node?.envVar, 'SECRET_VALUE')
    assert.equal(node?.enabled, true)
    assert.deepEqual(node?.aliases, ['n'])
    const verdict = resolveProgram(list, 'node')
    assert.equal(verdict.ok, true)
    if (verdict.ok) assert.equal(verdict.real, alt)

    const kept = buildAllowlist(
      openConfig({ allowlist: [{ name: 'node', path: alt, fallbacks: [REAL_NODE] }] }),
      optionsFor(home, { catalog }),
    )
    assert.deepEqual(kept.entries.find((entry) => entry.name === 'node')?.fallbacks, [REAL_NODE])

    const docsOnly = buildAllowlist(openConfig({ allowlist: [{ name: 'node', docs: 'profile docs' }] }), optionsFor(home, { catalog }))
    const nodeOnly = docsOnly.entries.find((entry) => entry.name === 'node')
    assert.equal(nodeOnly?.path, REAL_NODE)
    assert.deepEqual(nodeOnly?.fallbacks, ['/usr/bin/node'])
    assert.equal(nodeOnly?.docs, 'profile docs')
  } finally {
    removeHome(home)
  }
})

test('profile config wins over the overlay for the fields it sets, untouched fields keep the overlay', () => {
  const home = tempHome()
  try {
    const first = writeExecutable(join(home, 'bin'), 'first')
    const second = writeExecutable(join(home, 'bin'), 'second')
    writeOverlay(home, { programs: [{ name: 'node', path: first, docs: 'overlay docs', args: ['--overlay'] }] })
    const list = buildAllowlist(
      openConfig({ allowlist: [{ name: 'node', path: second, enabled: true }] }),
      optionsFor(home, { catalog: standardCatalog() }),
    )
    const node = list.entries.find((entry) => entry.name === 'node')
    assert.equal(node?.path, second)
    assert.equal(node?.docs, 'overlay docs')
    assert.deepEqual(node?.args, ['--overlay'])
    assert.deepEqual(node?.fallbacks, [])
    assert.equal(node?.envVar, 'SECRET_VALUE')
    assert.equal(resolveProgram(list, 'node').ok, true)
  } finally {
    removeHome(home)
  }
})

test('a broken overlay entry is superseded when a later profile entry fully redefines the name', () => {
  const home = tempHome()
  try {
    const alt = writeExecutable(join(home, 'bin'), 'node-alt')
    writeOverlay(home, { programs: [{ name: 'node', path: 'relative/node' }] })
    const list = buildAllowlist(
      openConfig({
        allowlist: [{ name: 'node', path: alt, delivery: 'env', envVar: 'SECRET_VALUE', args: ['--profile'] }],
      }),
      optionsFor(home, { catalog: standardCatalog() }),
    )
    assert.equal(list.problems.length, 1)
    assert.equal(list.problems[0]?.layer, 'overlay')
    const node = list.entries.find((entry) => entry.name === 'node')
    assert.equal(node?.path, alt)
    assert.deepEqual(node?.args, ['--profile'])
    const verdict = resolveProgram(list, 'node')
    assert.equal(verdict.ok, true)
    if (verdict.ok) assert.equal(verdict.real, alt)
  } finally {
    removeHome(home)
  }
})

test('an invalid new entry named like a catalog alias does not break the alias', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ name: 'python', path: 'relative/python' }] })
    const list = buildAllowlist(openConfig(), optionsFor(home, { catalog: standardCatalog() }))
    assert.equal(list.problems.length, 1)
    assert.equal(list.entries.find((entry) => entry.name === 'python3')?.aliases.includes('python'), true)
    const verdict = resolveProgram(list, 'python')
    assert.equal(verdict.ok, false)
    if (!verdict.ok) {
      assert.match(verdict.reason, /disabled in the allowlist/)
      assert.match(verdict.reason, /python3/)
    }
  } finally {
    removeHome(home)
  }
})

test('new entries need an absolute path and a valid delivery with its required fields', () => {
  assert.match(profileProblem({ name: 'jq', delivery: 'env', envVar: 'SECRET_VALUE' }), /path is required for a new entry/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq' }), /delivery is required for a new entry \(one of env, file, stdin\)/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env' }), /envVar is required for env delivery/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'pipe', envVar: 'X' }), /delivery must be one of env, file, stdin/)
  assert.match(profileProblem({ name: 'jq', path: 'usr/bin/jq', delivery: 'env', envVar: 'X' }), /path must be absolute/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'bad name' }), /envVar must be an environment variable name/)
})

test('args must be a string list and {{secret}} is legal only for file delivery', () => {
  assert.match(
    profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'X', args: 'api user' }),
    /args must be a list of strings/,
  )
  assert.match(
    profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'X', args: ['--token', '{{secret}}'] }),
    /only legal for file delivery \(this entry uses env\)/,
  )
  assert.match(
    profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'stdin', args: ['--token', '{{secret}}'] }),
    /only legal for file delivery \(this entry uses stdin\)/,
  )
  assert.match(
    profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'file', args: ['-i', '{{secret}}', '-o', 'x={{secret}}'] }),
    /args may use \{\{secret\}\} at most once/,
  )
  const fileEntry = buildAllowlist(
    closedConfig([{ name: 'signer', path: REAL_NODE, delivery: 'file', args: ['-i', '{{secret}}'] }], { allowlistFile: '/no/overlay.json' }),
  )
  assert.deepEqual(fileEntry.entries[0]?.args, ['-i', '{{secret}}'])
  assert.equal(fileEntry.problems.length, 0)
})

test('field shapes are validated: docs, enabled, aliases and unknown keys each name their problem', () => {
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'X', docs: 5 }), /docs must be a string/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'X', enabled: 'yes' }), /enabled must be true or false/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'X', enabeled: true }), /unknown key "enabeled"/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'X', aliases: ['bad name'] }), /aliases\[0\] must be a plain program name/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'X', aliases: ['jq'] }), /alias "jq" repeats the entry name/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'X', aliases: ['a', 'a'] }), /aliases must be unique/)
  assert.match(profileProblem({ name: 'not a name', path: '/usr/bin/jq', delivery: 'env', envVar: 'X' }), /name is required and must be a plain program name/)
  assert.match(profileProblem({ name: 'jq', path: '/usr/bin/jq', delivery: 'env', envVar: 'X', aliases: ['bash'] }), /stays forbidden/)
})

test('the profile can add a new program and the merged entry resolves and reports', () => {
  const list = buildAllowlist(
    closedConfig([{ name: 'jq', path: REAL_NODE, delivery: 'env', envVar: 'SECRET_VALUE', docs: 'filter' }], {
      allowlistFile: '/no/overlay.json',
    }),
  )
  assert.equal(list.problems.length, 0)
  assert.deepEqual(list.entries.map((entry) => entry.name), ['jq'])
  assert.equal(list.report[0]?.installed, true)
  assert.equal(list.report[0]?.path, REAL_NODE)
  const verdict = resolveProgram(list, 'jq')
  assert.equal(verdict.ok, true)
  if (verdict.ok) {
    assert.equal(verdict.entry.docs, 'filter')
    assert.equal(verdict.real, REAL_NODE)
  }
})

test('a disabled catalog entry names the overlay path and the minimal enable JSON', () => {
  const home = tempHome()
  try {
    const list = buildAllowlist(openConfig(), optionsFor(home, { catalog: standardCatalog() }))
    for (const requested of ['python3', 'python']) {
      const verdict = resolveProgram(list, requested)
      assert.equal(verdict.ok, false)
      if (!verdict.ok) {
        assert.match(verdict.reason, /disabled in the allowlist/)
        assert.ok(verdict.reason.includes(overlayFileOf(home)), 'names the overlay path')
        assert.match(verdict.reason, /\{"name": "python3", "enabled": true\}/)
      }
    }
  } finally {
    removeHome(home)
  }
})

test('profile config disabling an entry wins over the overlay and says so', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ name: 'git', enabled: true }] })
    const list = buildAllowlist(openConfig({ allowlist: [{ name: 'git', enabled: false }] }), optionsFor(home, { catalog: standardCatalog() }))
    const verdict = resolveProgram(list, 'git')
    assert.equal(verdict.ok, false)
    if (!verdict.ok) {
      assert.match(verdict.reason, /disabled by the profile configuration/)
      assert.match(verdict.reason, /which wins over the overlay/)
      assert.match(verdict.reason, /exec\.allowlist/)
      assert.match(verdict.reason, /\{"name": "git", "enabled": true\}/)
    }
  } finally {
    removeHome(home)
  }
})

test('the overlay can disable a catalog entry and the refusal points back at the overlay', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ name: 'node', enabled: false }] })
    const list = buildAllowlist(openConfig(), optionsFor(home, { catalog: standardCatalog() }))
    const verdict = resolveProgram(list, 'node')
    assert.equal(verdict.ok, false)
    if (!verdict.ok) {
      assert.match(verdict.reason, /disabled in the allowlist/)
      assert.ok(verdict.reason.includes(overlayFileOf(home)))
      assert.match(verdict.reason, /\{"name": "node", "enabled": true\}/)
    }
  } finally {
    removeHome(home)
  }
})

test('an unknown program lists the allowed names, exec.allowlist, the overlay path and the entry shape', () => {
  const home = tempHome()
  try {
    const list = buildAllowlist(
      openConfig({ allowlist: [{ name: 'git', enabled: false }] }),
      optionsFor(home, { catalog: standardCatalog() }),
    )
    const verdict = resolveProgram(list, 'jq')
    assert.equal(verdict.ok, false)
    if (!verdict.ok) {
      assert.match(verdict.reason, /"jq" is not in the allowlist/)
      assert.match(verdict.reason, /allowed: node, n\)/)
      assert.match(verdict.reason, /exec\.allowlist/)
      assert.ok(verdict.reason.includes(overlayFileOf(home)))
      assert.match(verdict.reason, /"path": "\/absolute\/path"/)
      assert.match(verdict.reason, /"delivery": "env"/)
      assert.match(verdict.reason, /"envVar": "SECRET_VALUE"/)
    }
  } finally {
    removeHome(home)
  }
})

test('with the overlay disabled the unknown-program refusal points only at the profile allowlist', () => {
  const home = tempHome()
  try {
    const list = buildAllowlist(openConfig({ allowlistOverlay: false }), optionsFor(home, { catalog: standardCatalog() }))
    const verdict = resolveProgram(list, 'jq')
    assert.equal(verdict.ok, false)
    if (!verdict.ok) {
      assert.match(verdict.reason, /allowlistOverlay: false/)
      assert.match(verdict.reason, /exec\.allowlist/)
      assert.match(verdict.reason, /"delivery": "env"/)
    }
  } finally {
    removeHome(home)
  }
})

test('forbidden binaries stay forbidden even when requested by path or listed in the overlay', () => {
  const home = tempHome()
  try {
    writeOverlay(home, { programs: [{ name: 'curl', path: '/usr/bin/curl', delivery: 'env', envVar: 'X' }] })
    const list = buildAllowlist(openConfig(), optionsFor(home, { catalog: standardCatalog() }))
    for (const requested of ['curl', '/usr/bin/curl', 'bash', 'wget', 'npm']) {
      const verdict = resolveProgram(list, requested)
      assert.equal(verdict.ok, false, `${requested} is refused`)
      if (!verdict.ok) {
        assert.match(verdict.reason, /stays forbidden even if it is listed in the overlay/)
        assert.match(verdict.reason, /never allowed/)
      }
    }
  } finally {
    removeHome(home)
  }
})

test('a broken overlay is appended to an unknown-program and a disabled-entry refusal', () => {
  const home = tempHome()
  try {
    writeOverlay(home, '{ broken')
    const list = buildAllowlist(openConfig(), optionsFor(home, { catalog: standardCatalog() }))
    const unknown = resolveProgram(list, 'jq')
    assert.equal(unknown.ok, false)
    if (!unknown.ok) {
      assert.match(unknown.reason, /not in the allowlist/)
      assert.match(unknown.reason, /not valid JSON/)
    }
    const disabled = resolveProgram(list, 'python3')
    assert.equal(disabled.ok, false)
    if (!disabled.ok) {
      assert.match(disabled.reason, /disabled in the allowlist/)
      assert.match(disabled.reason, /not valid JSON/)
    }
  } finally {
    removeHome(home)
  }
})

test('a colliding alias is ignored with a problem while both entries stay usable by name', () => {
  const home = tempHome()
  try {
    const catalog = [
      catalogEntry('alpha', REAL_NODE, { aliases: ['x'] }),
      catalogEntry('beta', REAL_NODE, { aliases: ['x'] }),
    ]
    const list = buildAllowlist(openConfig({ allowlistOverlay: false }), optionsFor(home, { catalog }))
    assert.deepEqual(list.entries.find((entry) => entry.name === 'alpha')?.aliases, ['x'])
    assert.deepEqual(list.entries.find((entry) => entry.name === 'beta')?.aliases, [])
    assert.equal(list.problems.length, 1)
    assert.match(list.problems[0]?.message ?? '', /alias "x" is already used by "alpha" and was ignored/)
    assert.equal(resolveProgram(list, 'alpha').ok, true)
    assert.equal(resolveProgram(list, 'beta').ok, true)
    const alias = resolveProgram(list, 'x')
    assert.equal(alias.ok, true)
    if (alias.ok) assert.equal(alias.entry.name, 'alpha')
  } finally {
    removeHome(home)
  }
})
