/**
 * File arguments and the output file: the map, the substitution, the target
 * checks and the write itself, all without a vault and without a child.
 */

import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  FILE_MODE,
  MAX_CONTENT_BYTES,
  MAX_MAP_BYTES,
  assertOutFileTarget,
  coerceFiles,
  inspectFiles,
  substituteFiles,
  writeOutFile,
} from '../lib/files.js'

/** One temp root per test, removed afterwards. */
function root() {
  return mkdtempSync(join(tmpdir(), 'vault-files-'))
}

/** A file with the given content under `dir`. */
function file(dir, name, content) {
  const path = join(dir, name)
  writeFileSync(path, content)
  return path
}

test('no files is an empty map, not an error', () => {
  for (const value of [undefined, null, '', '   ', {}]) {
    const coerced = coerceFiles(value)
    assert.equal(coerced.ok, true)
    assert.equal(coerced.entries.size, 0)
  }
})

test('a map of absolute paths becomes entries in path mode', () => {
  const coerced = coerceFiles({ body: '/tmp/body.md', notes: '/tmp/notes.md' })
  assert.equal(coerced.ok, true)
  assert.equal(coerced.entries.size, 2)
  assert.deepEqual(coerced.entries.get('body'), { name: 'body', path: '/tmp/body.md', mode: FILE_MODE.path })
})

test('an entry may name its mode, and only path or content', () => {
  const ok = coerceFiles({ sql: { path: '/tmp/q.sql', mode: 'content' } })
  assert.equal(ok.ok, true)
  assert.equal(ok.entries.get('sql').mode, 'content')
  const bad = coerceFiles({ sql: { path: '/tmp/q.sql', mode: 'inline' } })
  assert.equal(bad.ok, false)
  assert.match(bad.reason, /must be "path" or "content"/)
})

test('an unknown field in an entry is refused', () => {
  const coerced = coerceFiles({ body: { path: '/tmp/b.md', mdoe: 'content' } })
  assert.equal(coerced.ok, false)
  assert.match(coerced.reason, /unknown field "mdoe"/)
})

test('a relative file path is refused', () => {
  const coerced = coerceFiles({ body: 'body.md' })
  assert.equal(coerced.ok, false)
  assert.match(coerced.reason, /not an absolute path/)
})

test('a name outside the placeholder grammar is refused', () => {
  const coerced = coerceFiles({ 'body file': '/tmp/b.md' })
  assert.equal(coerced.ok, false)
  assert.match(coerced.reason, /invalid name/)
})

test('a list is refused: files is a map', () => {
  const coerced = coerceFiles(['/tmp/b.md'])
  assert.equal(coerced.ok, false)
  assert.match(coerced.reason, /must be a map/)
})

test('the map may arrive serialized as JSON', () => {
  const coerced = coerceFiles('{"body":"/tmp/b.md"}')
  assert.equal(coerced.ok, true)
  assert.equal(coerced.entries.get('body').path, '/tmp/b.md')
  const broken = coerceFiles('{not json')
  assert.equal(broken.ok, false)
  assert.match(broken.reason, /not valid JSON/)
  const list = coerceFiles('["/tmp/b.md"]')
  assert.equal(list.ok, false)
  assert.match(list.reason, /must be a map/)
})

test('the map may live in a JSON file, and the source comes back', () => {
  const dir = root()
  try {
    const mapPath = file(dir, 'files.json', JSON.stringify({ body: join(dir, 'b.md'), sql: { path: join(dir, 'q.sql'), mode: 'content' } }))
    const coerced = coerceFiles(mapPath)
    assert.equal(coerced.ok, true)
    assert.equal(coerced.source, mapPath)
    assert.equal(coerced.entries.get('body').mode, 'path')
    assert.equal(coerced.entries.get('sql').mode, 'content')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a missing, unreadable or malformed map file is named', () => {
  const dir = root()
  try {
    const missing = coerceFiles(join(dir, 'absent.json'))
    assert.equal(missing.ok, false)
    assert.match(missing.reason, /does not exist/)

    const invalid = coerceFiles(file(dir, 'invalid.json', '{oops'))
    assert.equal(invalid.ok, false)
    assert.match(invalid.reason, /not valid JSON/)

    const list = coerceFiles(file(dir, 'list.json', '["/tmp/b"]'))
    assert.equal(list.ok, false)
    assert.match(list.reason, /must be a map/)

    const relative = coerceFiles('files.json')
    assert.equal(relative.ok, false)
    assert.match(relative.reason, /not an absolute path/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a map file over the ceiling is refused', () => {
  const dir = root()
  try {
    const big = join(dir, 'big.json')
    writeFileSync(big, Buffer.alloc(MAX_MAP_BYTES + 1, 0x20))
    const coerced = coerceFiles(big)
    assert.equal(coerced.ok, false)
    assert.match(coerced.reason, /over the .* byte ceiling/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a map file that is not UTF-8 is refused', () => {
  const dir = root()
  try {
    const path = join(dir, 'binary.json')
    writeFileSync(path, Buffer.from([0x7b, 0xff, 0xfe, 0x7d]))
    const coerced = coerceFiles(path)
    assert.equal(coerced.ok, false)
    assert.match(coerced.reason, /not text this tool can parse/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('every declared file is inspected before a call', () => {
  const dir = root()
  try {
    const contentPath = file(dir, 'body.md', 'hello\n')
    const inspected = inspectFiles(coerceFiles({ body: contentPath }).entries)
    assert.equal(inspected.ok, true)
    const entry = inspected.files.get('body')
    assert.equal(entry.bytes, 6)
    assert.equal(entry.content, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('content mode loads the content, and a NUL byte or bad UTF-8 is refused', () => {
  const dir = root()
  try {
    const good = file(dir, 'q.sql', 'select 1;\n')
    const loaded = inspectFiles(coerceFiles({ q: { path: good, mode: 'content' } }).entries)
    assert.equal(loaded.ok, true)
    assert.equal(loaded.files.get('q').content, 'select 1;\n')

    const nul = file(dir, 'nul.txt', Buffer.from('a\u0000b'))
    const refused = inspectFiles(coerceFiles({ q: { path: nul, mode: 'content' } }).entries)
    assert.equal(refused.ok, false)
    assert.match(refused.reason, /NUL byte/)

    const binary = file(dir, 'binary.txt', Buffer.from([0xff, 0xfe, 0x41]))
    const bad = inspectFiles(coerceFiles({ q: { path: binary, mode: 'content' } }).entries)
    assert.equal(bad.ok, false)
    assert.match(bad.reason, /not valid UTF-8/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a content file over the ceiling is refused and says what to do', () => {
  const dir = root()
  try {
    const big = join(dir, 'big.txt')
    writeFileSync(big, Buffer.alloc(MAX_CONTENT_BYTES + 1, 0x61))
    const refused = inspectFiles(coerceFiles({ q: { path: big, mode: 'content' } }).entries)
    assert.equal(refused.ok, false)
    assert.match(refused.reason, /use mode "path"/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a missing file and a directory are refused by name', () => {
  const dir = root()
  try {
    const missing = inspectFiles(coerceFiles({ body: join(dir, 'absent.md') }).entries)
    assert.equal(missing.ok, false)
    assert.match(missing.reason, /"body" does not exist/)

    const asDirectory = inspectFiles(coerceFiles({ body: dir }).entries)
    assert.equal(asDirectory.ok, false)
    assert.match(asDirectory.reason, /not a regular file/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('path mode substitutes the absolute path, alone or embedded', () => {
  const dir = root()
  try {
    const body = file(dir, 'body.md', 'text')
    const inspected = inspectFiles(coerceFiles({ body }).entries)
    const substituted = substituteFiles(['issue', 'comment', '2', '--body-file', '{{file:body}}', '--flag={{file:body}}'], inspected.files)
    assert.equal(substituted.ok, true)
    assert.deepEqual(substituted.argv, ['issue', 'comment', '2', '--body-file', body, `--flag=${body}`])
    assert.equal(substituted.inline, '')
    assert.deepEqual(substituted.report, [{ name: 'body', mode: 'path', path: body, bytes: 4 }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('content mode substitutes the content as one argument', () => {
  const dir = root()
  try {
    const query = file(dir, 'q.sql', 'select 1;\nselect 2;\n')
    const inspected = inspectFiles(coerceFiles({ q: { path: query, mode: 'content' } }).entries)
    const substituted = substituteFiles(['-c', '{{file:q}}'], inspected.files)
    assert.equal(substituted.ok, true)
    assert.deepEqual(substituted.argv, ['-c', 'select 1;\nselect 2;\n'])
    assert.equal(substituted.inline, 'select 1;\nselect 2;\n')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a placeholder with no declaration, and a declaration with no use, are both refused', () => {
  const files = coerceFiles({ body: '/tmp/b.md' }).entries
  const unknown = substituteFiles(['--body-file', '{{file:nope}}'], files)
  assert.equal(unknown.ok, false)
  assert.match(unknown.reason, /does not declare "nope"/)

  const unused = substituteFiles(['--other'], files)
  assert.equal(unused.ok, false)
  assert.match(unused.reason, /no argv element uses \{\{file:body\}\}/)
})

test('an argv element that grows over the argument ceiling is refused', () => {
  const dir = root()
  try {
    const body = file(dir, 'body.txt', 'x'.repeat(MAX_CONTENT_BYTES))
    const inspected = inspectFiles(coerceFiles({ body: { path: body, mode: 'content' } }).entries)
    const substituted = substituteFiles([`${'p'.repeat(40_000)}{{file:body}}`], inspected.files)
    assert.equal(substituted.ok, false)
    assert.match(substituted.reason, /byte ceiling of a single argument/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an outFile target must be absolute, and its directory must exist', () => {
  const dir = root()
  try {
    const ok = assertOutFileTarget(join(dir, 'out.txt'))
    assert.equal(ok.ok, true)

    const relative = assertOutFileTarget('out.txt')
    assert.equal(relative.ok, false)
    assert.match(relative.reason, /absolute path/)

    const noParent = assertOutFileTarget(join(dir, 'absent', 'out.txt'))
    assert.equal(noParent.ok, false)
    assert.match(noParent.reason, /directory for outFile does not exist/)

    const asDirectory = assertOutFileTarget(dir)
    assert.equal(asDirectory.ok, false)
    assert.match(asDirectory.reason, /is a directory/)

    const target = file(dir, 'existing.txt', 'old')
    symlinkSync(target, join(dir, 'link.txt'))
    const asSymlink = assertOutFileTarget(join(dir, 'link.txt'))
    assert.equal(asSymlink.ok, false)
    assert.match(asSymlink.reason, /may not be a symlink/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the output file is created 0600, replaced, and hashed', () => {
  const dir = root()
  try {
    const path = join(dir, 'out.txt')
    const written = writeOutFile(path, 'hello\n')
    assert.equal(written.ok, true)
    assert.equal(written.bytes, 6)
    assert.match(written.sha256, /^[0-9a-f]{64}$/)
    assert.equal(statSync(path).mode & 0o777, 0o600)

    // A file that already existed with a loose mode loses it on the rewrite.
    const loose = file(dir, 'loose.txt', 'x')
    chmodSync(loose, 0o644)
    const rewritten = writeOutFile(loose, 'replaced')
    assert.equal(rewritten.ok, true)
    assert.equal(statSync(loose).mode & 0o777, 0o600)
    assert.equal(existsSync(loose), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the write never follows a symlink and never invents a directory', () => {
  const dir = root()
  try {
    const target = file(dir, 'target.txt', 'keep')
    const link = join(dir, 'link.txt')
    symlinkSync(target, link)
    const refused = writeOutFile(link, 'overwrite')
    assert.equal(refused.ok, false)
    assert.match(refused.reason, /ELOOP|symlink/i)
    assert.equal(statSync(target).size, 4)
    assert.equal(lstatSync(link).isSymbolicLink(), true)

    const noParent = writeOutFile(join(dir, 'absent', 'out.txt'), 'x')
    assert.equal(noParent.ok, false)
    assert.match(noParent.reason, /ENOENT/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the map file may describe a directory that exists', () => {
  const dir = root()
  try {
    mkdirSync(join(dir, 'nested'))
    const path = file(dir, 'files.json', JSON.stringify({ body: join(dir, 'nested', 'b.md') }))
    const coerced = coerceFiles(path)
    assert.equal(coerced.ok, true)
    assert.equal(coerced.source, path)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
