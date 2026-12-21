/**
 * File arguments and the output file: the map, the substitution, the target
 * checks and the write itself, all without a vault and without a child.
 */

import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { tunables } from '../dist/config-loader.js'
import {
  FILE_MODE,
  MAX_CONTENT_BYTES,
  MAX_MAP_BYTES,
  assertOutFileTarget,
  coerceFiles,
  inspectFiles,
  substituteFiles,
  writeOutFile,
} from '../dist/files.js'

/**
 * Narrow a result union to its success branch, failing the test on a refusal.
 *
 * `assert.equal(result.ok, true)` narrows only the property, not the union, so
 * every test that reads the success payload goes through this guard.
 *
 * @param result - result carrying an `ok` discriminant
 * @returns the success branch with its payload typed
 */
function expectOk<T extends { readonly ok: boolean }>(result: T): Extract<T, { readonly ok: true }> {
  if (result.ok !== true) assert.fail(`expected ok, got refusal: ${String(Reflect.get(result, 'reason'))}`)
  return result as Extract<T, { readonly ok: true }>
}

/**
 * Narrow a result union to its refusal branch and return its reason.
 *
 * @param result - result carrying an `ok` discriminant
 * @returns the refusal reason
 */
function expectRefusal<T extends { readonly ok: boolean }>(result: T): string {
  if (result.ok !== false) assert.fail('expected a refusal, got ok')
  return String(Reflect.get(result, 'reason') ?? '')
}

/** Read one map entry in a test, failing clearly when it is absent. */
function entryOf<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  const value = map.get(key)
  if (value === undefined) assert.fail(`test: no map entry for ${String(key)}`)
  return value
}

/** One temp root per test, removed afterwards. */
function root(): string {
  return mkdtempSync(join(tmpdir(), 'vault-files-'))
}

/** A file with the given content under `dir`. */
function file(dir: string, name: string, content: string | Buffer): string {
  const path = join(dir, name)
  writeFileSync(path, content)
  return path
}

test('no files is an empty map, not an error', () => {
  for (const value of [undefined, null, '', '   ', {}]) {
    const coerced = expectOk(coerceFiles(value))
    assert.equal(coerced.entries.size, 0)
  }
})

test('a map of absolute paths becomes entries in path mode', () => {
  const coerced = expectOk(coerceFiles({ body: '/tmp/body.md', notes: '/tmp/notes.md' }))
  assert.equal(coerced.entries.size, 2)
  assert.deepEqual(coerced.entries.get('body'), { name: 'body', path: '/tmp/body.md', mode: FILE_MODE.path })
})

test('an entry may name its mode, and only path or content', () => {
  const ok = expectOk(coerceFiles({ sql: { path: '/tmp/q.sql', mode: 'content' } }))
  assert.equal(entryOf(ok.entries, 'sql').mode, 'content')
  const bad = expectRefusal(coerceFiles({ sql: { path: '/tmp/q.sql', mode: 'inline' } }))
  assert.match(bad, /must be "path" or "content"/)
})

test('an unknown field in an entry is refused', () => {
  const reason = expectRefusal(coerceFiles({ body: { path: '/tmp/b.md', mdoe: 'content' } }))
  assert.match(reason, /unknown field "mdoe"/)
})

test('a relative file path is refused', () => {
  const reason = expectRefusal(coerceFiles({ body: 'body.md' }))
  assert.match(reason, /not an absolute path/)
})

test('a name outside the placeholder grammar is refused', () => {
  const reason = expectRefusal(coerceFiles({ 'body file': '/tmp/b.md' }))
  assert.match(reason, /invalid name/)
})

test('a list is refused: files is a map', () => {
  const reason = expectRefusal(coerceFiles(['/tmp/b.md']))
  assert.match(reason, /must be a map/)
})

test('the map may arrive serialized as JSON', () => {
  const coerced = expectOk(coerceFiles('{"body":"/tmp/b.md"}'))
  assert.equal(entryOf(coerced.entries, 'body').path, '/tmp/b.md')
  const broken = expectRefusal(coerceFiles('{not json'))
  assert.match(broken, /not valid JSON/)
  const list = expectRefusal(coerceFiles('["/tmp/b.md"]'))
  assert.match(list, /must be a map/)
})

test('the map may live in a JSON file, and the source comes back', () => {
  const dir = root()
  try {
    const mapPath = file(
      dir,
      'files.json',
      JSON.stringify({ body: join(dir, 'b.md'), sql: { path: join(dir, 'q.sql'), mode: 'content' } }),
    )
    const coerced = expectOk(coerceFiles(mapPath))
    assert.equal(coerced.source, mapPath)
    assert.equal(entryOf(coerced.entries, 'body').mode, 'path')
    assert.equal(entryOf(coerced.entries, 'sql').mode, 'content')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a missing, unreadable or malformed map file is named', () => {
  const dir = root()
  try {
    const missing = expectRefusal(coerceFiles(join(dir, 'absent.json')))
    assert.match(missing, /does not exist/)

    const invalid = expectRefusal(coerceFiles(file(dir, 'invalid.json', '{oops')))
    assert.match(invalid, /not valid JSON/)

    const list = expectRefusal(coerceFiles(file(dir, 'list.json', '["/tmp/b"]')))
    assert.match(list, /must be a map/)

    const relative = expectRefusal(coerceFiles('files.json'))
    assert.match(relative, /not an absolute path/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a map file over the ceiling is refused', () => {
  const dir = root()
  try {
    const big = join(dir, 'big.json')
    writeFileSync(big, Buffer.alloc(MAX_MAP_BYTES + 1, 0x20))
    const reason = expectRefusal(coerceFiles(big))
    assert.match(reason, /over the .* byte ceiling/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a map file that is not UTF-8 is refused', () => {
  const dir = root()
  try {
    const path = join(dir, 'binary.json')
    writeFileSync(path, Buffer.from([0x7b, 0xff, 0xfe, 0x7d]))
    const reason = expectRefusal(coerceFiles(path))
    assert.match(reason, /not text this tool can parse/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('every declared file is inspected before a call', () => {
  const dir = root()
  try {
    const contentPath = file(dir, 'body.md', 'hello\n')
    const inspected = expectOk(inspectFiles(expectOk(coerceFiles({ body: contentPath })).entries))
    const entry = entryOf(inspected.files, 'body')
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
    const loaded = expectOk(inspectFiles(expectOk(coerceFiles({ q: { path: good, mode: 'content' } })).entries))
    assert.equal(entryOf(loaded.files, 'q').content, 'select 1;\n')

    const nul = file(dir, 'nul.txt', Buffer.from('a\u0000b'))
    const refused = expectRefusal(
      inspectFiles(expectOk(coerceFiles({ q: { path: nul, mode: 'content' } })).entries),
    )
    assert.match(refused, /NUL byte/)

    const binary = file(dir, 'binary.txt', Buffer.from([0xff, 0xfe, 0x41]))
    const bad = expectRefusal(
      inspectFiles(expectOk(coerceFiles({ q: { path: binary, mode: 'content' } })).entries),
    )
    assert.match(bad, /not valid UTF-8/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a content file over the ceiling is refused and says what to do', () => {
  const dir = root()
  try {
    const big = join(dir, 'big.txt')
    writeFileSync(big, Buffer.alloc(MAX_CONTENT_BYTES + 1, 0x61))
    const refused = expectRefusal(
      inspectFiles(expectOk(coerceFiles({ q: { path: big, mode: 'content' } })).entries),
    )
    assert.match(refused, /use mode "path"/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a missing file and a directory are refused by name', () => {
  const dir = root()
  try {
    const missing = expectRefusal(
      inspectFiles(expectOk(coerceFiles({ body: join(dir, 'absent.md') })).entries),
    )
    assert.match(missing, /"body" does not exist/)

    const asDirectory = expectRefusal(inspectFiles(expectOk(coerceFiles({ body: dir })).entries))
    assert.match(asDirectory, /not a regular file/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('path mode substitutes the absolute path, alone or embedded', () => {
  const dir = root()
  try {
    const body = file(dir, 'body.md', 'text')
    const inspected = expectOk(inspectFiles(expectOk(coerceFiles({ body })).entries))
    const substituted = expectOk(
      substituteFiles(['issue', 'comment', '2', '--body-file', '{{file:body}}', '--flag={{file:body}}'], inspected.files),
    )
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
    const inspected = expectOk(inspectFiles(expectOk(coerceFiles({ q: { path: query, mode: 'content' } })).entries))
    const substituted = expectOk(substituteFiles(['-c', '{{file:q}}'], inspected.files))
    assert.deepEqual(substituted.argv, ['-c', 'select 1;\nselect 2;\n'])
    assert.equal(substituted.inline, 'select 1;\nselect 2;\n')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a placeholder with no declaration, and a declaration with no use, are both refused', () => {
  const files = expectOk(coerceFiles({ body: '/tmp/b.md' })).entries
  const unknown = expectRefusal(substituteFiles(['--body-file', '{{file:nope}}'], files))
  assert.match(unknown, /does not declare "nope"/)

  const unused = expectRefusal(substituteFiles(['--other'], files))
  assert.match(unused, /no argv element uses \{\{file:body\}\}/)
})

test('an argv element that grows over the argument ceiling is refused', () => {
  const dir = root()
  try {
    const body = file(dir, 'body.txt', 'x'.repeat(MAX_CONTENT_BYTES))
    const inspected = expectOk(inspectFiles(expectOk(coerceFiles({ body: { path: body, mode: 'content' } })).entries))
    const substituted = expectRefusal(substituteFiles([`${'p'.repeat(40_000)}{{file:body}}`], inspected.files))
    assert.match(substituted, /byte ceiling of a single argument/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an outFile target must be absolute, and its directory must exist', () => {
  const dir = root()
  try {
    const ok = expectOk(assertOutFileTarget(join(dir, 'out.txt')))
    assert.equal(ok.path, join(dir, 'out.txt'))

    const relative = expectRefusal(assertOutFileTarget('out.txt'))
    assert.match(relative, /absolute path/)

    const noParent = expectRefusal(assertOutFileTarget(join(dir, 'absent', 'out.txt')))
    assert.match(noParent, /directory for outFile does not exist/)

    const asDirectory = expectRefusal(assertOutFileTarget(dir))
    assert.match(asDirectory, /is a directory/)

    const target = file(dir, 'existing.txt', 'old')
    symlinkSync(target, join(dir, 'link.txt'))
    const asSymlink = expectRefusal(assertOutFileTarget(join(dir, 'link.txt')))
    assert.match(asSymlink, /may not be a symlink/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the output file is created 0600, replaced, and hashed', () => {
  const dir = root()
  try {
    const path = join(dir, 'out.txt')
    const written = expectOk(writeOutFile(path, 'hello\n'))
    assert.equal(written.bytes, 6)
    assert.match(written.sha256, /^[0-9a-f]{64}$/)
    assert.equal(statSync(path).mode & 0o777, 0o600)

    // A file that already existed with a loose mode loses it on the rewrite.
    const loose = file(dir, 'loose.txt', 'x')
    chmodSync(loose, 0o644)
    const rewritten = expectOk(writeOutFile(loose, 'replaced'))
    assert.equal(rewritten.bytes, 8)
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
    const refused = expectRefusal(writeOutFile(link, 'overwrite'))
    assert.match(refused, /ELOOP|symlink/i)
    assert.equal(statSync(target).size, 4)
    assert.equal(lstatSync(link).isSymbolicLink(), true)

    const noParent = expectRefusal(writeOutFile(join(dir, 'absent', 'out.txt'), 'x'))
    assert.match(noParent, /ENOENT/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the map file may describe a directory that exists', () => {
  const dir = root()
  try {
    mkdirSync(join(dir, 'nested'))
    const path = file(dir, 'files.json', JSON.stringify({ body: join(dir, 'nested', 'b.md') }))
    const coerced = expectOk(coerceFiles(path))
    assert.equal(coerced.source, path)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the file ceilings come from config.json tunables', () => {
  assert.equal(MAX_CONTENT_BYTES, tunables.limits.fileContentBytes)
  assert.equal(MAX_MAP_BYTES, tunables.limits.filesMapBytes)
})
