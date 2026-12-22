/**
 * Provider tests: the registry is strict, and a rejected entry fails the whole
 * turn. Every field it validates gets checked here with the real values.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parse as parseYaml } from 'yaml'
import { PROVIDER_NAME, createSkillProvider, parseFrontmatter, pathOf, readSkillFile } from '../dist/provider.js'

const SKILL = new URL('../skill/SKILL.md', import.meta.url)

test('the bundled skill file has a valid frontmatter', () => {
  const skill = readSkillFile(pathOf(SKILL))
  assert.ok(skill, 'the shipped skill must parse')
  assert.equal(skill.name, 'vault-secrets')
  assert.ok(skill.description.length > 40)
  assert.ok(skill.content.length > 1000)
})

test('the bundled skill frontmatter is valid YAML', () => {
  const raw = readFileSync(SKILL, 'utf8')
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  assert.ok(match, 'the file starts with a frontmatter block')
  const parsed: unknown = parseYaml(match[1] ?? '')
  assert.ok(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed))
  const frontmatter = parsed as Record<string, unknown>
  assert.equal(frontmatter.name, 'vault-secrets')
  assert.equal(typeof frontmatter.description, 'string')
  assert.equal(typeof frontmatter.whenToUse, 'string')
})

test('the provider returns a string path, not a URL object', async () => {
  const provider = createSkillProvider({ file: SKILL })
  const [entry] = await provider.list()
  assert.ok(entry !== undefined)
  assert.equal(typeof entry.path, 'string')
  assert.ok((entry.path ?? '').endsWith('/skill/SKILL.md'))
})

test('every field the registry validates has the right type', async () => {
  const provider = createSkillProvider({ file: SKILL })
  const [entry] = await provider.list()
  const detail = await provider.get()
  assert.ok(entry !== undefined)
  assert.ok(detail !== undefined)
  for (const record of [entry, detail]) {
    assert.equal(typeof record.name, 'string')
    assert.equal(typeof record.description, 'string')
    assert.equal(typeof record.source, 'string')
    assert.equal(record.provider, PROVIDER_NAME)
    assert.equal(record.provider, provider.name)
    assert.equal(typeof record.rank, 'number')
    assert.ok(Number.isFinite(record.rank))
    assert.equal(typeof record.path, 'string')
    assert.equal(record.invocation.modelInvocable, true)
    assert.equal(record.invocation.userInvocable, true)
    if (record.whenToUse !== undefined) assert.equal(typeof record.whenToUse, 'string')
  }
  assert.equal(typeof detail.content, 'string')
  assert.equal(entry.content, undefined)
})

test('a path passed as a string works the same as a URL', async () => {
  const provider = createSkillProvider({ file: pathOf(SKILL) })
  const [entry] = await provider.list()
  assert.ok(entry !== undefined)
  assert.equal(typeof entry.path, 'string')
  assert.equal(entry.name, 'vault-secrets')
})

test('a missing file publishes nothing instead of failing the turn', async () => {
  const provider = createSkillProvider({ file: new URL('../skill/nope.md', import.meta.url), logger: { warn() {} } })
  assert.deepEqual(await provider.list(), [])
  assert.equal(await provider.get(), undefined)
})

test('an invalid frontmatter publishes nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skill-'))
  try {
    const file = join(dir, 'SKILL.md')
    writeFileSync(file, '---\nname: Not A Slug\ndescription: x\n---\nbody\n')
    const provider = createSkillProvider({ file, logger: { warn() {} } })
    assert.deepEqual(await provider.list(), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('parseFrontmatter keeps a quote-free body', () => {
  const { data, body } = parseFrontmatter('---\nname: x-y\ndescription: "quoted"\n---\n# Title\n')
  assert.equal(data.name, 'x-y')
  assert.equal(data.description, 'quoted')
  assert.equal(body, '# Title')
})

test('parseFrontmatter returns a trimmed body for text without valid frontmatter', () => {
  const plain = parseFrontmatter('  just text\n')
  assert.deepEqual(plain.data, {})
  assert.equal(plain.body, 'just text')
  const unterminated = parseFrontmatter('---\nname: x\n')
  assert.deepEqual(unterminated.data, {})
  assert.equal(unterminated.body, '---\nname: x')
})

test('whenToUse is optional and copied when present', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skill-'))
  try {
    const file = join(dir, 'SKILL.md')
    writeFileSync(file, '---\nname: x-y\ndescription: "does a thing"\nwhenToUse: "when needed"\n---\nbody text\n')
    const provider = createSkillProvider({ file })
    const [entry] = await provider.list()
    const detail = await provider.get()
    assert.ok(entry !== undefined)
    assert.ok(detail !== undefined)
    assert.equal(entry.whenToUse, 'when needed')
    assert.equal(detail.whenToUse, 'when needed')
    assert.equal(detail.content, 'body text')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
