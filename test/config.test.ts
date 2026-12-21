/**
 * Settings tests: defaults from config.json, the new catalog/overlay settings,
 * closed sets and the presence-preserving allowlist entry schema.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { Config, normalizeConfig } from '../dist/config.js'
import { tunables } from '../dist/config-loader.js'

/** Result shape read off the Standard Schema validation of `Config`. */
interface SchemaResult {
  readonly value?: Record<string, unknown>
  readonly issues?: readonly { readonly message?: string }[]
}

/** Validate one raw settings object against the exported `Config` schema. */
function validate(raw: unknown): SchemaResult {
  // Schemastery's Standard Schema result is synchronous; the cast only narrows
  // the library's union with a Promise branch.
  return Config['~standard'].validate(raw) as unknown as SchemaResult
}

test('normalizeConfig applies every default, taking limits from config.json', () => {
  const normalized = normalizeConfig({})
  assert.equal(normalized.accessMode, 'auto')
  assert.equal(normalized.sandboxMode, 'danger-full-access')
  assert.equal(normalized.allowReads, true)
  assert.equal(normalized.maxOutputBytes, tunables.limits.maxOutputBytes)
  assert.equal(normalized.maxFileBytes, tunables.limits.maxFileBytes)
  assert.equal(normalized.catalog, true)
  assert.equal(normalized.allowlistOverlay, true)
  assert.equal(normalized.allowlistFile, '')
  assert.deepEqual(normalized.allowlist, [])
  assert.equal(normalized.revealGate, true)
  assert.equal(normalized.revealAction, 'deny')
  assert.deepEqual(normalized.rotation, {
    enabled: true,
    defaultMaxAgeDays: 180,
    maxAgeField: 'rotation_days',
    dueField: 'rotation_due',
  })
  assert.equal(normalized.skill, true)
  assert.equal(Object.isFrozen(normalized), true)
  assert.equal(Object.isFrozen(normalized.rotation), true)
  assert.equal(Object.isFrozen(normalized.allowlist), true)
})

test('the Config schema declares the defaults and the new allowlist settings', () => {
  const result = validate({})
  assert.equal(result.issues, undefined)
  const value = result.value
  assert.ok(value !== undefined)
  assert.equal(value.catalog, true)
  assert.equal(value.allowlistOverlay, true)
  assert.equal(value.allowlistFile, '')
  assert.deepEqual(value.allowlist, [])
  assert.equal(value.maxOutputBytes, tunables.limits.maxOutputBytes)
  assert.equal(value.maxFileBytes, tunables.limits.maxFileBytes)
  assert.equal(value.accessMode, 'auto')
  assert.equal(value.sandboxMode, 'danger-full-access')
  assert.equal(value.rotation, true)
  assert.equal(value.skill, true)
})

test('catalog, allowlistOverlay and allowlistFile are honoured by schema and normalizer', () => {
  const raw = { catalog: false, allowlistOverlay: false, allowlistFile: '/tmp/allowlist.json' }
  const value = validate(raw).value
  assert.equal(value?.catalog, false)
  assert.equal(value?.allowlistOverlay, false)
  assert.equal(value?.allowlistFile, '/tmp/allowlist.json')
  const normalized = normalizeConfig(value)
  assert.equal(normalized.catalog, false)
  assert.equal(normalized.allowlistOverlay, false)
  assert.equal(normalized.allowlistFile, '/tmp/allowlist.json')
})

test('allowlist entries keep exactly the fields written: no injected delivery, args, fallbacks or aliases', () => {
  const entries = [
    { name: 'ssh', enabled: false },
    { name: 'jq', path: '/usr/bin/jq', delivery: 'file', args: ['-i', '{{secret}}'] },
    { name: 'python3', enabled: 'true' },
  ]
  const value = validate({ allowlist: entries }).value
  assert.deepEqual(value?.allowlist, entries)
  const normalized = normalizeConfig({ allowlist: entries })
  assert.deepEqual(normalized.allowlist, entries)
})

test('the schema refuses values of the wrong type inside an allowlist entry or a setting', () => {
  assert.ok((validate({ allowlist: [{ name: 'jq', enabled: 1 }] }).issues ?? []).length > 0)
  assert.ok((validate({ catalog: 'no' }).issues ?? []).length > 0)
  assert.ok((validate({ allowlistOverlay: 1 }).issues ?? []).length > 0)
  assert.ok((validate({ allowlistFile: 5 }).issues ?? []).length > 0)
})

test('closed sets fall back to a legal choice instead of failing the plugin', () => {
  const normalized = normalizeConfig({ accessMode: 'bogus', sandboxMode: 'wide', revealAction: 'always' })
  assert.equal(normalized.accessMode, 'auto')
  assert.equal(normalized.sandboxMode, 'danger-full-access')
  assert.equal(normalized.revealAction, 'deny')
  const valid = normalizeConfig({ accessMode: ' readonly ', sandboxMode: 'read-only', revealAction: 'warn' })
  assert.equal(valid.accessMode, 'readonly')
  assert.equal(valid.sandboxMode, 'read-only')
  assert.equal(valid.revealAction, 'warn')
})

test('byte ceilings take a positive number or the config.json default', () => {
  const fallback = normalizeConfig({ maxOutputBytes: 0, maxFileBytes: -5 })
  assert.equal(fallback.maxOutputBytes, tunables.limits.maxOutputBytes)
  assert.equal(fallback.maxFileBytes, tunables.limits.maxFileBytes)
  const numeric = normalizeConfig({ maxOutputBytes: 100, maxFileBytes: '200' })
  assert.equal(numeric.maxOutputBytes, 100)
  assert.equal(numeric.maxFileBytes, 200)
  const bad = normalizeConfig({ maxOutputBytes: 'big', maxFileBytes: Number.NaN })
  assert.equal(bad.maxOutputBytes, tunables.limits.maxOutputBytes)
  assert.equal(bad.maxFileBytes, tunables.limits.maxFileBytes)
})

test('booleans default on and only a literal false turns them off', () => {
  const off = normalizeConfig({
    allowReads: false,
    catalog: false,
    allowlistOverlay: false,
    revealGate: false,
    rotation: false,
    skill: false,
  })
  assert.equal(off.allowReads, false)
  assert.equal(off.catalog, false)
  assert.equal(off.allowlistOverlay, false)
  assert.equal(off.revealGate, false)
  assert.equal(off.rotation.enabled, false)
  assert.equal(off.skill, false)
  const text = normalizeConfig({ allowReads: 'false', catalog: 'false', skill: 0 })
  assert.equal(text.allowReads, true)
  assert.equal(text.catalog, true)
  assert.equal(text.skill, true)
})

test('rotation fields accept overrides and fall back on an unusable age', () => {
  const custom = normalizeConfig({ rotationMaxAgeDays: 30, rotationAgeField: 'rot_days', rotationDueField: 'rot_due' })
  assert.equal(custom.rotation.defaultMaxAgeDays, 30)
  assert.equal(custom.rotation.maxAgeField, 'rot_days')
  assert.equal(custom.rotation.dueField, 'rot_due')
  assert.equal(normalizeConfig({ rotationMaxAgeDays: 'soon' }).rotation.defaultMaxAgeDays, 180)
})

test('allowlistFile is trimmed and allowlist passes raw entries through for per-entry problems', () => {
  assert.equal(normalizeConfig({ allowlistFile: ' /tmp/a.json ' }).allowlistFile, '/tmp/a.json')
  assert.equal(normalizeConfig({ allowlistFile: 5 }).allowlistFile, '5')
  assert.equal(normalizeConfig({ allowlistFile: undefined }).allowlistFile, '')
  const raw = normalizeConfig({ allowlist: [{ name: 'ssh', enabled: false }, 'bad', 7] })
  assert.equal(raw.allowlist.length, 3)
  assert.deepEqual(raw.allowlist[0], { name: 'ssh', enabled: false })
  assert.equal(normalizeConfig({ allowlist: 'nope' }).allowlist.length, 0)
})

test('settings read through getters of a guarded host object answer like plain values', () => {
  const guarded = {
    get accessMode() {
      return 'readonly'
    },
    get catalog() {
      return false
    },
    get allowlistOverlay() {
      return false
    },
    allowlist: [{ name: 'node', path: '/usr/local/bin/node', delivery: 'env', envVar: 'SECRET_VALUE' }],
  }
  const normalized = normalizeConfig(guarded)
  assert.equal(normalized.accessMode, 'readonly')
  assert.equal(normalized.catalog, false)
  assert.equal(normalized.allowlistOverlay, false)
  assert.equal(normalized.allowlist.length, 1)
  assert.equal(normalizeConfig(null).accessMode, 'auto')
  assert.equal(normalizeConfig('text').sandboxMode, 'danger-full-access')
})
