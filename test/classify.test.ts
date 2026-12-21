/**
 * The classifier decides what a restricted session may still run, so every case
 * here is a security boundary rather than a formatting preference. The table
 * leans on the write side: a command this module fails to recognise must be
 * refused, and the tests say so explicitly.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { NEVER_A_READ, classifyCommand } from '../dist/classify.js'

/** Classify one command line through the shipped entry point. */
function verdict(program: unknown, argv: unknown) {
  return classifyCommand(program, argv)
}

/** Check a table of argv shapes against the expected read/write verdicts. */
function table(program: string, rows: readonly (readonly [readonly string[], boolean])[]): void {
  for (const [argv, expected] of rows) {
    const result = verdict(program, argv)
    assert.equal(
      result.read,
      expected,
      `${program} ${argv.join(' ')} should be ${expected ? 'a read' : 'a write'}, got: ${result.reason}`,
    )
    assert.ok(result.reason.length > 0, 'every verdict carries a reason')
  }
}

test('gh reads are recognised', () => {
  table('gh', [
    [['pr', 'view', '17'], true],
    [['pr', 'list'], true],
    [['pr', 'diff', '17'], true],
    [['pr', 'checks', '17'], true],
    [['issue', 'view', '1'], true],
    [['run', 'list'], true],
    [['release', 'view', 'v0.1.0'], true],
    [['repo', 'view'], true],
    [['search', 'prs', 'dsh'], true],
    [['auth', 'status'], true],
    [['config', 'get', 'editor'], true],
    [['api', 'user'], true],
    [['api', '--method', 'GET', '/user'], true],
    [['api', 'repos/o/r', '--jq', '.name'], true],
    [['--version'], true],
  ])
})

test('gh writes are refused', () => {
  table('gh', [
    [['pr', 'create'], false],
    [['pr', 'merge', '17'], false],
    [['pr', 'close', '17'], false],
    [['issue', 'create'], false],
    [['release', 'create', 'v1'], false],
    [['repo', 'delete'], false],
    [['api', '--method', 'POST', '/repos/o/r/issues'], false],
    [['api', '-X', 'PATCH', '/repos/o/r'], false],
    [['api', 'repos/o/r/issues', '-f', 'title=x'], false],
    [['api', 'repos/o/r/issues', '--input', 'body.json'], false],
    [['-R', 'owner/repo', 'pr', 'view', '1'], false],
    [[], false],
  ])
})

test('git reads are recognised', () => {
  table('git', [
    [['log', '--oneline'], true],
    [['show', 'HEAD'], true],
    [['status'], true],
    [['diff', 'HEAD'], true],
    [['rev-parse', 'HEAD'], true],
    [['ls-remote', 'origin'], true],
    [['cat-file', '-t', 'v1'], true],
    [['-C', '/tmp', 'log'], true],
    [['--no-pager', 'log'], true],
    [['branch'], true],
    [['branch', '-a'], true],
    [['branch', '--list', 'feat/*'], true],
    [['tag'], true],
    [['tag', '-l'], true],
    [['remote', '-v'], true],
    [['config', '--get', 'user.name'], true],
  ])
})

test('git writes are refused', () => {
  table('git', [
    [['push', 'origin', 'main'], false],
    [['commit', '-m', 'x'], false],
    [['merge', 'x'], false],
    [['reset', '--hard'], false],
    [['checkout', 'main'], false],
    [['branch', '-d', 'old'], false],
    [['branch', '--delete', 'old'], false],
    [['branch', 'new-branch'], false],
    [['tag', 'v1.0.0'], false],
    [['remote', 'add', 'origin', 'url'], false],
    [['remote', 'set-url', 'origin', 'url'], false],
    [['config', 'user.name', 'x'], false],
    [['fetch', 'origin'], false],
  ])
})

test('psql reads are recognised', () => {
  table('psql', [
    [['-c', 'select 1'], true],
    [['--command', 'SELECT * FROM users LIMIT 1'], true],
    [['-c', 'select 1;'], true],
    [['-c', 'show search_path'], true],
    [['-c', 'explain select 1'], true],
    [['-c', 'with x as (select 1) select * from x'], true],
    [['-l'], true],
  ])
})

test('psql writes are refused', () => {
  table('psql', [
    [['-c', 'delete from users'], false],
    [['-c', 'insert into t values (1)'], false],
    [['-c', 'select 1; drop table users'], false],
    [['-c', 'select 1 for update'], false],
    [['-c', 'select * into backup from users'], false],
    [['-c', 'update t set a = 1'], false],
    [['-f', 'script.sql'], false],
    [[], false],
  ])
})

test('a short flag with its value glued is still that flag', () => {
  // cobra, like getopt, accepts -XPOST and -fkey=value. A classifier that knows
  // only "-X POST" calls a write a read, which was a real escape: the POST
  // reached the GitHub handler with the injected token.
  table('gh', [
    [['api', '/user', '-XPOST'], false],
    [['api', '/user', '-Xpatch'], false],
    [['api', '/user', '-fname=probe', '-XPOST'], false],
    [['api', 'graphql', '-fquery=query{viewer{login}}'], false],
    [['api', '/user', '-Ffile=@body.json'], false],
  ])
})

test('a flag the api grammar does not know is a write', () => {
  table('gh', [
    [['api', '/user', '--foo'], false],
    [['api', '/user', '-Z'], false],
  ])
})

test('the api reads that never carry a body stay reads', () => {
  table('gh', [
    [['api', 'user'], true],
    [['api', 'user', '--jq', '.login'], true],
    [['api', '/user', '-X', 'GET'], true],
    [['api', '/user', '--method=GET'], true],
    [['api', '/user', '-i', '--paginate'], true],
    [['api', '/user', '-H', 'Accept: application/json'], true],
  ])
})

test('a read that redirects itself to a file is a write', () => {
  table('git', [
    [['log', '-1', '--output=/proc/self/fd/2'], false],
    [['diff', '--output', 'patch.diff'], false],
    [['show', '--output=out.txt'], false],
    [['log', '--oneline'], true],
  ])
})

test('a long flag never answers to a short prefix', () => {
  // `--jq` must not be read as `-j`, and `-j` is not a known flag either.
  assert.equal(classifyCommand('gh', ['api', '/user', '--jq', '.x']).read, true)
  assert.equal(classifyCommand('gh', ['api', '/user', '-j']).read, false)
})

test('a shell and an interpreter are never reads', () => {
  for (const program of ['ssh', 'node', 'python', 'python3', 'bash', 'sh']) {
    const result = verdict(program, ['--version'])
    assert.equal(result.read, false, `${program} must never classify as a read`)
  }
})

test('python3 is listed in NEVER_A_READ and named in its reason', () => {
  assert.equal(NEVER_A_READ.python3, 'python3 runs arbitrary code')
  const result = verdict('python3', ['-c', 'print("hello")'])
  assert.equal(result.read, false)
  assert.match(result.reason, /python3 runs arbitrary code/)
})

test('an unknown program is a write', () => {
  const result = verdict('terraform', ['plan'])
  assert.equal(result.read, false)
  assert.match(result.reason, /no read grammar/)
})

test('a value that is not a program name is a write', () => {
  assert.equal(verdict(undefined, ['log']).read, false)
  assert.equal(verdict('', ['log']).read, false)
})

test('a non-array argv is treated as no arguments', () => {
  const result = classifyCommand('gh', 'pr view 1')
  assert.equal(result.read, false, 'a serialized string is not parsed here')
})
